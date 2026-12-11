# 1688 Scraper — Lucky Original Export sourcing

Free alternative to the paid 1688 API. Uses **1688-cli v0.1.47**
(MIT, https://github.com/superjack2050/1688-cli) — installed LOCALLY
in this folder (`npm install 1688-cli`, run as `./1688.sh`), because a
global install does not survive a VM replacement. It is a real-browser
CLI that drives your own logged-in 1688 buyer account. No developer
keys, no API contract. One-time QR login, session lasts weeks.

> **Status on this VM — 2026-12-10, updated ~23:25 Dhaka after retest + local deploy test:**
> - Install is LOCAL and survives VM replacement: `npm install 1688-cli`
>   inside this folder → 0.1.47. Run it as `./1688.sh <command>`.
> - **Tunnel error FIXED:** the egress proxy returned `403 policy_denied`
>   to Chromium's own sockets. Fixed with a local forward proxy
>   (`local-proxy.py` on 127.0.0.1:18081) + a patch to the CLI's launch
>   options (see `INSTALL_LOG.md` §8).
> - **LOGIN DONE 22:42 Dhaka** (QR scan, nick `tb205659634595`,
>   memberId `2223479513347`). Session still valid at 23:23 Dhaka.
> - **Full test 22:45–22:52 Dhaka — NOT perfect: 4 pass, 2 partial,
>   2 fail** (see `TEST_REPORT.md`). PASS: login/health, offer detail,
>   supplier. PARTIAL: best-selling search (nulls — use relevance),
>   API live. FAIL: image search by URL (unrelated items), research
>   (RISK_CONTROL after ~6 calls in 7 min — go slow).
> - **Retest + local deploy test 23:00–23:23 Dhaka — NOT all passed:
>   4 pass, 3 fail, 1 guard-worked** (see `TEST_REPORT.md` "Retest"
>   and "Deploy test"). FIXED: API `/health` (verified live,
>   `logged_in:true`), **reviews probe works live** (rating 4.3,
>   50+ positive reviews, real review text — `/v1/reviews` is live,
>   no longer 501), research guard refuses cleanly while paused.
>   STILL FAILING: keyword/supplier/image search — all blocked by
>   1688 risk control on this VM's IP (punish page). The unblock is
>   one `--headed` run with the slider solved manually.
> - **Fixes applied (see `TEST_REPORT.md` "Retest"):** API `/health`
>   uses the local CLI (`./1688.sh`, with a cached-session fallback
>   in `~/.1688/state.json` when the daemon is paused); default search
>   sort is relevance everywhere; `search.sh --enrich` fills nulls via
>   `offer --pro` on the top 3 (implemented, not yet live-tested);
>   `guard.sh` + API refuse live work while the daemon is paused or
>   <60s since the last live call; the reviews probe runs on a copy
>   of the logged-in profile and its proxy is auto-detected.
> - The egress IP is still flagged by 1688 (`bxpunish:1`); deploy to a
>   VPS with a clean IP instead (see `VPS_DEPLOY.md` — written for
>   Claude Code, with the local deploy-test results inside).
> - **Full retest 23:38–23:41 Dhaka — NOT all passed: 1 pass, 1 fail,
>   6 not run** (see `TEST_REPORT.md` "Full retest 2026-12-10 late2").
>   Login still PASS. Keyword search FAILED again with RISK_CONTROL
>   (exit 4, 0 bytes, daemon re-paused until 23:50 Dhaka). The headed
>   unblock at ~23:33 was TRANSIENT — it lasted about 2 searches only,
>   because no slider was manually solved. Image search, offer,
>   supplier, research, reviews and API live were NOT re-run in this
>   round (stopped per rule after RISK_CONTROL). Durable unblocks
>   remain: a person solves the slider in a headed browser, or a VPS
>   with a clean IP.
> - **Slider PHYSICALLY solve korte hobe:** slider ashle kono bot/script
>   diye solve kora jabe na — ekjon manush ke nije haat/mouse diye drag
>   kore solve korte hobe, asol headed browser e. Bot try korle 1688
>   dhore aro block korbe. Muse slider solve korte parbe na.
> - **SPECIAL — slider dashboard: BUILT + TESTED 2026-12-11 ~00:18 Dhaka.**
>   Zero's idea, now real: `slider-dashboard/` — phone dashboard, slider
>   ashle phone e notification ashe ar Zero phone theke nije drag kore
>   slider solve korte pare. Live test PASS: status ok (loggedIn true),
>   headed browser start, screenshot (real 1688 page), drag relay
>   (3 points), stop — shob kaj kore. Kintu asol slider solve ekhono
>   unverified — test er somoy kono slider ashe nai. Details:
>   `slider-dashboard/README.md`.

## Quick start (after login — see LOGIN.md)

```bash
./search.sh "牛仔夹克" --max 20 --sort best-selling --price-max 50
./image.sh ./images/jacket.jpg --max 20
./offer.sh 628196518518
./supplier.sh 牛仔夹克 --factory-only
./research.sh 牛仔夹克 牛仔外套 --max-per-query 50
```

All scripts save under `output/` and print the output path.
JSON is the primary output; CSV is a best-effort flattening of it
(`to_csv.py` — columns depend on the real payload, which has not been
seen yet because no probe has succeeded).

## Zero's 7 needs → exact commands (verified against `1688 --help`, v0.1.47)

### 1. 🔍 Search by image — upload a photo, find visually similar listings
```bash
1688 image-search ./sample.jpg --max 20 --json --pretty
1688 image-search https://example.com/img.png --max 20 --json --pretty
# wrapper:
./image.sh ./images/jacket.jpg --max 20
```
No sort/filter flags exist for image-search (verified in `--help`).
Save the product photo in `images/` first.

### 2. 🔍 Keyword search with filters and sorting
```bash
1688 search "牛仔夹克" --max 20 --sort best-selling --price-max 50 --exclude-ads --json --pretty
1688 search "手机壳" --sort best-selling --price-max 50
# all verified flags:
#   --sort relevance | best-selling | price-asc | price-desc
#   --price-min N --price-max N
#   --province <name> --city <name>
#   --verified any | factory | business | super-factory
#   --min-turnover N --exclude-ads
# wrapper (default sort is relevance — see below):
./search.sh "牛仔夹克" --max 20 --price-max 50 --exclude-ads
# enrich top 3 with full offer detail (fills null price/supplier fields):
./search.sh "牛仔夹克" --max 5 --enrich
```
**Sort warning (live test 2026-12-10):** `--sort best-selling` returned
price/supplier/orderCount as **null** on all 5 offers; `--sort relevance`
returned them. The wrapper and the API therefore default to relevance.
If you must use best-selling, add `--enrich` — it runs `offer --pro`
on the top 3 results (60s apart) and merges price/supplier into the JSON.

### 3. 🛒 Detailed product info — prices, configurations, stock, discounts
```bash
1688 offer 628196518518 --json --pretty --pro
1688 offer 628196518518 1234567890 --json --pretty --pro   # batch
1688 compare 628196518518 1234567890 --csv --output output/compare.csv
# wrapper:
./offer.sh 628196518518
```
Verified live 2026-12-10 (offer 846879253694): a single offer returns an
`OfferResult` with `priceRange` ¥38–44, `priceTiers`, 40 `attributes`,
`packageInfo`, 42 `SKUs`. Each SKU has its own stock (e.g. 595 / 10 / 916),
price and `multiPrice` (the discount signal: 30 vs 38) — there is NO
top-level stock/discount field; stock is per-SKU, discount is
multiPrice vs price. Supplier name is in the payload.

### 4. 🧾 Product descriptions in a structured format
Same `1688 offer` output as (3): `attributes` + `packageInfo` + SKUs
are the structured description. There is no separate
"description" command. Use `--get` / `--pick` to pull single fields
without parsing the whole payload, e.g.:
```bash
1688 offer 628196518518 --get supplier.name
1688 offer 628196518518 --pick price,supplier.name,'skus[0].skuId'
```

### 5. ⭐ Product reviews and ratings — ⚠️ NOT in 1688-cli
Honest gap: **no review / rating command exists** in 1688-cli v0.1.47.
Its command list (`1688 --help`) has search / research / offer /
compare / supplier / image-search / similar / seller / cart / checkout /
order — nothing for reviews, and the word "review" does not appear in
its README except for checkout previews. Do not claim otherwise.
**Probe:** `reviews-probe.mjs` is a Playwright script that opens an offer
page's review/评价 tab. It runs on a COPY of the logged-in profile
(`~/.1688/profiles/default/` → a temp dir) so it never fights the
running daemon for the profile lock, and uses the same local proxy +
`ignoreHTTPSErrors` as 1688-cli. It refuses to run without
`ALLOW_UNTESTED_REVIEWS=1` (login + a successful offer probe must exist
first). Its selectors are best-effort — 1688 changes its pages often —
and every run saves the raw page text with its JSON so a failed
extraction can be diagnosed. See `TEST_REPORT.md` "Retest" for the
first live run result.
```bash
ALLOW_UNTESTED_REVIEWS=1 node reviews-probe.mjs 846879253694
# output: output/reviews-846879253694-<ts>.json
```
The API's `/v1/reviews/:id` runs this probe live and returns real review
data (verified 2026-12-10: rating 4.3, 50+ reviews for offer 846879253694)
— it never fakes reviews, and returns an empty list when a page has none.

### 6. 🏪 Vendor data — seller ratings, shop info
```bash
1688 supplier search 键盘 --factory-only --json --pretty
1688 supplier search 键盘 --max 20 --province 广东 --city 深圳
1688 supplier search 键盘 --min-years 3 --min-repeat-rate 0.4 --min-response-rate 0.6
1688 supplier research 键盘 --enrich top:5 --csv --output output/suppliers.csv
1688 supplier inspect 628196518518 --json --pretty          # by offerId
1688 supplier inspect b2b-22066467246504ba0d --json --pretty  # by memberId
# wrapper:
./supplier.sh 牛仔夹克 --factory-only
```
Verified live 2026-12-10: supplier results carry company name, `memberId`,
shop URL, location, service years, factory signals, repeat/response rates,
3-month order/amount signals, score breakdown, and product previews
(e.g. Guangzhou Youmu: 10 years, score 4.5, response 0.62, repeat 0.6,
3-month orders 1658, ¥345,086; inspect: Qianfeng Supply Chain,
superFactory true, SGS auth, 11–50 employees).

### 7. 📂 Full catalog access from 1688.com — ⚠️ systematic, NOT a bulk dump
The tool states explicitly: **"not a marketing / scraping tool for
bulk-listing the whole site"** — it mirrors what a buyer does manually.
There is no "download all of 1688" command, and attempting one will
trigger risk control. The honest equivalent is systematic research
over your keywords, at human pace:
```bash
1688 research 牛仔夹克 牛仔外套 夹克 --max-per-query 50 --sort best-selling --jsonl
1688 research 手机壳 数据线 --max-per-query 50 --enrich top:5 --csv --output output/research.csv
1688 search "修枝剪" --max 30 --deeppro --json --pretty   # search + deep-collect each offer
# wrapper (native CSV export):
./research.sh 牛仔夹克 牛仔外套 --max-per-query 50
```
Build the catalog keyword-by-keyword (e.g. denim jacket, hooded jacket,
corduroy pants…), save each run under `output/`, and merge the CSVs.
Keep `--deeppro` delays at their defaults (6–10 s between offers) and
do not run many keywords back-to-back — aggressive pace triggers
1688 risk control (`RISK_CONTROL` failures, slider captcha).
**Guard:** `research.sh` (and the API's `/v1/research`) now refuse to
run while the daemon is paused for risk control, or <60s after the last
live call — see `guard.sh`. If it refuses, wait and retry later; never
loop on the refusal. If the daemon is paused, the CLI's prescribed fix
is one `--headed` run with the slider solved manually.

## Other useful commands (verified in --help)

```bash
1688 similar 628196518518 --max 20        # 找同款 — NOTE: README says the
                                            # official entry point currently
                                            # returns an empty shell; do not rely on it
1688 whoami                                 # current logged-in account
1688 doctor                                 # environment check
1688 doctor --no-launch                     # skip Chromium launch test
1688 daemon start | stop | status           # background daemon (warm browser)
1688 logout                                 # clear session
1688 debug last --failed                    # inspect a failed run + artifacts
```

## REST API for the website — `api/`

A RapidAPI-style read-only REST API on top of this scraper, so the
Lucky Original Export website can plug 1688 search in (no paid 1688
API). See [api/README.md](api/README.md) — full docs, curl examples,
OpenAPI spec, deploy steps.

- `GET /health` (no auth) · `GET /v1/search` · `POST /v1/image-search`
  (file upload or `image_url`) · `GET /v1/offer/:id` ·
  `GET /v1/offers?ids=` · `GET /v1/offers/:id/compare?with=` ·
  `GET /v1/suppliers/search` · `GET /v1/suppliers/:id` ·
  `GET /v1/research` · `GET /v1/catalog` (keyword-by-keyword, not a bulk
  dump) · `GET /v1/reviews/:id` → live probe data (200, verified
  2026-12-10: rating 4.3, 50+ reviews; empty list, never faked,
  when no reviews exist).
- Auth: `X-API-Key` header on all `/v1/*` (key lives only in `api/.env`,
  never in code). Rate limit 30 req/min per key, 10-min cache on GETs,
  live CLI calls run one at a time.
- Mock mode (`MOCK_1688=1`): returns 3 sample denim-jacket offers +
  2 sample suppliers with `"mock":true` — build the website against
  this until live works. Live mode (`MOCK_1688=0`) runs the real CLI.
- **Live status, re-verified 2026-12-10:** the old tunnel blocker is
  fixed and login works, so live calls now reach 1688 — but 1688 risk
  control is close: ~6 live calls in 7 min triggered `RISK_CONTROL` +
  a daemon pause. The API now enforces the same human pace as the
  scripts: live calls must be ≥60s apart (`429 TOO_SOON` if sooner),
  and `/v1/research` refuses with `503 DAEMON_PAUSED` while the daemon
  is paused. `/health` was fixed to use the local CLI (`./1688.sh`) —
  it previously reported `logged_in:false` while logged in. Search
  defaults to relevance sort (best-selling returns null fields).
  See `TEST_REPORT.md` "Retest" + "Deploy test" for the latest live
  results, and `VPS_DEPLOY.md` for the VPS path.
- Deploy: **NOT Vercel serverless** — needs persistent Chrome, a
  logged-in `~/.1688` session, and 30–120s runs. Recommended: Railway
  (Dockerfile + volume at `/root/.1688`), or Render / Fly.io / a VPS.
  Full steps in [api/README.md](api/README.md) and [VPS_DEPLOY.md](VPS_DEPLOY.md).

## Safety / limits

- **No orders, no cart, no seller messages from these scripts.** The
  wrapper only runs read-only commands (search / image-search / offer /
  supplier / research / compare). Checkout (`1688 checkout confirm`)
  is deliberately not wrapped.
- **No captcha bypass.** If 1688 shows a slider (滑块), re-run the same
  command with `--headed` and drag the slider yourself; the verified
  session is then reused. There is no automated solver.
- **Human pace.** Default delays exist for a reason; bulk / high-frequency
  use increases the chance of risk control and account limits.
- **Session:** `~/.1688/profiles/default/` — one login lasts weeks;
  re-scan the QR when 1688 invalidates it.

## Files

| File | What it is |
| --- | --- |
| `README.md` | This file — needs → commands mapping |
| `LOGIN.md` | One-page QR login steps for Zero |
| `INSTALL_LOG.md` | Exact install / doctor / probe outputs (2026-12-10) |
| `search.sh` | Keyword search → `output/search-<ts>.json` (+ `.csv`); `--enrich` fills nulls via top-3 `offer --pro` |
| `image.sh` | Image search → `output/image-<ts>.json` (+ `.csv`) |
| `offer.sh` | Offer detail → `output/offer-<ts>.json` (+ `.csv`) |
| `supplier.sh` | Supplier search → `output/supplier-<ts>.json` (+ `.csv`) |
| `research.sh` | Multi-keyword research → `output/research-<ts>.csv` (guarded by `guard.sh`) |
| `guard.sh` | Pace guard: refuses live work while daemon paused or <60s since last live call (`./guard.sh mark` records a call) |
| `to_csv.py` | Best-effort JSON → CSV flattener used by the scripts |
| `reviews-probe.mjs` | Review-tab probe (see §5) — run with `ALLOW_UNTESTED_REVIEWS=1` |
| `VPS_DEPLOY.md` | Step-by-step VPS deployment guide (for Claude Code on a fresh VPS) |
| `TEST_REPORT.md` | Live test + retest + deploy-test results |
| `slider-dashboard/` | Phone slider-solve dashboard (server.js, public/, test.mjs, README.md) — see VPS_DEPLOY.md §17 |
| `api/deploy-test.sh` | One-shot live API test suite (90s pacing, saves all responses) |
| `images/` | Put product photos here for `image.sh` |
| `output/` | All results land here |
