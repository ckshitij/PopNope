/*
 * Shared rules. Loaded by the page guard, the content script, the background
 * worker, the UI and the unit tests, so every layer reaches the same verdict.
 * No network access, no storage, no side effects.
 */
(() => {
  'use strict';

  const words = (s) => new Set(s.trim().split(/\s+/));

  // Suffixes under which each name belongs to a different owner. This is a short
  // list of common ones, not the full Public Suffix List.
  const SHARED_SUFFIXES = words(`
    co.uk org.uk ac.uk gov.uk me.uk com.au net.au org.au edu.au gov.au co.in net.in org.in gov.in ac.in
    co.jp ne.jp or.jp ac.jp co.kr or.kr co.nz org.nz co.za org.za com.br net.br org.br gov.br com.mx com.ar
    com.co com.pe com.tr com.cn net.cn org.cn com.hk com.sg com.tw com.my com.ph com.vn com.pk com.bd com.np
    com.ng com.eg com.sa com.ua com.lk co.id co.il co.th co.ke
    github.io gitlab.io blogspot.com pages.dev workers.dev vercel.app netlify.app herokuapp.com web.app
    firebaseapp.com wordpress.com tumblr.com azurewebsites.net cloudfront.net onrender.com fly.dev surge.sh`);

  // Domains used to deliver pop-under and click-through ads.
  const AD_HOSTS = words(`
    popads.net popcash.net popmyads.com popunder.net propellerads.com propellerclick.com onclickads.net
    onclkds.com onclckds.com onclicka.com onclasrv.com monetag.com adsterra.com adsterratech.com
    highperformanceformat.com highperformancecpm.com effectivegatecpm.com profitablegatecpm.com
    effectiveratecpm.com clickadu.com hilltopads.net hilltopads.com adcash.com admaven.com ad-maven.com
    exoclick.com exosrv.com exdynsrv.com juicyads.com trafficjunky.net trafficfactory.biz trafficstars.com
    tsyndicate.com plugrush.com ero-advertising.com adspyglass.com clickaine.com galaksion.com
    doubleclick.net googleadservices.com googlesyndication.com adnxs.com zedo.com`);

  // Companies that deliver video ads, and players that exist to show them.
  const VIDEO_AD_HOSTS = words(`
    2mdn.net fwmrm.net spotxchange.com spotx.tv teads.tv tremorhub.com innovid.com unrulymedia.com springserve.com
    stickyadstv.com btrll.com adap.tv liverail.com yumenetworks.com serving-sys.com smartclip.net extremereach.io
    connatix.com primis.tech sekindo.com aniview.com adplayer.pro vidoomy.com vidazoo.com vdo.ai
    exosrv.com exdynsrv.com magsrv.com tsyndicate.com trafficjunky.net`);

  // Companies that place banners and "sponsored" boxes on other websites.
  const DISPLAY_AD_HOSTS = words(`
    googletagservices.com adservice.google.com amazon-adsystem.com criteo.com criteo.net taboola.com outbrain.com
    revcontent.com mgid.com adskeeper.com zergnet.com infolinks.com media.net rubiconproject.com pubmatic.com openx.net
    casalemedia.com indexww.com smartadserver.com adform.net 33across.com sharethrough.com triplelift.com 3lift.com
    gumgum.com contextweb.com bidswitch.net adsrvr.org yieldmo.com lijit.com sonobi.com undertone.com adroll.com
    buysellads.com buysellads.net carbonads.com carbonads.net a-ads.com bidvertiser.com`);

  // Pop-up networks change their domains daily, but not the shape of their script's
  // address: /<mixed letters and digits>/<number>, such as /rUkM2F4aGosY/153701.
  const AD_SCRIPT = '^https?://[^/]+/[a-zA-Z0-9]*[a-z][A-Z][a-zA-Z0-9]*[0-9][a-zA-Z0-9]+/[0-9]{4,7}([?#]|$)';

  // Sign-in, payment and share windows that sites legitimately open.
  const TRUSTED_HOSTS = words(`
    accounts.google.com appleid.apple.com login.microsoftonline.com login.live.com github.com gitlab.com
    facebook.com x.com twitter.com linkedin.com pinterest.com reddit.com discord.com wa.me whatsapp.com
    t.me telegram.me paypal.com checkout.stripe.com hooks.stripe.com api.razorpay.com`);

  const inList = (host, list) => {
    for (let h = host; h; h = h.includes('.') ? h.slice(h.indexOf('.') + 1) : '') {
      if (list.has(h)) return true;
    }
    return false;
  };

  /** The website a hostname belongs to: "m.shop.example.co.uk" -> "example.co.uk". */
  function siteOf(host) {
    host = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!host || host.startsWith('[') || /^[\d.]+$/.test(host)) return host;
    const p = host.split('.');
    if (p.length <= 2) return host;
    return p.slice(SHARED_SUFFIXES.has(p.slice(-2).join('.')) ? -3 : -2).join('.');
  }

  function parse(url, base) {
    try { return new URL(String(url), base); } catch { return null; }
  }
  const isWeb = (u) => !!u && (u.protocol === 'http:' || u.protocol === 'https:');
  const siteOfUrl = (url) => { const u = parse(url); return isWeb(u) ? siteOf(u.hostname) : ''; };

  /** Address without query, fragment or credentials: those may hold private data. */
  function cleanUrl(url) {
    const u = parse(url);
    return isWeb(u) ? (u.origin + u.pathname).slice(0, 200) : '';
  }
  /** Shorten free text from a page and drop anything after ? or # in addresses. */
  const cleanText = (s) => String(s ?? '')
    .replace(/(https?:\/\/[^\s?#'"]*)[?#][^\s'"]*/g, '$1')
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 240);

  /**
   * Should this new window be stopped? Returns a REASONS key, or '' to allow.
   *   kind     'link' = the user clicked a link; 'open' = a script asked for a window
   *   gesture  what the user last clicked (see readGesture), or null
   *   noAddress the request came from a frame the page wrote itself (about:srcdoc, about:blank)
   *   docLevel the request came from a click handler covering the whole page
   */
  function decide({ mode, kind, url, frameSite, topSite, gesture, allow, docLevel, noAddress, maxAge = 5000, now = Date.now() }) {
    if (mode === 'off') return '';
    const u = parse(url);
    const blank = !u || u.protocol === 'about:' || u.protocol === 'javascript:';
    if (!blank && !isWeb(u)) return ''; // blob:, mailto:, tel: ...
    const site = blank ? '' : siteOf(u.hostname);

    if (site && allow && allow.includes(site)) return '';
    const own = !!site && (site === topSite || site === frameSite);
    if (!own && !blank && inList(u.hostname, AD_HOSTS)) return 'ad-network';
    const recent = !!gesture && now - gesture.time <= maxAge;
    // Sign-in buttons are often embedded, so the click may have been in another frame.
    // Chrome itself still refuses windows when there was no click anywhere.
    if (!blank && (!recent || gesture.control) && !(recent && gesture.overlay) && inList(u.hostname, TRUSTED_HOSTS)) return '';
    if (!recent) return kind === 'link' ? '' : 'no-click';
    if (gesture.overlay && !own) return 'overlay';
    if (kind === 'link') return '';
    if (gesture.link && site && siteOfUrl(gesture.link) === site) return '';
    if (gesture.opened) return 'multiple';
    if (mode === 'strict') return 'strict';
    if (own) return '';
    if (gesture.link) return 'mismatch';
    if (frameSite !== topSite || noAddress) return 'frame';
    if (!gesture.control) return 'not-a-button';
    if (docLevel) return 'page-wide';
    return '';
  }

  /** Should the current tab be stopped from leaving for another website? */
  function decideRedirect({ mode, url, topSite, gesture, allow, now = Date.now() }) {
    const u = parse(url);
    if (mode === 'off' || !isWeb(u)) return '';
    const site = siteOf(u.hostname);
    if (site === topSite || (allow && allow.includes(site))) return '';
    if (inList(u.hostname, AD_HOSTS)) return 'ad-network';
    if (!gesture || now - gesture.time >= 3000 || inList(u.hostname, TRUSTED_HOSTS)) return '';
    if (siteOfUrl(gesture.link) === site && !gesture.overlay) return ''; // the link that was clicked
    if (gesture.opened) return 'tab-under';
    // When a pop-up is refused, ad scripts often send this tab to the ad instead.
    if (gesture.blocked || gesture.overlay || gesture.inFrame || (!gesture.control && !gesture.link)) return 'click-redirect';
    return '';
  }

  const CONTROL = 'a,area,button,input,select,summary,label,[role=button],[role=link],[role=menuitem],[role=tab],[role=option]';

  /** Describe what the user clicked. Never reads text or field values. */
  function readGesture(event) {
    const path = event.composedPath().filter((n) => n.nodeType === 1);
    const target = path[0];
    const g = { time: Date.now(), link: '', control: false, overlay: false, opened: 0, blocked: false, menu: event.type === 'contextmenu' };
    if (!target) return g;
    const area = innerWidth * innerHeight || 1;
    const share = (el) => { const r = el.getBoundingClientRect(); return (r.width * r.height) / area; };

    const link = path.find((el) => el.matches('a[href],area[href]'));
    if (link && isWeb(parse(link.href))) g.link = link.href;

    const control = path.find((el) => el.matches(CONTROL));
    if (control) g.control = share(control) < 0.6;
    else g.control = getComputedStyle(target).cursor === 'pointer' && share(target) < 0.3;

    if (target.matches('html,body') || share(target) < 0.6) return g;
    const s = getComputedStyle(target);
    g.overlay = /^(fixed|absolute)$/.test(s.position) && (
      Number(s.opacity) < 0.1 ||
      (!target.childElementCount && !target.textContent.trim() && s.backgroundImage === 'none' &&
        !target.matches('img,video,canvas,svg,iframe,object,embed,input,textarea')));
    return g;
  }

  /** Remember the latest real click or key press in this frame. */
  function trackGestures(onGesture) {
    let g = null;
    const start = (e) => { if (e.isTrusted) { g = readGesture(e); onGesture?.(e, g); } };
    const same = (e) => {
      if (!e.isTrusted) return;
      const next = readGesture(e);
      if (g && next.time - g.time < 1500) [next.opened, next.blocked] = [g.opened, g.blocked]; // still the same press
      g = next;
      onGesture?.(e, g);
    };
    addEventListener('pointerdown', start, true);
    addEventListener('keydown', (e) => { if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) start(e); }, true);
    for (const t of ['click', 'auxclick', 'contextmenu']) addEventListener(t, same, true);
    return () => g;
  }

  // Plain-language explanations shown in the panel and the log.
  const REASONS = {
    'ad-network': ['Ad network blocked', 'The address belongs to a known advertising network.'],
    'no-click': ['Pop-up without a click', 'The page tried to open a window you did not ask for.'],
    'overlay': ['Invisible layer blocked', 'A see-through layer covering the page tried to capture your click.'],
    'multiple': ['Extra pop-up blocked', 'One click tried to open more than one window.'],
    'strict': ['Pop-up blocked', 'Strict protection only lets links you click open new tabs.'],
    'mismatch': ['Misleading link blocked', 'You clicked a link to one website, but the page tried to open another.'],
    'frame': ['Embedded pop-up blocked', 'Content embedded in the page tried to open a window.'],
    'not-a-button': ['Click hijack blocked', 'You clicked an ordinary part of the page, not a link or button.'],
    'page-wide': ['Click hijack blocked', 'The page was set up to open a window wherever you click.'],
    'click-redirect': ['Redirect blocked', 'Your click was used to try to send this tab to another website.'],
    'tab-under': ['Redirect blocked', 'The page opened a new tab and tried to send this one to another website.'],
  };
  const ISSUES = {
    'http': ['medium', 'Connection is not encrypted', 'Others on your network could read or change this page. Avoid entering personal details.'],
    'http-password': ['high', 'Password field on an unencrypted page', 'Anything you type here could be read by others. Do not sign in on this page.'],
    'insecure-form': ['high', 'Form sends data unencrypted', 'A form on this page submits to an http:// address. Do not enter private information.'],
    'cross-form': ['medium', 'Password goes to another website', 'The sign-in form sends your password to a different website. Check that you recognise it.'],
    'mixed': ['medium', 'Unencrypted content on a secure page', 'Parts of this page load without encryption and could be altered on the way.'],
    'lookalike': ['medium', 'Address uses special characters', 'Special characters can imitate a familiar address. Check that this is the website you meant to visit.'],
    'csp': ['low', 'Blocked by the site’s own security rules', 'The page tried to load something its security policy forbids. Usually harmless to you.'],
  };
  const ERRORS = {
    'js': ['Script error', 'Something in the page’s code failed. Parts of the page may not work.'],
    'promise': ['Unhandled script failure', 'A background task on the page failed. Parts of the page may not work.'],
    'resource': ['File failed to load', 'An image, script or style could not be loaded.'],
  };

  // Stored under the name "video" since version 1.2, when only video ads were blocked.
  const VIDEO = {
    'ad-file': ['Ad blocked', 'The page tried to load an ad from an advertising company.'],
    'video-ad': ['Video ad blocked', 'The page tried to load a video ad or an ad player.'],
    'video-sdk': ['Video ad player replaced', 'An empty stand-in took its place, so the video can start without ads.'],
  };

  const ADS = {
    'ad-script': ['Pop-up ad script blocked', 'The page tried to load a script that opens pop-ups and shows ads over the page.'],
    'ad-layer': ['Ad over the page removed', 'A box was placed on top of the page. These often show fake robot checks or fake close buttons.'],
  };
  // Signs that a box floating over the page is an ad. No single sign is enough:
  // chat, cookie, sign-in and newsletter boxes each show some of them.
  const LAYER_SIGNS = {
    outside: 2,   // attached outside <body>, where a website's own code rarely puts things
    topmost: 1,   // placed above practically everything else
    uninvited: 1, // appeared without a click
    frame: 1,     // its content is in a frame without an address, or from another website
    opener: 1,    // that frame is specifically allowed to open new windows
    lure: 3,      // asks for "Allow" to prove something or to continue
  };
  /** Is a box with these signs an ad? Needs a frame or a lure, so plain boxes are never touched. */
  function isAdLayer(signs, mode) {
    if (mode === 'off' || !(signs.frame || signs.lure)) return false;
    let score = 0;
    for (const [name, weight] of Object.entries(LAYER_SIGNS)) if (signs[name]) score += weight;
    return score >= (mode === 'strict' ? 4 : 5);
  }
  /** "Click Allow if you are not a robot". Real checks and camera prompts never pair the two. */
  const isLure = (text) => /\b(click|press|tap|hit)\b.{0,20}\ballow\b/i.test(text) &&
    /\b(robot|human|captcha|to (watch|download|continue watching)|18\+|years old)/i.test(text);

  /** Is this script from a pop-up network? */
  const isAdScript = (url, topSite) => new RegExp(AD_SCRIPT).test(url) && siteOfUrl(url) !== topSite;

  /** What kind of ad file is this? Returns a VIDEO key or ''. */
  function adFile(url) {
    const u = parse(url);
    if (!isWeb(u)) return '';
    if (u.hostname === 'imasdk.googleapis.com') return /^\/js\/sdkloader\/ima3(_debug)?\.js/.test(u.pathname) ? 'video-sdk' : '';
    if (inList(u.hostname, VIDEO_AD_HOSTS)) return 'video-ad';
    return inList(u.hostname, AD_HOSTS) || inList(u.hostname, DISPLAY_AD_HOSTS) ? 'ad-file' : '';
  }

  /** Turn a stored record into { title, why, severity }. */
  function describe(item) {
    if (item.kind === 'security') { const [severity, title, why] = ISSUES[item.code]; return { severity, title, why }; }
    const [title, why] = ({ error: ERRORS, video: VIDEO, ad: ADS }[item.kind] ?? REASONS)[item.code];
    return { title, why, severity: item.kind === 'error' ? 'low' : 'blocked' };
  }

  const api = Object.freeze({
    siteOf, siteOfUrl, parse, isWeb, cleanUrl, cleanText, decide, decideRedirect, trackGestures,
    describe, adFile, isAdLayer, isLure, isAdScript, AD_HOSTS, DISPLAY_AD_HOSTS, AD_SCRIPT, ADS, VIDEO, VIDEO_AD_HOSTS, REASONS, ISSUES, ERRORS, MODES: ['off', 'balanced', 'strict'],
  });
  Object.defineProperty(globalThis, '__popNopeCore', { value: api, configurable: true });
})();
