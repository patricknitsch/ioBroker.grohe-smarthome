# CLAUDE.md

Guidelines for working on **ioBroker.grohe-smarthome**, an ioBroker adapter for the Grohe Smarthome / Ondus cloud (Sense, Sense Guard, Blue Home, Blue Professional). Concepts follow the Home Assistant integration [ha-grohe_smarthome](https://github.com/Flo-Schilli/ha-grohe_smarthome). When porting from it, reference the HA version and file in comments and the PR.

## Project layout

| Path | Purpose |
|---|---|
| `main.js` | Adapter lifecycle (`onReady`, `onUnload`, `onStateChange`, `onMessage`), polling, state handling |
| `lib/auth.js` | OIDC/Keycloak login and token refresh |
| `lib/groheClient.js` | Grohe API client (authenticated requests, token renewal, endpoints) |
| `lib/httpClient.js` | Small HTTP client on Node's built-in `fetch` with axios-like responses and errors (`err.response.status`) |
| `lib/waterConsumptionTracker.js` | Persistent total water consumption of the Sense Guard |
| `lib/device-manager.js` | Device Manager UI (`@iobroker/dm-utils`) |
| `lib/dm-actions.js` | Functions of the Device Manager cards: one icon with its dialog / confirmation per function |
| `lib/notificationManager.js`, `lib/notificationMessages.js` | Push notifications and their localized texts |
| `lib/systemNotification.js` | Notifications of the ioBroker notification system (scope and categories in `io-package.json` → `notifications`) |
| `lib/commandError.js` | Interpretation of failed write commands (HTTP 408 of the valve, rate limits) |
| `lib/apiDump.js` | Raw API structure dump for diagnostics |
| `lib/web-components.js` | Backend of the web component: appliance list for its settings (`getDevices`) |
| `lib/help.js` | Answer to the message `help` for agents (MCP, pi-agent `adapter_help`) |
| `lib/health.js` | Answer to the message `getHealth` (admin system health): conditions only the adapter knows, from `this._health` in `main.js` |
| `lib/stateUsages.js`, `lib/stateUsagesCollector.js` | Answer to `getStateUsages` (admin objects tab "Used in") and the collector js-controller starts while the instance is stopped (`common.stateUsagesCollector`) |
| `src-webcomponents/` | Web component source (browser ESM); `npm run build` bundles it into `admin/webcomponents/` – commit the built bundle (also after updates of `@iobroker/web-components` or `esbuild`; `.github/workflows/rebuild-bundle.yml` does this on Dependabot PRs). `common.webComponents` lists plain manifest paths: devices 4.4 ignores the object short form, so don't run `iob-web-components sync-io-package` |
| `admin/webcomponents/*` | Web component manifest (hand-written), icon and built module |
| `admin/jsonConfig.json`, `admin/i18n/*.json` | Admin UI and its translations |
| `docs/en/README.md`, `docs/de/README.md` | User documentation |
| `esphome/` | Experimental ESPHome component (ESP32 on the UART of the Sense Guard), independent of the adapter and not in the npm package. `grohe_link.h` / `grohe_protocol.h` stay free of ESPHome includes; their tests are in `esphome/tests` (see `esphome/README.md`) |
| `README.md` | Overview and changelog |
| `io-package.json` | Adapter metadata, `news` (maintained by the release script) |

## Code structure

- **Modular:** keep `main.js` focused on the adapter lifecycle and wiring. New self-contained logic goes into its own module under `lib/`, e.g. API calls, calculations or state machines. Example: `lib/waterConsumptionTracker.js`.
- **Testable modules:** inject dependencies instead of reaching into the adapter. Pass the logger, fetch functions, load/save callbacks and the clock (`today`) in, so the logic can be unit-tested without ioBroker or network.
- **API access only through `GroheClient`.** It uses `lib/httpClient.js` (built-in `fetch`); don't add axios or call `fetch` directly from `main.js`.
- **Timers:** use `this.setTimeout` / `this.clearTimeout` from the adapter, never the global ones. Clear them in `onUnload`.
- **Dates:** use local dates (`_localDateStr`) for Grohe API date parameters, never `toISOString()`. Do date math on `YYYY-MM-DD` strings in UTC so DST can't shift a day.
- **Error handling:**
  - A failing appliance must not abort the poll of the others.
  - A failing optional request (consumption, pressure, …) must not break the core states.
  - Keep the last known value instead of writing 0 or empty values.
- **Rate limits:** Grohe answers too frequent requests with HTTP 403/429.
  - Every new request must fit the polling strategy (see "Polling Strategy" in the docs). Fetch slowly changing data only every n-th poll or once a day.
  - Never retry in tight loops.
- **Secrets:** never log tokens, passwords or full email addresses. Mask them like `_maskToken` / the email masking in `onReady`. The refresh token is stored encrypted in the state `auth.refreshToken`, never in the config, because writing the config restarts the adapter.
- **Style:**
  - Match the surrounding code: tabs, single quotes, JSDoc on methods.
  - Comments explain *why*, not *what*.
  - Code, comments, log messages and commit messages are in English.

## States and objects

- Create states through the helpers `_setNum`, `_setBool`, `_setStr`, `_ensureState`, `_ensureWritableBool` and `_ensureWritableNum`. Use proper ioBroker roles, e.g. `value.fill` for percentages, not `value.battery`.
- Writable states: react only to `ack: false` in `onStateChange`, and confirm with `ack: true`.
- Renaming or removing states breaks users' scripts and visualisations. Avoid it, or document it clearly in the changelog.

## Tests and checks

Run all of these before every commit or push. They must pass:

```bash
npm run lint      # Oxlint + Oxfmt (must be free of errors; `npm run format` for formatting)
npm test          # unit tests (*.test.js) + package tests
```

- `npm run check` (tsc) covers the code, the tests and the web component and must report no errors.
- Oxlint, Oxfmt and TypeScript 7 come with `@iobroker/ox-config` (configs: `oxlint.config.mts`, `oxfmt.config.mts`). Don't add `typescript`, ESLint or Prettier as own dependencies.
- TypeScript 7 reads JSDoc strictly: `{object}` has no properties (use the real type, e.g. `ioBroker.Adapter`), a constant needs `typeof` (`keyof typeof PATHS`), a class from `require` needs `InstanceType<typeof GroheDeviceActions>`.
- Every new module or bug fix gets unit tests. Put them next to the code as `lib/<module>.test.js` (mocha + chai). See `lib/groheClient.test.js` and `lib/waterConsumptionTracker.test.js`.
- Tests must not use the network or real credentials. Mock `client.request`, `client.http` or the injected callbacks.
- CI runs the unit tests through the script `test:unit` (the name the ioBroker test action looks for; it calls `test:js`). Don't remove it: the action skips missing scripts silently.
- Integration tests (`npm run test:integration`) run in CI on Node 22/24/26 for Linux, Windows and macOS.

### Definition of done

- Run the checks above yourself. Do not report success without running them, and report failures honestly.
- For bigger changes, also run the ioBroker repository checker in the project folder (needs network access):

```bash
npx @iobroker/repochecker https://github.com/patricknitsch/ioBroker.grohe-smarthome --local
```

## Documentation

Every user-visible change needs:

1. **Changelog entry in `README.md`** under the `### **WORK IN PROGRESS**` heading. If the heading doesn't exist yet, add it directly below the placeholder comment in the `## Changelog` section.
   - Format: `* (patricknitsch) <short description in English>`.
   - Don't edit released versions, and don't edit `io-package.json` `news` or the version numbers. The release script (`npm run release`) does that.
2. **Docs in both languages**, `docs/en/README.md` **and** `docs/de/README.md`. Keep them in sync:
   - new or changed states
   - polling strategy table
   - authentication
   - error handling
   - file list
3. **Translations:**
   - New admin texts go into all files under `admin/i18n/` (`npm run translate` helps).
   - New notification texts go into every language in `lib/notificationMessages.js`.

## ioBroker rules

ioBroker changes faster than your training data: where this file contradicts what you remember, this file wins. When you are not sure, read the linked documentation (see [References](#references)) instead of guessing. Keep this file up to date when the project structure changes.

### Never without an explicit request of the user

- Create a release, change the version, edit `common.news`, create git tags or publish to npm. npm versions cannot be reused.
- Rename the adapter or change `common.name`. The name cannot be changed after the first release.
- Add the adapter to the ioBroker repositories (latest/stable), post in the forum, or open or comment on issues. Pull requests follow [Git and pull requests](#git-and-pull-requests).
- Weaken checks to make them pass: no new `eslint-disable`, `@ts-ignore` or `any` casts, no skipped tests, no changes of the CI workflow as a workaround. Fix the cause. Existing ones stay unless the task is about them.
- Rewrite or reformat code that is not part of the task.
- Commit secrets: no API keys, passwords, tokens or personal data in code, tests, fixtures, logs or commits.

### Names and language

- The README is in English too. Other languages only come from the translation files.
- Minimum Node.js version is 22 (`engines` in `package.json`). Do not use APIs that are newer.
- Object IDs: use stable IDs (serial numbers, device IDs), not display names that the user can change. A dot separates hierarchy levels and must not appear inside a part. Clean IDs built from external data with `name.replace(this.FORBIDDEN_CHARS, '_')` and prefer `A-Za-z0-9-_`.

### io-package.json and package.json

- Keep `common.dependencies` (`js-controller`) and `common.globalDependencies` (`admin`) as `>=` versions. Never add `iobroker.js-controller` or `@iobroker/plugin-sentry` as npm dependencies.
- Every config option needs a default value in `native`. Passwords, tokens and API keys go into **both** `encryptedNative` and `protectedNative`; js-controller decrypts them into `this.config` automatically.
- Keep `common.connectionType`, `common.dataSource` and `common.tier` correct when the adapter changes.
- Validate against the [io-package.json schema](https://raw.githubusercontent.com/ioBroker/ioBroker.js-controller/master/schemas/io-package.json).

### Objects and states

- Structure: `device` > `channel` > `state`, `folder` for other grouping. Create the parent objects before their children. A state is always a leaf, never a parent.
- In new code, create objects with `setObjectNotExistsAsync()` and change parts of them with `extendObjectAsync()`. Do not use `setObject()` on existing objects: it overwrites what the user configured (custom settings, history, names). `createState()`, `createChannel()` and `createDevice()` are deprecated.
- Every state needs `common.name`, `common.type`, `common.role`, `common.read` and `common.write`, plus `unit`, `min`, `max` and `states` where they apply.
- Use the most specific [state role](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/stateroles.md), never the generic `state` when a specific role exists. `value.*`, `indicator.*` and `sensor.*` are read-only (`write: false`); `level.*` and `switch.*` are writable; `button` is write-only (`read: false`).
- `ack`: values from the device or service are written with `ack: true`. A change with `ack: false` is a command from the user or a script: react only to it, send the command, then write the confirmed value with `ack: true`. Never write commands with `ack: true`.
- Write a state only when its value changed, e.g. with `setStateChangedAsync()`.
- Keep `info.connection` (role `indicator.connected`, in `instanceObjects`) up to date.
- Delete the adapter's own objects that no longer exist on the device or service (`delObjectAsync(id, { recursive: true })`).
- See the [object schema](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/objectsschema.md) for all object types and their properties.

### Adapter code

- Talk to ioBroker only through the adapter object of `@iobroker/adapter-core`: no direct access to the databases or to the files of the ioBroker installation.
- `onUnload(callback)` must stop all timers, close all connections, sockets and servers, and call `callback()` in every case (`try`/`finally`). It must finish quickly.
- Never call `process.exit()`, use `this.terminate()`.
- Use `async`/`await`. No synchronous file or network I/O while the adapter runs. Handle every rejected promise: unhandled rejections crash the adapter.
- Logging: `info` only for important events (start, connected, disconnected), details with `debug`. An error message says what failed and what the user can do. Never log passwords or tokens, not even with `debug`. Do not repeat the same error in every polling cycle.
- Polling: never more often than the data changes, the interval comes from the config with a sensible minimum. Schedule the next poll with `this.setTimeout()` after the current one has finished, so requests cannot pile up. Back off on errors and respect the rate limits of the API.
- HTTP requests: new code uses the built-in `fetch()`. `GroheClient` stays on axios. Never use the deprecated `request` package.
- Files: store data in `utils.getAbsoluteInstanceDataDir(this)` or in the ioBroker file storage (`this.writeFileAsync()`). Never write into the adapter's own directory, it is replaced on every update.
- Messages (`common.messagebox`): answer with `this.sendTo(obj.from, obj.command, result, obj.callback)` and keep the [`help` message for AI agents](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhelp.md) (`lib/help.js`) up to date.

### Dependencies

- Keep dependencies few and maintained, prefer Node.js built-ins. Runtime packages go into `dependencies`, everything else into `devDependencies`.
- Add packages with `npm install <package>` so `package-lock.json` stays in sync, and commit both files.
- Do not upgrade major versions of `@iobroker/*` packages, TypeScript or Oxlint / Oxfmt as a side effect of another task.

### README

- `README.md` is in English: what the adapter does, which devices or services it supports, the configuration and the most important states. Do not explain how to install from npm or GitHub; users install adapters through admin.
- Keep `## Changelog` and `## License` as the last sections.

### Typical mistakes of AI agents in ioBroker adapters

- Writing `io-package.json`, the CI workflow or the Oxlint configuration from memory instead of keeping the existing files.
- `role: 'state'` everywhere, states without `type`, `read` or `write`, states created below other states, missing parent objects.
- Ignoring `ack`, or writing commands with `ack: true`.
- `setObject()` on every start, which deletes the user's settings of the object.
- Global `setTimeout()`/`setInterval()` that keep running after the adapter stopped, `process.exit()`.
- Passwords in plain text in `native` or in the log.
- A settings page in HTML when jsonConfig is used, languages hard-coded in the UI.
- Logging every polling cycle with `info`.
- A missing or outdated `info.connection`.
- Unsanitized object IDs from external data.
- Inventing APIs of js-controller, admin or `@iobroker/*` packages instead of looking them up.

### References

- Adapter development: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterdev.md
- Best practices: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/bestpractices.md
- State roles: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/stateroles.md
- Object schema: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/objectsschema.md
- jsonConfig: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterjsonconfig.md
- `help` message for AI agents: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhelp.md
- Review checklist for new adapters: https://github.com/ioBroker/ioBroker.repositories/blob/master/REVIEW_CHECKLIST.md
- Repository checker: https://github.com/ioBroker/ioBroker.repochecker
- Testing: https://github.com/ioBroker/testing
- Dev server: https://github.com/ioBroker/dev-server
- Release script: https://github.com/AlCalzone/release-script

## Git and pull requests

- Branch from the current `main`. Never commit to `main` directly. Work on a feature branch (`feat/…`, `fix/…`, `chore/…`).
- When the work is done and all checks pass, push the branch and **open the PR automatically**, without asking first.
- PR title: short and fitting, **at most two words**, e.g. `Robust Login`, `Consumption Tracker`, `Blue Fix`.
- PR description: summary and test plan; use `Refers to #<issue>`, never a closing keyword.
- One topic per PR. Describe in the PR what changed, why, and how it was tested, including whether it was tested against the live Grohe API.
- Keep commit messages descriptive, in English, imperative mood.
- Push only after the checks above are green.
