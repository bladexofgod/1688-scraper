# 1688 Scraper API

RapidAPI-style read-only REST API on top of the free `1688-cli`
(v0.1.47) — the same scraper in `../README.md`. Built so Zero's
website (Lucky Original Export) can plug 1688 search in without
paying for the official 1688 API.

> **Live status on this VM — 2026-12-10, updated after login + full test:**
> The old tunnel blocker is fixed (local forward proxy, see
> `../INSTALL_LOG.md` §8) and QR login succeeded 22:42 Dhaka
> (nick `tb205659634595`). Live calls now reach 1688 and return real
> data — but 1688 risk control is close: ~6 live calls in 7 min
> triggered `RISK_CONTROL` + a daemon pause. The API therefore enforces
> human pace: live calls must be ≥60s apart (`429 TOO_SOON` if sooner),
> and `/v1/research` refuses with `503 DAEMON_PAUSED` while the daemon
> is paused. `/health` was fixed (2026-12-10) to use the local CLI
> (`../1688.sh`) — it previously reported `logged_in:false` while
> logged in. Search defaults to relevance sort. See
> `../TEST_REPORT.md` "Retest" + "Deploy test" for the latest results.

## Run locally

```bash
cd api
npm install
cp .env.example .env   # then set a long random API_KEY (openssl rand -hex 32)
npm start              # http://localhost:3000
```

Env vars (see `.env.example`):

| Var | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listen port |
| `API_KEY` | *(required)* | Secret key clients send as `X-API-Key`. Keep it server-side only. |
| `MOCK_1688` | `0` | `1` = return sample data, no live 1688 calls. `0` = run the real CLI. |
| `CLI_1688_BIN` | `../1688.sh` | Path to the 1688 CLI entry point. Default is the local install next to this API — do NOT point it at a bare global `1688` on this VM (no such binary exists). |

## Auth

Every `/v1/*` route needs the header:

```
X-API-Key: <your key>
```

No key / wrong key → `401 {ok:false, code:"UNAUTHORIZED", ...}`.
`/health` needs no auth. **Never put the key in browser JavaScript** —
call this API from your website's server (see `website-example.js`).

Rate limit: 30 requests/min per key (in-memory). Over it →
`429 {ok:false, code:"RATE_LIMITED", ...}`.
Cache: identical GETs are cached in memory for 10 minutes.
Concurrency: live CLI calls run **one at a time** (a queue/mutex) —
the 1688-cli daemon is serial, and 1688 risk control punishes bursts.
**Pace guard:** live page-load calls must be ≥60s apart — a second
call sooner gets `429 {ok:false, code:"TOO_SOON", ...}` with a
retry-after in the message. `/v1/research` additionally refuses with
`503 DAEMON_PAUSED` (with `paused_until`) while the daemon is paused
for risk control. These refusals protect the login session — do not
work around them by calling faster.

## Endpoints

All JSON. Success: `{ok:true, mock:<bool>, data:{...}}`.
Error (everywhere): `{ok:false, code, message, details?}`.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/health` | No auth. `{ok, version, mode: live\|mock, logged_in, logged_in_cached, reachable_1688, last_probe, last_error}`. `reachable_1688` is `null` until a live call has been tried in this run. `logged_in_cached:true` means the answer came from the cached session file (`~/.1688/state.json`) because the CLI refuses `whoami` while the daemon is paused — the login is still valid. |
| GET | `/v1/search?keyword=牛仔夹克&max=20&sort=relevance&price_min=&price_max=&province=&city=&verified=&min_turnover=&exclude_ads=1` | Keyword search. `sort` defaults to **relevance** (best-selling returned price/supplier/orderCount as null in the 2026-12-10 live test). `verified`: any \| factory \| business \| super-factory. |
| POST | `/v1/image-search` | Multipart file field `image` (max 10 MB, deleted after the call) **or** JSON `{image_url, max}`. |
| GET | `/v1/offer/:id` | One offer detail (`--pro`): priceTiers, attributes, packageInfo, SKUs. |
| GET | `/v1/offers?ids=628196518518,967417789506` | Batch offer detail. |
| GET | `/v1/offers/:id/compare?with=967417789506` | Compare two or more offers. |
| GET | `/v1/suppliers/search?keyword=牛仔夹克&factory_only=1&min_years=3&min_repeat_rate=0.4&min_response_rate=0.6&province=&city=&max=20` | Supplier/company search. |
| GET | `/v1/suppliers/:id` | Inspect one supplier by offerId or `b2b-*` memberId. |
| GET | `/v1/research?keywords=牛仔夹克,牛仔外套&max_per_query=50&sort=relevance&enrich=top:5` | Multi-keyword research. **Slow in live mode — up to 300s.** Not cached. Refuses with `503 DAEMON_PAUSED` while the daemon is paused, and `429 TOO_SOON` <60s after the last live call. |
| GET | `/v1/reviews/:offerId` | Live reviews via `../reviews-probe.mjs` (Playwright, reads the offer's 评价 tab). Verified 2026-12-10: rating 4.3, 50+ positive reviews, real review text. Slow (~60–90s), cached 10 min. Returns an empty list (not fake data) when no reviews are found. |
| GET | `/v1/catalog?keyword=牛仔夹克&max=20` | Same as search, plus a note: catalog access is systematic keyword-by-keyword research, **not** a bulk dump of all of 1688. |

## Curl examples (mock mode)

```bash
KEY=$(grep '^API_KEY=' .env | cut -d= -f2)

curl localhost:3000/health

curl -H "X-API-Key: $KEY" \
  "localhost:3000/v1/search?keyword=denim%20jacket&max=20&sort=best-selling"

curl -H "X-API-Key: $KEY" localhost:3000/v1/offer/628196518518

curl -H "X-API-Key: $KEY" \
  "localhost:3000/v1/offers?ids=628196518518,967417789506"

curl -H "X-API-Key: $KEY" \
  "localhost:3000/v1/offers/628196518518/compare?with=967417789506"

# image search by upload (a jacket photo)
curl -H "X-API-Key: $KEY" -F "image=@../images/jacket.jpg" \
  "localhost:3000/v1/image-search?max=20"

# image search by URL
curl -H "X-API-Key: $KEY" -H "Content-Type: application/json" \
  -d '{"image_url":"https://example.com/jacket.jpg","max":20}' \
  localhost:3000/v1/image-search

curl -H "X-API-Key: $KEY" \
  "localhost:3000/v1/suppliers/search?keyword=denim%20jacket&factory_only=1"

curl -H "X-API-Key: $KEY" localhost:3000/v1/suppliers/b2b-sample-denimworks

curl -H "X-API-Key: $KEY" \
  "localhost:3000/v1/research?keywords=denim%20jacket,hooded%20jacket&max_per_query=20"

curl -H "X-API-Key: $KEY" localhost:3000/v1/reviews/628196518518  # -> live review data (slow, ~60-90s)
curl localhost:3000/v1/search?keyword=x                            # -> 401
```

## Mock vs live

- **Mock (`MOCK_1688=1`)** — returns 3 sample denim-jacket offers
  (priceTiers, MOQ, supplier, images) and 2 sample suppliers, with
  `"mock":true`. Use this while building the website. The data is
  invented — do not show it to customers as real prices.
- **Live (`MOCK_1688=0`, default)** — shells out to `../1688.sh`
  (local 1688-cli) with a 120s timeout (300s for research). It never
  returns fake success. Upstream states map to
  `503 NOT_LOGGED_IN` (run `1688 login` on the host),
  `502 NETWORK_ERROR` (host cannot reach 1688 — the old VM tunnel
  failure, now fixed here with the local forward proxy),
  `502 RISK_CONTROL` (solve the slider manually, headed, on the host),
  `429 TOO_SOON` (live calls must be ≥60s apart) and
  `503 DAEMON_PAUSED` (research only, while the daemon is paused).

## Deploy — do NOT use Vercel serverless

This API needs a persistent Chrome, a logged-in `~/.1688` session,
and 30–120s runs. Serverless (Vercel functions, etc.) cannot do that.
Deploy to an always-on host: **Railway, Render, Fly.io, or a small VPS.**
Recommended: **Railway** (simplest Dockerfile deploy + persistent volume).

### Railway (recommended)

1. Push this `api/` folder to a Git repo (do **not** commit `.env`).
2. Railway → New Project → Deploy from GitHub → pick the repo.
   Railway detects the `Dockerfile` automatically.
3. Add a **Volume** mounted at `/root/.1688` (this is where the
   1688 login session lives — without it, login is lost on redeploy).
4. Set variables: `API_KEY=<long random key>`, `MOCK_1688=0`, `PORT=3000`.
5. Deploy, then log in **once on the host**:
   - Railway has no interactive terminal for a QR scan, so log in from
     your own computer first if you have the same setup, **or** use a
     VPS (below) for the first login and copy `~/.1688` to the volume.
   - Easiest reliable path: do the first `1688 login` on a VPS where
     you can run `1688 login --headed` / see the QR, then keep that
     VPS as the host.
6. Check `https://<your-app>/health` — `logged_in` should be `true`
   and `reachable_1688` should become `true` after one successful search.

### Render

1. New → Web Service → from your Git repo, Runtime: Docker.
2. Add a **Persistent Disk** mounted at `/root/.1688` (1 GB is enough).
3. Environment: `API_KEY`, `MOCK_1688=0`, `PORT=3000`.
4. Same login note as Railway — first login is easiest on a machine
   you can see the QR on; copy the `~/.1688` profile to the disk.

### Fly.io / VPS

```bash
# on the host (Ubuntu/Debian VPS with Node 24):
npm i -g 1688-cli
# fix the Playwright headless shell if doctor complains:
$(npm root -g)/1688-cli/node_modules/.bin/playwright install chromium
1688 login          # scan the QR with the 1688 app (300s window)
1688 whoami         # should show loggedIn: true
# then run this API (PM2 or systemd), with API_KEY + MOCK_1688=0 in env,
# and keep ~/.1688 on a persistent disk.
```

## Files

| File | What it is |
| --- | --- |
| `server.js` | The API (Express, no paid deps) |
| `mock-data.js` | Sample offers/suppliers for mock mode |
| `package.json` | Deps: `express`, `multer` |
| `.env` | **Your real key — never commit, never share** (mode 600) |
| `.env.example` | Template for `.env` |
| `openapi.yaml` | OpenAPI 3 spec for all endpoints |
| `website-example.js` | Copy-paste `fetch()` snippet for the website (server-side) |
| `Dockerfile` | `node:24` + 1688-cli + Playwright Chromium |
| `uploads/` | Temp image uploads (deleted after each call, gitignored) |

## What it does NOT do

No cart, no checkout, no seller messages, no orders — read-only.
No captcha bypass. No fake reviews — `/v1/reviews` returns real probe data or an empty list, never invented reviews.
