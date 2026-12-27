'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/core.js');
const C = globalThis.__popNopeCore;

const g = (o = {}) => ({ time: 1000, link: '', control: false, overlay: false, opened: 0, menu: false, ...o });
const open = (o) => C.decide({ mode: 'balanced', kind: 'open', frameSite: 'site.test', topSite: 'site.test', allow: [], now: 1100, ...o });
const other = 'https://other.test/x';

test('siteOf groups subdomains and keeps shared hosts apart', () => {
  assert.equal(C.siteOf('m.shop.example.co.uk'), 'example.co.uk');
  assert.equal(C.siteOf('www.example.com'), 'example.com');
  assert.equal(C.siteOf('alice.github.io'), 'alice.github.io');
  assert.equal(C.siteOf('192.168.1.10'), '192.168.1.10');
  assert.equal(C.siteOf('localhost'), 'localhost');
});
test('new windows: what is stopped', () => {
  assert.equal(open({ url: other, gesture: null }), 'no-click');
  assert.equal(open({ url: other, gesture: g() }), 'not-a-button');
  assert.equal(open({ url: other, gesture: g({ control: true }), docLevel: true }), 'page-wide');
  assert.equal(open({ url: other, gesture: g({ control: true, opened: 1 }) }), 'multiple');
  assert.equal(open({ url: other, gesture: g({ control: true, link: 'https://site.test/a' }) }), 'mismatch');
  assert.equal(open({ url: other, gesture: g({ overlay: true }) }), 'overlay');
  assert.equal(open({ url: other, gesture: g({ control: true }), frameSite: 'embed.test' }), 'frame');
  assert.equal(open({ url: 'https://x.popads.net/', gesture: g({ control: true }) }), 'ad-network');
  assert.equal(open({ url: 'https://site.test/a', gesture: g({ control: true }), mode: 'strict' }), 'strict');
  assert.equal(open({ url: other, gesture: g({ control: true }), now: 9000 }), 'no-click');
  assert.equal(open({ url: 'https://facebook.com/x', gesture: g({ overlay: true }) }), 'overlay');
  assert.equal(open({ url: 'about:blank', gesture: g() }), 'not-a-button');
});
test('new windows: what is allowed', () => {
  assert.equal(open({ url: other, gesture: g({ control: true }) }), '');
  assert.equal(open({ url: other, gesture: g({ link: other, control: true }), mode: 'strict' }), '');
  assert.equal(open({ url: 'https://www.site.test/a', gesture: g() }), '');
  assert.equal(open({ url: 'https://accounts.google.com/o', gesture: g({ control: true }), docLevel: true, mode: 'strict' }), '');
  assert.equal(open({ url: 'https://accounts.google.com/o', gesture: null }), '');
  assert.equal(open({ url: 'https://popads.net/', gesture: g(), mode: 'off' }), '');
  assert.equal(open({ url: 'https://ads.other.test/', gesture: g(), allow: ['other.test'] }), '');
  assert.equal(open({ url: 'blob:https://site.test/1', gesture: null }), '');
});
test('redirects', () => {
  const go = (o) => C.decideRedirect({ mode: 'balanced', topSite: 'site.test', gesture: null, url: other, now: 1100, ...o });
  assert.equal(go({}), '');
  assert.equal(go({ gesture: g({ opened: 1 }) }), 'tab-under');
  assert.equal(go({ url: 'https://popcash.net/' }), 'ad-network');
  assert.equal(go({ gesture: g() }), 'click-redirect');
  assert.equal(go({ gesture: g({ control: true, blocked: true }) }), 'click-redirect');
  assert.equal(go({ gesture: g({ control: true, inFrame: true }) }), 'click-redirect');
  assert.equal(go({ gesture: g({ control: true }) }), '', 'a button may lead to another website');
  assert.equal(go({ gesture: g({ link: other, blocked: true }) }), '', 'the link that was clicked');
  assert.equal(go({ gesture: g(), now: 9000 }), '');
  assert.equal(go({ gesture: g(), url: 'https://accounts.google.com/o' }), '');
  assert.equal(go({ url: 'https://site.test/b', gesture: g({ opened: 1 }) }), '');
});
test('private parts of addresses are removed', () => {
  assert.equal(C.cleanUrl('https://u:p@a.test/p?token=1#x'), 'https://a.test/p');
  assert.equal(C.cleanUrl('javascript:alert(1)'), '');
  assert.equal(C.cleanText('failed https://a.test/p?token=secret here'), 'failed https://a.test/p here');
});
test('every code has an explanation', () => {
  for (const code of Object.keys(C.REASONS)) assert.ok(C.describe({ kind: 'popup', code }).why);
  for (const code of Object.keys(C.ADS)) assert.ok(C.describe({ kind: 'ad', code }).why);
  for (const code of Object.keys(C.ISSUES)) assert.ok(C.describe({ kind: 'security', code }).severity);
  for (const code of Object.keys(C.ERRORS)) assert.ok(C.describe({ kind: 'error', code }).title);
});
test('files derived from core.js are up to date', () => {
  const { files, ext } = require('../tools/sync.js');
  for (const [name, text] of Object.entries(files)) {
    assert.equal(require('node:fs').readFileSync(require('node:path').join(ext, name), 'utf8'), text, `${name}: run npm run sync`);
  }
});
test('ad files are recognised', () => {
  assert.equal(C.adFile('https://a.teads.tv/x.js'), 'video-ad');
  assert.equal(C.adFile('https://imasdk.googleapis.com/js/sdkloader/ima3.js'), 'video-sdk');
  assert.equal(C.adFile('https://imasdk.googleapis.com/js/sdkloader/ima3_dai.js'), '');
  assert.equal(C.adFile('https://cdn.site.test/movie.mp4'), '');
  assert.equal(C.adFile('https://cdn.taboola.com/a.js'), 'ad-file');
  assert.equal(C.adFile('https://securepubads.g.doubleclick.net/tag/js/gpt.js'), 'ad-file');
  assert.equal(C.adFile('https://accounts.google.com/a.js'), '');
});
test('pop-up network scripts are recognised by their address', () => {
  assert.ok(C.isAdScript('https://ib.random-name.test/rUkM2F4aGosY/153701', 'site.test'));
  assert.ok(C.isAdScript('https://x.test/rUkM2F4aGosY/153701?a=1', 'site.test'));
  for (const url of ['https://site.test/rUkM2F4aGosY/153701', 'https://cdn.test/npm/jquery/153701', 'https://cdn.test/widget2/12345',
    'https://cdn.test/rUkM2F4aGosY/153701/app.js', 'https://cdn.test/a/rUkM2F4aGosY/153701', 'https://cdn.test/libs/Swiper/5.4.5/js/swiper.min.js']) {
    assert.ok(!C.isAdScript(url, 'site.test'), url);
  }
});
test('frames without an address may open links and sign-in, not other windows', () => {
  const inFrame = (o) => open({ noAddress: true, gesture: g({ control: true }), ...o });
  assert.equal(inFrame({ url: other }), 'frame');
  assert.equal(inFrame({ url: other, gesture: g({ control: true, link: other }) }), '');
  assert.equal(inFrame({ url: 'https://accounts.google.com/o' }), '');
  assert.equal(inFrame({ url: 'https://site.test/help' }), '');
});
test('boxes over the page: ads are told apart from ordinary ones', () => {
  const ad = (signs, mode = 'balanced') => C.isAdLayer(signs, mode);
  const chat = { topmost: true, uninvited: true, frame: true };
  assert.ok(ad({ outside: true, topmost: true, uninvited: true, frame: true }));
  assert.ok(ad({ topmost: true, uninvited: true, lure: true }), 'a fake robot check needs no frame');
  assert.ok(!ad(chat)); assert.ok(!ad(chat, 'strict')); assert.ok(!ad({ ...chat, opener: true }));
  assert.ok(ad({ ...chat, opener: true }, 'strict'));
  assert.ok(!ad({ outside: true, topmost: true, uninvited: true }, 'strict'), 'no frame and no lure');
  assert.ok(!ad({ outside: true, topmost: true, uninvited: true, frame: true, lure: true }, 'off'));
});
test('fake robot checks are recognised by their wording', () => {
  for (const t of ['Click Allow if you are not a robot', 'Press "Allow" to verify that you are human', 'Tap Allow to watch the video']) assert.ok(C.isLure(t), t);
  for (const t of ['I am not a robot', 'Click Allow to use your camera and microphone', 'Allow all cookies', 'We allow robots']) assert.ok(!C.isLure(t), t);
});
test('every script in the extension has valid syntax', () => {
  const fs = require('node:fs');
  const { ext } = require('../tools/sync.js');
  const scripts = fs.readdirSync(ext, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(scripts.length > 5);
  for (const f of scripts) new (require('node:vm').Script)(fs.readFileSync(`${ext}/${f}`, 'utf8'), { filename: f });
});
