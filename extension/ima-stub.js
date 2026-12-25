/*
 * Stands in for Google's video ad player (IMA SDK) on websites where video ads
 * are blocked. Every ad request gets the SDK's normal "no ad" error, which
 * players already handle by starting the video. It loads and sends nothing.
 */
(() => {
  'use strict';
  const google = (window.google = window.google || {});
  if (google.ima) return;

  // Accept any setting a player tries to change.
  const quiet = (target) => new Proxy(target, {
    get: (t, k) => (k in t || typeof k === 'symbol' ? t[k] : /^(set|get|is)[A-Z]/.test(k) ? () => undefined : undefined),
  });
  class Events {
    #all = new Map();
    addEventListener(types, fn, _capture, scope) {
      for (const t of [types].flat()) this.#all.set(t, [...(this.#all.get(t) ?? []), { fn, scope }]);
    }
    removeEventListener(types, fn) {
      for (const t of [types].flat()) this.#all.set(t, (this.#all.get(t) ?? []).filter((x) => x.fn !== fn));
    }
    emit(event) {
      for (const { fn, scope } of this.#all.get(event.type) ?? []) {
        try { (fn.handleEvent ?? fn).call(fn.handleEvent ? fn : scope ?? this, event); } catch (e) { setTimeout(() => { throw e; }); }
      }
    }
  }
  class AdError extends Error {
    getErrorCode() { return 1009; }
    getVastErrorCode() { return 303; }
    getType() { return 'adLoadError'; }
    getMessage() { return this.message; }
    getInnerError() { return null; }
  }
  AdError.ErrorCode = { VAST_EMPTY_RESPONSE: 1009, VAST_NO_ADS_AFTER_WRAPPER: 303, ADS_REQUEST_NETWORK_ERROR: 1012, UNKNOWN_ERROR: 900 };
  AdError.Type = { AD_LOAD: 'adLoadError', AD_PLAY: 'adPlayError' };
  class AdErrorEvent {
    type = 'adError';
    #context;
    constructor(context) { this.#context = context; }
    getError() { return new AdError('The VAST response document is empty.'); }
    getUserRequestContext() { return this.#context; }
  }
  AdErrorEvent.Type = { AD_ERROR: 'adError' };
  class AdEvent {}
  AdEvent.Type = Object.fromEntries(('AD_BREAK_READY AD_BUFFERING AD_CAN_PLAY AD_METADATA AD_PROGRESS ALL_ADS_COMPLETED CLICK COMPLETE ' +
    'CONTENT_PAUSE_REQUESTED CONTENT_RESUME_REQUESTED DURATION_CHANGE EXPANDED_CHANGED FIRST_QUARTILE IMPRESSION INTERACTION ' +
    'LINEAR_CHANGED LOADED LOG MIDPOINT PAUSED RESUMED SKIPPABLE_STATE_CHANGED SKIPPED STARTED THIRD_QUARTILE USER_CLOSE ' +
    'VIDEO_CLICKED VIDEO_ICON_CLICKED VIEWABLE_IMPRESSION VOLUME_CHANGED VOLUME_MUTED').split(' ')
    .map((k) => [k, k.toLowerCase().replace(/_(.)/g, (_, c) => c.toUpperCase())]));
  class AdsManagerLoadedEvent {}
  AdsManagerLoadedEvent.Type = { ADS_MANAGER_LOADED: 'adsManagerLoaded' };
  class ImaSdkSettings { constructor() { return quiet(this); } }
  ImaSdkSettings.VpaidMode = { DISABLED: 0, ENABLED: 1, INSECURE: 2 };
  class AdsRenderingSettings {}
  class AdsRequest { setAdWillAutoPlay() {} setAdWillPlayMuted() {} setContinuousPlayback() {} }
  class AdDisplayContainer { initialize() {} destroy() {} }
  class AdsLoader extends Events {
    #settings = new ImaSdkSettings();
    getSettings() { return this.#settings; }
    getVersion() { return google.ima.VERSION; }
    requestAds(_request, context) { setTimeout(() => this.emit(new AdErrorEvent(context))); }
    contentComplete() {}
    destroy() {}
  }
  google.ima = {
    VERSION: '3.0.0', settings: new ImaSdkSettings(),
    AdDisplayContainer, AdError, AdErrorEvent, AdEvent, AdsLoader, AdsManagerLoadedEvent, AdsRenderingSettings, AdsRequest, ImaSdkSettings,
    ViewMode: { NORMAL: 'normal', FULLSCREEN: 'fullscreen' },
    UiElements: { AD_ATTRIBUTION: 'adAttribution', COUNTDOWN: 'countdown' },
    OmidAccessMode: { LIMITED: 'limited', DOMAIN: 'domain', FULL: 'full' },
    OmidVerificationVendor: { OTHER: 1, GOOGLE: 9 },
  };
})();
