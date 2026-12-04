'use strict';

const { expect } = require('chai');
const { getAdapterHelp } = require('./help');

describe('help: getAdapterHelp', () => {
	it('answers with a help text and the read-only help command', () => {
		const answer = getAdapterHelp('grohe-smarthome.0', { pollInterval: 300 });
		expect(answer.commands).to.deep.equal([{ command: 'help', write: false }]);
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
