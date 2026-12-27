// Loads the real extension in Chromium and clicks through hostile and normal pages.
// Sign-in checks use login.live.com because Chrome forces many other sign-in hosts onto HTTPS.
// All *.test names (and ad domains) are answered by a local server; nothing goes online.
// Set POPNOPE_CHROME to use a specific Chromium, and SHOTS to a folder for screenshots.
// To run one check: GROUP=0 ONLY='part of its name' node tests/browser.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Checks do not depend on each other, so they are shared between a few browsers,
// each with its own profile and server.
const GROUPS = 3;
const group = process.env.GROUP;
if (group === undefined) {
  const runs = Array.from({ length: GROUPS }, (_, i) => new Promise((done) => {
    let out = '';
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, GROUP: String(i) } });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
    child.on('close', (code) => { process.stdout.write(out); done(code); });
  }));
  const bad = (await Promise.all(runs)).filter((code) => code !== 0).length;
  console.log(bad ? `\n${bad} of ${GROUPS} groups failed` : '\nAll passed');
  process.exit(bad ? 1 : 0);
}

// Work on a copy: Chrome writes compiled rules into the folder it loads, and
// several browsers doing that in one folder break each other.
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'popnope-'));
const ext = path.join(temp, 'extension');
fs.cpSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../extension'), ext, { recursive: true, filter: (f) => !f.includes('_metadata') });
const base = '<!doctype html><title>t</title><body style="margin:0;height:900px"><h1>Test page</h1><p id=text>Some text</p>';
const pages = {
  '/hijack': `${base}<button id=b>Play</button><script>document.addEventListener('click',()=>{window.r=window.open('http://other.test/ad?secret=1')})</script>`,
  '/mousedown': `${base}<script>addEventListener('mousedown',()=>window.open('http://other.test/ad'),true)</script>`,
  '/overlay': `${base}<button id=b onclick="window.hit=1">Real button</button><a id=o href="http://other.test/ad" target=_blank style="position:fixed;inset:0;z-index:9"></a>`,
  '/synthetic': `${base}<script>onclick=()=>{const a=document.createElement('a');a.href='http://other.test/ad';a.target='_blank';a.click();const c=document.createElement('a');c.href='http://other.test/ad2';c.target='_blank';c.dispatchEvent(new MouseEvent('click',{bubbles:true}))}</script>`,
  '/cleanframe': `${base}<script>onclick=()=>{const f=document.createElement('iframe');document.body.append(f);f.contentWindow.open('http://other.test/ad')}</script>`,
  '/tamper': `${base}<script>window.sawCore='__popNopeCore' in window;document.addEventListener('pn-hello',e=>window.leak=e.detail);document.dispatchEvent(new CustomEvent('pn-ready'));onclick=()=>window.open('http://other.test/ad')</script>`,
  '/tabunder': `${base}<button id=b onclick="window.open('/plain');location.href='http://other.test/ad'">Go</button>`,
  '/fallback': `${base}<button id=b>Play</button><a id=l href="http://other.test/article">Article</a><script>document.addEventListener('click',(e)=>{if(!window.open('http://other.test/ad')&&!e.target.href)location.href='http://third.test/ad'})</script>`,
  '/blank': `${base}<button id=b onclick="const w=window.open('');setTimeout(()=>{w.location='http://popads.net/x'},300)">Go</button>`,
  '/good': `${base}<a id=l href="http://other.test/article" target=_blank>Article</a> <a id=same href="http://other.test/article">Same tab</a>
    <button id=b onclick="window.open('/plain')">Help</button> <button id=s onclick="window.open('http://login.live.com/login','s','width=400,height=400')">Sign in</button>
    <button id=x onclick="window.open('http://other.test/docs')">Docs</button><form action="/plain" target=_blank><button id=f>Send</button></form>`,
  '/adlink': `${base}<a id=l href="http://click.popads.net/x">Download</a>`,
  '/issues': `${base}<form action="http://other.test/login"><input type=password></form><img src="/missing.png"><script>setTimeout(()=>{throw new Error('broke http://a.test/x?token=abc <img src=x>')},50);Promise.reject(new Error('nope'))</script>`,
  '/loop': `${base}<script>let n=0;setInterval(()=>window.open('http://other.test/ad'+(n++)),10)</script>`,
  '/named': `${base}<iframe name=view></iframe><button id=b onclick="window.open('http://other.test/in','view')">Show</button><button id=c onclick="const a=document.createElement('a');a.href='http://other.test/in2';a.target='view';a.click()">Show</button>`,
  '/blankany': `${base}<script>onclick=()=>window.open('')</script>`,
  '/embed': `${base}<iframe src="http://widget.test/signin" style="width:300px;height:100px"></iframe><script>onmessage=()=>window.open('http://login.live.com/login')</script>`,
  '/moveon': `${base}<button id=b onclick="window.open('/plain');location.href='/next'">Go</button>`,
  '/signin': `<body><button id=b onclick="parent.postMessage(1,'*')">Sign in</button>`,
  '/video': `${base}<script src="http://cdn.teads.tv/player.js"></script><script src="http://cdn.other.test/lib.js"></script>
    <script src="http://imasdk.googleapis.com/js/sdkloader/ima3.js"></script><script>
    // What a typical player does: ask for an ad, and start the video when there is none.
    if (window.google?.ima) { const i = google.ima; i.settings.setLocale('en'); i.settings.setSomethingNew(1);
      new i.AdDisplayContainer(document.body).initialize(); const l = new i.AdsLoader();
      l.addEventListener(i.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED, () => { window.ad = 1 });
      l.addEventListener(i.AdErrorEvent.Type.AD_ERROR, (e) => { window.started = e.getError().getErrorCode() });
      const r = new i.AdsRequest(); r.adTagUrl = 'http://x.test'; r.setAdWillAutoPlay(true); l.requestAds(r); }</script>`,
  // Built the way a real pop-up network does it: a box outside <body>, filled and styled late.
  '/floatad': `${base}<script>window.put=()=>{const d=document.createElement('div');d.className='ad';document.documentElement.append(d);
    setTimeout(()=>{const f=document.createElement('iframe');f.setAttribute('sandbox','allow-same-origin allow-scripts allow-popups');f.srcdoc='<button>Click Allow if you are not a robot</button>';d.append(f);
    setTimeout(()=>{d.style.cssText='position:fixed;inset:0;z-index:2147483647'},50)},50)};put()</script>`,
  '/stubborn': `${base}<script>window.n=0;const put=()=>{n++;const d=document.createElement('div');d.style.cssText='position:fixed;inset:0;z-index:2147483647';d.append(document.createElement('iframe'));document.documentElement.append(d)};
    new MutationObserver((l)=>{if(l.some(m=>m.removedNodes.length))put()}).observe(document.documentElement,{childList:true});put()</script>`,
  // Other ways to build one: inside <body> with no frame, and hidden in a closed shadow root.
  '/lure': `${base}<div id=ad style="position:fixed;left:20%;top:20%;width:50%;height:50%;z-index:99999999;background:#000;color:#fff">Press "Allow" to verify that you are human <button>Continue</button></div>`,
  '/shadowad': `${base}<script>const d=document.createElement('div');d.id='ad';d.style.cssText='position:fixed;inset:10%;z-index:2147483647';document.documentElement.append(d);
    const r=d.attachShadow({mode:'closed'});r.innerHTML='<iframe src="http://widget.test/x" style="width:100%;height:100%"></iframe>'</script>`,
  // The page reacts to a click inside a frame it wrote, and an ad box styled at the last moment.
  '/frameclick': `${base}<iframe id=f srcdoc="<button id=b onclick=&quot;parent.go()&quot;>Close</button>"></iframe><script>go=()=>{if(!window.open('http://other.test/ad'))location.href='http://third.test/ad'}</script>`,
  '/lateframe': `${base}<script>const d=document.createElement('div');const f=document.createElement('iframe');f.srcdoc='<body style="margin:0"><a href="http://other.test/ad" target=_blank style="position:fixed;inset:0">x</a>';f.style.cssText='width:100%;height:100%';d.append(f);document.documentElement.append(d);
    window.show=()=>{d.style.cssText='position:fixed;inset:0;z-index:2147483647'}</script>`,
  // Boxes that must stay.
  '/boxes': `${base}<div class=keep style="position:fixed;left:0;right:0;bottom:0;height:200px;z-index:2147483647;background:#eee">We use cookies <a href="http://other.test/policy">Policy</a><button>Allow all</button><iframe src="http://widget.test/consent"></iframe></div>
    <div class=keep style="position:fixed;left:0;right:0;top:0;height:150px;z-index:99999999;background:#ddd">Click Allow to use your camera and microphone</div>`,
  '/chat': `${base}<div id=chat style="position:fixed;right:0;bottom:0;z-index:2147483647"><iframe id=f sandbox="allow-same-origin allow-scripts allow-popups" srcdoc="<button id=b onclick=&quot;window.open('http://other.test/ad')&quot;>Continue</button><a id=l target=_blank href=http://other.test/article>Link</a>"></iframe></div>`,
  '/adscript': `${base}<script src="http://x7.other.test/rUkM2F4aGosY/153701"></script><script src="http://cdn.other.test/lib.js"></script>`,
  '/plain': base,
};
const server = http.createServer((q, r) => {
  const p = q.url.split('?')[0];
  r.writeHead(p === '/missing.png' ? 404 : 200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' })
    .end(pages[p] ?? (p.endsWith('.js') || p.startsWith('/rUk') ? '(window.ran ??= []).push(document.currentScript.src)' : base));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const profile = path.join(temp, 'profile');
const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.POPNOPE_CHROME || undefined, headless: false, viewport: { width: 1000, height: 700 },
  args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable',
    `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`],
});
const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
const swErrors = [];
sw.on('console', (m) => m.type() === 'error' && swErrors.push(m.text()));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const home = ctx.pages()[0];

const ui = await ctx.newPage();
await ui.goto(`chrome-extension://${id}/ui/options.html`);
const ask = (type, data) => ui.evaluate(([t, d]) => chrome.runtime.sendMessage({ type: t, ...d }), [type, data]);
const codes = async () => (await ask('getAll')).log.map((i) => i.code);
/** Wait until something becomes true, then return how long it took. */
async function until(what, fn, ms = 4000) {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > ms) assert.fail(`timed out waiting for ${what}; log: ${await codes()}; tabs: ${ctx.pages().map((x) => x.url())}`);
    await wait(40);
  }
}
const recorded = (code) => until(`"${code}" in the log`, async () => (await codes()).includes(code));

async function visit(p, site = 'site.test') {
  for (const x of ctx.pages()) if (x !== ui && x !== home) await x.close();
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`http://${site}${p}`);
  await until('protection to start', () => sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    return !!(await chrome.tabs.sendMessage(tab.id, { type: 'ping' }, { frameId: 0 }).catch(() => null))?.ready;
  }, page.url()));
  await wait(100);
  return page;
}
const others = (page) => ctx.pages().filter((x) => x !== ui && x !== home && x !== page).map((x) => x.url());

let failed = 0;
let index = 0;
async function check(name, fn, everyGroup = false) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  if (!everyGroup && !process.env.ONLY && index++ % GROUPS !== Number(group)) return;
  const start = Date.now();
  try {
    if (!everyGroup) await reset();
    await fn(); console.log('ok   ', name, `(${Date.now() - start} ms)`); } catch (e) { failed++; console.log('FAIL ', name, `(${Date.now() - start} ms)`, '\n      ', e.message.split('\n').slice(0, 8).join('\n       ')); }
}
async function reset() {
  const { settings } = await ask('getAll');
  for (const site of Object.keys(settings.sites)) await ask('setSite', { site, mode: null });
  for (const site of Object.keys(settings.video)) await ask('setSite', { site, mode: null });
  await ask('setGeneral', { defaultMode: 'balanced', blockVideoAds: true });
  for (const [site, list] of Object.entries(settings.allow)) for (const dest of list) await ask('removeAllow', { site, dest });
  await ask('clearLog');
}
async function blocked(p, code, act = (x) => x.click('#text')) {
  await ask('clearLog');
  const page = await visit(p);
  await act(page);
  await recorded(code);
  await wait(400); // long enough for a tab that slipped through to show up
  assert.deepEqual(others(page), [], 'a new tab stayed open');
  assert.match(page.url(), /^http:\/\/site\.test/);
  return page;
}
async function opens(p, sel, url, opt) {
  const page = await visit(p);
  await page.click(sel, opt);
  await until('a new tab', () => url.test(others(page)[0]));
  await wait(400); // it must also stay open
  assert.equal(others(page).length, 1);
}

await check('blocks a click-anywhere pop-up', async () => {
  const page = await blocked('/hijack', 'not-a-button');
  assert.equal(await page.evaluate(() => window.r), null);
});
await check('blocks it on a real button too', () => blocked('/hijack', 'page-wide', (p) => p.click('#b')));
await check('blocks a pop-up on mouse down', () => blocked('/mousedown', 'not-a-button'));
await check('blocks an invisible link, then the real button works', async () => {
  const page = await blocked('/overlay', 'overlay', async (p) => p.mouse.click(30, 120));
  await page.click('#b', { timeout: 2000 });
  assert.equal(await page.evaluate(() => window.hit), 1);
});
await check('blocks links clicked by scripts', () => blocked('/synthetic', 'not-a-button'));
await check('closes a pop-up opened through a fresh iframe', () => blocked('/cleanframe', 'no-click'));
await check('page cannot find or switch off the guard', async () => {
  const page = await blocked('/tamper', 'not-a-button');
  assert.deepEqual(await page.evaluate(() => [window.sawCore, window.leak]), [false, undefined]);
});
await check('blocks a known ad link', () => blocked('/adlink', 'ad-network', (p) => p.click('#l')));
await check('closes a blank pop-up that turns into an ad', () => blocked('/blank', 'ad-network', (p) => p.click('#b')));
await check('keeps a wanted tab when the page moves on', async () => {
  const page = await visit('/moveon');
  await page.click('#b'); await until('the page to move on', () => page.url().endsWith('/next')); await wait(800);
  assert.deepEqual(others(page), ['http://site.test/plain']);
});
await check('stops the original tab being redirected', async () => {
  const page = await visit('/tabunder');
  await page.click('#b');
  await recorded('tab-under');
  await until('its own pop-up', () => others(page).length === 1); // or it would show up in the next check
  assert.match(page.url(), /site\.test\/tabunder/);
});

await check('a refused pop-up cannot send this tab to the ad instead', async () => {
  for (const sel of ['#text', '#b']) {
    await ask('clearLog');
    const page = await visit('/fallback');
    await page.click(sel); await recorded('click-redirect'); await wait(300);
    assert.match(page.url(), /site\.test\/fallback/);
  }
  const page = await visit('/fallback');
  await page.click('#l'); await until('the link that was clicked', () => /other\.test\/article/.test(page.url()));
});
await check('opens a normal new-tab link', () => opens('/good', '#l', /other\.test\/article/));
await check('opens a link with Cmd/Ctrl-click', () => opens('/good', '#same', /other\.test\/article/, { modifiers: ['ControlOrMeta'] }));
await check('opens a link with middle click', () => opens('/good', '#same', /other\.test\/article/, { button: 'middle' }));
await check('opens a same-site window from a button', () => opens('/good', '#b', /site\.test\/plain/));
await check('opens another site from a button', () => opens('/good', '#x', /other\.test\/docs/));
await check('opens a sign-in window', () => opens('/good', '#s', /login\.live\.com/));
await check('opens a form in a new tab', () => opens('/good', '#f', /site\.test\/plain/));
await check('follows a normal link in the same tab', async () => {
  const page = await visit('/good'); await page.click('#same'); await wait(500);
  assert.match(page.url(), /other\.test\/article/);
});

await check('strict blocks buttons but not links or sign-in', async () => {
  await ask('setSite', { site: 'site.test', mode: 'strict' });
  await blocked('/good', 'strict', (p) => p.click('#x'));
  await opens('/good', '#l', /other\.test/);
  await opens('/good', '#s', /login\.live\.com/);
});
await check('off lets everything through and records nothing, for that website only', async () => {
  await ask('setSite', { site: 'site.test', mode: 'off' });
  await ask('clearLog');
  await opens('/hijack', '#text', /other\.test/);
  assert.deepEqual((await ask('getAll')).log.filter((i) => i.site === 'site.test'), []);
  const page = await visit('/hijack', 'another.test');
  await page.click('#text'); await wait(600);
  assert.deepEqual(others(page), []);
  await ask('setSite', { site: 'site.test', mode: null });
});
await check('turning a website off works without a reload', async () => {
  const page = await visit('/hijack');
  await ask('setSite', { site: 'site.test', mode: 'off' }); await wait(200);
  await page.click('#text');
  await until('a new tab', () => others(page).length === 1);
  await ask('setSite', { site: 'site.test', mode: null });
});

// What the buttons in the panel do.
const act = async (page, action) => {
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url).id, page.url());
  const { items } = await ask('getTab', { tabId });
  await ask('act', { tabId, action, id: items.find((i) => i.kind === 'popup').id });
};
await check('shows a number on the icon and adds nothing to the page', async () => {
  const page = await visit('/hijack');
  const before = await page.content();
  for (const n of ['1', '2']) {
    await page.click('#text');
    await until(`${n} on the icon`, () => sw.evaluate(async ([url, want]) => {
      const t = (await chrome.tabs.query({})).find((x) => x.url === url);
      return (await chrome.action.getBadgeText({ tabId: t.id })) === want;
    }, [page.url(), n]));
  }
  assert.equal(await page.content(), before);
});
await check('"Open once" opens only that pop-up', async () => {
  const page = await blocked('/hijack', 'not-a-button');
  await act(page, 'open');
  await until('the pop-up', () => others(page)[0] === 'http://other.test/ad?secret=1');
  await page.bringToFront(); await page.click('#text'); await wait(500);
  assert.equal(others(page).length, 1, 'the next one is blocked again');
});
await check('"Always allow here" is remembered', async () => {
  const page = await blocked('/hijack', 'not-a-button');
  await act(page, 'always');
  // It also opens the pop-up. Wait for it, or it can arrive late and be counted below.
  await until('the pop-up', () => /other\.test/.test(others(page)[0]));
  assert.deepEqual((await ask('getAll')).settings.allow, { 'site.test': ['other.test'] });
  await opens('/hijack', '#text', /other\.test/);
});
await check('"Allow next pop-up" lets exactly one through', async () => {
  const page = await blocked('/blankany', 'not-a-button');
  await act(page, 'grant');
  await page.click('#text'); await until('the pop-up', () => others(page).length === 1);
  await page.bringToFront(); await page.click('#text'); await wait(600);
  assert.equal(others(page).length, 1);
});

await check('records errors and security concerns without private details', async () => {
  await ask('clearLog');
  await visit('/issues');
  for (const code of ['cross-form', 'http-password', 'js', 'promise', 'resource']) await recorded(code);
  const { log } = await ask('getAll');
  assert.deepEqual(log.map((i) => i.code).sort(), ['cross-form', 'http-password', 'js', 'promise', 'resource']);
  assert.ok(!JSON.stringify(log).includes('token'));
});
await check('rejects invalid settings', async () => {
  await ask('setSite', { site: '__proto__', mode: 'off' });
  await ask('setSite', { site: 'x.test', mode: 'nonsense' });
  const { sites } = (await ask('getAll')).settings;
  assert.deepEqual(Object.keys(sites), []);
});

await check('a page opening pop-ups in a loop cannot flood the log', async () => {
  await visit('/loop'); await wait(2500);
  const total = (await ask('getAll')).log.filter((i) => i.kind === 'popup').reduce((n, i) => n + i.count, 0);
  assert.ok(total >= 1 && total <= 30, `${total} entries recorded`);
});
await check('opening something in an embedded frame is not a pop-up', async () => {
  await ask('setSite', { site: 'site.test', mode: 'strict' });
  const page = await visit('/named');
  await page.click('#b'); await until('the frame to load', () => page.frames().some((f) => f.url().endsWith('/in')));
  await page.click('#c'); await until('the frame to load again', () => page.frames().some((f) => f.url().endsWith('/in2')));
});
await check('sign-in from an embedded button works', async () => {
  const page = await visit('/embed');
  await page.frames().find((f) => f.url().includes('signin')).click('#b');
  await until('the sign-in window', () => /login\.live/.test(others(page)[0])); await wait(400);
  assert.equal(others(page).length, 1);
});
await check('turning a website off and on keeps its level', async () => {
  for (const mode of ['strict', 'off', 'on']) await ask('setSite', { site: 'site.test', mode });
  assert.equal((await ask('getAll')).settings.sites['site.test'], 'strict');
});

const layers = (page) => page.evaluate(() => [...document.documentElement.children].filter((x) => x.querySelector('iframe') && !x.matches('body')).length);
await check('removes an ad laid over the page, and later ones', async () => {
  const page = await visit('/floatad');
  await recorded('ad-layer'); assert.equal(await layers(page), 0);
  await page.evaluate(() => put()); await wait(1200);
  assert.equal(await layers(page), 0);
  assert.equal((await ask('getAll')).log.find((i) => i.code === 'ad-layer').count, 2);
  await ask('setSite', { site: 'site.test', mode: 'off' });
  const off = await visit('/floatad'); await wait(500);
  assert.equal(await layers(off), 1, 'off means off');
});
await check('removes ads over the page however they are built', async () => {
  for (const p of ['/lure', '/shadowad']) {
    await ask('clearLog');
    const page = await visit(p);
    await recorded('ad-layer'); assert.equal(await page.locator('#ad').count(), 0, p);
  }
});
await check('a click inside a frame the page wrote cannot send the tab to an ad', async () => {
  const page = await visit('/frameclick');
  await page.frameLocator('#f').locator('#b').click();
  await recorded('click-redirect'); await wait(400);
  assert.match(page.url(), /frameclick/); assert.deepEqual(others(page), []);
});
await check('removes an ad box on the press, before the click lands', async () => {
  const page = await visit('/lateframe'); await wait(1000);
  await page.evaluate(() => show()); // a style change alone does not trigger a check
  await page.mouse.click(500, 300);
  await recorded('ad-layer'); await wait(400);
  assert.deepEqual(others(page), []); assert.equal(await layers(page), 0);
});
await check('leaves cookie and permission boxes alone, even on Strict', async () => {
  await ask('setSite', { site: 'site.test', mode: 'strict' });
  const page = await visit('/boxes'); await wait(1200);
  assert.equal(await page.locator('.keep:visible').count(), 2);
});
await check('a page that keeps adding ads cannot hang the tab', async () => {
  const page = await visit('/stubborn'); await wait(2500);
  const n = await page.evaluate(() => window.n);
  assert.ok(n > 1 && n < 100, `${n} added`);
});
await check('leaves chat boxes alone, but not pop-ups from them', async () => {
  const page = await blocked('/chat', 'frame', (p) => p.frameLocator('#f').locator('#b').click());
  assert.ok(await page.isVisible('#chat'));
  await page.frameLocator('#f').locator('#l').click();
  await until('the link to open', () => /other\.test\/article/.test(others(page)[0])); await wait(400);
  assert.equal(others(page).length, 1);
});
await check('blocks pop-up network scripts unless the website is off', async () => {
  const ran = async () => { const p = await visit('/adscript'); await wait(300); return p.evaluate(() => String(window.ran)); };
  let r = await ran(); assert.doesNotMatch(r, /rUk/); assert.match(r, /lib\.js/);
  await recorded('ad-script');
  await ask('setVideo', { site: 'site.test', on: false });
  assert.doesNotMatch(await ran(), /rUk/, 'the video ad switch does not affect it');
  await ask('setSite', { site: 'site.test', mode: 'off' });
  assert.match(await ran(), /rUk/, 'off means off');
});

// Judge by which scripts ran, not by requests: Chrome may reuse a file it already has.
const loads = async (site) => {
  const page = await visit('/video', site);
  await wait(300);
  const { ran, started } = await page.evaluate(() => ({ ran: String(window.ran), started: window.started }));
  assert.match(ran, /cdn\.other\.test/, 'an ordinary script must run');
  return { ad: ran.includes('teads.tv'), started };
};
await check('blocks video ads and lets the player start', async () => {
  assert.deepEqual(await loads(), { ad: false, started: 1009 });
  await recorded('video-ad'); await recorded('video-sdk');
  assert.deepEqual((await ask('getAll')).log.filter((i) => i.code === 'resource').map((i) => `${i.site} ${i.dest}`), [], 'a blocked ad is not a page error');
});
await check('video ad blocking follows each website and the general settings', async () => {
  await ask('setVideo', { site: 'site.test', on: false });
  assert.deepEqual(await loads(), { ad: true, started: undefined });
  assert.equal((await loads('another.test')).ad, false);
  assert.ok(!(await codes()).includes('video-sdk') || (await ask('getAll')).log.every((i) => i.kind !== 'video' || i.site === 'another.test'));
  await ask('setVideo', { site: 'site.test', on: true });
  await ask('setSite', { site: 'site.test', mode: 'off' });
  assert.equal((await loads()).ad, true, 'off means off');
  await ask('setGeneral', { defaultMode: 'off' });
  await ask('setSite', { site: 'site.test', mode: 'balanced' });
  assert.equal((await loads()).ad, false, 'turned on by hand');
  assert.equal((await loads('another.test')).ad, true, 'off by default');
  await ask('setGeneral', { defaultMode: 'balanced', blockVideoAds: false });
  await ask('setSite', { site: 'site.test', mode: null });
  assert.equal((await loads()).ad, true, 'ads allowed everywhere');
});
await check('switching a website off and on always applies to the next load', async () => {
  for (let i = 0; i < 5; i++) {
    await ask('setSite', { site: 'site.test', mode: 'off' });
    assert.equal((await loads()).ad, true, `off, round ${i}`);
    await ask('setSite', { site: 'site.test', mode: 'on' });
    assert.equal((await loads()).ad, false, `on, round ${i}`);
  }
});
await check('ad rules match only what they should', async () => {
  const outcome = (url, initiator = 'https://site.test', type = 'script') => sw.evaluate(async (r) =>
    (await chrome.declarativeNetRequest.testMatchOutcome(r)).matchedRules.map((m) => m.ruleId)[0] ?? 0, { url, initiator, type });
  const vast = 'https://pubads.g.doubleclick.net/gampad/ads?iu=/1/x&output=xml_vast4&env=vp';
  assert.equal(await outcome('https://s0.2mdn.net/a.mp4', undefined, 'media'), 1);
  assert.equal(await outcome(vast, undefined, 'xmlhttprequest'), 1);
  assert.equal(await outcome('https://cdn.taboola.com/libtrc/x/loader.js'), 1);
  assert.equal(await outcome('https://googleads.g.doubleclick.net/pagead/ads', undefined, 'sub_frame'), 1);
  assert.equal(await outcome('https://www.taboola.com/', undefined, 'main_frame'), 0);
  assert.equal(await outcome('https://www.google.com/recaptcha/api.js'), 0);
  assert.equal(await outcome('https://imasdk.googleapis.com/js/sdkloader/ima3.js?x=1'), 3);
  assert.equal(await outcome('https://imasdk.googleapis.com/js/sdkloader/ima3_dai.js'), 0);
  assert.equal(await outcome(vast, 'https://www.youtube.com', 'xmlhttprequest'), 0);
  assert.equal(await outcome('https://www.teads.tv/', 'https://www.teads.tv'), 0);
  assert.equal(await outcome('https://www.teads.tv/', undefined, 'main_frame'), 0);
});

await check('panel and settings page show the right things', async () => {
  const page = await visit('/hijack');
  await page.click('#text'); await wait(500);
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 360, height: 560 });
  // Opened as a tab here, so tell it which tab is the active one.
  await panel.addInitScript(() => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async (o) => (o.active ? (await q({})).filter((t) => t.url?.startsWith('http://site.test')) : q(o)); });
  const errs = []; for (const x of [panel, ui]) x.on('pageerror', (e) => errs.push(e.message));
  await panel.goto(`chrome-extension://${id}/ui/popup.html`); await wait(400);
  assert.equal(await panel.textContent('#site'), 'site.test');
  assert.equal(await panel.isVisible('#reload'), false);
  assert.match(await panel.textContent('#t-blocked'), /^1 Blocked/);
  const shot = (p, n, o) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png`, ...o });
  await shot(panel, 'panel');
  await panel.click('#t-security'); assert.match(await panel.textContent('#list'), /not encrypted/);
  await panel.emulateMedia({ colorScheme: 'dark' }); await shot(panel, 'panel-dark');
  await panel.click('#video'); await wait(400);
  assert.match(await panel.textContent('#reload'), /apply the ad setting/);
  assert.equal(await panel.isVisible('#reload'), true);
  await shot(panel, 'panel-video');
  await panel.click('#video'); await wait(400);
  assert.equal(await panel.isVisible('#reload'), false);
  await panel.click('#on'); await wait(400);
  assert.equal((await ask('getAll')).settings.sites['site.test'], 'off');
  await shot(panel, 'panel-off');
  await ui.fill('#addSite', 'https://www.example.co.uk/page'); await ui.click('#add button'); await wait(300);
  assert.match(await ui.textContent('#sites'), /example\.co\.uk/);
  assert.equal(await ui.locator('#sites input:checked').count(), 0, 'nothing is blocked on websites that are off');
  await shot(ui, 'settings', { fullPage: true });
  assert.deepEqual(errs, []);
});
await check('background worker logged no errors', () => assert.deepEqual(swErrors.filter((e) => !e.includes('Invalid website')), []), true);

await ctx.close();
server.close();
fs.rmSync(temp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
