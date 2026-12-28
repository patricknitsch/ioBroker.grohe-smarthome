'use strict';

const { expect } = require('chai');
const { GroheDeviceActions } = require('./dm-actions');

/**
 * Adapter with states in memory; records every write.
 *
 * @param {Record<string, unknown>} values state values below the appliance "dev"
 */
function makeAdapter(values) {
	const writes = [];
	return {
		writes,
		getStateAsync: async id => {
			const key = id.replace(/^dev\./, '');
			return key in values ? { val: values[key] } : null;
		},
		setStateAsync: async (id, state) => {
			writes.push([id, state.val, state.ack]);
			// as the adapter: the valve command is read back into valveOpen
			if (id === 'dev.controls.valveClose' || id === 'dev.controls.valveOpen') {
				values.valveOpen = id === 'dev.controls.valveOpen';
			}
		},
		setTimeout: fn => setImmediate(fn),
	};
}

/**
 * The card functions with the fake adapter, which has only what they use.
 *
 * @param {ReturnType<typeof makeAdapter>} adapter fake adapter
 */
function cardActions(adapter) {
	return new GroheDeviceActions(
		/** @type {ConstructorParameters<typeof GroheDeviceActions>[0]} */ (/** @type {unknown} */ (adapter)),
	);
}

/**
 * Context of the Device Manager with fixed answers; records what it showed.
 *
 * @param {{ confirm?: boolean, form?: Record<string, unknown> }} answers answers of the dialogs
 */
function makeContext(answers = {}) {
	const shown = [];
	return {
		shown,
		showMessage: async text => shown.push(['message', text]),
		showConfirmation: async text => {
			shown.push(['confirm', text]);
			return answers.confirm === true;
		},
		showForm: async (schema, options) => {
			shown.push(['form', schema, options]);
			return answers.form ? { ...options.data, ...answers.form } : undefined;
		},
	};
}

/**
 * Runs the handler of one card function.
 *
 * @param {string} type appliance type
 * @param {string} id action id
 * @param {Record<string, unknown>} values state values
 * @param {{ confirm?: boolean, form?: Record<string, unknown> }} [answers] answers of the dialogs
 */
async function run(type, id, values, answers) {
	const adapter = makeAdapter({ 'status.online': true, ...values });
	const context = makeContext(answers);
	const action = cardActions(adapter).forType(type).find(a => a.id === id);
	const result = await action?.handler('dev', /** @type {import('@iobroker/dm-utils').ActionContext} */ (/** @type {unknown} */ (context)));
	// only a valve command reloads the cards, for the icon of the valve
	const reload = id === 'valve' && adapter.writes.length > 0;
	expect(result).to.deep.equal({ refresh: reload ? 'devices' : 'none' });
	return { writes: adapter.writes, shown: context.shown };
}

describe('dm-actions', () => {
	it('does nothing while the appliance is offline', async () => {
		const { writes, shown } = await run('SENSE_GUARD', 'valve', { 'status.online': false }, { confirm: true });
		expect(writes).to.deep.equal([]);
		expect(shown[0][0]).to.equal('message');
	});

	it('closes an open valve and opens a closed one, only after the confirmation', async () => {
		expect((await run('SENSE_GUARD', 'valve', { valveOpen: true }, { confirm: true })).writes).to.deep.equal([
			['dev.controls.valveClose', true, false],
		]);
		expect((await run('SENSE_GUARD', 'valve', { valveOpen: false }, { confirm: true })).writes).to.deep.equal([
			['dev.controls.valveOpen', true, false],
		]);
		expect((await run('SENSE_GUARD', 'valve', { valveOpen: true }, { confirm: false })).writes).to.deep.equal([]);
	});

	it('shows the valve icon by the valve state: drop while open, orange block while closed', () => {
		const actions = cardActions(makeAdapter({}));
		const open = actions.forType('SENSE_GUARD').find(a => a.id === 'valve');
		const closed = actions.forType('SENSE_GUARD', { valveClosed: true }).find(a => a.id === 'valve');
		const svg = a => Buffer.from(a.icon.split(',')[1], 'base64').toString();
		expect(svg(open)).to.include('#2196f3');
		expect(svg(closed)).to.include('#ff9800');
		expect(svg(closed)).to.not.equal(svg(open));
		expect(closed?.description).to.deep.equal({ en: 'Valve (closed)', de: 'Ventil (geschlossen)' });
	});

	it('starts the pipe check only with the valve closed', async () => {
		const open = await run('SENSE_GUARD', 'pipeCheck', { valveOpen: true }, { confirm: true });
		expect(open.writes).to.deep.equal([]);
		expect(open.shown[0][0]).to.equal('message');
		const closed = await run('SENSE_GUARD', 'pipeCheck', { valveOpen: false }, { confirm: true });
		expect(closed.writes).to.deep.equal([['dev.controls.startPressureMeasurement', true, false]]);
	});

	it('starts snooze with the duration, or stops a running one', async () => {
		const start = await run(
			'SENSE_GUARD',
			'snooze',
			{ 'controls.snooze.active': false, 'controls.snooze.duration': 5 },
			{ form: { duration: 300 } },
		);
		expect(start.writes).to.deep.equal([
			['dev.controls.snooze.duration', 240, true],
			['dev.controls.snooze.start', true, false],
		]);
		expect(start.shown[0][2].buttons[0].label).to.deep.equal({ en: 'Start', de: 'Start' });
		const stop = await run('SENSE_GUARD', 'snooze', { 'controls.snooze.active': true }, { form: {} });
		expect(stop.writes).to.deep.equal([['dev.controls.snooze.stop', true, false]]);
		expect(stop.shown[0][2].buttons[0].label).to.deep.equal({ en: 'Stop', de: 'Stop' });
		const cancelled = await run('SENSE_GUARD', 'snooze', { 'controls.snooze.active': false });
		expect(cancelled.writes).to.deep.equal([]);
	});

	it('sends the withdrawal amount limit', async () => {
		const { writes } = await run(
			'SENSE_GUARD',
			'withdrawalLimit',
			{ 'controls.withdrawalAmountLimit': 300 },
			{ form: { limit: 150 } },
		);
		expect(writes).to.deep.equal([['dev.controls.withdrawalAmountLimit', 150, false]]);
	});

	it('stores the sprinkler schedule and saves it in one call', async () => {
		const { writes, shown } = await run(
			'SENSE_GUARD',
			'sprinkler',
			{ 'controls.sprinkler.startHour': 6, 'controls.sprinkler.activeMonday': true },
			{ form: { startMinute: 30, activeMonday: false, activeSunday: true } },
		);
		const last = writes[writes.length - 1];
		expect(last).to.deep.equal(['dev.controls.sprinkler.save', true, false]);
		expect(writes.slice(0, -1).every(w => w[2] === true)).to.equal(true);
		expect(writes).to.deep.include(['dev.controls.sprinkler.startHour', 6, true]);
		expect(writes).to.deep.include(['dev.controls.sprinkler.startMinute', 30, true]);
		expect(writes).to.deep.include(['dev.controls.sprinkler.activeMonday', false, true]);
		expect(writes).to.deep.include(['dev.controls.sprinkler.activeSunday', true, true]);
		// days: four per row on every screen, so the names never overlap on a phone
		const days = Object.values(shown[0][1].items).filter(i => /** @type {any} */ (i).type === 'checkbox');
		expect(days).to.have.length(7);
		expect(days.every(d => /** @type {any} */ (d).xs === 3 && !(/** @type {any} */ (d).sm))).to.equal(true);
		expect(days.map(d => /** @type {any} */ (d).newLine)).to.deep.equal([
			true,
			false,
			false,
			false,
			true,
			false,
			false,
		]);
		// a coloured bar above every part
		const bars = Object.values(shown[0][1].items).filter(i => /** @type {any} */ (i).type === 'header');
		expect(bars).to.have.length(3);
	});

	it('dispenses the chosen water, the trigger last', async () => {
		const { writes } = await run(
			'BLUE_HOME',
			'dispense',
			{ 'controls.tapType': 1, 'controls.tapAmount': 250 },
			{ form: { tapType: 3, tapAmount: 500 } },
		);
		expect(writes).to.deep.equal([
			['dev.controls.tapType', 3, true],
			['dev.controls.tapAmount', 500, true],
			['dev.controls.dispenseTrigger', true, false],
		]);
	});

	it('resets CO₂ and filter only after the confirmation', async () => {
		expect((await run('BLUE_HOME', 'resetCo2', {}, { confirm: true })).writes).to.deep.equal([
			['dev.controls.resetCo2', true, false],
		]);
		expect((await run('BLUE_PROFESSIONAL', 'resetFilter', {}, { confirm: true })).writes).to.deep.equal([
			['dev.controls.resetFilter', true, false],
		]);
		expect((await run('BLUE_HOME', 'resetFilter', {}, { confirm: false })).writes).to.deep.equal([]);
	});
});
