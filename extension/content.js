/*
 * Runs beside the page in Chrome's isolated world, where page scripts cannot
 * reach it. It keeps its own record of real clicks, stops deceptive links and
 * redirects, looks for security concerns and shows the on-page notice.
 */
(() => {
  'use strict';
  const C = globalThis.__clickGuardCore;
  const isTop = window === window.top;
  let cfg = { mode: 'off', allow: [], topSite: '', grantUntil: 0 }; // off until settings arrive

  // After an extension update this old copy loses its connection; fail quietly.
  const tell = (msg) => {
    try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); }
  };
  const report = (kind, code, url = '', text = '') => tell({ type: 'report', kind, code, url: String(url).slice(0, 4000), text });

  /* ---------- Channel to page-guard.js ---------- */
  let channel = '';
  const toPage = (msg) => channel && document.dispatchEvent(new CustomEvent(channel + '<', { detail: JSON.stringify(msg) }));
  document.addEventListener('cg-hello', (e) => {
    channel = String(e.detail);
    document.addEventListener(channel + '>', (ev) => {
      let m; try { m = JSON.parse(ev.detail); } catch { return; }
      const g = gesture();
      if (m.opened) { if (g) g.opened++; return; }
      if (m.kind === 'popup') { report('popup', m.code, m.url); disarmOverlay(); }
      if (m.kind === 'error') report('error', m.code, m.url, m.text);
    });
    toPage({ ack: true });
  }, { once: true });
  document.dispatchEvent(new CustomEvent('cg-ready'));

  /* ---------- Clicks ---------- */
  const frameSite = () => C.siteOfUrl(location.href) || C.siteOfUrl(self.origin);
  const topSite = () => cfg.topSite || frameSite();
  let lastTarget = null;

  // Stop a click-trapping layer from catching the next click too.
  function disarmOverlay() {
    if (gesture()?.overlay && lastTarget?.isConnected) lastTarget.style.setProperty('pointer-events', 'none', 'important');
  }

  // The notice's clicks must never reach page listeners. Registered first.
  for (const t of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click', 'auxclick', 'keydown', 'keyup']) {
    addEventListener(t, (e) => {
      if (!notice.host || e.target !== notice.host) return;
      e.stopImmediatePropagation();
      if (t === 'click' && e.isTrusted) notice.press(e);
    }, true);
  }

  const gesture = C.trackGestures((e, g) => {
    lastTarget = e.composedPath()[0];
    if (cfg.mode === 'off' || !g.link || (e.type !== 'click' && e.type !== 'auxclick')) return;
    if (e.type === 'auxclick' && e.button !== 1) return;
    const code = C.decide({ mode: cfg.mode, kind: 'link', url: g.link, gesture: g, allow: cfg.allow, frameSite: frameSite(), topSite: topSite() });
    if (!code) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    report('popup', code, g.link);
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
      report('redirect', code, e.destination.url);
    });
  }

  /* ---------- Messages from the background worker ---------- */
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === 'config') apply(msg.cfg);
    if (msg.type === 'ping') reply(true);
    if (msg.type === 'notice' && isTop) notice.show(msg);
    if (msg.type === 'verify') {
      // A tab really did open. Judge it again here, out of the page's reach.
      apply(msg.cfg);
      const g = gesture();
      if (g?.menu) return reply({ code: '' }); // right-click > Open in new tab
      if (cfg.grantUntil > Date.now()) { cfg.grantUntil = 0; return reply({ code: '' }); }
      // page-guard.js has already counted this window if it saw it.
      const seen = g && { ...g, opened: Math.max(0, g.opened - 1) };
      const code = C.decide({ mode: cfg.mode, kind: 'open', url: msg.url, gesture: seen, allow: cfg.allow, frameSite: frameSite(), topSite: topSite(), maxAge: 8000 });
      if (code) disarmOverlay();
      reply({ code });
    }
  });
  function apply(next) {
    cfg = next;
    toPage(cfg);
    if (cfg.mode === 'off') notice.hide();
    else if (isTop) scanSoon();
  }
  const hello = () => tell({ type: 'hello' }).then((c) => c && apply(c));
  hello();
  addEventListener('pageshow', (e) => { if (e.persisted) { found.clear(); hello(); } });

  /* ---------- Errors and security concerns ---------- */
  const found = new Set();
  const concern = (code, url = '') => {
    if (found.has(code)) return; // the worker ignores websites that are off
    found.add(code);
    report('security', code, url);
  };
  let failures = 10;
  addEventListener('error', (e) => {
    const el = e.target;
    if (el instanceof Element && failures-- > 0) report('error', 'resource', el.src || el.href || '', el.localName);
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

  /* ---------- On-page notice ---------- */
  const CSS_TEXT = `
    :host { all: initial; }
    .card { box-sizing: border-box; width: 340px; max-width: calc(100vw - 32px); padding: 14px 14px 12px 16px; border-radius: 12px;
      font: 13px/1.45 system-ui, sans-serif; color: #18211f; background: #fff; border: 1px solid #cfd8d5; box-shadow: 0 8px 28px rgb(0 0 0 / .22); }
    .head { display: flex; gap: 8px; align-items: start; }
    b { flex: 1; font-size: 14px; font-weight: 650; }
    p { margin: 4px 0 0; color: #4d5a56; } .to { overflow-wrap: anywhere; color: #18211f; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    button { font: 600 13px system-ui, sans-serif; min-height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid #b9c5c1; background: #fff; color: #18211f; cursor: pointer; }
    button:hover { background: #eef3f1; } button:focus-visible { outline: 2px solid #0b6b57; outline-offset: 2px; }
    .x { min-height: 28px; width: 28px; padding: 0; margin: -4px -4px 0 0; border: 0; font-size: 18px; line-height: 1; }
    @media (prefers-color-scheme: dark) {
      .card { color: #e8efec; background: #1b2321; border-color: #3b4844; } p { color: #a9b7b2; } .to { color: #e8efec; }
      button { background: #1b2321; color: #e8efec; border-color: #4a5954; } button:hover { background: #2a3532; } button:focus-visible { outline-color: #6fd3b8; } }`;

  const notice = {
    host: null, root: null, timer: 0, actions: null,
    show({ id, code, dest, count, canOpen }) {
      this.hide();
      const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
      const [title, why] = C.REASONS[code];
      this.actions = new WeakMap();
      const button = (text, act, cls) => { const b = el('button', cls, text); b.type = 'button'; this.actions.set(b, act); return b; };

      const card = el('div', 'card');
      card.setAttribute('role', 'status');
      const head = el('div', 'head');
      const close = button('×', () => {}, 'x');
      close.setAttribute('aria-label', 'Dismiss');
      head.append(el('b', '', count > 1 ? `${title} (${count} times)` : title), close);
      card.append(head, el('p', '', why));
      if (dest) card.append(el('p', 'to', `Address: ${dest}`));
      const row = el('div', 'row');
      const act = (action) => () => tell({ type: 'act', action, id });
      if (canOpen) row.append(button('Open once', act('open')), button('Always allow here', act('always')));
      else row.append(button('Allow next pop-up', act('grant')));
      card.append(row);

      const host = document.createElement('div');
      host.popover = 'manual';
      host.style.cssText = 'all:initial!important;position:fixed!important;inset:auto 16px 16px auto!important;margin:0!important;padding:0!important;border:0!important;background:none!important;z-index:2147483647!important';
      const root = host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS_TEXT);
      root.adoptedStyleSheets = [sheet];
      root.append(card);
      Object.assign(this, { host, root });
      (document.body || document.documentElement).append(host);
      try { host.showPopover(); } catch { /* still visible through z-index */ }
      const arm = () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.hide(), 8000); };
      card.addEventListener('mouseenter', () => clearTimeout(this.timer));
      card.addEventListener('mouseleave', arm);
      arm();
    },
    press(e) {
      const at = e.detail === 0 ? this.root.activeElement : this.root.elementFromPoint(e.clientX, e.clientY);
      const act = at && this.actions.get(at);
      if (act) { act(); this.hide(); }
    },
    hide() { clearTimeout(this.timer); this.host?.remove(); this.host = this.root = null; },
  };
})();
