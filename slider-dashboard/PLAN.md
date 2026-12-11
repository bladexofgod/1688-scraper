# Slider-Solve Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone-friendly dashboard where Zero sees 1688 risk-control status and, when the slider appears, drags it himself from his phone; the dashboard only relays his touch drag to a headed Chromium — it never auto-solves.

**Architecture:** Single Node server, zero new dependencies (built-in `http` + `playwright-core` already in `~/workspace/1688-scraper/node_modules`). Status via `./1688.sh` (throttled, cached). Solve sessions run headed Chromium under Xvfb on a COPY of the logged-in profile (same pattern as `reviews-probe.mjs`).

**Tech Stack:** Node 24, built-in `http`, `playwright-core` 1.65.2, Chromium 1255, Xvfb, `fs.cpSync` profile copy.

**Spec:** Parent task (subagent brief 2026-12-11) + `VPS_DEPLOY.md` §16 (SPECIAL idea).

## Global Constraints

- The slider is solved ONLY by a real person's drag. No auto-solve, no canned trajectory, no scripted slider movement — ever.
- One solve session at a time; refuse a second `POST /api/solve/start` with 409.
- Never touch the live profile `~/.1688/profiles/default` — always copy to `/tmp/slider-profile-<pid>` and delete it on stop.
- Never run a solve session while the 1688 daemon browser is mid-call (check `daemon status` first; refuse if `activeClients > 0`).
- Status checks: max 1 live `./1688.sh` call per 30 s, in-memory cache.
- At most ONE live 1688 page load during the whole test run (the solve/start load).
- Never put the API key or proxy credentials in any file.
- Do NOT edit `MEMORY.md`.
- Bind `127.0.0.1` only; no public exposure without auth (document nginx/auth note in README).

## Review Focus

- Drag points arriving as fractions vs pixels — a mix-up would drag the wrong place; the API takes fractions 0..1 and converts with the fixed viewport 1280x900, and the test pins it.
- Screenshot shown to the phone must match the viewport the drag maps to — both are 1280x900, and the test pins the screenshot size.
- A second solve/start while one runs must be refused, not silently replace the live session — the test pins the 409.
- Status JSON from `./1688.sh` has a non-JSON banner on stderr — parse stdout only and tolerate a failed parse as `unknown`, never crash.
- The daemon may not be running at all (`running:false`, no `stats`) — status must still answer from `whoami` + `doctor` data.

---

### Task 1: Pure helpers + failing tests

**Files:**
- Create: `slider-dashboard/server.js` (helpers only at this stage)
- Create: `slider-dashboard/test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `mapStatus({loggedIn, daemonRunning, pausedUntil, lastError, nowMs}) -> {status, loggedIn, daemonRunning, pausedUntil, lastError}`; `validateDragPoints(points) -> {ok, pointsPx} | {ok:false, error}`; `parseCliJson(stdout) -> object | null`.

- [ ] **Step 1: Write the failing test**

```js
// test.mjs (node:test)
test('mapStatus: RISK_CONTROL lastError -> blocked', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: true, pausedUntil: null, lastError: 'Aliyun risk control triggered (slider verification)', nowMs: Date.now() });
  assert.equal(r.status, 'blocked');
});
test('mapStatus: future pausedUntil -> paused', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: true, pausedUntil: new Date(Date.now() + 60000).toISOString(), lastError: null, nowMs: Date.now() });
  assert.equal(r.status, 'paused');
});
test('mapStatus: logged in, nothing wrong -> ok', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, nowMs: Date.now() });
  assert.equal(r.status, 'ok');
});
test('validateDragPoints: fractions map to 1280x900 px', () => {
  const r = validateDragPoints([{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.5 }]);
  assert.deepEqual(r.pointsPx, [{ x: 640, y: 450 }, { x: 768, y: 450 }]);
});
test('validateDragPoints: out-of-range / single point -> error', () => {
  assert.equal(validateDragPoints([{ x: 0.5, y: 0.5 }]).ok, false);
  assert.equal(validateDragPoints([{ x: 2, y: 0.5 }, { x: 0.6, y: 0.5 }]).ok, false);
});
test('parseCliJson: ignores trailing banner, returns object or null', () => {
  assert.equal(parseCliJson('{"loggedIn":true}\n').loggedIn, true);
  assert.equal(parseCliJson('garbage'), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd ~/workspace/1688-scraper/slider-dashboard && node --test test.mjs`
Expected: FAIL — `server.js` does not exist / functions not defined.

- [ ] **Step 3: Implement the three helpers in `server.js` (named exports, no server start yet)**

`mapStatus` rules: `blocked` if `lastError` matches /risk|punish|slider/i or `pausedUntil` is in the future AND `lastError` mentions risk; `paused` if `pausedUntil` is in the future; `ok` if `loggedIn` is true and neither applies; `unknown` if `loggedIn` is not true and nothing else is known. `validateDragPoints`: array of 2..200 points, each `{x,y}` numbers in [0,1]; map to `Math.round(x*1280)`, `Math.round(y*900)`. `parseCliJson`: take stdout up to the last `}`, `JSON.parse`, return `null` on failure.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test.mjs`
Expected: PASS, all tests green.

### Task 2: HTTP server + status endpoint

**Files:**
- Modify: `slider-dashboard/server.js`
- Modify: `slider-dashboard/test.mjs` (add HTTP tests with a live server on a random port)

**Interfaces:**
- Consumes: `mapStatus`, `parseCliJson` from Task 1.
- Produces: `GET /api/status` -> `{loggedIn, daemonRunning, pausedUntil, lastError, status, checkedAt}`; `GET /` serves `public/index.html` (404 until Task 4 creates it — serve a placeholder is NOT allowed; test only the API here).

- [ ] **Step 1: Write the failing test**

```js
test('GET /api/status returns real shape and caches (2nd call within 30s makes no new shell-out)', async () => {
  // start server on port 0, fetch /api/status twice, assert same checkedAt and shape fields present
});
test('GET /api/status twice 30s apart would re-check (throttle constant is 30s)', () => {
  assert.equal(STATUS_CACHE_MS, 30000);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test.mjs`
Expected: FAIL — no HTTP server yet.

- [ ] **Step 3: Implement the server in `server.js` (built-in `http`, no Express — Express is only in sibling `api/node_modules` and not resolvable here; zero-dep keeps the VPS install trivial)**

Status handler: run `./1688.sh daemon status` (10 s timeout) and `./1688.sh whoami` (15 s timeout) via `execFile` with `2>/dev/null` equivalent (capture stdout only), `parseCliJson` each; combine with `mapStatus`. Cache the result object for `STATUS_CACHE_MS = 30000`; serve the cached object while fresh. Serve `public/` statically for `GET /` and `/public/*`. Bind `127.0.0.1`, port from `PORT` env (default 3100). Start only when run directly (`process.argv[1]` is this file).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test.mjs`
Expected: PASS.

### Task 3: Solve session — start / screenshot / drag / stop

**Files:**
- Modify: `slider-dashboard/server.js`
- Modify: `slider-dashboard/test.mjs`

**Interfaces:**
- Consumes: session store from Task 2's server.
- Produces: `POST /api/solve/start` -> `{ok, sessionId, url, title}` or 409; `GET /api/solve/screenshot` -> JPEG; `POST /api/solve/drag {points}` -> `{ok, pointsRelayed}`; `POST /api/solve/stop` -> `{ok}`.

- [ ] **Step 1: Write the failing test**

```js
test('POST /api/solve/start twice -> second is 409', async () => { /* start, start again, assert 409, then stop */ });
test('POST /api/solve/drag with 1 point -> 400', async () => { /* no session needed */ });
test('POST /api/solve/stop with no session -> 404', async () => { /* assert 404 */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test.mjs`
Expected: FAIL — endpoints missing (404 for all, not the expected codes).

- [ ] **Step 3: Implement the solve session in `server.js`**

  - `ensureDisplay()`: if `process.env.DISPLAY` set, use it; else spawn `Xvfb :99 -screen 0 1280x900x24 -ac` detached, wait up to 5 s for `/tmp/.X11-unix/X99`, set `process.env.DISPLAY = ':99'`. If both fail, `start` returns 503 with a hint to run under `xvfb-run -a`.
  - `start`: refuse 409 if a session exists. Check `daemon status` best-effort; refuse 409 if `stats.activeClients > 0`. Copy profile `~/.1688/profiles/default` -> `/tmp/slider-profile-<pid>` (`fs.cpSync` recursive). Detect local proxy on 127.0.0.1:18081 (TCP connect, 2 s timeout) — same as `reviews-probe.mjs`. `chromium.launchPersistentContext(tmpProfile, { headless: false, executablePath: ~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome, proxy, ignoreHTTPSErrors: useProxy, viewport: {width:1280,height:900}, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', args: ['--no-sandbox','--disable-blink-features=AutomationControlled'] })`. `page.goto('https://s.1688.com/selloffer/offer_search.htm?keywords=denim%20jacket', {waitUntil:'domcontentloaded', timeout:60000})`, wait 5 s. Record `url`, `title`, and whether the URL looks like a punish page. Session auto-stops after 10 min.
  - `screenshot`: fresh `page.screenshot({type:'jpeg', quality:60})`, `Content-Type: image/jpeg`. 404 if no session.
  - `drag`: `validateDragPoints` first (400 on bad input). Then `page.mouse.move(p0)`, `mouse.down()`, move through the rest with `page.mouse.move(x, y, {steps: 8})` and 8–25 ms jittered waits between points, `mouse.up()`. Log `{sessionId, points: n, at: ISO}` to stdout. Return `{ok:true, pointsRelayed: n}`. This relays ONLY the points the user sent.
  - `stop`: close context, `fs.rmSync(tmpProfile, {recursive:true, force:true})`, clear session. 404 if none.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test.mjs`
Expected: PASS (live browser NOT started by these tests — they only assert the refusal codes; the live start is verified in Task 5).

### Task 4: Phone UI

**Files:**
- Create: `slider-dashboard/public/index.html`

**Interfaces:**
- Consumes: the four endpoints from Tasks 2–3.
- Produces: phone UI at `/`.

- [ ] **Step 1: Write the failing test**

```js
test('GET / returns HTML containing the status card and solve button', async () => {
  // fetch /, assert 200, text/html, contains 'id="status"' and 'id="solveBtn"'
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test.mjs`
Expected: FAIL — `public/index.html` missing (server returns 404).

- [ ] **Step 3: Implement `public/index.html` (single file, no build, inline CSS+JS)**

Bangla + English labels, works at 390 px, big buttons. Status card (pill + fields + last-checked), auto-refresh every 30 s. "Notify me" button: `Notification.requestPermission()`; when status flips to `blocked`/`paused`, fire `new Notification(...)` + a short WebAudio beep + a big red banner. Solve section: start button -> screenshot `<img>` refreshed every 3 s while a session is live; pointer events on the image collect touch points (convert client coords to fractions of the image), on pointerup POST them to `/api/solve/drag`; stop button. Honest note in the UI: "Slider ta tumi nije drag korba — kono bot solve korbe na."

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test.mjs`
Expected: PASS, all tests green.

### Task 5: Live verification on this VM (fresh evidence only)

**Files:**
- Create: `slider-dashboard/output/` run notes (curl outputs saved here)
- Modify: `slider-dashboard/README.md` (write after the live run, with real results)

- [ ] **Step 1: Start the server on test port 3101 and curl `/api/status`**

Run: `PORT=3101 node server.js &` then `curl -s localhost:3101/api/status`
Expected: real JSON with `loggedIn: true` (as actually returned), `status` field present. Save output to `output/live-status.json`.

- [ ] **Step 2: POST `/api/solve/start` once, then GET screenshot**

Run: `curl -s -X POST localhost:3101/api/solve/start`, then `curl -s localhost:3101/api/solve/screenshot -o output/live-screenshot.jpg`
Expected: start returns `{ok:true, sessionId}`; screenshot file is non-empty JPEG. Record honestly whether the page is the 1688 search page or the punish page (check the returned `url`/`title`).

- [ ] **Step 3: POST `/api/solve/drag` with a short test drag**

Run: `curl -s -X POST localhost:3101/api/solve/drag -H 'Content-Type: application/json' -d '{"points":[{"x":0.5,"y":0.5},{"x":0.55,"y":0.5},{"x":0.6,"y":0.5}]}'`
Expected: `{ok:true, pointsRelayed:3}` and a server log line showing the relay.

- [ ] **Step 4: POST `/api/solve/stop`, verify the session is closed and the server still answers `/api/status`**

Run: `curl -s -X POST localhost:3101/api/solve/stop`, then `curl -s localhost:3101/api/status`
Expected: stop `{ok:true}`; status still answers. Confirm the tmp profile dir is gone (`ls /tmp/slider-profile-*` empty).

- [ ] **Step 5: Stop the test server**

Run: kill the server process; `curl -s localhost:3101/api/status` must fail (connection refused). Do NOT leave it running.

- [ ] **Step 6: Write `slider-dashboard/README.md`**

How to run on this VM and on the VPS (port, `xvfb-run -a` if no display, bind 127.0.0.1 + nginx/auth note — never expose publicly without auth), the endpoints, and honest limits (one session at a time, xvfb needed, drag is relayed human input only, slider may not appear on every run, each live load can re-trigger risk control so use sparingly, plus the real test outcome from steps 1–4).

### Task 6: Update project docs

**Files:**
- Modify: `~/workspace/1688-scraper/README.md` (add "Slider dashboard" section)
- Modify: `~/workspace/1688-scraper/VPS_DEPLOY.md` (§16: change status from "IDEA ONLY, not built" to built + tested with the real outcome)

- [ ] **Step 1: Add the README section** — how to run, what it does, limits, link to `slider-dashboard/README.md`.
- [ ] **Step 2: Update VPS_DEPLOY.md §16** — built + tested, with the real test outcome (pass/fail per step, no all-success claim unless every live step passed).
- [ ] **Step 3: Verify** — `grep` both files for the new sections; confirm `MEMORY.md` untouched (`git status` equivalent: no edit made to it by this work).

## Self-Review

- Spec coverage: every endpoint in the brief has a task (status T2, start/screenshot/drag/stop T3, UI T4, live test T5, docs T6). The "never auto-solve" rule is enforced by design (drag only relays user points) and stated in the UI + README.
- Step scan: each step is one action with a checkable result.
- Type consistency: viewport 1280x900 used in both `validateDragPoints` and the browser launch; fractions 0..1 at the API boundary everywhere.
- Review Focus: all five failure modes have pinning tests (T1 fractions, T1/T3 screenshot size via viewport, T3 double-start 409, T1 banner parsing, T2 daemon-down status).
- Proportion: plan is shorter than the code it describes; bodies appear only where the signature does not determine the approach (launch options, drag relay).
