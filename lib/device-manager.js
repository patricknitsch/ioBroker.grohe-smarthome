'use strict';

const { DeviceManagement } = require('@iobroker/dm-utils');
const { GroheDeviceActions } = require('./dm-actions');
/** Font size of the values in the Info tab, as in the Shelly adapter */
const INFO_VALUE_FONT_SIZE = 12;
/** Font size for items displayed on the device tile (Kachel), as in the Shelly adapter */
const TILE_ITEM_FONT_SIZE = 12;

/**
 * @typedef {object} DeviceTemplate
 * @property {Record<string, any>} statusItems status icons of the card
 * @property {Record<string, any>} mainTileItems json-config items of the card
 * @property {Record<string, any>} infoTabItems json-config items of the info view
 */

/**
 * ioBroker Device Manager integration for the Grohe Smarthome adapter.
 * Provides compact cards with one icon per function (lib/dm-actions.js) and an info detail view.
 */
class GroheDeviceManagement extends DeviceManagement {
	/**
	 * Functions of the cards (one icon each), created on first use.
	 *
	 * @returns {InstanceType<typeof GroheDeviceActions>} card functions
	 */
	get functions() {
		if (!this._functions) {
			this._functions = new GroheDeviceActions(this.adapter);
		}
		return this._functions;
	}

	/**
	 * Returns instance-level metadata consumed by the Device Manager UI.
	 *
	 * @returns {import('@iobroker/dm-utils').InstanceDetails} Instance info object
	 */
	getInstanceInfo() {
		return {
			.../** @type {import('@iobroker/dm-utils').InstanceDetails} */ (super.getInstanceInfo()),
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
	 * @param {import('@iobroker/dm-utils').DeviceLoadContext<string>} context - The Device Manager load context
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
			const base = `${this.adapter.namespace}.${applianceId}`;
			// json-config draws a read-only % state as a progress bar; such tile values (Sense humidity, Blue CO₂
			// and filter) are shown as text instead, read now (the appliances report only a few times a day)
			for (const [key, item] of Object.entries(template.mainTileItems)) {
				if (item.type === 'state' && item.unit === '%') {
					const state = await this.adapter.getForeignStateAsync(item.oid);
					template.mainTileItems[key] = this._tileValueItem(item.label, state?.val, '%');
				}
			}
			const valve = type === 'SENSE_GUARD' ? await this.adapter.getStateAsync(`${base}.valveOpen`) : null;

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
				actions: this.functions.forType(type, { valveClosed: valve?.val === false }),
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
	 * Returns the detail view of a single device: a compact info list (the functions are icons on the card).
	 *
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {Promise<import('@iobroker/dm-utils').DeviceDetails<string>>} Detail schema object
	 */
	async getDeviceDetails(deviceId) {
		const objectId = `${this.adapter.namespace}.${deviceId}`;
		const obj = await this.adapter.getObjectAsync(objectId);
		const type = String(obj?.native?.type || 'UNKNOWN');
		const template = this._getDeviceTemplate(type, deviceId);

		// As in the Shelly adapter: main points as bold staticInfo rows with the value read now, sub-points
		// (state items without colon) stay small and dimmed below their point. Points without a value are left out.
		const items = {};
		for (const [key, item] of Object.entries(template.infoTabItems)) {
			if (item.type !== 'state' || !item.addColon) {
				items[key] = item;
				continue;
			}
			const state = await this.adapter.getForeignStateAsync(item.oid);
			const val = state?.val;
			if (val === null || val === undefined || val === '') {
				continue;
			}
			items[key] = this._staticInfoItem(
				item.label,
				typeof val === 'boolean' ? (val ? item.trueText || '✓' : item.falseText || '✗') : String(val),
			);
			if (item.unit) {
				items[key].unit = item.unit;
			}
		}

		return {
			id: String(deviceId),
			schema: {
				type: 'panel',
				innerStyle: { maxWidth: 560 },
				items,
			},
		};
	}

	/**
	 * Selects the correct per-type template for a device.
	 *
	 * @param {string} type - The appliance type string (e.g. 'SENSE', 'SENSE_GUARD')
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {DeviceTemplate} Template object with statusItems, mainTileItems, infoTabItems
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
	 * @returns {DeviceTemplate['statusItems']} Status items object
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
	 * @returns {DeviceTemplate['infoTabItems']} Info tab items object
	 */
	_getCommonInfoTabItems(fullId, type, deviceId) {
		return {
			applianceId: {
				...this._staticInfoItem({ en: 'Appliance ID', de: 'Geräte-ID' }, String(deviceId)),
				copyToClipboard: true,
			},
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
			latestNotificationTime: this._subStateItem(`${fullId}.notifications.latestTimestamp`, {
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
	 * @returns {DeviceTemplate} Template object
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
			},
			infoTabItems: {
				...this._getCommonInfoTabItems(fullId, 'SENSE', deviceId),
				temperature: this._stateItem(`${fullId}.temperature`, { en: 'Temperature', de: 'Temperatur' }, '°C'),
				humidity: this._stateItem(`${fullId}.humidity`, { en: 'Humidity', de: 'Luftfeuchte' }, '%'),
				battery: this._stateItem(`${fullId}.battery`, { en: 'Battery', de: 'Batterie' }, '%'),
				lastMeasurement: this._stateItem(`${fullId}.lastMeasurement`, {
					en: 'Last measurement',
					de: 'Letzte Messung',
				}),
			},
		};
	}

	/**
	 * Returns the tile and detail template for a Grohe Sense Guard device.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {DeviceTemplate} Template object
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
			},
			infoTabItems: {
				...this._getCommonInfoTabItems(fullId, 'SENSE_GUARD', deviceId),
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
		};
	}

	/**
	 * Returns the tile and detail template for a Grohe Blue Home or Blue Professional device.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @param {string} type - The appliance type string ('BLUE_HOME' or 'BLUE_PROFESSIONAL')
	 * @returns {DeviceTemplate} Template object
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
				remainingCo2Liters: this._subStateItem(
					`${fullId}.remainingCo2Liters`,
					{ en: 'CO₂ remaining (liters)', de: 'CO₂ verbleibend (Liter)' },
					'l',
				),
				remainingFilterLiters: this._subStateItem(
					`${fullId}.remainingFilterLiters`,
					{ en: 'Filter remaining (liters)', de: 'Filter verbleibend (Liter)' },
					'l',
				),
				lastMeasurement: this._stateItem(`${fullId}.lastMeasurement`, {
					en: 'Last measurement',
					de: 'Letzte Messung',
				}),
			},
		};
	}

	/**
	 * Returns a minimal fallback template for unknown device types.
	 *
	 * @param {string} fullId - The full ioBroker object ID (with adapter namespace)
	 * @param {string} deviceId - The appliance ID (without adapter namespace)
	 * @returns {DeviceTemplate} Template object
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
		};
	}

	/**
	 * Returns a staticInfo item displaying a fixed label/value pair.
	 *
	 * @param {ioBroker.Translated} label - Multi-language label object
	 * @param {ioBroker.StringOrTranslated} data - The static value to display
	 * @returns {Record<string, any>} StaticInfo config item
	 */
	_staticInfoItem(label, data) {
		return {
			type: 'staticInfo',
			label,
			data,
			addColon: true,
			newLine: true,
		};
	}

	/**
	 * Returns a small, dimmed state item that displays a boolean value as ✓ / ✗.
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {ioBroker.Translated} label - Multi-language label object
	 * @returns {Record<string, any>} State config item
	 */
	_boolStateItem(oid, label) {
		return {
			type: 'state',
			oid,
			foreign: true,
			label,
			control: 'text',
			trueText: '✓',
			falseText: '✗',
			addColon: true,
			size: INFO_VALUE_FONT_SIZE,
			style: { opacity: 0.7 },
			newLine: true,
		};
	}

	/**
	 * Returns a small, dimmed state item that reads and displays a state value (Info tab).
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {ioBroker.Translated} label - Multi-language label object
	 * @param {string} [unit] - Optional unit string to append to the value
	 * @returns {Record<string, any>} State config item
	 */
	_stateItem(oid, label, unit) {
		const item = {
			type: 'state',
			oid,
			foreign: true,
			label,
			control: 'text',
			addColon: true,
			size: INFO_VALUE_FONT_SIZE,
			style: { opacity: 0.7 },
			newLine: true,
		};
		if (unit) {
			item.unit = unit;
		}
		return item;
	}

	/**
	 * Returns a sub-point of the Info list: small, dimmed and without colon, below its point (as in the Shelly adapter).
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {ioBroker.Translated} label - Multi-language label object
	 * @param {string} [unit] - Optional unit string to append to the value
	 * @returns {Record<string, any>} State config item
	 */
	_subStateItem(oid, label, unit) {
		const item = this._stateItem(oid, label, unit);
		delete item.addColon;
		return item;
	}

	/**
	 * Returns a state item styled for display on the small device tile (small, dimmed text).
	 *
	 * @param {string} oid - Full ioBroker object ID
	 * @param {ioBroker.Translated} label - Multi-language label object
	 * @param {string} [unit] - Optional unit string to append to the value
	 * @returns {Record<string, any>} State config item with tile font size
	 */
	_tileStateItem(oid, label, unit) {
		const item = this._stateItem(oid, label, unit);
		delete item.addColon;
		item.size = TILE_ITEM_FONT_SIZE;
		item.style = { opacity: 0.7 };
		return item;
	}

	/**
	 * Returns a fixed value for the small device tile, small and dimmed like the state items, but never as a
	 * progress bar.
	 *
	 * @param {ioBroker.Translated} label - Multi-language label object
	 * @param {ioBroker.StateValue | undefined} val - The value, read when the cards are loaded
	 * @param {string} unit - Unit appended to the value
	 * @returns {Record<string, any>} StaticInfo config item with tile font size
	 */
	_tileValueItem(label, val, unit) {
		const n = Number(val);
		const known = val !== null && val !== undefined && val !== '' && Number.isFinite(n);
		return {
			type: 'staticInfo',
			label,
			data: known ? String(Math.round(n)) : '–',
			unit: known ? unit : undefined,
			size: TILE_ITEM_FONT_SIZE,
			style: { opacity: 0.7 },
			styleLabel: { fontWeight: 'normal' },
			styleUnit: { fontSize: 'inherit', opacity: 1 },
			newLine: true,
		};
	}

	/**
	 * Returns a multi-language label object for the given appliance type string.
	 *
	 * @param {string} type - The appliance type string
	 * @returns {ioBroker.Translated} Multi-language label object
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
