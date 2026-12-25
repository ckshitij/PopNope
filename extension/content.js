/*
 * Runs beside the page in Chrome's isolated world, where page scripts cannot
 * reach it. It keeps its own record of real clicks, stops deceptive links and
 * redirects and looks for security concerns. It adds nothing to the page.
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
      if (m.kind === 'popup') { reportBlocked('popup', m.code, m.url); disarmOverlay(); }
      if (m.kind === 'error') report('error', m.code, m.url, m.text);
    });
    toPage({ ack: true });
  }, { once: true });
  document.dispatchEvent(new CustomEvent('pn-ready'));

  /* ---------- Clicks ---------- */
  const frameSite = () => C.siteOfUrl(location.href) || C.siteOfUrl(self.origin);
  const topSite = () => cfg.topSite || frameSite();
  let lastTarget = null;

  // Stop a click-trapping layer from catching the next click too.
  function disarmOverlay() {
    if (gesture()?.overlay && lastTarget?.isConnected) lastTarget.style.setProperty('pointer-events', 'none', 'important');
  }

  const gesture = C.trackGestures((e, g) => {
    lastTarget = e.composedPath()[0];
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
      const code = C.decideRedirect({ mode: cfg.mode, url: e.destination.url, topSite: topSite(), gesture: gesture(), allow: cfg.allow });
      if (!code) return;
      e.preventDefault();
      reportBlocked('redirect', code, e.destination.url);
    });
  }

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
      const code = C.decide({ mode: cfg.mode, kind: 'open', url: msg.url, gesture: seen, allow: cfg.allow, frameSite: frameSite(), topSite: topSite(), maxAge: 8000 });
      if (code) disarmOverlay();
      reply({ code });
    }
  });
  let ready = false;
  function apply(next) {
    cfg = next;
    ready = true;
    toPage(cfg);
    if (cfg.mode !== 'off' && isTop) scanSoon();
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
  // The worker knows whether video ads are blocked here and drops these if not.
  let videoReports = 20;
  const videoFile = (el, code) => {
    if (C.videoAd(el.src) !== code || videoReports <= 0) return false;
    videoReports--;
    report('video', code, el.src);
    return true;
  };
  // On the document, because an element's load event never reaches the window.
  document.addEventListener('load', (e) => { if (e.target instanceof HTMLScriptElement) videoFile(e.target, 'video-sdk'); }, true);
  let failures = 10;
  addEventListener('error', (e) => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    if (videoFile(el, 'video-ad')) return;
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
