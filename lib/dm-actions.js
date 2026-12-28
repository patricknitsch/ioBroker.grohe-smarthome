'use strict';

/**
 * Functions of the Device Manager cards: one icon per function (as in the Shelly adapter), each with its
 * own small dialog or confirmation. They write the same controls.* states as scripts do, so main.js
 * handles them as usual (values with ack true, the trigger last with ack false).
 */

/**
 * @typedef {import('@iobroker/dm-utils').ActionContext} ActionContext
 * @typedef {import('@iobroker/dm-utils').JsonFormSchema['items'][string]} DialogItem item of a dialog
 * @typedef {NonNullable<Parameters<ActionContext['showForm']>[1]>['buttons']} DialogButtons buttons of a dialog
 * @typedef {{ refresh: 'none' | 'devices' }} ActionResult what the Device Manager reloads
 * @typedef {{ id: string, icon: string, description: ioBroker.StringOrTranslated,
 *   handler: (deviceId: string, context: ActionContext) => Promise<ActionResult> }} CardAction function of a card
 */

/** Material Design icon paths, the same pictures as the web component (src-webcomponents/icons.js) */
const PATHS = {
	drop: 'M12 2c-5.33 4.55-8 8.48-8 11.8 0 4.98 3.8 8.2 8 8.2s8-3.22 8-8.2c0-3.32-2.67-7.25-8-11.8z',
	block: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9C4.63 15.55 4 13.85 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1C19.37 8.45 20 10.15 20 12c0 4.42-3.58 8-8 8z',
	gauge: 'M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z',
	snooze: 'M7.88 3.39L6.6 1.86 2 5.71l1.29 1.53 4.59-3.85zM22 5.72l-4.6-3.86-1.29 1.53 4.6 3.86L22 5.72zM12 4c-4.97 0-9 4.03-9 9s4.02 9 9 9c4.97 0 9-4.03 9-9s-4.03-9-9-9zm0 16c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7zm-3-9h3.63L9 15.2V17h6v-2h-3.63L15 10.8V9H9v2z',
	limit: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 10H7v-2h10v2z',
	schedule:
		'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z',
	bubbles:
		'M7.2 11.2a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 1 0 0-6.4zM14.8 16a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM15.2 4a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 1 0 0-9.6z',
	filter: 'M4.25 5.61C6.27 8.2 10 13 10 13v6c0 .55.45 1 1 1h2c.55 0 1-.45 1-1v-6s3.72-4.8 5.74-7.39c.51-.66.04-1.61-.79-1.61H5.04c-.83 0-1.3.95-.79 1.61z',
};

/** Colour of the icons (the blue of the status icons) */
const ICON_COLOR = '#2196f3';
/** Colour of the valve icon while the valve is closed (the orange of the warning status icon) */
const WARN_COLOR = '#ff9800';
/** How long the valve function waits for the new valve state before it reloads the cards */
const VALVE_WAIT_MS = 15000;
const VALVE_POLL_MS = 1000;

const DAYS = [
	['Monday', { en: 'Mon', de: 'Mo' }],
	['Tuesday', { en: 'Tue', de: 'Di' }],
	['Wednesday', { en: 'Wed', de: 'Mi' }],
	['Thursday', { en: 'Thu', de: 'Do' }],
	['Friday', { en: 'Fri', de: 'Fr' }],
	['Saturday', { en: 'Sat', de: 'Sa' }],
	['Sunday', { en: 'Sun', de: 'So' }],
];

/**
 * Nothing on the card needs a reload: the states update it
 *
 * @type {ActionResult}
 */
const NONE = { refresh: 'none' };
/**
 * The cards are reloaded, e.g. for the icon of the valve
 *
 * @type {ActionResult}
 */
const RELOAD = { refresh: 'devices' };

/**
 * SVG icon as data URI.
 *
 * @param {keyof typeof PATHS} name icon name
 * @param {string} [color] fill colour, the blue of the icons if missing
 * @returns {string} data URI
 */
function icon(name, color = ICON_COLOR) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${color}" d="${PATHS[name]}"/></svg>`;
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

/**
 * Coloured bar above a part of a dialog.
 *
 * @param {ioBroker.StringOrTranslated} text bar text
 * @returns {DialogItem} header item
 */
function bar(text) {
	return { type: 'header', text, size: 6, newLine: true, xs: 12, sm: 12 };
}

/**
 * Apply button of a dialog with its own text.
 *
 * @param {ioBroker.StringOrTranslated} label button text
 * @returns {DialogButtons} buttons of the dialog
 */
function buttons(label) {
	return [{ type: 'apply', label, variant: 'contained', color: 'primary' }, 'cancel'];
}

/**
 * A number within limits, or the fallback.
 *
 * @param {unknown} val value of the dialog
 * @param {number} min minimum
 * @param {number} max maximum
 * @param {number} def fallback
 * @returns {number} number
 */
function clampNum(val, min, max, def) {
	const n = Math.round(Number(val));
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

/** Card functions of the Grohe appliances. */
class GroheDeviceActions {
	/**
	 * @param {Pick<ioBroker.Adapter, 'getStateAsync' | 'setStateAsync' | 'setTimeout'>} adapter the adapter (getStateAsync, setStateAsync, setTimeout)
	 */
	constructor(adapter) {
		this.adapter = adapter;
	}

	/**
	 * The functions of an appliance type as Device Manager actions.
	 *
	 * @param {string} type appliance type
	 * @param {{valveClosed?: boolean}} [state] state shown by an icon: the valve of the Sense Guard
	 * @returns {CardAction[]} actions
	 */
	forType(type, state = {}) {
		const action = (id, iconData, description, fn) => ({
			id,
			icon: iconData,
			description,
			handler: (deviceId, context) => this._run(deviceId, context, fn),
		});
		if (type === 'SENSE_GUARD') {
			return [
				state.valveClosed
					? action(
							'valve',
							icon('block', WARN_COLOR),
							{ en: 'Valve (closed)', de: 'Ventil (geschlossen)' },
							this._valve,
						)
					: action('valve', icon('drop'), { en: 'Valve', de: 'Ventil' }, this._valve),
				action('pipeCheck', icon('gauge'), { en: 'Pipe check', de: 'Leitungscheck' }, this._pipeCheck),
				action('snooze', icon('snooze'), { en: 'Snooze', de: 'Snooze' }, this._snooze),
				action('withdrawalLimit', icon('limit'), { en: 'Water limit', de: 'Entnahmelimit' }, this._limit),
				action(
					'sprinkler',
					icon('schedule'),
					{ en: 'Sprinkler mode', de: 'Bewässerungsmodus' },
					this._sprinkler,
				),
			];
		}
		if (type === 'BLUE_HOME' || type === 'BLUE_PROFESSIONAL') {
			return [
				action('dispense', icon('drop'), { en: 'Dispense', de: 'Zapfen' }, this._dispense),
				action('resetCo2', icon('bubbles'), { en: 'Reset CO₂', de: 'CO₂ zurücksetzen' }, this._resetCo2),
				action(
					'resetFilter',
					icon('filter'),
					{ en: 'Reset filter', de: 'Filter zurücksetzen' },
					this._resetFilter,
				),
			];
		}
		return [];
	}

	/**
	 * Runs a function after checking that the appliance is online; the cloud cannot reach it otherwise.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context
	 * @param {(id: string, context: ActionContext) => Promise<ActionResult | void>} fn function
	 * @returns {Promise<ActionResult>} what the Device Manager reloads: nothing, unless the function says so
	 */
	async _run(id, context, fn) {
		if ((await this._val(id, 'status.online')) !== true) {
			await context.showMessage({
				en: 'The appliance is offline.',
				de: 'Das Gerät ist offline.',
			});
			return NONE;
		}
		return (await fn.call(this, id, context)) || NONE;
	}

	/**
	 * @param {string} id appliance id
	 * @param {string} suffix state below the appliance
	 * @returns {Promise<ioBroker.StateValue | undefined>} value or undefined
	 */
	async _val(id, suffix) {
		const st = await this.adapter.getStateAsync(`${id}.${suffix}`);
		return st ? st.val : undefined;
	}

	/**
	 * @param {string} id appliance id
	 * @param {string} suffix state below the appliance
	 * @param {ioBroker.StateValue} val value
	 * @param {boolean} ack true: only stored, false: the adapter acts on it
	 */
	async _set(id, suffix, val, ack) {
		await this.adapter.setStateAsync(`${id}.${suffix}`, { val, ack });
	}

	/**
	 * Opens or closes the valve, after a confirmation. Then waits for the adapter to read the new valve state
	 * back and reloads the cards, so the icon shows it.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 * @returns {Promise<ActionResult | void>} reload of the cards after a command
	 */
	async _valve(id, context) {
		const closed = (await this._val(id, 'valveOpen')) === false;
		const ok = await context.showConfirmation(
			closed
				? { en: 'The valve is closed. Open it?', de: 'Das Ventil ist geschlossen. Öffnen?' }
				: {
						en: 'The valve is open. Close it? The water stops in the whole house.',
						de: 'Das Ventil ist offen. Schließen? Das Wasser stoppt im ganzen Haus.',
					},
		);
		if (!ok) {
			return;
		}
		await this._set(id, closed ? 'controls.valveOpen' : 'controls.valveClose', true, false);
		for (let waited = 0; waited < VALVE_WAIT_MS; waited += VALVE_POLL_MS) {
			await new Promise(resolve => this.adapter.setTimeout(() => resolve(undefined), VALVE_POLL_MS));
			if ((await this._val(id, 'valveOpen')) === closed) {
				break;
			}
		}
		return RELOAD;
	}

	/**
	 * Starts the pipe check; the appliance runs it only with the valve closed.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _pipeCheck(id, context) {
		if ((await this._val(id, 'valveOpen')) !== false) {
			await context.showMessage({
				en: 'Close the valve first: the pipe check only runs with the valve closed.',
				de: 'Erst das Ventil schließen: Der Leitungscheck läuft nur bei geschlossenem Ventil.',
			});
			return;
		}
		if (await context.showConfirmation({ en: 'Start the pipe check?', de: 'Leitungscheck starten?' })) {
			await this._set(id, 'controls.startPressureMeasurement', true, false);
		}
	}

	/**
	 * Starts snooze for a duration, or stops a running one.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _snooze(id, context) {
		const title = { en: 'Snooze', de: 'Snooze' };
		if ((await this._val(id, 'controls.snooze.active')) === true) {
			const stop = await context.showForm(
				{
					type: 'panel',
					items: {
						_bar: bar({ en: 'Snooze is active', de: 'Snooze ist aktiv' }),
						_text: {
							type: 'staticText',
							text: { en: 'Alarms are silenced.', de: 'Alarme sind stummgeschaltet.' },
							newLine: true,
							xs: 12,
						},
					},
				},
				{ title, buttons: buttons({ en: 'Stop', de: 'Stop' }), ignoreApplyDisabled: true, maxWidth: 'xs' },
			);
			if (stop) {
				await this._set(id, 'controls.snooze.stop', true, false);
			}
			return;
		}
		const duration = clampNum(await this._val(id, 'controls.snooze.duration'), 1, 240, 5);
		const result = await context.showForm(
			{
				type: 'panel',
				items: {
					_bar: bar({ en: 'Silence alarms', de: 'Alarme stummschalten' }),
					duration: {
						type: 'number',
						label: { en: 'Duration', de: 'Dauer' },
						min: 1,
						max: 240,
						unit: 'min',
						newLine: true,
						xs: 12,
					},
				},
			},
			{
				data: { duration },
				title,
				buttons: buttons({ en: 'Start', de: 'Start' }),
				ignoreApplyDisabled: true,
				maxWidth: 'xs',
			},
		);
		if (result) {
			await this._set(id, 'controls.snooze.duration', clampNum(result.duration, 1, 240, duration), true);
			await this._set(id, 'controls.snooze.start', true, false);
		}
	}

	/**
	 * Changes the withdrawal amount limit.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _limit(id, context) {
		const limit = clampNum(await this._val(id, 'controls.withdrawalAmountLimit'), 0, 2000, 300);
		const result = await context.showForm(
			{
				type: 'panel',
				items: {
					_bar: bar({ en: 'Withdrawal amount limit', de: 'Entnahmelimit' }),
					limit: {
						type: 'number',
						label: { en: 'Amount', de: 'Menge' },
						min: 0,
						max: 2000,
						unit: 'l',
						newLine: true,
						xs: 12,
					},
				},
			},
			{
				data: { limit },
				title: { en: 'Water limit', de: 'Entnahmelimit' },
				buttons: buttons({ en: 'Save', de: 'Speichern' }),
				maxWidth: 'xs',
			},
		);
		if (result) {
			await this._set(id, 'controls.withdrawalAmountLimit', clampNum(result.limit, 0, 2000, limit), false);
		}
	}

	/**
	 * Edits the sprinkler schedule and saves it in one call.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _sprinkler(id, context) {
		const base = 'controls.sprinkler';
		const data = {
			startHour: clampNum(await this._val(id, `${base}.startHour`), 0, 23, 0),
			startMinute: clampNum(await this._val(id, `${base}.startMinute`), 0, 59, 0),
			stopHour: clampNum(await this._val(id, `${base}.stopHour`), 0, 23, 23),
			stopMinute: clampNum(await this._val(id, `${base}.stopMinute`), 0, 59, 59),
		};
		for (const [day] of DAYS) {
			data[`active${day}`] = (await this._val(id, `${base}.active${day}`)) === true;
		}
		/**
		 * @param {ioBroker.StringOrTranslated} label label
		 * @param {number} max maximum
		 * @param {string} unit unit
		 * @param {boolean} newLine starts a new row
		 * @returns {DialogItem} number input
		 */
		const num = (label, max, unit, newLine) => ({ type: 'number', label, min: 0, max, unit, newLine, xs: 6 });
		/** @type {Record<string, DialogItem>} */
		const items = {
			_barStart: bar({ en: 'Start', de: 'Start' }),
			startHour: num({ en: 'Hour', de: 'Stunde' }, 23, 'h', true),
			startMinute: num({ en: 'Minute', de: 'Minute' }, 59, 'min', false),
			_barStop: bar({ en: 'Stop', de: 'Stop' }),
			stopHour: num({ en: 'Hour', de: 'Stunde' }, 23, 'h', true),
			stopMinute: num({ en: 'Minute', de: 'Minute' }, 59, 'min', false),
			_barDays: bar({ en: 'Days', de: 'Tage' }),
		};
		DAYS.forEach(([day, label], i) => {
			// four per row on a phone and on a desktop: short names never overlap
			items[`active${day}`] = { type: 'checkbox', label, newLine: i % 4 === 0, xs: 3 };
		});
		const result = await context.showForm(
			{ type: 'panel', items },
			{
				data,
				title: { en: 'Sprinkler mode', de: 'Bewässerungsmodus' },
				buttons: buttons({ en: 'Save', de: 'Speichern' }),
				ignoreApplyDisabled: true,
				maxWidth: 'xs',
			},
		);
		if (!result) {
			return;
		}
		await this._set(id, `${base}.startHour`, clampNum(result.startHour, 0, 23, data.startHour), true);
		await this._set(id, `${base}.startMinute`, clampNum(result.startMinute, 0, 59, data.startMinute), true);
		await this._set(id, `${base}.stopHour`, clampNum(result.stopHour, 0, 23, data.stopHour), true);
		await this._set(id, `${base}.stopMinute`, clampNum(result.stopMinute, 0, 59, data.stopMinute), true);
		for (const [day] of DAYS) {
			await this._set(id, `${base}.active${day}`, result[`active${day}`] === true, true);
		}
		await this._set(id, `${base}.save`, true, false);
	}

	/**
	 * Dispenses water of a type and amount.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _dispense(id, context) {
		const tapType = clampNum(await this._val(id, 'controls.tapType'), 1, 3, 1);
		const tapAmount = clampNum(await this._val(id, 'controls.tapAmount'), 50, 2000, 250);
		const result = await context.showForm(
			{
				type: 'panel',
				items: {
					_bar: bar({ en: 'Dispense water', de: 'Wasser zapfen' }),
					tapType: {
						type: 'select',
						label: { en: 'Type', de: 'Art' },
						options: [
							{ value: 1, label: { en: 'Still', de: 'Still' } },
							{ value: 2, label: { en: 'Medium', de: 'Medium' } },
							{ value: 3, label: { en: 'Carbonated', de: 'Sprudel' } },
						],
						newLine: true,
						xs: 6,
					},
					tapAmount: {
						type: 'number',
						label: { en: 'Amount', de: 'Menge' },
						min: 50,
						max: 2000,
						step: 50,
						unit: 'ml',
						xs: 6,
					},
				},
			},
			{
				data: { tapType, tapAmount },
				title: { en: 'Dispense', de: 'Zapfen' },
				buttons: buttons({ en: 'Dispense', de: 'Zapfen' }),
				ignoreApplyDisabled: true,
				maxWidth: 'xs',
			},
		);
		if (result) {
			await this._set(id, 'controls.tapType', clampNum(result.tapType, 1, 3, tapType), true);
			await this._set(id, 'controls.tapAmount', clampNum(result.tapAmount, 50, 2000, tapAmount), true);
			await this._set(id, 'controls.dispenseTrigger', true, false);
		}
	}

	/**
	 * Resets the CO₂ counter after a new bottle.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _resetCo2(id, context) {
		if (
			await context.showConfirmation({
				en: 'Reset the CO₂ counter? Only after putting in a new CO₂ bottle.',
				de: 'CO₂-Zähler zurücksetzen? Nur nach dem Einsetzen einer neuen CO₂-Flasche.',
			})
		) {
			await this._set(id, 'controls.resetCo2', true, false);
		}
	}

	/**
	 * Resets the filter counter after a new filter.
	 *
	 * @param {string} id appliance id
	 * @param {ActionContext} context action context of the Device Manager
	 */
	async _resetFilter(id, context) {
		if (
			await context.showConfirmation({
				en: 'Reset the filter counter? Only after putting in a new filter.',
				de: 'Filterzähler zurücksetzen? Nur nach dem Einsetzen eines neuen Filters.',
			})
		) {
			await this._set(id, 'controls.resetFilter', true, false);
		}
	}
}

module.exports = { GroheDeviceActions };
