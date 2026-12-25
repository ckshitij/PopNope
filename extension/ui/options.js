'use strict';
const LEVELS = { off: 'Off', balanced: 'Balanced', strict: 'Strict' };
const DEFAULT_HINT = {
  balanced: 'Stops ads, hijacked clicks and forced redirects. Normal links and sign-in windows still work.',
  strict: 'Only links you click can open new tabs, plus well-known sign-in windows.',
  off: 'ClickGuard only works on websites you turn on yourself.',
};
let state = { settings: null, log: [] };
let limit = 50;

async function load() {
  state = await ask('getAll');
  const s = state.settings;
  $('defaultMode').value = s.defaultMode;
  $('defaultHint').textContent = DEFAULT_HINT[s.defaultMode];
  $('blockVideoAds').checked = s.blockVideoAds;
  $('notices').checked = s.notices;
  $('recordErrors').checked = s.recordErrors;

  const names = new Set([...Object.keys(s.sites), ...Object.keys(s.video)]);
  const sites = [...names].map((site) => [site, s.sites[site] ?? s.defaultMode]).sort(([a], [b]) => a.localeCompare(b));
  $('sites').replaceChildren(...sites.map(([site, mode]) => {
    const select = el('select', { ariaLabel: `Protection level for ${site}` },
      ...Object.entries(LEVELS).map(([value, textContent]) => el('option', { value, textContent })));
    select.value = mode;
    select.onchange = () => ask('setSite', { site, mode: select.value });
    const video = el('input', { type: 'checkbox', checked: mode !== 'off' && (s.video[site] ?? s.blockVideoAds), disabled: mode === 'off' });
    video.onchange = () => ask('setVideo', { site, on: video.checked });
    return line(site, el('label', { className: 'check' }, video, 'Block video ads'), select, removeButton(site, () => ask('setSite', { site, mode: null })));
  }));
  $('noSites').hidden = sites.length > 0;

  const allow = Object.entries(s.allow).flatMap(([site, list]) => list.map((dest) => ({ site, dest })));
  $('allow').replaceChildren(...allow.map(({ site, dest }) => {
    const text = `${site} can open ${dest}`;
    return line(text, removeButton(text, () => ask('removeAllow', { site, dest })));
  }));
  $('allowBox').hidden = !allow.length;
  renderLog();
}

const line = (text, ...right) => el('li', { className: 'line' }, el('strong', { textContent: text }), el('span', { className: 'right' }, ...right));
const removeButton = (what, onclick) => el('button', { className: 'plain', textContent: 'Remove', ariaLabel: `Remove ${what}`, onclick });

function renderLog() {
  const type = $('filter').value;
  const q = $('search').value.trim().toLowerCase();
  const rows = state.log.filter((i) => (!type || GROUP[i.kind] === type) &&
    (!q || `${i.site} ${i.dest} ${i.text} ${C.describe(i).title}`.toLowerCase().includes(q)));
  $('log').replaceChildren(...rows.slice(0, limit).map((i) => itemView(i, { showSite: true })));
  $('noLog').hidden = rows.length > 0;
  $('noLog').textContent = state.log.length ? 'Nothing matches. Try a different type or search.' : 'Nothing recorded yet. Blocked pop-ups, security concerns and errors will appear here.';
  $('more').hidden = rows.length <= limit;
  $('export').disabled = $('clear').disabled = !state.log.length;
}

const general = () => ask('setGeneral', { defaultMode: $('defaultMode').value, blockVideoAds: $('blockVideoAds').checked, notices: $('notices').checked, recordErrors: $('recordErrors').checked });
for (const id of ['defaultMode', 'blockVideoAds', 'notices', 'recordErrors']) $(id).onchange = general;
$('filter').onchange = $('search').oninput = () => { limit = 50; renderLog(); };
$('more').onclick = () => { limit += 50; renderLog(); };

$('add').onsubmit = async (e) => {
  e.preventDefault();
  const raw = $('addSite').value.trim();
  const url = C.parse(raw.includes('://') ? raw : `https://${raw}`);
  const ok = raw && C.isWeb(url) && (url.hostname.includes('.') || url.hostname === 'localhost');
  $('addError').textContent = ok ? '' : 'Enter a website address such as example.com.';
  if (!ok) return;
  await ask('setSite', { site: C.siteOf(url.hostname), mode: $('addMode').value });
  $('addSite').value = '';
};

// Clearing cannot be undone, so ask for a second click.
let armed = 0;
const disarm = () => { clearTimeout(armed); armed = 0; $('clear').textContent = 'Clear activity'; };
$('clear').onclick = async () => {
  if (!armed) { $('clear').textContent = 'Click again to clear'; armed = setTimeout(disarm, 4000); return; }
  disarm();
  await ask('clearLog');
};
$('export').onclick = () => {
  const rows = state.log.map((i) => ({ time: new Date(i.time).toISOString(), website: i.site, type: GROUP[i.kind], what: C.describe(i).title, why: C.describe(i).why, address: i.dest, detail: i.text, count: i.count }));
  const href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
  el('a', { href, download: 'clickguard-activity.json' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
};

chrome.storage.local.onChanged.addListener(load);
load();
