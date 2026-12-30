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
| `inject` | as `listen`, plus a transistor on one line, which is cut and closed with a resistor | intended to keep working, also without the ESP32 | yes |
| `bridge` | ESP32 between MCU and WiFi module, both lines cut | intended to keep working, only while the ESP32 runs | yes |

`inject` and `bridge` have not been tested on real hardware yet.

`listen`: `grohe_tap.yaml`, `inject`: `grohe_inject.yaml`, `bridge`: `grohe_bridge.yaml`. They include files from
`grohe_components`.
Copy the file for the mode and the folder `grohe_components` next to your `secrets.yaml`.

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

`inject` – cut only the line from UTXD (pad 11) to MCU RX, and close it with 1 kΩ

```text
                 cut line
UTXD (pad 11) ──┬──[1 kΩ]──┬── MCU RX
                │          │
             Q2 gate    Q1 drain

Q1 (sends):  drain = MCU RX   source = GND   gate = GPIO17   10 kΩ from gate to GND
Q2 (reads):  gate = UTXD      source = GND   drain = GPIO26  10 kΩ from drain to 3.3 V of the ESP32

MCU TX / URXD (pad 9) ──[4.7 kΩ]── GPIO16     (line not cut)
GND ────────────────────────────── GND ESP32
```

- Q1, Q2: small N-channel MOSFETs that switch fully at 3.3 V, e.g. BSS138 or 2N7002. The 2N7000 is not
  guaranteed to do so.
- Q1 can only pull the line low, and the resistor limits the current if both send at once (about 3 mA).
- Without a running ESP32, the 10 kΩ keep Q1 off, and the WiFi module reaches the MCU through the 1 kΩ.
- Q2 does not load UTXD, so an ESP32 without power cannot keep the WiFi module from starting.
- `inverted: true` for GPIO17 is mandatory: otherwise Q1 is on while nothing is sent and blocks the WiFi module.

`bridge` – cut both lines between the MCU and the WiFi module

```text
MCU TX ───── GPIO16 ESP32 GPIO25 ───── URXD WiFi module
MCU RX ───── GPIO17 ESP32 GPIO26 ───── UTXD WiFi module
GND ──────── GND ESP32 (common ground of all three)
```

A pull-up of about 10 kΩ to 3.3 V on MCU RX and URXD keeps the lines idle while the ESP32 boots.

UTXD of the WiFi module may need such a pull-up as well: an ESP8266 does not start if this pin is low during
power-up. In one test the device only started with the wire to UTXD removed, in a later one it started with
the wire connected and without a pull-up.

## How `inject` works

- MCU and WiFi module stay connected, nothing is relayed.
- Own commands are sent, confirmed and dropped as in `bridge` (see below).
- A command of the WiFi module that starts within the few milliseconds of an own command is destroyed. Whether
  it is repeated is not known. This also applies to the command to close the valve when a Grohe Sense detects water.

## How the bridge works

- All data is passed on unchanged in both directions, including unknown data.
- Own commands wait until both lines were quiet for 700 ms, and are sent one at a time.
- The MCU answers a command with a report of the new state. The WiFi module receives this report too and
  acknowledges it, so the cloud should learn about local commands.
- A command that cannot be sent within 10 s is dropped, so the valve does not move unexpectedly later.
- Without a running ESP32 the device has no cloud connection: ESP32 updates and restarts interrupt it.
  `grohe_base.yaml` therefore disables the automatic restarts of ESPHome without WiFi or API client
  (`reboot_timeout: 0s`).
- The same applies to the protection by other devices: when a Grohe Sense detects water, the command to close
  the valve comes through the WiFi module, presumably from the cloud. It does not reach the MCU while the ESP32 is not running.

## Testing step by step

1. Use `listen` without any ESP32 TX pin connected. The device must stay online in the Grohe app.
   If it does not, check ground, signal level, power supply and the pull-up on UTXD.
   Switch the valve in the app: the log shows the commands as `WiFi module -> MCU: …`.
2. Build the circuit for `inject` and start the device **with the ESP32 switched off**. It must come online, and the
   app must control the valve. Only then continue with the ESP32 and `grohe_inject.yaml`.
   For `bridge`, start with the ESP32 running.
   Do not press any button yet. The app must still show and control the device.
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
| `01` | flags `00`: firmware and serial number as text. Flags `20`: measurement every 15 minutes. Bytes 11–14: time, 17–18: interval (900 s), 19–20: number of records, then 6 bytes each, oldest first: current flow in 0.1 l/min, pressure in 0.1 bar, temperature in 0.1 °C. A report that was not acknowledged is sent again with the next one, so that this contains two records |
| `02` | flags `00`: request for the network data, answered with the MAC address. Flags `20`: finished withdrawals, sent before the measurement if there were any, or earlier as soon as there are four. Bytes 7–8: number of records, then 22 bytes each: start and end (8 bytes each, local time), volume in 0.1 l (4 bytes), flow in 0.1 l/min, probably the peak (2 bytes) |
| `03` | from the MCU: not decoded, seen after a start with the time of the start in bytes 11–14. From the WiFi module (flags `00`): last byte `01`, `02`, `03` while it connects |
| `04` | configuration. Bytes 17–20 and 21–24: measurement and transmission interval (900 s each). The MCU did not answer commands with 300 or 400 s in both fields and reported 900 s afterwards, so the interval apparently cannot be changed. Bytes 71–72: withdrawal limit in litres, 62–63: the same limit × 37.5, 73–76 and 77–83: sprinkler times and days |
| `05` | status. Byte 7: valve, byte 12: counter of the app commands (0 to 4) |
| `06` | time: Unix timestamp (UTC) and time zone offset in minutes |

## Open questions

- Snooze (pause) was not seen on the line in five tests, started in the app or by the adapter, two of them for
  5 minutes and one of these with a withdrawal while it was active. Whether and how it reaches the MCU is not known.
- The pipe check needs a closed valve. Started in the app or by the adapter (`measure_now`), it arrives as "valve
  closed" with the next counter value. How the MCU tells it from a
  repeated close command, and where the result is, is not known.
- The counter does not always continue in order. The MCU accepted a command with an unchanged counter which
  changed the valve state.
- Content of the reports of type `03`.
- The automatic pipe check of the device: in one night without any withdrawal nothing but the measurements was
  seen on the line.
- Accuracy of the volumes: a test with about 1 l was reported as 0.9 l.
- Operation without the WiFi module: the ESP32 would have to announce the connection, answer the requests
  and acknowledge the reports.

## Tests

```bash
g++ -std=c++17 -Wall -Wextra -o /tmp/link_test esphome/tests/link_test.cpp && /tmp/link_test
```
