'use strict';

const { expect } = require('chai');
const { COMMAND, collectHealth } = require('./health');

/**
 * Checks the limits admin applies to a finding (adapterhealth.md).
 *
 * @param {ReturnType<typeof collectHealth>} findings answer
 */
function expectValid(findings) {
	expect(findings.length).to.be.at.most(20);
	const keys = new Set();
	for (const f of findings) {
		expect(f.check).to.match(/^[A-Za-z0-9_-]{1,64}$/);
		expect(['error', 'warning', 'info']).to.include(f.severity);
		expect(['running', 'config', 'devices', 'security', 'recovery', 'tidy']).to.include(f.lens);
		for (const lang of ['en', 'de']) {
			expect(f.title[lang], `${f.check} title ${lang}`).to.be.a('string').and.not.empty;
			expect(f.title[lang].length).to.be.at.most(120);
			expect(f.message[lang], `${f.check} message ${lang}`).to.be.a('string').and.not.empty;
			expect(f.message[lang].length).to.be.at.most(500);
		}
		const key = `${f.check}\n${f.subject || ''}`;
		expect(keys.has(key), `duplicate ${key}`).to.equal(false);
		keys.add(key);
	}
}

describe('health: collectHealth', () => {
	it('answers getHealth', () => {
		expect(COMMAND).to.equal('getHealth');
	});

	it('reports nothing when all is well', () => {
		expect(collectHealth({})).to.deep.equal([]);
		expect(collectHealth(undefined)).to.deep.equal([]);
		expect(
			collectHealth({ credentialsMissing: false, loginRejected: false, rateLimited: 0, updatesAvailable: [] }),
		).to.deep.equal([]);
	});

	it('reports every known condition once', () => {
		const findings = collectHealth({
			credentialsMissing: true,
			loginRejected: true,
			rateLimited: 429,
			rawStatesStopped: true,
			updatesAvailable: ['Kitchen (Blue Home)', 'Basement (Sense Guard)'],
		});
		expectValid(findings);
		expect(findings.map(f => f.check)).to.deep.equal([
			'credentialsMissing',
			'loginRejected',
			'rateLimited',
			'rawStatesStopped',
			'updateAvailable',
			'updateAvailable',
		]);
		expect(findings.find(f => f.check === 'rateLimited')?.message.en).to.include('HTTP 429');
		expect(findings.filter(f => f.check === 'updateAvailable').map(f => f.subject)).to.deep.equal([
			'Kitchen (Blue Home)',
			'Basement (Sense Guard)',
		]);
	});

	it('rates a rejected login as an error and an update as a note', () => {
		const findings = collectHealth({ loginRejected: true, updatesAvailable: ['Kitchen'] });
		expect(findings[0]).to.include({ check: 'loginRejected', severity: 'error', lens: 'running' });
		expect(findings[1]).to.include({ check: 'updateAvailable', severity: 'info', lens: 'devices' });
	});
});
