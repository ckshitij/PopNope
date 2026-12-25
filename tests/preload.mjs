// Chrome can load a page in the background before the user goes there. That page
// must not reset or add to the list of the page on screen. Playwright turns
// preloading off, so this check drives Chromium directly.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Work on a copy: Chrome writes compiled rules into the folder it loads, and
// several browsers doing that in one folder break each other.
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'clickguard-'));
const ext = path.join(temp, 'extension');
fs.cpSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../extension'), ext, { recursive: true, filter: (f) => !f.includes('_metadata') });
// Chrome derives an unpacked extension's ID from its folder. Built-in extensions
// also have a background.js, so the ID is needed to find the right worker.
const id = createHash('sha256').update(fs.realpathSync(ext)).digest('hex').slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(what, fn) {
  for (const end = Date.now() + 10000; Date.now() < end; await wait(50)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
}
let preloads = 0;
const server = http.createServer((q, r) => {
  if (/prerender/.test(q.headers['sec-purpose'])) preloads++;
  r.writeHead(200, { 'content-type': 'text/html' }).end(q.url !== '/start' ? '<p>next' : `<body style="height:900px"><p>text</p><script>onclick=()=>{
    window.open('http://other.test/ad');const s=document.createElement('script');s.type='speculationrules';
    s.textContent='{"prerender":[{"urls":["/next"],"eagerness":"immediate"}]}';setTimeout(()=>document.body.append(s),1500)}</script>`);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const profile = path.join(temp, 'profile');
const chrome = spawn(process.env.CLICKGUARD_CHROME || chromium.executablePath(), ['--headless=new', '--no-first-run', '--no-sandbox',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
  '--disable-features=HttpsUpgrades', `--host-resolver-rules=MAP *.test 127.0.0.1:${server.address().port}`, 'about:blank'], { stdio: 'ignore' });

let failed = 0;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await until('Chromium', () => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0]);
  const connect = async (match) => {
    const target = await until('a target', async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(match));
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    let n = 0; const calls = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); calls.get(d.id)?.(d); };
    const call = (method, params = {}) => new Promise((ok) => { calls.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
    call.close = () => ws.close();
    return call;
  };
  const worker = await connect((t) => t.url === `chrome-extension://${id}/background.js`);
  const page = await connect((t) => t.type === 'page' && t.url === 'about:blank');
  await page('Page.navigate', { url: 'http://site.test/start' }); // only now is the extension surely loaded
  const inWorker = async (use) => (await worker('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression:
    `(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url?.endsWith('/start')); return t && (${use}); })()` })).result.result.value;
  const blocked = () => inWorker('(await getTab(t.id)).blocked');

  await until('protection to start', async () => {
    const state = await inWorker(`(await chrome.tabs.sendMessage(t.id, { type: 'ping' }, { frameId: 0 }).catch(() => 'absent'))`);
    // A browser that has just started may open the page before it loads the extension.
    if (state === 'absent') { await page('Page.reload'); await wait(500); }
    return state?.ready;
  });
  for (const type of ['mousePressed', 'mouseReleased']) await page('Input.dispatchMouseEvent', { type, x: 300, y: 300, button: 'left', clickCount: 1 });
  page.close(); // Chrome does not preload while a debugger is attached to the page
  await until('the pop-up to be blocked', async () => (await blocked()) === 1);
  const preloaded = await until('Chrome to preload the page', () => preloads > 0).catch(() => false);
  await wait(800);
  assert.equal(await blocked(), 1, 'the preloaded page changed the list');
  // Chrome decides for itself whether to preload, for example not when memory is short.
  if (!preloaded) console.log('skip  preloading another page: Chrome chose not to preload');
  else console.log('ok    preloading another page keeps this page’s list');
} catch (e) { failed = 1; console.log('FAIL  preloading another page keeps this page’s list\n      ', e.message); }
chrome.kill();
await new Promise((ok) => (chrome.exitCode !== null || chrome.signalCode ? ok() : chrome.on('exit', ok)));
server.close();
fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(failed);
