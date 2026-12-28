/* eslint-disable jsdoc/require-param */
'use strict';

const utils = require('@iobroker/adapter-core');
const GroheClient = require('./lib/groheClient');
const { WaterConsumptionTracker, addDays } = require('./lib/waterConsumptionTracker');
const { GroheDeviceManagement } = require('./lib/device-manager');
const { sendNotification } = require('./lib/notificationManager');
const { raiseSystemNotification } = require('./lib/systemNotification');
const health = require('./lib/health');
const stateUsages = require('./lib/stateUsages');
const {
	commandErrorStatus,
	isCommandTimeout,
	describeCommandError,
	valveCommandOutcome,
} = require('./lib/commandError');
const {
	getNotificationMessage,
	getLocalizedNotificationType,
	getLocalizedCategoryName,
} = require('./lib/notificationMessages');
const { dumpApiStructure } = require('./lib/apiDump');
const { getDeviceOptions } = require('./lib/web-components');
const { getAdapterHelp } = require('./lib/help');

// Device type constants (same as GroheTypes in Python grohe package)
const GROHE_SENSE = 101;
const GROHE_SENSE_GUARD = 103;
const GROHE_BLUE_HOME = 104;
const GROHE_BLUE_PROFESSIONAL = 105;
/** Request timeout for aggregated consumption over long ranges (up to a year) */
const HISTORICAL_CONSUMPTION_TIMEOUT_MS = 30000;

/** Wait time before a changed withdrawal limit is sent, so typing doesn't send every keystroke */
const WITHDRAWAL_LIMIT_DELAY_MS = 3000;
/**
 * How long a written config value is protected against older values from the API.
 * The dashboard can still deliver the previous config for a while after a PUT.
 */
const CONFIG_WRITE_GRACE_MS = 15 * 60 * 1000;
const SPRINKLER_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

class GroheSmarthome extends utils.Adapter {
	/** @param {Partial<utils.AdapterOptions>} [options] Adapter options */
	constructor(options) {
		super({ ...options, name: 'grohe-smarthome' });

		this.client = null;
		this.deviceManagement = new GroheDeviceManagement(this);
		this.pollTimer = null;
		this.baseInterval = Math.max(60, Number(this.config.pollInterval) || 300);

		/** Device registry – maps appliance_id to { locationId, roomId, applianceId, type, name } */
		this.devices = new Map();

		/** Pending (delayed) withdrawal limit writes – maps appliance_id to timer */
		this.withdrawalLimitTimers = new Map();

		/** Recently written config values – maps appliance_id to { key: { val, ts } } */
		this.configWrites = new Map();

		/**
		 * Poll cycle counter – used to reduce API calls for slowly changing data.
		 * - Dashboard: every poll (core sensor data)
		 * - Status (online/wifi/update): every 5th poll
		 * - Command (valve state): every 3rd poll
		 * - Pressure measurement: every 10th poll
		 */
		this.pollCount = 0;

		/**
		 * Exponential backoff state for polling errors.
		 * On each consecutive failure the interval doubles (up to 1 hour).
		 * A successful poll resets it back to the configured interval.
		 */
		this.consecutiveErrors = 0;
		this.currentPollInterval = 0; // set in onReady from config

		/**
		 * Persistent total consumption tracker per Sense Guard.
		 * Maps applianceId -> WaterConsumptionTracker
		 */
		this.consumptionTrackers = new Map();

		/**
		 * Tracks running background refresh-and-verify tasks for Blue devices.
		 * Maps applianceId -> true while a verify loop is in progress.
		 * Prevents multiple concurrent refresh tasks for the same device.
		 */
		this._blueRefreshRunning = new Map();

		/**
		 * Tracks the timestamp of the last seen Grohe notification per device.
		 * Used to detect new notifications and avoid sending duplicates.
		 * Maps applianceId -> ISO timestamp string.
		 * Reset on adapter restart (any missed notifications during downtime are skipped).
		 */
		this._notifLastSeen = new Map();

		/**
		 * Tracks the last known online status per device for change detection.
		 * Maps applianceId -> boolean (true = online, false = offline).
		 * Reset on adapter restart.
		 */
		this._deviceOnlineState = new Map();

		/**
		 * What the answer to getHealth reports (lib/health.js): conditions, set and reset by the
		 * login and the polling. Maps applianceId -> true while the appliance reports a firmware update.
		 *
		 */
		this._health = { credentialsMissing: false, loginRejected: false, rateLimited: 0, rawStatesStopped: false };
		this._updateAvailable = new Map();

		/** ioBroker system language, read at startup from system.config */
		this.systemLanguage = 'en';

		this.on('ready', this.onReady.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		this.on('unload', this.onUnload.bind(this));
		this.on('message', this.onMessage.bind(this));
	}

	/* ================================================================== */
	/*  Startup                                                           */
	/* ================================================================== */

	async onReady() {
		await this.setState('info.connection', { val: false, ack: true });

		// Read ioBroker system language for localised notifications
		try {
			const sysConfig = await this.getForeignObjectAsync('system.config');
			this.systemLanguage = sysConfig?.common?.language || 'en';
			this.log.debug(`System language: ${this.systemLanguage}`);
		} catch {
			this.systemLanguage = 'en';
		}

		await this.setObjectNotExistsAsync('auth.refreshToken', {
			type: 'state',
			common: { name: 'Refresh Token (encrypted)', type: 'string', role: 'text', read: true, write: false },
			native: {},
		});

		this.client = new GroheClient(this.log, this.setTimeout.bind(this));
		this.client.reloginHandler = () => this._login();
		this.client.onTokensRenewed = token => this._persistRefreshToken(token);

		const email = (this.config.email || '').trim();
		const password = this.config.password || '';
		if (email) {
			const parts = email.split('@');
			const masked =
				parts.length === 2 ? `${parts[0].substring(0, 2)}***@${parts[1]}` : `${email.substring(0, 3)}***`;
			this.log.debug(`Using email: ${masked} (length: ${email.length})`);
		}
		this.log.debug(`Password present: ${password.length > 0}, length: ${password.length}`);

		const savedRefresh = await this._readRefreshToken();
		if (!savedRefresh && (!email || !password)) {
			this.log.error('Please set email and password in the adapter settings.');
			this._health.credentialsMissing = true;
			return;
		}

		// Polling interval (minimum 60s)
		const configuredInterval = this.config.pollInterval;
		this.log.debug(`Config pollInterval: ${configuredInterval} (type: ${typeof configuredInterval})`);
		this.baseInterval = Math.max(60, Number(configuredInterval) > 0 ? Number(configuredInterval) : 300);
		this.currentPollInterval = this.baseInterval;

		// Initial poll – logs in first. If that fails (no network at boot, Grohe
		// denying requests), the regular backoff retries it instead of leaving the
		// adapter idle until a manual restart.
		await this.pollDevices();
		if (!this.client) {
			return; // unloaded meanwhile
		}
		this._schedulePoll();
		this.log.info(`Polling active: every ${this.baseInterval}s`);
	}

	/**
	 * Get valid tokens: try the saved refresh token first, then log in with
	 * email/password.
	 */
	async _connect() {
		const client = this.client;
		if (!client) {
			throw new Error('Client not initialized');
		}
		// Read refresh token from state (not config – writing config triggers restart!)
		const savedRefresh = await this._readRefreshToken();

		// 1) Try refresh token if present
		if (savedRefresh) {
			this.log.debug('Trying saved refresh token');
			client.setRefreshToken(savedRefresh);
			try {
				await client.refresh();
				this.log.info('Refresh token used successfully');
				await this._persistRefreshToken(client.refreshToken);
				return;
			} catch (err) {
				if (!GroheClient.isTokenRejected(err, savedRefresh)) {
					// Network error, 429 or server error – a login would fail the same
					// way. Keep the token and try again with the next poll.
					throw err;
				}
				this.log.warn(`Refresh with saved token failed: ${err.message}`);
				client.auth.accessToken = null;
				client.auth.refreshToken = null;
			}
		}

		// 2) Full login
		await this._login();
	}

	/**
	 * Full login with email/password; stores the new refresh token.
	 */
	async _login() {
		const email = (this.config.email || '').trim();
		const password = this.config.password || '';
		if (!email || !password) {
			throw new Error('Please set email and password in the adapter settings.');
		}
		if (!this.client) {
			throw new Error('Client not initialized');
		}
		this.log.info('Starting login with username/password...');
		let tokens;
		try {
			tokens = await this.client.login(email, password);
		} catch (err) {
			// only a rejection of the credentials, not a network or server error
			if (/Invalid credentials/.test(err?.message || '')) {
				this._health.loginRejected = true;
			}
			throw err;
		}
		this._health.loginRejected = false;
		await this._persistRefreshToken(tokens.refresh_token);
	}

	/* ================================================================== */
	/*  Polling – Dashboard + Status + Command per device                 */
	/* ================================================================== */

	/**
	 * Schedule the next poll using the current (possibly backed-off) interval.
	 */
	_schedulePoll() {
		if (this.pollTimer) {
			this.clearTimeout(this.pollTimer);
		}
		this.pollTimer = this.setTimeout(async () => {
			await this.pollDevices();
			this._schedulePoll();
		}, this.currentPollInterval * 1000);
	}

	async pollDevices() {
		if (!this.client) {
			return;
		}

		this.pollCount++;
		// Determine which extra endpoints to fetch this cycle
		const isFirstPoll = this.pollCount === 1;
		const fetchStatus = isFirstPoll || this.pollCount % 5 === 0;
		const fetchCommand = isFirstPoll || this.pollCount % 3 === 0;
		const fetchPressure = isFirstPoll || this.pollCount % 10 === 0;
		const fetchConsumption = isFirstPoll || this.pollCount % 5 === 0;
		const fetchConfig = isFirstPoll || this.pollCount % 10 === 0;

		this.log.debug(
			`Poll cycle #${this.pollCount} (status=${fetchStatus}, command=${fetchCommand}, ` +
				`pressure=${fetchPressure}, consumption=${fetchConsumption}, config=${fetchConfig})`,
		);

		try {
			if (!this.client.accessToken) {
				await this._connect();
			}

			const dashboard = await this.client.getDashboard();
			if (this.client.usingFallbackDiscovery && !this._fallbackLogged) {
				this.log.info('Using fallback discovery mode because /dashboard is not available for this account');
				this._fallbackLogged = true;
			}

			if (this.config.rawStates && !this._apiDumpScheduled) {
				this._apiDumpScheduled = true;
				this.log.info('Raw states enabled – scheduling API structure dump in 30 seconds');
				this.setTimeout(async () => {
					if (!this.client) {
						return;
					}
					try {
						await dumpApiStructure(this.client, this.log);
					} catch (err) {
						this.log.warn(`API structure dump failed: ${err.message}`);
					}
				}, 30000);
			}

			if (this.config.rawStates && this.pollCount >= 3) {
				this.log.warn(
					'Raw states mode: stopping after 3 polls. Disable "raw states" and restart the adapter for normal operation.',
				);
				this._health.rawStatesStopped = true;
				if (this.pollTimer) {
					this.clearTimeout(this.pollTimer);
					this.pollTimer = null;
				}
				return;
			}

			await this.setState('info.connection', { val: true, ack: true });
			this._health.rateLimited = 0;
			this._health.loginRejected = false;

			// Successful poll – reset backoff to configured interval
			if (this.consecutiveErrors > 0) {
				this.log.info(
					`Polling recovered after ${this.consecutiveErrors} error(s), interval reset to ${this.baseInterval}s`,
				);
				if (this.config.notifyOnConnError) {
					const text = getNotificationMessage(this, 'pollingRecovered', { count: this.consecutiveErrors });
					raiseSystemNotification(this, 'apiConnection', text);
					if (this.config.notifyEnabled) {
						await sendNotification(this, text);
					}
				}
				this.consecutiveErrors = 0;
				this.currentPollInterval = this.baseInterval;
			}

			const locations = dashboard?.locations || [];
			for (const location of locations) {
				const locationId = location.id;
				const rooms = location.rooms || [];

				for (const room of rooms) {
					const roomId = room.id;
					const appliances = room.appliances || [];

					for (const appliance of appliances) {
						if (appliance.registration_complete === false) {
							this.log.debug(`Appliance ${appliance.appliance_id} not registered – skipped`);
							continue;
						}
						try {
							await this._processAppliance(locationId, roomId, appliance, {
								fetchStatus,
								fetchCommand,
								fetchPressure,
								fetchConsumption,
								fetchConfig,
								isFirstPoll,
							});
						} catch (err) {
							// A single malformed/misbehaving appliance must not abort polling
							// for the remaining devices in this cycle (mirrors ha-grohe_smarthome
							// discovery robustness fix in v0.3.1-b1).
							this.log.warn(
								`Processing appliance ${appliance.appliance_id} failed, skipping for this poll: ${err.message}`,
							);
						}
					}
				}
			}
		} catch (err) {
			await this.setState('info.connection', { val: false, ack: true });

			// Exponential backoff: double the interval on each consecutive failure
			this.consecutiveErrors++;
			const MAX_BACKOFF = 3600; // 1 hour
			const backoff = Math.min(MAX_BACKOFF, this.baseInterval * Math.pow(2, this.consecutiveErrors));

			if (backoff >= MAX_BACKOFF) {
				// After reaching 1h backoff: pause until 12:00 or 00:00
				// This avoids further spam and gives the API a full rest period.
				const now = new Date();
				const target = new Date(now);
				if (now.getHours() < 12) {
					target.setHours(12, 0, 0, 0);
				} else {
					target.setDate(target.getDate() + 1);
					target.setHours(0, 0, 0, 0);
				}
				this.currentPollInterval = Math.round((target.getTime() - now.getTime()) / 1000);
			} else {
				this.currentPollInterval = backoff;
			}

			const nextTryDate = new Date(Date.now() + this.currentPollInterval * 1000);
			const nextTryStr = nextTryDate.toLocaleTimeString(this.systemLanguage || undefined, {
				hour: '2-digit',
				minute: '2-digit',
				second: '2-digit',
			});

			const httpStatus = err?.response?.status;
			this._health.rateLimited = httpStatus === 403 || httpStatus === 429 ? httpStatus : 0;
			const reason =
				httpStatus === 403
					? 'HTTP 403 (Forbidden). This may be caused by too frequent polling or the Grohe app/account may need checking'
					: err.message;
			this.log.warn(
				`Polling failed: ${reason}. ` +
					`Next try at ${nextTryStr} (interval: ${this.currentPollInterval}s, errors: ${this.consecutiveErrors})`,
			);

			// Send connection-error notification on every polling failure
			// (ioBroker notification system: only the first failure of a streak)
			if (this.config.notifyOnConnError) {
				const notifReason =
					httpStatus === 403 ? getNotificationMessage(this, 'reason403') : err.message || String(err);
				const localReason = getNotificationMessage(this, 'pollingError', {
					status: httpStatus || '?',
					reason: notifReason,
				});
				const localRetry = getNotificationMessage(this, 'pollingRetry', {
					time: nextTryStr,
					interval: this.currentPollInterval,
					errors: this.consecutiveErrors,
				});
				if (this.consecutiveErrors === 1) {
					raiseSystemNotification(this, 'apiConnection', `${localReason}\n${localRetry}`);
				}
				if (this.config.notifyEnabled) {
					await sendNotification(this, `${localReason}\n${localRetry}`);
				}
			}
		}
	}

	/* ================================================================== */
	/*  Process individual appliance from dashboard                       */
	/* ================================================================== */

	async _processAppliance(locationId, roomId, appliance, flags) {
		const id = appliance.appliance_id;
		const type = appliance.type;
		const name = appliance.name || 'Grohe Device';

		this.devices.set(id, { locationId, roomId, applianceId: id, type, name });

		// Fetch status only every 5th poll (online/wifi/update change slowly)
		/** @type {Record<string, any> | null} */
		let status = null;
		if (flags.fetchStatus && this.client) {
			try {
				const statusArr = await this.client.getApplianceStatus(locationId, roomId, id);
				status = this._parseStatusArray(statusArr);
			} catch (err) {
				this.log.warn(`Status query for ${id} failed: ${err.message}`);
			}
		}

		switch (type) {
			case GROHE_SENSE:
				await this._updateSense(id, name, appliance, status);
				break;
			case GROHE_SENSE_GUARD:
				await this._updateSenseGuard(id, name, appliance, locationId, roomId, status, flags);
				break;
			case GROHE_BLUE_HOME:
			case GROHE_BLUE_PROFESSIONAL:
				await this._updateBlue(id, name, appliance, type, status, locationId, roomId);
				break;
			default:
				await this._ensureDevice(id, name, `UNKNOWN_${type}`);
				this.log.debug(`Unknown device type ${type} for ${id}`);
		}
	}

	/**
	 * Parse the status array from the API into a usable object.
	 * Status API returns: [{type: "update_available", value: false}, {type: "connection", value: true}, ...]
	 */
	_parseStatusArray(statusArr) {
		const result = {};
		if (!Array.isArray(statusArr)) {
			return result;
		}
		for (const entry of statusArr) {
			if (entry && entry.type) {
				result[entry.type] = entry.value;
			}
		}
		return result;
	}

	/* ================================================================== */
	/*  Sense (type 101)                                                  */
	/* ================================================================== */

	async _updateSense(id, name, appliance, status) {
		await this._ensureDevice(id, `${name} (Sense)`, 'SENSE');

		const m = appliance.data_latest?.measurement || {};

		await this._setNum(id, 'temperature', 'Temperature', '°C', 'value.temperature', m.temperature);
		await this._setNum(id, 'humidity', 'Humidity', '%', 'value.humidity', m.humidity);
		await this._setNum(
			id,
			'battery',
			'Battery',
			'%',
			'value.battery',
			typeof m.battery === 'number' ? m.battery : undefined,
		);
		await this._setStr(id, 'lastMeasurement', 'Last measurement', 'date', m.timestamp);

		// Status channel (from status API)
		await this._updateStatusChannel(id, status);

		// Notifications
		await this._updateLatestNotification(id, appliance);

		// Raw measurement data (optional)
	}

	/* ================================================================== */
	/*  Sense Guard (type 103)                                            */
	/* ================================================================== */

	async _updateSenseGuard(id, name, appliance, locationId, roomId, status, flags) {
		await this._ensureDevice(id, `${name} (Sense Guard)`, 'SENSE_GUARD');

		const m = appliance.data_latest?.measurement || {};
		const dl = appliance.data_latest || {};

		// Temperature, flow, pressure (from dashboard – always available)
		await this._setNum(id, 'temperature', 'Water temperature', '°C', 'value.temperature', m.temperature_guard);
		await this._setNum(id, 'flowRate', 'Current flow rate', 'l/min', 'value', m.flowrate);
		await this._setNum(id, 'pressure', 'Current pressure', 'bar', 'value.pressure', m.pressure);
		await this._setStr(id, 'lastMeasurement', 'Last measurement', 'date', m.timestamp);

		// Consumption channel (from dashboard – always available)
		await this._ensureChannel(`${id}.consumption`, 'Consumption');
		await this._setNum(`${id}.consumption`, 'daily', 'Daily consumption', 'l', 'value', dl.daily_consumption);
		await this._setNum(
			`${id}.consumption`,
			'averageDaily',
			'Average daily consumption',
			'l',
			'value',
			dl.average_daily_consumption,
		);
		await this._setNum(
			`${id}.consumption`,
			'averageMonthly',
			'Average monthly consumption',
			'l',
			'value',
			dl.average_monthly_consumption,
		);
		// Total water consumption (calculated from /data/aggregated, like HA integration)
		// Fetched every 5th poll – consumption changes slowly and uses extra API calls
		if (flags.fetchConsumption) {
			await this._updateTotalConsumption(id, locationId, roomId, appliance);
		}

		// Withdrawals (from dashboard – always available)
		const w = dl.withdrawals || {};
		await this._setNum(
			`${id}.consumption`,
			'lastWaterConsumption',
			'Last water consumption',
			'l',
			'value',
			w.waterconsumption,
		);
		await this._setNum(
			`${id}.consumption`,
			'lastMaxFlowRate',
			'Last max flow rate',
			'l/min',
			'value',
			w.maxflowrate,
		);

		// Valve state from command endpoint (every 3rd poll – rarely changes)
		if (flags.fetchCommand && this.client) {
			try {
				const cmd = await this.client.getApplianceCommand(locationId, roomId, id);
				const valveOpen = cmd?.command?.valve_open;
				await this._setBool(id, 'valveOpen', 'Valve open', 'indicator', valveOpen);
			} catch (err) {
				this.log.warn(`Command query for ${id} failed: ${err.message}`);
			}

			// Snooze status (every 3rd poll – snooze is temporary, changes after start/stop)
			try {
				const snooze = await this.client.getSnooze(locationId, roomId, id);
				const isActive = !!(snooze && (snooze.snooze_active || snooze.snooze_duration));
				await this._setBool(`${id}.controls.snooze`, 'active', 'Snooze active', 'indicator', isActive);
			} catch (err) {
				if (err?.response?.status === 404) {
					// 404 = no active snooze
					await this._setBool(`${id}.controls.snooze`, 'active', 'Snooze active', 'indicator', false);
				} else {
					this.log.debug(`Snooze query for ${id} failed: ${err.message}`);
				}
			}
		}

		// Pressure measurement results (every 10th poll – only changes after manual trigger)
		if (flags.fetchPressure && this.client) {
			try {
				const pm = await this.client.getAppliancePressureMeasurement(locationId, roomId, id);
				const items = Array.isArray(pm) ? pm : pm?.items || pm?.data || [];
				if (items.length > 0) {
					const latest = items[0];
					await this._ensureChannel(`${id}.pressureMeasurement`, 'Pressure measurement');
					await this._setNum(
						`${id}.pressureMeasurement`,
						'dropOfPressure',
						'Pressure drop',
						'bar',
						'value',
						latest.drop_of_pressure,
					);
					await this._setBool(
						`${id}.pressureMeasurement`,
						'isLeakage',
						'Leakage detected',
						'indicator',
						latest.leakage,
					);
					await this._setStr(
						`${id}.pressureMeasurement`,
						'leakageLevel',
						'Leakage level',
						'text',
						latest.level,
					);
					await this._setStr(
						`${id}.pressureMeasurement`,
						'startTime',
						'Measurement time',
						'date',
						latest.start_time,
					);
				}
			} catch (err) {
				if (err?.response?.status === 404) {
					this.log.debug(`Pressure measurement not available for ${id} (HTTP 404 – no measurement data yet)`);
				} else {
					this.log.warn(`Pressure measurement for ${id} failed: ${err.message}`);
				}
			}
		}

		// Status channel
		await this._updateStatusChannel(id, status);

		// Notifications
		await this._updateLatestNotification(id, appliance);

		// Controls
		await this._ensureChannel(`${id}.controls`, 'Controls');
		await this._ensureWritableBool(`${id}.controls`, 'valveOpen', 'Open valve', 'button');
		await this._ensureWritableBool(`${id}.controls`, 'valveClose', 'Close valve', 'button');
		await this._ensureWritableBool(
			`${id}.controls`,
			'startPressureMeasurement',
			'Start pressure measurement',
			'button',
		);

		// Snooze sub-channel inside controls
		await this._ensureChannel(`${id}.controls.snooze`, 'Snooze');
		await this._ensureWritableNum(`${id}.controls.snooze`, 'duration', 'Snooze duration', 'value', 5, {
			min: 1,
			max: 240,
			unit: 'min',
		});
		await this._ensureWritableBool(`${id}.controls.snooze`, 'start', 'Start snooze', 'button');
		await this._ensureWritableBool(`${id}.controls.snooze`, 'stop', 'Stop snooze', 'button');
		await this._ensureState(`${id}.controls.snooze.active`, {
			name: 'Snooze active',
			type: 'boolean',
			role: 'indicator',
			read: true,
			write: false,
		});

		// Sprinkler sub-channel inside controls – states always present; values synced from the appliance config
		await this._ensureChannel(`${id}.controls.sprinkler`, 'Sprinkler mode');
		await this._ensureWritableNum(`${id}.controls.sprinkler`, 'startHour', 'Start time – hours', 'value', 0, {
			min: 0,
			max: 23,
			unit: 'h',
		});
		await this._ensureWritableNum(`${id}.controls.sprinkler`, 'startMinute', 'Start time – minutes', 'value', 0, {
			min: 0,
			max: 59,
			unit: 'min',
		});
		await this._ensureWritableNum(`${id}.controls.sprinkler`, 'stopHour', 'Stop time – hours', 'value', 23, {
			min: 0,
			max: 23,
			unit: 'h',
		});
		await this._ensureWritableNum(`${id}.controls.sprinkler`, 'stopMinute', 'Stop time – minutes', 'value', 59, {
			min: 0,
			max: 59,
			unit: 'min',
		});
		for (const day of SPRINKLER_DAYS) {
			const cap = day.charAt(0).toUpperCase() + day.slice(1);
			await this._ensureWritableBool(`${id}.controls.sprinkler`, `active${cap}`, `Active on ${cap}`, 'switch');
		}
		await this._ensureWritableBool(`${id}.controls.sprinkler`, 'save', 'Save sprinkler settings', 'button');
		await this._ensureState(`${id}.controls.sprinkler.pending`, {
			name: 'Unsaved sprinkler changes',
			type: 'boolean',
			role: 'indicator',
			read: true,
			write: false,
			def: false,
		});
		await this._ensureWritableNum(
			`${id}.controls`,
			'withdrawalAmountLimit',
			'Withdrawal amount limit',
			'value',
			300,
			{ min: 0, max: 2000, unit: 'l' },
		);

		// The dashboard already carries the appliance config on every poll (HA reads it from there too);
		// only fall back to the separate /details request on config cycles.
		let cfg = appliance.config;
		if (!cfg && flags.fetchConfig && this.client) {
			try {
				const details = await this.client.getApplianceDetails(locationId, roomId, id);
				cfg = details?.config;
			} catch (err) {
				this.log.warn(`Config query for ${id} failed: ${err.message}`);
			}
		}
		if (cfg) {
			// On adapter start the device config wins over leftover unsaved changes
			await this._applySenseGuardConfig(id, cfg, !!flags.isFirstPoll);
		}

		// Raw measurement data (optional)
	}

	/**
	 * Write Sense Guard config values (sprinkler mode, withdrawal limit) into the states.
	 * Sprinkler fields with unsaved local changes (`pending`) are kept unless `overwritePending` is set.
	 *
	 * @param {string} id - Appliance ID
	 * @param {Record<string, any>} cfg - `config` object from the API
	 * @param {boolean} overwritePending - Overwrite unsaved sprinkler changes
	 */
	async _applySenseGuardConfig(id, cfg, overwritePending) {
		const base = `${id}.controls.sprinkler`;
		const pending = (await this.getStateAsync(`${base}.pending`))?.val === true;
		if (pending && !overwritePending) {
			this.log.debug(`Sprinkler settings for ${id} have unsaved changes – not overwritten by device config`);
		} else {
			if (this._isConfirmedConfigValue(id, cfg, 'sprinkler_mode_start_time')) {
				const totalMin = Number(cfg.sprinkler_mode_start_time);
				await this.setStateChangedAsync(`${base}.startHour`, { val: Math.floor(totalMin / 60), ack: true });
				await this.setStateChangedAsync(`${base}.startMinute`, { val: totalMin % 60, ack: true });
			}
			if (this._isConfirmedConfigValue(id, cfg, 'sprinkler_mode_stop_time')) {
				const totalMin = Number(cfg.sprinkler_mode_stop_time);
				await this.setStateChangedAsync(`${base}.stopHour`, { val: Math.floor(totalMin / 60), ack: true });
				await this.setStateChangedAsync(`${base}.stopMinute`, { val: totalMin % 60, ack: true });
			}
			for (const day of SPRINKLER_DAYS) {
				const cap = day.charAt(0).toUpperCase() + day.slice(1);
				const key = `sprinkler_mode_active_${day}`;
				if (this._isConfirmedConfigValue(id, cfg, key)) {
					await this.setStateChangedAsync(`${base}.active${cap}`, { val: !!cfg[key], ack: true });
				}
			}
			await this.setStateChangedAsync(`${base}.pending`, { val: false, ack: true });
		}
		if (!this.withdrawalLimitTimers.has(id) && this._isConfirmedConfigValue(id, cfg, 'withdrawel_amount_limit')) {
			await this.setStateChangedAsync(`${id}.controls.withdrawalAmountLimit`, {
				val: Number(cfg.withdrawel_amount_limit),
				ack: true,
			});
		}
	}

	/**
	 * Remember config values that were just written, so older values still delivered
	 * by the API (dashboard cache, poll running in parallel to the PUT) don't reset them.
	 *
	 * @param {string} id - Appliance ID
	 * @param {Record<string, any>} fields - Written config keys
	 */
	_rememberConfigWrite(id, fields) {
		const writes = this.configWrites.get(id) || {};
		const ts = Date.now();
		for (const [key, val] of Object.entries(fields)) {
			writes[key] = { val, ts };
		}
		this.configWrites.set(id, writes);
	}

	/**
	 * Check whether an API config value may be applied to the states. Returns false if the key
	 * is missing or if it differs from a value written within CONFIG_WRITE_GRACE_MS (stale).
	 * Once the API confirms the written value (or the grace time is over) the protection ends.
	 *
	 * @param {string} id - Appliance ID
	 * @param {Record<string, any>} cfg - `config` object from the API
	 * @param {string} key - Config key
	 * @returns {boolean} True if the value can be applied
	 */
	_isConfirmedConfigValue(id, cfg, key) {
		const apiVal = cfg[key];
		if (apiVal === undefined) {
			return false;
		}
		const writes = this.configWrites.get(id);
		const written = writes?.[key];
		if (!written) {
			return true;
		}
		const same =
			typeof written.val === 'boolean' ? !!apiVal === written.val : Number(apiVal) === Number(written.val);
		if (same || Date.now() - written.ts > CONFIG_WRITE_GRACE_MS) {
			delete writes[key];
			return true;
		}
		this.log.debug(`Ignoring outdated ${key}=${apiVal} for ${id} (written: ${written.val})`);
		return false;
	}

	/* ================================================================== */
	/*  Blue Home / Professional (type 104/105)                           */
	/* ================================================================== */

	async _updateBlue(id, name, appliance, type, status, locationId, roomId) {
		const typeStr = type === GROHE_BLUE_HOME ? 'Blue Home' : 'Blue Professional';
		await this._ensureDevice(id, `${name} (${typeStr})`, typeStr.toUpperCase().replace(' ', '_'));

		// Use the measurement data supplied by /dashboard.  The background verify
		// loop (_startBlueVerify) fetches /details after get_current_measurement
		// to pick up fresh readings; there is no need to call /details here too.
		const m = appliance.data_latest?.measurement || {};
		this.log.debug(`Blue ${id} /dashboard measurement: ${JSON.stringify(appliance.data_latest?.measurement)}`);

		// Blue devices do NOT push measurements automatically – the device must
		// be explicitly asked via get_current_measurement (the Grohe app does this too).
		// Trigger a refresh every 3rd poll (including first poll after restart).
		if (this.pollCount % 3 === 0 && locationId && roomId && this.client) {
			const oldTimestamp = m.timestamp || null;
			try {
				await this.client.setApplianceCommand(locationId, roomId, id, {
					get_current_measurement: true,
				});
				this.log.debug(`Triggered measurement refresh for Blue ${id}`);

				// Start background verify loop to wait for fresh data from /details.
				// The Grohe cloud needs time to process the measurement request.
				// We poll /details up to 3 times (every 10s, max 30s).
				this._startBlueVerify(id, locationId, roomId, oldTimestamp);
			} catch (err) {
				this.log.warn(`Measurement refresh for Blue ${id} failed: ${err.message}`);
			}
		}

		await this._updateBlueStates(id, m, status, appliance);
	}

	/**
	 * Write all Blue device measurement states.
	 * Called both from the normal poll (/details data) and from the
	 * background verify loop when fresh data arrives after a measurement command.
	 */
	async _updateBlueStates(id, m, status, appliance) {
		this.log.debug(
			`Blue ${id} raw: remaining_filter=${m.remaining_filter}, remaining_filter_liters=${m.remaining_filter_liters}, ` +
				`remaining_co2=${m.remaining_co2}, remaining_co2_liters=${m.remaining_co2_liters}, timestamp=${m.timestamp}`,
		);

		// CO2 & Filter
		await this._setNum(id, 'remainingCo2', 'Remaining CO₂', '%', 'value.fill', m.remaining_co2);
		await this._setNum(id, 'remainingFilter', 'Remaining filter', '%', 'value.fill', m.remaining_filter);
		await this._setNum(
			id,
			'remainingFilterApp',
			'Remaining filter (App)',
			'%',
			'value.fill',
			this._adjustFilterRemaining(m.remaining_filter, m.date_of_filter_replacement),
		);
		await this._setNum(
			id,
			'remainingCo2Liters',
			'Remaining CO₂ (liters)',
			'l',
			'value.fill',
			m.remaining_co2_liters,
		);
		await this._setNum(
			id,
			'remainingFilterLiters',
			'Remaining filter (liters)',
			'l',
			'value.fill',
			m.remaining_filter_liters,
		);

		// Cycles
		await this._setNum(id, 'cyclesCarbonated', 'Cycles carbonated', '', 'value', m.open_close_cycles_carbonated);
		await this._setNum(id, 'cyclesStill', 'Cycles still', '', 'value', m.open_close_cycles_still);

		// Times
		await this._setNum(id, 'operatingTime', 'Operating time', 'min', 'value', m.operating_time);
		await this._setNum(id, 'pumpRunningTime', 'Pump running time', 'min', 'value', m.pump_running_time);
		await this._setNum(id, 'maxIdleTime', 'Max idle time', 'min', 'value', m.max_idle_time);
		await this._setNum(id, 'timeSinceRestart', 'Time since restart', 'min', 'value', m.time_since_restart);

		// Water running times
		await this._setNum(
			id,
			'waterRunningCarbonated',
			'Water running carbonated',
			'min',
			'value',
			m.water_running_time_carbonated,
		);
		await this._setNum(
			id,
			'waterRunningMedium',
			'Water running medium',
			'min',
			'value',
			m.water_running_time_medium,
		);
		await this._setNum(id, 'waterRunningStill', 'Water running still', 'min', 'value', m.water_running_time_still);

		// Dates
		await this._setStr(id, 'dateCleaning', 'Last cleaning', 'date', m.date_of_cleaning);
		await this._setStr(id, 'dateCo2Replacement', 'Last CO₂ replacement', 'date', m.date_of_co2_replacement);
		await this._setStr(
			id,
			'dateFilterReplacement',
			'Last filter replacement',
			'date',
			m.date_of_filter_replacement,
		);
		await this._setStr(id, 'lastMeasurement', 'Last measurement', 'date', m.timestamp);

		// Counts
		await this._setNum(id, 'cleaningCount', 'Cleaning count', '', 'value', m.cleaning_count);
		await this._setNum(id, 'filterChangeCount', 'Filter changes', '', 'value', m.filter_change_count);
		await this._setNum(id, 'powerCutCount', 'Power cuts', '', 'value', m.power_cut_count);
		await this._setNum(id, 'pumpCount', 'Pump cycles', '', 'value', m.pump_count);

		// Status channel
		if (status) {
			await this._updateStatusChannel(id, status);
		}

		// Notifications
		if (appliance) {
			await this._updateLatestNotification(id, appliance);
		}

		// Controls
		await this._ensureChannel(`${id}.controls`, 'Controls');
		await this._ensureWritableNum(
			`${id}.controls`,
			'tapType',
			'Tap type (1=still, 2=medium, 3=carbonated)',
			'level',
			1,
		);
		await this._ensureWritableNum(
			`${id}.controls`,
			'tapAmount',
			'Amount in ml (50–2000, multiples of 50)',
			'level',
			250,
		);
		await this._ensureWritableBool(`${id}.controls`, 'dispenseTrigger', 'Dispense', 'button');
		await this._ensureWritableBool(`${id}.controls`, 'resetCo2', 'Reset CO₂', 'button');
		await this._ensureWritableBool(`${id}.controls`, 'resetFilter', 'Reset filter', 'button');

		// Raw measurement data (optional)
	}

	/**
	 * The Grohe app caps the remaining filter percentage on a fixed lifetime so the
	 * user is prompted to replace the filter roughly once a year, showing the lower
	 * of the raw API value and this time-based value. Mirrors the HA
	 * ha-grohe_smarthome "Filter Remaining Adjusted" sensor.
	 */
	_adjustFilterRemaining(apiValue, replacementDate) {
		const FILTER_LIFETIME_DAYS = 360;
		if (apiValue === undefined || apiValue === null || !replacementDate) {
			return apiValue;
		}
		const daysSinceReplacement = (Date.now() - new Date(replacementDate).getTime()) / 86400000;
		if (Number.isNaN(daysSinceReplacement)) {
			return apiValue;
		}
		const timeBasedValue = 100 - (daysSinceReplacement / FILTER_LIFETIME_DAYS) * 100;
		return Math.max(0, Math.round(Math.min(apiValue, timeBasedValue)));
	}

	/* ================================================================== */
	/*  Blue – Background refresh-and-verify                              */
	/* ================================================================== */

	/**
	 * Start a non-blocking background loop that polls the /details endpoint
	 * until a newer measurement timestamp appears (or gives up after 30s).
	 *
	 * This mirrors the HA ha-grohe_smarthome BlueHomeCoordinator pattern:
	 * after sending get_current_measurement, the Grohe cloud needs time to
	 * fetch data from the device. We poll /details every 10s up to 3 times.
	 *
	 * A guard flag prevents multiple concurrent verify loops for the same device.
	 */
	_startBlueVerify(applianceId, locationId, roomId, oldTimestamp) {
		if (this._blueRefreshRunning.get(applianceId)) {
			this.log.debug(`Blue verify already running for ${applianceId}, skipping`);
			return;
		}

		this._blueRefreshRunning.set(applianceId, true);

		const POLL_INTERVAL_MS = 10000; // 10 seconds between checks
		const MAX_ATTEMPTS = 3; // total wait: up to 30s
		let attempt = 0;

		const poll = () => {
			attempt++;
			this.setTimeout(async () => {
				try {
					if (!this.client) {
						this.log.debug(`Blue verify for ${applianceId}: client gone, aborting`);
						this._blueRefreshRunning.delete(applianceId);
						return;
					}

					const details = await this.client.getApplianceDetails(locationId, roomId, applianceId);
					const newTimestamp = details?.data_latest?.measurement?.timestamp;
					const newM = details?.data_latest?.measurement || {};

					if (newTimestamp && newTimestamp !== oldTimestamp) {
						this.log.info(
							`Blue ${applianceId}: fresh data from /details ` +
								`(old=${oldTimestamp}, new=${newTimestamp}, ` +
								`remaining_filter=${newM.remaining_filter}, remaining_co2=${newM.remaining_co2})`,
						);
						await this._updateBlueStates(applianceId, newM, null, null);
						this._blueRefreshRunning.delete(applianceId);
						return;
					}

					if (attempt < MAX_ATTEMPTS) {
						this.log.debug(
							`Blue ${applianceId}: no new data yet (attempt ${attempt}/${MAX_ATTEMPTS}), retrying...`,
						);
						poll();
					} else {
						this.log.warn(
							`Blue ${applianceId}: no new measurement found after ${MAX_ATTEMPTS * (POLL_INTERVAL_MS / 1000)}s ` +
								`(timestamp still ${oldTimestamp || 'unknown'})`,
						);
						this._blueRefreshRunning.delete(applianceId);
					}
				} catch (err) {
					this.log.warn(`Blue verify for ${applianceId} failed: ${err.message}`);
					this._blueRefreshRunning.delete(applianceId);
				}
			}, POLL_INTERVAL_MS);
		};

		poll();
	}

	/* ================================================================== */
	/*  Status channel (all devices)                                      */
	/* ================================================================== */

	async _updateStatusChannel(id, status) {
		await this._ensureChannel(`${id}.status`, 'Status');

		if (status) {
			await this._setBool(`${id}.status`, 'online', 'Online', 'indicator.reachable', status.connection);
			// typedetector (vis, iot) only knows indicator.maintenance.unreach; online stays for existing scripts
			await this._setBool(
				`${id}.status`,
				'unreachable',
				'Unreachable',
				'indicator.maintenance.unreach',
				status.connection === undefined || status.connection === null ? undefined : !status.connection,
			);
			await this._setBool(
				`${id}.status`,
				'updateAvailable',
				'Update available',
				'indicator',
				status.update_available,
			);
			if (status.update_available !== undefined && status.update_available !== null) {
				this._updateAvailable.set(id, Boolean(status.update_available));
			}

			if (status.wifi_quality !== undefined) {
				await this._setNum(`${id}.status`, 'wifiQuality', 'WiFi quality', '', 'value', status.wifi_quality);
			}

			// Detect online/offline changes and send warning notifications
			if (this._notifyAny() && this.config.notifyOnWarnings && status.connection !== undefined) {
				const prev = this._deviceOnlineState.get(id);
				const cur = Boolean(status.connection);
				if (prev !== undefined && prev !== cur) {
					const dev = this.devices.get(id);
					const devName = dev?.name || id;
					const msgKey = cur ? 'deviceOnline' : 'deviceOffline';
					const text = getNotificationMessage(this, msgKey, { device: devName });
					raiseSystemNotification(this, 'deviceConnection', text);
					await sendNotification(this, text);
				}
				this._deviceOnlineState.set(id, cur);
			}
		}
	}

	/* ================================================================== */
	/*  Latest notification (all devices)                                 */
	/* ================================================================== */

	/**
	 * Whether any notification output is on: the messaging providers or the ioBroker
	 * notification system. The categories (alarms, warnings, …) apply to both.
	 *
	 * @returns {boolean} True when notifications are sent somewhere.
	 */
	_notifyAny() {
		return Boolean(this.config.notifyEnabled) || this.config.systemNotifyEnabled !== false;
	}

	/**
	 * Report a valve or control event (category 3) to the ioBroker notification system
	 * (severity info) and to the messaging providers.
	 *
	 * @param {string} text - The localized message.
	 */
	async _notifyControl(text) {
		raiseSystemNotification(this, 'deviceControl', text);
		await sendNotification(this, text);
	}

	async _updateLatestNotification(id, appliance) {
		const notifications = appliance.notifications || [];
		if (notifications.length === 0) {
			return;
		}

		const latest = notifications[0];
		const cat = latest.category;
		const type = latest.type ?? latest.notification_type;

		// Look up the human-readable notification text in the system language.
		// The Grohe API does not return message text – all clients build it locally.
		const typeText = getLocalizedNotificationType(this, cat, type);
		const catName = getLocalizedCategoryName(this, cat);

		this.log.debug(`Notification for ${id}: category=${cat}, type=${type}, text=${typeText}`);

		await this._ensureChannel(`${id}.notifications`, 'Notifications');
		await this._setStr(`${id}.notifications`, 'latestMessage', 'Latest notification message', 'text', typeText);
		await this._setStr(`${id}.notifications`, 'latestTimestamp', 'Timestamp', 'date', latest.timestamp);
		await this._setNum(`${id}.notifications`, 'latestCategory', 'Category', '', 'value', cat);
		await this._setStr(`${id}.notifications`, 'latestCategoryName', 'Category name', 'text', catName);
		await this._setNum(`${id}.notifications`, 'latestType', 'Notification type', '', 'value', type);

		// Push notification for new Grohe alarms (30), warnings (20) and latestMessage changes (under warnings category)
		if (this._notifyAny() && latest.timestamp) {
			const hadLastSeen = this._notifLastSeen.has(id);
			const lastSeen = this._notifLastSeen.get(id);
			if (lastSeen !== latest.timestamp) {
				this._notifLastSeen.set(id, latest.timestamp);

				// Skip startup baseline only on first poll to avoid flooding old notifications.
				// If a device gets its first notification later, it will still trigger.
				const shouldNotify = hadLastSeen || this.pollCount > 1;
				if (shouldNotify) {
					const dev = this.devices.get(id);
					const devName = dev?.name || id;

					if (cat === 30 && this.config.notifyOnAlarms) {
						const prefix = getNotificationMessage(this, 'alarmPrefix');
						raiseSystemNotification(this, 'deviceAlarm', `${prefix} – ${devName}: ${typeText}`);
						await sendNotification(this, `${prefix} – ${devName}: ${typeText}`);
					} else if (cat === 20 && this.config.notifyOnWarnings) {
						const prefix = getNotificationMessage(this, 'warningPrefix');
						raiseSystemNotification(this, 'deviceWarning', `${prefix} – ${devName}: ${typeText}`);
						await sendNotification(this, `${prefix} – ${devName}: ${typeText}`);
					} else if (this.config.notifyOnWarnings) {
						await sendNotification(
							this,
							getNotificationMessage(this, 'latestMessageChanged', {
								device: devName,
								message: typeText,
								timestamp: latest.timestamp,
							}),
						);
					}
				}
			}
		}
	}

	/* ================================================================== */
	/*  State changes (write commands)                                    */
	/* ================================================================== */

	async onStateChange(stateId, state) {
		if (!state || state.ack || !this.client) {
			return;
		}

		try {
			const parts = stateId.split('.');
			const applianceId = parts[2];
			const dev = this.devices.get(applianceId);
			if (!dev) {
				this.log.warn(`No device found for ${stateId}`);
				return;
			}

			const { locationId, roomId } = dev;
			const tail = parts.slice(3).join('.');

			// Sense Guard: valve open / close
			if ((tail === 'controls.valveOpen' || tail === 'controls.valveClose') && state.val) {
				await this._commandValve(stateId, dev, applianceId, tail === 'controls.valveOpen');
				return;
			}
			// Sense Guard: pressure measurement
			if (tail === 'controls.startPressureMeasurement' && state.val) {
				this.log.info(`Starting pressure measurement for ${applianceId}`);
				await this.client.startPressureMeasurement(locationId, roomId, applianceId);
				await this.setState(stateId, { val: false, ack: true });
				return;
			}
			// Ignore legacy state paths from earlier adapter versions
			if (tail.startsWith('snooze.') || tail.startsWith('sprinkler.')) {
				return;
			}
			// Sense Guard: start snooze
			if (tail === 'controls.snooze.start' && state.val) {
				const durState = await this.getStateAsync(`${this.namespace}.${applianceId}.controls.snooze.duration`);
				const requestedDuration = Number(durState?.val ?? 5);
				const duration = Number.isFinite(requestedDuration) ? Math.min(240, Math.max(1, requestedDuration)) : 5;
				this.log.info(`Starting snooze (${duration} min) for ${applianceId}`);
				await this.client.setSnooze(locationId, roomId, applianceId, duration);
				await this.setState(stateId, { val: false, ack: true });
				await this.setState(`${this.namespace}.${applianceId}.controls.snooze.active`, {
					val: true,
					ack: true,
				});
				return;
			}
			// Sense Guard: stop snooze
			if (tail === 'controls.snooze.stop' && state.val) {
				this.log.info(`Stopping snooze for ${applianceId}`);
				try {
					await this.client.deleteSnooze(locationId, roomId, applianceId);
				} catch (err) {
					if (err?.response?.status !== 404) {
						throw err;
					}
				}
				await this.setState(stateId, { val: false, ack: true });
				await this.setState(`${this.namespace}.${applianceId}.controls.snooze.active`, {
					val: false,
					ack: true,
				});
				return;
			}
			// Sense Guard: withdrawal amount limit
			if (tail === 'controls.withdrawalAmountLimit') {
				const requestedLimit = Number(state.val);
				const val = Number.isFinite(requestedLimit) ? Math.min(2000, Math.max(0, requestedLimit)) : 300;
				// Only the last value within the wait time is sent (e.g. while typing in a UI)
				const pendingTimer = this.withdrawalLimitTimers.get(applianceId);
				if (pendingTimer) {
					this.clearTimeout(pendingTimer);
				}
				const timer = this.setTimeout(async () => {
					// Entry stays in the map until the write is done, so a parallel poll can't reset the value
					try {
						if (!this.client) {
							return;
						}
						const fields = { withdrawel_amount_limit: val };
						this.log.info(`Setting withdrawal amount limit to ${val}l for ${applianceId}`);
						this._rememberConfigWrite(applianceId, fields);
						const resp = await this.client.setApplianceConfig(locationId, roomId, applianceId, fields);
						const confirmed =
							resp?.config &&
							this._isConfirmedConfigValue(applianceId, resp.config, 'withdrawel_amount_limit');
						await this.setState(stateId, {
							val: confirmed ? Number(resp.config.withdrawel_amount_limit) : val,
							ack: true,
						});
					} catch (err) {
						this.log.error(`Action failed (${stateId}): ${describeCommandError(err)}`);
					} finally {
						if (this.withdrawalLimitTimers.get(applianceId) === timer) {
							this.withdrawalLimitTimers.delete(applianceId);
						}
					}
				}, WITHDRAWAL_LIMIT_DELAY_MS);
				this.withdrawalLimitTimers.set(applianceId, timer);
				return;
			}
			// Sense Guard: sprinkler – save button sends all values in one call
			if (tail === 'controls.sprinkler.save' && state.val) {
				const base = `${this.namespace}.${applianceId}.controls.sprinkler`;
				const startH = await this.getStateAsync(`${base}.startHour`);
				const startM = await this.getStateAsync(`${base}.startMinute`);
				const stopH = await this.getStateAsync(`${base}.stopHour`);
				const stopM = await this.getStateAsync(`${base}.stopMinute`);
				const startHour = Number(startH?.val ?? 0);
				const startMinute = Number(startM?.val ?? 0);
				const stopHour = Number(stopH?.val ?? 23);
				const stopMinute = Number(stopM?.val ?? 59);
				const startTime = Math.min(
					1439,
					Math.max(
						0,
						(Number.isFinite(startHour) ? startHour : 0) * 60 +
							(Number.isFinite(startMinute) ? startMinute : 0),
					),
				);
				const stopTime = Math.min(
					1439,
					Math.max(
						0,
						(Number.isFinite(stopHour) ? stopHour : 23) * 60 +
							(Number.isFinite(stopMinute) ? stopMinute : 59),
					),
				);
				const configFields = {
					sprinkler_mode_start_time: startTime,
					sprinkler_mode_stop_time: stopTime,
				};
				for (const day of SPRINKLER_DAYS) {
					const cap = day.charAt(0).toUpperCase() + day.slice(1);
					const daySt = await this.getStateAsync(`${base}.active${cap}`);
					configFields[`sprinkler_mode_active_${day}`] = !!daySt?.val;
				}
				this.log.info(`Saving sprinkler settings for ${applianceId}`);
				this._rememberConfigWrite(applianceId, configFields);
				const resp = await this.client.setApplianceConfig(locationId, roomId, applianceId, configFields);
				await this.setState(stateId, { val: false, ack: true });
				// Take the device's answer as the new state (falls back to what was sent)
				await this._applySenseGuardConfig(applianceId, resp?.config || configFields, true);
				return;
			}
			// Sense Guard: sprinkler field changed – acknowledge locally, mark as unsaved, no API call
			if (tail.startsWith('controls.sprinkler.')) {
				await this.setState(stateId, { val: state.val, ack: true });
				if (tail !== 'controls.sprinkler.save' && tail !== 'controls.sprinkler.pending') {
					await this.setState(`${this.namespace}.${applianceId}.controls.sprinkler.pending`, {
						val: true,
						ack: true,
					});
				}
				return;
			}
			// Blue: dispense trigger
			if (tail === 'controls.dispenseTrigger' && state.val) {
				const typeState = await this.getStateAsync(`${this.namespace}.${applianceId}.controls.tapType`);
				const amountState = await this.getStateAsync(`${this.namespace}.${applianceId}.controls.tapAmount`);
				const tapType = Number(typeState?.val ?? 1);
				const rawAmount = Number(amountState?.val ?? 250);
				const tapAmount = Math.min(2000, Math.max(50, Math.round(rawAmount / 50) * 50));

				this.log.info(`Dispensing: type=${tapType} amount=${tapAmount}ml for ${applianceId}`);
				await this.client.tapWater(locationId, roomId, applianceId, tapType, tapAmount);
				await this.setState(stateId, { val: false, ack: true });
				if (this.config.notifyOnControl) {
					const tapTypeNames = {
						1: getNotificationMessage(this, 'tapStill'),
						2: getNotificationMessage(this, 'tapMedium'),
						3: getNotificationMessage(this, 'tapCarbonated'),
					};
					const typeName = tapTypeNames[tapType] || String(tapType);
					await this._notifyControl(
						getNotificationMessage(this, 'waterDispensed', {
							device: dev.name || applianceId,
							amount: tapAmount,
							type: typeName,
						}),
					);
				}
				return;
			}
			// Blue: reset CO2
			if (tail === 'controls.resetCo2' && state.val) {
				this.log.info(`Resetting CO₂ for ${applianceId}`);
				await this.client.resetCo2(locationId, roomId, applianceId);
				await this.setState(stateId, { val: false, ack: true });
				return;
			}
			// Blue: reset Filter
			if (tail === 'controls.resetFilter' && state.val) {
				this.log.info(`Resetting filter for ${applianceId}`);
				await this.client.resetFilter(locationId, roomId, applianceId);
				await this.setState(stateId, { val: false, ack: true });
				return;
			}
		} catch (err) {
			this.log.error(`Action failed (${stateId}): ${describeCommandError(err)}`);
		}
	}

	/**
	 * Open or close the valve of a Sense Guard. The Grohe cloud answers HTTP 408 when the
	 * appliance does not confirm in time, although the valve often moves anyway: then the
	 * read back state decides whether the command worked.
	 *
	 * @param {string} stateId - The button state that triggered the command.
	 * @param {{locationId: string, roomId: string, name?: string}} dev - The appliance.
	 * @param {string} applianceId - The appliance ID.
	 * @param {boolean} open - True to open, false to close the valve.
	 */
	async _commandValve(stateId, dev, applianceId, open) {
		if (!this.client) {
			return;
		}
		const { locationId, roomId } = dev;
		const devName = dev.name || applianceId;
		this.log.info(`${open ? 'Opening' : 'Closing'} valve for ${applianceId}`);
		let error;
		try {
			await this.client.setValve(locationId, roomId, applianceId, open);
		} catch (err) {
			error = err;
		}
		// Reset the button in any case, so the next press triggers again
		await this.setState(stateId, { val: false, ack: true });
		const valveOpen = await this._readbackCommand(applianceId, locationId, roomId);

		if (valveCommandOutcome(error, valveOpen, open) === 'confirmedAfterTimeout') {
			this.log.warn(
				`Grohe did not confirm the valve command for ${devName} in time (${commandErrorStatus(error) ? `HTTP ${commandErrorStatus(error)}` : 'timeout'}), but reports the valve as ${open ? 'open' : 'closed'} now`,
			);
			error = undefined;
		}
		if (!error) {
			if (this.config.notifyOnControl) {
				await this._notifyControl(
					getNotificationMessage(this, open ? 'valveOpened' : 'valveClosed', { device: devName }),
				);
			}
			return;
		}

		this.log.error(
			`Could not ${open ? 'open' : 'close'} the valve of ${devName}: ${describeCommandError(error)} Try again if the valve did not move.`,
		);
		if (this.config.notifyOnWarnings) {
			const status = commandErrorStatus(error);
			const reason = isCommandTimeout(error)
				? getNotificationMessage(this, 'reason408')
				: status
					? `HTTP ${status}`
					: error?.message || String(error);
			const text = getNotificationMessage(this, open ? 'valveOpenFailed' : 'valveCloseFailed', {
				device: devName,
				reason,
			});
			raiseSystemNotification(this, 'deviceWarning', text);
			await sendNotification(this, text);
		}
	}

	/* ================================================================== */
	/*  Immediate readback after commands                                 */
	/* ================================================================== */

	/**
	 * Re-read the command endpoint after a valve command to update the
	 * valveOpen state immediately instead of waiting for the next poll.
	 *
	 * @param {string} applianceId - The appliance ID.
	 * @param {string} locationId - The location ID.
	 * @param {string} roomId - The room ID.
	 * @returns {Promise<boolean|undefined>} The valve state reported by Grohe, undefined if unknown.
	 */
	async _readbackCommand(applianceId, locationId, roomId) {
		try {
			if (this.client) {
				const cmd = await this.client.getApplianceCommand(locationId, roomId, applianceId);
				const valveOpen = cmd?.command?.valve_open;
				await this._setBool(applianceId, 'valveOpen', 'Valve open', 'indicator', valveOpen);
				this.log.debug(`Readback after command: valveOpen=${valveOpen} for ${applianceId}`);
				return typeof valveOpen === 'boolean' ? valveOpen : undefined;
			}
		} catch (err) {
			this.log.warn(`Readback command for ${applianceId} failed: ${err.message}`);
		}
		return undefined;
	}

	/* ================================================================== */
	/*  Total water consumption (via /data/aggregated)                    */
	/* ================================================================== */

	/**
	 * Calculate total water consumption from the aggregated data API.
	 * The dashboard API does NOT provide total_water_consumption reliably.
	 * This mirrors the HA guard_coordinator.py approach (v0.4.0):
	 * - The total up to yesterday is kept by a WaterConsumptionTracker and stored in
	 *   `consumption.totalWaterConsumptionSync`, so the history is only fetched once
	 *   (in calendar-year chunks) and afterwards only the recent months once per day.
	 * - Every 5th poll: fetch today's consumption (groupBy=day)
	 * - Total = total up to yesterday + today's live value
	 * On errors the state keeps its last value.
	 */
	async _updateTotalConsumption(applianceId, locationId, roomId, appliance) {
		try {
			if (!this.client) {
				this.log.debug(`Skipping total consumption for ${applianceId}: client not initialized`);
				return;
			}
			const installDate = appliance.installation_date || appliance.register_date;
			if (!installDate || isNaN(new Date(installDate).getTime())) {
				this.log.debug(`No installation_date for ${applianceId}, cannot calculate total consumption`);
				return;
			}

			const tracker = await this._getConsumptionTracker(applianceId, locationId, roomId);
			await tracker.sync(this._localDateStr(new Date(installDate)));

			const todayStr = this._localDateStr(new Date());
			const todayData = await this.client.getApplianceData(
				locationId,
				roomId,
				applianceId,
				todayStr,
				todayStr,
				'day',
			);
			const todayConsumption = this._sumWithdrawals(todayData);

			const totalTillYesterday = tracker.totalUntil(addDays(todayStr, -1));
			if (totalTillYesterday === null) {
				return;
			}
			const total = Math.round((totalTillYesterday + todayConsumption) * 100) / 100;
			this.log.debug(
				`Water consumption for ${applianceId}: till yesterday ${totalTillYesterday}l, today ${todayConsumption}l, total ${total}l`,
			);
			await this._setNum(
				`${applianceId}.consumption`,
				'totalWaterConsumption',
				'Total water consumption',
				'l',
				'value',
				total,
			);
		} catch (err) {
			const status = err?.response?.status;
			this.log.warn(
				`Could not update the total water consumption of ${applianceId}, keeping the last value: ` +
					`${status ? `HTTP ${status} ` : ''}${err.message}`,
			);
		}
	}

	/**
	 * Get (or create) the persistent consumption tracker of a Sense Guard.
	 *
	 * @param {string} applianceId - The appliance ID
	 * @param {string} locationId - The location ID
	 * @param {string} roomId - The room ID
	 */
	async _getConsumptionTracker(applianceId, locationId, roomId) {
		let tracker = this.consumptionTrackers.get(applianceId);
		if (tracker) {
			return tracker;
		}

		const syncId = `${applianceId}.consumption.totalWaterConsumptionSync`;
		await this._ensureState(syncId, {
			name: 'Total water consumption (sync data)',
			type: 'string',
			role: 'json',
			read: true,
			write: false,
		});

		tracker = new WaterConsumptionTracker({
			applianceId,
			log: this.log,
			today: () => this._localDateStr(new Date()),
			fetchTotal: async (start, end, groupBy) => {
				// Long ranges (a year of history) can exceed the default timeout
				if (!this.client) {
					throw new Error('Client not initialized');
				}
				const data = await this.client.getApplianceData(locationId, roomId, applianceId, start, end, groupBy, {
					timeout: HISTORICAL_CONSUMPTION_TIMEOUT_MS,
				});
				if (!data || typeof data !== 'object') {
					// An empty answer is not "no consumption" – it must not be stored as 0
					throw new Error(`Grohe returned no aggregated data for ${start} – ${end}`);
				}
				return this._sumWithdrawals(data);
			},
			load: async () => {
				const state = await this.getStateAsync(syncId);
				if (!state?.val) {
					return null;
				}
				try {
					return JSON.parse(String(state.val));
				} catch {
					return {};
				}
			},
			save: async data => {
				await this.setState(syncId, { val: JSON.stringify(data), ack: true });
			},
		});
		this.consumptionTrackers.set(applianceId, tracker);
		return tracker;
	}

	/**
	 * Format a date as YYYY-MM-DD in local time (toISOString() would use UTC and
	 * return the previous day shortly after local midnight).
	 *
	 * @param {Date} date - Date to format
	 * @returns {string} Local date string
	 */
	_localDateStr(date) {
		const pad = n => String(n).padStart(2, '0');
		return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	}

	/**
	 * Sum all waterconsumption values from an aggregated data response.
	 */
	_sumWithdrawals(aggData) {
		const withdrawals = aggData?.data?.withdrawals;
		if (!Array.isArray(withdrawals)) {
			return 0;
		}
		let sum = 0;
		for (const w of withdrawals) {
			sum += w.waterconsumption || 0;
		}
		return sum;
	}

	/* ================================================================== */
	/*  Persist / read refresh token (encrypted in state)                 */
	/* ================================================================== */

	async _persistRefreshToken(newToken) {
		const nt = String(newToken || '').trim();
		if (!nt) {
			return;
		}
		const encrypted = this.encrypt(nt);
		const current = await this.getStateAsync('auth.refreshToken');
		const currentVal = String(current?.val || '');
		if (currentVal === `enc:${encrypted}`) {
			return;
		}
		await this.setState('auth.refreshToken', { val: `enc:${encrypted}`, ack: true });
		this.log.debug('Refresh token saved (encrypted)');
	}

	async _readRefreshToken() {
		const state = await this.getStateAsync('auth.refreshToken');
		let raw = String(state?.val || '').trim();
		if (!raw) {
			return '';
		}
		// Encrypted tokens are prefixed with "enc:"
		if (raw.startsWith('enc:')) {
			return this.decrypt(raw.substring(4));
		}
		// Legacy: unencrypted token from older version – migrate to encrypted
		this.log.debug('Migrating unencrypted refresh token to encrypted storage');
		await this._persistRefreshToken(raw);
		return raw;
	}

	/* ================================================================== */
	/*  Object helpers                                                    */
	/* ================================================================== */

	_getDeviceIcon(type) {
		switch (type) {
			case 'SENSE':
				return 'admin/grohe-sense.png';
			case 'SENSE_GUARD':
				return 'admin/grohe-sense-guard.png';
			case 'BLUE_HOME':
			case 'BLUE_PROFESSIONAL':
				return 'admin/grohe-blue.png';
			default:
				return 'admin/grohe-smarthome.png';
		}
	}

	async _ensureDevice(id, name, type) {
		const obj = await this.getObjectAsync(id);
		const icon = this._getDeviceIcon(type);
		const onlineId = `${this.namespace}.${id}.status.online`;
		if (!obj) {
			await this.setObject(id, {
				type: 'device',
				common: {
					name: `${name}`,
					icon,
					statusStates: { onlineId },
				},
				native: { type },
			});
		} else if (!obj.common?.icon || !obj.common?.statusStates?.onlineId) {
			await this.extendObjectAsync(id, {
				common: {
					icon,
					statusStates: { onlineId },
				},
			});
		}
	}

	async _ensureChannel(id, name) {
		const obj = await this.getObjectAsync(id);
		if (!obj) {
			await this.setObject(id, { type: 'channel', common: { name }, native: {} });
		}
	}

	async _ensureState(id, common) {
		await this.extendObjectAsync(id, { type: 'state', common, native: {} });
	}

	async _setNum(devId, name, label, unit, role, value) {
		const sid = `${devId}.${name}`;
		const common = { name: label, type: 'number', role, read: true, write: false };
		if (unit) {
			common.unit = unit;
		}
		await this._ensureState(sid, common);
		if (value !== undefined && value !== null) {
			await this.setState(sid, { val: Number(value), ack: true });
		}
	}

	async _setBool(devId, name, label, role, value) {
		const sid = `${devId}.${name}`;
		await this._ensureState(sid, { name: label, type: 'boolean', role, read: true, write: false });
		if (value !== undefined && value !== null) {
			await this.setState(sid, { val: !!value, ack: true });
		}
	}

	async _setStr(devId, name, label, role, value) {
		const sid = `${devId}.${name}`;
		await this._ensureState(sid, { name: label, type: 'string', role, read: true, write: false });
		if (value !== undefined && value !== null) {
			await this.setState(sid, { val: String(value), ack: true });
		}
	}

	async _ensureWritableBool(devId, name, label, role) {
		const sid = `${devId}.${name}`;
		await this._ensureState(sid, { name: label, type: 'boolean', role, read: true, write: true });
		await this.subscribeStatesAsync(sid);
	}

	async _ensureWritableNum(devId, name, label, role, def, options = {}) {
		const sid = `${devId}.${name}`;
		await this._ensureState(sid, { name: label, type: 'number', role, read: true, write: true, def, ...options });
		await this.subscribeStatesAsync(sid);
	}

	/**
	 * The status for the answer to getHealth, with the names of the appliances that have an update.
	 *
	 * @returns {Parameters<typeof health.collectHealth>[0]} status
	 */
	_healthStatus() {
		const updatesAvailable = [];
		for (const [id, available] of this._updateAvailable) {
			if (available && this.devices?.has(id)) {
				updatesAvailable.push(this.devices.get(id)?.name || id);
			}
		}
		return { ...this._health, updatesAvailable };
	}

	/* ================================================================== */
	/*  Device Management messages                                        */
	/* ================================================================== */

	onMessage(obj) {
		if (obj?.command === 'help') {
			// description of the instance for agents (common.supportedMessages.help, e.g. pi-agent adapter_help)
			if (obj.callback) {
				this.sendTo(obj.from, obj.command, getAdapterHelp(this.namespace, this.config), obj.callback);
			}
			return;
		}
		if (obj?.command === health.COMMAND) {
			// system health of admin (common.supportedMessages.health): conditions only the adapter knows
			if (obj.callback) {
				this.sendTo(obj.from, obj.command, health.collectHealth(this._healthStatus()), obj.callback);
			}
			return;
		}
		if (obj?.command === stateUsages.COMMAND) {
			// objects tab "Used in" of admin (common.supportedMessages.stateUsages)
			if (obj.callback) {
				this.sendTo(
					obj.from,
					obj.command,
					stateUsages.collectStateUsages(this.namespace, this.config, obj.message),
					obj.callback,
				);
			}
			return;
		}
		if (obj?.command === 'getDevices') {
			// settings of the web component (selectSendTo)
			getDeviceOptions(this)
				.catch(e => {
					this.log.warn(`Listing appliances failed: ${e?.message || e}`);
					return [];
				})
				.then(options => obj.callback && this.sendTo(obj.from, obj.command, options, obj.callback));
			return;
		}
		// dm:* is answered by dm-utils itself: DeviceManagement listens to 'message' on its own
		if (!String(obj?.command || '').startsWith('dm:')) {
			// every message with a callback gets an answer, also an unknown command (adapterhelp.md)
			if (obj?.callback) {
				this.sendTo(obj.from, obj.command, { error: `Unknown command: ${obj.command}` }, obj.callback);
			}
		}
	}

	/* ================================================================== */
	/*  Cleanup                                                           */
	/* ================================================================== */

	onUnload(callback) {
		try {
			if (this.pollTimer) {
				this.clearTimeout(this.pollTimer);
			}
			this._blueRefreshRunning.clear();
			for (const timer of this.withdrawalLimitTimers.values()) {
				this.clearTimeout(timer);
			}
			this.withdrawalLimitTimers.clear();
			this.configWrites.clear();
			this.client = null;
			callback();
		} catch {
			callback();
		}
	}
}

if (require.main !== module) {
	module.exports = options => new GroheSmarthome(options);
} else {
	new GroheSmarthome();
}
