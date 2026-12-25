'use strict';
const HINTS = {
  balanced: 'Stops ads, hijacked clicks and forced redirects. Normal links and sign-in windows still work.',
  strict: 'Only links you click can open new tabs, plus well-known sign-in windows. Best for sites full of ads.',
};
const EMPTY = {
  blocked: 'Nothing blocked on this page.',
  security: 'No security concerns found on this page.',
  errors: 'No errors on this page.',
};
let tab, data, view;

async function load() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  data = tab && await ask('getTab', { tabId: tab.id });
  if (!data?.site) { $('none').hidden = false; $('main').hidden = true; return; }
  $('main').hidden = false;
  render();
  const alive = await chrome.tabs.sendMessage(tab.id, { type: 'ping' }, { frameId: 0 }).catch(() => false);
  const start = !alive && data.mode !== 'off';
  $('reloadText').textContent = start ? 'Reload this page to start protection.' : 'Reload this page to apply the video ad setting.';
  $('reload').hidden = !start && !data.stale;
}

function render() {
  const on = data.mode !== 'off';
  $('site').textContent = data.site;
  $('status').textContent = on ? 'Protection is on' : 'Protection is off for this website';
  $('on').checked = on;
  $('on').setAttribute('aria-label', `Protect ${data.site}`);
  $('card').classList.toggle('on', on);
  $('levels').hidden = $('videoRow').hidden = !on;
  $('video').checked = data.video;
  $('found').hidden = !on;
  if (!on) return;
  document.querySelector(`[name=mode][value=${data.mode}]`).checked = true;
  $('hint').textContent = HINTS[data.mode];

  const groups = { blocked: [], security: [], errors: [] };
  for (const item of data.items) groups[GROUP[item.kind]].push(item);
  const total = (list) => list.reduce((n, i) => n + i.count, 0);
  view ??= !groups.blocked.length && groups.security.length ? 'security' : 'blocked';
  for (const key of Object.keys(groups)) {
    const t = $(`t-${key}`);
    t.querySelector('b').textContent = total(groups[key]);
    t.setAttribute('aria-selected', String(key === view));
    t.tabIndex = key === view ? 0 : -1;
  }
  $('panel').setAttribute('aria-labelledby', `t-${view}`);
  $('list').replaceChildren(...groups[view].map((item) => itemView(item, { actions: actionsFor(item) })));
  $('empty').textContent = EMPTY[view];
  $('empty').hidden = groups[view].length > 0;
}

function actionsFor(item) {
  if (item.full) return [button('Open once', 'open', item.id), button('Always allow here', 'always', item.id)];
  // Blocked before the page said where it leads, so there is no address to open.
  if (item.kind === 'popup') return [button('Allow next pop-up', 'grant', item.id)];
  return [];
}
const button = (textContent, action, id) => el('button', {
  textContent, onclick: async () => { await ask('act', { action, id, tabId: tab.id }); window.close(); },
});

async function setMode(mode) {
  await ask('setSite', { site: data.site, mode });
  await load();
}
$('on').onchange = (e) => setMode(e.target.checked ? 'on' : 'off');
$('video').onchange = async (e) => { await ask('setVideo', { site: data.site, on: e.target.checked }); await load(); };
for (const r of document.querySelectorAll('[name=mode]')) r.onchange = () => setMode(r.value);
$('settings').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
$('reloadBtn').onclick = () => { chrome.tabs.reload(tab.id); window.close(); };

const tabs = [...document.querySelectorAll('[role=tab]')];
for (const t of tabs) {
  t.onclick = () => { view = t.id.slice(2); render(); };
  t.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) { const n = tabs.at((tabs.indexOf(t) + step) % tabs.length); n.click(); n.focus(); }
  };
}
chrome.storage.session.onChanged.addListener(() => load());
load();
