// Slider dashboard unit tests (node:test, no framework).
// Run: node --test test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapStatus, validateDragPoints, parseCliJson, STATUS_CACHE_MS } from './server.js';

// --- mapStatus ---
test('mapStatus: RISK_CONTROL lastError -> blocked', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: true, pausedUntil: null, lastError: 'Aliyun risk control triggered (slider verification)', nowMs: Date.now() });
  assert.equal(r.status, 'blocked');
});

test('mapStatus: punish in lastError -> blocked', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: true, pausedUntil: null, lastError: '1688 served the punish page', nowMs: Date.now() });
  assert.equal(r.status, 'blocked');
});

test('mapStatus: future pausedUntil -> paused', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: true, pausedUntil: new Date(Date.now() + 60000).toISOString(), lastError: null, nowMs: Date.now() });
  assert.equal(r.status, 'paused');
});

test('mapStatus: past pausedUntil is not paused', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: true, pausedUntil: new Date(Date.now() - 60000).toISOString(), lastError: null, nowMs: Date.now() });
  assert.equal(r.status, 'ok');
});

test('mapStatus: logged in, nothing wrong -> ok', () => {
  const r = mapStatus({ loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, nowMs: Date.now() });
  assert.equal(r.status, 'ok');
});

test('mapStatus: not logged in, nothing else known -> unknown', () => {
  const r = mapStatus({ loggedIn: false, daemonRunning: false, pausedUntil: null, lastError: null, nowMs: Date.now() });
  assert.equal(r.status, 'unknown');
});

// --- validateDragPoints ---
test('validateDragPoints: fractions map to 1280x900 px', () => {
  const r = validateDragPoints([{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.5 }]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.pointsPx, [{ x: 640, y: 450 }, { x: 768, y: 450 }]);
});

test('validateDragPoints: single point -> error', () => {
  assert.equal(validateDragPoints([{ x: 0.5, y: 0.5 }]).ok, false);
});

test('validateDragPoints: out-of-range coord -> error', () => {
  assert.equal(validateDragPoints([{ x: 2, y: 0.5 }, { x: 0.6, y: 0.5 }]).ok, false);
});

test('validateDragPoints: non-array -> error', () => {
  assert.equal(validateDragPoints('nope').ok, false);
  assert.equal(validateDragPoints(null).ok, false);
});

test('validateDragPoints: more than 200 points -> error', () => {
  const pts = Array.from({ length: 201 }, () => ({ x: 0.5, y: 0.5 }));
  assert.equal(validateDragPoints(pts).ok, false);
});

// --- parseCliJson ---
test('parseCliJson: clean JSON object', () => {
  assert.equal(parseCliJson('{"loggedIn":true}\n').loggedIn, true);
});

test('parseCliJson: trailing banner text ignored', () => {
  const out = '{"loggedIn":true}\n┌── update check failed ──┐\n';
  assert.equal(parseCliJson(out).loggedIn, true);
});

test('parseCliJson: garbage -> null', () => {
  assert.equal(parseCliJson('garbage'), null);
  assert.equal(parseCliJson(''), null);
});

// --- constants ---
test('STATUS_CACHE_MS is 30000', () => {
  assert.equal(STATUS_CACHE_MS, 30000);
});

// --- HTTP: /api/status (fake fetchStatus, no live shell-out) ---
import { createServer } from './server.js';

async function startTestServer(fetchStatus) {
  const server = createServer({ fetchStatus });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { server, port };
}

test('GET /api/status returns shape and caches: 2nd call within 30s makes no new fetch', async () => {
  let calls = 0;
  const fake = async () => {
    calls += 1;
    return { status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() };
  };
  const { server, port } = await startTestServer(fake);
  try {
    const r1 = await fetch(`http://127.0.0.1:${port}/api/status`);
    const j1 = await r1.json();
    assert.equal(r1.status, 200);
    assert.equal(j1.status, 'ok');
    assert.equal(j1.loggedIn, true);
    assert.ok(typeof j1.checkedAt === 'string');
    const r2 = await fetch(`http://127.0.0.1:${port}/api/status`);
    const j2 = await r2.json();
    assert.equal(j2.checkedAt, j1.checkedAt, 'second call must serve the cached object');
    assert.equal(calls, 1, 'fetchStatus must run only once while the cache is fresh');
  } finally {
    server.close();
  }
});

test('GET /api/status maps a blocked fake to status blocked', async () => {
  const fake = async () => ({ status: 'blocked', loggedIn: true, daemonRunning: true, pausedUntil: null, lastError: 'Aliyun risk control triggered', checkedAt: new Date().toISOString() });
  const { server, port } = await startTestServer(fake);
  try {
    const j = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
    assert.equal(j.status, 'blocked');
    assert.equal(j.lastError, 'Aliyun risk control triggered');
  } finally {
    server.close();
  }
});

test('GET /unknown -> 404', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/nope`);
    assert.equal(r.status, 404);
  } finally {
    server.close();
  }
});

// --- Solve session refusal paths (no live browser started here) ---
test('POST /api/solve/stop with no session -> 404', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/solve/stop`, { method: 'POST' });
    assert.equal(r.status, 404);
  } finally {
    server.close();
  }
});

test('GET /api/solve/screenshot with no session -> 404', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/solve/screenshot`);
    assert.equal(r.status, 404);
  } finally {
    server.close();
  }
});

test('POST /api/solve/drag with 1 point -> 400 (validation runs before session check)', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/solve/drag`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: [{ x: 0.5, y: 0.5 }] }),
    });
    assert.equal(r.status, 400);
    const j = await r.json();
    assert.equal(j.ok, false);
  } finally {
    server.close();
  }
});

test('POST /api/solve/drag with valid points but no session -> 404', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/solve/drag`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.5 }] }),
    });
    assert.equal(r.status, 404);
  } finally {
    server.close();
  }
});

// --- daemonIdle guard ---
import { daemonIdle } from './server.js';

test('daemonIdle: daemon down (null) -> ok', () => {
  assert.equal(daemonIdle(null).ok, true);
});

test('daemonIdle: daemon not running -> ok', () => {
  assert.equal(daemonIdle({ running: false }).ok, true);
});

test('daemonIdle: browser idle at about:blank, no pause -> ok', () => {
  const d = { running: true, stats: { health: { pausedUntil: null }, browser: { currentUrl: 'about:blank' } } };
  assert.equal(daemonIdle(d).ok, true);
});

test('daemonIdle: daemon browser on a live 1688 page -> not ok', () => {
  const d = { running: true, stats: { health: { pausedUntil: null }, browser: { currentUrl: 'https://s.1688.com/selloffer/offer_search.htm?keywords=x' } } };
  assert.equal(daemonIdle(d).ok, false);
});

test('daemonIdle: pausedUntil in the future -> not ok', () => {
  const d = { running: true, stats: { health: { pausedUntil: new Date(Date.now() + 60000).toISOString() }, browser: { currentUrl: 'about:blank' } } };
  assert.equal(daemonIdle(d).ok, false);
});

// --- UI ---
test('GET / returns HTML with the status card and solve button', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const html = await r.text();
    assert.ok(html.includes('id="status"'), 'status card present');
    assert.ok(html.includes('id="solveBtn"'), 'solve button present');
    assert.ok(html.includes('id="shot"'), 'screenshot image present');
    assert.ok(html.includes('id="notifyBtn"'), 'notify button present');
  } finally {
    server.close();
  }
});

test('POST /api/solve/drag with invalid JSON -> 400', async () => {
  const { server, port } = await startTestServer(async () => ({ status: 'ok', loggedIn: true, daemonRunning: false, pausedUntil: null, lastError: null, checkedAt: new Date().toISOString() }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/solve/drag`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json',
    });
    assert.equal(r.status, 400);
  } finally {
    server.close();
  }
});
