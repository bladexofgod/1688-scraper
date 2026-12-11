# 1688 Scraper + API — Live Test Report

**Date:** 2026-12-10, 22:45–22:52 Dhaka (16:45–16:52 UTC)
**Login:** already done before this test — `whoami` loggedIn true,
memberId `2223479513347`, nick `tb205659634595` (verified 22:42 Dhaka).
No re-login was done in this test.
**Entry point:** `./1688.sh` (local 1688-cli v0.1.47, local proxy
127.0.0.1:18081). One test per feature, human pace, no bulk runs,
no cart/checkout/seller messages, no retries on failure.
**Outputs:** `output/test-2026-12-10/` (files listed per test below).

Verdict rule used: PASS = real 1688 data came back for the feature.
PARTIAL = data came back but a required field was missing.
FAIL = errored, or the data was wrong for the feature.

## Results

| # | Feature | Command | Result | Evidence |
|---|---------|---------|--------|----------|
| 1 | Login / health | `./1688.sh whoami` + `./1688.sh doctor --no-launch` | **PASS** | whoami: loggedIn true, memberId 2223479513347, nick tb205659634595. doctor: ok true, session ok ("tb205659634595 … cached"), daemon running pid 7604, version 0.1.47 latest, last success 16:45:47Z, lastError null. Files: `01-whoami.json`, `01-doctor.json` |
| 2 | Keyword search + sort/filter | `./1688.sh search "denim jacket" --max 5 --sort best-selling --json` | **PARTIAL** | 5 real offers returned, totalBeforeFilter 60. Titles, URLs, images real (e.g. offer 585852912614, "Denim Jacket Women's European Station…", tag "15K+ sold"). BUT on all 5 offers: price text/min/max = null, supplier name = null, location = null, orderCount = null. NOTE: the earlier relevance-sorted search (22:42, before this test) returned full price/supplier/orderCount (¥74 / ¥31 with 2608 orders / ¥51.8), so the null fields look sort/mtop-payload dependent, not a login problem. File: `02-search.json` |
| 3 | Image search | `./1688.sh image-search "https://cbu01.alicdn.com/img/ibank/13322974443_1824218066.jpg" --max 5 --json` (image = women's denim jacket from test 2, offer 585852912614) | **FAIL** | Command ran, imageId `1543808909641700728`, total 60 — but the results are NOT visually similar: #1 "Xiaohongshu's Popular Moldable Green Tea… Pinch Toy", #2 "Pp Injection-Molded Frosted Plastic Milk Tea Cup", #3 "Handmade ball round building blocks", #4 "crispy little seal pinching toy". Zero denim items in the first 5. Price/supplier also null (same as test 2). File: `03-image-search.json` |
| 4 | Offer detail | `./1688.sh offer 846879253694 --json --pretty --pro` | **PASS** | Real detail: priceRange ¥38.00–44.00 (min 38, max 44), minOrderQty 1, mixOrderQty 10, priceTiers [{minQty 1, price 30}, {minQty 1, price 36}], 40 attributes, 42 SKUs. Each SKU has stock (e.g. 595 / 10 / 916), price, multiPrice (discount signal: 30 vs 38), specs, image. Supplier name present: 揭阳市千风供应链有限公司. Caveats: no top-level stock/discount field — stock is per-SKU, discount is multiPrice vs price. File: `04-offer.json` (18,481 bytes) |
| 5 | Supplier data | `./1688.sh supplier search "denim jacket" --max 5 --factory-only --json` + `./1688.sh supplier inspect 846879253694 --json` | **PASS** | Search: 5 suppliers (14 before filter), factory-only. #1 Guangzhou Youmu: 10 service years, composite score 4.5, WW response rate 0.62, repeat rate 0.6, 3-month orders 1658, 3-month amount ¥345,086, address + lat/lng. Inspect: Qianfeng Supply Chain, superFactory true, tpYears 3, medal level 4, SGS third-party auth, address + coordinates, 11–50 employees, profile text, 2000 offers available. Files: `05-supplier-search.json`, `05-supplier-inspect.json` |
| 6 | Research / catalog | `./1688.sh research "denim jacket" --max-per-query 5 --jsonl` | **FAIL** | 0 rows returned (file is 0 bytes), exit 0. `1688 debug last` shows the underlying search failed with code `RISK_CONTROL`, page `normal_1688_page`, URL `https://s.1688.com//selloffer/offer_search.htm/_____tmd_____/punish?...` — 1688's punish page, after 5 consecutive live calls in this test. File: `06-research.jsonl` (0 bytes) |
| 7 | API live mode | `MOCK_1688=0 PORT=3001 npm start` (api/), curl /health, /v1/search, /v1/offer, /v1/reviews, no-key check; server stopped after | **PARTIAL** | /health: 200, ok true, mode live — but `logged_in:false` (WRONG: the API shells out to a global `1688` binary that does not exist on this VM; `./1688.sh whoami` says logged in — API health check bug). /v1/search: **502 RISK_CONTROL** — "1688 showed a verification / risk-control challenge", daemon paused until 16:58:53Z (consequence of test 6). /v1/offer/846879253694: **200, ok true, mock false**, full offer data (offer --pro bypasses the paused daemon). /v1/reviews: **501 NOT_IMPLEMENTED** (by design). No key: **401 UNAUTHORIZED**. Server stopped and confirmed down afterwards. |
| 8 | Reviews / ratings | `1688 --help` grep + API /v1/reviews | **CONFIRMED ABSENT** | No review/rating command in 1688-cli v0.1.47 (the only "review" match in --help is the word "preview" in checkout text). API /v1/reviews returns 501 with an honest message. `reviews-probe.mjs` remains an untested draft — it was NOT run. No fake reviews anywhere. |

## What is NOT perfect

1. **Image search is the biggest functional gap.** It returns data, but the
   results were unrelated toys/cups for a denim-jacket photo. Do not rely
   on it until it is re-tested with a locally uploaded file (this test used
   an image URL) and with a different product photo.
2. **Keyword search in best-selling mode drops price/supplier/orderCount**
   (all null). Relevance mode returned them fine. For the website, prefer
   relevance sort, or enrich top offers via `offer --pro` to fill prices.
3. **Risk control is real and close.** 5–6 live calls in ~7 minutes
   triggered RISK_CONTROL + a punish page, and the daemon paused until
   16:58:53Z. The CLI's own prescribed fix is one `--headed` run with the
   slider solved manually ("subsequent headless calls work for hours").
   Catalog/research must go at human pace with delays — no bulk runs.
4. **API /health `logged_in` is wrong on this VM** (reports false while
   logged in) — fix the health check to use `./1688.sh whoami` / the local
   binary before deploying.
   → **UPDATE 2026-12-10 late retest: FIXED, verified live** (`logged_in:true`,
   see "Retest" row 1). Do not treat this item as still open.
5. **Reviews/ratings: not available at all** — no CLI command, API 501 by
   design, probe untested.
   → **UPDATE 2026-12-10 late retest: FIXED, probe works live** (rating 4.3,
   50+ reviews, `/v1/reviews` now returns 200, see "Retest" row 5). Do not
   treat this item as still open.
6. **API is not deployed anywhere.** It was tested only on localhost:3001
   and stopped afterwards. Railway/VPS deploy + QR login on that host are
   still pending; the deploy host will need its own login and a network
   that reaches 1688.

## Files

- `output/test-2026-12-10/01-whoami.json`, `01-doctor.json`
- `output/test-2026-12-10/02-search.json`
- `output/test-2026-12-10/03-image-search.json`
- `output/test-2026-12-10/04-offer.json`
- `output/test-2026-12-10/05-supplier-search.json`, `05-supplier-inspect.json`
- `output/test-2026-12-10/06-research.jsonl` (0 bytes — RISK_CONTROL)
- This report: `TEST_REPORT.md`

---

# Retest 2026-12-10 late (23:00–23:1x Dhaka / 17:00–17:1x UTC)

Fixes for the problems above, applied then retested one at a time, ≥60s
apart. The daemon was paused for risk control until 17:00:36Z when this
retest started; the first live call (17:00:35Z, 1s before the pause
expired) hit the punish page again and the daemon re-paused until
17:11:14Z. The prescribed unblock is one `--headed` run with the slider
solved manually — that needs a person in a headed browser and was NOT
done here.

| # | Fix | Result | Evidence |
|---|-----|--------|----------|
| 1 | API `/health` logged_in false | **FIXED — verified live** | `api/server.js` now shells to the local CLI (`../1688.sh`, env `CLI_1688_BIN`) instead of a missing global `1688` binary, in both `runCli()` and `/health`. Deploy test 01: `{"mode":"live","logged_in":true,"logged_in_cached":false}`. Extra fix found during testing: the CLI refuses `whoami` while the daemon is paused (DAEMON_PAUSED, empty stdout), so `/health` now falls back to the cached session file `~/.1688/state.json` and reports `logged_in_cached:true` in that case (verified in mock mode while paused). |
| 2 | Best-selling search nulls → default relevance + `--enrich` | **PARTIAL** | `search.sh` defaults to `--sort relevance` when no sort is given; `--enrich` runs `offer --pro` on the top 3 and merges price/supplier (60s apart); `api/server.js` `/v1/search` also defaults to relevance. Live retest FAILED: `./search.sh "denim jacket" --max 3` at 17:00:35Z returned 0 bytes, `RISK_CONTROL`, punish page (`output/search-20261210-170035-295edd47.json`, 0 bytes). Relevance sort itself was already proven in the 22:42 search (full price/supplier/orderCount), so the default is right — the retest was blocked by risk control, not by the fix. `--enrich` was implemented but NOT live-tested (would add 3 more live calls during a risk-control pause). |
| 3 | Image search by URL returned unrelated items | **STILL FAILING (blocked by risk control, no verdict)** | Test photo: Zero's own `images/test-denim.jpg` (copy of `zero-export-page/images/sample-1.jpg` — two Urban Man denim jackets, light grey front + brown back, verified visually). CLI retest 17:11:33Z (after the pause expired): 0 bytes, `STABLE_LOCATOR_NOT_FOUND` — 1688 served the punish page (`output/image-20261210-171132-db7fe050.json`). API retest also failed (`DAEMON_PAUSED`, file never sent). Whether a local file beats a URL is **still unproven**; needs the headed slider solve first, then one re-run. |
| 4 | Research RISK_CONTROL | **PASS (guard) / live research not re-run** | `guard.sh` (new) refuses while the daemon is paused or <60s since the last live call. Verified live: `./research.sh "denim jacket" --max-per-query 3` at 17:01:50Z → `REFUSED: 1688 daemon is paused for risk control until 2026-12-10T17:11:14.614Z (in 564s)`, exit 3, **no live call made**. `research.sh` now defaults to relevance sort and calls the guard first; `api/server.js` `/v1/research` refuses with `503 DAEMON_PAUSED` (with `paused_until`) and `429 TOO_SOON` <60s after a live call. A tiny live research was NOT re-run (would risk another punish). |
| 5 | Reviews absent | **FIXED — probe works live** | `reviews-probe.mjs` rewritten: runs on a COPY of the logged-in profile (no daemon lock fight), same local proxy + `ignoreHTTPSErrors` as 1688-cli, proxy auto-detected (direct on a VPS without one). Live run 17:03:54Z for offer 846879253694: `status:"ok"`, `tabClicked:true`, page loaded with real review content. First run's structured fields were null, so parsing was fixed (rating from the bare `4.3` before `质量挺好的`, count from `50+人好评`, review items from masked-username lines) and verified **offline** against the saved page text: rating **4.3**, reviewCount **50 (approx, "50+")**, 1 real review (`y**2`, `1件`, "宝贝收到啦，质量杠杠的，穿着舒服又大气…"). Output: `output/reviews-846879253694-2026-12-10T17-03-23.json`. `api/server.js` `/v1/reviews/:id` now runs the probe live (pace-guarded, cached) instead of 501 — live API check in Deploy test below. |
| 6 | Docs | **DONE** | `README.md` status + §§2/3/5/6/7/API, `api/README.md` (health fix, default sort, pace guard, reviews), `api/openapi.yaml` (sort default, research 429/503, reviews 200) updated. `VPS_DEPLOY.md` written (see below). |

## Deploy test 2026-12-10 late

Local API deploy test, 23:12–23:23 Dhaka / 17:12–17:23 UTC. Run with
`api/deploy-test.sh` (live mode, `MOCK_1688=0 PORT=3001`, one call per
90s). Step outputs in `output/deploy-test-2026-12-10/` (`00-no-key.json`
… `07-research.json`, `server.log`). Server was stopped afterwards and
confirmed down (`curl /health` → connection refused).

**Verdict: NOT all tests passed — 4 pass, 3 fail, 1 guard-worked.** The
three failures are all the same root cause: the dev VM's egress IP is
flagged by 1688 and its search page keeps serving the punish page
(`s.1688.com/.../punish`). The pause-expiry at 17:11:14Z did NOT clear
it — the very first search after expiry (17:00:35Z and 17:11:33Z) hit
the punish page again. The prescribed unblock is one `--headed` run
with the slider solved manually; that needs a person in a headed
browser and was not done here.

| # | Endpoint | Result | Evidence |
|---|----------|--------|----------|
| 00 | `GET /v1/search` (no key) | **PASS** | `401 UNAUTHORIZED` as expected. |
| 01 | `GET /health` | **PASS** | `{"mode":"live","logged_in":true,"logged_in_cached":false}` — the CLI `whoami` worked live this time, so the health fix is verified end-to-end (not just the cached fallback). |
| 02 | `GET /v1/reviews/846879253694` | **PASS** | Real data: rating 4.3, reviewCount 50 (approx, "50+人好评"), 1 real review (`y**2`, `1件`, "宝贝收到啦，质量杠杠的，穿着舒服又大气…"). The probe-based endpoint works live. |
| 03 | `GET /v1/offer/846879253694` | **PASS** | Full detail: ¥38–44, 40 attributes, 42 SKUs with per-SKU stock, `saledCount` 397, supplier 揭阳市千风供应链有限公司. |
| 04 | `GET /v1/search?keyword=denim%20jacket&max=3` | **FAIL** | `502 RISK_CONTROL` — "1688 showed a verification / risk-control challenge." Search page punished. |
| 05 | `GET /v1/suppliers/search?keyword=denim%20jacket` | **FAIL** | `502 CLI_ERROR` — `DAEMON_PAUSED until 2026-12-10T17:28:35.323Z` (daemon re-paused after the search hit). |
| 06 | `POST /v1/image-search` (local `images/test-denim.jpg`) | **FAIL** | `502 CLI_ERROR` — same `DAEMON_PAUSED`; the file was never sent to 1688 (upload temp file cleaned up). |
| 07 | `GET /v1/research?keywords=denim%20jacket&max_per_query=3` | **GUARD WORKED** | `503 DAEMON_PAUSED` with `paused_until` — the API refused to run research while the daemon was paused. No live call was made. Correct behaviour, not an endpoint failure. |

What this proves: the API server, auth, health check, offer detail and
the new reviews probe all work live against real 1688 data. Keyword
search, supplier search and image search are blocked only by the
risk-control punish on this VM's IP — not by API code. A fresh VPS
with a clean IP should be tested with the same `deploy-test.sh`
before judging those endpoints.

### Retest rows 1 and 3 — final outcomes (from the deploy test)

- **Fix 1 (API health): now fully verified live.** `/health` returned
  `logged_in:true` with `logged_in_cached:false` in live mode — the
  CLI `whoami` path works. (The cached-session fallback in
  `~/.1688/state.json` was also verified separately in mock mode while
  the daemon was paused: `logged_in:true, logged_in_cached:true`.)
- **Fix 3 (image search, local file): STILL FAILING — blocked by risk
  control, not tested to a verdict.** CLI retest 17:11:33Z with
  `./images/test-denim.jpg` returned 0 bytes, `STABLE_LOCATOR_NOT_FOUND`,
  because 1688 served the punish page (`output/image-20261210-171132-db7fe050.json`,
  0 bytes). API retest never reached 1688 (`DAEMON_PAUSED`). Whether a
  local file beats a URL is therefore **still unproven** — it needs the
  headed slider solve first, then one re-run. The earlier URL test's
  unrelated results (tea toy, milk-tea cup) remain the only image-search
  data point.


---

## Full retest 2026-12-10 late2 (after headed unblock) — 23:38–23:41 Dhaka

**Verdict: NOT all passed. 1 pass, 1 fail, 6 not run.** The headed unblock was
**transient** — it did not last.

What happened: the headed run at ~23:33 Dhaka (`xvfb-run -a ./1688.sh search
"denim jacket" --max 3 --headed`) returned 3 real offers and one follow-up
headless search worked (daemon lastError null, consecutiveFailures 0). But the
next headless search at 23:40:42 Dhaka (17:40:42Z) hit RISK_CONTROL again —
exit code 4, 0-byte output, error artifact
`~/.1688/runs/2026-12-10T17-40-30-409Z-search/error.txt`:
"Aliyun risk control triggered (slider verification). Run once with --headed
to solve it manually". Daemon re-paused until 17:50:42Z (23:50 Dhaka),
consecutiveFailures 1, lastFailureKind risk_challenge. No slider was manually
solved in the 23:33 headed run (none appeared), so the daemon's prescribed
fix — one `--headed` run with the slider solved manually by a person — has
still not happened. Each failed search extends the block; do not hammer
search to "test through" it.

| # | Feature | Result | Evidence |
|---|---------|--------|----------|
| 1 | Login / health | **PASS** | whoami loggedIn true, memberId 2223479513347, nick tb205659634595; doctor ok true, daemon pid 2919, lastError null, pausedUntil null at check time. Files: output/test-2026-12-10-late2/01-whoami.json, 01-doctor.json. |
| 2 | Keyword search, relevance | **FAIL** | Exit 4, 0 bytes, RISK_CONTROL at 17:40:42Z. File: output/test-2026-12-10-late2/02-search.json (0 bytes). |
| 3 | Image search (local file) | **NOT RUN** | Live testing stopped after test 2 per stop rule (RISK_CONTROL → stop immediately, no retries). |
| 4 | Offer detail | **NOT RUN** | Same reason as 3. Last verified live 23:00–23:25 Dhaka. |
| 5 | Supplier search + inspect | **NOT RUN** | Same reason as 3. |
| 6 | Research / catalog | **NOT RUN** | Same reason as 3. |
| 7 | Reviews probe | **NOT RUN** | Same reason as 3. Last verified live 23:00–23:25 Dhaka (rating 4.3, 50+ reviews). |
| 8 | API live deploy test | **NOT RUN** | Same reason as 3. Server never started. |

Unresolved items that need the block to clear first: image search file-vs-URL,
`search.sh --enrich` live test, reviews/API re-verification. Next unblocks:
(1) a person solves the slider in a real headed browser, or (2) deploy to a
VPS with a clean IP using VPS_DEPLOY.md and re-run api/deploy-test.sh there.

**IMPORTANT — slider must be solved PHYSICALLY by a person:** when 1688 shows
the slider verification, a real person must drag it with their own hand/mouse
in a real headed browser window. No bot, script, or automation can solve it —
if a bot tries, 1688 detects it and blocks the account/IP even harder. Muse
cannot solve the slider for Zero; Zero (or another person) must do it
physically, by hand.
