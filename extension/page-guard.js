/*
 * Runs inside the page, before the page's own scripts, and stops pop-ups before
 * a window appears. Pages can in principle interfere with code running here, so
 * nothing relies on it alone: content.js and background.js check every new tab again.
 */
(() => {
  'use strict';
  const C = globalThis.__popNopeCore;
  delete globalThis.__popNopeCore; // leave nothing for the page to find

  // Keep the originals, in case the page replaces them later.
  const { apply, getOwnPropertyDescriptor } = Reflect;
  const { parse, stringify } = JSON;
  const NativeCustomEvent = CustomEvent;
  const nativeDispatch = EventTarget.prototype.dispatchEvent;
  const getDetail = getOwnPropertyDescriptor(CustomEvent.prototype, 'detail').get;
  const doc = document;

  // Let everything through until settings arrive, so a website that is turned off
  // is never affected. background.js checks any tab opened in that moment.
  let cfg = { mode: 'off', allow: [], topSite: '', grantUntil: 0 };
  const gesture = C.trackGestures();

  // Private channel to content.js. The random name is exchanged synchronously
  // before any page script exists, so the page never learns it.
  const channel = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const emit = (type, detail) => apply(nativeDispatch, doc, [new NativeCustomEvent(type, { detail })]);
  const send = (msg) => emit(channel + '>', stringify(msg));
  const hello = () => emit('pn-hello', channel);
  doc.addEventListener('pn-ready', hello);
  doc.addEventListener(channel + '<', (e) => {
    const msg = parse(apply(getDetail, e, []));
    if (msg.ack) doc.removeEventListener('pn-ready', hello);
    else cfg = msg;
  });
  hello();

  const frameSite = () => C.siteOfUrl(location.href) || C.siteOfUrl(self.origin);

  /** True when the window must not open. */
  function stop(url) {
    if (cfg.mode === 'off') return false;
    const g = gesture();
    if (cfg.grantUntil > Date.now()) { cfg.grantUntil = 0; return false; }
    const ev = window.event;
    const at = ev && ev.isTrusted ? ev.currentTarget : null;
    const site = frameSite();
    const code = C.decide({
      mode: cfg.mode, kind: 'open', url, gesture: g, allow: cfg.allow,
      frameSite: site, topSite: cfg.topSite || site, noAddress: window !== top && location.protocol === 'about:',
      docLevel: !!at && (at === window || at === doc || at === doc.documentElement || at === doc.body),
    });
    if (code) { send({ kind: 'popup', code, url }); return true; }
    if (g) g.opened++;
    send({ opened: true });
    return false;
  }

  const SAME_TAB = /^_(self|top|parent)$/i;
  const wrap = (obj, name, handler) => {
    const d = getOwnPropertyDescriptor(obj, name);
    Object.defineProperty(obj, name, { ...d, value: new Proxy(d.value, { apply: handler }) });
  };
  // A name can also refer to a frame in the page, and then no window opens.
  const staysHere = (target) => SAME_TAB.test(target) ||
    (!!target && [...doc.querySelectorAll('iframe[name],frame[name]')].some((f) => f.name === target));
  const absolute = (url) => C.parse(url, doc.baseURI)?.href ?? '';

  wrap(window, 'open', (native, self, args) => {
    const url = args.length && args[0] !== undefined ? String(args[0]) : '';
    const target = args.length > 1 && args[1] != null ? String(args[1]) : '';
    if (!staysHere(target) && stop(url ? absolute(url) : 'about:blank')) return null;
    if (args.length) args[0] = url;
    if (args.length > 1 && args[1] !== undefined) args[1] = target;
    return apply(native, self, args);
  });

  // Scripts can also "click" a link they made themselves.
  const opensNewTab = (el, e) => {
    const target = el.target || doc.querySelector('base[target]')?.target || '';
    return !el.hasAttribute('download') && ((target && !staysHere(target)) || !!e && (e.ctrlKey || e.metaKey || e.button === 1));
  };
  const isLink = (el) => el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement;

  wrap(HTMLElement.prototype, 'click', (native, self, args) => {
    const link = self instanceof Element ? self.closest('a[href],area[href]') : null;
    if (link && isLink(link) && opensNewTab(link) && stop(link.href)) return undefined;
    return apply(native, self, args);
  });
  wrap(EventTarget.prototype, 'dispatchEvent', (native, self, args) => {
    const e = args[0];
    if (e instanceof MouseEvent && e.type === 'click' && self instanceof Element) {
      const link = self.closest('a[href],area[href]');
      if (link && isLink(link) && opensNewTab(link, e) && stop(link.href)) return false;
    }
    return apply(native, self, args);
  });
  wrap(HTMLFormElement.prototype, 'submit', (native, self, args) => {
    const target = self instanceof HTMLFormElement ? self.getAttribute('target') : '';
    if (target && !staysHere(target) &&
        stop(absolute(self.getAttribute('action') || location.href))) return undefined;
    return apply(native, self, args);
  });

  // Page errors are only visible from inside the page.
  let left = 20;
  const report = (code, text, at) => { if (left-- > 0) send({ kind: 'error', code, text: C.cleanText(text), url: at || '' }); };
  addEventListener('error', (e) => { if (e instanceof ErrorEvent && !e.filename.startsWith('chrome-extension:')) report('js', e.message, e.filename); });
  addEventListener('unhandledrejection', (e) => {
    let text = 'Unknown reason';
    try { text = String(e.reason?.message ?? e.reason); } catch { /* hostile object */ }
    report('promise', text);
  });
})();
