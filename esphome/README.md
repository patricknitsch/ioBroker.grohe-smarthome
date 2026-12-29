# ESPHome component for the Grohe Sense Guard (experimental)

Reads (and optionally controls) a Sense Guard locally with an ESP32 on the UART between its
controller (MCU) and its WiFi module (WT-8266-S1). It is independent of the ioBroker adapter and not
part of the npm package.

> **At your own risk.** The protocol is reverse engineered, the device has to be opened, and the valve
> protects your home against water damage. Disconnect the power before working on it, and measure the
> signal level first: the ESP32 tolerates 3.3 V only.

## Modes

| `mode` | Wiring | Grohe cloud / app | Local control |
|---|---|---|---|
| `listen` (default) | ESP32 RX in parallel to the WiFi module | works | no |
| `bridge` | ESP32 between MCU and WiFi module, both lines cut | intended to keep working | yes |

`listen`: `grohe_tap.yaml`, `bridge`: `grohe_bridge.yaml`. Both include `grohe_base.yaml`.

## Do not connect ESP32 TX in parallel to the WiFi module

A UART has exactly one sender per line. An idle TX pin is not neutral, it actively drives the line high.
With ESP32 TX and WiFi module TX both on the RX of the MCU, one drives high while the other sends a low
bit. The MCU may then no longer understand the WiFi module, which would explain a device that goes
offline in the cloud or ignores commands as soon as TX is connected. This happens **even if the ESP32
sends nothing**. Two senders also interrupt each other's frames, and both answer the MCU.

The configuration is therefore rejected if `mode: listen` is used with a `tx_pin`.

## Wiring

`listen`

```text
MCU TX ──┬── URXD WiFi module
         └── GPIO16 ESP32
MCU RX ──┬── UTXD WiFi module
         └── GPIO26 ESP32          (optional, input only: shows the commands of the app)
GND ──────── GND ESP32             (no ESP32 TX pin connected)
```

Power the ESP32 from its own supply in every mode: its current peaks can make the 3.3 V of the
device drop and restart the WiFi module.

`bridge` – cut both lines between the MCU and the WiFi module

```text
MCU TX ───── GPIO16 ESP32 GPIO25 ───── URXD WiFi module
MCU RX ───── GPIO17 ESP32 GPIO26 ───── UTXD WiFi module
GND ──────── GND ESP32 (common ground of all three)
```

A pull-up of about 10 kΩ to 3.3 V on MCU RX and URXD keeps the lines idle while the ESP32 boots.

UTXD of the WiFi module also needs such a pull-up: an ESP8266 does not start if this pin is low during
power-up. In a test the device only started with the wire to UTXD removed; it could be connected afterwards.

## How the bridge works

- All data is passed on unchanged in both directions, including unknown data.
- Own commands wait until both lines were quiet for 700 ms, and are sent one at a time.
- The MCU answers a command with a report of the new state. The WiFi module receives this report too and
  acknowledges it, so the cloud should learn about local commands.
- A command that cannot be sent within 10 s is dropped, so the valve does not move unexpectedly later.
- Without a running ESP32 the device has no cloud connection: ESP32 updates and restarts interrupt it.

## Testing step by step

1. Use `listen` without any ESP32 TX pin connected. The device must stay online in the Grohe app.
   If it does not, check ground, signal level, power supply and the pull-up on UTXD.
   Switch the valve in the app: the log shows the commands as `WiFi module -> MCU: …`.
2. Use `bridge` and do not press any button. The app must still show and control the device.
3. Switch the valve in the app and check that the log shows both directions.
4. Only then use the buttons. The log shows `Command confirmed by the MCU` or `Command not confirmed by the MCU`.
5. Check that the app shows the new state after a local command, and still controls the valve afterwards
   (see "Open questions").

## Protocol

Measured on both lines at the same time. Frame: `FE FE FE FE 68 <address, 6 bytes> 68 1F <length> 00 00
<length> 0C 61 <type> <flags> <payload> <checksum> 16`. The checksum is the sum of all bytes from the first `68`.
The payload starts with `00 00 <number>`; numbers are big-endian.

| Direction | Flags | Payload bytes 5, 6 | Meaning |
|---|---|---|---|
| MCU → WiFi module | `20` | `00 07` | report with a running number |
| WiFi module → MCU | `21` | | acknowledges the report with the same type and number |
| WiFi module → MCU | `22` | `01 00` | command, number `00`; the MCU answers with a report of the same content |
| MCU → WiFi module | `00` | | request, e.g. type `06` (time) |
| WiFi module → MCU | `01` | | answer to a request |

| Type | Content |
|---|---|
| `01` | device information or event, not decoded |
| `02` | answer of the WiFi module with its MAC address |
| `03` | from the MCU: measurements, not decoded. From the WiFi module (flags `00`): last byte `01`, `02`, `03` while it connects |
| `04` | configuration. Bytes 71–72: withdrawal limit in litres, 62–63: the same limit × 37.5, 73–76 and 77–83: sprinkler times and days |
| `05` | status. Byte 7: valve, byte 12: counter, increased with every command |
| `06` | time: Unix timestamp (UTC) and time zone offset in minutes |

## Open questions

- Snooze (pause) and the pipe check: no command for them was seen on the line yet, so they are not supported.
  An earlier version mistook the counter in byte 12 for the snooze.
- Does the MCU ignore a command whose counter did not change? The WiFi module does not know the counter values of
  local commands, so its next command could repeat one.
- Pressure, temperature and flow in the reports of type `03`.
- Operation without the WiFi module: the ESP32 would have to announce the connection, answer the requests
  and acknowledge the reports.

## Tests

```bash
g++ -std=c++17 -Wall -Wextra -o /tmp/link_test esphome/tests/link_test.cpp && /tmp/link_test
```
