# 1688 Slider-Solve Dashboard

Phone dashboard for Zero (Lucky Original Export). When 1688 shows the
slider verification, Zero sees it on his phone, gets a notification, and
drags the slider **himself** with his own finger. The server only relays
his touch drag to a headed Chromium — it **never auto-solves**. A bot
solving the slider would get the account/IP blocked harder; that is why
this app exists instead of an auto-solver.

## What it does

- `GET /api/status` — 1688 login + daemon status (throttled: max 1 live
  `./1688.sh` check per 30 s, cached in memory). Returns
  `{status: ok|blocked|paused|unknown, loggedIn, daemonRunning, pausedUntil, lastError, checkedAt}`.
- Phone UI at `/` — big status card, auto-refresh every 30 s, Browser
  Notification + sound + red banner when status flips to blocked/paused
  (Zero must grant notification permission once).
- `POST /api/solve/start` — starts ONE headed Chromium under Xvfb on a
  **copy** of the logged-in profile (`/tmp/slider-profile-<pid>`, deleted
  on stop; the live `~/.1688` profile is never touched). Navigates to the
  1688 search page. Refuses with 409 if a session is already running, or
  if the 1688 daemon browser is busy/paused.
- `GET /api/solve/screenshot` — latest JPEG screenshot of that browser
  (1280x900, the same viewport the drag maps to).
- `POST /api/solve/drag {points: [{x,y}, ...]}` — points are fractions
  0..1 of the screenshot; the server forwards them as Playwright mouse
  down/move/up with human-like steps and jittered timing. It relays ONLY
  the points Zero sent — no canned trajectory, no auto-solve.
- `POST /api/solve/stop` — closes the browser, deletes the profile copy.
  Sessions also auto-stop after 10 minutes.

## How to run

On this VM (or any host with the scraper installed):

```bash
cd ~/workspace/1688-scraper/slider-dashboard
PORT=3100 node server.js
# If there is no display, the server starts its own Xvfb on :99.
# Or run it under xvfb:  xvfb-run -a PORT=3100 node server.js
```

Then open `http://127.0.0.1:3100/` **on the same machine**. To reach it
from Zero's phone, use an SSH tunnel or a reverse proxy — see below.
The server binds `127.0.0.1` only, on purpose.

### Reaching it from a phone

- **SSH tunnel (simplest, no extra software):**
  `ssh -L 3100:127.0.0.1:3100 user@host`, then open
  `http://127.0.0.1:3100/` in the phone browser while the tunnel is up.
- **nginx reverse proxy (VPS):** proxy `https://slider.example.com/` to
  `127.0.0.1:3100` and put HTTP Basic Auth (or any login) in front.
  **Never expose this dashboard publicly without auth** — anyone who can
  reach it can open a browser logged in as Zero's 1688 account.

## Tests

```bash
node --test test.mjs   # 29 unit tests, no live calls
```

## Live test — 2026-12-11 00:17–00:18 Dhaka (this VM, port 3101)

| # | Check | Result | Evidence |
|---|-------|--------|----------|
| 1 | `GET /api/status` | **PASS** | Real JSON: `{"status":"ok","loggedIn":true,"daemonRunning":true,"pausedUntil":null,"lastError":null}`. Saved: `output/live-status.json`. |
| 2 | `POST /api/solve/start` (one live load) | **PASS** | `{ok:true, sessionId:"0d11f474", url:"https://s.1688.com/selloffer/offer_search.htm?keywords=denim%20jacket", punishPage:false}`. Real 1688 search page, no punish page this run. Second start → **409** "a solve session is already running" (guard verified live). Saved: `output/live-start.json`. |
| 3 | `GET /api/solve/screenshot` | **PASS** | HTTP 200, 28,025 bytes, JPEG 1280x900. Viewed: real 1688 page — 1688 logo, "denim jacket" in the search box, result skeletons loading, logged-in header. No slider visible in this run (headed browser was trusted). Saved: `output/live-screenshot.jpg`. |
| 4 | `POST /api/solve/drag` (3 test points) | **PASS** | `{ok:true, pointsRelayed:3}` + server log `{"event":"drag-relayed","sessionId":"0d11f474","points":3}`. |
| 5 | `POST /api/solve/stop` | **PASS** | `{ok:true}`; tmp profile dir deleted; `/api/status` still answers; screenshot after stop → 404. |
| 6 | Server stopped afterwards | **PASS** | Port 3101 down (connection refused); orphaned Xvfb cleaned up. Server left NOT running. |

**What this proves:** the dashboard works end-to-end on this VM — status,
headed browser start, screenshot, drag relay, and stop. **What it does
NOT prove:** a real slider solve. No slider appeared during this test run,
so Zero dragging a real slider through the dashboard is still unverified
until risk control shows one. That is expected — the slider only appears
when 1688 challenges the session.

**Bug found and fixed during this test:** the first `start` was refused
with 409 "daemon is busy" because the guard checked
`stats.activeClients > 0` — but the `daemon status` query itself counts
as a client, so the guard could never pass. Fixed by checking the daemon
browser's actual state instead (`daemonIdle()` in `server.js`: refuse only
if paused, or if the daemon browser is on a live 1688 page). Covered by
5 unit tests; live retest after the fix passed.

## Honest limits

- One solve session at a time; one live 1688 load per session.
- Needs Xvfb (or a real display) for the headed browser.
- The drag is relayed human input — it is still Zero's own drag. If 1688
  ever distinguishes relayed mouse events from a local mouse, a real
  slider solve through this dashboard could fail; the fallback is solving
  the slider in a browser on Zero's own device.
- The slider may not appear on every run — headed browsers are often
  trusted without a challenge (as in the test above).
- Each live load can re-trigger risk control. Use sparingly: only start a
  session when the status says blocked/paused.
- The dashboard has no login of its own — keep it behind localhost,
  an SSH tunnel, or nginx + auth. Never put it on the open internet.
