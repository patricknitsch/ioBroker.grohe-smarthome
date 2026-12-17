'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

/**
 * Loads main.js with a minimal stand-in for @iobroker/adapter-core, so the messages can be tested
 * without a js-controller.
 */
function loadAdapter() {
	const corePath = require.resolve('@iobroker/adapter-core');
	const mainPath = require.resolve('../main');
	const saved = require.cache[corePath];
	// an EventEmitter like the real adapter, so every 'message' listener is registered and called
	class Adapter extends EventEmitter {
		constructor() {
			super();
			this.config = {};
			this.namespace = 'grohe-smarthome.0';
			this.log = { debug() {}, info() {}, warn() {}, error() {} };
		}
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

describe('main – messages', () => {
	let adapter;
	let answers;

	/**
	 * @param {string} command message command
	 * @param {unknown} [message] message payload
	 * @returns {any} the answer sent back
	 */
	function ask(command, message = {}) {
		adapter.onMessage({ command, message, from: 'system.adapter.admin.0', callback: { id: 1 } });
		return answers.pop();
	}

	beforeEach(() => {
		adapter = /** @type {any} */ (loadAdapter()({}));
		answers = [];
		adapter.sendTo = (_to, _command, answer) => answers.push(answer);
	});

	it('answers getHealth from what the adapter knows', () => {
		expect(ask('getHealth', { lang: 'de' })).to.deep.equal([]);
		adapter._health.rateLimited = 429;
		adapter.devices.set('a1', { name: 'Kitchen (Blue Home)' });
		adapter._updateAvailable.set('a1', true);
		adapter._updateAvailable.set('gone', true);
		const findings = ask('getHealth', { lang: 'de' });
		expect(findings.map(f => [f.check, f.subject])).to.deep.equal([
			['rateLimited', undefined],
			['updateAvailable', 'Kitchen (Blue Home)'],
		]);
	});

	it('answers getStateUsages from the settings', () => {
		adapter.config = {
			notifyEnabled: true,
			notifyUseSynochat: true,
			notifyInstanceSynochat: 'synochat.0',
			notifyChannelSynochat: 'home',
		};
		const answer = ask('getStateUsages', { lang: 'en' });
		expect(answer.version).to.equal(1);
		expect(answer.usages.map(u => u.id)).to.deep.equal(['synochat.0.home.message']);
	});

	it('answers an unknown command with an error and leaves dm:* to the Device Manager', () => {
		expect(ask('noSuchCommand')).to.deep.equal({ error: 'Unknown command: noSuchCommand' });
		expect(ask('dm:instanceInfo')).to.equal(undefined);
	});

	it('answers a Device Manager message exactly once', async () => {
		// as js-controller delivers it: to every 'message' listener of the adapter
		adapter.emit('message', { command: 'dm:instanceInfo', message: {}, from: 'admin', callback: { id: 1 } });
		await new Promise(resolve => setTimeout(resolve, 50));
		expect(answers).to.have.length(1);
		expect(answers[0]).to.have.property('apiVersion');
	});

	it('lists every command of onMessage in help', () => {
		const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
		const start = source.indexOf('\tonMessage(obj) {');
		const handler = source.slice(start, source.indexOf('\n\t}\n', start));
		const handled = [...handler.matchAll(/command === '([^']+)'/g)].map(m => m[1]);
		handled.push('getHealth', 'getStateUsages'); // compared through health.COMMAND / stateUsages.COMMAND
		const listed = ask('help').commands.map(c => c.command);
		expect(listed.sort()).to.deep.equal([...new Set(handled)].sort());
	});

	it('remembers a rejected login until a login succeeds', async () => {
		adapter.config = { email: 'user@example.com', password: 'secret' };
		adapter._persistRefreshToken = async () => {};
		adapter.client = {
			login: async () => {
				throw new Error('Invalid credentials (email or password wrong)');
			},
		};
		let error;
		await adapter._login().catch(e => (error = e));
		expect(error).to.be.instanceOf(Error);
		expect(adapter._health.loginRejected).to.equal(true);

		adapter.client = {
			login: async () => {
				throw new Error('fetch failed');
			},
		};
		await adapter._login().catch(() => {});
		expect(adapter._health.loginRejected, 'a network error keeps the state').to.equal(true);

		adapter.client = { login: async () => ({ refresh_token: 'r' }) };
		await adapter._login();
		expect(adapter._health.loginRejected).to.equal(false);
	});
});
