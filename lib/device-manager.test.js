'use strict';

const { expect } = require('chai');
const { GroheDeviceManagement } = require('./device-manager');

describe('device-manager', () => {
	const ns = 'grohe-smarthome.0';
	const types = { guard1: 'SENSE_GUARD', blue1: 'BLUE_HOME', sense1: 'SENSE' };
	/** @type {Record<string, unknown>} */
	const values = {
		[`${ns}.sense1.status.online`]: true,
		[`${ns}.sense1.temperature`]: 21.5,
		[`${ns}.sense1.humidity`]: 48,
		[`${ns}.sense1.notifications.latestMessage`]: '',
		[`${ns}.guard1.status.online`]: false,
		[`${ns}.guard1.valveOpen`]: true,
		[`${ns}.blue1.status.online`]: true,
		[`${ns}.blue1.remainingCo2`]: 80,
	};
	const adapter = /** @type {any} */ ({
		namespace: ns,
		on() {},
		getObjectAsync: async id => ({ native: { type: types[String(id).split('.').pop()] } }),
		getForeignStateAsync: async id => (id in values ? { val: values[id] } : null),
	});
	const dm = new GroheDeviceManagement(adapter);
	const details = async id => /** @type {any} */ (await dm['getDeviceDetails'](id)).schema;

	it('shows small cards with small, dimmed tile values and no buttons', () => {
		expect(dm.getInstanceInfo().smallCards).to.equal(true);
		for (const [id, type] of [
			['guard1', 'SENSE_GUARD'],
			['blue1', 'BLUE_HOME'],
			['sense1', 'SENSE'],
		]) {
			const tile = Object.values(dm._getDeviceTemplate(type, id).mainTileItems).map(i => /** @type {any} */ (i));
			expect(tile.filter(i => i.type === 'setState')).to.have.length(0);
			for (const it of tile) {
				expect(it.size, it.oid).to.equal(12);
				expect(it.style).to.deep.equal({ opacity: 0.7 });
			}
		}
	});

	it('does not repeat the battery of the Sense on the card: the status icon shows it', () => {
		const t = dm._getDeviceTemplate('SENSE', 'sense1');
		expect(Object.keys(t.mainTileItems)).to.deep.equal(['temperature', 'humidity']);
		expect(t.statusItems.battery.stateId).to.equal(`${ns}.sense1.battery`);
	});

	it('loads the cards: % values (Sense humidity, Blue CO₂ / filter) as text, never as a progress bar, valve icon by the valve state', async () => {
		const local = { ...values, [`${ns}.guard1.valveOpen`]: false };
		const loader = new GroheDeviceManagement(
			/** @type {any} */ ({
				...adapter,
				name: 'grohe-smarthome',
				getDevicesAsync: async () =>
					Object.entries(types).map(([id, type]) => ({
						_id: `${ns}.${id}`,
						type: 'device',
						native: { type },
					})),
				getStateAsync: async id => (id in local ? { val: local[id] } : null),
			}),
		);
		/** @type {any[]} */
		const cards = [];
		await loader['loadDevices']({ setTotalDevices() {}, addDevice: d => cards.push(d) });
		const card = id => cards.find(c => c.id === id);
		const humidity = card('sense1').customInfo.schema.items.humidity;
		expect(humidity).to.include({ type: 'staticInfo', data: '48', unit: '%', size: 12 });
		expect(humidity.style).to.deep.equal({ opacity: 0.7 });
		expect(card('sense1').customInfo.schema.items.temperature.type).to.equal('state');
		const blue = card('blue1').customInfo.schema.items;
		expect(blue.remainingCo2).to.include({ type: 'staticInfo', data: '80', unit: '%' });
		expect(blue.remainingFilter).to.include({ type: 'staticInfo', data: '–' });
		expect(blue.lastMeasurement.type).to.equal('state');
		const valve = card('guard1').actions.find(a => a.id === 'valve');
		expect(valve.description).to.deep.equal({ en: 'Valve (closed)', de: 'Ventil (geschlossen)' });
	});

	it('puts every function under its own icon on the card', () => {
		const ids = type => dm.functions.forType(type).map(a => a.id);
		expect(ids('SENSE_GUARD')).to.deep.equal(['valve', 'pipeCheck', 'snooze', 'withdrawalLimit', 'sprinkler']);
		expect(ids('BLUE_HOME')).to.deep.equal(['dispense', 'resetCo2', 'resetFilter']);
		expect(ids('BLUE_PROFESSIONAL')).to.deep.equal(['dispense', 'resetCo2', 'resetFilter']);
		expect(ids('SENSE')).to.deep.equal([]);
		for (const a of dm.functions.forType('SENSE_GUARD')) {
			expect(a.icon).to.match(/^data:image\/svg\+xml;base64,/);
			expect(a.description).to.have.property('de');
			expect(a.handler).to.be.a('function');
		}
	});

	it('shows the details as a compact list like the Shelly adapter: bold points, dimmed sub-points', async () => {
		for (const id of ['guard1', 'blue1', 'sense1']) {
			const schema = await details(id);
			expect(schema.type).to.equal('panel');
			expect(schema.innerStyle.maxWidth).to.equal(560);
			const items = Object.values(schema.items).map(i => /** @type {any} */ (i));
			expect(items.filter(i => ['header', 'divider', 'setState', 'tabs'].includes(i.type))).to.have.length(0);
			expect(schema.items.applianceId).to.include({ type: 'staticInfo', data: id, copyToClipboard: true });
			// sub-points: live, small, dimmed, no colon
			for (const it of items.filter(i => i.type === 'state')) {
				expect(it, it.oid).to.include({ control: 'text', size: 12 });
				expect(it).to.not.have.property('addColon');
				expect(it.style).to.deep.equal({ opacity: 0.7 });
			}
		}
		const sense = (await details('sense1')).items;
		// points with their value, no bars; empty values are left out
		expect(sense.temperature).to.include({ type: 'staticInfo', data: '21.5', unit: '°C', addColon: true });
		expect(sense.humidity).to.include({ type: 'staticInfo', data: '48', unit: '%' });
		expect(sense.online).to.include({ type: 'staticInfo', data: '✓' });
		expect(sense).to.not.have.property('battery');
		expect(sense).to.not.have.property('latestNotification');
		expect(sense.latestNotificationTime.type).to.equal('state');
		const guard = (await details('guard1')).items;
		expect(guard.online.data).to.equal('✗');
		expect(guard.valveOpen.data).to.equal('✓');
		const blue = (await details('blue1')).items;
		expect(blue.remainingCo2).to.include({ type: 'staticInfo', data: '80', unit: '%' });
		expect(blue.remainingCo2Liters.type).to.equal('state');
		expect(blue.remainingFilterLiters.type).to.equal('state');
	});
});
