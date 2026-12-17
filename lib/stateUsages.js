'use strict';

/**
 * Answer to the message `getStateUsages` (admin >= 8.3.28, objects tab "Used in"; common.supportedMessages.stateUsages)
 * and to the collector `lib/stateUsagesCollector.js` while the instance does not run.
 *
 * The only foreign state the settings name is the `message` state of the Synology Chat instance that the
 * notifications are written to. The instance's own states are not reported.
 *
 * See https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterstateusages.md
 */

const COMMAND = 'getStateUsages';

const TEXTS = {
	en: { notifications: 'Notifications', synochat: 'Synology Chat' },
	de: { notifications: 'Benachrichtigungen', synochat: 'Synology Chat' },
};

/**
 * @param {unknown} message the request of admin or js-controller ({ ids?, lang? })
 * @returns {{ ids?: string[], lang: string }} the request; an invalid message asks for everything
 */
function toRequest(message) {
	const msg = message && typeof message === 'object' ? Object(message) : {};
	const out = { lang: typeof msg.lang === 'string' && msg.lang ? msg.lang : 'en' };
	if (Array.isArray(msg.ids)) {
		out.ids = msg.ids.filter(id => typeof id === 'string' && id !== '');
	}
	return out;
}

/**
 * The state usages of an instance, from its settings.
 *
 * @param {string} namespace instance, e.g. grohe-smarthome.0
 * @param {Record<string, unknown> | undefined} config the settings (`native` of the instance object)
 * @param {unknown} message the request ({ ids?, lang? })
 * @returns {{ version: 1, usages: { id: string, access: string[], where: string[], link: string, active?: boolean }[] }}
 *   the answer, in the shape of `ioBroker.StateUsagesAnswer` (js-controller >= 8.0.1)
 */
function collectStateUsages(namespace, config, message) {
	const request = toRequest(message);
	const t = TEXTS[request.lang] || TEXTS.en;
	const cfg = config || {};
	const usages = [];

	const instance = String(cfg.notifyInstanceSynochat || '').trim();
	const channel = String(cfg.notifyChannelSynochat || '').trim();
	if (cfg.notifyUseSynochat && instance && channel) {
		const id = `${instance}.${channel}.message`;
		if (!request.ids || request.ids.includes(id)) {
			const usage = {
				id,
				access: ['write'],
				where: [t.notifications, t.synochat],
				link: `#tab-instances/config/system.adapter.${namespace}/notifications`,
			};
			if (!cfg.notifyEnabled) {
				usage.active = false;
			}
			usages.push(usage);
		}
	}
	return { version: 1, usages };
}

module.exports = { COMMAND, collectStateUsages, toRequest };
