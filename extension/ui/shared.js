'use strict';
// Page text is only ever added with textContent, so it can never run as code here.
const C = globalThis.__popNopeCore;
const $ = (id) => document.getElementById(id);
const ask = (type, data = {}) => chrome.runtime.sendMessage({ type, ...data });

function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children);
  return n;
}

function ago(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

const GROUP = { popup: 'blocked', redirect: 'blocked', video: 'blocked', ad: 'blocked', security: 'security', error: 'errors' };
const SEVERITY = { high: 'High risk', medium: 'Caution', low: '', blocked: '' };

function itemView(item, { showSite = false, actions = [] } = {}) {
  const { title, why, severity } = C.describe(item);
  const level = SEVERITY[severity];
  const li = el('li', { className: `item ${severity}` },
    el('div', { className: 'top' },
      el('h3', { textContent: (level ? `${level}: ` : '') + title + (item.count > 1 ? ` (${item.count} times)` : '') }),
      el('time', { textContent: ago(item.time) })),
    el('p', { textContent: why }));
  const detail = [showSite && `On ${item.site}`, item.text, item.dest].filter(Boolean).join(' · ');
  if (detail) li.append(el('p', { className: 'dest', textContent: detail }));
  if (actions.length) li.append(el('div', { className: 'acts' }, ...actions));
  return li;
}
