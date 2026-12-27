/*
 * Runs beside the page in Chrome's isolated world, where page scripts cannot
 * reach it. It keeps its own record of real clicks, stops deceptive links and
 * redirects, removes ads laid over the page and looks for security concerns. It adds
 * nothing to the page.
 */
(() => {
  'use strict';
  const C = globalThis.__popNopeCore;
  const isTop = window === window.top;
  let cfg = { mode: 'off', allow: [], topSite: '', grantUntil: 0 }; // off until settings arrive

  // After an extension update this old copy loses its connection; fail quietly.
  const tell = (msg) => {
    try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); }
  };
  // A page can try to open windows in a loop. Limit what is passed on, and count
  // attempts without a click separately so they cannot crowd out real ones.
  const limiter = (burst, perSecond) => {
    let left = burst, last = Date.now();
    return () => {
      const now = Date.now();
      left = Math.min(burst, left + ((now - last) / 1000) * perSecond);
      last = now;
      return left >= 1 && !!left--;
    };
  };
  const limits = { clicked: limiter(20, 1), unasked: limiter(5, 0.1) };
  const reportBlocked = (kind, code, url) => {
    if (limits[code === 'no-click' ? 'unasked' : 'clicked']()) report(kind, code, url);
  };
  const report = (kind, code, url = '', text = '') => tell({ type: 'report', kind, code, url: String(url).slice(0, 4000), text });

  /* ---------- Channel to page-guard.js ---------- */
  let channel = '';
  const toPage = (msg) => channel && document.dispatchEvent(new CustomEvent(channel + '<', { detail: JSON.stringify(msg) }));
  document.addEventListener('pn-hello', (e) => {
    channel = String(e.detail);
    document.addEventListener(channel + '>', (ev) => {
      let m; try { m = JSON.parse(ev.detail); } catch { return; }
      const g = gesture();
      if (m.opened) { if (g) g.opened++; return; }
      if (m.kind === 'popup') { if (g) g.blocked = true; if (frameClick) frameClick.blocked = true; reportBlocked('popup', m.code, m.url); disarmOverlay(); }
      if (m.kind === 'error') report('error', m.code, m.url, m.text);
    });
    toPage({ ack: true });
  }, { once: true });
  document.dispatchEvent(new CustomEvent('pn-ready'));

  /* ---------- Clicks ---------- */
  const frameSite = () => C.siteOfUrl(location.href) || C.siteOfUrl(self.origin);
  const topSite = () => cfg.topSite || frameSite();
  const noAddress = !isTop && location.protocol === 'about:';
  let lastTarget = null;

  // Stop a click-trapping layer from catching the next click too.
  function disarmOverlay() {
    if (gesture()?.overlay && lastTarget?.isConnected) lastTarget.style.setProperty('pointer-events', 'none', 'important');
  }

  // A click inside a frame the page wrote itself is invisible to the page around it.
  // Such frames share this isolated world with their parent, so tell it directly:
  // the click must not be able to move this tab, and an ad box is removed on the press.
  let frameClick = null;
  const lastClick = () => { const g = gesture(); return frameClick && (!g || frameClick.time > g.time) ? frameClick : g; };
  globalThis.__popNopeParent = (g, pressed) => {
    frameClick = { ...g, inFrame: true };
    if (noAddress) tellParent(g, pressed);
    else if (isTop && pressed) removeAdLayers();
  };
  function tellParent(g, pressed) {
    try { parent.__popNopeParent?.(g, pressed); } catch { /* another website's page */ }
  }

  const gesture = C.trackGestures((e, g) => {
    lastTarget = e.composedPath()[0];
    if (noAddress) tellParent(g, e.type === 'pointerdown');
    if (cfg.mode === 'off' || !g.link || (e.type !== 'click' && e.type !== 'auxclick')) return;
    if (e.type === 'auxclick' && e.button !== 1) return;
    const code = C.decide({ mode: cfg.mode, kind: 'link', url: g.link, gesture: g, allow: cfg.allow, frameSite: frameSite(), topSite: topSite() });
    if (!code) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    reportBlocked('popup', code, g.link);
    disarmOverlay();
  });

  /* ---------- Redirects of this tab ---------- */
  if (isTop && window.navigation) {
    navigation.addEventListener('navigate', (e) => {
      if (!e.cancelable || e.destination.sameDocument || e.downloadRequest !== null) return;
      if (e.navigationType !== 'push' && e.navigationType !== 'replace') return;
      const code = C.decideRedirect({ mode: cfg.mode, url: e.destination.url, topSite: topSite(), gesture: lastClick(), allow: cfg.allow });
      if (!code) return;
      e.preventDefault();
      reportBlocked('redirect', code, e.destination.url);
    });
  }

  /* ---------- Ads laid over the page ---------- */
  // Look at what is actually on top at points spread over the window, however it got
  // there, and let core.js weigh the signs.
  const seenLayers = new WeakMap(); // box -> did it appear without a click?
  const shadow = (el) => (el instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(el) : null);

  function floatingBox(el) {
    for (let box = null; ; el = el.parentElement) {
      if (!el || el.matches('html,body')) return box;
      if (getComputedStyle(el).position === 'fixed') box = el; // the outermost one
    }
  }
  function signsOf(box) {
    const frames = [];
    let text = '';
    let own = true;
    const read = (root) => {
      text += ` ${root.textContent.slice(0, 3000)}`;
      for (const f of root.querySelectorAll('iframe')) look(f);
    };
    const look = (f) => {
      const src = f.getAttribute('src') ?? '';
      const u = C.parse(src, document.baseURI);
      if (u?.protocol.endsWith('-extension:')) own = false; // belongs to another extension
      if (!src || src.startsWith('about:') || (C.isWeb(u) && C.siteOf(u.hostname) !== topSite())) frames.push(f);
      try { if (f.contentDocument?.body) text += ` ${f.contentDocument.body.innerText.slice(0, 3000)}`; } catch { /* another website */ }
    };
    if (box.matches('iframe')) look(box); else read(box);
    for (const el of [box, ...box.children]) if (shadow(el)) read(shadow(el));
    return own && {
      outside: !document.body?.contains(box),
      topmost: Number(getComputedStyle(box).zIndex) >= 1e6,
      uninvited: seenLayers.get(box),
      frame: frames.length > 0,
      opener: frames.some((f) => f.sandbox.contains('allow-popups')),
      lure: C.isLure(text.replace(/\s+/g, ' ')),
    };
  }
  function removeAdLayers() {
    if (cfg.mode === 'off') return;
    const boxes = new Set();
    for (let x = 1; x < 12; x += 2) for (let y = 1; y < 12; y += 2) {
      const box = floatingBox(document.elementFromPoint((innerWidth * x) / 12, (innerHeight * y) / 12));
      if (box) boxes.add(box);
    }
    for (const box of boxes) {
      const g = gesture();
      if (!seenLayers.has(box)) seenLayers.set(box, !g || Date.now() - g.time > 1500);
      const signs = signsOf(box);
      if (!signs || !C.isAdLayer(signs, cfg.mode)) continue;
      box.remove();
      reportBlocked('ad', 'ad-layer', '');
    }
  }
  // Check soon after the page changes, and once more for boxes that are filled or
  // moved into place later. Never more than about three times a second.
  let checking = false;
  function checkLayers() {
    if (!isTop || checking || cfg.mode === 'off') return;
    checking = true;
    setTimeout(removeAdLayers, 100);
    setTimeout(() => { checking = false; removeAdLayers(); }, 700);
  }
  if (isTop) new MutationObserver(checkLayers).observe(document, { childList: true, subtree: true });

  /* ---------- Messages from the background worker ---------- */
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === 'config') apply(msg.cfg);
    if (msg.type === 'ping') reply({ ready });
    if (msg.type === 'verify') {
      // A tab really did open. Judge it again here, out of the page's reach.
      apply(msg.cfg);
      const g = gesture();
      // The page that opened it has already gone; this one knows nothing about it.
      if (performance.timeOrigin > msg.time) return reply({ code: '' });
      if (g?.menu) return reply({ code: '' }); // right-click > Open in new tab
      if (cfg.grantUntil > Date.now()) { cfg.grantUntil = 0; return reply({ code: '' }); }
      // page-guard.js has already counted this window if it saw it.
      const seen = g && { ...g, opened: Math.max(0, g.opened - 1) };
      const code = C.decide({ mode: cfg.mode, kind: 'open', url: msg.url, gesture: seen, allow: cfg.allow, frameSite: frameSite(), topSite: topSite(), noAddress, maxAge: 8000 });
      if (code) { if (g) g.blocked = true; disarmOverlay(); }
      reply({ code });
    }
  });
  let ready = false;
  function apply(next) {
    cfg = next;
    ready = true;
    toPage(cfg);
    if (cfg.mode !== 'off' && isTop) { scanSoon(); checkLayers(); }
  }
  // Without an answer the page would stay unprotected, so ask again for a while.
  const hello = (tries = 5) => tell({ type: 'hello' }).then((c) => {
    if (c) apply(c);
    else if (tries > 1 && chrome.runtime?.id) setTimeout(hello, 300 * (6 - tries), tries - 1);
  });
  // Chrome may load a page in the background before the user goes there.
  if (document.prerendering) document.addEventListener('prerenderingchange', () => hello(), { once: true });
  else hello();
  addEventListener('pageshow', (e) => { if (e.persisted) { found.clear(); hello(); } });

  /* ---------- Errors and security concerns ---------- */
  const found = new Set();
  const concern = (code, url = '') => {
    if (found.has(code)) return; // the worker ignores websites that are off
    found.add(code);
    report('security', code, url);
  };
  // The worker knows whether ads are blocked here and drops these if not.
  let adReports = 20;
  const adFile = (el, replaced) => {
    const code = C.adFile(el.src);
    if (!code || (code === 'video-sdk') !== replaced || adReports <= 0) return false;
    adReports--;
    report('video', code, el.src);
    return true;
  };
  // On the document, because an element's load event never reaches the window.
  document.addEventListener('load', (e) => { if (e.target instanceof HTMLScriptElement) adFile(e.target, true); }, true);
  let failures = 10;
  addEventListener('error', (e) => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    if (adFile(el, false)) return;
    if (el instanceof HTMLScriptElement && C.isAdScript(el.src, topSite())) return reportBlocked('ad', 'ad-script', el.src);
    if (failures-- > 0) report('error', 'resource', el.src || el.href || '', el.localName);
  }, true);
  document.addEventListener('securitypolicyviolation', (e) => {
    if (e.disposition === 'enforce') concern('csp', e.blockedURI);
  });

  function scan() {
    const { protocol, hostname } = location;
    const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$|\.localhost$/.test(hostname);
    const plain = protocol === 'http:' && !local;
    const password = document.querySelector('input[type=password]');
    if (plain) concern(password ? 'http-password' : 'http');
    if (/(^|\.)xn--/.test(hostname)) concern('lookalike');
    for (const form of document.forms) {
      const to = C.parse(form.getAttribute('action') || location.href, document.baseURI);
      if (!C.isWeb(to)) continue;
      if (protocol === 'https:' && to.protocol === 'http:') concern('insecure-form', to.href);
      if (form.querySelector('input[type=password]') && C.siteOf(to.hostname) !== topSite()) concern('cross-form', to.href);
    }
    if (protocol === 'https:') {
      const el = document.querySelector('script[src^="http:"],iframe[src^="http:"],img[src^="http:"],video[src^="http:"],audio[src^="http:"],link[rel=stylesheet][href^="http:"]');
      if (el) concern('mixed', el.src || el.href);
    }
  }
  let scheduled = false;
  function scanSoon() {
    if (scheduled) return;
    scheduled = true;
    const run = () => { scan(); setTimeout(scan, 4000); }; // again, for forms added late
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  }
  if (isTop) addEventListener('focusin', (e) => { if (e.target instanceof HTMLInputElement && e.target.type === 'password') scan(); }, true);
})();
