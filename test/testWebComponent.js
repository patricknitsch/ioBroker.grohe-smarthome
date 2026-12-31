'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ADMIN = path.join(ROOT, 'admin');
const MANIFEST = 'webcomponents/device-card.json';
const TAG = 'iob-grohe-device-card';
const GUARD = 'grohe-smarthome.0.guard1';
const BLUE = 'grohe-smarthome.0.blue1';
const SENSE = 'grohe-smarthome.0.sense1';
/** DOM of happy-dom, registered while the element tests run */
const dom = () => /** @type {any} */ (globalThis).document;

/** @param {string} file path below admin/ */
const readAdmin = file => fs.readFileSync(path.join(ADMIN, file), 'utf8');

describe('web component: manifest and bundle', () => {
	it('has a valid manifest whose files exist', async () => {
		const { checkManifest } = await import('@iobroker/web-components');
		const manifest = JSON.parse(readAdmin(MANIFEST));
		assert.equal(checkManifest(manifest), null);
		assert.equal(manifest.tag, TAG);
		assert.ok(fs.existsSync(path.join(ADMIN, 'webcomponents', manifest.module)));
		assert.ok(fs.existsSync(path.join(ADMIN, 'webcomponents', manifest.icon)));
	});

	it('is listed in io-package.json as a plain manifest path, which every host reads', async () => {
		// devices 4.4 skips entries in the object short form, so the list holds plain paths only
		const { getWebComponentSources } = await import('@iobroker/web-components');
		const io = JSON.parse(fs.readFileSync(path.join(ROOT, 'io-package.json'), 'utf8'));
		const list = io.common.webComponents;
		assert.deepEqual(list, [MANIFEST]);
		const sources = getWebComponentSources(
			[{ _id: 'system.adapter.grohe-smarthome.0', common: { webComponents: list } }],
			'http://localhost:8081/',
		);
		assert.equal(sources.length, 1);
		assert.match(sources[0].url, /\/adapter\/grohe-smarthome\/webcomponents\/device-card\.json$/);
	});

	it('ships a bundle that is built from the current source (run `npm run build`)', async () => {
		const { build } = await import('esbuild');
		const result = await build({
			entryPoints: [path.join(ROOT, 'src-webcomponents/device-card.js')],
			bundle: true,
			format: 'esm',
			target: 'es2022',
			minify: true,
			legalComments: 'none',
			write: false,
			logLevel: 'silent',
		});
		assert.equal(result.outputFiles[0].text, readAdmin('webcomponents/device-card.js'));
	});
});

describe('web component: element', function () {
	this.timeout(10000);
	/** @type {any} */
	let GlobalRegistrator;

	before(async () => {
		({ GlobalRegistrator } = await import('@happy-dom/global-registrator'));
		GlobalRegistrator.register({ url: 'http://localhost:8081/adapter/grohe-smarthome/webcomponents/' });
		// browser code: not part of the Node type check (see tsconfig.webcomponents.json)
		const source = '../src-webcomponents/device-card.js';
		await import(source);
	});

	after(async () => {
		await GlobalRegistrator.unregister();
	});

	const OBJECTS = {
		[GUARD]: {
			_id: GUARD,
			type: 'device',
			common: { name: 'Keller (Sense Guard)' },
			native: { type: 'SENSE_GUARD' },
		},
		[BLUE]: { _id: BLUE, type: 'device', common: { name: 'Küche (Blue)' }, native: { type: 'BLUE_HOME' } },
		[SENSE]: { _id: SENSE, type: 'device', common: { name: 'Bad (Sense)' }, native: { type: 'SENSE' } },
	};

	/**
	 * Socket of a host with the states of the appliances; records the writes
	 *
	 * @param {Record<string, unknown>} values state values by full id
	 */
	function mockSocket(values) {
		/** @type {[string, unknown][]} */
		const writes = [];
		const states = Object.fromEntries(Object.entries(values).map(([k, val]) => [k, { val }]));
		return {
			writes,
			systemLang: 'de',
			subscribeState: async (ids, cb) =>
				(Array.isArray(ids) ? ids : [ids]).forEach(id => cb(id, states[id] || null)),
			unsubscribeState: () => {},
			getState: async id => states[id] || null,
			getObject: async id => OBJECTS[id] || null,
			subscribeObject: async () => {},
			unsubscribeObject: async () => {},
			getObjectViewSystem: async () => ({ ...OBJECTS }),
			setState: async (id, val) => {
				writes.push([id, typeof val === 'object' && val !== null ? val.val : val]);
			},
		};
	}

	/** @returns {Promise<void>} after the element drew */
	const tick = () => new Promise(resolve => setTimeout(resolve, 10));

	/**
	 * @param {any} socket mock socket
	 * @param {Record<string, string>} settings settings of the host
	 */
	async function mount(socket, settings) {
		const el = /** @type {any} */ (dom().createElement(TAG));
		el.socket = socket;
		el.settings = settings;
		dom().body.appendChild(el);
		for (let i = 0; i < 4; i++) {
			await tick();
		}
		return el;
	}

	const guardValues = {
		[`${GUARD}.status.online`]: true,
		[`${GUARD}.status.wifiQuality`]: 80,
		[`${GUARD}.temperature`]: 14.25,
		[`${GUARD}.pressure`]: 3.9,
		[`${GUARD}.flowRate`]: 0,
		[`${GUARD}.valveOpen`]: true,
		[`${GUARD}.consumption.daily`]: 120,
		[`${GUARD}.controls.snooze.active`]: false,
		[`${GUARD}.controls.snooze.duration`]: 5,
		[`${GUARD}.controls.withdrawalAmountLimit`]: 300,
		[`${GUARD}.controls.sprinkler.startHour`]: 6,
		[`${GUARD}.controls.sprinkler.activeMonday`]: true,
	};

	/**
	 * Dialogs of a host that fill in the fields of the dialog of a function and press one of its buttons
	 *
	 * @param {Record<string, unknown> | null} values field values to set; null: cancel
	 * @param {any[]} [requests] receives the requests
	 */
	function answer(values, requests = []) {
		return {
			open: r =>
				new Promise(resolve => {
					requests.push(r);
					r.element.addEventListener('iob-dialog-close', e => resolve(e.detail));
					const root = r.element.shadowRoot;
					if (values === null) {
						root.querySelector('[data-close]').click();
						return;
					}
					for (const [name, value] of Object.entries(values)) {
						for (const input of root.querySelectorAll(`input[name="${name}"]`)) {
							if (input.type === 'checkbox') {
								input.checked = value === true;
							} else if (input.type === 'radio') {
								input.checked = Number(input.value) === value;
							} else {
								input.value = String(value);
							}
						}
					}
					root.querySelector('form').dispatchEvent(
						new globalThis.window.Event('submit', { cancelable: true }),
					);
				}),
		};
	}

	/**
	 * @param {any} el element
	 * @param {string} action function to open
	 */
	async function press(el, action) {
		el.shadowRoot.querySelector(`[data-action="${action}"]`).click();
		await tick();
		await tick();
	}

	it('shows name, status and the values of a Sense Guard, with one icon per function', async () => {
		const el = await mount(mockSocket(guardValues), { device: GUARD });
		const root = el.shadowRoot;
		assert.equal(root.querySelector('.name').textContent, 'Keller');
		assert.equal(root.querySelector('.name').title, 'Keller (Sense Guard)');
		assert.equal(root.querySelector('.sub').textContent, 'Ventil offen · 0,0 l/min');
		assert.match(root.querySelector('.values').textContent, /14,3 °C/);
		assert.match(root.querySelector('.values').textContent, /Ventil\s*Offen/);
		assert.equal(root.querySelector('.tabs'), null);
		assert.deepEqual(
			[...root.querySelectorAll('.action')].map(b => b.dataset.action),
			['valve', 'pipeCheck', 'snooze', 'limit', 'sprinkler'],
		);
		el.remove();
	});

	it('closes the valve after asking', async () => {
		const socket = mockSocket(guardValues);
		const el = await mount(socket, { device: GUARD });
		/** @type {any[]} */
		const requests = [];
		el.dialogs = answer({}, requests);
		await press(el, 'valve');
		assert.match(requests[0].element.shadowRoot.textContent, /Schließen\?/);
		assert.deepEqual(socket.writes, [[`${GUARD}.controls.valveClose`, true]]);
		el.remove();
	});

	it('shows a closed valve in the icon of the valve', async () => {
		const el = await mount(mockSocket({ ...guardValues, [`${GUARD}.valveOpen`]: false }), { device: GUARD });
		const valve = el.shadowRoot.querySelector('[data-action="valve"]');
		assert.ok(valve.classList.contains('closed'));
		assert.equal(valve.title, 'Ventil (geschlossen)');
		assert.match(valve.innerHTML, /#ff9800/);
		el.remove();
		const open = await mount(mockSocket(guardValues), { device: GUARD });
		assert.ok(!open.shadowRoot.querySelector('[data-action="valve"]').classList.contains('closed'));
		open.remove();
	});

	it('does not start a pipe check while the valve is open', async () => {
		const socket = mockSocket(guardValues);
		const el = await mount(socket, { device: GUARD });
		/** @type {any[]} */
		const requests = [];
		el.dialogs = answer({}, requests);
		await press(el, 'pipeCheck');
		assert.match(requests[0].element.shadowRoot.textContent, /Erst das Ventil schließen/);
		assert.equal(requests[0].element.shadowRoot.querySelector('button[type="submit"]'), null);
		assert.deepEqual(socket.writes, []);
		el.remove();
	});

	it('starts a pipe check with the valve closed', async () => {
		const socket = mockSocket({ ...guardValues, [`${GUARD}.valveOpen`]: false });
		const el = await mount(socket, { device: GUARD });
		el.dialogs = answer({});
		await press(el, 'pipeCheck');
		assert.deepEqual(socket.writes, [[`${GUARD}.controls.startPressureMeasurement`, true]]);
		el.remove();
	});

	it('stores the snooze duration before starting the snooze', async () => {
		const socket = mockSocket(guardValues);
		const el = await mount(socket, { device: GUARD });
		/** @type {any[]} */
		const requests = [];
		el.dialogs = answer({ duration: 60 }, requests);
		await press(el, 'snooze');
		const root = requests[0].element.shadowRoot;
		assert.equal(root.querySelector('.bar').textContent, 'Alarme stummschalten');
		assert.equal(root.querySelector('button[type="submit"]').textContent, 'Start');
		assert.deepEqual(socket.writes, [
			[`${GUARD}.controls.snooze.duration`, 60],
			[`${GUARD}.controls.snooze.start`, true],
		]);
		el.remove();
	});

	it('stops an active snooze', async () => {
		const socket = mockSocket({ ...guardValues, [`${GUARD}.controls.snooze.active`]: true });
		const el = await mount(socket, { device: GUARD });
		/** @type {any[]} */
		const requests = [];
		el.dialogs = answer({}, requests);
		await press(el, 'snooze');
		assert.equal(requests[0].element.shadowRoot.querySelector('button[type="submit"]').textContent, 'Stop');
		assert.deepEqual(socket.writes, [[`${GUARD}.controls.snooze.stop`, true]]);
		el.remove();
	});

	it('writes the sprinkler values, then saves them', async () => {
		const socket = mockSocket(guardValues);
		const el = await mount(socket, { device: GUARD });
		/** @type {any[]} */
		const requests = [];
		el.dialogs = answer({ startHour: 5, activeSunday: true }, requests);
		await press(el, 'sprinkler');
		const root = requests[0].element.shadowRoot;
		assert.deepEqual(
			[...root.querySelectorAll('.bar')].map(b => b.textContent),
			['Start', 'Stop', 'Tage'],
		);
		// four days per row, so they fit on a phone
		assert.match(root.querySelectorAll('.grid')[2].getAttribute('style'), /repeat\(4,/);
		assert.equal(root.querySelector('input[name="activeMonday"]').checked, true);
		const writes = Object.fromEntries(socket.writes);
		assert.equal(writes[`${GUARD}.controls.sprinkler.startHour`], 5);
		assert.equal(writes[`${GUARD}.controls.sprinkler.activeMonday`], true);
		assert.equal(writes[`${GUARD}.controls.sprinkler.activeSunday`], true);
		assert.equal(writes[`${GUARD}.controls.sprinkler.activeTuesday`], false);
		assert.deepEqual(socket.writes.at(-1), [`${GUARD}.controls.sprinkler.save`, true]);
		el.remove();
	});

	it('sends nothing when a dialog is cancelled', async () => {
		const socket = mockSocket(guardValues);
		const el = await mount(socket, { device: GUARD });
		el.dialogs = answer(null);
		await press(el, 'limit');
		await press(el, 'valve');
		assert.deepEqual(socket.writes, []);
		el.remove();
	});

	it('dispenses the picked type and amount on a Blue', async () => {
		const socket = mockSocket({
			[`${BLUE}.status.online`]: true,
			[`${BLUE}.remainingCo2`]: 64,
			[`${BLUE}.controls.tapType`]: 1,
			[`${BLUE}.controls.tapAmount`]: 250,
		});
		const el = await mount(socket, { device: BLUE });
		assert.deepEqual(
			[...el.shadowRoot.querySelectorAll('.action')].map(b => b.dataset.action),
			['dispense', 'resetCo2', 'resetFilter'],
		);
		el.dialogs = answer({ tapType: 3, tapAmount: 310 });
		await press(el, 'dispense');
		assert.deepEqual(socket.writes, [
			[`${BLUE}.controls.tapType`, 3],
			[`${BLUE}.controls.tapAmount`, 300],
			[`${BLUE}.controls.dispenseTrigger`, true],
		]);
		el.remove();
	});

	it('asks before resetting the CO₂ counter', async () => {
		const socket = mockSocket({ [`${BLUE}.status.online`]: true });
		const el = await mount(socket, { device: BLUE });
		el.dialogs = answer(null);
		await press(el, 'resetCo2');
		assert.deepEqual(socket.writes, []);
		el.dialogs = answer({});
		await press(el, 'resetCo2');
		assert.deepEqual(socket.writes, [[`${BLUE}.controls.resetCo2`, true]]);
		el.remove();
	});

	it('shows a Sense without functions and without the battery value, which the status icon shows', async () => {
		const el = await mount(
			mockSocket({ [`${SENSE}.status.online`]: true, [`${SENSE}.temperature`]: 21.5, [`${SENSE}.battery`]: 80 }),
			{ device: SENSE },
		);
		const root = el.shadowRoot;
		assert.equal(root.querySelector('.actions'), null);
		assert.match(root.querySelector('.values').textContent, /21,5/);
		assert.doesNotMatch(root.querySelector('.values').textContent, /Batterie/);
		assert.match(root.querySelector('.status').textContent, /80%/);
		el.remove();
	});

	it('disables the functions of an offline appliance', async () => {
		const socket = mockSocket({ ...guardValues, [`${GUARD}.status.online`]: false });
		const el = await mount(socket, { device: GUARD });
		const root = el.shadowRoot;
		assert.ok(root.querySelector('.card.offline'));
		assert.ok(root.querySelector('[data-action="valve"]').disabled);
		el.dialogs = answer({});
		await press(el, 'valve');
		assert.deepEqual(socket.writes, []);
		el.remove();
	});

	it('writes nothing in edit mode', async () => {
		const socket = mockSocket(guardValues);
		const el = await mount(socket, { device: GUARD });
		el.editMode = true;
		await tick();
		el.dialogs = answer({});
		await press(el, 'valve');
		assert.deepEqual(socket.writes, []);
		el.remove();
	});

	it('shows general information in a dialog of the info button, also while offline', async () => {
		const socket = mockSocket({
			...guardValues,
			[`${GUARD}.status.online`]: false,
			[`${GUARD}.consumption.averageDaily`]: 152.4,
			[`${GUARD}.pressureMeasurement.isLeakage`]: false,
			[`${GUARD}.notifications.latestCategoryName`]: 'Information',
		});
		const el = await mount(socket, { device: GUARD });
		/** @type {any} */
		let request;
		el.dialogs = {
			open: async r => {
				request = r;
				return null;
			},
		};
		el.shadowRoot.querySelector('[data-info]').click();
		await tick();
		await tick();
		assert.ok(request.element, 'element dialog');
		const text = request.element.shadowRoot.textContent;
		assert.match(text, /Geräte-ID:\s*guard1/);
		assert.match(text, /Ø pro Tag:\s*152 l/);
		assert.match(text, /Leckage erkannt:\s*Nein/);
		assert.match(text, /Kategorie:\s*Information/);
		// points bold, details of a point small and dimmed
		const root = request.element.shadowRoot;
		assert.equal(root.querySelector('.row b').textContent, 'Geräte-ID:');
		assert.match(root.querySelector('.row.sub').textContent, /Kategorie/);
		// the points fill two columns of a wide dialog
		assert.equal(request.width, 560);
		assert.ok(root.querySelectorAll('.blocks .block').length > 1);
		// rows without a value are left out
		assert.doesNotMatch(text, /Leckage-Stufe/);
		assert.deepEqual(socket.writes, []);
		el.remove();
	});

	it('shows the maintenance data of a Blue in the info dialog', async () => {
		const socket = mockSocket({
			[`${BLUE}.status.online`]: true,
			[`${BLUE}.operatingTime`]: 4 * 1440 + 125,
			[`${BLUE}.filterChangeCount`]: 3,
		});
		const el = await mount(socket, { device: BLUE });
		/** @type {any} */
		let request;
		el.dialogs = { open: async r => ((request = r), null) };
		el.shadowRoot.querySelector('[data-info]').click();
		await tick();
		await tick();
		const text = request.element.shadowRoot.textContent;
		assert.match(text, /Betriebszeit:\s*4 d 2 h/);
		assert.match(text, /Filterwechsel:\s*3/);
		el.remove();
	});

	it('takes the first appliance of the instance without a setting', async () => {
		const el = await mount(mockSocket(guardValues), {});
		assert.equal(el.shadowRoot.querySelector('.name').textContent, 'Küche');
		el.remove();
	});

	/**
	 * @param {any} socket mock socket, gets a history
	 * @param {(id: string) => {ts: number, val: unknown}[]} points recorded values of a state
	 * @returns {any[]} receives id and options of the requests
	 */
	function withHistory(socket, points) {
		/** @type {any[]} */
		const requests = [];
		const { getObject } = socket;
		socket.getObject = async id =>
			id === 'system.config' ? { common: { defaultHistory: 'recorder.0' } } : getObject(id);
		socket.getHistory = async (id, options) => {
			requests.push([id, options]);
			return points(id);
		};
		return requests;
	}

	it('draws the history of the big value and asks only once for it', async () => {
		const socket = mockSocket(guardValues);
		const now = Date.now();
		const requests = withHistory(socket, () => [
			{ ts: now - 2700000, val: 20 },
			{ ts: now - 1800000, val: null },
			{ ts: now - 60000, val: 22.5 },
		]);
		const el = await mount(socket, { device: GUARD });
		el.render();
		await tick();
		assert.equal(requests.length, 1);
		assert.equal(requests[0][0], `${GUARD}.temperature`);
		assert.equal(requests[0][1].instance, 'recorder.0');
		assert.ok(el.shadowRoot.querySelector('.spark .line'));
		assert.match(el.shadowRoot.querySelector('.minmax').textContent, /▲ 22,5▼ 20/);
		assert.equal(el.shadowRoot.querySelector('.trend').textContent, '↗');
		el.remove();
	});

	it('shows no history when it is switched off, not recorded or missing in the host', async () => {
		const off = mockSocket(guardValues);
		const requests = withHistory(off, () => []);
		const el = await mount(off, { device: GUARD, chartHours: '0' });
		assert.equal(requests.length, 0);
		el.settings = { device: GUARD, chartHours: '24' };
		await tick();
		await tick();
		assert.equal(requests.length, 1);
		assert.equal(el.shadowRoot.querySelector('.spark'), null);
		assert.ok(el.shadowRoot.querySelector('.nochart'));
		el.remove();
	});

	it('opens the details with a click on the tile; a value there shows its history', async () => {
		const socket = mockSocket(guardValues);
		const now = Date.now();
		const requests = withHistory(socket, () => [
			{ ts: now - 7200000, val: 20 },
			{ ts: now - 60000, val: 22 },
		]);
		const el = await mount(socket, { device: GUARD });
		/** @type {any} */
		let request;
		el.dialogs = { open: r => ((request = r), new Promise(() => {})) };
		el.shadowRoot.querySelector('.name').click();
		await tick();
		await tick();
		const root = request.element.shadowRoot;
		assert.ok(root.querySelector('.plot'));
		const row = root.querySelector('button.r:not(.sel)');
		row.click();
		await tick();
		assert.equal(requests.at(-1)[0], row.dataset.history);
		root.querySelector('[data-hours="168"]').click();
		await tick();
		const { start, end } = requests.at(-1)[1];
		assert.equal(end - start, 168 * 3600000);
		assert.deepEqual(socket.writes, []);
		el.remove();
	});

	it('takes the big value from the settings', async () => {
		const el = await mount(mockSocket(guardValues), { device: GUARD, main: 'consumption.daily' });
		assert.equal(el.shadowRoot.querySelector('.main').textContent, '120l');
		assert.match(el.shadowRoot.querySelector('.value.shown').textContent, /Tagesverbrauch/);
		el.remove();
	});
});
