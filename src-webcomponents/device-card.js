// Web component <iob-grohe-device-card>: one Grohe appliance (Sense, Sense Guard,
// Blue Home / Professional) as a card in the look of the Device Manager card:
// header with icon, name and status icons, the values of the tile as small rows
// and, as in the Device Manager, one icon per function that opens its own small
// dialog.
// Bundled by scripts/build-webcomponents.mjs into admin/webcomponents/device-card.js;
// its manifest is next to it.
//
// Writes go through the same controls.* states as the Device Manager, so the
// adapter handles them in onStateChange like every other UI.

import { IobWebComponent, defineWebComponent, getThemeCssVariables } from '@iobroker/web-components/element';
import { svg } from './icons.js';
import { TILE_STYLE, TileDetail, TileHistory, esc, num, renderTile } from './tile.js';

/** @typedef {import('./icons.js').IconName} IconName */
/**
 * @typedef {{type: 'number' | 'checkbox' | 'radio', name: string, label?: {en: string, de: string}, value: unknown, unit?: string, min?: number, max?: number, step?: number, options?: {value: number, text: {en: string, de: string}}[]}} DialogField
 * @typedef {{bar?: {en: string, de: string}, text?: {en: string, de: string}, cols?: number, fields?: DialogField[]}} DialogPart
 */

const ADAPTER = 'grohe-smarthome';
const TAG = 'iob-grohe-device-card';
/** How long a button shows that its command is being sent */
const BUSY_MS = 2500;
const TAP_STEP = 50;
const TAP_MIN = 50;
const TAP_MAX = 2000;
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** Short names of the days for the sprinkler dialog, as in the Device Manager */
const DAY_SHORT = [
	{ en: 'Mon', de: 'Mo' },
	{ en: 'Tue', de: 'Di' },
	{ en: 'Wed', de: 'Mi' },
	{ en: 'Thu', de: 'Do' },
	{ en: 'Fri', de: 'Fr' },
	{ en: 'Sat', de: 'Sa' },
	{ en: 'Sun', de: 'So' },
];

const T = {
	online: { en: 'Online', de: 'Online' },
	offline: { en: 'Offline', de: 'Offline' },
	sense: { en: 'Grohe Sense', de: 'Grohe Sense' },
	guard: { en: 'Grohe Sense Guard', de: 'Grohe Sense Guard' },
	blueHome: { en: 'Grohe Blue Home', de: 'Grohe Blue Home' },
	bluePro: { en: 'Grohe Blue Professional', de: 'Grohe Blue Professional' },
	device: { en: 'Grohe device', de: 'Grohe Gerät' },
	temperature: { en: 'Temperature', de: 'Temperatur' },
	waterTemperature: { en: 'Water temperature', de: 'Wassertemperatur' },
	humidity: { en: 'Humidity', de: 'Luftfeuchte' },
	battery: { en: 'Battery', de: 'Batterie' },
	flowRate: { en: 'Flow rate', de: 'Durchfluss' },
	pressure: { en: 'Pressure', de: 'Druck' },
	daily: { en: 'Daily consumption', de: 'Tagesverbrauch' },
	total: { en: 'Total consumption', de: 'Gesamtverbrauch' },
	pressureDrop: { en: 'Pressure drop', de: 'Druckabfall' },
	co2: { en: 'CO₂ remaining', de: 'CO₂ verbleibend' },
	filter: { en: 'Filter remaining', de: 'Filter verbleibend' },
	co2Liters: { en: 'CO₂ (liters)', de: 'CO₂ (Liter)' },
	filterLiters: { en: 'Filter (liters)', de: 'Filter (Liter)' },
	lastMeasurement: { en: 'Last measurement', de: 'Letzte Messung' },
	notification: { en: 'Latest notification', de: 'Letzte Meldung' },
	wifi: { en: 'WiFi quality', de: 'WLAN-Qualität' },
	updateAvailable: { en: 'Update available', de: 'Update verfügbar' },
	valve: { en: 'Valve', de: 'Ventil' },
	valveOpen: { en: 'Open', de: 'Offen' },
	valveClosed: { en: 'Closed', de: 'Geschlossen' },
	open: { en: 'Open', de: 'Öffnen' },
	close: { en: 'Close', de: 'Schließen' },
	pressureMeasurement: { en: 'Pressure measurement', de: 'Druckmessung' },
	start: { en: 'Start', de: 'Start' },
	stop: { en: 'Stop', de: 'Stop' },
	snooze: { en: 'Snooze', de: 'Snooze' },
	limit: { en: 'Withdrawal amount limit', de: 'Entnahmelimit' },
	sprinkler: { en: 'Sprinkler mode', de: 'Bewässerungsmodus' },
	dispense: { en: 'Dispense', de: 'Zapfen' },
	amount: { en: 'Amount', de: 'Menge' },
	still: { en: 'Still', de: 'Still' },
	medium: { en: 'Medium', de: 'Medium' },
	carbonated: { en: 'Carbonated', de: 'Sprudel' },
	resetCo2: { en: 'Reset CO₂', de: 'CO₂ zurücksetzen' },
	resetFilter: { en: 'Reset filter', de: 'Filter zurücksetzen' },
	confirmResetCo2: {
		en: 'Reset the CO₂ counter? Only do this after replacing the CO₂ bottle.',
		de: 'CO₂-Zähler zurücksetzen? Nur nach dem Tausch der CO₂-Flasche ausführen.',
	},
	confirmResetFilter: {
		en: 'Reset the filter counter? Only do this after replacing the filter.',
		de: 'Filterzähler zurücksetzen? Nur nach dem Filterwechsel ausführen.',
	},
	moreInfo: { en: 'Appliance information', de: 'Geräteinformationen' },
	general: { en: 'General', de: 'Allgemein' },
	applianceId: { en: 'Appliance ID', de: 'Geräte-ID' },
	type: { en: 'Type', de: 'Typ' },
	yes: { en: 'Yes', de: 'Ja' },
	no: { en: 'No', de: 'Nein' },
	category: { en: 'Category', de: 'Kategorie' },
	message: { en: 'Message', de: 'Meldung' },
	time: { en: 'Time', de: 'Zeitpunkt' },
	consumption: { en: 'Consumption', de: 'Verbrauch' },
	averageDaily: { en: 'Average per day', de: 'Ø pro Tag' },
	averageMonthly: { en: 'Average per month', de: 'Ø pro Monat' },
	lastWithdrawal: { en: 'Last withdrawal', de: 'Letzte Entnahme' },
	lastMaxFlowRate: { en: 'Max. flow rate of the last withdrawal', de: 'Max. Durchfluss der letzten Entnahme' },
	leakage: { en: 'Leakage detected', de: 'Leckage erkannt' },
	leakageLevel: { en: 'Leakage level', de: 'Leckage-Stufe' },
	snoozeDuration: { en: 'Snooze duration', de: 'Snooze-Dauer' },
	maintenance: { en: 'Maintenance', de: 'Wartung' },
	filterApp: { en: 'Filter remaining (app)', de: 'Filter verbleibend (App)' },
	dateCleaning: { en: 'Last cleaning', de: 'Letzte Reinigung' },
	dateCo2: { en: 'Last CO₂ replacement', de: 'Letzter CO₂-Tausch' },
	dateFilter: { en: 'Last filter replacement', de: 'Letzter Filterwechsel' },
	cleaningCount: { en: 'Cleanings', de: 'Reinigungen' },
	filterChangeCount: { en: 'Filter changes', de: 'Filterwechsel' },
	operation: { en: 'Operation', de: 'Betrieb' },
	operatingTime: { en: 'Operating time', de: 'Betriebszeit' },
	pumpRunningTime: { en: 'Pump running time', de: 'Pumpenlaufzeit' },
	pumpCount: { en: 'Pump cycles', de: 'Pumpenzyklen' },
	cyclesStill: { en: 'Tap cycles still', de: 'Zapfzyklen still' },
	cyclesCarbonated: { en: 'Tap cycles carbonated', de: 'Zapfzyklen Sprudel' },
	runningStill: { en: 'Water running still', de: 'Wasserlaufzeit still' },
	runningMedium: { en: 'Water running medium', de: 'Wasserlaufzeit medium' },
	runningCarbonated: { en: 'Water running carbonated', de: 'Wasserlaufzeit Sprudel' },
	maxIdleTime: { en: 'Max. idle time', de: 'Max. Standzeit' },
	timeSinceRestart: { en: 'Time since restart', de: 'Zeit seit Neustart' },
	powerCutCount: { en: 'Power cuts', de: 'Stromausfälle' },
	pipeCheck: { en: 'Pipe check', de: 'Leitungscheck' },
	valveClosedAction: { en: 'Valve (closed)', de: 'Ventil (geschlossen)' },
	duration: { en: 'Duration', de: 'Dauer' },
	waterLimit: { en: 'Water limit', de: 'Entnahmelimit' },
	save: { en: 'Save', de: 'Speichern' },
	cancel: { en: 'Cancel', de: 'Abbrechen' },
	ok: { en: 'OK', de: 'OK' },
	days: { en: 'Days', de: 'Tage' },
	hour: { en: 'Hour', de: 'Stunde' },
	minute: { en: 'Minute', de: 'Minute' },
	dispenseWater: { en: 'Dispense water', de: 'Wasser zapfen' },
	silenced: { en: 'Alarms are silenced.', de: 'Alarme sind stummgeschaltet.' },
	silenceAlarms: { en: 'Silence alarms', de: 'Alarme stummschalten' },
	confirmOpen: { en: 'The valve is closed. Open it?', de: 'Das Ventil ist geschlossen. Öffnen?' },
	confirmClose: {
		en: 'The valve is open. Close it? The water stops in the whole house.',
		de: 'Das Ventil ist offen. Schließen? Das Wasser stoppt im ganzen Haus.',
	},
	closeValveFirst: {
		en: 'Close the valve first: the pipe check only runs with the valve closed.',
		de: 'Erst das Ventil schließen: Der Leitungscheck läuft nur bei geschlossenem Ventil.',
	},
	confirmPipeCheck: { en: 'Start the pipe check?', de: 'Leitungscheck starten?' },
	noDevice: { en: 'No Grohe appliance found', de: 'Kein Grohe-Gerät gefunden' },
	readOnly: { en: 'Appliance offline – controls disabled', de: 'Gerät offline – Steuerung gesperrt' },
};

/** Type of the appliance (native.type of the device) → label and icon file in admin/ */
const TYPES = {
	SENSE: { label: T.sense, icon: 'grohe-sense.png' },
	SENSE_GUARD: { label: T.guard, icon: 'grohe-sense-guard.png' },
	BLUE_HOME: { label: T.blueHome, icon: 'grohe-blue.png' },
	BLUE_PROFESSIONAL: { label: T.bluePro, icon: 'grohe-blue.png' },
};

/** States of every appliance, relative to the device */
const COMMON_STATES = [
	'status.online',
	'status.wifiQuality',
	'status.updateAvailable',
	'lastMeasurement',
	'notifications.latestMessage',
	'notifications.latestTimestamp',
];

const SPRINKLER_TIMES = ['startHour', 'startMinute', 'stopHour', 'stopMinute'];

/**
 * Sections of the info dialog: what the card itself does not show. The states are read once when the
 * dialog opens, so the card does not subscribe dozens of rarely needed states.
 * `kind`: how the value is shown; `types`: only for these appliance types; `sub`: detail of the row above,
 * shown small and dimmed like the sub-points of the Device Manager
 *
 * @type {{title: {en: string, de: string}, types?: string[], rows: {state: string, label: {en: string, de: string}, kind: 'num' | 'bool' | 'date' | 'minutes' | 'text', unit?: string, decimals?: number, sub?: boolean}[]}[]}
 */
const INFO_SECTIONS = [
	{
		title: T.general,
		rows: [
			{ state: 'status.online', label: T.online, kind: 'bool' },
			{ state: 'status.wifiQuality', label: T.wifi, kind: 'num', decimals: 0 },
			{ state: 'status.updateAvailable', label: T.updateAvailable, kind: 'bool' },
			{ state: 'lastMeasurement', label: T.lastMeasurement, kind: 'date' },
		],
	},
	{
		title: T.notification,
		rows: [
			{ state: 'notifications.latestMessage', label: T.message, kind: 'text' },
			{ state: 'notifications.latestCategoryName', label: T.category, kind: 'text', sub: true },
			{ state: 'notifications.latestTimestamp', label: T.time, kind: 'date', sub: true },
		],
	},
	{
		title: T.consumption,
		types: ['SENSE_GUARD'],
		rows: [
			{ state: 'consumption.averageDaily', label: T.averageDaily, kind: 'num', unit: 'l', decimals: 0 },
			{ state: 'consumption.averageMonthly', label: T.averageMonthly, kind: 'num', unit: 'l', decimals: 0 },
			{ state: 'consumption.lastWaterConsumption', label: T.lastWithdrawal, kind: 'num', unit: 'l', decimals: 1 },
			{ state: 'consumption.lastMaxFlowRate', label: T.lastMaxFlowRate, kind: 'num', unit: 'l/min', decimals: 1 },
		],
	},
	{
		title: T.pressureMeasurement,
		types: ['SENSE_GUARD'],
		rows: [
			{ state: 'pressureMeasurement.startTime', label: T.time, kind: 'date' },
			{
				state: 'pressureMeasurement.dropOfPressure',
				label: T.pressureDrop,
				kind: 'num',
				unit: 'bar',
				decimals: 2,
			},
			{ state: 'pressureMeasurement.isLeakage', label: T.leakage, kind: 'bool' },
			{ state: 'pressureMeasurement.leakageLevel', label: T.leakageLevel, kind: 'text' },
		],
	},
	{
		title: T.snooze,
		types: ['SENSE_GUARD'],
		rows: [{ state: 'controls.snooze.duration', label: T.snoozeDuration, kind: 'num', unit: 'min', decimals: 0 }],
	},
	{
		title: T.maintenance,
		types: ['BLUE_HOME', 'BLUE_PROFESSIONAL'],
		rows: [
			{ state: 'remainingFilterApp', label: T.filterApp, kind: 'num', unit: '%', decimals: 0 },
			{ state: 'dateCleaning', label: T.dateCleaning, kind: 'date' },
			{ state: 'dateCo2Replacement', label: T.dateCo2, kind: 'date' },
			{ state: 'dateFilterReplacement', label: T.dateFilter, kind: 'date' },
			{ state: 'cleaningCount', label: T.cleaningCount, kind: 'num', decimals: 0 },
			{ state: 'filterChangeCount', label: T.filterChangeCount, kind: 'num', decimals: 0 },
		],
	},
	{
		title: T.operation,
		types: ['BLUE_HOME', 'BLUE_PROFESSIONAL'],
		rows: [
			{ state: 'operatingTime', label: T.operatingTime, kind: 'minutes' },
			{ state: 'pumpRunningTime', label: T.pumpRunningTime, kind: 'minutes' },
			{ state: 'pumpCount', label: T.pumpCount, kind: 'num', decimals: 0 },
			{ state: 'cyclesStill', label: T.cyclesStill, kind: 'num', decimals: 0 },
			{ state: 'cyclesCarbonated', label: T.cyclesCarbonated, kind: 'num', decimals: 0 },
			{ state: 'waterRunningStill', label: T.runningStill, kind: 'minutes' },
			{ state: 'waterRunningMedium', label: T.runningMedium, kind: 'minutes' },
			{ state: 'waterRunningCarbonated', label: T.runningCarbonated, kind: 'minutes' },
			{ state: 'maxIdleTime', label: T.maxIdleTime, kind: 'minutes' },
			{ state: 'timeSinceRestart', label: T.timeSinceRestart, kind: 'minutes' },
			{ state: 'powerCutCount', label: T.powerCutCount, kind: 'num', decimals: 0 },
		],
	},
];

/** Styles of the info dialog: its element is moved into the dialog of the host, outside the card */
const INFO_STYLE = `
:host { display: block; color: var(--iob-text); font-family: var(--iob-font-family); font-size: var(--iob-font-size); }
h3 { margin: 12px 0 4px; font-size: .75em; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--iob-primary); }
h3:first-child { margin-top: 0; }
.blocks { columns: 2 220px; column-gap: 24px; }
.block { break-inside: avoid; }
.row { padding: 2px 0; font-size: .9em; word-break: break-word; }
.row b { font-weight: 600; }
.row.sub { padding-left: 12px; font-size: .8em; opacity: .7; }
.empty { color: var(--iob-text-secondary); }
`;

/** Styles of the dialogs of the functions: a coloured bar per part, fields in a grid, buttons at the bottom */
const DIALOG_STYLE = `
:host { display: block; color: var(--iob-text); font-family: var(--iob-font-family); font-size: var(--iob-font-size); }
* { box-sizing: border-box; }
.bar {
	margin: 10px 0 6px; padding: 4px 10px; border-radius: var(--iob-border-radius);
	background: var(--iob-primary); color: var(--iob-primary-contrast);
	font-size: .8em; font-weight: 600; text-transform: uppercase; letter-spacing: .04em;
}
.bar:first-child { margin-top: 0; }
.grid { display: grid; gap: 6px 10px; }
.text { font-size: .9em; }
label { display: flex; flex-direction: column; gap: 2px; font-size: .75em; color: var(--iob-text-secondary); min-width: 0; }
label.check { flex-direction: row; align-items: center; gap: 4px; font-size: .85em; color: var(--iob-text); white-space: nowrap; }
.field { display: flex; align-items: center; gap: 4px; }
.field span { font-size: 1.1em; }
input[type=number] {
	width: 100%; min-width: 0; padding: 5px 6px; font: inherit; font-size: 1.3em;
	color: var(--iob-text); background: transparent;
	border: 1px solid var(--iob-divider); border-radius: var(--iob-border-radius);
}
input[type=checkbox] { margin: 0; accent-color: var(--iob-primary); }
.seg { display: flex; }
.seg label { flex: 1; font-size: .85em; }
.seg input { position: absolute; opacity: 0; pointer-events: none; }
.seg span {
	display: block; padding: 5px 4px; text-align: center; cursor: pointer; color: var(--iob-primary);
	border: 1px solid var(--iob-primary); margin-left: -1px;
}
.seg label:first-child span { border-radius: var(--iob-border-radius) 0 0 var(--iob-border-radius); margin-left: 0; }
.seg label:last-child span { border-radius: 0 var(--iob-border-radius) var(--iob-border-radius) 0; }
.seg input:checked + span { background: var(--iob-primary); color: var(--iob-primary-contrast); }
.buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
button {
	padding: 6px 14px; font-family: inherit; font-size: .85em; font-weight: 600; text-transform: uppercase;
	border: 0; border-radius: var(--iob-border-radius); background: transparent; color: var(--iob-primary); cursor: pointer;
}
button.primary { background: var(--iob-primary); color: var(--iob-primary-contrast); }
`;

/** States per type, relative to the device */
const TYPE_STATES = {
	SENSE: ['temperature', 'humidity', 'battery'],
	SENSE_GUARD: [
		'temperature',
		'flowRate',
		'pressure',
		'valveOpen',
		'consumption.daily',
		'consumption.totalWaterConsumption',
		'pressureMeasurement.dropOfPressure',
		'controls.snooze.active',
		'controls.snooze.duration',
		'controls.withdrawalAmountLimit',
		'controls.sprinkler.pending',
		...SPRINKLER_TIMES.map(s => `controls.sprinkler.${s}`),
		...DAYS.map(d => `controls.sprinkler.active${d}`),
	],
	BLUE_HOME: [
		'remainingCo2',
		'remainingFilter',
		'remainingCo2Liters',
		'remainingFilterLiters',
		'controls.tapType',
		'controls.tapAmount',
	],
};
TYPE_STATES.BLUE_PROFESSIONAL = TYPE_STATES.BLUE_HOME;

/**
 * Values of the card, as on the Device Manager tile: state, label, unit, decimals. The battery of the
 * Sense is not listed: its status icon shows it.
 *
 * @type {Record<string, {state: string, label: {en: string, de: string}, unit: string, decimals: number, optional?: boolean}[]>}
 */
const VALUES = {
	SENSE: [
		{ state: 'temperature', label: T.temperature, unit: '°C', decimals: 1 },
		{ state: 'humidity', label: T.humidity, unit: '%', decimals: 0 },
	],
	SENSE_GUARD: [
		{ state: 'temperature', label: T.waterTemperature, unit: '°C', decimals: 1 },
		{ state: 'flowRate', label: T.flowRate, unit: 'l/min', decimals: 1 },
		{ state: 'pressure', label: T.pressure, unit: 'bar', decimals: 1 },
		{ state: 'consumption.daily', label: T.daily, unit: 'l', decimals: 0 },
		{ state: 'consumption.totalWaterConsumption', label: T.total, unit: 'l', decimals: 0 },
		{
			state: 'pressureMeasurement.dropOfPressure',
			label: T.pressureDrop,
			unit: 'bar',
			decimals: 2,
			optional: true,
		},
	],
	BLUE_HOME: [
		{ state: 'remainingCo2', label: T.co2, unit: '%', decimals: 0 },
		{ state: 'remainingFilter', label: T.filter, unit: '%', decimals: 0 },
		{ state: 'remainingCo2Liters', label: T.co2Liters, unit: 'l', decimals: 0 },
		{ state: 'remainingFilterLiters', label: T.filterLiters, unit: 'l', decimals: 0 },
	],
};
VALUES.BLUE_PROFESSIONAL = VALUES.BLUE_HOME;

/**
 * Functions of the card, one icon each, as on the Device Manager card
 *
 * @type {Record<string, {action: string, icon: IconName, label: {en: string, de: string}}[]>}
 */
const ACTIONS = {
	SENSE_GUARD: [
		{ action: 'valve', icon: 'drop', label: T.valve },
		{ action: 'pipeCheck', icon: 'gauge', label: T.pipeCheck },
		{ action: 'snooze', icon: 'snooze', label: T.snooze },
		{ action: 'limit', icon: 'limit', label: T.waterLimit },
		{ action: 'sprinkler', icon: 'schedule', label: T.sprinkler },
	],
	BLUE_HOME: [
		{ action: 'dispense', icon: 'drop', label: T.dispense },
		{ action: 'resetCo2', icon: 'bubbles', label: T.resetCo2 },
		{ action: 'resetFilter', icon: 'filter', label: T.resetFilter },
	],
};
ACTIONS.BLUE_PROFESSIONAL = ACTIONS.BLUE_HOME;

const TAP_TYPES = [
	{ value: 1, text: T.still },
	{ value: 2, text: T.medium },
	{ value: 3, text: T.carbonated },
];

/** Shown in the editor of a host while no appliance is chosen */
const SAMPLE_TYPE = 'SENSE_GUARD';
const SAMPLE = {
	'status.online': true,
	'status.wifiQuality': 78,
	'status.updateAvailable': false,
	temperature: 14.2,
	flowRate: 0,
	pressure: 3.9,
	valveOpen: true,
	'consumption.daily': 186,
	'consumption.totalWaterConsumption': 254310,
	'controls.snooze.active': false,
	'controls.snooze.duration': 30,
	'controls.withdrawalAmountLimit': 300,
	'controls.sprinkler.startHour': 6,
	'controls.sprinkler.startMinute': 0,
	'controls.sprinkler.stopHour': 7,
	'controls.sprinkler.stopMinute': 30,
	'controls.sprinkler.activeMonday': true,
	'controls.sprinkler.activeWednesday': true,
	'controls.sprinkler.activeFriday': true,
};

/**
 * @param {number} value amount in ml
 * @returns {number} amount the adapter accepts: 50–2000 ml in steps of 50
 */
function clampAmount(value) {
	return Math.min(TAP_MAX, Math.max(TAP_MIN, Math.round(value / TAP_STEP) * TAP_STEP));
}

/**
 * @param {ioBroker.Object | null | undefined} obj device object of an appliance
 * @returns {string} its type, `native.type` (SENSE, SENSE_GUARD, ...)
 */
function typeOf(obj) {
	return String(obj?.native?.type || '');
}

/** Card of one Grohe appliance, registered as <iob-grohe-device-card> */
class GroheDeviceCard extends IobWebComponent {
	/** @type {string} appliance found without a setting: the first of the instance */
	#autoBase = '';

	/** @type {string} instance the automatic search ran for */
	#searched = '';

	/** @type {string} action being sent */
	#busy = '';

	/** @type {ReturnType<typeof setTimeout> | undefined} */
	#busyTimer;

	/** History shown on the tile */
	#history = new TileHistory(() => this.render());

	/** @type {TileDetail | null} the detail dialog while it is open */
	#detail = null;

	/** Shadow root with the styles; clicks are handled in one listener */
	constructor() {
		super();
		const root = this.attachShadow({ mode: 'open' });
		root.innerHTML = `<style>${TILE_STYLE}</style><div class="card"></div>`;
		root.addEventListener('click', e => this.#onClick(/** @type {Event} */ (e)));
	}

	/** Stops the busy timer when the host removes the card */
	disconnectedCallback() {
		super.disconnectedCallback();
		clearTimeout(this.#busyTimer);
		this.#busy = '';
		this.#history.stop();
	}

	/** @returns {string} instance of the settings, `grohe-smarthome.0` if none */
	get #instance() {
		const instance = String(this.settings.instance || '').replace(/^system\.adapter\./, '');
		return instance || `${ADAPTER}.0`;
	}

	/** @returns {string} full id of the appliance device, empty while unknown */
	get #base() {
		return String(this.settings.device || '') || this.#autoBase;
	}

	/** @returns {string} type of the appliance (native.type), the sample type in the editor */
	get #type() {
		const base = this.#base;
		if (!base) {
			return SAMPLE_TYPE;
		}
		return typeOf(this.objects[base]);
	}

	/**
	 * @param {Record<string, unknown>} settings settings of the host
	 * @returns {string[]} states of the appliance; those of its type once its object is known
	 */
	getStateIds(settings) {
		const base = String(settings.device || '') || this.#autoBase;
		if (!base) {
			return [];
		}
		const type = typeOf(this.objects?.[base]);
		const states = [...COMMON_STATES, ...(TYPE_STATES[/** @type {keyof typeof TYPE_STATES} */ (type)] || [])];
		return [...states.map(s => `${base}.${s}`), String(settings.history || '')];
	}

	/**
	 * @param {Record<string, unknown>} settings settings of the host
	 * @returns {string[]} the device: its name and its type
	 */
	getObjectIds(settings) {
		const base = String(settings.device || '') || this.#autoBase;
		return base ? [base] : [];
	}

	/** @returns {string} state chosen in the settings for the history instead of the main value */
	get #historyState() {
		return String(this.settings.history || '');
	}

	/** @returns {number} period of the history on the tile in hours, 0: none */
	get #hours() {
		return num(this.settings.chartHours) ?? 24;
	}

	/**
	 * Loads the history of the tile
	 *
	 * @param {string} state state of the main value, relative to the device
	 */
	#loadHistory(state) {
		if (this.#base) {
			this.#history.show(this.socket, this.#historyState || `${this.#base}.${state}`, this.#hours);
		} else if (this.#hours > 0) {
			this.#history.sample();
		} else {
			this.#history.stop();
		}
	}

	/** @returns {import('./tile.js').DetailRow[]} the state chosen for the history as a row of the detail dialog */
	#historyRow() {
		const id = this.#historyState;
		if (!id) {
			return [];
		}
		const common = /** @type {any} */ (this.objects[id]?.common);
		const unit = String(common?.unit || '');
		const n = num(this.states[id]?.val);
		return [
			{
				id,
				label: this.text(common?.name) || id,
				value: n === null ? '–' : `${n.toLocaleString(this.systemLang, { maximumFractionDigits: 1 })} ${unit}`,
				unit,
			},
		];
	}

	/** Without a chosen appliance, take the first one of the instance */
	#findDevice() {
		const instance = this.#instance;
		if (!this.socket || this.settings.device || this.#searched === instance) {
			return;
		}
		this.#searched = instance;
		this.socket
			.getObjectViewSystem('device', `${instance}.`, `${instance}.\u9999`)
			.then(devices => {
				const ids = Object.keys(devices || {})
					.filter(id => !id.slice(instance.length + 1).includes('.'))
					.sort();
				if (ids[0] && this.#instance === instance) {
					this.#autoBase = ids[0];
					// the setter subscribes the states of the new appliance
					this.settings = { ...this.settings };
				}
			})
			.catch(() => {});
	}

	/**
	 * @param {string} state state id relative to the appliance
	 * @returns {unknown} its value; sample data in the editor
	 */
	#val(state) {
		const base = this.#base;
		if (!base) {
			return /** @type {Record<string, unknown>} */ (SAMPLE)[state];
		}
		return this.states[`${base}.${state}`]?.val;
	}

	/**
	 * @param {unknown} value number
	 * @param {number} decimals decimals to show
	 * @returns {string} formatted in the system language, `–` if unknown
	 */
	#num(value, decimals) {
		const n = num(value);
		if (n === null) {
			return '–';
		}
		return n.toLocaleString(this.systemLang, {
			minimumFractionDigits: decimals,
			maximumFractionDigits: decimals,
		});
	}

	/**
	 * @param {unknown} value ISO timestamp
	 * @returns {string} date and time in the system language
	 */
	#date(value) {
		if (!value) {
			return '–';
		}
		const date = new Date(String(value));
		if (Number.isNaN(date.getTime())) {
			return String(value);
		}
		return date.toLocaleString(this.systemLang, { dateStyle: 'short', timeStyle: 'short' });
	}

	/** @returns {boolean} the appliance takes commands: not in the editor, and online */
	#writable() {
		return !this.editMode && !!this.socket && !!this.#base && this.#val('status.online') !== false;
	}

	/** Draws the card: header, the values of the tile and the icons of the functions */
	render() {
		const card = /** @type {HTMLElement} */ (this.shadowRoot?.querySelector('.card'));
		this.#findDevice();
		const base = this.#base;
		// no appliance and not in the editor: say so instead of showing made-up values
		if (!base && this.socket && !this.editMode) {
			card.className = 'card';
			card.innerHTML = `<div class="empty">${esc(this.text(T.noDevice))}</div>`;
			return;
		}
		const type = this.#type;
		const online = this.#val('status.online') !== false;
		const main = this.#main(type);
		if (main) {
			this.#loadHistory(main.state);
		}
		const value = main ? num(this.#val(main.state)) : null;
		const closed = type === 'SENSE_GUARD' && this.#val('valveOpen') === false;
		const name = this.#name();
		const tile = renderTile({
			state: !online ? 'offline' : closed ? 'warn' : 'on',
			edit: this.editMode,
			icon: svg(closed ? 'block' : type === 'SENSE' ? 'thermometer' : 'drop'),
			// "Cellar (Sense Guard)": the symbol and the values say the type, the tooltip keeps the full name
			name: name.replace(/\s*\((Sense|Sense Guard|Blue|Blue Home|Blue Professional)\)$/, '') || name,
			tooltip: name,
			status: this.#status(type),
			main: { value: this.#num(value, main?.decimals ?? 1), unit: main?.unit },
			badges: this.#statusIcons(type, online),
			actions: this.#actions(type),
			values: this.#values(type).map(r => ({ ...r, shown: !!main && r.state === main.state })),
			history: this.#history,
			trend: !this.#historyState,
			historyUnit: this.#historyRow()[0]?.unit,
			lang: this.systemLang,
			info: this.text(T.moreInfo),
			decimals: main?.decimals,
		});
		card.className = tile.className;
		card.innerHTML = tile.html;
		this.#detail?.update();
	}

	/** @returns {string} name of the appliance; its type until the object is read */
	#name() {
		const base = this.#base;
		if (!base) {
			return 'Sense Guard';
		}
		const typeInfo = TYPES[/** @type {keyof typeof TYPES} */ (this.#type)];
		return this.text(this.objects[base]?.common?.name) || this.text(typeInfo?.label || T.device);
	}

	/**
	 * @param {string} type appliance type
	 * @returns {(typeof VALUES)[string][number] | undefined} the big value: chosen in the settings, else the first of the type
	 */
	#main(type) {
		const values = VALUES[type] || [];
		return values.find(v => v.state === this.settings.main) || values[0];
	}

	/**
	 * @param {string} type appliance type
	 * @returns {string} what matters besides the big value
	 */
	#status(type) {
		if (this.#val('status.online') === false) {
			return this.text(T.offline);
		}
		if (type === 'SENSE_GUARD') {
			const open = this.#val('valveOpen');
			const valve =
				open === undefined || open === null
					? ''
					: `${this.text(T.valve)} ${this.text(open ? T.valveOpen : T.valveClosed).toLowerCase()}`;
			return [valve, `${this.#num(this.#val('flowRate'), 1)} l/min`].filter(Boolean).join(' · ');
		}
		const other = (VALUES[type] || []).find(v => v !== this.#main(type));
		return other
			? `${this.text(other.label)} ${this.#num(this.#val(other.state), other.decimals)} ${other.unit}`
			: this.text(T.online);
	}

	/**
	 * Status icons of the Device Manager card: connection, WiFi, battery, warning, update
	 *
	 * @param {string} type appliance type
	 * @param {boolean} online appliance online
	 * @returns {string} HTML
	 */
	#statusIcons(type, online) {
		const icons = [];
		const wifi = num(this.#val('status.wifiQuality'));
		icons.push(
			`<span class="ico" title="${esc(this.text(online ? T.online : T.offline))}${wifi !== null ? ` – ${esc(this.text(T.wifi))} ${wifi}` : ''}">${svg(online ? 'wifi' : 'wifiOff', online ? 'ok' : 'error')}${wifi !== null && online ? `<span>${wifi}</span>` : ''}</span>`,
		);
		if (type === 'SENSE') {
			const battery = num(this.#val('battery'));
			if (battery !== null) {
				const color = battery <= 10 ? 'error' : battery <= 25 ? 'warning' : 'ok';
				icons.push(
					`<span class="ico" title="${esc(this.text(T.battery))}">${svg('battery', color)}<span>${battery}%</span></span>`,
				);
			}
		}
		if (type === 'SENSE_GUARD' && this.#val('valveOpen') === false) {
			icons.push(
				`<span class="ico" title="${esc(this.text(T.valve))}: ${esc(this.text(T.valveClosed))}">${svg('warning', 'warning')}</span>`,
			);
		}
		if (this.#val('status.updateAvailable') === true) {
			icons.push(
				`<span class="ico" title="${esc(this.text(T.updateAvailable))}">${svg('update', 'info')}</span>`,
			);
		}
		return icons.join('');
	}

	/**
	 * The values of the Device Manager tile
	 *
	 * @param {string} type appliance type
	 * @returns {{state: string, label: string, value: string, unit?: string, decimals?: number}[]} values with their state
	 */
	#values(type) {
		/** @type {{state: string, label: string, value: string, unit?: string, decimals?: number}[]} */
		const rows = (VALUES[type] || [])
			.filter(v => !v.optional || num(this.#val(v.state)) !== null)
			.map(v => {
				const n = num(this.#val(v.state));
				return {
					state: v.state,
					label: this.text(v.label),
					value: n === null ? '–' : `${this.#num(n, v.decimals)} ${v.unit}`,
					unit: v.unit,
					decimals: v.decimals,
				};
			});
		if (type === 'SENSE_GUARD') {
			const open = this.#val('valveOpen');
			rows.unshift({
				state: '',
				label: this.text(T.valve),
				value: open === undefined || open === null ? '–' : this.text(open ? T.valveOpen : T.valveClosed),
			});
		}
		return rows;
	}

	/**
	 * One icon per function, as on the Device Manager card
	 *
	 * @param {string} type appliance type
	 * @returns {string} HTML, empty for appliances without functions
	 */
	#actions(type) {
		const actions = ACTIONS[type];
		if (!actions) {
			return '';
		}
		const writable = this.#writable();
		const offline = !writable && this.#base && !this.editMode && this.socket;
		// the valve icon shows a closed valve, as on the Device Manager card
		const valveClosed = this.#val('valveOpen') === false;
		return actions
			.map(a => {
				const closed = a.action === 'valve' && valveClosed;
				const label = this.text(closed ? T.valveClosedAction : a.label);
				const title = offline ? `${label} – ${this.text(T.readOnly)}` : label;
				return `<button class="action${this.#busy === a.action ? ' busy' : ''}${closed ? ' closed' : ''}" data-action="${a.action}" data-label="${esc(this.text(a.label))}" title="${esc(title)}" ${writable || this.editMode ? '' : 'disabled'}>${closed ? svg('block', 'warning') : svg(a.icon)}</button>`;
			})
			.join('');
	}

	/** @param {Event} e click somewhere in the card */
	#onClick(e) {
		if (this.editMode) {
			return;
		}
		const target = /** @type {HTMLElement} */ (e.target).closest('button');
		if (target?.hasAttribute('disabled')) {
			return;
		}
		// the whole tile opens the details, as in devices
		if (!target || target.dataset.info) {
			// read-only: also while the appliance is offline
			this.#showInfo().catch(err => console.warn(`<${TAG}>: ${err}`));
			return;
		}
		if (!this.#writable()) {
			return;
		}
		if (target.dataset.action) {
			this.#onAction(target.dataset.action).catch(err => console.warn(`<${TAG}>: ${err}`));
		}
	}

	/**
	 * @param {unknown} value minutes
	 * @returns {string} e.g. `3 d 4 h` or `25 min`
	 */
	#duration(value) {
		const n = num(value);
		if (n === null) {
			return '–';
		}
		const days = Math.floor(n / 1440);
		const hours = Math.floor((n % 1440) / 60);
		if (days) {
			return `${days.toLocaleString(this.systemLang)} d${hours ? ` ${hours} h` : ''}`;
		}
		return hours ? `${hours} h ${Math.round(n % 60)} min` : `${Math.round(n)} min`;
	}

	/**
	 * @param {unknown} value value of a state
	 * @param {{kind: string, unit?: string, decimals?: number}} row row of the info dialog
	 * @returns {string} formatted value, empty if the appliance has none
	 */
	#infoValue(value, row) {
		if (value === null || value === undefined || value === '') {
			return '';
		}
		switch (row.kind) {
			case 'bool':
				return this.text(value === true || value === 'true' ? T.yes : T.no);
			case 'date':
				return this.#date(value);
			case 'minutes':
				return this.#duration(value);
			case 'num':
				return num(value) === null
					? ''
					: `${this.#num(value, row.decimals ?? 0)}${row.unit ? ` ${row.unit}` : ''}`;
			default:
				return String(value);
		}
	}

	/** Details as in devices: functions, values, history; below them the information the card does not show */
	async #showInfo() {
		const base = this.#base;
		const socket = this.socket;
		if (!base || !socket) {
			return;
		}
		const type = this.#type;
		const sections = INFO_SECTIONS.filter(s => !s.types || s.types.includes(type));
		const ids = sections.flatMap(s => s.rows.map(r => `${base}.${r.state}`));
		const states = await Promise.all(ids.map(id => socket.getState(id).catch(() => null)));
		/** @type {Record<string, unknown>} */
		const values = Object.fromEntries(ids.map((id, i) => [id, states[i]?.val]));

		const applianceId = base.slice(base.indexOf('.', base.indexOf('.') + 1) + 1);
		const html = sections
			.map((section, i) => {
				/** @type {{label: {en: string, de: string}, value: string, sub?: boolean}[]} */
				const rows = section.rows
					.map(r => ({ label: r.label, value: this.#infoValue(values[`${base}.${r.state}`], r), sub: r.sub }))
					.filter(r => r.value !== '');
				if (i === 0) {
					rows.unshift({
						label: T.type,
						value: this.text(TYPES[/** @type {keyof typeof TYPES} */ (type)]?.label || T.device),
					});
				}
				// as in the Device Manager: points bold, their details small and dimmed; a point and its details
				// stay together in one block, the blocks fill two columns of the dialog
				/** @type {string[]} */
				const blocks = [];
				for (const r of rows) {
					const row = r.sub
						? `<div class="row sub">${esc(this.text(r.label))}: ${esc(r.value)}</div>`
						: `<div class="row"><b>${esc(this.text(r.label))}:</b> ${esc(r.value)}</div>`;
					if (r.sub && blocks.length) {
						blocks[blocks.length - 1] += row;
					} else {
						blocks.push(row);
					}
				}
				// the long appliance id gets the whole width
				const head =
					i === 0
						? `<div class="row"><b>${esc(this.text(T.applianceId))}:</b> ${esc(applianceId)}</div>`
						: '';
				return blocks.length
					? `<h3>${esc(this.text(section.title))}</h3>${head}<div class="blocks">${blocks.map(b => `<div class="block">${b}</div>`).join('')}</div>`
					: '';
			})
			.join('');

		const element = document.createElement('div');
		// the element leaves the card, so it takes the theme with it
		for (const [name, value] of Object.entries(getThemeCssVariables(this.theme))) {
			element.style.setProperty(name, value);
		}
		const main = this.#main(type);
		this.#detail = new TileDetail(
			element,
			() => ({
				status: this.#status(type),
				actions: this.#actions(type),
				rows: [
					...this.#historyRow(),
					...this.#values(type).map(r => ({ ...r, id: r.state ? `${base}.${r.state}` : undefined })),
				],
			}),
			{
				socket,
				lang: this.systemLang,
				text: text => this.text(text),
				onAction: action => {
					this.#onAction(action).catch(err => console.warn(`<${TAG}>: ${err}`));
				},
			},
			{
				info: html,
				infoStyle: INFO_STYLE,
				historyId: this.#historyState || (main ? `${base}.${main.state}` : ''),
				hours: this.#hours,
			},
		);
		await this.openDialog({ title: this.#name(), element, width: 560 });
		this.#detail = null;
	}

	/**
	 * Dialog of a function in the look of the Device Manager dialogs: a coloured bar per part, small fields,
	 * the button of the function at the bottom. Rendered by the card itself, so it looks the same in every host.
	 *
	 * @param {{en: string, de: string}} title title of the dialog
	 * @param {DialogPart[]} parts parts of the dialog, each below its bar
	 * @param {{en: string, de: string} | null} ok text of the button of the function; null: only a button to close
	 * @returns {Promise<Record<string, number | boolean> | null>} the values of the fields, null if cancelled
	 */
	async #dialog(title, parts, ok) {
		const element = document.createElement('div');
		for (const [name, value] of Object.entries(getThemeCssVariables(this.theme))) {
			element.style.setProperty(name, value);
		}
		const html = parts
			.map(part => {
				const fields = (part.fields || []).map(f => this.#field(f)).join('');
				return `${part.bar ? `<div class="bar">${esc(this.text(part.bar))}</div>` : ''}${
					part.text ? `<div class="text">${esc(this.text(part.text))}</div>` : ''
				}${fields ? `<div class="grid" style="grid-template-columns: repeat(${part.cols || 1}, minmax(0, 1fr))">${fields}</div>` : ''}`;
			})
			.join('');
		const root = element.attachShadow({ mode: 'open' });
		root.innerHTML = `<style>${DIALOG_STYLE}</style><form>${html}<div class="buttons">${
			ok
				? `<button type="button" data-close="1">${esc(this.text(T.cancel))}</button><button type="submit" class="primary">${esc(this.text(ok))}</button>`
				: `<button type="button" class="primary" data-close="1">${esc(this.text(T.ok))}</button>`
		}</div></form>`;
		const form = /** @type {HTMLFormElement} */ (root.querySelector('form'));
		/** @param {unknown} detail result of the dialog */
		const close = detail =>
			element.dispatchEvent(new CustomEvent('iob-dialog-close', { detail, bubbles: true, composed: true }));
		form.addEventListener('submit', e => {
			e.preventDefault();
			close(ok ? this.#formValues(form) : null);
		});
		root.querySelector('[data-close]')?.addEventListener('click', () => close(null));
		const result = await this.openDialog({ title, element, width: 360 });
		return result && typeof result === 'object' ? /** @type {Record<string, number | boolean>} */ (result) : null;
	}

	/**
	 * @param {DialogField} f field of a dialog
	 * @returns {string} HTML
	 */
	#field(f) {
		const name = esc(f.name);
		if (f.type === 'checkbox') {
			return `<label class="check"><input type="checkbox" name="${name}" ${f.value === true ? 'checked' : ''}>${esc(this.text(f.label))}</label>`;
		}
		if (f.type === 'radio') {
			return `<div class="seg">${(f.options || [])
				.map(
					o =>
						`<label><input type="radio" name="${name}" value="${o.value}" ${o.value === f.value ? 'checked' : ''}><span>${esc(this.text(o.text))}</span></label>`,
				)
				.join('')}</div>`;
		}
		return `<label>${esc(this.text(f.label))}<span class="field"><input type="number" name="${name}" value="${esc(f.value)}" min="${f.min ?? ''}" max="${f.max ?? ''}" step="${f.step ?? 1}">${f.unit ? `<span>${esc(f.unit)}</span>` : ''}</span></label>`;
	}

	/**
	 * @param {HTMLFormElement} form form of a dialog
	 * @returns {Record<string, number | boolean>} its values: numbers, checkboxes as true / false
	 */
	#formValues(form) {
		/** @type {Record<string, number | boolean>} */
		const values = {};
		for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll('input'))) {
			if (input.type === 'checkbox') {
				values[input.name] = input.checked;
			} else if (input.type === 'radio') {
				if (input.checked) {
					values[input.name] = Number(input.value);
				}
			} else if (input.value !== '' && num(input.value) !== null) {
				values[input.name] = Number(input.value);
			}
		}
		return values;
	}

	/**
	 * @param {{en: string, de: string}} title title of the dialog
	 * @param {{en: string, de: string}} text question
	 * @param {{en: string, de: string}} ok text of the button
	 * @returns {Promise<boolean>} confirmed
	 */
	async #confirm(title, text, ok) {
		return !!(await this.#dialog(title, [{ text }], ok));
	}

	/**
	 * An icon of the functions: its dialog, then the states
	 *
	 * @param {string} action data-action of the icon
	 */
	async #onAction(action) {
		switch (action) {
			case 'valve': {
				const closed = this.#val('valveOpen') === false;
				if (await this.#confirm(T.valve, closed ? T.confirmOpen : T.confirmClose, closed ? T.open : T.close)) {
					return this.#send(action, { [closed ? 'controls.valveOpen' : 'controls.valveClose']: true });
				}
				return;
			}
			case 'pipeCheck':
				if (this.#val('valveOpen') !== false) {
					await this.#dialog(T.pipeCheck, [{ text: T.closeValveFirst }], null);
					return;
				}
				if (await this.#confirm(T.pipeCheck, T.confirmPipeCheck, T.start)) {
					return this.#send(action, { 'controls.startPressureMeasurement': true });
				}
				return;
			case 'snooze': {
				if (this.#val('controls.snooze.active') === true) {
					if (await this.#confirm(T.snooze, T.silenced, T.stop)) {
						return this.#send(action, { 'controls.snooze.stop': true });
					}
					return;
				}
				const result = await this.#dialog(
					T.snooze,
					[
						{
							bar: T.silenceAlarms,
							fields: [
								{
									type: 'number',
									name: 'duration',
									label: T.duration,
									unit: 'min',
									min: 1,
									max: 240,
									value: num(this.#val('controls.snooze.duration')) ?? 5,
								},
							],
						},
					],
					T.start,
				);
				if (!result) {
					return;
				}
				const duration = num(result.duration);
				// the duration is stored first: the adapter reads it when start arrives
				return this.#send(action, {
					...(duration !== null ? { 'controls.snooze.duration': Math.min(240, Math.max(1, duration)) } : {}),
					'controls.snooze.start': true,
				});
			}
			case 'limit': {
				const result = await this.#dialog(
					T.waterLimit,
					[
						{
							bar: T.limit,
							fields: [
								{
									type: 'number',
									name: 'limit',
									label: T.amount,
									unit: 'l',
									min: 0,
									max: 2000,
									value: num(this.#val('controls.withdrawalAmountLimit')) ?? 300,
								},
							],
						},
					],
					T.save,
				);
				const limit = num(result?.limit);
				if (limit === null) {
					return;
				}
				return this.#send(action, { 'controls.withdrawalAmountLimit': Math.min(2000, Math.max(0, limit)) });
			}
			case 'sprinkler':
				return this.#editSprinkler();
			case 'dispense': {
				const result = await this.#dialog(
					T.dispense,
					[
						{
							bar: T.dispenseWater,
							fields: [
								{
									type: 'radio',
									name: 'tapType',
									options: TAP_TYPES,
									value: num(this.#val('controls.tapType')) || 1,
								},
								{
									type: 'number',
									name: 'tapAmount',
									label: T.amount,
									unit: 'ml',
									min: TAP_MIN,
									max: TAP_MAX,
									step: TAP_STEP,
									value: clampAmount(num(this.#val('controls.tapAmount')) ?? 250),
								},
							],
						},
					],
					T.dispense,
				);
				if (!result) {
					return;
				}
				// type and amount first: the adapter reads both when the trigger arrives
				return this.#send(action, {
					'controls.tapType': num(result.tapType) || 1,
					'controls.tapAmount': clampAmount(num(result.tapAmount) ?? 250),
					'controls.dispenseTrigger': true,
				});
			}
			case 'resetCo2':
			case 'resetFilter': {
				const co2 = action === 'resetCo2';
				const title = co2 ? T.resetCo2 : T.resetFilter;
				if (await this.#confirm(title, co2 ? T.confirmResetCo2 : T.confirmResetFilter, title)) {
					return this.#send(action, { [`controls.${action}`]: true });
				}
			}
		}
	}

	/** Sprinkler mode: start, stop and days in one dialog, then save in one call */
	async #editSprinkler() {
		/**
		 * @param {string} key state below controls.sprinkler
		 * @param {{en: string, de: string}} label field label
		 * @param {number} max highest value
		 * @param {string} unit unit
		 * @returns {DialogField} field
		 */
		const time = (key, label, max, unit) => ({
			type: 'number',
			name: key,
			label,
			unit,
			min: 0,
			max,
			value: num(this.#val(`controls.sprinkler.${key}`)) ?? 0,
		});
		const result = await this.#dialog(
			T.sprinkler,
			[
				{
					bar: T.start,
					cols: 2,
					fields: [time('startHour', T.hour, 23, 'h'), time('startMinute', T.minute, 59, 'min')],
				},
				{
					bar: T.stop,
					cols: 2,
					fields: [time('stopHour', T.hour, 23, 'h'), time('stopMinute', T.minute, 59, 'min')],
				},
				{
					bar: T.days,
					// four per row, so the days fit on a phone
					cols: 4,
					fields: DAYS.map(day => ({
						type: 'checkbox',
						name: `active${day}`,
						label: DAY_SHORT[DAYS.indexOf(day)],
						value: this.#val(`controls.sprinkler.active${day}`) === true,
					})),
				},
			],
			T.save,
		);
		if (!result) {
			return;
		}
		const limits = { startHour: 23, startMinute: 59, stopHour: 23, stopMinute: 59 };
		/** @type {Record<string, ioBroker.StateValue>} */
		const values = {};
		for (const key of SPRINKLER_TIMES) {
			const n = num(result[key]);
			if (n !== null) {
				values[`controls.sprinkler.${key}`] = Math.min(
					limits[/** @type {keyof typeof limits} */ (key)],
					Math.max(0, Math.round(n)),
				);
			}
		}
		for (const day of DAYS) {
			values[`controls.sprinkler.active${day}`] = result[`active${day}`] === true;
		}
		values['controls.sprinkler.save'] = true;
		await this.#send('sprinkler', values);
	}

	/**
	 * Write the states of a command in this order: values first, the trigger last
	 *
	 * @param {string} action button that shows it is busy
	 * @param {Record<string, ioBroker.StateValue>} values states relative to the appliance
	 */
	async #send(action, values) {
		const base = this.#base;
		if (!base || !this.#writable()) {
			return;
		}
		this.#busy = action;
		clearTimeout(this.#busyTimer);
		this.#busyTimer = setTimeout(() => {
			this.#busy = '';
			this.render();
		}, BUSY_MS);
		this.render();
		for (const [state, val] of Object.entries(values)) {
			await this.setState(`${base}.${state}`, val);
		}
	}
}

defineWebComponent(TAG, GroheDeviceCard);

export { GroheDeviceCard };
