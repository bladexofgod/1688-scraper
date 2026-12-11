// Slider-solve dashboard server.
// Phone dashboard for Zero: shows 1688 risk-control status, and when the
// slider appears, lets HIM drag it from his phone. The server only relays
// Zero's own touch drag to a headed Chromium — it NEVER auto-solves.
// Zero new dependencies: Node built-ins + playwright-core (already in
// ../node_modules via 1688-cli). Run: PORT=3100 node server.js
// (under `xvfb-run -a` if no DISPLAY is set — see README.md).
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const STATUS_CACHE_MS = 30000;
export const VIEWPORT = { width: 1280, height: 900 };
export const SOLVE_TIMEOUT_MS = 10 * 60 * 1000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRAPER_DIR = path.resolve(__dirname, '..');
const HOME = process.env.HOME || os.homedir();

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in test.mjs)
// ---------------------------------------------------------------------------

/** Map raw daemon/whoami facts to a dashboard status. */
export function mapStatus({ loggedIn, daemonRunning, pausedUntil, lastError, nowMs }) {
  const now = nowMs ?? Date.now();
  const pausedMs = pausedUntil ? Date.parse(pausedUntil) : NaN;
  const pausedInFuture = Number.isFinite(pausedMs) && pausedMs > now;
  const risky = typeof lastError === 'string' && /risk|punish|slider/i.test(lastError);
  let status;
  if (risky || (pausedInFuture && risky)) status = 'blocked';
  else if (pausedInFuture) status = 'paused';
  else if (loggedIn === true) status = 'ok';
  else status = 'unknown';
  return { status, loggedIn: loggedIn === true, daemonRunning: daemonRunning === true, pausedUntil: pausedUntil ?? null, lastError: lastError ?? null };
}

/** Validate touch drag points (fractions 0..1 of the screenshot) and map them
 *  to viewport pixels. Returns {ok:true, pointsPx} or {ok:false, error}. */
export function validateDragPoints(points) {
  if (!Array.isArray(points)) return { ok: false, error: 'points must be an array' };
  if (points.length < 2) return { ok: false, error: 'need at least 2 points' };
  if (points.length > 200) return { ok: false, error: 'too many points (max 200)' };
  const pointsPx = [];
  for (const p of points) {
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      return { ok: false, error: 'each point needs numeric x and y' };
    }
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) {
      return { ok: false, error: 'x and y must be between 0 and 1' };
    }
    pointsPx.push({ x: Math.round(p.x * VIEWPORT.width), y: Math.round(p.y * VIEWPORT.height) });
  }
  return { ok: true, pointsPx };
}

/**
 * Is the 1688 daemon browser idle enough to start a separate solve session?
 * NOTE: `stats.activeClients` is NOT a usable signal — the `daemon status`
 * query itself counts as a client, so it is always >= 1 while we ask.
 * Instead: refuse when the daemon is paused (risk control active) or when
 * its browser is sitting on a live 1688 page (a call is in flight).
 */
export function daemonIdle(daemon, nowMs) {
  if (!daemon || daemon.running !== true) return { ok: true };
  const now = nowMs ?? Date.now();
  const pausedMs = Date.parse(daemon?.stats?.health?.pausedUntil ?? '');
  if (Number.isFinite(pausedMs) && pausedMs > now) return { ok: false, error: '1688 daemon is paused — try again later' };
  const currentUrl = daemon?.stats?.browser?.currentUrl ?? '';
  if (currentUrl && currentUrl !== 'about:blank' && /1688\.com/i.test(currentUrl)) {
    return { ok: false, error: '1688 daemon is busy — try again in a minute' };
  }
  return { ok: true };
}

/** Parse CLI stdout that may have trailing non-JSON banner text. */
export function parseCliJson(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const end = stdout.lastIndexOf('}');
  if (end === -1) return null;
  try {
    return JSON.parse(stdout.slice(0, end + 1));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Live status (shells out to ./1688.sh — throttled, cached)
// ---------------------------------------------------------------------------

function runCli(args, timeoutMs) {
  return new Promise((resolve) => {
    execFile('./1688.sh', args, { cwd: SCRAPER_DIR, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(parseCliJson(stdout));
    });
  });
}

export async function fetchLiveStatus() {
  const [daemon, whoami] = await Promise.all([
    runCli(['daemon', 'status'], 10000),
    runCli(['whoami'], 15000),
  ]);
  const pausedUntil = daemon?.stats?.health?.pausedUntil ?? null;
  const lastError = daemon?.stats?.lastError ?? daemon?.stats?.health?.lastFailureKind ?? null;
  return {
    ...mapStatus({
      loggedIn: whoami?.loggedIn === true,
      daemonRunning: daemon?.running === true,
      pausedUntil,
      lastError,
    }),
    checkedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Solve session (headed Chromium on a COPY of the logged-in profile)
// ---------------------------------------------------------------------------

let session = null; // { id, ctx, page, tmpProfile, createdAt, timer }

function localProxyAlive() {
  return new Promise((resolve) => {
    const s = net.connect(18081, '127.0.0.1');
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
    setTimeout(() => { s.destroy(); resolve(false); }, 2000);
  });
}

let xvfbProc = null;
async function ensureDisplay() {
  if (process.env.DISPLAY) return { ok: true };
  const sock = '/tmp/.X11-unix/X99';
  if (!fs.existsSync(sock)) {
    xvfbProc = spawn('Xvfb', [':99', '-screen', '0', '1280x900x24', '-ac'], { detached: true, stdio: 'ignore' });
    xvfbProc.unref();
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (fs.existsSync(sock)) break;
    }
  }
  if (fs.existsSync(sock)) {
    process.env.DISPLAY = ':99';
    return { ok: true };
  }
  return { ok: false, error: 'no display: start the server under xvfb-run -a' };
}

async function closeSession() {
  if (!session) return;
  const s = session;
  session = null;
  clearTimeout(s.timer);
  try { await s.ctx.close(); } catch { /* already closed */ }
  fs.rmSync(s.tmpProfile, { recursive: true, force: true });
}

async function startSolveSession() {
  if (session) return { ok: false, code: 409, error: 'a solve session is already running' };
  // Never run while the 1688 daemon browser is mid-call.
  try {
    const daemon = await runCli(['daemon', 'status'], 10000);
    const idle = daemonIdle(daemon);
    if (!idle.ok) return { ok: false, code: 409, error: idle.error };
  } catch { /* daemon down is fine */ }
  const disp = await ensureDisplay();
  if (!disp.ok) return { ok: false, code: 503, error: disp.error };

  const srcProfile = path.join(HOME, '.1688/profiles/default');
  if (!fs.existsSync(srcProfile)) return { ok: false, code: 503, error: 'logged-in profile not found — log in first (see LOGIN.md)' };
  const chrome = path.join(HOME, '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome');
  if (!fs.existsSync(chrome)) return { ok: false, code: 503, error: 'Chromium not found in ~/.cache/ms-playwright' };

  const { chromium } = await import('playwright-core');
  const tmpProfile = path.join(os.tmpdir(), `slider-profile-${process.pid}`);
  fs.rmSync(tmpProfile, { recursive: true, force: true });
  fs.cpSync(srcProfile, tmpProfile, { recursive: true });
  const useProxy = await localProxyAlive();
  const ctx = await chromium.launchPersistentContext(tmpProfile, {
    headless: false,
    executablePath: chrome,
    proxy: useProxy ? { server: 'http://127.0.0.1:18081' } : undefined,
    ignoreHTTPSErrors: useProxy,
    viewport: { ...VIEWPORT },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const url = 'https://s.1688.com/selloffer/offer_search.htm?keywords=denim%20jacket';
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  const finalUrl = page.url();
  const title = await page.title().catch(() => '');
  const id = Math.random().toString(16).slice(2, 10);
  const timer = setTimeout(() => { closeSession().catch(() => {}); }, SOLVE_TIMEOUT_MS);
  session = { id, ctx, page, tmpProfile, createdAt: new Date().toISOString(), timer };
  return {
    ok: true,
    sessionId: id,
    url: finalUrl,
    title,
    punishPage: /punish|_____tmd_____/i.test(finalUrl),
  };
}

async function relayDrag(pointsPx) {
  const { page } = session;
  const [first, ...rest] = pointsPx;
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const p of rest) {
    await page.mouse.move(p.x, p.y, { steps: 8 });
    await page.waitForTimeout(8 + Math.random() * 17); // human-like jitter
  }
  await page.mouse.up();
  console.log(JSON.stringify({ event: 'drag-relayed', sessionId: session.id, points: pointsPx.length, at: new Date().toISOString() }));
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

export function createServer({ fetchStatus = fetchLiveStatus } = {}) {
  let statusCache = null;
  let statusCacheAt = 0;

  async function handleStatus(res) {
    const now = Date.now();
    if (!statusCache || now - statusCacheAt >= STATUS_CACHE_MS) {
      try {
        statusCache = await fetchStatus();
      } catch (e) {
        statusCache = { status: 'unknown', loggedIn: false, daemonRunning: false, pausedUntil: null, lastError: String((e && e.message) || e), checkedAt: new Date().toISOString() };
      }
      statusCacheAt = now;
    }
    sendJson(res, 200, statusCache);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/api/status') return handleStatus(res);
      if (req.method === 'POST' && url.pathname === '/api/solve/start') {
        const r = await startSolveSession();
        return sendJson(res, r.ok ? 200 : r.code, r);
      }
      if (req.method === 'GET' && url.pathname === '/api/solve/screenshot') {
        if (!session) return sendJson(res, 404, { ok: false, error: 'no solve session running' });
        const shot = await session.page.screenshot({ type: 'jpeg', quality: 60 });
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': shot.length });
        return res.end(shot);
      }
      if (req.method === 'POST' && url.pathname === '/api/solve/drag') {
        const body = await readBody(req);
        let parsed;
        try { parsed = JSON.parse(body); } catch { return sendJson(res, 400, { ok: false, error: 'invalid JSON' }); }
        const v = validateDragPoints(parsed.points);
        if (!v.ok) return sendJson(res, 400, { ok: false, error: v.error });
        if (!session) return sendJson(res, 404, { ok: false, error: 'no solve session running' });
        await relayDrag(v.pointsPx);
        return sendJson(res, 200, { ok: true, pointsRelayed: v.pointsPx.length });
      }
      if (req.method === 'POST' && url.pathname === '/api/solve/stop') {
        if (!session) return sendJson(res, 404, { ok: false, error: 'no solve session running' });
        await closeSession();
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname.startsWith('/public/'))) {
        const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace('/public/', '');
        const file = path.join(__dirname, 'public', rel);
        if (!file.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: 'not found' });
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        return res.end(fs.readFileSync(file));
      }
      return sendJson(res, 404, { ok: false, error: 'not found' });
    } catch (e) {
      console.error('handler error:', e);
      return sendJson(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 300) });
    }
  });
  return server;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1024 * 1024) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT || 3100);
  const server = createServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`slider-dashboard listening on http://127.0.0.1:${PORT}`);
  });
  const shutdown = async () => {
    await closeSession().catch(() => {});
    if (xvfbProc) xvfbProc.kill();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
