# 1688 Scraper + API — VPS Deployment Guide

**For:** Claude Code (or any engineer) on a **fresh VPS**. Goal: the same
system that runs on the dev VM — the `1688-cli` scraper plus the
RapidAPI-style REST API — running as a service on a VPS, reachable by
Zero's website.

**What this deploys:** a read-only API over 1688.com wholesale data
(keyword search, image search, offer detail, supplier data, research).
No cart, no checkout, no seller messages, no orders. No paid 1688 API.

**Read first:** `README.md` (what the scraper does), `TEST_REPORT.md`
(latest live-test results — what passes and what does not), `api/README.md`
(API reference). Do not claim all-success unless the deploy test below
passes every row.

---

## 0. Architecture

```
Zero's website (server-side fetch, X-API-Key)
        |
        | HTTPS (nginx, optional)
        v
  1688 Scraper API (Node/Express, port 3000)  <-- systemd service
        | shells out to ./1688.sh (one live call at a time, >=60s apart)
        v
  1688-cli v0.1.47 (local install, real Chromium via Playwright)
        | logged-in session in ~/.1688/profiles/default/
        v
  1688.com (s.1688.com / detail.1688.com)
```

Key facts that shape every step below:

- 1688-cli drives a **real browser** with a **logged-in buyer account**.
  There is no API key for 1688 itself — login is a one-time QR scan.
- The browser + session must live on the **same always-on machine** as
  the API. Serverless (Vercel functions, etc.) cannot do this.
- 1688 punishes bursts: **live calls must be ≥60s apart** or it shows
  risk control (`RISK_CONTROL`) and pauses the daemon. The API and the
  scripts enforce this (429 `TOO_SOON` / `guard.sh` refusal) — do not
  work around it.
- The login session lasts **weeks**. Re-scan the QR when `whoami` /
  `doctor` says "not logged in".

---

## 1. VPS requirements

- **OS:** Ubuntu 24.04 LTS (commands below assume `apt` + systemd).
- **Size:** minimum 2 vCPU / **2 GB RAM** / 20 GB disk. 4 GB RAM is
  more comfortable — Chromium + Node together use ~1 GB.
- **Network:** direct internet access, no egress proxy if possible.
  Must be able to reach `https://s.1688.com` and
  `https://detail.1688.com` (test in §3).
- **Ports:** 22 (SSH), 80/443 (only if you run nginx + HTTPS).
  The API port (3000) should **not** be public — reach it via nginx
  or from the website server only (see §8–§9).
- **Access:** root (or sudo) + SSH.

## 2. Copy the project to the VPS

Copy from the dev machine (`~/workspace/1688-scraper/`). **Copy:**

```
README.md  LOGIN.md  INSTALL_LOG.md  TEST_REPORT.md  VPS_DEPLOY.md
1688.sh  ensure-proxy.sh  patch-launch-opts.sh  local-proxy.py
search.sh  image.sh  offer.sh  supplier.sh  research.sh
guard.sh  to_csv.py  reviews-probe.mjs
package.json  package-lock.json
images/            (test-denim.jpg and any product photos)
api/               (server.js, mock-data.js, package.json, package-lock.json,
                    openapi.yaml, website-example.js, Dockerfile, deploy-test.sh,
                    .env.example, .gitignore — WITHOUT node_modules, WITHOUT .env)
slider-dashboard/  (server.js, public/, test.mjs, package.json, README.md,
                    PLAN.md — the phone slider-solve dashboard, see §17)
```

**Do NOT copy:** `api/.env` (contains the live API key — regenerate on
the VPS), `node_modules/` (reinstall — see §4), `output/` (old test
results; optional, skip it), `.last-live-call` (stale pace state).

```bash
# On the dev machine — make a clean tarball (excludes node_modules, .env, output):
cd ~/workspace/1688-scraper
tar --exclude=node_modules --exclude=.env --exclude=output \
    --exclude=.last-live-call -czf /tmp/1688-scraper.tar.gz .

# Copy it to the VPS (replace VPS_IP):
scp /tmp/1688-scraper.tar.gz root@VPS_IP:/opt/1688-scraper.tar.gz

# On the VPS — unpack:
mkdir -p /opt/1688-scraper
tar -xzf /opt/1688-scraper.tar.gz -C /opt/1688-scraper
cd /opt/1688-scraper && ls
```

(If you use git instead: push the same file set to a private repo and
`git clone` it on the VPS. Never commit `.env`.)

## 3. Check the network first (before installing anything)

```bash
curl -sI https://s.1688.com/selloffer/offer_search.htm | head -5
curl -sI https://detail.1688.com/ | head -5
```

- **HTTP 200 / 302 from both:** direct internet works — skip the
  local proxy entirely (§5 is NOT needed).
- **Connection refused / timeout / proxy 403:** the VPS network cannot
  reach 1688 directly — see §5 before going further. Do not proceed
  to login until a plain `curl` to `s.1688.com` succeeds.

## 4. Install Node 24 + 1688-cli (local install, NOT global)

Global `npm i -g` installs can vanish on VM/container replacement.
This project installs 1688-cli **locally** inside the project folder,
so it survives reboots and redeploys. Keep that pattern.

```bash
# Node 24 (NodeSource) + build tools:
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs python3
node --version   # expect v24.x
npm --version

# Local 1688-cli install (uses package.json in the project root):
cd /opt/1688-scraper
npm install
./node_modules/.bin/1688 --version   # expect 0.1.47
```

Install Playwright's Chromium + headless shell (1688-cli needs both):

```bash
./node_modules/.bin/playwright install chromium
# If `1688 doctor` later complains about the headless shell, run it again
# with: ./node_modules/.bin/playwright install chromium --with-deps
```

Install the API's dependencies too:

```bash
cd /opt/1688-scraper/api
npm install
cd /opt/1688-scraper
```

Verify the toolchain (no live 1688 call yet — this only checks the install):

```bash
./1688.sh doctor --no-launch
# Expect: {"ok":true, ...} with only "session: not logged in" as a warning.
```

## 5. The local forward proxy — ONLY if the VPS needs a proxy

**On a normal VPS with direct internet: SKIP THIS SECTION.** No local
proxy and no launch-options patch are needed. The proxy exists only
because the dev VM sits behind an egress proxy that returned
`403 policy_denied` to Chromium's own sockets (curl worked, Chromium
did not — see `INSTALL_LOG.md` §8).

**When it IS needed:** `curl` to `s.1688.com` works, but Chromium
(doctor / search) fails with `ERR_TUNNEL_CONNECTION_FAILED`, or the
VPS routes outbound traffic through a proxy that rejects Chromium.

**How to tell:** run `./1688.sh doctor` (full, with browser launch).
If it says `browser launch: ... ERR_TUNNEL_CONNECTION_FAILED` while
`curl -sI https://s.1688.com` returns 200, you need the proxy.

**Setup (only in that case):**

```bash
cd /opt/1688-scraper
# 1. local-proxy.py is already in the project. It forwards Chromium's
#    CONNECT requests to the VPS egress proxy. Set the egress proxy
#    address in local-proxy.py (UPSTREAM_HOST / UPSTREAM_PORT at the top
#    of the file) — the dev VM's `hatch-egress-proxy:3128` address will
#    NOT work on your VPS.
# 2. Patch 1688-cli's launch options to use it:
./patch-launch-opts.sh
# 3. Verify: ./1688.sh doctor  (full) should now say browser launch OK.
```

If you reinstall `1688-cli` later (`npm install`), the patch is wiped
out with it — **re-run `./patch-launch-opts.sh` after every reinstall**.

## 6. Environment variables

```bash
cd /opt/1688-scraper/api
cp .env.example .env
# Generate a fresh API key (do NOT reuse the dev machine's key):
openssl rand -hex 32
# Put that value in .env as API_KEY=<the 64-hex string>
# Check .env contains:
#   PORT=3000
#   API_KEY=<64 hex chars, no spaces>
#   MOCK_1688=0
chmod 600 .env
```

| Var | Value on the VPS | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | API listen port (localhost only — see §8). |
| `API_KEY` | fresh `openssl rand -hex 32` | Secret clients send as `X-API-Key`. Server-side only, never in browser JS. |
| `MOCK_1688` | `0` | Live mode. (`1` = sample data, for website dev only.) |
| `CLI_1688_BIN` | *(unset = default)* | Path to the 1688 CLI. Default `../1688.sh` is correct on the VPS. Set it only if you moved the CLI. |

## 7. QR login on the VPS

The API cannot call 1688 until this is done. Login is a QR scan with
the **1688 app** (or Taobao app — same Alibaba account; the Taobao
redirect during login is normal).

```bash
cd /opt/1688-scraper
./1688.sh login --timeout 600
```

1. The command prints `QR saved as PNG: /root/.1688/login-qr.png`
   (path is `$HOME/.1688/login-qr.png` for whichever user runs it).
2. Copy that PNG to your own computer and open it on a screen your
   phone can see:
   ```bash
   scp root@VPS_IP:/root/.1688/login-qr.png ./login-qr.png
   ```
   (If the QR is on the same phone you scan with, save it and use the
   1688 app's scan → Album option, or display it on another device.)
3. Open the **1688 app** → scan → **confirm the login on your phone**.
   You have 10 minutes with `--timeout 600` (default is 300s).
4. Verify:
   ```bash
   ./1688.sh whoami    # expect {"loggedIn":true, "memberId":"...", "nick":"..."}
   ./1688.sh doctor    # session should no longer say "not logged in"
   ```
5. First live test (one call only, then wait — see §11):
   ```bash
   ./search.sh "denim jacket" --max 3
   # expect output/search-*.json with real offers in it
   ```

Notes:

- One login lasts **weeks**. Do not re-login unless `whoami` /
  `doctor` says "not logged in".
- If 1688 shows a slider (滑块) during login, run
  `./1688.sh login --headed` instead and drag the slider yourself in
  the opened browser window (needs a display / VNC on the VPS, or do
  the first login on a machine with a screen and copy `~/.1688` to the
  VPS — see the Railway note in `api/README.md`). On the VPS you can
  also use the slider dashboard (`slider-dashboard/`, §17) to solve a
  slider from your phone — it opens a headed browser you drag in.
- If search redirects to the login page after a successful `whoami`,
  the egress IP is flagged — wait, then retry once. If it keeps
  looping, this VPS's IP range is the problem: move to a different
  host/region.

## 8. Run the API as a systemd service

```bash
sudo tee /etc/systemd/system/1688-api.service > /dev/null <<'EOF'
[Unit]
Description=1688 Scraper API (read-only, 1688-cli)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/1688-scraper/api
# server.js loads api/.env itself (API_KEY, PORT, MOCK_1688).
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5
# 1688 calls are slow (30-120s); give the service room to stop cleanly.
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now 1688-api
sudo systemctl status 1688-api --no-pager
# Logs:
journalctl -u 1688-api -f
```

Check it answers (no key needed for health):

```bash
curl http://127.0.0.1:3000/health
# expect {"ok":true,"mode":"live","logged_in":true,...}
```

If `User=root` bothers you, run it as a dedicated user instead — but
that user must own `/opt/1688-scraper`, `~/.1688` (the login session)
and `~/.cache/ms-playwright` (Chromium). Simplest correct setup is to
run the service as the **same user that ran `./1688.sh login`**.

## 9. nginx reverse proxy + HTTPS (optional but recommended)

Only needed if the website must reach the API over the public internet.
If the website runs on the **same** VPS, skip nginx and call
`http://127.0.0.1:3000` from the website's server code.

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo tee /etc/nginx/sites-available/1688-api > /dev/null <<'EOF'
server {
    listen 80;
    server_name api.example.com;   # <-- your domain
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        # Live calls take up to 300s (research) — allow it:
        proxy_read_timeout 320s;
        proxy_send_timeout 320s;
    }
}
EOF
sudo ln -s /etc/nginx/sites-available/1688-api /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d api.example.com   # HTTPS; follow its prompts
```

## 10. Firewall

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# Do NOT open the API port publicly. If you must (no nginx), open it
# only to the website server's IP:
#   sudo ufw allow from <WEBSITE_SERVER_IP> to any port 3000
sudo ufw --force enable
sudo ufw status
```

## 11. Test after deploy

Run from the VPS (key from `api/.env` — never paste it into a shared
doc or chat):

```bash
cd /opt/1688-scraper/api
KEY=$(grep '^API_KEY=' .env | cut -d= -f2)

curl http://127.0.0.1:3000/health
# -> {"ok":true,"mode":"live","logged_in":true,...}

# Leave >=60s between live calls (risk control). One call per line, slowly:
curl -H "X-API-Key: $KEY" "http://127.0.0.1:3000/v1/search?keyword=denim%20jacket&max=3"
curl -H "X-API-Key: $KEY" "http://127.0.0.1:3000/v1/offer/846879253694"
curl -H "X-API-Key: $KEY" "http://127.0.0.1:3000/v1/suppliers/search?keyword=denim%20jacket"
curl -H "X-API-Key: $KEY" "http://127.0.0.1:3000/v1/reviews/846879253694"   # live review data (slow, ~60-90s)
curl "http://127.0.0.1:3000/v1/search?keyword=x"                    # expect 401 (no key)
```

**Deploy-test results (local test on the dev VM, 2026-12-10 late, 23:12–23:23 Dhaka / 17:12–17:23 UTC):**

Run with `api/deploy-test.sh` (live mode, PORT=3001, one call per 90s).
Step outputs saved in `output/deploy-test-2026-12-10/` (files
`00-no-key.json` … `07-research.json`). **Not all tests passed** — the
search-page paths were blocked by 1688 risk control at the time (see
TEST_REPORT.md "Deploy test" for the full story). Only rows that
returned real 1688 data are marked PASS.

| Endpoint | Result | Evidence |
| --- | --- | --- |
| `GET /health` (no key) | **PASS** | `{"mode":"live","logged_in":true,"logged_in_cached":false}` — live `whoami` worked. |
| `GET /v1/search?keyword=x` (no key) | **PASS** | `401 UNAUTHORIZED` as expected. |
| `GET /v1/reviews/846879253694` | **PASS** | Real data: rating 4.3, reviewCount 50 (approx, "50+人好评"), 1 real review (`y**2`, "宝贝收到啦，质量杠杠的…"). |
| `GET /v1/offer/846879253694` | **PASS** | Full detail: ¥38–44, 40 attributes, 42 SKUs with per-SKU stock, `saledCount` 397. |
| `GET /v1/search?keyword=denim%20jacket&max=3` | **FAIL** | `502 RISK_CONTROL` — 1688 served the punish page to the search page; the IP is still flagged (see §14). |
| `GET /v1/suppliers/search?keyword=denim%20jacket` | **FAIL** | `502 CLI_ERROR` — `DAEMON_PAUSED until 2026-12-10T17:28:35Z` (re-paused after the search risk-control hit). |
| `POST /v1/image-search` (local file `images/test-denim.jpg`) | **FAIL** | `502 CLI_ERROR` — same `DAEMON_PAUSED`; the image file was never sent to 1688. |
| `GET /v1/research?keywords=denim%20jacket&max_per_query=3` | **GUARD WORKED (no live call)** | `503 DAEMON_PAUSED` with `paused_until` — the API refused to run research while the daemon was paused. Correct behaviour, not a failure of the endpoint. |

**Read this before deploying:** the failing rows are all the same root
cause — the dev VM's egress IP is flagged by 1688 (`bxpunish:1`) and
its search page is serving the punish page. The documented unblock is
one `--headed` run with the slider solved manually by a person
(`1688 search "<keyword>" --headed`) on a machine with a screen; after
that, headless calls work for hours. NOTE: a headed run where NO slider
appears and nobody solves one is only a temporary reprieve — on this VM
it lasted about 2 searches (§16). The unblock only counts when a person
actually drags a slider. A fresh VPS with a clean IP may not hit
this at all — run the §11 tests on the VPS and see. Do not hammer the
search endpoint to "test through" the block; each failure extends it.

## 12. How to update

```bash
cd /opt/1688-scraper
# Re-copy the changed files (same tar/scp as §2), then:
npm install            # re-installs 1688-cli if package.json changed
cd api && npm install && cd ..
# If you reinstalled 1688-cli AND you use the local proxy (§5):
./patch-launch-opts.sh
sudo systemctl restart 1688-api
curl http://127.0.0.1:3000/health
```

## 13. Re-login when the session expires

```bash
cd /opt/1688-scraper
./1688.sh whoami    # {"loggedIn":false} means expired
./1688.sh login --timeout 600   # scan the new QR (see §7), then:
./1688.sh doctor
sudo systemctl restart 1688-api   # picks up the fresh session
```

## 14. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `502 RISK_CONTROL` / daemon paused (`pausedUntil` in future) | Too many live calls too fast, or 1688 flagged the IP | **Wait** until `pausedUntil`. Do not retry sooner. Then go slower (≥60s gaps). If it recurs, one `--headed` run with the slider solved manually. |
| `502 NETWORK_ERROR` / `ERR_TUNNEL_CONNECTION_FAILED` | Host cannot reach 1688, or Chromium cannot use the proxy | §3 curl test first. If curl works but Chromium fails → §5 local proxy + patch. If curl fails too → the host/network is the problem; move hosts. |
| `/health` says `logged_in:false` while logged in | API shelling out to a missing global `1688` binary | Fixed 2026-12-10: the API now uses `../1688.sh` (env `CLI_1688_BIN`). Check the service runs from `/opt/1688-scraper/api` so the relative path resolves. |
| `503 NOT_LOGGED_IN` | Session expired / never logged in on this host | §7 login, then restart the API service. |
| `429 TOO_SOON` | <60s since the last live call | Wait the seconds in the message, then retry once. This is the guard working, not an error to bypass. |
| `503 DAEMON_PAUSED` (research) | Daemon paused for risk control | Wait until `paused_until` in the response. |
| Image search returns unrelated items | 1688 image match is unreliable for shop photos (busy background, two jackets in frame) | Prefer a **single product, plain background** photo, cropped tight. Local file beats image URL. If it still fails, fall back to keyword search. |
| Best-selling search returns null price/supplier | 1688's best-selling payload omits those fields | Use relevance sort (the default) or `search.sh --enrich` / offer `--pro` on the top results. |
| `/v1/reviews` → 502 | Probe hit risk control / login redirect | Detail pages usually still load when search is punished. Wait out the pause, or re-login (§13). The endpoint never fakes reviews — it returns an empty list when the page has none. |
| QR code expired before scanning | QR lives 300s (600s with `--timeout 600`) | Have the 1688 app open before running login; scan immediately. |
| Slider / captcha keeps failing | Datacenter/cloud IP looks like a bot to 1688 | Solve it once manually with `--headed` on a machine with a screen, or wait 30–60 min and retry from a residential/mobile IP. Do not hammer it — each failure makes the block longer. |
| `1688: command not found` | Global install was used (it does not survive VM replacement) | Always use `./1688.sh` (local install). Never rely on a global install. |

## 15. Known limits (do not promise past these)

- **Human pace only.** Live calls ≥60s apart, one at a time. No bulk
  scraping — 1688 will risk-control the account.
- **Catalog is keyword-by-keyword.** There is no "download all of
  1688" — `research` runs your keywords one by one.
- **Reviews/ratings are not in 1688-cli.** `/v1/reviews` is served by
  a best-effort Playwright probe (`reviews-probe.mjs`) that reads the
  offer page's 评价 tab — verified live 2026-12-10 (rating 4.3, 50+
  positive reviews). It is slow (~60–90s) and returns an empty list,
  never invented reviews, when a page has none.
- **Image search is unreliable** for busy shop photos — see §14.
- **Session lasts weeks, not forever.** Budget a re-login every few
  weeks (see §13).
- **API key is server-side only.** The website must call this API from
  its server, never from browser JavaScript.
- **This VPS is the only place the login lives.** If you rebuild the
  VPS, copy `~/.1688` over first (or re-login with a fresh QR).

---

## 16. Update 2026-12-10 late2 — headed unblock is TRANSIENT (do not rely on it)

On this VM, a headed run (`xvfb-run -a ./1688.sh search "denim jacket" --max 3
--headed`) at ~23:33 Dhaka returned 3 real offers and one follow-up headless
search worked — but the very next headless search (~23:40 Dhaka) hit
RISK_CONTROL again and re-paused the daemon until 23:50 Dhaka. No slider was
manually solved in that headed run (none appeared), so the unblock lasted
about 2 searches only. **Lesson: headed-without-a-slider is a temporary
reprieve, not a fix.** The durable unblocks remain: (1) a person solves the
slider in a real headed browser, or (2) a VPS with a clean IP. On the VPS,
run `api/deploy-test.sh` and require every row to pass before judging the
deployment — a single passing search proves nothing if the next one is
punished.

**IMPORTANT — slider must be solved PHYSICALLY by a person:** when 1688 shows
the slider verification, a real person must drag it with their own hand/mouse
in a real headed browser window. No bot, script, or automation can solve it —
if a bot tries, 1688 detects it and blocks the account/IP even harder. Muse
cannot solve the slider for Zero; Zero (or another person) must do it
physically, by hand. Plan the deployment so a person is available to do this
whenever risk control appears.

## SPECIAL — phone notification dashboard (BUILT + TESTED 2026-12-11)

Zero's idea (2026-12-10), built 2026-12-11 in `slider-dashboard/`: a small
app/website dashboard for the slider, so that when 1688 shows the slider, a
notification comes to Zero's phone and he can open the dashboard and solve
the slider from his phone. The dashboard shows the 1688 status (OK /
blocked / paused / unknown) and opens a real headed browser view where Zero
drags the slider with his own finger/touch. The drag must be Zero's real
human touch — no bot or script may move the mouse for him.

**Live test 2026-12-11 ~00:18 Dhaka (dev VM, port 3101): PASS end-to-end**
— `/api/status` ok (loggedIn true), headed browser start (real 1688 search
page, no punish page), screenshot (JPEG 1280x900, viewed), drag relay
(3 points, logged), stop (profile copy deleted, server still answered).
Server stopped afterwards. **Not yet proven:** a real slider solve — no
slider appeared during the test, so Zero dragging a real slider through the
dashboard is unverified until risk control shows one. Full evidence in
`slider-dashboard/README.md`.

**Deploy note for Claude Code:** the dashboard is a second service in the
same repo (`slider-dashboard/`, zero new dependencies — Node built-ins +
`playwright-core` from the scraper install). Run it on the VPS with
`PORT=3100 node server.js` (it starts its own Xvfb if no display), bind
`127.0.0.1` only, and put it behind nginx + auth (or an SSH tunnel) —
never expose it publicly without auth, because it can open a browser
logged in as Zero's 1688 account.

## 17. Slider dashboard app — how it was built (build system)

This section documents how the slider-solve dashboard was built, so Claude
Code (or any engineer) can rebuild, change, or redeploy it on the VPS. The
app lives in `slider-dashboard/` inside this repo.

### 17.1 What the app is

A phone-friendly web dashboard for the 1688 slider problem. When 1688 shows
a slider verification, Zero gets a notification on his phone, opens the
dashboard, and drags the slider himself with his own finger/touch in a real
headed browser. The dashboard only relays Zero's own drag — it never
auto-solves anything. (See §16 / SPECIAL for why the drag must be human.)

### 17.2 How it was built (the process)

1. **Plan first** — a short implementation plan was written before any code
   (`slider-dashboard/PLAN.md`): endpoints, UI, profile-copy rule, pacing,
   and test steps. No code was written before the plan existed.
2. **Test-first (TDD)** — unit tests were written first (`test.mjs`, 29 tests),
   watched failing, then made to pass. Red → green, then refactor.
3. **Zero new dependencies** — the server uses only Node built-in `http`
   plus `playwright-core`, which is already inside the scraper install.
   Express was NOT used (it was only in the sibling `api/node_modules` and
   not resolvable from this folder), so plain `http` was chosen instead.
4. **Verify before claiming done** — every claim was checked with a fresh
   live run: `GET /api/status`, `POST /api/solve/start`, screenshot viewed,
   drag relayed and logged, `POST /api/solve/stop`. 29/29 unit tests pass.
   Test evidence is in `slider-dashboard/output/` (live-status.json,
   live-start.json, live-screenshot.jpg, live-server.log).

### 17.3 Files

| File | What it does |
|------|--------------|
| `slider-dashboard/PLAN.md` | Implementation plan (endpoints, rules, tests) |
| `slider-dashboard/server.js` | HTTP server + all endpoints (no dependencies) |
| `slider-dashboard/public/index.html` | Phone UI (390px-friendly, Bangla + English, big buttons, auto-refresh 30s, Notification API + sound + red banner when blocked/paused, touch-drag on the screenshot) |
| `slider-dashboard/test.mjs` | 29 unit tests (`node test.mjs`) |
| `slider-dashboard/package.json` | `"type": "module"`, no dependencies |
| `slider-dashboard/README.md` | Run instructions, VPS + auth notes, limits, live-test table |
| `slider-dashboard/output/` | Live-test evidence files |

### 17.4 How it works (architecture)

```
Zero's phone (dashboard UI)
        |  HTTPS (nginx + auth) or SSH tunnel
        v
  Dashboard server (Node, PORT=3100, binds 127.0.0.1)
        |  GET /api/status -> ./1688.sh daemon status (max 1 check / 30s, cached)
        |  POST /api/solve/start -> headed Chromium under Xvfb,
        |      using a COPY of the logged-in profile (/tmp/slider-profile-<pid>,
        |      deleted on stop) — never the live ~/.1688 profile
        |  GET /api/solve/screenshot -> latest JPEG of that browser
        |  POST /api/solve/drag -> Zero's touch points forwarded as
        |      Playwright mouse down/move/up (many small steps) — relay only
        |  POST /api/solve/stop -> closes browser, deletes profile copy
```

Rules baked into the server: one solve session at a time (second start
returns 409); status checks are throttled to 30s; the drag endpoint accepts
only points from Zero's touch — no canned trajectory, no auto-solve.

### 17.5 Deploy it on the VPS

```bash
# 1. Copy the whole project (dashboard is inside it) — see §2.
# 2. No install step: zero new dependencies. Verify Playwright is present
#    (run from the project root, or from slider-dashboard/ use ../node_modules):
ls ../node_modules/playwright-core  # must exist (comes with the 1688-cli install)

# 3. Run it (it starts its own Xvfb on :99 if no DISPLAY):
cd ~/1688-scraper/slider-dashboard
PORT=3100 node server.js
# or: xvfb-run -a PORT=3100 node server.js

# 4. systemd service (second service, next to the API in §8):
#    /etc/systemd/system/slider-dashboard.service
#    [Unit]
#    Description=1688 slider-solve dashboard
#    After=network.target
#    [Service]
#    WorkingDirectory=/opt/1688-scraper/slider-dashboard
#    ExecStart=/usr/bin/node server.js
#    Environment=PORT=3100
#    Restart=on-failure
#    [Install]
#    WantedBy=multi-user.target
sudo systemctl daemon-reload
sudo systemctl enable --now slider-dashboard

# 5. nginx + auth (same pattern as §9): proxy / to 127.0.0.1:3100 behind
#    basic auth or an SSH tunnel. NEVER expose port 3100 publicly without
#    auth — it can open a browser logged in as Zero's 1688 account.

# 6. Test on the VPS (same as the 2026-12-11 live test, one live load only):
curl http://127.0.0.1:3100/api/status
# expect: {"status":"ok","loggedIn":true,...} (or "blocked"/"paused" if risk control is active)
node test.mjs   # expect: 29/29 pass
```

### 17.6 What is NOT proven yet

No slider appeared during the 2026-12-11 live test — the headed browser was
trusted and the real search page loaded. So Zero dragging a REAL slider
through the dashboard is still unverified until risk control actually shows
one. Everything around it (status, start, screenshot, drag relay, stop)
works and was verified live. Do not claim a real slider solve works until
one has actually been dragged through the dashboard.
