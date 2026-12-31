// Tile look and history shared by the web components of grohe-smarthome,
// schlueter-thermostat and smartthings-local. The file is the same in all three
// adapters: change it in one and copy it to the others.
//
// The look follows the tiles of ioBroker.devices: a symbol on a round plate, a
// big value, name and status, the history as a pale line behind them, and a tint
// while the device is on. One DOM serves every size; container queries arrange it
// (1×1, 2×½, 2×1, 1×2, 2×2 and a height that follows the content).

/**
 * @typedef {{ts: number, val: number}} Point
 * @typedef {{en: string, de: string}} Text
 * @typedef {import('@iobroker/web-components').WebComponentSocket} Socket
 * @typedef {{label: string, value: string, id?: string, unit?: string, decimals?: number}} DetailRow
 * @typedef {{label: string, value: number, min: number, max: number, step: number, hold: string, disabled: boolean}} Dial
 * @typedef {{status: string, actions: string, rows: DetailRow[], dial?: Dial | null}} DetailContent
 * @typedef {{socket: Socket | null, lang: string, text: (text: Text) => string, onAction: (action: string) => void, onHold?: (value: number) => void}} DetailHost
 */

const HOUR = 3_600_000;
/** How long a loaded history is shown before it is read again */
const REFRESH_MS = 5 * 60_000;
/** Periods of the detail dialog in hours, as in devices */
const RANGES = [1, 6, 12, 24, 72, 168];

const T = {
	hours: { en: 'h', de: 'h' },
	days: { en: 'd', de: 'T' },
	to: { en: 'to', de: 'bis' },
	noHistory: {
		en: 'No recorded values in this period. The value must be recorded by the default history adapter of ioBroker.',
		de: 'Keine aufgezeichneten Werte in diesem Zeitraum. Der Wert muss vom Standard-History-Adapter von ioBroker aufgezeichnet werden.',
	},
	loading: { en: 'Loading …', de: 'Lädt …' },
	back: { en: 'Earlier', de: 'Früher' },
	forward: { en: 'Later', de: 'Später' },
};

/**
 * @param {unknown} value text
 * @returns {string} HTML-escaped text
 */
export function esc(value) {
	return String(value ?? '').replace(
		/[&<>"']/g,
		c =>
			/** @type {Record<string, string>} */ ({
				'&': '&amp;',
				'<': '&lt;',
				'>': '&gt;',
				'"': '&quot;',
				"'": '&#39;',
			})[c],
	);
}

/**
 * @param {unknown} value number or anything
 * @returns {number | null} finite number or null
 */
export function num(value) {
	const n = typeof value === 'number' ? value : value === null || value === '' ? NaN : Number(value);
	return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

/** @type {WeakMap<object, Promise<string>>} default history instance per connection */
const instances = new WeakMap();

/**
 * @param {Socket} socket connection of the host
 * @returns {Promise<string>} the default history instance of ioBroker, empty if there is none
 */
function historyInstance(socket) {
	let instance = instances.get(socket);
	if (!instance) {
		instance = socket
			.getObject('system.config')
			.then(obj => String(/** @type {any} */ (obj)?.common?.defaultHistory || ''))
			.catch(() => {
				// asked again next time: the connection may have been down
				instances.delete(socket);
				return '';
			});
		instances.set(socket, instance);
	}
	return instance;
}

/**
 * Recorded numbers of a state. `custom` of the state is not checked: the recorder adapter records without it.
 *
 * @param {Socket | null} socket connection of the host
 * @param {string} id full state id
 * @param {number} start first time
 * @param {number} end last time
 * @returns {Promise<Point[]>} points by time, empty without history
 */
export async function loadHistory(socket, id, start, end) {
	if (!socket || typeof socket.getHistory !== 'function') {
		return [];
	}
	const instance = await historyInstance(socket);
	if (!instance) {
		return [];
	}
	const result = await socket.getHistory(id, {
		instance,
		start,
		end,
		from: false,
		ack: false,
		q: false,
		addId: false,
		aggregate: 'minmax',
		count: 500,
		returnNewestEntries: true,
	});
	return (Array.isArray(result) ? result : [])
		.map(p => ({ ts: Number(p?.ts), val: num(p?.val) }))
		.filter(/** @returns {p is Point} */ p => p.val !== null && p.ts >= start && p.ts <= end)
		.sort((a, b) => a.ts - b.ts);
}

/** History shown on the tile itself: loaded when the state or period changes, then every few minutes */
export class TileHistory {
	/** @type {Point[]} */
	points = [];

	/** @type {number} */
	start = 0;

	/** @type {number} */
	end = 0;

	#key = '';

	/** @type {ReturnType<typeof setInterval> | undefined} */
	#timer;

	/** @type {() => void} */
	#onChange;

	/** @param {() => void} onChange called when the points changed */
	constructor(onChange) {
		this.#onChange = onChange;
	}

	/** @returns {boolean} there is a line to draw */
	get visible() {
		return this.points.length > 1;
	}

	/**
	 * Call it with every draw: it loads only what is new
	 *
	 * @param {Socket | null} socket connection of the host
	 * @param {string} id full state id, empty for no history
	 * @param {number} hours period, 0 for no history
	 */
	show(socket, id, hours) {
		const key = socket && id && hours > 0 ? `${id}|${hours}` : '';
		if (key === this.#key) {
			return;
		}
		this.stop();
		this.#key = key;
		if (!key) {
			return;
		}
		const load = () => {
			const end = Date.now();
			const start = end - hours * HOUR;
			loadHistory(socket, id, start, end)
				.then(points => {
					// the answer of an older request must not replace the new state
					if (this.#key === key) {
						Object.assign(this, { points, start, end });
						this.#onChange();
					}
				})
				.catch(err => console.warn(`Cannot load the history of ${id}: ${err}`));
		};
		load();
		this.#timer = setInterval(load, REFRESH_MS);
	}

	/** Sample line for the editor of a host */
	sample() {
		this.stop();
		this.end = Date.now();
		this.start = this.end - 24 * HOUR;
		this.points = Array.from({ length: 25 }, (_, i) => ({
			ts: this.start + i * HOUR,
			val: 21 + Math.sin(i / 3.5) + Math.sin(i / 1.3) * 0.25,
		}));
	}

	/** Stop loading, e.g. when the host removes the card */
	stop() {
		clearInterval(this.#timer);
		this.#timer = undefined;
		this.#key = '';
		this.points = [];
	}
}

/**
 * Path of a line and of the area below it in a box of 100 × 100
 *
 * @param {Point[]} points at least two
 * @param {number} start time at the left edge
 * @param {number} end time at the right edge
 * @param {number} min value at the bottom
 * @param {number} max value at the top
 * @returns {{line: string, area: string}} SVG paths
 */
function paths(points, start, end, min, max) {
	const x = (/** @type {number} */ ts) => (((ts - start) / (end - start)) * 100).toFixed(2);
	const y = (/** @type {number} */ val) => (100 - ((val - min) / (max - min || 1)) * 100).toFixed(2);
	const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts)},${y(p.val)}`).join('');
	return { line, area: `${line}L${x(points[points.length - 1].ts)},100L${x(points[0].ts)},100Z` };
}

/**
 * @param {Point[]} points any number of points
 * @returns {{min: number, max: number}} smallest and biggest value
 */
export function minMax(points) {
	return points.reduce((r, p) => ({ min: Math.min(r.min, p.val), max: Math.max(r.max, p.val) }), {
		min: Infinity,
		max: -Infinity,
	});
}

/**
 * Points since midnight, with the one before it: that value was still valid at midnight
 *
 * @param {Point[]} points at least one, by time
 * @returns {Point[]} the points of today, at least one
 */
export function today(points) {
	const midnight = new Date().setHours(0, 0, 0, 0);
	const first = points.findIndex(p => p.ts >= midnight);
	return points.slice(first < 0 ? -1 : Math.max(0, first - 1));
}

/**
 * Direction of the last half hour, as the trend arrow of devices
 *
 * @param {Point[]} points at least two, by time
 * @returns {string} arrow, empty while the value hardly changes (less than 5 % of its range)
 */
export function trend(points) {
	const last = points[points.length - 1];
	const from = Date.now() - 30 * 60_000;
	const before = points.filter(p => p.ts <= from).pop() || points[0];
	const { min, max } = minMax(points);
	const change = last.val - before.val;
	return !change || Math.abs(change) < (max - min) * 0.05 ? '' : change > 0 ? '↗' : '↘';
}

/**
 * The pale line behind the texts of a tile
 *
 * @param {TileHistory} history loaded history
 * @returns {string} HTML, empty without a line
 */
export function sparkline(history) {
	if (!history.visible) {
		return '';
	}
	const { min, max } = minMax(history.points);
	const pad = (max - min || 1) * 0.1;
	const { line, area } = paths(history.points, history.start, history.end, min - pad, max + pad);
	return `<svg class="spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${area}"/><path class="line" d="${line}"/></svg>`;
}

/**
 * Round values for the lines of a chart
 *
 * @param {number} min smallest value
 * @param {number} max biggest value
 * @param {number} count wanted number of steps
 * @returns {number[]} values on a step of 1, 2 or 5
 */
export function ticks(min, max, count) {
	const raw = (max - min || Math.abs(max) * 0.1 || 1) / count;
	const power = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 5, 10].map(f => f * power).find(s => s >= raw * 0.999) || power * 10;
	const first = Math.floor(min / step + 1e-9);
	const last = Math.max(first + 1, Math.ceil(max / step - 1e-9));
	return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/**
 * @param {number} start time at the left edge
 * @param {number} end time at the right edge
 * @returns {{ts: number, day: boolean}[]} full hours or days, in local time
 */
function timeTicks(start, end) {
	const hours = (end - start) / HOUR;
	const step = hours <= 1.5 ? 0.25 : hours <= 6 ? 2 : hours <= 12 ? 3 : hours <= 24 ? 6 : 24;
	const at = new Date(start);
	at.setHours(0, 0, 0, 0);
	const result = [];
	// `setMinutes` instead of adding ms: the day the clocks change has 23 or 25 hours
	for (let i = 0; at.getTime() <= end && i < 1000; i++) {
		if (at.getTime() >= start) {
			result.push({ ts: at.getTime(), day: step === 24 });
		}
		at.setMinutes(at.getMinutes() + step * 60);
	}
	return result;
}

/**
 * Chart with axes, for the big tiles and the detail dialog
 *
 * @param {Point[]} points at least two
 * @param {number} start time at the left edge
 * @param {number} end time at the right edge
 * @param {string} lang language of the numbers and days
 * @returns {string} HTML
 */
export function chart(points, start, end, lang) {
	const { min, max } = minMax(points);
	const values = ticks(min, max, 4);
	const bottom = values[0];
	const top = values[values.length - 1];
	const { line, area } = paths(points, start, end, bottom, top);
	const y = values
		.map((v, i) => {
			const pos = (100 - ((v - bottom) / (top - bottom)) * 100).toFixed(2);
			return `<i class="h" style="top:${pos}%"></i><span class="y${i % 2 ? ' alt' : ''}" style="top:${pos}%">${esc(v.toLocaleString(lang))}</span>`;
		})
		.join('');
	const x = timeTicks(start, end)
		.map(({ ts, day }, i) => {
			const pos = ((ts - start) / (end - start)) * 100;
			const text = new Date(ts).toLocaleString(
				lang,
				day ? { weekday: 'short' } : { hour: '2-digit', minute: '2-digit' },
			);
			// a text at the very edge would be cut off
			const label =
				pos > 4 && pos < 96
					? `<span class="x${i % 2 ? ' alt' : ''}" style="left:${pos.toFixed(2)}%">${esc(text)}</span>`
					: '';
			return `<i class="v" style="left:${pos.toFixed(2)}%"></i>${label}`;
		})
		.join('');
	return `<div class="plot">${y}${x}<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${area}"/><path class="line" d="${line}"/></svg></div>`;
}

const CHART_STYLE = `
.plot { position: absolute; inset: 8px 2px 20px 34px; }
.plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.plot i { position: absolute; background: var(--iob-divider); }
.plot i.h { left: 0; right: 0; height: 1px; }
.plot i.v { top: 0; bottom: 0; width: 1px; }
.plot span { position: absolute; font-size: 10px; line-height: 1; color: var(--iob-text-secondary); white-space: nowrap; }
.plot .y { right: 100%; margin-right: 5px; transform: translateY(-50%); }
.plot .x { top: 100%; margin-top: 6px; transform: translateX(-50%); }
.line { fill: none; stroke: var(--line); stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.area { fill: var(--line); opacity: .13; }
`;

/**
 * Values as small columns: label above, value below
 *
 * @param {string} p selector in front of every rule
 * @returns {string} CSS
 */
const COLUMNS = p => `
${p} .values { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 10px; align-content: center; }
${p} .value { flex-direction: column; gap: 0; }
${p} .value .label { font-size: 11px; line-height: 14px; }
${p} .value .val { font-size: 13px; line-height: 16px; }
`;

/**
 * Header in one line: plate, name and status, big value, status icons
 *
 * @param {string} p selector in front of every rule
 * @returns {string} CSS
 */
const HEADER = p => `
${p} .tile { grid-template-columns: auto minmax(0, 1fr) auto; }
${p} .plate { grid-area: 1 / 1; align-self: center; }
${p} .title { grid-area: 1 / 2; align-self: center; }
${p} .side { grid-area: 1 / 3; align-self: center; align-items: flex-end; justify-content: center; }
${p} .main { font-size: 24px; }
${p} .side .main { display: block; }
${p} .body .main, ${p} .minmax { display: none; }
`;

/**
 * One column wide and two high (1×2)
 *
 * @param {string} p selector in front of every rule
 * @returns {string} CSS
 */
const TALL = p => `
${p} .tile { grid-template-rows: auto auto auto auto minmax(0, 1fr) auto; row-gap: 6px; }
${p} .spark { display: none; }
${p} .body { grid-area: 2 / 1 / 3 / -1; }
${p} .title { grid-area: 3 / 1 / 4 / -1; }
${p} .values { display: block; grid-area: 4 / 1 / 5 / -1; }
${p} .chart { display: block; grid-area: 5 / 1 / 6 / -1; }
${p} .actions { display: flex; flex-wrap: wrap; grid-area: 6 / 1 / 7 / -1; }
${p} .action { width: 32px; height: 32px; }
`;

/**
 * Two columns wide and high (2×2)
 *
 * @param {string} p selector in front of every rule
 * @returns {string} CSS
 */
const BIG = p => `
${HEADER(p)}${COLUMNS(p)}
${p} .tile { grid-template-rows: auto auto minmax(0, 1fr) auto; row-gap: 12px; }
${p} .spark { display: none; }
${p} .values { grid-area: 2 / 1 / 3 / -1; }
${p} .chart { display: block; grid-area: 3 / 1 / 4 / -1; }
${p} .actions { display: flex; grid-area: 4 / 1 / 5 / -1; }
`;

const AUTO = ':host([auto-height])';

/** Styles of the tile */
export const TILE_STYLE = `
:host { display: block; width: 100%; height: 100%; }
* { box-sizing: border-box; }
.card {
	container: tile / size;
	width: 100%; height: 100%; overflow: hidden; border-radius: 15px; cursor: pointer;
	color: var(--iob-text); font-family: var(--iob-font-family); font-size: 14px;
	--accent: var(--iob-primary); --line: #d98200;
	-webkit-tap-highlight-color: transparent;
}
.card.edit { cursor: inherit; }
.card.warn { --accent: var(--iob-warning); }
.card.offline { --accent: var(--iob-error); }
.card.on, .card.warn, .card.offline { background: color-mix(in srgb, var(--accent) 12%, transparent); }
.tile {
	position: relative; width: 100%; height: 100%; padding: 12px;
	display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; column-gap: 10px;
}
.tile > :not(.spark, .progress) { position: relative; z-index: 1; min-width: 0; }
button { font: inherit; border: 0; padding: 0; cursor: pointer; color: inherit; background: none; }
button:disabled { cursor: default; opacity: .4; }
button:focus-visible { outline: 2px solid var(--iob-primary); outline-offset: 2px; }
.plate {
	grid-area: 1 / 1; width: 42px; height: 42px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
	background: color-mix(in srgb, var(--iob-text) 8%, transparent); color: var(--iob-text-secondary);
}
.on .plate, .warn .plate, .offline .plate { background: color-mix(in srgb, var(--accent) 32%, transparent); color: var(--accent); }
.plate svg { width: 22px; height: 22px; }
.side { grid-area: 1 / 2; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.side .main { display: none; }
.status { display: flex; align-items: center; gap: 5px; }
.status .ico { display: inline-flex; align-items: center; gap: 2px; font-size: 11px; color: var(--iob-text-secondary); }
.status svg { width: 16px; height: 16px; }
.minmax { font-size: 11px; line-height: 14px; color: var(--iob-text-secondary); text-align: right; font-variant-numeric: tabular-nums; }
.body { grid-area: 2 / 1 / 3 / -1; align-self: end; }
.main { font-size: 28px; font-weight: 700; line-height: 1.15; white-space: nowrap; font-variant-numeric: tabular-nums; }
.main small { font-size: .55em; font-weight: 500; margin-left: 3px; color: var(--iob-text-secondary); }
.title { grid-area: 3 / 1 / 4 / -1; }
.name { font-size: 15px; font-weight: 600; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sub { font-size: 13px; line-height: 1.3; color: var(--iob-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.on .sub, .warn .sub, .offline .sub { color: var(--accent); }
.values, .chart, .actions { display: none; }
.value { display: flex; justify-content: space-between; gap: 8px; min-width: 0; white-space: nowrap; }
.value .label { overflow: hidden; text-overflow: ellipsis; font-size: 12px; line-height: 20px; color: var(--iob-text-secondary); }
.value .val { overflow: hidden; text-overflow: ellipsis; font-size: 12px; line-height: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
/* the big value already shows it */
.value.shown { display: none; }
.actions { gap: 6px; }
.action {
	width: 34px; height: 34px; flex: none; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
	background: color-mix(in srgb, var(--iob-text) 7%, transparent); color: var(--iob-primary);
}
.action svg { width: 20px; height: 20px; }
.action.active { background: var(--iob-primary); color: var(--iob-primary-contrast); }
.action.busy { animation: pulse 1s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .5; } }
.chart { container: plot / size; min-height: 0; overflow: hidden; }
.spark { position: absolute; left: 0; bottom: 0; width: 100%; height: 40%; opacity: .4; }
.progress { position: absolute; left: 0; bottom: 0; height: 4px; background: var(--accent); }
.empty { height: 100%; display: flex; align-items: center; justify-content: center; color: var(--iob-text-secondary); padding: 12px; text-align: center; }
.edit button { pointer-events: none; }
${CHART_STYLE}
/* too low for axes: rather nothing than a squeezed chart */
@container plot (max-height: 54px) { .plot { display: none; } }
@container plot (max-height: 99px) { .plot .y.alt { display: none; } }
@container plot (max-width: 170px) { .plot .x.alt { display: none; } }
@container tile (max-width: 259px) { .status .ico span { display: none; } }
@container tile (max-width: 259px) and (max-height: 149px) {
	.tile { padding: 10px; }
	.plate { width: 34px; height: 34px; }
	.main { font-size: 22px; }
	.name { font-size: 14px; }
	.sub { font-size: 12px; }
}
/* 1×½ and 2×½: one line */
@container tile (max-height: 109px) {
	${HEADER('.card')}
	.tile { grid-template-rows: minmax(0, 1fr); }
}
@container tile (max-width: 259px) and (max-height: 109px) { .side { display: none; } }
/* 2×1 */
@container tile (min-width: 260px) and (min-height: 110px) and (max-height: 259px) {
	${HEADER('.card')}${COLUMNS('.card')}
	.tile { grid-template-rows: auto minmax(0, 1fr) auto; row-gap: 6px; }
	.spark { opacity: .2; }
	.values { grid-area: 2 / 1 / 3 / -1; }
	.actions { display: flex; grid-area: 3 / 1 / 4 / -1; }
	.action { flex: 0 1 34px; min-width: 0; height: 32px; }
	.value:nth-child(n + 7) { display: none; }
}
@container tile (min-width: 260px) and (min-height: 110px) and (max-height: 164px) { .value:nth-child(n + 4) { display: none; } }
@container tile (max-width: 259px) and (min-height: 260px) {
	${TALL('.card')}
	.value:nth-child(n + 7), .tile:not(.nochart) .value:nth-child(n + 4) { display: none; }
}
@container tile (min-width: 260px) and (min-height: 260px) {
	${BIG('.card')}
	/* without a chart the values fill the tile */
	.nochart .values { grid-area: 2 / 1 / 4 / -1; align-content: space-evenly; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.nochart .value .label { font-size: 13px; line-height: 18px; }
	.nochart .value .val { font-size: 20px; line-height: 26px; }
}
/* height by content: only the width can be asked */
${AUTO} { height: auto; }
${AUTO} .card { container-type: inline-size; height: auto; }
${AUTO} .tile { height: auto; }
${AUTO} .chart { height: 130px; }
${AUTO} .nochart .chart { display: none; }
@container tile (max-width: 259px) { ${TALL(AUTO)} ${AUTO} .nochart .chart { display: none; } }
@container tile (min-width: 260px) { ${BIG(AUTO)} ${AUTO} .actions { flex-wrap: wrap; } ${AUTO} .nochart .chart { display: none; } }
`;

/**
 * The tile. Everything is in it at every size; the styles pick what fits.
 *
 * @param {{
 *   state: 'on' | 'off' | 'warn' | 'offline', edit: boolean, icon: string, name: string, tooltip?: string, status: string,
 *   main: {value: string, unit?: string}, badges: string, actions: string,
 *   values: {label: string, value: string, shown?: boolean}[], history: TileHistory, progress?: number | null,
 *   lang: string, info: string, decimals?: number, historyUnit?: string, trend?: boolean
 * }} tile what the tile shows; `icon`, `badges` and `actions` are HTML, the rest is text;
 * `historyUnit`: unit of the history if it belongs to another state than the big value;
 * `trend`: show the direction of the big value, only if the history is its own
 * @returns {{className: string, html: string}} class of the card and its content
 */
export function renderTile(tile) {
	const { history, lang } = tile;
	const arrow = tile.trend && history.visible ? trend(history.points) : '';
	const main = `<div class="main">${esc(tile.main.value)}${tile.main.unit ? `<small>${esc(tile.main.unit)}</small>` : ''}${arrow ? `<small class="trend">${arrow}</small>` : ''}</div>`;
	let range = '';
	if (history.visible) {
		const { min, max } = minMax(today(history.points));
		const text = (/** @type {number} */ n) =>
			`${n.toLocaleString(lang, { maximumFractionDigits: tile.historyUnit ? 0 : (tile.decimals ?? 1) })}${tile.historyUnit ? ` ${tile.historyUnit}` : ''}`;
		range = `<div class="minmax">▲ ${esc(text(max))}<br>▼ ${esc(text(min))}</div>`;
	}
	// the hidden value goes last, so the styles can count the visible ones
	const values = [...tile.values.filter(v => !v.shown), ...tile.values.filter(v => v.shown)];
	return {
		className: `card ${tile.state}${tile.edit ? ' edit' : ''}`,
		html: `<div class="tile${history.visible ? '' : ' nochart'}">
			${sparkline(history)}
			${tile.progress ? `<div class="progress" style="width:${Math.min(100, tile.progress)}%"></div>` : ''}
			<button class="plate" data-info="1" title="${esc(tile.info)}" aria-label="${esc(tile.info)}">${tile.icon}</button>
			<div class="side"><div class="status">${tile.badges}</div>${range}${main}</div>
			<div class="body">${main}</div>
			<div class="title"><div class="name" title="${esc(tile.tooltip || tile.name)}">${esc(tile.name)}</div><div class="sub">${esc(tile.status)}</div></div>
			<div class="values">${values
				.map(
					v =>
						`<div class="value${v.shown ? ' shown' : ''}"><span class="label">${esc(v.label)}</span><span class="val">${esc(v.value)}</span></div>`,
				)
				.join('')}</div>
			<div class="chart">${history.visible ? chart(history.points, history.start, history.end, lang) : ''}</div>
			${tile.actions ? `<div class="actions">${tile.actions}</div>` : ''}
		</div>`,
	};
}

// ---------------------------------------------------------------------------
// Detail dialog
// ---------------------------------------------------------------------------

const DETAIL_STYLE = `
:host { display: block; color: var(--iob-text); font-family: var(--iob-font-family); font-size: 15px; --line: #d98200; }
* { box-sizing: border-box; }
button { font: inherit; border: 0; cursor: pointer; color: inherit; background: color-mix(in srgb, var(--iob-text) 8%, transparent); }
button:disabled { cursor: default; opacity: .4; }
button:focus-visible { outline: 2px solid var(--iob-primary); outline-offset: 2px; }
.state { color: var(--iob-text-secondary); margin-bottom: 12px; }
.dial { position: relative; width: 220px; margin: 4px auto 0; text-align: center; }
.dial svg { display: block; width: 100%; }
.dial path { fill: none; stroke-width: 15; stroke-linecap: round; }
.dial .back { stroke: color-mix(in srgb, var(--iob-text) 12%, transparent); }
.dial .front { stroke: var(--iob-primary); }
.dial .center { position: absolute; inset: 0 0 12%; display: flex; flex-direction: column; justify-content: center; }
.dial .center span { font-size: 13px; color: var(--iob-text-secondary); }
.dial .center b { font-size: 40px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.steps { display: flex; justify-content: center; gap: 28px; margin: -10px 0 14px; }
.steps button { width: 52px; height: 52px; border-radius: 50%; font-size: 26px; line-height: 1; }
.hold { display: block; margin: 0 auto 14px; padding: 9px 18px; border-radius: 20px; background: var(--iob-primary); color: var(--iob-primary-contrast); font-weight: 600; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
.action { display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 0 13px 0 10px; border-radius: 12px; font-size: 13px; }
.action::after { content: attr(data-label); line-height: 20px; }
.action svg { width: 20px; height: 20px; color: var(--iob-primary); }
.action.active { background: var(--iob-primary); color: var(--iob-primary-contrast); }
.action.active svg { color: inherit; }
.r { display: flex; justify-content: space-between; gap: 12px; width: 100%; padding: 9px 0; background: none; text-align: left; }
.r .l { color: var(--iob-text-secondary); }
.r .v { font-variant-numeric: tabular-nums; }
button.r .l::after { content: ' ›'; }
button.r.sel .l { color: var(--iob-primary); font-weight: 600; }
.ranges { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 8px; }
.ranges button { padding: 8px 13px; border-radius: 18px; font-size: 14px; }
.ranges button.on { background: var(--iob-primary); color: var(--iob-primary-contrast); }
.nav { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; color: var(--iob-text-secondary); text-align: center; }
.nav button { width: 36px; height: 36px; background: none; font-size: 24px; line-height: 1; }
.chart { position: relative; height: 230px; }
.none { height: 100%; display: flex; align-items: center; justify-content: center; text-align: center; padding: 0 16px; font-size: 13px; color: var(--iob-text-secondary); }
.legend { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; margin: 6px 0 4px; }
.legend::before { content: ''; align-self: center; width: 20px; height: 3px; background: var(--line); }
.legend span:first-child { flex: 1; color: var(--iob-text-secondary); }
.info { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--iob-divider); }
.info:empty { display: none; }
${CHART_STYLE}
.plot span { font-size: 11px; }
`;

/**
 * Arc of a setpoint, open at the bottom
 *
 * @param {number} share 0 … 1
 * @returns {string} SVG
 */
function arc(share) {
	const point = (/** @type {number} */ s) => {
		const angle = ((135 + 270 * s) * Math.PI) / 180;
		return `${(100 + 82 * Math.cos(angle)).toFixed(1)},${(95 + 82 * Math.sin(angle)).toFixed(1)}`;
	};
	const path = (/** @type {number} */ s) => `M${point(0)}A82,82 0 ${s > 2 / 3 ? 1 : 0} 1 ${point(s)}`;
	return `<svg viewBox="0 0 200 172" aria-hidden="true"><path class="back" d="${path(1)}"/>${share > 0 ? `<path class="front" d="${path(share)}"/>` : ''}</svg>`;
}

/**
 * Content of the detail dialog, as in devices: dial, functions, values, history and the information about the
 * device. It stays current while it is open: the card calls `update()` with every draw.
 */
export class TileDetail {
	/** @type {HTMLElement} element for the dialog of the host */
	element;

	/** @type {ShadowRoot} */
	#root;

	/** @type {() => DetailContent} */
	#content;

	/** @type {DetailHost} */
	#host;

	/** @type {Record<string, string>} HTML last written per part: an unchanged part keeps its focus */
	#drawn = {};

	/** @type {DetailRow | undefined} value whose history is shown */
	#selected;

	#hours = 24;

	/** @type {number | null} right edge of the chart, null: now */
	#end = null;

	/** @type {number | null} setpoint chosen with the buttons, not sent yet */
	#draft = null;

	#request = 0;

	/**
	 * @param {HTMLElement} element element that carries the theme
	 * @param {() => DetailContent} content asks the card for the current content
	 * @param {DetailHost} host what the dialog needs from the card
	 * @param {{info: string, infoStyle: string, historyId: string, hours: number}} options fixed content: HTML of the information, first history
	 */
	constructor(element, content, host, options) {
		this.element = element;
		this.#content = content;
		this.#host = host;
		this.#hours = options.hours > 0 ? options.hours : 24;
		this.#root = element.attachShadow({ mode: 'open' });
		this.#root.innerHTML = `<style>${options.infoStyle}${DETAIL_STYLE}</style><div class="state"></div><div class="setpoint"></div><div class="functions"></div><div class="rows"></div><div class="history"></div><div class="info">${options.info}</div>`;
		this.#root.addEventListener('click', e => this.#onClick(/** @type {HTMLElement} */ (e.target)));
		const rows = content().rows.filter(r => r.id);
		this.#selected = rows.find(r => r.id === options.historyId) || rows[0];
		this.update();
		this.#loadChart();
	}

	/**
	 * @param {string} part class of the part
	 * @param {string} html its content
	 */
	#set(part, html) {
		if (this.#drawn[part] !== html) {
			this.#drawn[part] = html;
			/** @type {HTMLElement} */ (this.#root.querySelector(`.${part}`)).innerHTML = html;
		}
	}

	/** Draw the current values */
	update() {
		const { status, actions, rows, dial } = this.#content();
		this.#set('state', esc(status));
		this.#set('functions', actions ? `<div class="actions">${actions}</div>` : '');
		if (dial) {
			const value = this.#draft ?? dial.value;
			const text = value.toLocaleString(this.#host.lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
			const share = Math.min(1, Math.max(0, (value - dial.min) / (dial.max - dial.min)));
			const disabled = dial.disabled ? 'disabled' : '';
			this.#set(
				'setpoint',
				`<div class="dial">${arc(share)}<div class="center"><span>${esc(dial.label)}</span><b>${esc(text)}°</b></div></div>
				<div class="steps"><button data-step="-1" aria-label="−" ${disabled}>−</button><button data-step="1" aria-label="+" ${disabled}>+</button></div>
				${this.#draft === null ? '' : `<button class="hold" data-hold="1">${esc(dial.hold)}: ${esc(text)} °C</button>`}`,
			);
		}
		const history = typeof this.#host.socket?.getHistory === 'function';
		this.#set(
			'rows',
			rows
				.map(r => {
					const cells = `<span class="l">${esc(r.label)}</span><span class="v">${esc(r.value)}</span>`;
					return r.id && history
						? `<button class="r${r.id === this.#selected?.id ? ' sel' : ''}" data-history="${esc(r.id)}">${cells}</button>`
						: `<div class="r">${cells}</div>`;
				})
				.join(''),
		);
	}

	/** Load and draw the history of the selected value */
	#loadChart() {
		const { socket, lang, text } = this.#host;
		const row = this.#selected;
		if (!row?.id || !socket || typeof socket.getHistory !== 'function') {
			this.#set('history', '');
			return;
		}
		const hours = this.#hours;
		const end = this.#end ?? Date.now();
		const start = end - hours * HOUR;
		const request = ++this.#request;
		const date = (/** @type {number} */ ts) =>
			new Date(ts).toLocaleString(lang, {
				weekday: 'short',
				day: 'numeric',
				month: 'short',
				hour: '2-digit',
				minute: '2-digit',
			});
		const draw = (/** @type {string} */ content, /** @type {string} */ legend) =>
			this.#set(
				'history',
				`<div class="ranges">${RANGES.map(h => `<button data-hours="${h}" class="${h === hours ? 'on' : ''}">${h < 72 ? `${h} ${text(T.hours)}` : `${h / 24} ${text(T.days)}`}</button>`).join('')}</div>
				<div class="nav"><button data-move="-1" aria-label="${esc(text(T.back))}">‹</button><span>${esc(date(start))} ${esc(text(T.to))} ${esc(date(end))}</span><button data-move="1" aria-label="${esc(text(T.forward))}" ${this.#end === null ? 'disabled' : ''}>›</button></div>
				<div class="chart">${content}</div>${legend}`,
			);
		draw(`<div class="none">${esc(text(T.loading))}</div>`, '');
		loadHistory(socket, row.id, start, end)
			.catch(err => {
				console.warn(`Cannot load the history of ${row.id}: ${err}`);
				return /** @type {Point[]} */ ([]);
			})
			.then(points => {
				if (request !== this.#request) {
					return;
				}
				if (points.length < 2) {
					draw(`<div class="none">${esc(text(T.noHistory))}</div>`, '');
					return;
				}
				const { min, max } = minMax(points);
				const format = (/** @type {number} */ n) =>
					n.toLocaleString(lang, { maximumFractionDigits: row.decimals ?? 1 });
				draw(
					chart(points, start, end, lang),
					`<div class="legend"><span>${esc(row.label)}</span><span>▼ ${esc(format(min))} ▲ ${esc(format(max))}${row.unit ? ` ${esc(row.unit)}` : ''}</span></div>`,
				);
			});
	}

	/** @param {HTMLElement} clicked element clicked in the dialog */
	#onClick(clicked) {
		const button = clicked.closest('button');
		if (!button || button.disabled) {
			return;
		}
		const { action, history, hours, move, step, hold } = button.dataset;
		if (action) {
			this.#host.onAction(action);
		} else if (history) {
			this.#selected = this.#content().rows.find(r => r.id === history);
			this.update();
			this.#loadChart();
		} else if (hours) {
			this.#hours = Number(hours);
			this.#end = null;
			this.#loadChart();
		} else if (move) {
			const end = (this.#end ?? Date.now()) + Number(move) * this.#hours * HOUR;
			this.#end = end >= Date.now() - 60_000 ? null : end;
			this.#loadChart();
		} else if (step) {
			const dial = this.#content().dial;
			if (dial) {
				const next = Math.round((this.#draft ?? dial.value) / dial.step + Number(step)) * dial.step;
				this.#draft = Math.min(dial.max, Math.max(dial.min, next));
				this.update();
			}
		} else if (hold && this.#draft !== null) {
			const value = this.#draft;
			this.#draft = null;
			this.#host.onHold?.(value);
			this.update();
		}
	}
}
