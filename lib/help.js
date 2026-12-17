'use strict';

/**
 * Answer to the message "help" (common.supportedMessages.help): what agents such as pi-agent (tool adapter_help)
 * need to know to read and control this instance through its states. It only reads.
 *
 * @param {string} namespace instance, e.g. grohe-smarthome.0
 * @param {{ pollInterval?: number|string }} [config] instance settings
 * @returns {{ help: string, commands: { command: string, write: boolean }[] }} answer of the message
 */
function getAdapterHelp(namespace, config = {}) {
	const interval = Math.max(60, Number(config.pollInterval) > 0 ? Number(config.pollInterval) : 300);
	return {
		commands: [
			{ command: 'help', write: false },
			{ command: 'getHealth', write: false },
			{ command: 'getStateUsages', write: false },
			{ command: 'getDevices', write: false },
		],
		help: `ioBroker.grohe-smarthome reads and controls Grohe Smarthome appliances (Sense, Sense Guard, Blue Home, Blue
Professional) through the Grohe Ondus cloud. There is no local connection: every value comes from the cloud and every
control goes to it.

Commands (sendTo ${namespace})
- help {}: this text; answer { help, commands }, commands lists { command, write } entries.
- getHealth {lang?}: what is wrong that only the adapter knows (login rejected, Grohe limits the requests, raw
  states mode stopped polling, firmware updates of appliances); answer [{ check, severity, title, message, ... }],
  empty when all is well. Admin asks it for the page "System health".
- getStateUsages {ids?, lang?}: foreign states the settings use (the Synology Chat state of the notifications);
  answer { version: 1, usages: [{ id, access, where, link }] }. Admin asks it for the objects tab.
- getDevices and the Device Manager messages (dm:*): for the settings, not for agents.
Read and control the appliances through the states below.

Finding an appliance
- Each appliance is a device object ${namespace}.<applianceId> (the Grohe appliance id). Its common.name is the
  name from the Grohe app with the type in brackets, e.g. "Kitchen (Blue Home)"; native.type is SENSE, SENSE_GUARD,
  BLUE_HOME or BLUE_PROFESSIONAL.
- ${namespace}.info.connection is true while the cloud answers. <applianceId>.status.online tells whether the
  appliance itself is online (status.unreachable is its inverse); status.updateAvailable and status.wifiQuality
  where the API reports them.
- The cloud is polled every ${interval} s (less often after errors), so values can be that old.
  lastMeasurement is the time of the last measurement.

Read-only states
- All appliances: notifications.latestMessage, latestTimestamp, latestCategory (0 advertisement, 10 information,
  20 warning, 30 alarm, 40 web URL), latestCategoryName, latestType.
- Sense (101): temperature (°C), humidity (%), battery (%).
- Sense Guard (103): temperature (water, °C), flowRate (l/min), pressure (bar), valveOpen (true = water flows).
  consumption.daily, averageDaily, averageMonthly, totalWaterConsumption, lastWaterConsumption (litres) and
  lastMaxFlowRate (l/min). pressureMeasurement.dropOfPressure (bar), isLeakage, leakageLevel, startTime (last pipe
  check, only once the cloud has one). controls.snooze.active, controls.sprinkler.pending.
- Blue Home / Professional (104 / 105): remainingCo2 and remainingFilter (%), remainingFilterApp (% as the Grohe app
  shows it, also limited to 360 days since the last filter change), remainingCo2Liters, remainingFilterLiters (l),
  dateCleaning, dateCo2Replacement, dateFilterReplacement, counters and running times (min).

Writable states (write with ack false; buttons with true, the adapter sets them back to false)
- Sense Guard valve: controls.valveClose closes the main water valve (water stops in the whole house),
  controls.valveOpen opens it. valveOpen shows the result right after the command.
- Sense Guard pipe check: controls.startPressureMeasurement. The appliance runs it only while the valve is closed
  and no water flows; the result appears in pressureMeasurement after a later poll.
- Sense Guard snooze (alarms silenced): set controls.snooze.duration (1-240 min), then controls.snooze.start;
  controls.snooze.stop ends it.
- Sense Guard controls.withdrawalAmountLimit (0-2000 l): sent 3 s after the last change; the state then holds the
  value the cloud confirmed.
- Sense Guard sprinkler schedule: controls.sprinkler.startHour, startMinute, stopHour, stopMinute and activeMonday
  ... activeSunday are only stored (sprinkler.pending becomes true); controls.sprinkler.save sends all of them.
- Blue: set controls.tapType (1 still, 2 medium, 3 carbonated) and controls.tapAmount (ml, 50-2000 in steps of
  50), then controls.dispenseTrigger dispenses that water. controls.resetCo2 and controls.resetFilter reset the
  counters after a new CO2 bottle or filter was put in.

How to act
- Match the appliance by common.name and check status.online before writing; the cloud does not reach an offline
  appliance.
- Closing the valve cuts the water of the house and dispensing pours water: do it only when the user asked for it.
  Reset CO2 or filter only after the user replaced it.
- Grohe answers too many requests with errors (HTTP 403/429): do not repeat a control in a loop. A failed control
  is logged as a warning or error and the state keeps its old value.
`,
	};
}

module.exports = { getAdapterHelp };
