# Older changes
## 0.8.2 (2026-12-10)
* (patricknitsch) New state `status.unreachable` (role `indicator.maintenance.unreach`) for vis and iot, the inverse of `status.online` (refers to #148)

## 0.8.1 (2026-12-04)
* (patricknitsch) Web component: the info dialog uses the width of the dialog (two columns)
* (patricknitsch) Device Manager and web component: small cards as in the Shelly adapter, every function under its own icon with a small dialog, compact info view
* (patricknitsch) Agents (MCP, e.g. pi-agent) can ask the adapter for help: it describes its states and controls
* (patricknitsch) Fix repository checker warnings W5042 and W8905: build script moved to `scripts/`, Dependabot also covers `src-webcomponents/`

## 0.8.0 (2026-11-19)
* (patricknitsch) Web component `iob-grohe-device-card` (ioBroker web-components): Grohe Sense, Sense Guard and Blue as a card in the look of the Device Manager, with an Info tab and a Controls tab, usable in devices, vis-2, admin and other hosts
* (patricknitsch) Web component: info button with general appliance information (IDs, notification details, consumption averages, pressure measurement, Blue maintenance and operating data)
* (patricknitsch) Update Dependencies

## 0.7.2 (2026-10-29)
* (patricknitsch) Adapter no longer stays idle when the login fails on startup (e.g. no network at boot) – it retries with the regular backoff
* (patricknitsch) Log in again with email/password when Grohe rejects the refresh token during runtime, instead of failing until a restart
* (patricknitsch) Store renewed refresh tokens during runtime
* (patricknitsch) Sense Guard: total water consumption is stored persistently (`consumption.totalWaterConsumptionSync`) – the history is fetched only once in calendar-year chunks, afterwards only the recent months once per day
* (patricknitsch) Sense Guard: total water consumption keeps its last value when the Grohe API fails

## 0.7.1 (2026-10-09)
* (patricknitsch) Add Node.js 26 in test-and-release.yml
* (patricknitsch) Update Dependencies
* (patricknitsch) Sense Guard: config updates (sprinkler, withdrawal limit) send only the changed keys via PUT – no more extra `/details` request before writing
* (patricknitsch) Sense Guard: sprinkler and withdrawal limit states are updated from the API response after saving
* (patricknitsch) Sense Guard: config is synced from the dashboard data on every poll instead of every 10th poll
* (patricknitsch) Sense Guard: new state `controls.sprinkler.pending` shows unsaved sprinkler changes; unsaved changes are no longer overwritten by polling
* (patricknitsch) Device Manager: show sprinkler save status (saved / unsaved changes)
* (patricknitsch) Sense Guard: withdrawal limit is sent 3 s after the last change instead of on every keystroke
* (patricknitsch) Sense Guard: fix withdrawal limit and sprinkler values being reset by outdated config from the API right after writing
* (patricknitsch) Fix total water consumption using the UTC date instead of the local date (wrong day shortly after midnight)

## 0.7.0 (2026-08-05)
* (patricknitsch) Isolate per-appliance errors during polling so one broken device doesn't abort the whole poll cycle
* (patricknitsch) Add app-matching remaining filter sensor for Grohe Blue (`remainingFilterApp`)

## 0.6.0 (2026-06-05)
* (copilot) Fixes Repo Checker
* (copilot) Change Raw-States to Bump Funktion for Debugging(see Doc.)
* (copilot) Fixes Problems Error 404
* (copilot) New functions for Grohe with Snooze, Withdrawal and Sprinkler
* (copilot) Extend Documentation

## 0.5.4 (2026-05-23)
* (copilot) Add latest Message for Notifications
* (copilot) Add Icons in Notifications

## 0.5.3 (2026-05-21)
* (copilot) Modify notification manager to work with instances
* (copilot) Update Dependencies

## 0.5.2 (2026-05-14)
* (patricknitsch) Fix Header when Device offline
* (patricknitsch) Add Icon and Online State on each Device
* (patricknitsch) Update Readme and Doc

## 0.5.1 (2026-05-09)
* (patricknitsch) Update Admin Dependency >= 7.6.23 for Device Manager
* Important Note: From 0.4.0 to 0.5.X the Sensor Overview is removed but visible. Thats a Bug from js-controller and should be fixed with 7.1.3

## 0.5.0 (2026-05-08)
* (copilot) Integrate Adapter in ioBroker Device Manager
* (copilot) Remove tab

## 0.4.0 (2026-05-05)
* (copilot) Add Notification Manager

## 0.3.4 (2026-05-03)
* (copilot) Adapter requires node.js >= 22 now
* (copilot) Update Dependencies

## 0.3.3 (2026-03-25)

* (patricknitsch) Clamp tapAmount between 50 and 2000 ml.

## 0.3.2 (2026-03-21)

* (copilot) Update Admin Tap for Blue systems
* (patricknitsch) Fix Isues from RepoChecker

## 0.3.1 (2026-03-18)
* (claude/patricknitsch) Fix admin tab controls not triggered after confirmation – replace native `confirm()` with custom modal dialog (works inside ioBroker iframe)
* (claude/patricknitsch) Fix 4 wrong state IDs in admin tab (Close Valve, Pressure Measurement, Reset CO₂, Reset Filter)

## 0.3.0 (2026-03-18)

* (claude/patricknitsch) Add card-based device overview tab with controls
* (claude/patricknitsch) Add Valve, Pressure Measurement and Dispense controls in admin tab
* (claude/patricknitsch) Disable controls when device is offline
* (claude/patricknitsch) Adjust color scheme in admin tab (white/black based on light/dark mode)
* (patricknitsch) Update Packages

## 0.2.6 (2026-03-11)

* (claude/patricknitsch) Fix measurement "Filter" for Blue Systems
* (claude/patricknitsch) Fix permanent dispense without Trigger

## 0.2.5 (2026-02-26)

* (patricknitsch) Update Admin Package

## 0.2.4 (2026-02-25)

* (patricknitsch) Fix Points for Latest Repo
* (patricknitsch) Update Packages

## 0.2.3 (2026-02-15)

* (claude) Fix no correct messages

## 0.2.2 (2026-02-12)
 * (claude) Fix Problem with jsonConfig and Interval

## 0.2.1 (2026-02-11)
* (patricknitsch) Change Log for measurement

## 0.2.0 (2026-02-10)

* (claude) Extend Error Handling for noon and midnight

## 0.1.7 (2026-02-09)

* (patricknitsch) Update Error Handling
* (patricknitsch) Update Readme

## 0.1.6 (2026-02-09)

* (patricknitsch) Changed Loglevel
* (claude) Update Error Handling -> increase Try-Timeouts

## 0.1.5 (2026-02-09)

* (patricknitsch) Update Dependencies

## 0.1.4 (2026-02-09)

* (claude) Fix wrong value for Grohe Blue remainingFilter
* (claude) Update Readme

## 0.1.3 (2026-02-08)

* (claude) Fix null of Total Consumption
* (claude) Update Readme

## 0.1.2 (2026-02-07)

* (patricknitsch) Update Readme and Translations

## 0.1.1 (2026-02-07) 
* (claude) Rate limiting awareness (HTTP 403 handling)
* (claude) Immediate state readback after commands
* (claude) Optimized polling with tiered API call frequency

## 0.1.0 (2026-02-07)
* (patricknitsch) initial release
* (claude) OAuth login via Grohe Keycloak with automatic token refresh
* (claude) Support for Sense, Sense Guard, Blue Home, Blue Professional
* (claude) Encrypted refresh token storage
* (claude) Optional raw measurement data states
* (claude) i18n support (EN/DE) for admin UI

[Older changelogs can be found there](CHANGELOG_OLD.md)
