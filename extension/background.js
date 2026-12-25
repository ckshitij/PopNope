/*
 * Holds settings and the activity log, and closes unwanted tabs that got past
 * the page. Everything stays on this device: there are no network requests.
 */
importScripts('core.js');
const C = globalThis.__clickGuardCore;

const DEFAULTS = { defaultMode: 'balanced', sites: {}, levels: {}, allow: {}, video: {}, blockVideoAds: true, notices: true, recordErrors: true };
const LOG_MAX = 500;
const ITEMS_MAX = 60;
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

// Page scripts' helpers may not read storage directly, only through this worker.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

// One change at a time, so simultaneous reports cannot overwrite each other.
let queue = Promise.resolve();
const locked = (fn) => { const run = queue.then(fn); queue = run.catch((e) => console.error('ClickGuard', e)); return run; };

/* ---------- Settings ---------- */
// This worker is the only writer, so a copy in memory is always current. Pages
// wait for their settings before protection starts, which makes speed matter here.
let settings = null;
const getSettings = async () => structuredClone(
  settings ??= { ...DEFAULTS, ...(await chrome.storage.local.get('settings')).settings });
const modeOf = (s, site) => own(s.sites, site) ?? s.defaultMode;
const videoOn = (s, site) => modeOf(s, site) !== 'off' && (own(s.video, site) ?? s.blockVideoAds);

// rules/video-ads.json blocks everywhere. One extra rule exempts the websites
// where it should not. Chrome applies it from the next page load.
async function syncVideoRule(s) {
  const listed = [...new Set([...Object.keys(s.sites), ...Object.keys(s.video)])].filter((d) => /^[a-z0-9.-]+$/.test(d));
  const byDefault = s.defaultMode !== 'off' && s.blockVideoAds;
  const others = listed.filter((d) => videoOn(s, d) !== byDefault);
  const condition = { resourceTypes: ['main_frame'] };
  if (others.length) condition[byDefault ? 'requestDomains' : 'excludedRequestDomains'] = others;
  const needed = !byDefault || others.length > 0;
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: needed ? [{ id: 1, priority: 100, action: { type: 'allowAllRequests' }, condition }] : [],
  });
}
const syncNow = () => locked(async () => syncVideoRule(await getSettings()));
chrome.runtime.onInstalled.addListener(syncNow);
chrome.runtime.onStartup.addListener(syncNow);

const grants = new Map(); // tabId -> time until which one pop-up is allowed

async function configFor(tab) {
  const s = await getSettings();
  const topSite = C.siteOfUrl(tab?.url);
  return { mode: topSite ? modeOf(s, topSite) : 'off', allow: own(s.allow, topSite) ?? [], topSite, grantUntil: grants.get(tab?.id) ?? 0 };
}
const post = (tabId, msg, opt) => chrome.tabs.sendMessage(tabId, msg, opt).catch(() => null);

async function refreshTab(tab) {
  const cfg = await configFor(tab);
  if (!cfg.topSite) return;
  post(tab.id, { type: 'config', cfg });
  await badge(tab.id, cfg.mode);
}
const refreshAll = async () => { for (const tab of await chrome.tabs.query({})) await refreshTab(tab); };

const changeSettings = (fn) => locked(async () => {
  const s = await getSettings();
  fn(s);
  await chrome.storage.local.set({ settings: s });
  settings = s;
  await syncVideoRule(s);
  await refreshAll();
});

/* ---------- What happened in each tab ---------- */
const tabKey = (id) => `tab:${id}`;
const emptyTab = () => ({ blocked: 0, items: [] });
const getTab = async (id) => (await chrome.storage.session.get(tabKey(id)))[tabKey(id)] ?? emptyTab();

async function badge(tabId, mode) {
  const { blocked } = await getTab(tabId);
  const text = mode === 'off' ? 'off' : blocked ? (blocked > 99 ? '99+' : String(blocked)) : '';
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: mode === 'off' ? '#6b7672' : '#b3321f' }),
    chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' }),
    chrome.action.setTitle({ tabId, title: mode === 'off' ? 'ClickGuard is off for this website' : `ClickGuard: ${blocked} blocked on this page` }),
  ]).catch(() => {}); // tab already closed
}

/** Add to a list, or raise the count when the same thing happened before. */
function merge(list, item, max) {
  const i = list.findIndex((x) => x.kind === item.kind && x.code === item.code && x.site === item.site && x.dest === item.dest && x.text === item.text);
  const old = i >= 0 ? list.splice(i, 1)[0] : null;
  const next = { ...item, id: old?.id ?? item.id, count: (old?.count ?? 0) + 1 };
  list.unshift(next);
  list.length = Math.min(list.length, max);
  return next;
}

const KINDS = { popup: C.REASONS, redirect: C.REASONS, error: C.ERRORS, video: C.VIDEO, security: C.ISSUES };

const record = (tab, { kind, code, url, text }) => locked(async () => {
  if (!Object.hasOwn(KINDS, kind) || !Object.hasOwn(KINDS[kind], code)) return;
  const s = await getSettings();
  const site = C.siteOfUrl(tab.url);
  const mode = modeOf(s, site);
  if (kind === 'video' && !videoOn(s, site)) {
    if (code !== 'video-ad') return;
    [kind, code] = ['error', 'resource']; // not blocked by us, so an ordinary failure
  }
  if (!site || mode === 'off' || (kind === 'error' && !s.recordErrors)) return;

  const item = { id: crypto.randomUUID(), time: Date.now(), kind, code, site, dest: C.cleanUrl(url), text: C.cleanText(text) };
  const opened = kind === 'popup' || kind === 'redirect';
  const blocked = opened || kind === 'video';

  const state = await getTab(tab.id);
  if (blocked) state.blocked++;
  // The full address is needed for "Open once". It is kept in memory only.
  const shown = merge(state.items, { ...item, full: opened && C.isWeb(C.parse(url)) ? String(url).slice(0, 4000) : '' }, ITEMS_MAX);
  await chrome.storage.session.set({ [tabKey(tab.id)]: state });

  if (!tab.incognito) { // nothing from private windows is written to disk
    const { log = [] } = await chrome.storage.local.get('log');
    merge(log, item, LOG_MAX);
    await chrome.storage.local.set({ log });
  }
  if (blocked) {
    await badge(tab.id, mode);
    if (s.notices && opened) post(tab.id, { type: 'notice', id: shown.id, code, dest: item.dest, count: shown.count, canOpen: !!shown.full }, { frameId: 0 });
  }
});

/* ---------- Second check: tabs that did open ---------- */
const watched = new Map(); // new tabId -> { source, until }

async function closeTab(tabId, source, code, url) {
  watched.delete(tabId);
  await chrome.tabs.remove(tabId).catch(() => {});
  await record(source, { kind: 'popup', code, url });
}

chrome.webNavigation.onCreatedNavigationTarget.addListener(async (d) => {
  const source = await chrome.tabs.get(d.sourceTabId).catch(() => null);
  if (!source) return;
  const cfg = await configFor(source);
  if (cfg.mode === 'off') return;
  const ask = (frameId) => post(source.id, { type: 'verify', url: d.url, time: d.timeStamp, cfg }, { frameId });
  const verdict = (await ask(d.sourceFrameId)) ?? (d.sourceFrameId ? await ask(0) : null);
  grants.delete(source.id);
  if (verdict?.code) return closeTab(d.tabId, source, verdict.code, d.url);
  watched.set(d.tabId, { source, until: Date.now() + 10000 });
});

// Pop-ups often start blank or harmless and then jump to an ad.
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const w = watched.get(d.tabId);
  if (!w) return;
  if (Date.now() > w.until) { watched.delete(d.tabId); return; }
  const cfg = await configFor(w.source);
  const code = C.decideRedirect({ mode: cfg.mode, url: d.url, topSite: cfg.topSite, allow: cfg.allow, gesture: null });
  if (code) await closeTab(d.tabId, w.source, code, d.url);
});

chrome.tabs.onRemoved.addListener((id) => {
  watched.delete(id); grants.delete(id);
  locked(() => chrome.storage.session.remove(tabKey(id)));
});

/* ---------- Messages ---------- */
const validSite = (s) => typeof s === 'string' && s.length <= 253 && C.siteOf(s) === s && /^[a-z0-9.\-[\]:]+$/.test(s);

// Allowed from web pages' content scripts. They can only refer to pop-ups this
// worker recorded itself, never supply an address or change settings.
const fromPage = {
  async hello(_msg, sender) {
    // Queue the reset before anything else so it runs ahead of this page's reports,
    // but do not make the page wait for it.
    // "video" is remembered because a change only applies after a reload.
    const reset = sender.frameId === 0 && locked(async () => chrome.storage.session.set({
      [tabKey(sender.tab.id)]: { ...emptyTab(), video: videoOn(await getSettings(), C.siteOfUrl(sender.tab.url)) } }));
    const cfg = await configFor(sender.tab);
    if (reset) reset.then(() => badge(sender.tab.id, cfg.mode));
    return cfg;
  },
  report: (msg, sender) => record(sender.tab, msg),
  act: (msg, sender) => (sender.frameId === 0 ? act(msg, sender.tab) : null),
};

async function act({ action, id }, tab) {
  const item = (await getTab(tab.id)).items.find((x) => x.id === id);
  if (!item) return;
  if (action === 'grant') { grants.set(tab.id, Date.now() + 15000); return refreshTab(tab); }
  if (!item.full) return;
  if (action === 'always') {
    const dest = C.siteOfUrl(item.full);
    await changeSettings((s) => { s.allow = { ...s.allow, [item.site]: [...new Set([...(own(s.allow, item.site) ?? []), dest])] }; });
  }
  if (action === 'open' || action === 'always') {
    await chrome.tabs.create({ url: item.full, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
  }
}

// Allowed only from ClickGuard's own pages.
const fromUI = {
  async getTab({ tabId }) {
    const tab = await chrome.tabs.get(tabId);
    const cfg = await configFor(tab);
    const state = await getTab(tabId);
    const video = videoOn(await getSettings(), cfg.topSite);
    return { ...state, site: cfg.topSite, mode: cfg.mode, video, stale: 'video' in state && state.video !== video };
  },
  async getAll() {
    const { log = [] } = await chrome.storage.local.get('log');
    return { settings: await getSettings(), log };
  },
  async setSite({ site, mode }) {
    if (!validSite(site) || !(mode === null || mode === 'on' || C.MODES.includes(mode))) throw new Error('Invalid website or level');
    await changeSettings((s) => {
      const before = modeOf(s, site);
      const saved = own(s.levels, site);
      delete s.levels[site];
      if (mode === null) { delete s.sites[site]; delete s.video[site]; return; }
      if (mode === 'off' && before !== 'off') s.levels[site] = before; // to return to when turned on
      else if (mode === 'off' && saved) s.levels[site] = saved;
      if (mode === 'on') mode = saved ?? (s.defaultMode === 'off' ? 'balanced' : s.defaultMode);
      s.sites[site] = mode;
    });
  },
  async setVideo({ site, on }) {
    if (!validSite(site) || typeof on !== 'boolean') throw new Error('Invalid website or value');
    await changeSettings((s) => { s.video[site] = on; });
  },
  async removeAllow({ site, dest }) {
    await changeSettings((s) => {
      const left = (own(s.allow, site) ?? []).filter((d) => d !== dest);
      s.allow = { ...s.allow };
      if (left.length) s.allow[site] = left; else delete s.allow[site];
    });
  },
  async setGeneral({ defaultMode, blockVideoAds, notices, recordErrors }) {
    await changeSettings((s) => {
      if (C.MODES.includes(defaultMode)) s.defaultMode = defaultMode;
      if (typeof blockVideoAds === 'boolean') s.blockVideoAds = blockVideoAds;
      if (typeof notices === 'boolean') s.notices = notices;
      if (typeof recordErrors === 'boolean') s.recordErrors = recordErrors;
    });
  },
  clearLog: () => locked(() => chrome.storage.local.remove('log')),
  act: async (msg) => act(msg, await chrome.tabs.get(msg.tabId)),
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || typeof msg?.type !== 'string') return;
  const isUI = sender.url?.startsWith(chrome.runtime.getURL('ui/'));
  const handlers = isUI ? fromUI : sender.tab ? fromPage : {};
  if (sender.documentLifecycle === 'prerender') return; // not on screen yet
  const handler = own(handlers, msg.type);
  if (!handler) return;
  Promise.resolve(handler(msg, sender)).then((r) => reply(r ?? null), (e) => { console.error('ClickGuard', e); reply(null); });
  return true;
});
