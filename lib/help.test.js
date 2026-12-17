'use strict';

const { expect } = require('chai');
const { getAdapterHelp } = require('./help');

describe('help: getAdapterHelp', () => {
	it('answers with a help text and the read-only commands', () => {
		const answer = getAdapterHelp('grohe-smarthome.0', { pollInterval: 300 });
		expect(answer.commands).to.deep.equal([
			{ command: 'help', write: false },
			{ command: 'getHealth', write: false },
			{ command: 'getStateUsages', write: false },
			{ command: 'getDevices', write: false },
		]);
		for (const { command } of answer.commands) {
			expect(answer.help).to.include(command);
		}
		for (const line of answer.help.split('\n')) {
			expect(line.length, line).to.be.at.most(120);
		}
		expect(answer.help).to.be.a('string');
		expect(answer.help).to.include('grohe-smarthome.0.<applianceId>');
		expect(answer.help).to.include('controls.valveClose');
		expect(answer.help).to.include('controls.dispenseTrigger');
		expect(answer.help).to.include('every 300 s');
	});

	it('uses the effective poll interval (minimum 60 s, default 300 s)', () => {
		expect(getAdapterHelp('grohe-smarthome.1', { pollInterval: 10 }).help).to.include('every 60 s');
		expect(getAdapterHelp('grohe-smarthome.1', {}).help).to.include('every 300 s');
		expect(getAdapterHelp('grohe-smarthome.1').help).to.include('grohe-smarthome.1');
	});
});
