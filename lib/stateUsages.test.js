'use strict';

const { expect } = require('chai');
const { COMMAND, collectStateUsages, toRequest } = require('./stateUsages');

const CONFIG = {
	notifyEnabled: true,
	notifyUseSynochat: true,
	notifyInstanceSynochat: 'synochat.0',
	notifyChannelSynochat: 'alerts',
};

describe('stateUsages', () => {
	it('answers getStateUsages', () => {
		expect(COMMAND).to.equal('getStateUsages');
	});

	it('reports the Synology Chat state of the notifications', () => {
		expect(collectStateUsages('grohe-smarthome.0', CONFIG, { lang: 'de' })).to.deep.equal({
			version: 1,
			usages: [
				{
					id: 'synochat.0.alerts.message',
					access: ['write'],
					where: ['Benachrichtigungen', 'Synology Chat'],
					link: '#tab-instances/config/system.adapter.grohe-smarthome.0/notifications',
				},
			],
		});
	});

	it('marks the usage inactive while notifications are off', () => {
		const answer = collectStateUsages('grohe-smarthome.0', { ...CONFIG, notifyEnabled: false }, {});
		expect(answer.usages[0]).to.include({ active: false });
		expect(answer.usages[0].where[0]).to.equal('Notifications');
	});

	it('reports nothing without Synology Chat, instance or channel', () => {
		for (const cfg of [
			{ ...CONFIG, notifyUseSynochat: false },
			{ ...CONFIG, notifyInstanceSynochat: '' },
			{ ...CONFIG, notifyChannelSynochat: ' ' },
			{},
			undefined,
		]) {
			expect(collectStateUsages('grohe-smarthome.0', cfg, {})).to.deep.equal({ version: 1, usages: [] });
		}
	});

	it('filters by ids', () => {
		expect(collectStateUsages('grohe-smarthome.0', CONFIG, { ids: ['other.0.x'] }).usages).to.deep.equal([]);
		expect(
			collectStateUsages('grohe-smarthome.0', CONFIG, { ids: ['synochat.0.alerts.message'] }).usages,
		).to.have.length(1);
	});

	it('reads an invalid request as a request for everything', () => {
		expect(toRequest(null)).to.deep.equal({ lang: 'en' });
		expect(toRequest({ ids: ['a', 1, ''], lang: 'de' })).to.deep.equal({ ids: ['a'], lang: 'de' });
	});
});
