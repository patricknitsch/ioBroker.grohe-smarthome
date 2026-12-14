'use strict';

const { expect } = require('chai');
const { commandErrorStatus, isCommandTimeout, describeCommandError, valveCommandOutcome } = require('./commandError');

/**
 * @param {number} status - HTTP status
 */
function httpError(status) {
	const err = new Error(`Request failed with status code ${status}`);
	/** @type {any} */ (err).response = { status };
	return err;
}

describe('commandError', () => {
	it('reads the HTTP status', () => {
		expect(commandErrorStatus(httpError(408))).to.equal(408);
		expect(commandErrorStatus(new Error('x'))).to.equal(undefined);
		expect(commandErrorStatus(undefined)).to.equal(undefined);
	});

	it('treats HTTP 408 and client timeouts as timeouts', () => {
		expect(isCommandTimeout(httpError(408))).to.equal(true);
		expect(isCommandTimeout(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))).to.equal(true);
		expect(isCommandTimeout(httpError(500))).to.equal(false);
		expect(isCommandTimeout(new Error('x'))).to.equal(false);
	});

	it('explains HTTP 408 instead of the raw message', () => {
		const text = describeCommandError(httpError(408));
		expect(text).to.contain('HTTP 408');
		expect(text).to.contain('did not answer');
		expect(text).not.to.contain('Request failed');
	});

	it('explains rate limits and server errors', () => {
		expect(describeCommandError(httpError(429))).to.contain('Try again in a few minutes');
		expect(describeCommandError(httpError(403))).to.contain('HTTP 403');
		expect(describeCommandError(httpError(503))).to.contain('Grohe cloud');
	});

	it('falls back to the error message', () => {
		expect(describeCommandError(httpError(400))).to.equal('Request failed with status code 400');
		expect(describeCommandError('plain')).to.equal('plain');
	});

	describe('valveCommandOutcome', () => {
		it('is ok without error', () => {
			expect(valveCommandOutcome(undefined, undefined, false)).to.equal('ok');
		});

		it('accepts HTTP 408 when the valve reports the requested state', () => {
			expect(valveCommandOutcome(httpError(408), false, false)).to.equal('confirmedAfterTimeout');
			expect(valveCommandOutcome(httpError(408), true, true)).to.equal('confirmedAfterTimeout');
		});

		it('fails on HTTP 408 when the valve state is different or unknown', () => {
			expect(valveCommandOutcome(httpError(408), true, false)).to.equal('failed');
			expect(valveCommandOutcome(httpError(408), undefined, false)).to.equal('failed');
		});

		it('fails on other errors even if the valve state matches', () => {
			expect(valveCommandOutcome(httpError(500), false, false)).to.equal('failed');
		});
	});
});
