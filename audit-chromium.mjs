/* Headless Chromium audit for the meshlab static site.
 * Launches throwaway headless Chrome, drives it over raw CDP (no deps),
 * checks console/page/external-request errors and horizontal overflow
 * at 1440x900 and 390x844, then exercises the verification lab live.
 * Cleans up the server, socket and browser in a finally block. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = 8123;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass: !!pass, detail: detail ?? '' });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ::  ' + detail : ''}`);
}

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const path = join(ROOT, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
        if (!path.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
        const body = await readFile(path);
        res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
        res.end(body);
      } catch { res.writeHead(404); res.end(); }
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const listeners = new Map();
    let id = 0;
    ws.addEventListener('open', () => resolve(api));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve: res, reject: rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
      } else if (msg.method) {
        for (const fn of listeners.get(msg.method) || []) fn(msg.params);
      }
    });
    const api = {
      send: (method, params = {}) => new Promise((res, rej) => {
        const mid = ++id;
        pending.set(mid, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id: mid, method, params }));
      }),
      on: (method, fn) => { (listeners.get(method) || listeners.set(method, []).get(method)).push(fn); },
      close: () => ws.close(),
    };
  });
}

async function newTabWs(debugPort) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const list = await res.json();
      const page = list.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('no CDP page target');
}

const totals = { console: [], page: [], external: [], requests: [] };

function wireCollectors(cdp) {
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') totals.console.push(p.args?.map(a => a.value ?? a.description).join(' '));
  });
  cdp.on('Runtime.exceptionThrown', (p) =>
    totals.page.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
  cdp.on('Network.requestWillBeSent', (p) => {
    const url = p.request.url;
    if (/^https?:\/\//.test(url) && !/^http:\/\/127\.0\.0\.1:8123/.test(url)) totals.external.push(url);
  });
  cdp.on('Network.loadingFailed', (p) => totals.requests.push(p.errorText + ' ' + (p.type || '')));
  cdp.on('Network.responseReceived', (p) => {
    if (p.response.status >= 400) totals.requests.push(p.response.status + ' ' + p.response.url);
  });
}

function phase(start) {
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.slice(start[k])]));
}
function mark() {
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.length]));
}

async function auditViewport(cdp, width, height, label) {
  const start = mark();
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
  await new Promise(r => setTimeout(r, 2500));
  const evalJs = async (expr) => (await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  await evalJs(`new Promise(r => document.readyState === 'complete' ? r() : addEventListener('load', r))`);
  const errors = phase(start);
  check(`${label}: console errors`, errors.console.length === 0, errors.console.slice(0, 3).join(' | '));
  check(`${label}: page errors`, errors.page.length === 0, errors.page.slice(0, 3).join(' | '));
  check(`${label}: external requests`, errors.external.length === 0, errors.external.slice(0, 3).join(' | '));
  check(`${label}: request failures`, errors.requests.length === 0, errors.requests.slice(0, 3).join(' | '));
  const overflow = await evalJs(`(() => { const d = document.documentElement, w = d.clientWidth, bad = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right < 0 || r.left > w) continue; /* intentionally off-canvas (skip link) */
      if (r.left >= -1 && r.right <= w + 1) continue;
      if (getComputedStyle(el).position === 'fixed') continue;
      let contained = false, a = el.parentElement;
      while (a && a !== document.body) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { contained = true; break; } a = a.parentElement; }
      if (contained) continue;
      bad.push(el.tagName + '.' + String(el.className && el.className.baseVal !== undefined ? '' : el.className).split(' ')[0] + ' L' + Math.round(r.left) + ' R' + Math.round(r.right));
    }
    return { scroll: d.scrollWidth > w + 1, client: w, scrollW: d.scrollWidth, bad: bad.slice(0, 8) }; })()`);
  check(`${label}: no horizontal page overflow`, !overflow.scroll, `${overflow.scrollW} vs ${overflow.client}`);
  check(`${label}: no element overflows the viewport`, overflow.bad.length === 0, overflow.bad.join(' | '));
  const status = await evalJs(`document.getElementById('solve-status').textContent`);
  check(`${label}: workbench solves`, status === 'SOLVED', status);
}

const server = await serve();
let chrome, cdp, profile;
try {
  profile = mkdtempSync(join(tmpdir(), 'ml-audit-'));
  chrome = spawn(CHROME, ['--headless=new', '--mute-audio', '--user-data-dir=' + profile,
    '--remote-debugging-port=9377', '--no-first-run', '--disable-extensions', 'about:blank'],
    { stdio: 'ignore' });
  const ws = await newTabWs(9377);
  cdp = await connect(ws);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Network.enable');
  wireCollectors(cdp);

  await auditViewport(cdp, 1440, 900, '1440x900');
  await auditViewport(cdp, 390, 844, '390x844');

  /* Exercise the verification lab in the real browser at desktop size. */
  const labStart = mark();
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const evalJs = async (expr) => (await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  const sweep = await evalJs(`(async () => { document.getElementById('lab-run').click();
    for (let i = 0; i < 200 && document.getElementById('lab-tbody').children.length < 4; i++) await new Promise(r => setTimeout(r, 50));
    return {
    rows: document.getElementById('lab-tbody').children.length,
    badge: document.getElementById('lab-slope-badge').textContent,
    checks: document.getElementById('lab-checks-badge').textContent,
    polylines: document.querySelectorAll('#lab-chart polyline').length,
    digest: /[0-9a-f]{64}/.test(document.getElementById('lab-digest').textContent) }; })()`);
  check('lab sweep renders 4 rows in Chromium', sweep.rows === 4, JSON.stringify(sweep));
  check('lab slope badge measures p(L2) ~ 2', /p\(L2\) 2\./.test(sweep.badge || ''), sweep.badge);
  check('lab checks badge ALL PASS', sweep.checks === 'ALL PASS', sweep.checks);
  check('lab digest stamped', sweep.digest === true);
  const st = await evalJs(`(async () => { document.getElementById('lab-selftest-btn').click();
    for (let i = 0; i < 200 && !/PASS|FAIL/.test(document.getElementById('lab-selftest-badge').textContent); i++) await new Promise(r => setTimeout(r, 50));
    return document.getElementById('lab-selftest-badge').textContent; })()`);
  check('in-page self-tests all pass in Chromium', /22\/22 PASS/.test(st || ''), st);
  const hash = await evalJs(`location.hash`);
  check('strict #ml= hash synced', /^#ml=ml\.1\./.test(hash || ''), (hash || '').slice(0, 60));
  /* Full-page captures for visual review. */
  const shot = async (name) => {
    const cap = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const { writeFile } = await import('node:fs/promises');
    const p = `/tmp/meshlab-audit-${name}.png`;
    await writeFile(p, Buffer.from(cap.data, 'base64'));
    return p;
  };
  await evalJs(`document.getElementById('lab-table').scrollIntoView({block:'center'}); window.scrollBy(0,-150); true`);
  const shotPath = await shot('lab-desktop');
  await evalJs(`window.scrollTo(0,0); true`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evalJs(`document.getElementById('lab-table').scrollIntoView({block:'center'}); true`);
  const shotPathMobile = await shot('lab-mobile');
  check('screenshot written', !!shotPath && !!shotPathMobile, shotPath + ' , ' + shotPathMobile);

  await new Promise(r => setTimeout(r, 300));
  const labErr = phase(labStart);
  check('console errors during lab interaction', labErr.console.length === 0, labErr.console.slice(0, 3).join(' | '));
  check('page errors during lab interaction', labErr.page.length === 0, labErr.page.slice(0, 3).join(' | '));
  check('external requests during lab interaction', labErr.external.length === 0, labErr.external.slice(0, 3).join(' | '));
} finally {
  try { cdp && cdp.close(); } catch {}
  try { chrome && chrome.kill('SIGTERM'); } catch {}
  await new Promise(r => setTimeout(r, 400));
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
  server.close();
}
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
