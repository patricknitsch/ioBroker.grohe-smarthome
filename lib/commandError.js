'use strict';

/**
 * Interpretation of errors of write commands to the Grohe cloud (valve, snooze, dispense, …).
 *
 * The Grohe cloud forwards a command to the appliance and answers HTTP 408 when the
 * appliance did not confirm it in time (asleep, weak WiFi). The command may still be
 * carried out later, so a 408 is no proof that it failed.
 *
 * The errors come from `GroheClient.request` / `httpClient`: HTTP errors carry
 * `response.status`, timeouts and network errors carry `code`.
 */

/**
 * @param {{response?: {status?: unknown}, code?: string, message?: string} | string | null | undefined} err - error thrown by `GroheClient.request` / `httpClient`
 * @returns {number|undefined} The HTTP status of the error, if any.
 */
function commandErrorStatus(err) {
	const status = typeof err === 'object' ? err?.response?.status : undefined;
	return typeof status === 'number' ? status : undefined;
}

/**
 * @param {{response?: {status?: unknown}, code?: string, message?: string} | string | null | undefined} err - error thrown by `GroheClient.request` / `httpClient`
 * @returns {boolean} True when the appliance or the Grohe cloud did not answer in time.
 */
function isCommandTimeout(err) {
	return commandErrorStatus(err) === 408 || (typeof err === 'object' && err?.code === 'ETIMEDOUT');
}

/**
 * Explain a failed command so the user knows what happened and what to do.
 *
 * @param {{response?: {status?: unknown}, code?: string, message?: string} | string | null | undefined} err - error thrown by `GroheClient.request` / `httpClient`
 * @returns {string} English explanation for the log.
 */
function describeCommandError(err) {
	const status = commandErrorStatus(err);
	const e = typeof err === 'object' ? err : undefined;
	if (status === 408) {
		return 'HTTP 408: the appliance did not answer the Grohe cloud in time (asleep or weak WiFi). The command may still be carried out; check the state in the Grohe app.';
	}
	if (e?.code === 'ETIMEDOUT') {
		return 'the Grohe cloud did not answer in time. The command may still be carried out; check the state in the Grohe app.';
	}
	if (status === 403 || status === 429) {
		return `HTTP ${status}: too many requests or the Grohe account needs checking. Try again in a few minutes.`;
	}
	if (status !== undefined && status >= 500) {
		return `HTTP ${status}: error of the Grohe cloud. Try again later.`;
	}
	return e?.message || String(err);
}

/**
 * Decide the result of a valve command from its error and the valve state read back afterwards.
 *
 * @param {{response?: {status?: unknown}, code?: string, message?: string} | string | null | undefined} err - error of the command, if any
 * @param {boolean|undefined} valveOpen - valve state read back from Grohe, undefined if unknown
 * @param {boolean} open - the requested state
 * @returns {'ok'|'confirmedAfterTimeout'|'failed'} 'confirmedAfterTimeout' when Grohe timed out but reports the requested state.
 */
function valveCommandOutcome(err, valveOpen, open) {
	if (!err) {
		return 'ok';
	}
	return isCommandTimeout(err) && valveOpen === open ? 'confirmedAfterTimeout' : 'failed';
}

module.exports = { commandErrorStatus, isCommandTimeout, describeCommandError, valveCommandOutcome };
