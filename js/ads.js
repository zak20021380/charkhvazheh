/* ============================================================================
 *  js/ads.js — AdManager: rewarded-ad waterfall (Tapsell → Adivery → preview)
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): works from file://, plain
 *  HTTP and a Capacitor APK with zero CORS issues. Load order in index.html
 *  matters (after state.js + music.js, before board-engine.js).
 *
 *  Contract:
 *    AdManager.showRewardedAd({ placement, boosterType }) → Promise<{
 *      rewarded: boolean,
 *      provider: 'tapsell' | 'adivery' | 'preview' | 'capacitor',
 *      reason?: 'cancelled' | 'busy'
 *    }>
 *
 *  Native bridges are probed AT CALL TIME (never cached), in waterfall order:
 *    window.TapsellBridge.showRewarded → window.AdiveryBridge.showRewarded →
 *    window.Capacitor.Plugins.Ads.showRewarded → simulated web preview.
 *  A bridge may either return a Promise<boolean | { rewarded }> or take
 *  (payload, onReward, onClosed) callbacks. A failed/empty fill from one
 *  provider falls through to the next; the preview is the last resort and is
 *  only ever shown after the player explicitly tapped «▶ تماشا».
 *
 *  Safety: MusicController is paused only while an ad is actually playing
 *  (native or preview) and restored afterwards; board input is locked only
 *  for that same window. Every DOM/window access is guarded so the Node VM
 *  test harness stays silent.
 * ==========================================================================*/
const AdManager = (() => {
  const PREVIEW_MS = 3000;          // simulated rewarded video length
  const NATIVE_TIMEOUT_MS = 120000; // same ceiling as the shop SDK bridge
  let active = false;               // one rewarded ad at a time
  let activeCancelPreview = null;   // «بستن بدون جایزه» while preview runs

  function globalObj() {
    try {
      if (typeof window !== 'undefined' && window) return window;
    } catch (e) { /* ignore */ }
    try { return globalThis; } catch (e) { return {}; }
  }

  function faNum(n) {
    try {
      if (typeof toPersianNum === 'function') return toPersianNum(n);
    } catch (e) { /* ignore */ }
    return String(Math.max(0, Math.floor(Number(n) || 0))).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  }

  function elById(id) {
    try {
      if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
        return document.getElementById(id) || null;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function isHiddenNow() {
    try {
      if (typeof document !== 'undefined' && document && document.hidden === true) return true;
      if (typeof document !== 'undefined' && document && document.visibilityState === 'hidden') return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function nowMs() {
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
        return performance.now();
      }
    } catch (e) { /* ignore */ }
    return Date.now();
  }

  function liveState() {
    try {
      if (typeof state !== 'undefined' && state) return state;
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ── Music pause/restore (only for the real playback window) ─────────── */
  function pauseMusic() {
    let mc = null;
    try {
      if (typeof MusicController !== 'undefined' && MusicController) mc = MusicController;
    } catch (e) { /* ignore */ }
    if (!mc) return function restoreMusic() {};
    let prevScene = null;
    try { if (typeof mc.getScene === 'function') prevScene = mc.getScene(); } catch (e) { /* ignore */ }
    let paused = false;
    try {
      if (typeof mc.pause === 'function') { mc.pause(); paused = true; }
      else if (typeof mc.setScene === 'function') { mc.setScene('silent'); paused = true; }
    } catch (e) { /* ignore */ }
    return function restoreMusic() {
      if (!paused) return;
      try {
        if (typeof mc.resume === 'function') mc.resume();
        else if (typeof mc.setScene === 'function' && prevScene) mc.setScene(prevScene);
      } catch (e) { /* ignore */ }
    };
  }

  /* ── Board input lock (only while the video itself is playing) ───────── */
  function lockBoardInput() {
    const s = liveState();
    let prev = false;
    let locked = false;
    try {
      if (s && typeof s === 'object') {
        prev = s.inputLocked === true;
        s.inputLocked = true;
        locked = true;
      }
    } catch (e) { /* ignore */ }
    return function unlockBoardInput() {
      if (!locked) return;
      try { const cur = liveState(); if (cur) cur.inputLocked = prev; } catch (e) { /* ignore */ }
    };
  }

  /* ── Native bridge waterfall: Tapsell → Adivery → Capacitor Ads ──────── */
  function nativeBridges() {
    const w = globalObj();
    const out = [];
    try {
      if (w.TapsellBridge && typeof w.TapsellBridge.showRewarded === 'function') {
        out.push({ provider: 'tapsell', owner: w.TapsellBridge, fn: w.TapsellBridge.showRewarded });
      }
    } catch (e) { /* ignore */ }
    try {
      if (w.AdiveryBridge && typeof w.AdiveryBridge.showRewarded === 'function') {
        out.push({ provider: 'adivery', owner: w.AdiveryBridge, fn: w.AdiveryBridge.showRewarded });
      }
    } catch (e) { /* ignore */ }
    try {
      const cap = w.Capacitor && w.Capacitor.Plugins && w.Capacitor.Plugins.Ads;
      if (cap && typeof cap.showRewarded === 'function') {
        out.push({ provider: 'capacitor', owner: cap, fn: cap.showRewarded });
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // Normalizes every bridge dialect to rewarded | cancelled | failed | null(pending)
  function interpretNativeValue(value) {
    if (value === true) return 'rewarded';
    if (value === false) return 'failed';
    if (typeof value === 'string') {
      return (value === 'rewarded' || value === 'earned') ? 'rewarded' : 'failed';
    }
    if (value && typeof value === 'object') {
      if (value.rewarded === true || value.earned === true || value.ok === true || value.success === true) {
        return 'rewarded';
      }
      if (value.rewarded === false || value.earned === false) {
        return value.reason === 'cancelled' ? 'cancelled' : 'failed';
      }
    }
    if (value === undefined || value === null) return null;
    return 'failed';
  }

  function tryNativeBridge(bridge, opts) {
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0
      ? Math.floor(Number(opts.timeoutMs))
      : api.nativeTimeoutMs;
    return new Promise(resolve => {
      let settled = false;
      const done = kind => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(kind);
      };
      const timer = setTimeout(() => done('failed'), timeoutMs);
      try {
        const payload = {
          placement: opts.placement || 'rewarded',
          boosterType: opts.boosterType || null
        };
        const result = bridge.fn.call(
          bridge.owner,
          payload,
          () => done('rewarded'),
          () => done('failed')
        );
        if (result && typeof result.then === 'function') {
          result.then(
            value => { const kind = interpretNativeValue(value); if (kind) done(kind); },
            () => done('failed')
          );
        } else {
          const kind = interpretNativeValue(result);
          if (kind) done(kind);
        }
      } catch (e) { done('failed'); }
    });
  }

  /* ── Sleek web preview (only after tapping «▶ تماشا», never before) ───── */
  function wirePreviewCancel() {
    const btn = elById('rewardedPreviewCancel');
    if (!btn || typeof btn.addEventListener !== 'function') return;
    try {
      if (btn.dataset && btn.dataset.rewardedWired) return;
      if (btn.dataset) btn.dataset.rewardedWired = '1';
    } catch (e) { /* ignore */ }
    btn.addEventListener('click', () => {
      if (activeCancelPreview) activeCancelPreview();
    });
  }

  function showPreview(opts) {
    return new Promise(resolve => {
      const root = elById('rewardedAdPreview');
      const countEl = elById('rewardedPreviewCountdown');
      const barEl = elById('rewardedPreviewBar');
      const ringEl = elById('rewardedPreviewRing');
      const duration = Math.max(1, Math.floor(Number(
        opts.previewMs || opts.previewDurationMs || api.previewDurationMs
      ) || PREVIEW_MS));
      const RING_C = 2 * Math.PI * 26;
      let elapsed = 0;
      let last = nowMs();
      let finished = false;

      const finish = rewarded => {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        activeCancelPreview = null;
        if (root) {
          try { if (root.classList) root.classList.remove('is-on'); } catch (e) { /* ignore */ }
          try { root.hidden = true; } catch (e) { /* ignore */ }
          try { if (typeof root.setAttribute === 'function') root.setAttribute('aria-hidden', 'true'); } catch (e) { /* ignore */ }
        }
        resolve(rewarded
          ? { rewarded: true, provider: 'preview' }
          : { rewarded: false, provider: 'preview', reason: 'cancelled' });
      };
      activeCancelPreview = () => finish(false);

      const render = () => {
        const remain = Math.max(0, duration - elapsed);
        const pct = Math.min(100, (elapsed / duration) * 100);
        try { if (countEl) countEl.textContent = faNum(Math.ceil(remain / 1000)); } catch (e) { /* ignore */ }
        try { if (barEl && barEl.style) barEl.style.width = `${pct}%`; } catch (e) { /* ignore */ }
        try {
          if (ringEl && ringEl.style) ringEl.style.strokeDashoffset = String(RING_C * (1 - pct / 100));
        } catch (e) { /* ignore */ }
      };

      wirePreviewCancel();
      if (root) {
        try { root.hidden = false; } catch (e) { /* ignore */ }
        try { if (root.classList) root.classList.add('is-on'); } catch (e) { /* ignore */ }
        try { if (typeof root.setAttribute === 'function') root.setAttribute('aria-hidden', 'false'); } catch (e) { /* ignore */ }
      }
      render();
      const timer = setInterval(() => {
        const t = nowMs();
        if (!isHiddenNow()) elapsed += Math.min(Math.max(0, t - last), 250);
        last = t;
        render();
        if (elapsed >= duration) finish(true);
      }, 100);
    });
  }

  /* ── Public entry point ───────────────────────────────────────────────── */
  async function showRewardedAd(opts) {
    const o = opts || {};
    if (active) return { rewarded: false, provider: 'preview', reason: 'busy' };
    active = true;
    const unlockBoard = lockBoardInput();
    const restoreMusic = pauseMusic();
    try {
      const bridges = nativeBridges();
      for (let i = 0; i < bridges.length; i++) {
        const kind = await tryNativeBridge(bridges[i], o);
        if (kind === 'rewarded') return { rewarded: true, provider: bridges[i].provider };
        if (kind === 'cancelled') {
          return { rewarded: false, provider: bridges[i].provider, reason: 'cancelled' };
        }
        // failed / no fill → fall through the waterfall to the next provider
      }
      return await showPreview(o);
    } finally {
      active = false;
      activeCancelPreview = null;
      unlockBoard();
      restoreMusic();
    }
  }

  const api = {
    previewDurationMs: PREVIEW_MS,
    nativeTimeoutMs: NATIVE_TIMEOUT_MS,
    isShowing: () => active,
    activeProvider: () => {
      const bridges = nativeBridges();
      return bridges.length ? bridges[0].provider : 'preview';
    },
    showRewardedAd,
    showRewarded: showRewardedAd,
    cancelPreview: () => { if (activeCancelPreview) activeCancelPreview(); }
  };
  return api;
})();

try {
  if (typeof window !== 'undefined' && window) window.AdManager = AdManager;
} catch (e) { /* ignore */ }
