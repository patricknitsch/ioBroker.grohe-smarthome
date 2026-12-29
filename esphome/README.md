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
| `standalone` | WiFi module disconnected | no | yes |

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

`standalone`: like `bridge`, but without the WiFi module, so GPIO25 / GPIO26 are unused.

## How the bridge works

- All data is passed on unchanged in both directions, including unknown data.
- Own commands wait until both lines were quiet for 100 ms, and are sent one at a time.
- The confirmation (ACK) of an own command is not passed on to the WiFi module, which never sent it.
- A command that cannot be sent within 10 s is dropped, so the valve does not move unexpectedly later.
- Without a running ESP32 the device has no cloud connection: ESP32 updates and restarts interrupt it.

## Testing step by step

1. Use `listen` without any ESP32 TX pin connected. The device must stay online in the Grohe app.
   Switch the valve in the app: the log shows the commands as `WiFi module -> MCU: …`.
   If it does not, the cause is not the TX line (check ground, signal level and power supply).
2. Use `bridge` and do not press any button. The app must still show and control the device.
3. Switch the valve in the app and check that the log shows both directions.
4. Only then use the buttons. The log shows `Command confirmed` or `Command not confirmed by the MCU`.

## Open questions

- Payload byte 12 of the status frame is read as snooze (pause), but it was `01` in all captured app
  commands, all of them with an active pause. It is not known whether valve commands also work with `00`.
  Compare the app commands of step 1 with and without an active pause.
- The encoding of the pause duration has not been verified.

## Tests

```bash
g++ -std=c++17 -Wall -Wextra -o /tmp/link_test esphome/tests/link_test.cpp && /tmp/link_test
```
