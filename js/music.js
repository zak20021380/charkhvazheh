/* ============================================================================
 *  js/music.js — Main Menu / Lobby background music controller
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): works from file://, plain HTTP
 *  and a Capacitor / Telegram WebView with zero CORS issues.
 *
 *  Design
 *   · One HTMLAudioElement per track + requestAnimationFrame volume ramping.
 *     Deliberately NOT MediaElementAudioSourceNode: routing <audio> through the
 *     Web Audio graph gets muted by CORS on file:// and in several Android
 *     WebViews. Plain `audio.volume` works everywhere.
 *   · Scene-driven API: setScene('menu' | 'gameplay' | 'silent').
 *     Today 'menu' plays assets/mainmenu.mp3 and 'gameplay' fades music out
 *     completely. Adding a gameplay track later is a one-line entry in TRACKS +
 *     SCENE_TRACKS: setScene() already crossfades (the old track fades out while
 *     the new one fades in).
 *   · Every browser API is guarded (Audio / document / window / rAF) so the
 *     Node VM test harness stays completely silent.
 *
 *  Public API
 *   MusicController.setScene('menu' | 'gameplay' | 'silent')
 *   MusicController.setEnabled(boolean)        → also global setMusicEnabled()
 *   MusicController.getScene() / isEnabled() / isPlaying() / getDebugState()
 * ==========================================================================*/

const MusicController = (() => {
  /* ── Configuration ─────────────────────────────────────────────────── */
  const MENU_VOLUME = 0.42;     // rich & welcoming, sits under button-click SFX
  const FADE_IN_MS = 750;       // 0 → target when entering / unlocking the menu
  const FADE_OUT_MS = 500;      // current → 0 on entering any playable stage
  const MUTE_FADE_MS = 250;     // music toggle switched OFF
  const FRAME_FALLBACK_MS = 16; // only used when requestAnimationFrame is absent

  // Track registry. Each track owns its own element + mix level.
  const TRACKS = {
    menu: {
      key: 'menu',
      src: 'assets/mainmenu.mp3',
      volume: MENU_VOLUME,
      audio: null,          // lazily created HTMLAudioElement
      fade: null,           // active ramp descriptor (see fadeTrack)
      needsRestart: false,  // next start rewinds to 0 (after a completed stop)
      unavailable: false    // missing / undecodable asset: fail quietly
    }
    // Future dual-track support:
    // gameplay: { key: 'gameplay', src: 'assets/gameplay.mp3', volume: 0.36, audio: null, fade: null, needsRestart: false, unavailable: false }
  };

  // Which track each scene owns. `null` = the scene is intentionally silent.
  // Future dual-track: gameplay: 'gameplay'
  const SCENE_TRACKS = { menu: 'menu', gameplay: null, silent: null };

  // Controls that launch a stage directly. If the very first user gesture lands
  // on one of these we must NOT start menu music — that tap is entering a level.
  const LAUNCH_SELECTOR = [
    '#playCtaBtn',
    '.map-node',
    '#dailyStartBtn',
    '#dailyContinueBtn',
    '#dailyLeaderboardStartBtn'
  ].join(', ');
  const UNLOCK_EVENTS = ['pointerdown', 'touchstart', 'click', 'keydown'];

  /* ── Module state ──────────────────────────────────────────────────── */
  let scene = 'silent';     // 'menu' | 'gameplay' | 'silent'
  let transitionToken = 0;  // bumped on every scene / toggle / lifecycle change
  let fadeSeq = 0;
  let unlockArmed = false;

  /* ── Environment helpers (all Node-VM safe) ────────────────────────── */
  function nowMs() {
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
        return performance.now();
      }
    } catch (e) { /* ignore */ }
    return Date.now();
  }

  function clamp01(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return n < 0 ? 0 : (n > 1 ? 1 : n);
  }

  function safeVolume(audio) {
    try { return clamp01(audio.volume); } catch (e) { return 0; }
  }

  // Music toggle: default ON; only an explicit false disables it, so legacy
  // saves (written before musicOn existed) keep playing the menu theme.
  function isMusicEnabled() {
    try {
      if (typeof state === 'undefined' || !state) return true;
      return state.musicOn !== false;
    } catch (e) { return true; }
  }

  function currentScreen() {
    try { return typeof activeScreen === 'string' ? activeScreen : 'menu'; }
    catch (e) { return 'menu'; }
  }

  function isHidden() {
    try {
      if (typeof document === 'undefined' || !document) return false;
      if (document.hidden === true) return true;
      if (document.visibilityState === 'hidden') return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function canPlayScene(sceneName) {
    if (sceneName === 'silent') return false;
    if (!isMusicEnabled()) return false;
    if (isHidden()) return false;
    return true;
  }

  function canPlayTrack(track) {
    if (!track || track.unavailable) return false;
    if (scene === 'silent') return false;
    if (!canPlayScene(scene)) return false;
    // Scene owns this track? (today only 'menu' → menu track)
    return SCENE_TRACKS[scene] === track.key;
  }

  /* ── Frame scheduler (rAF with a timer fallback) ───────────────────── */
  function scheduleFrame(callback) {
    if (typeof requestAnimationFrame === 'function') {
      return { raf: true, id: requestAnimationFrame(callback) };
    }
    if (typeof setTimeout === 'function') {
      return { raf: false, id: setTimeout(() => callback(nowMs()), FRAME_FALLBACK_MS) };
    }
    return null;
  }

  function cancelFrame(handle) {
    if (!handle) return;
    if (handle.raf) {
      if (typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(handle.id); } catch (e) { /* ignore */ }
      }
    } else if (typeof clearTimeout === 'function') {
      try { clearTimeout(handle.id); } catch (e) { /* ignore */ }
    }
  }

  /* ── Volume ramping ────────────────────────────────────────────────── */
  function setTrackVolume(track, value) {
    const audio = track.audio;
    if (!audio) return;
    try { audio.volume = clamp01(value); } catch (e) { /* ignore */ }
  }

  // Cancel any ramp on this track. Invalidating `track.fade` makes a queued
  // frame callback a no-op even if cancelAnimationFrame is unavailable.
  function cancelFade(track) {
    if (!track || !track.fade) return;
    const fade = track.fade;
    track.fade = null;
    cancelFrame(fade.frame);
    fade.frame = null;
  }

  // Linear volume ramp driven by requestAnimationFrame. Starting a new ramp
  // always cancels the previous one, so rapid menu/level switches never fight.
  function fadeTrack(track, target, durationMs, kind, onDone) {
    const audio = track.audio;
    if (!audio) return;
    cancelFade(track);
    const from = safeVolume(audio);
    const to = clamp01(target);
    const ms = Math.max(0, Number(durationMs) || 0);
    if (ms === 0 || Math.abs(to - from) < 0.0005) {
      setTrackVolume(track, to);
      if (onDone) onDone();
      return;
    }
    const fade = { id: ++fadeSeq, kind: kind || 'in', frame: null };
    track.fade = fade;
    const startedAt = nowMs();
    const step = () => {
      if (track.fade !== fade) return;   // cancelled or superseded
      const t = Math.min(1, Math.max(0, (nowMs() - startedAt) / ms));
      setTrackVolume(track, from + (to - from) * t);
      if (t >= 1) {
        track.fade = null;
        fade.frame = null;
        if (onDone) onDone();
        return;
      }
      fade.frame = scheduleFrame(step);
    };
    fade.frame = scheduleFrame(step);
  }

  /* ── Audio element lifecycle ───────────────────────────────────────── */
  function ensureAudio(track) {
    if (track.audio) return track.audio;
    if (typeof Audio !== 'function') return null;   // Node VM / unsupported host
    let audio;
    try {
      audio = new Audio(track.src);
    } catch (e) {
      track.unavailable = true;
      return null;
    }
    try {
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = 0;
      audio.playsInline = true;   // iOS WebView: never hand off to the native player
    } catch (e) { /* ignore */ }
    if (typeof audio.addEventListener === 'function') {
      audio.addEventListener('error', () => {
        // Missing / blocked / undecodable file: fail quietly, never throw.
        track.unavailable = true;
        cancelFade(track);
        try { audio.pause(); } catch (e) { /* ignore */ }
      });
    }
    track.audio = audio;
    return audio;
  }

  // Fully silent + rewound, ready for a clean restart later.
  function silenceTrack(track) {
    cancelFade(track);
    const audio = track.audio;
    track.needsRestart = true;
    if (!audio) return;
    try { if (audio.paused === false) audio.pause(); } catch (e) { /* ignore */ }
    try { audio.currentTime = 0; } catch (e) { /* ignore */ }
    setTrackVolume(track, 0);
  }

  // Fade current volume → 0, then pause + rewind so gameplay is 100% silent.
  function stopTrack(track, durationMs) {
    const audio = track.audio;
    track.needsRestart = true;
    cancelFade(track);
    if (!audio) return;
    if (audio.paused) {
      // Already silent: make sure the next start begins cleanly from zero.
      try { audio.currentTime = 0; } catch (e) { /* ignore */ }
      setTrackVolume(track, 0);
      return;
    }
    const ms = Math.max(0, Number(durationMs) || 0);
    if (ms === 0 || safeVolume(audio) < 0.0005) {
      silenceTrack(track);
      return;
    }
    fadeTrack(track, 0, ms, 'out', () => {
      try { audio.pause(); } catch (e) { /* ignore */ }
      try { audio.currentTime = 0; } catch (e) { /* ignore */ }
      setTrackVolume(track, 0);
      track.needsRestart = true;
    });
  }

  // play() rejected: autoplay policy is handled silently via a one-time gesture
  // unlock; stale attempts (scene already changed) are ignored entirely.
  function onPlayRejected(track, error, token) {
    if (token !== transitionToken) return;
    cancelFade(track);
    setTrackVolume(track, 0);
    const name = error && error.name ? String(error.name) : '';
    if (name === 'AbortError') return;   // interrupted by a newer pause()/load()
    if (name === 'NotAllowedError' || name === 'SecurityError' || !name) {
      armUnlock();
      return;
    }
    // NotSupportedError / decode failure: stop retrying in a loop.
    track.unavailable = true;
  }

  function startTrack(track, opts) {
    const o = opts || {};
    if (!canPlayTrack(track)) return false;
    const audio = ensureAudio(track);
    if (!audio) return false;
    const token = transitionToken;
    const fadeMs = o.fadeMs != null ? o.fadeMs : FADE_IN_MS;
    cancelFade(track);

    if (!audio.paused) {
      // Already playing (e.g. returning to the menu mid-fade-out): ramp back up
      // from the current volume instead of restarting the track.
      track.needsRestart = false;
      fadeTrack(track, track.volume, fadeMs, 'in');
      return true;
    }

    if (track.needsRestart) {
      try { audio.currentTime = 0; } catch (e) { /* ignore */ }
      track.needsRestart = false;
    }
    setTrackVolume(track, 0);

    let promise;
    try {
      promise = audio.play();
    } catch (error) {
      onPlayRejected(track, error, token);
      return false;
    }
    if (promise && typeof promise.then === 'function') {
      promise.then(() => {
        if (token !== transitionToken || !canPlayTrack(track)) {
          // The player left the menu (or muted) before playback actually began.
          if (!canPlayTrack(track)) silenceTrack(track);
          return;
        }
        fadeTrack(track, track.volume, fadeMs, 'in');
      }, error => onPlayRejected(track, error, token));
    } else {
      // Very old WebViews: play() starts synchronously and returns undefined.
      fadeTrack(track, track.volume, fadeMs, 'in');
    }
    return true;
  }

  /* ── Autoplay unlock (one-time first real gesture) ─────────────────── */
  function unlockHost() {
    try {
      if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') return window;
      if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') return document;
    } catch (e) { /* ignore */ }
    return null;
  }

  function armUnlock() {
    if (unlockArmed) return;
    const host = unlockHost();
    if (!host) return;
    unlockArmed = true;
    UNLOCK_EVENTS.forEach(type => {
      try { host.addEventListener(type, onFirstGesture, { passive: true, capture: true }); } catch (e) { /* ignore */ }
    });
  }

  function disarmUnlock() {
    if (!unlockArmed) return;
    unlockArmed = false;
    const host = unlockHost();
    if (!host || typeof host.removeEventListener !== 'function') return;
    UNLOCK_EVENTS.forEach(type => {
      try { host.removeEventListener(type, onFirstGesture, { capture: true }); } catch (e) { /* ignore */ }
    });
  }

  function isLaunchControl(event) {
    const target = event && event.target;
    if (!target || typeof target.closest !== 'function') return false;
    try { return !!target.closest(LAUNCH_SELECTOR); } catch (e) { return false; }
  }

  // Runs on the first real gesture ONLY. Starts menu music exclusively if the
  // player is still on the Main Menu at that moment — a first tap that opens a
  // stage (Play / stage map / Daily) must never trigger the menu theme.
  function onFirstGesture(event) {
    if (!unlockArmed) return;
    disarmUnlock();
    if (isLaunchControl(event)) return;
    if (scene !== 'menu' || currentScreen() !== 'menu') return;
    if (!isMusicEnabled() || isHidden()) return;
    startTrack(TRACKS.menu, { fadeMs: FADE_IN_MS });
  }

  /* ── Background / tab switch protection ────────────────────────────── */
  function handleHidden() {
    // Stop immediately: music must never keep playing in the background.
    ++transitionToken;
    disarmUnlock();
    const track = TRACKS.menu;
    cancelFade(track);
    const audio = track.audio;
    if (!audio) return;
    // Paused in place while the menu was legitimately playing → resume from here.
    if (scene === 'menu' && isMusicEnabled()) track.needsRestart = false;
    try { if (audio.paused === false) audio.pause(); } catch (e) { /* ignore */ }
  }

  function handleVisible() {
    if (isHidden()) return;
    if (scene !== 'menu' || currentScreen() !== 'menu') return;
    if (!isMusicEnabled()) return;
    const track = TRACKS.menu;
    if (track.audio) {
      // Ramp up from silence so returning to the tab is a smooth fade-in.
      cancelFade(track);
      setTrackVolume(track, 0);
    }
    startTrack(track, { fadeMs: FADE_IN_MS });
  }

  function onVisibilityChange() {
    if (isHidden()) handleHidden();
    else handleVisible();
  }

  function onPageHide() {
    handleHidden();
  }

  /* ── Scene switching ───────────────────────────────────────────────── */
  function normalizeScene(value) {
    if (value === 'menu' || value === 'gameplay' || value === 'silent') return value;
    return 'silent';
  }

  function setScene(nextScene) {
    const next = normalizeScene(nextScene);
    const prev = scene;
    scene = next;
    ++transitionToken;

    const nextKey = SCENE_TRACKS[next];

    // Leaving the menu: a pending first-gesture unlock must never fire later.
    if (next !== 'menu') disarmUnlock();
    // Entering the menu from elsewhere: give a previously failed asset one retry.
    if (next === 'menu' && prev !== 'menu') {
      Object.keys(TRACKS).forEach(key => { TRACKS[key].unavailable = false; });
    }

    // 1) Fade out every track the new scene does not own. With a future
    //    gameplay track this is already a smooth crossfade.
    Object.keys(TRACKS).forEach(key => {
      if (key !== nextKey) stopTrack(TRACKS[key], FADE_OUT_MS);
    });

    // 2) Bring the new scene's track in smoothly when it is allowed to play.
    if (nextKey && canPlayTrack(TRACKS[nextKey])) {
      startTrack(TRACKS[nextKey], { fadeMs: FADE_IN_MS });
    }
    return scene;
  }

  /* ── Music toggle (state.musicOn) ──────────────────────────────────── */
  function setMusicEnabled(on) {
    const next = on === true;
    try { state.musicOn = next; } catch (e) { /* ignore */ }
    if (typeof saveProgress === 'function') { try { saveProgress(); } catch (e) { /* ignore */ } }
    if (typeof syncSettingsUI === 'function') { try { syncSettingsUI(); } catch (e) { /* ignore */ } }
    ++transitionToken;
    if (!next) {
      disarmUnlock();
      stopTrack(TRACKS.menu, MUTE_FADE_MS);
    } else if (scene === 'menu' && currentScreen() === 'menu' && !isHidden()) {
      startTrack(TRACKS.menu, { fadeMs: FADE_IN_MS });
    }
    return next;
  }

  /* ── Diagnostics (tests / headless verification) ───────────────────── */
  function getDebugState() {
    const track = TRACKS.menu;
    const audio = track.audio;
    let volume = 0;
    let paused = true;
    let currentTime = 0;
    let audioSrc = '';
    if (audio) {
      try { volume = Number(audio.volume) || 0; } catch (e) { /* ignore */ }
      try { paused = audio.paused !== false; } catch (e) { /* ignore */ }
      try { currentTime = Number(audio.currentTime) || 0; } catch (e) { /* ignore */ }
      try { audioSrc = String(audio.currentSrc || audio.src || ''); } catch (e) { /* ignore */ }
    }
    return {
      scene,
      enabled: isMusicEnabled(),
      hidden: isHidden(),
      screen: currentScreen(),
      unlockArmed,
      trackSrc: track.src,
      audioCreated: !!audio,
      audioSrc,
      playing: !!audio && paused === false,
      paused,
      volume,
      currentTime,
      fading: !!track.fade,
      fadeKind: track.fade ? track.fade.kind : null,
      needsRestart: track.needsRestart,
      unavailable: track.unavailable
    };
  }

  /* ── Lifecycle listeners ───────────────────────────────────────────── */
  try {
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
  } catch (e) { /* ignore */ }
  try {
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', onPageHide);
    }
  } catch (e) { /* ignore */ }

  return {
    setScene,
    getScene: () => scene,
    setEnabled: setMusicEnabled,
    isEnabled: isMusicEnabled,
    isPlaying: () => {
      const audio = TRACKS.menu.audio;
      return !!audio && audio.paused === false;
    },
    getDebugState,
    TRACK_SRC: TRACKS.menu.src,
    MENU_VOLUME,
    FADE_IN_MS,
    FADE_OUT_MS,
    MUTE_FADE_MS,
    TRACKS,
    SCENE_TRACKS
  };
})();

// Descriptive alias (MenuMusic === MusicController).
const MenuMusic = MusicController;

// Global toggle used by the settings switch — mirrors setSoundEnabled() in
// js/audio.js: state + persistence + UI sync all go through one function.
function setMusicEnabled(on) {
  return MusicController.setEnabled(on);
}
