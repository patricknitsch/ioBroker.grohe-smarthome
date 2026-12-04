'use strict';

const { expect } = require('chai');
const { GroheDeviceManagement } = require('./device-manager');

describe('device-manager: Controls tab', () => {
	const ns = 'grohe-smarthome.0';
	const types = { guard1: 'SENSE_GUARD', blue1: 'BLUE_HOME', sense1: 'SENSE' };
	const adapter = /** @type {any} */ ({
		namespace: ns,
		on() {},
		getObjectAsync: async id => ({ native: { type: types[String(id).split('.').pop()] } }),
	});
	const dm = new GroheDeviceManagement(adapter);
	const controls = async id => {
		const details = /** @type {any} */ (await dm['getDeviceDetails'](id));
		return details.schema.items._tab_controls;
	};

	it('uses small outlined buttons, small headers and no dividers', async () => {
		for (const id of ['guard1', 'blue1']) {
			const tab = await controls(id);
			const items = Object.values(tab.items).map(i => /** @type {any} */ (i));
			expect(tab.innerStyle.maxWidth).to.equal(560);
			expect(items.filter(i => i.type === 'divider')).to.have.length(0);
			for (const b of items.filter(i => i.type === 'setState')) {
				expect(b.variant, b.id).to.equal('outlined');
			}
			for (const h of items.filter(i => i.type === 'header')) {
				expect(h.size).to.equal(6);
			}
		}
	});

	it('keeps every control of the Sense Guard and the Blue', async () => {
		const guard = (await controls('guard1')).items;
		const base = `${ns}.guard1.controls`;
		const ids = Object.values(guard).map(i => /** @type {any} */ (i).id || /** @type {any} */ (i).oid);
		for (const s of [
			'valveOpen',
			'valveClose',
			'startPressureMeasurement',
			'snooze.active',
			'snooze.duration',
			'snooze.start',
			'snooze.stop',
			'withdrawalAmountLimit',
			'sprinkler.startHour',
			'sprinkler.startMinute',
			'sprinkler.stopHour',
			'sprinkler.stopMinute',
			'sprinkler.activeMonday',
			'sprinkler.activeSunday',
			'sprinkler.pending',
			'sprinkler.save',
		]) {
			expect(ids, s).to.include(`${base}.${s}`);
		}
		const blue = (await controls('blue1')).items;
		const blueIds = Object.values(blue).map(i => /** @type {any} */ (i).id || /** @type {any} */ (i).oid);
		for (const s of ['tapType', 'tapAmount', 'dispenseTrigger', 'resetCo2', 'resetFilter']) {
			expect(blueIds, s).to.include(`${ns}.blue1.controls.${s}`);
		}
		expect(blue.tapType.control).to.equal('select');
	});

	it('lays out every row within 12 columns on desktop and phone', async () => {
		for (const id of ['guard1', 'blue1']) {
			const items = Object.values((await controls(id)).items).map(i => /** @type {any} */ (i));
			for (const bp of ['sm', 'xs']) {
				const rows = [];
				for (const it of items) {
					expect(it[bp], `${bp} of ${it.type}`).to.be.within(1, 12);
					if (it.newLine || !rows.length || rows[rows.length - 1] + it[bp] > 12) {
						rows.push(0);
					}
					rows[rows.length - 1] += it[bp];
				}
				if (bp === 'sm') {
					// on desktop no row may wrap: a row starts only with newLine
					const explicit = [];
					for (const it of items) {
						if (it.newLine || !explicit.length) {
							explicit.push(0);
						}
						explicit[explicit.length - 1] += it.sm;
					}
					expect(explicit.every(c => c <= 12), JSON.stringify(explicit)).to.equal(true);
				}
			}
		}
	});

	it('has no Controls tab for the Sense', async () => {
		expect(await controls('sense1')).to.equal(undefined);
	});

	it('shows small cards with small, dimmed tile values and outlined tile buttons', () => {
		expect(dm.getInstanceInfo().smallCards).to.equal(true);
		for (const [id, type] of [
			['guard1', 'SENSE_GUARD'],
			['blue1', 'BLUE_HOME'],
			['sense1', 'SENSE'],
		]) {
			const tile = Object.values(dm._getDeviceTemplate(type, id).mainTileItems).map(i => /** @type {any} */ (i));
			for (const it of tile.filter(i => i.type === 'state')) {
				expect(it.size, it.oid).to.equal(12);
				expect(it.style).to.deep.equal({ opacity: 0.7 });
			}
			for (const b of tile.filter(i => i.type === 'setState')) {
				expect(b.variant, b.id).to.equal('outlined');
			}
		}
	});

	it('shows the Info tab like the Shelly adapter: no headers or dividers, small dimmed values', async () => {
		for (const id of ['guard1', 'blue1', 'sense1']) {
			const details = /** @type {any} */ (await dm['getDeviceDetails'](id));
			const tab = details.schema.items._tab_info;
			const items = Object.values(tab.items).map(i => /** @type {any} */ (i));
			expect(tab.innerStyle.maxWidth).to.equal(560);
			expect(items.filter(i => i.type === 'header' || i.type === 'divider')).to.have.length(0);
			expect(tab.items.applianceId).to.include({ type: 'staticInfo', data: id, copyToClipboard: true });
			for (const it of items.filter(i => i.type === 'state')) {
				expect(it, it.oid).to.include({ control: 'text', addColon: true, size: 12 });
				expect(it.style).to.deep.equal({ opacity: 0.7 });
			}
			expect(tab.items.online).to.include({ trueText: '✓', falseText: '✗' });
		}
	});
});
