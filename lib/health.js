'use strict';

/**
 * Answer to the message `getHealth` of admin (page "System health", common.supportedMessages.health):
 * what only this adapter knows is wrong, as a list of findings.
 *
 * A finding is a condition, not an event: it is in the answer as long as it is true. The answer is built
 * from what the adapter already knows; it sends no request to Grohe. A lost cloud connection
 * (`info.connection` = false) and appliances that are offline (`status.online`, role `indicator.reachable`)
 * are not reported here: admin sees them itself.
 *
 * See https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhealth.md
 */

const COMMAND = 'getHealth';

/**
 * The findings, in the shape of `ioBroker.HealthFinding` (types of js-controller newer than 8.0.2):
 * `check` (kind, never changed between versions), `severity`, `lens` (area of the score), `subject` (without: the
 * instance), `title` (heading of all findings of a kind) and `message`, both in English and German.
 *
 * The status is what main.js knows about the adapter: `credentialsMissing` (neither email/password nor a saved
 * refresh token, the adapter is idle), `loginRejected` (Grohe answered the last login with "invalid
 * credentials"), `rateLimited` (HTTP status 403/429 of the last failed poll, 0 when the last poll worked),
 * `rawStatesStopped` (the raw states mode stopped polling after 3 polls) and `updatesAvailable` (names of the
 * appliances that report a firmware update).
 *
 * @param {{ credentialsMissing?: boolean, loginRejected?: boolean, rateLimited?: number,
 *   rawStatesStopped?: boolean, updatesAvailable?: string[] } | undefined} status what the adapter knows
 * @returns {{ check: string, severity: string, lens: string, subject?: string,
 *   title: Record<string, string>, message: Record<string, string> }[]} the findings; empty when all is well
 */
function collectHealth(status) {
	const findings = [];
	if (!status) {
		return findings;
	}
	if (status.credentialsMissing) {
		findings.push({
			check: 'credentialsMissing',
			severity: 'error',
			lens: 'config',
			title: { en: 'Grohe login missing', de: 'Grohe-Anmeldung fehlt' },
			message: {
				en: 'No email address and password are set, so the adapter does not read any appliance. Enter the login of the Grohe app in the settings.',
				de: 'E-Mail-Adresse und Passwort fehlen, deshalb liest der Adapter keine Geräte. Bitte die Anmeldung der Grohe-App in den Einstellungen eintragen.',
			},
		});
	}
	if (status.loginRejected) {
		findings.push({
			check: 'loginRejected',
			severity: 'error',
			lens: 'running',
			title: { en: 'Grohe login rejected', de: 'Grohe-Anmeldung abgelehnt' },
			message: {
				en: 'Grohe rejects the email address or the password. Check the login in the Grohe app and enter it again in the settings.',
				de: 'Grohe lehnt die E-Mail-Adresse oder das Passwort ab. Bitte die Anmeldung in der Grohe-App prüfen und in den Einstellungen neu eintragen.',
			},
		});
	}
	if (status.rateLimited) {
		findings.push({
			check: 'rateLimited',
			severity: 'warning',
			lens: 'running',
			title: { en: 'Grohe limits the requests', de: 'Grohe begrenzt die Abfragen' },
			message: {
				en: `Grohe answers the polls with HTTP ${status.rateLimited}, usually because of too many requests. The adapter polls less often until Grohe answers again. If this happens often, increase the poll interval.`,
				de: `Grohe beantwortet die Abfragen mit HTTP ${status.rateLimited}, meist wegen zu vieler Anfragen. Der Adapter fragt seltener ab, bis Grohe wieder antwortet. Kommt das oft vor, bitte das Abfrageintervall erhöhen.`,
			},
		});
	}
	if (status.rawStatesStopped) {
		findings.push({
			check: 'rawStatesStopped',
			severity: 'warning',
			lens: 'config',
			title: { en: 'Polling stopped by the raw states mode', de: 'Abfrage durch den Rohdaten-Modus angehalten' },
			message: {
				en: 'The raw states mode is on: the adapter stopped polling after 3 polls and the values are no longer updated. Turn it off in the settings when the dump is done.',
				de: 'Der Rohdaten-Modus ist an: Der Adapter hat nach 3 Abfragen aufgehört und die Werte werden nicht mehr aktualisiert. Bitte den Modus in den Einstellungen ausschalten, wenn der Dump fertig ist.',
			},
		});
	}
	for (const name of status.updatesAvailable || []) {
		findings.push({
			check: 'updateAvailable',
			severity: 'info',
			lens: 'devices',
			subject: String(name).slice(0, 200),
			title: { en: 'Grohe appliances with a firmware update', de: 'Grohe-Geräte mit Firmware-Update' },
			message: {
				en: `Grohe offers a firmware update for "${name}". Install it in the Grohe app.`,
				de: `Für „${name}“ gibt es ein Firmware-Update von Grohe. Bitte in der Grohe-App installieren.`,
			},
		});
	}
	return findings;
}

module.exports = { COMMAND, collectHealth };
