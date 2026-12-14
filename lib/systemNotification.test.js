'use strict';

const { expect } = require('chai');
const ioPackage = require('../io-package.json');
const { SCOPE, CATEGORIES, raiseSystemNotification } = require('./systemNotification');

/**
 * @param {object} [config] - instance config
 * @param {(scope: string, category: string, message: string) => any} [register] - fake registerNotification
 */
function createAdapter(config = {}, register) {
	const calls = [];
	const logs = [];
	return {
		calls,
		logs,
		config,
		log: { debug: msg => logs.push(msg) },
		registerNotification:
			register ||
			((scope, category, message) => {
				calls.push({ scope, category, message });
				return Promise.resolve();
			}),
	};
}

describe('systemNotification', () => {
	it('declares the scope and every category in io-package.json', () => {
		const scope = ioPackage.notifications.find(n => n.scope === SCOPE);
		expect(scope, 'scope in io-package.json').to.be.an('object');
		expect(scope.categories.map(c => c.category)).to.have.members(CATEGORIES);
	});

	it('maps the categories to critical, warning and info severities', () => {
		const scope = ioPackage.notifications.find(n => n.scope === SCOPE);
		const severity = Object.fromEntries(scope.categories.map(c => [c.category, c.severity]));
		expect(severity).to.deep.equal({
			deviceAlarm: 'alert',
			deviceWarning: 'notify',
			deviceConnection: 'notify',
			apiConnection: 'notify',
			deviceControl: 'info',
			deviceInfo: 'info',
		});
	});

	it('registers a notification by default', () => {
		const adapter = createAdapter({});
		expect(raiseSystemNotification(adapter, 'deviceAlarm', 'flooding')).to.equal(true);
		expect(adapter.calls).to.deep.equal([{ scope: SCOPE, category: 'deviceAlarm', message: 'flooding' }]);
	});

	it('does nothing when disabled in the settings', () => {
		const adapter = createAdapter({ systemNotifyEnabled: false });
		expect(raiseSystemNotification(adapter, 'deviceAlarm', 'flooding')).to.equal(false);
		expect(adapter.calls).to.have.length(0);
	});

	it('ignores unknown categories and empty messages', () => {
		const adapter = createAdapter({});
		expect(raiseSystemNotification(adapter, 'unknown', 'x')).to.equal(false);
		expect(raiseSystemNotification(adapter, 'deviceAlarm', '')).to.equal(false);
		expect(adapter.calls).to.have.length(0);
	});

	it('never throws when the js-controller rejects or throws', async () => {
		const rejecting = createAdapter({}, () => Promise.reject(new Error('no')));
		expect(raiseSystemNotification(rejecting, 'deviceConnection', 'offline')).to.equal(true);
		await new Promise(resolve => setImmediate(resolve));
		expect(rejecting.logs[0]).to.contain('no');

		const throwing = createAdapter({}, () => {
			throw new Error('sync');
		});
		expect(raiseSystemNotification(throwing, 'deviceConnection', 'offline')).to.equal(false);
		expect(throwing.logs[0]).to.contain('sync');
	});

	it('does nothing without registerNotification (old js-controller)', () => {
		const adapter = createAdapter({});
		adapter.registerNotification = undefined;
		expect(raiseSystemNotification(adapter, 'deviceAlarm', 'x')).to.equal(false);
	});
});
