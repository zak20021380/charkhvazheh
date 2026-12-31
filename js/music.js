/* ============================================================================
 *  js/music.js — Main Menu / Lobby + Victory music controller
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): works from file://, plain HTTP
 *  and a Capacitor / Telegram WebView with zero CORS issues.
 *
 *  Design
 *   · One HTMLAudioElement per track + requestAnimationFrame volume ramping.
 *     Deliberately NOT MediaElementAudioSourceNode: routing <audio> through the
 *     Web Audio graph gets muted by CORS on file:// and in several Android
 *     WebViews. Plain `audio.volume` works everywhere.
 *   · Scene-driven API: setScene('menu' | 'gameplay' | 'silent' | 'victory').
 *     'menu' plays assets/mainmenu.mp3 (looping), 'gameplay' is silent, and
 *     'victory' owns assets/victory.mp3 (one-shot stage-clear sting). The
 *     victory scene is also driven by playVictory() / stopVictory({ fadeMs })
 *     so the stage victory modal can start/stop the sting with its own 90ms
 *     fade-in and 280ms fade-out while every transition stays token-guarded.
 *   · Every browser API is guarded (Audio / document / window / rAF) so the
 *     Node VM test harness stays completely silent.
 *
 *  Public API
 *   MusicController.setScene('menu' | 'gameplay' | 'silent' | 'victory')
 *   MusicController.playVictory() / stopVictory({ fadeMs }) / preloadVictory()
 *   MusicController.canPlayVictory() / isVictoryActive()
 *   MusicController.setEnabled(boolean)        → also global setMusicEnabled()
 *   MusicController.getScene() / isEnabled() / isPlaying() / getDebugState()
 * ==========================================================================*/

const MusicController = (() => {
  /* ── Configuration ─────────────────────────────────────────────────── */
  const MENU_VOLUME = 0.42;       // rich & welcoming, sits under button-click SFX
  const VICTORY_VOLUME = 0.5;     // hero sting: slightly above menu, balanced vs SFX
  const FADE_IN_MS = 750;         // 0 → target when entering / unlocking the menu
  const FADE_OUT_MS = 500;        // current → 0 on entering any playable stage
  const MUTE_FADE_MS = 250;       // music toggle switched OFF
  const VICTORY_FADE_IN_MS = 90;  // click-free ramp-in when the victory modal opens
  const VICTORY_FADE_OUT_MS = 280;// clean fade-out when the victory modal closes
  const FRAME_FALLBACK_MS = 16;   // only used when requestAnimationFrame is absent

  // Track registry. Each track owns its own element + mix level.
  const TRACKS = {
    menu: {
      key: 'menu',
      src: 'assets/mainmenu.mp3',
      volume: MENU_VOLUME,
      loop: true,
      audio: null,          // lazily created HTMLAudioElement
      fade: null,           // active ramp descriptor (see fadeTrack)
      needsRestart: false,  // next start rewinds to 0 (after a completed stop)
      unavailable: false    // missing / undecodable asset: fail quietly
    },
    victory: {
      key: 'victory',
      src: 'assets/victory.mp3',
      volume: VICTORY_VOLUME,
      loop: false,          // one-shot stage-clear sting
      audio: null,
      fade: null,
      needsRestart: false,
      unavailable: false,
      completed: false      // 'ended' fired: never restart from 0 on resume
    }
  };

  // Which track each scene owns. `null` = the scene is intentionally silent.
  const SCENE_TRACKS = { menu: 'menu', gameplay: null, silent: null, victory: 'victory' };

  // Controls that launch a stage directly. If the very first user gesture lands
  // on one of these we must NOT start menu music — that tap is entering a level.
  // #nextLevelBtn is included so the tap that leaves the victory modal never
  // re-triggers the victory sting.
  const LAUNCH_SELECTOR = [
    '#playCtaBtn',
    '.map-node',
    '#dailyStartBtn',
    '#dailyContinueBtn',
    '#dailyLeaderboardStartBtn',
    '#nextLevelBtn'
  ].join(', ');
  const UNLOCK_EVENTS = ['pointerdown', 'touchstart', 'click', 'keydown'];

  /* ── Module state ──────────────────────────────────────────────────── */
  let scene = 'silent';     // 'menu' | 'gameplay' | 'silent' | 'victory'
  let transitionToken = 0;  // bumped on every scene / toggle / lifecycle change
  let fadeSeq = 0;
  let unlockArmed = false;
  let victoryRequested = false; // the victory modal is open and wants the sting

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

  function isOpenModal(el) {
    if (!el || !el.classList || typeof el.classList.contains !== 'function') return false;
    if (!el.classList.contains('is-open')) return false;
    if (el.classList.contains('hidden')) return false;
    return true;
  }

  // True while a victory surface (#victoryModal or #dailyRecordModal) is open.
  // Used to guard tab-return / mute-toggle / gesture resumes so a closed modal
  // can never resurrect the sting. Minimal hosts without modal markup pass.
  function isVictorySurfaceOpen() {
    try {
      if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') {
        return true;
      }
      const victoryModal = document.getElementById('victoryModal');
      const dailyModal = document.getElementById('dailyRecordModal');
      if (!victoryModal && !dailyModal) return true;
      return isOpenModal(victoryModal) || isOpenModal(dailyModal);
    } catch (e) { return true; }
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
    // Scene owns this track? ('menu' → menu track, 'victory' → victory track)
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
      audio.loop = track.loop !== false;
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
      if (track.loop === false) {
        // One-shot track reached its natural end: remember it so tab-return or
        // ad-resume can never restart it from 0 behind the open modal.
        audio.addEventListener('ended', () => {
          track.completed = true;
          track.needsRestart = true;
          cancelFade(track);
          setTrackVolume(track, 0);
        });
      }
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
          // The player left the menu/victory modal (or muted) before playback
          // actually began.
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

  /* ── Victory sting (one-shot, modal-owned) ─────────────────────────── */
  // Preload assets/victory.mp3 with preload="auto" (no playback, no instance
  // noise in the menu-only path). Safe to call repeatedly.
  function preloadVictory() {
    const track = TRACKS.victory;
    if (!track || track.unavailable) return false;
    if (typeof Audio !== 'function') return false;
    const audio = ensureAudio(track);
    return !!audio && !track.unavailable;
  }

  // True when music is enabled and the victory asset can be the hero audio
  // (callers use this to suppress the synthesized fallback fanfare).
  function canPlayVictory() {
    if (!isMusicEnabled()) return false;
    const track = TRACKS.victory;
    if (!track || track.unavailable) return false;
    return typeof Audio === 'function';
  }

  // Start the stage-clear sting from 0 with a click-free ~90ms ramp-in.
  // Returns true when victory.mp3 is the hero audio (or will be once the tab
  // is visible), false when muted / unavailable so callers can fall back.
  function playVictory() {
    const track = TRACKS.victory;
    if (!track) return false;

    if (!isMusicEnabled()) {
      // Strictly obey the Music toggle: never start, and silence any tail.
      victoryRequested = false;
      ++transitionToken;
      if (scene === 'victory') scene = 'gameplay';
      stopTrack(track, 0);
      return false;
    }

    victoryRequested = true;
    track.completed = false;

    if (scene !== 'victory') {
      scene = 'victory';
      disarmUnlock();
    }
    ++transitionToken;

    // Fade out / duck any competing BGM (e.g. menu theme) cleanly.
    Object.keys(TRACKS).forEach(key => {
      if (key === 'victory') return;
      stopTrack(TRACKS[key], VICTORY_FADE_OUT_MS);
    });

    const audio = ensureAudio(track);
    if (!audio || track.unavailable) {
      victoryRequested = false;
      if (scene === 'victory') scene = 'gameplay';
      return false;
    }

    // Every modal open starts the sting from the very top with zero click.
    cancelFade(track);
    try { if (audio.paused === false) audio.pause(); } catch (e) { /* ignore */ }
    try { audio.currentTime = 0; } catch (e) { /* ignore */ }
    setTrackVolume(track, 0);
    track.needsRestart = false;

    // Opened while the tab is hidden: keep the request; the visibility handler
    // starts it cleanly from 0 the moment the tab returns.
    if (isHidden()) return true;

    const started = startTrack(track, { fadeMs: VICTORY_FADE_IN_MS });
    if (!started) {
      if (track.unavailable) {
        victoryRequested = false;
        if (scene === 'victory') scene = 'gameplay';
        return false;
      }
      // play() threw synchronously: keep the request so the next real gesture
      // can unlock it; music is still the intended hero audio.
      armUnlock();
      return true;
    }
    return true;
  }

  // Fade the victory sting out (~280ms default), pause it and rewind to 0.
  function stopVictory(opts) {
    const o = opts || {};
    const ms = o.fadeMs != null ? Math.max(0, Number(o.fadeMs) || 0) : VICTORY_FADE_OUT_MS;
    const track = TRACKS.victory;
    const wasActive = victoryRequested || scene === 'victory' ||
      !!(track.audio && track.audio.paused === false);
    victoryRequested = false;
    ++transitionToken;
    if (scene === 'victory') scene = 'gameplay';
    stopTrack(track, ms);
    return wasActive;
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
  // On the victory scene it is the one-time autoplay retry for the sting.
  function onFirstGesture(event) {
    if (!unlockArmed) return;
    disarmUnlock();
    if (isLaunchControl(event)) return;
    if (scene === 'victory') {
      const track = TRACKS.victory;
      if (!victoryRequested || track.completed || !isVictorySurfaceOpen()) return;
      if (!isMusicEnabled() || isHidden()) return;
      if (track.audio) {
        cancelFade(track);
        setTrackVolume(track, 0);
      }
      startTrack(track, { fadeMs: VICTORY_FADE_IN_MS });
      return;
    }
    if (scene !== 'menu' || currentScreen() !== 'menu') return;
    if (!isMusicEnabled() || isHidden()) return;
    startTrack(TRACKS.menu, { fadeMs: FADE_IN_MS });
  }

  /* ── Background / tab switch protection ────────────────────────────── */
  function handleHidden() {
    // Stop immediately: music must never keep playing in the background.
    ++transitionToken;
    disarmUnlock();

    const menu = TRACKS.menu;
    cancelFade(menu);
    const menuAudio = menu.audio;
    if (menuAudio) {
      // Paused in place while the menu was legitimately playing → resume from here.
      if (scene === 'menu' && isMusicEnabled()) menu.needsRestart = false;
      try { if (menuAudio.paused === false) menuAudio.pause(); } catch (e) { /* ignore */ }
    }

    const victory = TRACKS.victory;
    cancelFade(victory);
    const victoryAudio = victory.audio;
    if (victoryAudio) {
      // Pause the sting in place (keep currentTime) so tab-return continues
      // from the exact spot; a finished sting stays finished.
      if (scene === 'victory' && isMusicEnabled() && !victory.completed) victory.needsRestart = false;
      try { if (victoryAudio.paused === false) victoryAudio.pause(); } catch (e) { /* ignore */ }
    }
  }

  function handleVisible() {
    if (isHidden()) return;
    if (scene === 'menu' && currentScreen() === 'menu' && isMusicEnabled()) {
      const track = TRACKS.menu;
      if (track.audio) {
        // Ramp up from silence so returning to the tab is a smooth fade-in.
        cancelFade(track);
        setTrackVolume(track, 0);
      }
      startTrack(track, { fadeMs: FADE_IN_MS });
    }
    if (scene === 'victory' && victoryRequested && isMusicEnabled() &&
        !TRACKS.victory.completed && isVictorySurfaceOpen()) {
      const track = TRACKS.victory;
      if (track.audio) {
        cancelFade(track);
        setTrackVolume(track, 0);
      }
      startTrack(track, { fadeMs: VICTORY_FADE_IN_MS });
    }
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
    if (value === 'menu' || value === 'gameplay' || value === 'silent' || value === 'victory') return value;
    return 'silent';
  }

  function setScene(nextScene) {
    const next = normalizeScene(nextScene);
    const prev = scene;

    /* Victory scene: entered by playVictory(), or restored by AdManager's
     * setScene(prevScene) after a rewarded ad. Never rewinds an in-flight /
     * held sting — playVictory() owns the clean 0-start. */
    if (next === 'victory') {
      if (prev === 'victory') return scene;   // idempotent while already there
      scene = 'victory';
      ++transitionToken;
      disarmUnlock();
      Object.keys(TRACKS).forEach(key => {
        if (key !== 'victory') stopTrack(TRACKS[key], VICTORY_FADE_OUT_MS);
      });
      const track = TRACKS.victory;
      if (!victoryRequested) {
        // Stale restore (e.g. an ad finished after the modal was closed):
        // drop back to silent gameplay and make sure the sting is rewound.
        scene = 'gameplay';
        stopTrack(track, VICTORY_FADE_OUT_MS);
        return scene;
      }
      if (track.completed || !canPlayTrack(track)) {
        // Already finished, muted, or hidden: hold the position, never rewind.
        cancelFade(track);
        const audio = track.audio;
        if (audio) {
          if (!track.completed && !isHidden()) track.needsRestart = false;
          try { if (audio.paused === false) audio.pause(); } catch (e) { /* ignore */ }
        }
        return scene;
      }
      const audio = track.audio;
      if (audio && audio.paused === false) {
        if (!track.fade) fadeTrack(track, track.volume, VICTORY_FADE_IN_MS, 'in');
        return scene;
      }
      // Resume from the held position (tab switch / rewarded ad) or start at 0.
      startTrack(track, { fadeMs: VICTORY_FADE_IN_MS });
      return scene;
    }

    if (prev === 'victory') {
      if (next === 'silent' && victoryRequested) {
        // AdManager pause: hold the position so the restore resumes mid-sting
        // instead of rewinding; never restarts a finished sting.
        scene = 'silent';
        ++transitionToken;
        const track = TRACKS.victory;
        cancelFade(track);
        const audio = track.audio;
        if (audio) {
          if (!track.completed) track.needsRestart = false;
          try { if (audio.paused === false) audio.pause(); } catch (e) { /* ignore */ }
        }
        return scene;
      }
      victoryRequested = false;
    } else {
      victoryRequested = false;
    }

    scene = next;
    ++transitionToken;

    const nextKey = SCENE_TRACKS[next];

    // Leaving the menu: a pending first-gesture unlock must never fire later.
    if (next !== 'menu') disarmUnlock();
    // Entering the menu from elsewhere: give a previously failed asset one retry.
    if (next === 'menu' && prev !== 'menu') {
      Object.keys(TRACKS).forEach(key => { TRACKS[key].unavailable = false; });
    }

    // 1) Fade out every track the new scene does not own. The victory sting
    //    exits on its own crisp ~280ms curve; menu theme keeps its 500ms curve.
    Object.keys(TRACKS).forEach(key => {
      if (key === nextKey) return;
      const fadeMs = key === 'victory' ? VICTORY_FADE_OUT_MS : FADE_OUT_MS;
      stopTrack(TRACKS[key], fadeMs);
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
      stopTrack(TRACKS.victory, MUTE_FADE_MS);
    } else if (scene === 'victory') {
      // Re-enabling while the victory modal is still open resumes the sting
      // (unless it already finished); otherwise stays silent.
      const track = TRACKS.victory;
      if (victoryRequested && !track.completed && isVictorySurfaceOpen() && !isHidden()) {
        startTrack(track, { fadeMs: VICTORY_FADE_IN_MS });
      }
    } else if (scene === 'menu' && currentScreen() === 'menu' && !isHidden()) {
      startTrack(TRACKS.menu, { fadeMs: FADE_IN_MS });
    }
    return next;
  }

  /* ── Diagnostics (tests / headless verification) ───────────────────── */
  function readTrackDebug(track) {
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
      src: track.src,
      audioCreated: !!audio,
      audioSrc,
      playing: !!audio && paused === false,
      paused,
      volume,
      currentTime,
      fading: !!track.fade,
      fadeKind: track.fade ? track.fade.kind : null,
      needsRestart: track.needsRestart,
      unavailable: track.unavailable,
      completed: track.completed === true
    };
  }

  function getDebugState() {
    const track = TRACKS.menu;
    const menu = readTrackDebug(track);
    const victory = readTrackDebug(TRACKS.victory);
    return {
      scene,
      enabled: isMusicEnabled(),
      hidden: isHidden(),
      screen: currentScreen(),
      unlockArmed,
      trackSrc: track.src,
      audioCreated: menu.audioCreated,
      audioSrc: menu.audioSrc,
      playing: menu.playing,
      paused: menu.paused,
      volume: menu.volume,
      currentTime: menu.currentTime,
      fading: menu.fading,
      fadeKind: menu.fadeKind,
      needsRestart: menu.needsRestart,
      unavailable: menu.unavailable,
      victory: {
        requested: victoryRequested,
        active: scene === 'victory',
        src: victory.src,
        audioCreated: victory.audioCreated,
        audioSrc: victory.audioSrc,
        playing: victory.playing,
        paused: victory.paused,
        volume: victory.volume,
        currentTime: victory.currentTime,
        fading: victory.fading,
        fadeKind: victory.fadeKind,
        needsRestart: victory.needsRestart,
        unavailable: victory.unavailable,
        completed: victory.completed
      }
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
    isVictoryPlaying: () => {
      const audio = TRACKS.victory.audio;
      return !!audio && audio.paused === false;
    },
    isVictoryActive: () => victoryRequested || scene === 'victory',
    playVictory,
    stopVictory,
    preloadVictory,
    canPlayVictory,
    getDebugState,
    TRACK_SRC: TRACKS.menu.src,
    VICTORY_TRACK_SRC: TRACKS.victory.src,
    MENU_VOLUME,
    VICTORY_VOLUME,
    FADE_IN_MS,
    FADE_OUT_MS,
    MUTE_FADE_MS,
    VICTORY_FADE_IN_MS,
    VICTORY_FADE_OUT_MS,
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
