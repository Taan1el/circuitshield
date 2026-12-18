# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.2.0] - 2026-12-18

### Added
- `GET /livez` (answers without touching anything else) and `GET /readyz` (503 once a shutdown has started). `/api/health` is unchanged.
- `GET /api/circuits/:id/config` returns a circuit's settings with a strong `ETag`. `POST /api/circuits/:id/config` answers with the new `ETag` and honours an optional `If-Match`: a stale value gets 412 and changes nothing. Without `If-Match` the edit applies as before.
- Rate limits on the burst test and chaos routes (10 and 30 per client per minute by default, `RATE_LIMIT_BURST_PER_MINUTE` and `RATE_LIMIT_CHAOS_PER_MINUTE`). Over the limit the answer is 429 with `Retry-After`.
- A graceful shutdown on SIGTERM and SIGINT: stop reporting ready, stop accepting connections, close idle keep-alive connections, wait for requests in flight, exit; after `SHUTDOWN_TIMEOUT_MS` (10 seconds) the rest are cut and the exit code is 1.
- JSON logs on stdout (pino) with a request id on every line. A valid `X-Request-Id` from the caller is used and echoed; otherwise one is generated. Authorization headers, cookies, passwords, tokens and secrets are redacted. `LOG_LEVEL` sets the level.
- `TRUST_PROXY` (a hop count, off by default) and `CORS_ORIGINS` (a list of exact origins, none by default). A bad value stops the server at start with a message that names it.
- After the first save the workspace asks the browser once to keep its data when space runs low, and the workspace bar says what the browser answered.

### Changed
- Errors are application/problem+json documents with `type`, `title`, `status`, `detail` and `instance`. `success` and `error` are still in the body.
- JSON bodies are limited to 16 KB (413) and must be sent as `application/json` (415). A malformed body is a 400 with a plain message.
- Every route checks ids, query strings and bodies against an allowlist. A field a route does not take, any query parameter and an id that is not 1 to 64 letters, digits, dots, dashes or underscores are refused with 400. A chaos change for a service the gateway does not run is a 404 instead of being stored.
- CORS is off unless `CORS_ORIGINS` lists origins. Before, every origin was allowed.
- The container runs as the unprivileged `node` user, installs production dependencies only and has a health check on `/livez`. The CI container check also calls `/livez` and `/readyz` and looks for the Content-Security-Policy header.
- The Content-Security-Policy lives in one file shared by the Pages build and the server.
- Failure messages in the console now carry the explanation the server gives, such as which field is out of range or how long to wait.
- The add circuit form lists what went wrong in a summary that takes focus and links to the field, and keeps what was typed.

### Fixed
- The burst test sent its latency and error rate under names the server did not read, so the values on the chaos panel were ignored when the console ran against the server. They are sent as documented now.
- A save that fails because browser storage is full, or for any other reason, now says so, tells you to export a backup and free some space, and leaves what is on screen and what was saved before as it was.
- Focus no longer falls back to the page after removing a circuit, removing set B or clearing the workspace; it moves to the next circuit, the compare button or the data source control.

### Security
- Responses carry HSTS, `nosniff`, a strict `Referrer-Policy`, a `Permissions-Policy` that denies camera, microphone and geolocation, `Cross-Origin-Opener-Policy: same-origin` and a Content-Security-Policy that matches the Pages build; `X-Powered-By` is gone and API responses are `Cache-Control: no-store`.
- A 500 returns a generic message. The stack and the original message go to the log only.
- Rate limits, the proxy hop count and the CORS list described above.

## [1.1.0] - 2026-11-17

### Added
- Tune a breaker against an incident. Import a timeline as CSV (one row per call, or one row per interval), replay it through the same breaker the server uses with your own thresholds, and see when it opened, went half-open and closed, how many calls were short-circuited, how many failed calls still reached users, how many healthy calls were blocked and how long it spent open, as a chart, a table of state changes and a plain summary.
- Compare two sets of thresholds on the same timeline, with the differences written out in words.
- Three synthetic timelines to try it on: a short error burst, a slow degradation and a flapping dependency.
- Your workspace: circuits you define (name and settings) replace the three examples in the console and the chaos test, and your thresholds and imported timeline are saved in this browser (IndexedDB) with revision checks, handling for other tabs and a readable message plus Clear workspace when saved data cannot be read. Sample data keeps its old behavior and its reset never touches the workspace.
- Import and export of the workspace as a JSON file with strict checks and messages that name the file, the path and the expected value. Importing a workspace or a timeline over a saved one asks first and says what it replaces.
- Export of the chosen settings as JSON, and as starting configurations for resilience4j (YAML), Polly (C#) and opossum (JavaScript), with comments that say which settings map exactly and which do not.
- Files with a few bad rows are read and the bad rows are listed with their line numbers; a file that is mostly bad, too large or in the wrong shape is refused with a specific message. Large files and replays run in a web worker.
- An offline copy of the Pages build: a Content-Security-Policy that allows no other host, a web app manifest and a service worker. The page is fetched from the network first and the cached copy is used when offline, and a new version is announced with a quiet "A new version is ready." notice and a Reload button.
- A line that says the data stays in this browser, a backup reminder after changes, and a sentence that says what the tool is not.
- `shared/breaker-core.ts`, the breaker's state machine and sliding window with its clock passed in, and a server test that drives the live breaker and the replay with the same scripted traffic and compares their decisions.
- The chaos test lists the circuits that exist instead of a fixed three, and the circuit service can run a given list of circuits.
- A test that checks every sideways-scrolling box on the main screens is a focusable, labelled region.
- Automated accessibility checks for the breaker list, an expanded circuit row and the chaos test panel, run with axe against the WCAG 2 A and AA rules. Color contrast is checked outside the test suite.

### Changed
- Gave the console its own look, modeled on a switchgear panel: warm concrete background, heavy square-cornered outlines and no rounded corners. A header plate shows the overall panel state and the call totals, each circuit is a wide breaker row with a large CLOSED, OPEN or HALF-OPEN label on the left, meters in the middle and controls on the right, and the chaos and burst test sits in a panel at the bottom of the page.
- Switched the fonts to Archivo, Work Sans and Martian Mono, and removed the previous font packages.
- Redesigned the console: a light paper theme with one burnt-orange accent color, replacing the dark navy theme and its neon accent colors.
- Replaced every emoji icon and status dot with Lucide icons or a plain status dot in mono text.
- Self-hosted the Sora, Geist and Geist Mono fonts instead of the system font stack, with numbers, ids and durations set in mono everywhere.
- Removed all gradients and drop shadows from the logo, brand name, stat cards, buttons and gauge fills.
- Replaced the row of five identical stat cards with a single stats strip (total calls, passed, fast-failed, bulkhead rejections, fallbacks served).
- Rebuilt the circuit list as a table (circuit, state, failure rate, concurrency, actions) with an expandable row for the sliding window, gauges and fallback response, instead of a grid of identical cards.
- Rebuilt the chaos simulator as a narrow form column with its burst result beside it, instead of a full-width card with the result stacked below.
- Redrew the failure-rate and bulkhead gauges as flat meters on a plain track, with the value printed in mono next to the bar.
- Resized every button, input, select and table row so no control is shorter than 44px.
- Rewrote the UI copy in plain terms ("Send 25 requests", "Trip circuit", "Chaos and burst test") and removed the unmeasured "(<1ms)" claim on the fast-failed stat.

### Fixed
- Lowering the sliding window size on a running circuit now applies to the calls it already holds. Before, the window kept its old size until the circuit was reset.
- The fallback response box can scroll sideways, so it is now a labelled region that can be reached and scrolled with the keyboard.

## [1.0.0] - 2026-09-15

### Added
- Express gateway with a three-state circuit breaker (`CLOSED` / `OPEN` / `HALF_OPEN`), a bounded
  sliding-window failure and slow-call detector, and bulkhead concurrency isolation with a FIFO wait queue,
  covering three example routes (Payments, Inventory, Fraud) with simulated downstream latency and error
  rates.
- React 19 console: live telemetry, per-circuit sliding-window and bulkhead visualizations, and a chaos and
  burst generator for injecting latency and errors and firing concurrent traffic.
- In-browser demo mode for GitHub Pages: `client/src/services/demoApi.ts` runs the exact same
  `CircuitService`, `CircuitBreaker` and `Bulkhead` classes the server uses, with a banner explaining the demo
  and a "Reset demo data" control.
- Request validation (`shared/validation.ts`) for the config, chaos and burst-test routes, reused by both the
  real API and the demo adapter so the two paths enforce identical rules.
- Docker image (multi-stage build) and Compose file for local use, and a Docker build job in CI.
- CI workflow (lint, test, build, Docker build) and a GitHub Pages deployment workflow.
- Server tests for breaker state transitions, bulkhead queueing and timeouts, and API input validation; client
  tests for the console, accessible labels, and the demo adapter.

### Fixed
- The production build's entry point did not exist at the path `npm start` and the Docker image both expected
  (`tsc`'s output nests under `dist/server/src/`, not `dist/`), so both crashed immediately after
  `npm run build`.
- The Docker image ran `node` from the repo root instead of `server/`, so the static client build's existence
  check always failed and the container silently served a 404 for every page instead of the built UI.
- A `HALF_OPEN` trial probe that returned successfully but breached the slow-call threshold counted toward
  healing the circuit back to `CLOSED`, instead of being treated as a failed probe the way it would be judged
  in `CLOSED` state.
- Updating a circuit's bulkhead concurrency or wait time to `0` through the config API was silently ignored
  by a truthy check, leaving the live bulkhead out of sync with the config `GET /api/circuits/:id` reported as
  active.
- The config, chaos and burst-test routes accepted out-of-range or wrong-typed values, including a burst
  `concurrency` of `0` or a non-numeric string, which produced a `NaN` average instead of a validation error.
  A `minCallsThreshold` greater than `slidingWindowSize` was also accepted, even though the window could then
  never hold enough calls to evaluate.
- Every route returned a generic 500 for an unknown circuit id instead of a 404, and unexpected errors
  returned the raw exception message to the client instead of a generic one logged server-side.
- Chaos simulator form fields had visible labels that were never associated with their input via `htmlFor`,
  and the circuit dropdown's focus ring was suppressed with no replacement. `--text-muted` also fell below
  the 4.5:1 contrast ratio needed for the small text it was used on.
- The global error banner's classes matched no CSS rule and rendered unstyled; it and the native `alert()`
  dialogs on card and chaos actions were replaced with inline, accessible error messages.
- Removed unmeasured performance claims ("sub-millisecond", "<0.1ms"), the false "zero external runtime
  dependencies" claim (the server depends on `express` and `cors`), and language implying conformance to the
  Hystrix/Resilience4j specifications rather than inspiration from them, from the README, ADRs and UI copy.
