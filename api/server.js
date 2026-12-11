// 1688 Scraper API — RapidAPI-style read-only REST API on top of 1688-cli.
// Read-only: search / image-search / offer / compare / supplier / research.
// No cart, checkout, seller messages, or orders.
// Auth: X-API-Key header on all /v1/* routes. Never logs the key.
// Live mode shells out to the local `1688` CLI via ../1688.sh (serial queue —
// its daemon is serial). The global `1688` binary does NOT exist on this VM
// (it was wiped by a VM replacement), so never shell out to bare `1688`.
// Override with env CLI_1688_BIN if the CLI lives elsewhere.
// Mock mode (MOCK_1688=1) returns sample JSON so a website can integrate without live 1688.

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const express = require('express');
const multer = require('multer');
const { mockSearch, mockOffer, mockSuppliers, OFFERS, SUPPLIERS } = require('./mock-data');

// ---- env (tiny loader: no extra dependency) ----
const ENV_PATH = path.join(__dirname, '.env');
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const PORT = parseInt(process.env.PORT || '3000', 10);
const API_KEY = process.env.API_KEY || '';
// Local 1688-cli entry point (../1688.sh ensures the local forward proxy is
// up, then runs node_modules/.bin/1688). Default is the copy next to this API.
const CLI_BIN = process.env.CLI_1688_BIN || path.join(__dirname, '..', '1688.sh');
const MOCK = process.env.MOCK_1688 === '1';
if (!API_KEY) console.error('[warn] API_KEY is not set — all /v1/* requests will be rejected with 401.');
if (MOCK) console.log('[mode] MOCK_1688=1 — returning sample data, no live 1688 calls.');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// ---- helpers ----
function err(res, status, code, message, details) {
  const body = { ok: false, code, message };
  if (details !== undefined) body.details = details;
  return res.status(status).json(body);
}
function ok(res, data, extra) {
  return res.json(Object.assign({ ok: true, mock: MOCK, data }, extra || {}));
}
// Last-known 1688 reachability from live calls (null = never probed this run).
const reach = { value: null, at: null, error: null };

// ---- rate limit: 30 req/min per key, in-memory ----
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 30;
const rateMap = new Map(); // key -> { count, resetAt }
function rateLimit(req, res, next) {
  const key = req.get('X-API-Key') || 'anonymous';
  const now = Date.now();
  let rec = rateMap.get(key);
  if (!rec || now > rec.resetAt) { rec = { count: 0, resetAt: now + RATE_WINDOW_MS }; rateMap.set(key, rec); }
  rec.count += 1;
  res.set('X-RateLimit-Limit', String(RATE_MAX));
  res.set('X-RateLimit-Remaining', String(Math.max(0, RATE_MAX - rec.count)));
  if (rec.count > RATE_MAX) return err(res, 429, 'RATE_LIMITED', 'Rate limit exceeded: 30 requests per minute per key.');
  return next();
}

// ---- auth: X-API-Key on all /v1/* (never log the key) ----
function auth(req, res, next) {
  const supplied = req.get('X-API-Key');
  if (!supplied || !API_KEY || supplied !== API_KEY) {
    return err(res, 401, 'UNAUTHORIZED', 'Missing or invalid X-API-Key header.');
  }
  return next();
}

// ---- cache: 10 min per identical GET query ----
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // cacheKey -> { at, status, body }
function cacheKey(req) { return `${req.method} ${req.originalUrl}`; }
function cacheGet(req) {
  const hit = cache.get(cacheKey(req));
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit;
  if (hit) cache.delete(cacheKey(req));
  return null;
}
function cachePut(req, status, body) {
  if (status === 200) cache.set(cacheKey(req), { at: Date.now(), status, body });
  if (cache.size > 500) { const first = cache.keys().next().value; cache.delete(first); }
}

// ---- serial queue: the 1688-cli daemon is serial, 1 request at a time ----
let queue = Promise.resolve();
function enqueue(fn) {
  const task = queue.then(() => fn());
  queue = task.then(() => {}, () => {});
  return task;
}

// ---- pace guard: 1688 risk control punishes bursts (RISK_CONTROL after
// ~6 live calls in 7 min on 2026-12-10). Live page-load calls must be at
// least 60s apart; anything sooner is refused with 429, not retried. ----
const MIN_LIVE_GAP_MS = 60000;
let lastLiveStart = 0;
function paceWaitMs() { const el = Date.now() - lastLiveStart; return el < MIN_LIVE_GAP_MS ? MIN_LIVE_GAP_MS - el : 0; }
function paceRefuse(res) {
  const wait = paceWaitMs();
  if (wait > 0) return err(res, 429, 'TOO_SOON', `Live 1688 calls must be at least 60s apart (1688 risk control). Retry after ${Math.ceil(wait / 1000)}s.`);
  return null;
}
function markLive() { lastLiveStart = Date.now(); }

// ---- daemon-paused check (research only): returns pausedUntil or null ----
let daemonPausedCache = { at: 0, pausedUntil: null };
function getDaemonPausedUntil() {
  if (Date.now() - daemonPausedCache.at < 30000) return Promise.resolve(daemonPausedCache.pausedUntil);
  return new Promise((resolve) => {
    execFile(CLI_BIN, ['daemon', 'status'], { timeout: 15000 }, (error, stdout) => {
      let pausedUntil = null;
      try { const p = JSON.parse((stdout || '').trim()); pausedUntil = (p && p.stats && p.stats.health && p.stats.health.pausedUntil) || null; } catch (e) { pausedUntil = null; }
      daemonPausedCache = { at: Date.now(), pausedUntil };
      return resolve(pausedUntil);
    });
  });
}

// ---- run the 1688 CLI, parse its JSON stdout ----
function runCli(args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(CLI_BIN, args, { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      const out = (stdout || '').trim();
      const errText = (stderr || '').trim();
      // Try to parse stdout as JSON first.
      if (out) {
        try {
          const parsed = JSON.parse(out);
          // CLI error envelope: { ok:false, code, message }
          if (parsed && parsed.ok === false) return resolve({ cliError: parsed });
          return resolve({ data: parsed });
        } catch (e) { /* fall through to text-error mapping */ }
      }
      const combined = `${out}\n${errText}`;
      const map = (code, status, message) => resolve({ httpError: { status, code, message } });
      if (/ERR_TUNNEL_CONNECTION_FAILED|NETWORK_ERROR|Failed to load search page/i.test(combined)) {
        reach.value = false; reach.at = new Date().toISOString(); reach.error = 'ERR_TUNNEL_CONNECTION_FAILED';
        return map('NETWORK_ERROR', 502, '1688 unreachable from this server (ERR_TUNNEL_CONNECTION_FAILED) — needs a network/host that can reach s.1688.com, login alone will not fix it');
      }
      if (/NOT_LOGGED_IN|not logged in/i.test(combined)) {
        return map('NOT_LOGGED_IN', 503, 'Not logged in to 1688 on this server. Run `1688 login` on the deploy host and scan the QR with the 1688 app.');
      }
      if (/RISK_CONTROL|slider|verification challenge/i.test(combined)) {
        return map('RISK_CONTROL', 502, '1688 showed a verification / risk-control challenge. Re-run with a headed browser on the host and solve the slider manually.');
      }
      if (error) {
        return map('CLI_ERROR', 502, `1688 CLI failed: ${error.message}`, { stderr: errText.slice(0, 500) });
      }
      return map('CLI_ERROR', 502, '1688 CLI returned no parseable JSON output.', { stdout: out.slice(0, 500) });
    });
  });
}

async function liveOrMock(req, res, cliArgs, timeoutMs, mockData, cacheable) {
  if (MOCK) return ok(res, mockData);
  if (cacheable) {
    const hit = cacheGet(req);
    if (hit) return res.status(hit.status).json(hit.body);
  }
  const refused = paceRefuse(res);
  if (refused) return refused;
  markLive();
  const result = await enqueue(() => runCli(cliArgs, timeoutMs));
  if (result.cliError) {
    const e = result.cliError;
    const status = e.code === 'NOT_LOGGED_IN' ? 503 : e.code === 'NETWORK_ERROR' ? 502 : 502;
    if (e.code === 'NETWORK_ERROR') { reach.value = false; reach.at = new Date().toISOString(); reach.error = e.message || 'NETWORK_ERROR'; }
    return err(res, status, e.code || 'CLI_ERROR', e.message || '1688 CLI returned an error.', e.details);
  }
  if (result.httpError) {
    const h = result.httpError;
    return err(res, h.status, h.code, h.message, h.details);
  }
  reach.value = true; reach.at = new Date().toISOString(); reach.error = null;
  const body = { ok: true, mock: false, data: result.data };
  if (cacheable) cachePut(req, 200, body);
  return res.json(body);
}

// ---- param helpers ----
function numParam(req, name) {
  const v = req.query[name];
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}
function badNum(res, name) { return err(res, 400, 'INVALID_PARAM', `Query parameter "${name}" must be a number.`); }
function isDigits(s) { return /^\d+$/.test(s); }

// ---- health (no auth) ----
app.get('/health', (req, res) => {
  execFile(CLI_BIN, ['whoami'], { timeout: 10000 }, (error, stdout) => {
    let loggedIn = false;
    let cached = false;
    try { const p = JSON.parse((stdout || '').trim()); loggedIn = p.loggedIn === true; } catch (e) { loggedIn = false; }
    if (!loggedIn) {
      // The CLI itself refuses whoami while the daemon is paused for risk
      // control (DAEMON_PAUSED on stderr, empty stdout) — that must not
      // read as "not logged in". Fall back to the cached session file
      // (~/.1688/state.json) the CLI wrote at login time.
      try {
        const st = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.1688', 'state.json'), 'utf8'));
        if (st && st.memberId && st.nick) { loggedIn = true; cached = true; }
      } catch (e) { /* no cached session */ }
    }
    return res.json({
      ok: true, version: '1.0.0', mode: MOCK ? 'mock' : 'live',
      logged_in: loggedIn,
      logged_in_cached: cached, // true = from ~/.1688/state.json (daemon paused), not a live check
      reachable_1688: reach.value, // null = not probed yet in this run
      last_probe: reach.at, last_error: reach.error,
    });
  });
});

app.use('/v1', auth, rateLimit);

// ---- GET /v1/search ----
app.get('/v1/search', async (req, res) => {
  const keyword = (req.query.keyword || '').trim();
  if (!keyword) return err(res, 400, 'INVALID_PARAM', 'Query parameter "keyword" is required.');
  const max = numParam(req, 'max'); if (Number.isNaN(max)) return badNum(res, 'max');
  const priceMin = numParam(req, 'price_min'); if (Number.isNaN(priceMin)) return badNum(res, 'price_min');
  const priceMax = numParam(req, 'price_max'); if (Number.isNaN(priceMax)) return badNum(res, 'price_max');
  const minTurnover = numParam(req, 'min_turnover'); if (Number.isNaN(minTurnover)) return badNum(res, 'min_turnover');
  // Default sort is relevance: best-selling returned price/supplier/orderCount
  // as null on all offers in the 2026-12-10 live test, relevance returned them.
  const sort = req.query.sort || 'relevance';
  if (!['relevance', 'best-selling', 'price-asc', 'price-desc'].includes(sort)) {
    return err(res, 400, 'INVALID_PARAM', 'sort must be relevance | best-selling | price-asc | price-desc.');
  }
  const verified = req.query.verified;
  if (verified && !['any', 'factory', 'business', 'super-factory'].includes(verified)) {
    return err(res, 400, 'INVALID_PARAM', 'verified must be any | factory | business | super-factory.');
  }
  const args = ['search', keyword, '--json'];
  if (max !== undefined) args.push('--max', String(max));
  args.push('--sort', sort);
  if (priceMin !== undefined) args.push('--price-min', String(priceMin));
  if (priceMax !== undefined) args.push('--price-max', String(priceMax));
  if (req.query.province) args.push('--province', req.query.province);
  if (req.query.city) args.push('--city', req.query.city);
  if (verified) args.push('--verified', verified);
  if (minTurnover !== undefined) args.push('--min-turnover', String(minTurnover));
  if (req.query.exclude_ads === '1' || req.query.exclude_ads === 'true') args.push('--exclude-ads');
  return liveOrMock(req, res, args, 120000, mockSearch(keyword), true);
});

// ---- GET /v1/catalog (systematic keyword research, NOT a bulk dump) ----
app.get('/v1/catalog', async (req, res) => {
  const keyword = (req.query.keyword || '').trim();
  if (!keyword) {
    return err(res, 400, 'INVALID_PARAM', 'Query parameter "keyword" is required. Catalog access is systematic keyword-by-keyword research — there is no bulk download of all of 1688.');
  }
  // Reuse the search path by delegating to the same logic via an internal call.
  req.query.keyword = keyword;
  const mock = mockSearch(keyword);
  if (MOCK) return ok(res, mock, { note: 'Systematic keyword research — not a bulk dump of all of 1688. Build the catalog keyword by keyword.' });
  const hit = cacheGet(req);
  if (hit) return res.status(hit.status).json(hit.body);
  const refused = paceRefuse(res);
  if (refused) return refused;
  markLive();
  const result = await enqueue(() => runCli(['search', keyword, '--json', '--sort', 'relevance', '--max', String(numParam(req, 'max') || 20)], 120000));
  if (result.cliError) {
    const e = result.cliError;
    return err(res, e.code === 'NETWORK_ERROR' ? 502 : 502, e.code || 'CLI_ERROR', e.message || '1688 CLI returned an error.', e.details);
  }
  if (result.httpError) return err(res, result.httpError.status, result.httpError.code, result.httpError.message, result.httpError.details);
  reach.value = true; reach.at = new Date().toISOString(); reach.error = null;
  const body = { ok: true, mock: false, data: result.data, note: 'Systematic keyword research — not a bulk dump of all of 1688. Build the catalog keyword by keyword.' };
  cachePut(req, 200, body);
  return res.json(body);
});

// ---- POST /v1/image-search (multipart file `image`, or JSON {image_url}) ----
const upload = multer({
  dest: path.join(__dirname, 'uploads'),
  limits: { fileSize: 10 * 1024 * 1024 },
});
app.post('/v1/image-search', upload.single('image'), async (req, res) => {
  const max = req.body.max ? Number(req.body.max) : (req.query.max ? Number(req.query.max) : undefined);
  if (max !== undefined && !Number.isFinite(max)) return err(res, 400, 'INVALID_PARAM', '"max" must be a number.');
  const imageUrl = (req.body && req.body.image_url) || req.query.image_url;
  let target = null;
  if (req.file) target = req.file.path;
  else if (imageUrl) target = String(imageUrl);
  else return err(res, 400, 'INVALID_PARAM', 'Upload a file in multipart field "image" (max 10 MB) or send JSON { "image_url": "https://..." }.');
  try {
    if (MOCK) return ok(res, mockSearch('image search'), { note: 'Mock image-search results (sample denim jackets).' });
    const args = ['image-search', target, '--json'];
    if (max !== undefined) args.push('--max', String(max));
    const refused = paceRefuse(res);
    if (refused) return refused;
    markLive();
    const result = await enqueue(() => runCli(args, 120000));
    if (result.cliError) {
      const e = result.cliError;
      return err(res, e.code === 'NETWORK_ERROR' ? 502 : 502, e.code || 'CLI_ERROR', e.message || '1688 CLI returned an error.', e.details);
    }
    if (result.httpError) return err(res, result.httpError.status, result.httpError.code, result.httpError.message, result.httpError.details);
    reach.value = true; reach.at = new Date().toISOString(); reach.error = null;
    return res.json({ ok: true, mock: false, data: result.data });
  } finally {
    if (req.file) fs.unlink(req.file.path, () => {});
  }
});

// ---- GET /v1/offer/:id ----
app.get('/v1/offer/:id', async (req, res) => {
  const id = req.params.id;
  if (!isDigits(id)) return err(res, 400, 'INVALID_PARAM', 'Offer id must be digits.');
  return liveOrMock(req, res, ['offer', id, '--json', '--pro'], 120000, mockOffer(id), true);
});

// ---- GET /v1/offers?ids=1,2 ----
app.get('/v1/offers', async (req, res) => {
  const ids = (req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!ids.length) return err(res, 400, 'INVALID_PARAM', 'Query parameter "ids" is required, e.g. ?ids=628196518518,967417789506.');
  if (!ids.every(isDigits)) return err(res, 400, 'INVALID_PARAM', 'All offer ids must be digits.');
  if (MOCK) return ok(res, { mode: 'batch', total: ids.length, success: ids.length, offers: ids.map((id) => mockOffer(id)) });
  return liveOrMock(req, res, ['offer', ...ids, '--json', '--pro'], 180000, null, true);
});

// ---- GET /v1/offers/:id/compare?with=... ----
app.get('/v1/offers/:id/compare', async (req, res) => {
  const id = req.params.id;
  const withIds = (req.query.with || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!isDigits(id) || !withIds.length || !withIds.every(isDigits)) {
    return err(res, 400, 'INVALID_PARAM', 'Offer id must be digits and ?with=<id>,<id> is required.');
  }
  if (MOCK) return ok(res, { compared: [id, ...withIds], offers: [mockOffer(id), ...withIds.map((w) => mockOffer(w))] });
  return liveOrMock(req, res, ['compare', id, ...withIds, '--json'], 180000, null, true);
});

// ---- GET /v1/suppliers/search ----
app.get('/v1/suppliers/search', async (req, res) => {
  const keyword = (req.query.keyword || req.query.keywords || '').trim();
  if (!keyword) return err(res, 400, 'INVALID_PARAM', 'Query parameter "keyword" is required.');
  const max = numParam(req, 'max'); if (Number.isNaN(max)) return badNum(res, 'max');
  const minYears = numParam(req, 'min_years'); if (Number.isNaN(minYears)) return badNum(res, 'min_years');
  const minRepeat = numParam(req, 'min_repeat_rate'); if (Number.isNaN(minRepeat)) return badNum(res, 'min_repeat_rate');
  const minResponse = numParam(req, 'min_response_rate'); if (Number.isNaN(minResponse)) return badNum(res, 'min_response_rate');
  const args = ['supplier', 'search', keyword, '--json'];
  if (max !== undefined) args.push('--max', String(max));
  if (req.query.factory_only === '1' || req.query.factory_only === 'true') args.push('--factory-only');
  if (req.query.province) args.push('--province', req.query.province);
  if (req.query.city) args.push('--city', req.query.city);
  if (minYears !== undefined) args.push('--min-years', String(minYears));
  if (minRepeat !== undefined) args.push('--min-repeat-rate', String(minRepeat));
  if (minResponse !== undefined) args.push('--min-response-rate', String(minResponse));
  return liveOrMock(req, res, args, 120000, mockSuppliers(keyword), true);
});

// ---- GET /v1/suppliers/:id (offerId or b2b-* memberId) ----
app.get('/v1/suppliers/:id', async (req, res) => {
  const id = req.params.id;
  if (!/^[A-Za-z0-9-]+$/.test(id)) return err(res, 400, 'INVALID_PARAM', 'Supplier id must be an offerId or b2b-* memberId.');
  if (MOCK) {
    const s = SUPPLIERS.find((x) => x.memberId === id) || SUPPLIERS[0];
    return ok(res, s);
  }
  return liveOrMock(req, res, ['supplier', 'inspect', id, '--json'], 120000, null, true);
});

// ---- GET /v1/research?keywords=a,b&max_per_query=50 ----
app.get('/v1/research', async (req, res) => {
  const keywords = (req.query.keywords || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!keywords.length) return err(res, 400, 'INVALID_PARAM', 'Query parameter "keywords" is required, e.g. ?keywords=denim jacket,hooded jacket.');
  const maxPer = numParam(req, 'max_per_query'); if (Number.isNaN(maxPer)) return badNum(res, 'max_per_query');
  const priceMin = numParam(req, 'price_min'); if (Number.isNaN(priceMin)) return badNum(res, 'price_min');
  const priceMax = numParam(req, 'price_max'); if (Number.isNaN(priceMax)) return badNum(res, 'price_max');
  const args = ['research', ...keywords, '--json'];
  if (maxPer !== undefined) args.push('--max-per-query', String(maxPer));
  if (req.query.sort) args.push('--sort', req.query.sort);
  if (priceMin !== undefined) args.push('--price-min', String(priceMin));
  if (priceMax !== undefined) args.push('--price-max', String(priceMax));
  if (req.query.enrich) args.push('--enrich', req.query.enrich);
  if (MOCK) {
    return ok(res, { keywords, items: OFFERS }, { note: 'Mock research — slow in live mode (up to 300s).' });
  }
  // Guard 1: refuse while the daemon is paused for risk control (2026-12-10:
  // research triggered RISK_CONTROL + a daemon pause). Guard 2: 60s gap.
  const pausedUntil = await getDaemonPausedUntil();
  if (pausedUntil && new Date(pausedUntil) > new Date()) {
    return err(res, 503, 'DAEMON_PAUSED', `1688 daemon is paused for risk control until ${pausedUntil}. Wait until then — do not retry sooner.`, { paused_until: pausedUntil });
  }
  const refused = paceRefuse(res);
  if (refused) return refused;
  markLive();
  // Research is slow and not cached (large multi-keyword run).
  const result = await enqueue(() => runCli(args, 300000));
  if (result.cliError) {
    const e = result.cliError;
    return err(res, e.code === 'NETWORK_ERROR' ? 502 : 502, e.code || 'CLI_ERROR', e.message || '1688 CLI returned an error.', e.details);
  }
  if (result.httpError) return err(res, result.httpError.status, result.httpError.code, result.httpError.message, result.httpError.details);
  reach.value = true; reach.at = new Date().toISOString(); reach.error = null;
  return res.json({ ok: true, mock: false, data: result.data, note: 'Research runs are slow in live mode — allow up to 300s.' });
});

// ---- GET /v1/reviews/:offerId — live probe (never fakes reviews) ----
// 1688-cli has no review command, so this runs ../reviews-probe.mjs, a
// Playwright script that reads the offer page's 评价 tab on a copy of the
// logged-in profile. Verified live 2026-12-10 for offer 846879253694:
// rating 4.3, reviewCount 50 (approx, "50+人好评"), 1 real review.
// Slow (~60-90s), pace-guarded and cached like the other live endpoints.
// If the probe finds no reviews it returns an empty list honestly; if the
// probe cannot run (login redirect / punish page) it returns 502.
app.get('/v1/reviews/:offerId', async (req, res) => {
  const id = req.params.offerId;
  if (!isDigits(id)) return err(res, 400, 'INVALID_PARAM', 'Offer id must be digits.');
  if (MOCK) return ok(res, { offerId: id, rating: null, reviewCount: null, reviews: [] }, { note: 'Mock mode: no review data. Use live mode for real reviews.' });
  const hit = cacheGet(req);
  if (hit) return res.status(hit.status).json(hit.body);
  const refused = paceRefuse(res);
  if (refused) return refused;
  markLive();
  const probe = await enqueue(() => new Promise((resolve) => {
    execFile('node', [path.join(__dirname, '..', 'reviews-probe.mjs'), id], {
      timeout: 120000, maxBuffer: 20 * 1024 * 1024,
      env: Object.assign({}, process.env, { ALLOW_UNTESTED_REVIEWS: '1' }),
    }, (error, stdout, stderr) => {
      const out = (stdout || '').trim();
      try {
        const parsed = JSON.parse(out);
        return resolve({ data: parsed });
      } catch (e) {
        return resolve({ httpError: { status: 502, code: 'CLI_ERROR', message: `Reviews probe failed: ${(error && error.message) || (stderr || '').slice(0, 200) || 'no JSON output'}` } });
      }
    });
  }));
  if (probe.httpError) return err(res, probe.httpError.status, probe.httpError.code, probe.httpError.message);
  const d = probe.data;
  if (d.status === 'login_redirect') return err(res, 503, 'NOT_LOGGED_IN', 'Reviews probe was redirected to a login page — the 1688 session is not valid. Re-login on the host.');
  if (d.status === 'punish_page') return err(res, 502, 'RISK_CONTROL', '1688 showed a risk-control (punish) page to the reviews probe. Wait and retry later.');
  if (d.status === 'error') return err(res, 502, 'CLI_ERROR', `Reviews probe error: ${(d.pageTextSnippet || '').slice(0, 200)}`);
  const body = {
    ok: true, mock: false,
    data: {
      offerId: d.offerId, url: d.url, rating: d.rating ?? null,
      reviewCount: d.reviewCount ?? null, reviewCountApprox: !!d.reviewCountApprox,
      reviews: d.reviews || [],
    },
    note: d.status === 'no_reviews_found' ? 'No reviews found on the offer page.' : undefined,
  };
  cachePut(req, 200, body);
  return res.json(body);
});

// ---- 404 + error handler (same envelope) ----
app.use((req, res) => err(res, 404, 'NOT_FOUND', `No such route: ${req.method} ${req.path}. See /health and api/openapi.yaml.`));
app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
  if (error && error.code === 'LIMIT_FILE_SIZE') return err(res, 413, 'FILE_TOO_LARGE', 'Image must be 10 MB or smaller.');
  return err(res, 500, 'INTERNAL_ERROR', 'Internal server error.');
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`1688 Scraper API listening on http://0.0.0.0:${PORT} (mode=${MOCK ? 'mock' : 'live'})`);
});
