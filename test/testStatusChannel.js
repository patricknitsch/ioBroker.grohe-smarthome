'use strict';

const { expect } = require('chai');

/**
 * Loads main.js with a minimal stand-in for @iobroker/adapter-core, so the status channel can be
 * tested without a js-controller.
 */
function loadAdapter() {
	const corePath = require.resolve('@iobroker/adapter-core');
	const mainPath = require.resolve('../main');
	const saved = require.cache[corePath];
	class Adapter {
		constructor() {
			this.config = {};
			this.namespace = 'grohe-smarthome.0';
			this.log = { debug() {}, info() {}, warn() {}, error() {} };
		}
		on() {}
	}
	require.cache[corePath] = /** @type {any} */ ({
		id: corePath,
		filename: corePath,
		loaded: true,
		exports: { Adapter },
	});
	delete require.cache[mainPath];
	try {
		return require('../main');
	} finally {
		delete require.cache[mainPath];
		if (saved) {
			require.cache[corePath] = saved;
		} else {
			delete require.cache[corePath];
		}
	}
}

describe('main – status channel', () => {
	let adapter;
	let objects;
	let states;

	beforeEach(() => {
		adapter = /** @type {any} */ (loadAdapter()({}));
		objects = {};
		states = {};
		adapter.getObjectAsync = async id => objects[id];
		adapter.setObject = async (id, obj) => {
			objects[id] = obj;
		};
		adapter.extendObjectAsync = async (id, obj) => {
			objects[id] = obj;
		};
		adapter.setState = async (id, st) => {
			states[id] = st;
		};
	});

	it('writes unreachable with role indicator.maintenance.unreach as the inverse of online', async () => {
		await adapter._updateStatusChannel('dev1', { connection: true });
		expect(objects['dev1.status.online'].common.role).to.equal('indicator.reachable');
		expect(objects['dev1.status.unreachable'].common).to.include({
			type: 'boolean',
			role: 'indicator.maintenance.unreach',
			write: false,
		});
		expect(states['dev1.status.online'].val).to.equal(true);
		expect(states['dev1.status.unreachable']).to.deep.equal({ val: false, ack: true });

		await adapter._updateStatusChannel('dev1', { connection: false });
		expect(states['dev1.status.online'].val).to.equal(false);
		expect(states['dev1.status.unreachable']).to.deep.equal({ val: true, ack: true });
	});

	it('keeps the last value when the API reports no connection', async () => {
		await adapter._updateStatusChannel('dev1', {});
		expect(objects['dev1.status.unreachable']).to.exist;
		expect(states).to.not.have.property('dev1.status.unreachable');
	});
});
