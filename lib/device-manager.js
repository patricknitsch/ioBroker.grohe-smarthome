'use strict';

const { DeviceManagement } = require('@iobroker/dm-utils');
const FULL_WIDTH_SIZE = 12;
const STATIC_INFO_FONT_SIZE = 16;
const HALF_WIDTH_SIZE = 6;
/** Width of the label column of the Controls tab */
const CONTROL_LABEL_SIZE = 3;
/** Font size for items displayed on the device tile (Kachel), as in the Shelly adapter */
const TILE_ITEM_FONT_SIZE = 12;

/**
 * ioBroker Device Manager integration for the Grohe Smarthome adapter.
 * Provides per-device tiles and tabbed detail views for Sense, Sense Guard, and Blue devices.
 */
class GroheDeviceManagement extends DeviceManagement {
	/**
	 * Forwards an incoming adapter message to the dm-utils message handler.
	 *
	 * @param {object} obj - The ioBroker message object
	 */
	handleAdapterMessage(obj) {
		this['onMessage'](obj);
	}

	/**
	 * Returns instance-level metadata consumed by the Device Manager UI.
	 *
	 * @returns {object} Instance info object
	 */
	getInstanceInfo() {
		return {
			...super.getInstanceInfo(),
			identifierLabel: {
				en: 'Appliance ID',
				de: 'Geräte-ID',
			},
			smallCards: true,
		};
	}

	/**
	 * Loads all registered Grohe appliances and registers them with the Device Manager context.
	 *
	 * @param {object} context - The Device Manager load context
	 */
	async loadDevices(context) {
		const devices = await this.adapter.getDevicesAsync();
		const prefix = `${this.adapter.namespace}.`;
		const adapterDevices = devices.filter(
			device => device.type === 'device' && String(device._id || '').startsWith(prefix),
		);

		context.setTotalDevices(adapterDevices.length);

		for (const device of adapterDevices) {
			const applianceId = String(device._id).slice(prefix.length);
			const name = device.common?.name || applianceId;
			const type = String(device.native?.type || 'UNKNOWN');
			const template = this._getDeviceTemplate(type, applianceId);
			const onlineState = await this.adapter.getStateAsync(
				`${this.adapter.namespace}.${applianceId}.status.online`,
			);
			const isOnline = onlineState?.val === true;

			context.addDevice({
				id: applianceId,
				name,
				icon: `/adapter/${this.adapter.name}/${this._getDeviceIcon(type)}`,
				color: !isOnline ? '#fff' : undefined,
				backgroundColor: !isOnline ? '#f44336' : undefined,
				status: template.statusItems,
				hasDetails: true,
				customInfo: {
					id: `card/${applianceId}`,
					schema: {
						type: 'panel',
						items: template.mainTileItems,
					},
				},
				group: {
					key: `type/${type}`,
					name: this._getTypeLabel(type),
				},
				actions: [],
			});
		}
	}

	/**
	 * Returns the icon filename for the given appliance type.
	 *
	 * @param {string} type - The appliance type string
	 * @returns {string} Icon filename
	 */
	_getDeviceIcon(type) {
		switch (type) {
			case 'SENSE':
				return 'grohe-sense.png';
			case 'SENSE_GUARD':
				return 'grohe-sense-guard.png';
			case 'BLUE_HOME':
			case 'BLUE_PROFESSIONAL':
				return 'grohe-blue.png';
			default:
				return 'grohe-smarthome.png';
		}
	}

	/**
	 * Returns the full detail schema (Info + optional Controls tabs) for a single device.
	 *
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {Promise<object>} Detail schema object
	 */
	async getDeviceDetails(deviceId) {
		const objectId = `${this.adapter.namespace}.${deviceId}`;
		const obj = await this.adapter.getObjectAsync(objectId);
		const type = String(obj?.native?.type || 'UNKNOWN');
		const template = this._getDeviceTemplate(type, deviceId);

		const details = {
			id: String(deviceId),
			schema: {
				type: 'tabs',
				items: {
					_tab_info: {
						type: 'panel',
						label: { en: 'Info', de: 'Info' },
						innerStyle: { maxWidth: 450 },
						items: template.infoTabItems,
					},
				},
			},
		};

		if (template.hasControls) {
			details.schema.items._tab_controls = {
				type: 'panel',
				label: { en: 'Controls', de: 'Steuerung' },
				innerStyle: { maxWidth: 560 },
				items: template.controlTabItems,
			};
		}

		return details;
	}

	/**
	 * Selects the correct per-type template for a device.
	 *
	 * @param {string} type - The appliance type string (e.g. 'SENSE', 'SENSE_GUARD')
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {object} Template object with statusItems, mainTileItems, infoTabItems, controlTabItems, hasControls
	 */
	_getDeviceTemplate(type, deviceId) {
		const fullId = `${this.adapter.namespace}.${deviceId}`;

		if (type === 'SENSE') {
			return this._getSenseTemplate(fullId, deviceId);
		}
		if (type === 'SENSE_GUARD') {
			return this._getGuardTemplate(fullId, deviceId);
		}
		if (type === 'BLUE_HOME' || type === 'BLUE_PROFESSIONAL') {
			return this._getBlueTemplate(fullId, deviceId, type);
		}
		return this._getDefaultTemplate(fullId, deviceId);
	}

	/**
	 * Returns the common status items (connection, rssi) used by all device templates.
	 *
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {object} Status items object
	 */
	_getCommonStatusItems(deviceId) {
		return {
			connection: {
				stateId: `${this.adapter.namespace}.${deviceId}.status.online`,
				mapping: { true: 'connected', false: 'disconnected' },
			},
			rssi: { stateId: `${this.adapter.namespace}.${deviceId}.status.wifiQuality` },
		};
	}

	/**
	 * Returns the common Info-tab items shared by all device templates.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} type - The appliance type string
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {object} Info tab items object
	 */
	_getCommonInfoTabItems(fullId, type, deviceId) {
		return {
			_h1: this._headerItem({ en: 'General', de: 'Allgemein' }),
			_d1: this._dividerItem(),
			applianceId: this._staticInfoItem({ en: 'Appliance ID', de: 'Geräte-ID' }, String(deviceId)),
			deviceType: this._staticInfoItem({ en: 'Type', de: 'Typ' }, this._getTypeLabel(type)),
			online: this._boolStateItem(`${fullId}.status.online`, { en: 'Online', de: 'Online' }),
			updateAvailable: this._boolStateItem(`${fullId}.status.updateAvailable`, {
				en: 'Update available',
				de: 'Update verfügbar',
			}),
			wifiQuality: this._stateItem(`${fullId}.status.wifiQuality`, { en: 'WiFi quality', de: 'WLAN-Qualität' }),
			latestNotification: this._stateItem(`${fullId}.notifications.latestMessage`, {
				en: 'Latest notification',
				de: 'Letzte Meldung',
			}),
			latestNotificationTime: this._stateItem(`${fullId}.notifications.latestTimestamp`, {
				en: 'Notification timestamp',
				de: 'Zeitstempel Meldung',
			}),
		};
	}

	/**
	 * Returns the tile and detail template for a Grohe Sense device.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {object} Template object
	 */
	_getSenseTemplate(fullId, deviceId) {
		return {
			statusItems: {
				...this._getCommonStatusItems(deviceId),
				battery: { stateId: `${this.adapter.namespace}.${deviceId}.battery` },
			},
			mainTileItems: {
				temperature: this._tileStateItem(
					`${fullId}.temperature`,
					{ en: 'Temperature', de: 'Temperatur' },
					'°C',
				),
				humidity: this._tileStateItem(`${fullId}.humidity`, { en: 'Humidity', de: 'Luftfeuchte' }, '%'),
				battery: this._tileStateItem(`${fullId}.battery`, { en: 'Battery', de: 'Batterie' }, '%'),
			},
			infoTabItems: {
				...this._getCommonInfoTabItems(fullId, 'SENSE', deviceId),
				_h2: this._headerItem({ en: 'Measurements', de: 'Messungen' }),
				_d2: this._dividerItem(),
				temperature: this._stateItem(`${fullId}.temperature`, { en: 'Temperature', de: 'Temperatur' }, '°C'),
				humidity: this._stateItem(`${fullId}.humidity`, { en: 'Humidity', de: 'Luftfeuchte' }, '%'),
				battery: this._stateItem(`${fullId}.battery`, { en: 'Battery', de: 'Batterie' }, '%'),
				lastMeasurement: this._stateItem(`${fullId}.lastMeasurement`, {
					en: 'Last measurement',
					de: 'Letzte Messung',
				}),
			},
			controlTabItems: {},
			hasControls: false,
		};
	}

	/**
	 * Returns the tile and detail template for a Grohe Sense Guard device.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {object} Template object
	 */
	_getGuardTemplate(fullId, deviceId) {
		return {
			statusItems: {
				...this._getCommonStatusItems(deviceId),
				warning: {
					stateId: `${this.adapter.namespace}.${deviceId}.valveOpen`,
					mapping: { false: true, true: false },
				},
			},
			mainTileItems: {
				temperature: this._tileStateItem(
					`${fullId}.temperature`,
					{ en: 'Water temperature', de: 'Wassertemperatur' },
					'°C',
				),
				flowRate: this._tileStateItem(`${fullId}.flowRate`, { en: 'Flow rate', de: 'Durchfluss' }, 'l/min'),
				pressure: this._tileStateItem(`${fullId}.pressure`, { en: 'Pressure', de: 'Druck' }, 'bar'),
				consumption: this._tileStateItem(
					`${fullId}.consumption.daily`,
					{ en: 'Daily consumption', de: 'Tagesverbrauch' },
					'l',
				),
				valveOpen: this._tileSetStateItem(
					`${fullId}.controls.valveOpen`,
					{ en: '🚰 Open', de: '🚰 Offen' },
					true,
				),
				valveClose: this._tileSetStateItem(
					`${fullId}.controls.valveClose`,
					{ en: '🚱 Close', de: '🚱 Zu' },
					false,
				),
			},
			infoTabItems: {
				...this._getCommonInfoTabItems(fullId, 'SENSE_GUARD', deviceId),
				_h2: this._headerItem({ en: 'Measurements', de: 'Messungen' }),
				_d2: this._dividerItem(),
				valveOpen: this._boolStateItem(`${fullId}.valveOpen`, { en: 'Valve open', de: 'Ventil offen' }),
				temperature: this._stateItem(
					`${fullId}.temperature`,
					{ en: 'Water temperature', de: 'Wassertemperatur' },
					'°C',
				),
				flowRate: this._stateItem(`${fullId}.flowRate`, { en: 'Flow rate', de: 'Durchfluss' }, 'l/min'),
				pressure: this._stateItem(`${fullId}.pressure`, { en: 'Pressure', de: 'Druck' }, 'bar'),
				dailyConsumption: this._stateItem(
					`${fullId}.consumption.daily`,
					{ en: 'Daily consumption', de: 'Tagesverbrauch' },
					'l',
				),
				totalConsumption: this._stateItem(
					`${fullId}.consumption.totalWaterConsumption`,
					{ en: 'Total consumption', de: 'Gesamtverbrauch' },
					'l',
				),
				pressureDrop: this._stateItem(
					`${fullId}.pressureMeasurement.dropOfPressure`,
					{ en: 'Pressure drop', de: 'Druckabfall' },
					'bar',
				),
			},
			controlTabItems: {
				// one compact row per function: label left, inputs and small buttons beside it
				...this._ctlLabel('valve', { en: 'Valve', de: 'Ventil' }),
				valveOpen: this._ctlButton(`${fullId}.controls.valveOpen`, { en: 'Open', de: 'Öffnen' }, 6, 3),
				valveClose: this._ctlButton(`${fullId}.controls.valveClose`, { en: 'Close', de: 'Schließen' }, 6, 3),

				...this._ctlLabel('pressure', { en: 'Pipe check', de: 'Leitungscheck' }),
				startPressureMeasurement: this._ctlButton(
					`${fullId}.controls.startPressureMeasurement`,
					{ en: 'Start', de: 'Starten' },
					12,
					3,
				),
				_pressureHint: this._ctlHint(
					{ en: 'Only with the valve closed', de: 'Nur bei geschlossenem Ventil' },
					6,
				),

				...this._ctlLabel('snooze', { en: 'Snooze', de: 'Snooze' }),
				snoozeDuration: this._ctlInput(
					`${fullId}.controls.snooze.duration`,
					{ en: 'Duration', de: 'Dauer' },
					4,
					3,
					{ min: 1, max: 240, unit: 'min' },
				),
				snoozeStart: this._ctlButton(`${fullId}.controls.snooze.start`, { en: 'Start', de: 'Starten' }, 4, 3),
				snoozeStop: this._ctlButton(`${fullId}.controls.snooze.stop`, { en: 'Stop', de: 'Beenden' }, 4, 3),
				...this._ctlSpacer('snooze'),
				snoozeActive: this._ctlStatus(
					`${fullId}.controls.snooze.active`,
					{ en: 'Snooze active', de: 'Snooze aktiv' },
					{ en: 'Snooze inactive', de: 'Snooze inaktiv' },
					12,
					9,
				),

				...this._ctlLabel('withdrawal', { en: 'Water limit', de: 'Entnahmelimit' }),
				withdrawalAmountLimit: this._ctlInput(
					`${fullId}.controls.withdrawalAmountLimit`,
					{ en: 'Withdrawal amount', de: 'Entnahmemenge' },
					12,
					6,
					{ min: 0, max: 2000, unit: 'l' },
				),

				headerSprinkler: this._ctlHeader({ en: 'Sprinkler mode', de: 'Bewässerungsmodus' }),
				...this._ctlLabel('sprinklerStart', { en: 'Start', de: 'Start' }),
				sprinklerStartHour: this._ctlInput(
					`${fullId}.controls.sprinkler.startHour`,
					{ en: 'Hour', de: 'Stunde' },
					6,
					3,
					{ min: 0, max: 23, unit: 'h' },
				),
				sprinklerStartMinute: this._ctlInput(
					`${fullId}.controls.sprinkler.startMinute`,
					{ en: 'Minute', de: 'Minute' },
					6,
					3,
					{ min: 0, max: 59, unit: 'min' },
				),
				...this._ctlLabel('sprinklerStop', { en: 'Stop', de: 'Stopp' }),
				sprinklerStopHour: this._ctlInput(
					`${fullId}.controls.sprinkler.stopHour`,
					{ en: 'Hour', de: 'Stunde' },
					6,
					3,
					{ min: 0, max: 23, unit: 'h' },
				),
				sprinklerStopMinute: this._ctlInput(
					`${fullId}.controls.sprinkler.stopMinute`,
					{ en: 'Minute', de: 'Minute' },
					6,
					3,
					{ min: 0, max: 59, unit: 'min' },
				),
				...this._ctlLabel('sprinklerDays', { en: 'Days', de: 'Tage' }),
				sprinklerMonday: this._ctlDay(`${fullId}.controls.sprinkler.activeMonday`, { en: 'Mon', de: 'Mo' }),
				sprinklerTuesday: this._ctlDay(`${fullId}.controls.sprinkler.activeTuesday`, { en: 'Tue', de: 'Di' }),
				sprinklerWednesday: this._ctlDay(`${fullId}.controls.sprinkler.activeWednesday`, {
					en: 'Wed',
					de: 'Mi',
				}),
				sprinklerThursday: this._ctlDay(`${fullId}.controls.sprinkler.activeThursday`, {
					en: 'Thu',
					de: 'Do',
				}),
				...this._ctlSpacer('sprinklerDays2'),
				sprinklerFriday: this._ctlDay(`${fullId}.controls.sprinkler.activeFriday`, { en: 'Fri', de: 'Fr' }),
				sprinklerSaturday: this._ctlDay(`${fullId}.controls.sprinkler.activeSaturday`, {
					en: 'Sat',
					de: 'Sa',
				}),
				sprinklerSunday: this._ctlDay(`${fullId}.controls.sprinkler.activeSunday`, { en: 'Sun', de: 'So' }),
				...this._ctlSpacer('sprinklerSave'),
				sprinklerPending: {
					...this._ctlStatus(
						`${fullId}.controls.sprinkler.pending`,
						{ en: 'Unsaved changes', de: 'Ungespeicherte Änderungen' },
						{ en: 'Saved', de: 'Gespeichert' },
						6,
						6,
					),
					trueTextStyle: { color: 'orange' },
				},
				sprinklerSave: this._ctlButton(
					`${fullId}.controls.sprinkler.save`,
					{ en: 'Save', de: 'Speichern' },
					6,
					3,
				),
			},
			hasControls: true,
		};
	}

	/**
	 * Returns the tile and detail template for a Grohe Blue Home or Blue Professional device.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @param {string} type - The appliance type string ('BLUE_HOME' or 'BLUE_PROFESSIONAL')
	 * @returns {object} Template object
	 */
	_getBlueTemplate(fullId, deviceId, type) {
		return {
			statusItems: this._getCommonStatusItems(deviceId),
			mainTileItems: {
				remainingCo2: this._tileStateItem(
					`${fullId}.remainingCo2`,
					{ en: 'CO₂ remaining', de: 'CO₂ verbleibend' },
					'%',
				),
				remainingFilter: this._tileStateItem(
					`${fullId}.remainingFilter`,
					{ en: 'Filter remaining', de: 'Filter verbleibend' },
					'%',
				),
				lastMeasurement: this._tileStateItem(`${fullId}.lastMeasurement`, {
					en: 'Last measurement',
					de: 'Letzte Messung',
				}),
			},
			infoTabItems: {
				...this._getCommonInfoTabItems(fullId, type, deviceId),
				_h2: this._headerItem({ en: 'Resources', de: 'Ressourcen' }),
				_d2: this._dividerItem(),
				remainingCo2: this._stateItem(
					`${fullId}.remainingCo2`,
					{ en: 'CO₂ remaining', de: 'CO₂ verbleibend' },
					'%',
				),
				remainingFilter: this._stateItem(
					`${fullId}.remainingFilter`,
					{ en: 'Filter remaining', de: 'Filter verbleibend' },
					'%',
				),
				remainingCo2Liters: this._stateItem(
					`${fullId}.remainingCo2Liters`,
					{ en: 'CO₂ remaining (liters)', de: 'CO₂ verbleibend (Liter)' },
					'l',
				),
				remainingFilterLiters: this._stateItem(
					`${fullId}.remainingFilterLiters`,
					{ en: 'Filter remaining (liters)', de: 'Filter verbleibend (Liter)' },
					'l',
				),
				lastMeasurement: this._stateItem(`${fullId}.lastMeasurement`, {
					en: 'Last measurement',
					de: 'Letzte Messung',
				}),
			},
			controlTabItems: {
				// one compact row per function: label left, inputs and small buttons beside it
				...this._ctlLabel('dispense', { en: 'Dispense', de: 'Zapfen' }),
				tapType: {
					...this._ctlInput(`${fullId}.controls.tapType`, { en: 'Type', de: 'Art' }, 4, 3),
					control: 'select',
					options: [
						{ value: 1, label: { en: 'Still', de: 'Still' } },
						{ value: 2, label: { en: 'Medium', de: 'Medium' } },
						{ value: 3, label: { en: 'Carbonated', de: 'Sprudel' } },
					],
				},
				tapAmount: this._ctlInput(`${fullId}.controls.tapAmount`, { en: 'Amount', de: 'Menge' }, 4, 3, {
					min: 50,
					max: 2000,
					step: 50,
					unit: 'ml',
				}),
				dispense: this._ctlButton(`${fullId}.controls.dispenseTrigger`, { en: 'Dispense', de: 'Zapfen' }, 4, 3),

				...this._ctlLabel('service', { en: 'Service', de: 'Service' }),
				resetCo2: this._ctlButton(
					`${fullId}.controls.resetCo2`,
					{ en: 'Reset CO₂', de: 'CO₂ zurücksetzen' },
					6,
					4,
				),
				resetFilter: this._ctlButton(
					`${fullId}.controls.resetFilter`,
					{ en: 'Reset filter', de: 'Filter zurücksetzen' },
					6,
					4,
				),
			},
			hasControls: true,
		};
	}

	/**
	 * Returns a minimal fallback template for unknown device types.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {object} Template object
	 */
	_getDefaultTemplate(fullId, deviceId) {
		return {
			statusItems: {
				connection: {
					stateId: `${this.adapter.namespace}.${deviceId}.status.online`,
					mapping: { true: 'connected', false: 'disconnected' },
				},
			},
			mainTileItems: {
				status: this._boolStateItem(`${fullId}.status.online`, { en: 'Online', de: 'Online' }),
			},
			infoTabItems: this._getCommonInfoTabItems(fullId, 'UNKNOWN', deviceId),
			controlTabItems: {},
			hasControls: false,
		};
	}

	/**
	 * Bold label at the start of a row of the Controls tab (full width on phones, fields below it).
	 *
	 * @param {string} key - Unique part of the item key
	 * @param {object} text - Multi-language label object
	 * @returns {object} Items object with one staticText item
	 */
	_ctlLabel(key, text) {
		return {
			[`_l_${key}`]: {
				type: 'staticText',
				text,
				newLine: true,
				xs: FULL_WIDTH_SIZE,
				sm: CONTROL_LABEL_SIZE,
				style: { fontWeight: 600, paddingTop: 12 },
			},
		};
	}

	/**
	 * Empty label column, so a second row of a function lines up with the first one.
	 *
	 * @param {string} key - Unique part of the item key
	 * @returns {object} Items object with one empty staticText item
	 */
	_ctlSpacer(key) {
		return {
			[`_s_${key}`]: {
				type: 'staticText',
				text: '',
				newLine: true,
				xs: FULL_WIDTH_SIZE,
				sm: CONTROL_LABEL_SIZE,
			},
		};
	}

	/**
	 * Small section header of the Controls tab (as in the Shelly / Sonoff adapters).
	 *
	 * @param {object} text - Multi-language label object
	 * @returns {object} Header config item
	 */
	_ctlHeader(text) {
		return {
			type: 'header',
			text,
			size: 6,
			newLine: true,
			xs: FULL_WIDTH_SIZE,
			sm: FULL_WIDTH_SIZE,
		};
	}

	/**
	 * Small outlined button that writes true to a control state.
	 *
	 * @param {string} id - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @param {number} xs - Width on phones
	 * @param {number} sm - Width on larger screens
	 * @returns {object} SetState config item
	 */
	_ctlButton(id, label, xs, sm) {
		return {
			type: 'setState',
			id,
			label,
			val: true,
			variant: 'outlined',
			color: 'primary',
			xs,
			sm,
			style: { marginTop: 8 },
		};
	}

	/**
	 * Input field bound to a writable control state.
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @param {number} xs - Width on phones
	 * @param {number} sm - Width on larger screens
	 * @param {object} [opts] - Extra properties (min, max, step, unit)
	 * @returns {object} State config item
	 */
	_ctlInput(oid, label, xs, sm, opts = {}) {
		return {
			type: 'state',
			oid,
			foreign: true,
			label,
			control: 'input',
			xs,
			sm,
			...opts,
		};
	}

	/**
	 * Switch for one weekday of the sprinkler schedule.
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {object} label - Short multi-language day name
	 * @returns {object} State config item
	 */
	_ctlDay(oid, label) {
		return {
			type: 'state',
			oid,
			foreign: true,
			label,
			control: 'switch',
			xs: 3,
			sm: 2,
		};
	}

	/**
	 * Dimmed status text of a boolean state (as the values in the Shelly / Sonoff adapters).
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {object} trueText - Text while the state is true
	 * @param {object} falseText - Text while the state is false
	 * @param {number} xs - Width on phones
	 * @param {number} sm - Width on larger screens
	 * @returns {object} State config item
	 */
	_ctlStatus(oid, trueText, falseText, xs, sm) {
		return {
			type: 'state',
			oid,
			foreign: true,
			control: 'text',
			trueText,
			falseText,
			xs,
			sm,
			style: { opacity: 0.7, paddingTop: 12 },
		};
	}

	/**
	 * Small dimmed hint beside a control.
	 *
	 * @param {object} text - Multi-language text object
	 * @param {number} sm - Width on larger screens
	 * @returns {object} StaticText config item
	 */
	_ctlHint(text, sm) {
		return {
			type: 'staticText',
			text,
			xs: FULL_WIDTH_SIZE,
			sm,
			style: { opacity: 0.7, fontSize: '0.8rem', paddingTop: 14 },
		};
	}

	/**
	 * Returns a full-width header item with the given text.
	 *
	 * @param {object} text - Multi-language label object
	 * @returns {object} Header config item
	 */
	_headerItem(text) {
		return {
			type: 'header',
			text,
			sm: FULL_WIDTH_SIZE,
			newLine: true,
		};
	}

	/**
	 * Returns a full-width primary-colored divider item.
	 *
	 * @returns {object} Divider config item
	 */
	_dividerItem() {
		return {
			type: 'divider',
			color: 'primary',
		};
	}

	/**
	 * Returns a staticInfo item displaying a fixed label/value pair.
	 *
	 * @param {object} label - Multi-language label object
	 * @param {string} data - The static value to display
	 * @returns {object} StaticInfo config item
	 */
	_staticInfoItem(label, data) {
		return {
			type: 'staticInfo',
			label,
			data,
			size: STATIC_INFO_FONT_SIZE,
			addColon: true,
			newLine: true,
		};
	}

	/**
	 * Returns a state item that displays a boolean value as Yes/No text.
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @returns {object} State config item
	 */
	_boolStateItem(oid, label) {
		return {
			type: 'state',
			oid,
			foreign: true,
			label,
			trueText: { en: 'Yes', de: 'Ja' },
			falseText: { en: 'No', de: 'Nein' },
			newLine: true,
		};
	}

	/**
	 * Returns a state item that reads and displays a state value.
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @param {string} [unit] - Optional unit string to append to the value
	 * @returns {object} State config item
	 */
	_stateItem(oid, label, unit) {
		const item = {
			type: 'state',
			oid,
			foreign: true,
			label,
			newLine: true,
		};
		if (unit) {
			item.unit = unit;
		}
		return item;
	}

	/**
	 * Returns a state item styled for display on the small device tile (small, dimmed text).
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @param {string} [unit] - Optional unit string to append to the value
	 * @returns {object} State config item with tile font size
	 */
	_tileStateItem(oid, label, unit) {
		const item = this._stateItem(oid, label, unit);
		item.control = 'text';
		item.size = TILE_ITEM_FONT_SIZE;
		item.style = { opacity: 0.7 };
		return item;
	}

	/**
	 * Returns a setState item that writes a value to a state when clicked (button).
	 *
	 * @param {string} id - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @returns {object} SetState config item
	 */
	_setStateItem(id, label) {
		return {
			type: 'setState',
			id,
			label,
			val: true,
			variant: 'contained',
			color: 'primary',
			newLine: true,
		};
	}

	/**
	 * Returns a half-width setState item for the device tile.
	 *
	 * @param {string} id - Full ioBroker object ID
	 * @param {object} label - Multi-language label object
	 * @param {boolean} newLine - Whether to start a new row before this button
	 * @returns {object} SetState config item for tile layout
	 */
	_tileSetStateItem(id, label, newLine) {
		const item = this._setStateItem(id, label);
		item.variant = 'outlined';
		item.xs = HALF_WIDTH_SIZE;
		item.sm = HALF_WIDTH_SIZE;
		item.newLine = newLine === true;
		return item;
	}

	/**
	 * Returns a multi-language label object for the given appliance type string.
	 *
	 * @param {string} type - The appliance type string
	 * @returns {object} Multi-language label object
	 */
	_getTypeLabel(type) {
		switch (type) {
			case 'SENSE':
				return { en: 'Grohe Sense', de: 'Grohe Sense' };
			case 'SENSE_GUARD':
				return { en: 'Grohe Sense Guard', de: 'Grohe Sense Guard' };
			case 'BLUE_HOME':
				return { en: 'Grohe Blue Home', de: 'Grohe Blue Home' };
			case 'BLUE_PROFESSIONAL':
				return { en: 'Grohe Blue Professional', de: 'Grohe Blue Professional' };
			default:
				return { en: 'Grohe device', de: 'Grohe Gerät' };
		}
	}
}

module.exports = { GroheDeviceManagement };
