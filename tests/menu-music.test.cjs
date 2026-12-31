// Main Menu music (js/music.js) — asset wiring, smooth rAF fades, scene
// lifecycle, autoplay unlock, music toggle, visibility/pagehide protection.
// Runs the real page scripts (words.js + js/*.js in index.html order) in a VM
// with a controllable clock, requestAnimationFrame queue and HTMLAudioElement.
// Run with: node --test tests/menu-music.test.cjs
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { html, words, script, ROOT } = require('./load-game.cjs');

// ── Lightweight DOM + Audio harness (same conventions as economy.test.cjs) ───
function game(opts = {}) {
  const elements = new Map(), timers = new Map(), storage = new Map();
  const rafQueue = new Map();
  const windowListeners = new Map();
  const documentListeners = new Map();
  const instances = [];
  const deferredPlays = [];
  let rafSeq = 0, rafCancelCount = 0;
  let now = 100000, timerId = 0, document;
  let playMode = opts.playMode || 'allow'; // 'allow' | 'block' | 'missing'
  const deferPlay = opts.deferPlay === true;
  const paint = new Proxy({}, { get: () => () => {} });

  const on = (map, type, cb) => { if (!map.has(type)) map.set(type, []); map.get(type).push(cb); };
  const off = (map, type, cb) => { if (map.has(type)) map.set(type, map.get(type).filter(fn => fn !== cb)); };
  const emit = (map, type, event) => { for (const fn of (map.get(type) || []).slice()) fn(event || {}); };

  class MockAudio {
    constructor(src) {
      this.src = String(src || '');
      this.currentSrc = this.src;
      this.loop = false;
      this.preload = '';
      this.playsInline = false;
      this.volume = 1;
      this.currentTime = 0;
      this.paused = true;
      this.listeners = {};
      this.playCalls = 0;
      this.pauseCalls = 0;
      instances.push(this);
    }
    addEventListener(type, cb) { (this.listeners[type] ||= []).push(cb); }
    removeEventListener(type, cb) { this.listeners[type] = (this.listeners[type] || []).filter(fn => fn !== cb); }
    emit(type, event) { for (const fn of (this.listeners[type] || []).slice()) fn(event || {}); }
    play() {
      this.playCalls++;
      if (deferPlay) {
        return new Promise((resolve, reject) => {
          deferredPlays.push({
            audio: this,
            resolve: () => { this.paused = false; resolve(); },
            reject
          });
        });
      }
      if (playMode === 'block') {
        const error = new Error('play() failed because the user did not interact with the document first.');
        error.name = 'NotAllowedError';
        return Promise.reject(error);
      }
      if (playMode === 'missing') {
        const error = new Error('no supported sources');
        error.name = 'NotSupportedError';
        return Promise.reject(error);
      }
      this.paused = false;
      return Promise.resolve();
    }
    pause() { this.pauseCalls++; this.paused = true; }
  }

  class Element {
    constructor(id = '', classes = '') {
      this.id = id; this.dataset = {}; this.children = [];
      this.style = { setProperty() {} };
      this.attributes = {}; this.isConnected = true; this.textContent = ''; this._html = '';
      this.listeners = {}; this.queries = new Map();
      this._classes = new Set(String(classes || '').split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...items) => items.forEach(item => this._classes.add(item)),
        remove: (...items) => items.forEach(item => this._classes.delete(item)),
        contains: item => this._classes.has(item),
        toggle: (item, force = !this._classes.has(item)) => {
          if (force) this._classes.add(item); else this._classes.delete(item);
          return force;
        }
      };
    }
    get className() { return Array.from(this._classes).join(' '); }
    set className(value) {
      this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
    }
    set innerHTML(value) { this._html = String(value); if (value === '') this.children = []; }
    get innerHTML() { return this._html; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 80, height: 40, bottom: 140 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    appendChild(child) { this.children.push(child); return child; }
    remove() { this.isConnected = false; }
    focus() { document.activeElement = this; }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    removeEventListener(type, callback) {
      this.listeners[type] = (this.listeners[type] || []).filter(cb => cb !== callback);
    }
    click() {
      if (this.disabled) return;
      for (const fn of (this.listeners.click || []).slice()) {
        fn({ target: this, stopPropagation() {}, preventDefault() {} });
      }
    }
    querySelector(selector) {
      if (!this.queries.has(selector)) this.queries.set(selector, new Element());
      return this.queries.get(selector);
    }
    querySelectorAll(selector) {
      const classes = String(selector || '').split('.').filter(Boolean);
      if (!classes.length) return [];
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (classes.every(cls => child.classList.contains(cls))) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }
  for (const match of html.matchAll(/<\w+[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[1], new Element(match[1], match[0].match(/class="([^"]*)"/)?.[1]));
  }
  document = {
    hidden: false, visibilityState: 'visible', activeElement: null,
    getElementById: id => elements.get(id),
    createElement: () => new Element(), createDocumentFragment: () => new Element(),
    addEventListener: (type, cb) => on(documentListeners, type, cb),
    removeEventListener: (type, cb) => off(documentListeners, type, cb),
    querySelector(selector) { return elements.get(selector.replace(/^#/, '')) || new Element(); },
    querySelectorAll(selector) {
      if (selector.startsWith('.q-modal')) return [...elements.values()].filter(e =>
        e.classList.contains('q-modal') && (!selector.includes('.is-open') || e.classList.contains('is-open')));
      return [];
    }
  };
  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 360, innerHeight: 740, devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } }, performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
    requestAnimationFrame: cb => { const id = ++rafSeq; rafQueue.set(id, cb); return id; },
    cancelAnimationFrame: id => { rafCancelCount++; rafQueue.delete(id); },
    addEventListener: (type, cb) => on(windowListeners, type, cb),
    removeEventListener: (type, cb) => off(windowListeners, type, cb),
    matchMedia: () => ({ matches: true }),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    Audio: MockAudio
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  if (opts.saved) storage.set('charkhvazheh_cache', JSON.stringify(opts.saved));
  // Unrelated layout / UI side effects are stubbed; showScreen() and the music
  // controller stay real. state.soundOn=false keeps SFX silent.
  run(`state.soundOn = false; loadSave(); buildMapNodes();
    applyGoalSlotLayout = () => {}; fitBoardFrame = () => {}; resizeCanvas = () => {};
    invalidateFeedbackGeometry = () => {}; positionToastLayer = () => {}; positionFeedbackZones = () => {};
    wakeBoardLoop = () => {}; updateComboUI = () => {}; syncTutorial = () => {};
    clearHintUI = () => {}; clearBonusWordFlights = () => {}; exitPracticeMode = () => false;
    onExitDailyMode = () => {}; syncMenuHUD = () => {};`);
  return {
    run, sandbox, elements, instances, deferredPlays,
    json: code => JSON.parse(JSON.stringify(run(code))),
    saved: () => JSON.parse(storage.get('charkhvazheh_cache')),
    audio: () => instances[instances.length - 1],
    setPlayMode(mode) { playMode = mode; },
    setHidden(hidden) {
      document.hidden = hidden === true;
      document.visibilityState = hidden ? 'hidden' : 'visible';
      emit(documentListeners, 'visibilitychange', {});
    },
    gesture(type, target) { emit(windowListeners, type || 'pointerdown', { target: target || null }); },
    pageHide() { emit(windowListeners, 'pagehide', {}); },
    frame(ms) {
      now += ms;
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(now);
    },
    advance(totalMs, step = 16) {
      let left = totalMs;
      while (left > 0.0001) {
        const dt = Math.min(step, left);
        left -= dt;
        this.frame(dt);
      }
    },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let nextId, next;
        for (const [id, timer] of timers) {
          if (timer.at <= end && (!next || timer.at < next.at)) { next = timer; nextId = id; }
        }
        if (!next) break;
        now = next.at;
        if (next.repeat) next.at += next.delay; else timers.delete(nextId);
        next.callback();
      }
      now = end;
    },
    pendingFrames: () => rafQueue.size,
    rafCancels: () => rafCancelCount,
    flush: () => new Promise(resolve => setImmediate(resolve))
  };
}

const debug = g => g.json('MusicController.getDebugState()');

/* ── 1. Asset + wiring ─────────────────────────────────────────────────── */

test('mainmenu.mp3 exists at the controller path and js/music.js loads after audio.js, before ui-input.js', () => {
  const assetPath = path.join(ROOT, 'assets', 'mainmenu.mp3');
  assert.ok(fs.existsSync(assetPath), 'assets/mainmenu.mp3 exists in the repo');
  assert.ok(fs.statSync(assetPath).size > 1024, 'mainmenu.mp3 is a real audio asset');

  const g = game();
  assert.equal(g.run('MusicController.TRACK_SRC'), 'assets/mainmenu.mp3');
  assert.equal(g.run('MenuMusic === MusicController'), true, 'MenuMusic alias is wired');
  assert.equal(g.run('MusicController.MENU_VOLUME'), 0.42);
  assert.equal(g.run('MusicController.FADE_IN_MS'), 750);
  assert.equal(g.run('MusicController.FADE_OUT_MS'), 500);
  assert.equal(g.run('MusicController.MUTE_FADE_MS'), 250);

  // HTMLAudioElement + rAF ramping only — never MediaElementAudioSourceNode.
  assert.doesNotMatch(script, /createMediaElementSource/, 'no Web Audio MediaElement routing (CORS-safe)');
  assert.match(script, /assets\/mainmenu\.mp3/);

  // Script order constraints in index.html stay intact.
  const audioAt = html.indexOf('src="js/audio.js"');
  const musicAt = html.indexOf('src="js/music.js');
  const uiAt = html.indexOf('src="js/ui-input.js"');
  assert.ok(audioAt > 0 && musicAt > audioAt && uiAt > musicAt, 'audio.js → music.js → ui-input.js order');
  assert.ok(html.includes('src="js/historical-facts.js"'), 'historical-facts.js exact tag kept');
  assert.ok(/src="js\/daily-riddles\.js"/.test(html), 'daily-riddles.js exact tag kept');
  assert.match(html, /src="js\/music\.js\?v=[^"]+"/, 'music.js carries a cache-busting query');

  // Settings modal exposes a live music switch (not the old "coming soon" row).
  const start = html.indexOf('id="settingsModal"');
  const end = html.indexOf('id="piggyModal"');
  const modal = html.slice(start, end);
  assert.match(modal, /id="setMusicSwitch"[^>]*role="switch"[^>]*aria-checked="true"/);
  assert.doesNotMatch(modal.slice(modal.indexOf('icoMusic'), modal.indexOf('id="setMusicSwitch"')), /به‌زودی/);
});

/* ── 2. Entering the Main Menu: fade-in ────────────────────────────────── */

test('entering the Main Menu creates one looping HTMLAudioElement and fades 0 → 0.42 over ~750ms', async () => {
  const g = game();
  assert.equal(g.instances.length, 0, 'no Audio element exists before the menu is entered');

  g.run("MusicController.setScene('menu')");
  await g.flush();

  assert.equal(g.instances.length, 1, 'exactly one Audio instance is created');
  const audio = g.audio();
  assert.equal(audio.src, 'assets/mainmenu.mp3');
  assert.equal(audio.loop, true, 'loop = true');
  assert.equal(audio.preload, 'auto', 'preload = auto');
  assert.equal(audio.paused, false, 'playback started');

  let state = debug(g);
  assert.equal(state.scene, 'menu');
  assert.equal(state.enabled, true);
  assert.equal(state.playing, true);
  assert.equal(state.volume, 0, 'ramp starts from silence (no abrupt cut)');
  assert.equal(state.fading, true);
  assert.equal(state.fadeKind, 'in');
  assert.ok(g.pendingFrames() > 0, 'fade is driven by requestAnimationFrame');

  g.advance(368); // 23 frames
  const mid = debug(g);
  assert.ok(mid.volume > 0.17 && mid.volume < 0.25, `about halfway at ~375ms (got ${mid.volume})`);

  g.advance(400);
  state = debug(g);
  assert.ok(Math.abs(state.volume - 0.42) < 1e-6, 'reaches the 0.42 target');
  assert.equal(state.fading, false, 'fade completes and releases its frame');
  assert.equal(state.playing, true);
  assert.equal(g.pendingFrames(), 0, 'no idle animation frames remain');

  // Re-entering the menu while already there never spawns a second instance.
  g.run("MusicController.setScene('menu')");
  await g.flush();
  g.advance(800);
  assert.equal(g.instances.length, 1, 'still a single Audio instance');
  assert.ok(Math.abs(g.audio().volume - 0.42) < 1e-6);
});

/* ── 3. Entering a level: fade-out → pause → reset ─────────────────────── */

test('Play button / stage entry fades menu music out over ~500ms, then pauses and rewinds it', async () => {
  const g = game();
  g.run('bindMenuEvents(); MusicController.setScene(\'menu\');');
  await g.flush();
  g.advance(800);
  assert.ok(Math.abs(g.audio().volume - 0.42) < 1e-6);

  // Real click on the gold Play CTA → showScreen('game') → gameplay scene.
  g.elements.get('playCtaBtn').click();
  assert.equal(g.run('activeScreen'), 'game');
  assert.equal(g.run('MusicController.getScene()'), 'gameplay');

  g.advance(240);
  let state = debug(g);
  assert.equal(state.playing, true, 'still fading, not cut abruptly');
  assert.ok(state.volume > 0.1 && state.volume < 0.34, `mid fade-out volume (got ${state.volume})`);
  assert.equal(state.fadeKind, 'out');

  g.advance(272);
  state = debug(g);
  assert.equal(state.playing, false, 'paused once the fade completes');
  assert.equal(state.paused, true);
  assert.equal(state.volume, 0, 'volume fully zero');
  assert.equal(g.audio().currentTime, 0, 'track rewound cleanly');
  assert.equal(state.fading, false);
  assert.equal(g.pendingFrames(), 0, 'fade animation frame cleaned up');

  // Stays silent while in gameplay.
  g.advance(2000);
  assert.equal(g.audio().paused, true);
  assert.equal(g.audio().volume, 0);
});

test('Daily Challenge entry (royalStartDailyChallenge → showScreen) also fades out and stops menu music', async () => {
  const g = game();
  g.run(`
    goldenRestoreOrCreate = () => {};
    goldenInstallBoard = () => {};
    goldenUpdateDailyHud = () => {};
    goldenFirstUnsolvedIndex = () => 0;
    goldenTargetWordsFor = () => ['کتاب', 'آبشار', 'کوه'];
    vaultActivate = () => {};
    vaultShowLoot = () => {};
    royalStartHeaderCountdown = () => {};
    royalStopDailyCountdown = () => {};
    royalStopResultCountdown = () => {};
    showToast = () => {};
    MusicController.setScene('menu');
  `);
  await g.flush();
  g.advance(800);
  assert.ok(Math.abs(g.audio().volume - 0.42) < 1e-6);

  g.run('royalStartDailyChallenge()');
  assert.equal(g.run('activeScreen'), 'game');
  assert.equal(g.run('MusicController.getScene()'), 'gameplay');

  g.advance(512);
  const state = debug(g);
  assert.equal(state.playing, false, 'menu music stopped on Daily Challenge entry');
  assert.equal(state.paused, true);
  assert.equal(state.volume, 0);
  assert.equal(g.audio().currentTime, 0);
});

/* ── 4. Returning to the Main Menu: fade back in ───────────────────────── */

test('returning Home restarts mainmenu.mp3 from the top and fades it back in over ~750ms', async () => {
  const g = game();
  g.run("MusicController.setScene('menu')");
  await g.flush();
  g.advance(800);

  g.run("showScreen('game')");
  g.advance(512);
  assert.equal(g.audio().paused, true);
  const playsBefore = g.audio().playCalls;

  g.run("showScreen('menu')");
  await g.flush();
  assert.equal(g.run('MusicController.getScene()'), 'menu');
  assert.equal(g.audio().playCalls, playsBefore + 1, 'playback restarted');
  assert.equal(g.audio().paused, false);
  assert.equal(debug(g).volume, 0, 'fades in from silence');
  assert.equal(g.instances.length, 1, 'same single Audio instance reused');

  g.advance(384);
  const mid = debug(g);
  assert.ok(mid.volume > 0.17 && mid.volume < 0.25, `halfway up at ~384ms (got ${mid.volume})`);
  g.advance(384);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6, 'back at the 0.42 target');
});

test('returning to the menu mid-fade-out ramps back up from the current volume (no jump)', async () => {
  const g = game();
  g.run("MusicController.setScene('menu')");
  await g.flush();
  g.advance(800);

  g.run("showScreen('game')");
  g.advance(240);
  const volumeAtReturn = debug(g).volume;
  assert.ok(volumeAtReturn > 0.05 && volumeAtReturn < 0.36);

  g.run("showScreen('menu')");
  await g.flush();
  const resumed = debug(g);
  assert.equal(resumed.playing, true);
  assert.ok(Math.abs(resumed.volume - volumeAtReturn) < 0.03, 'continues from current volume');
  assert.equal(resumed.fadeKind, 'in');

  g.advance(760);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6);
  assert.equal(g.instances.length, 1);
  assert.ok(g.audio().currentTime >= 0, 'single track kept playing');
});

/* ── 5. Music toggle + persistence ─────────────────────────────────────── */

test('toggling music OFF fades out (~250ms) and pauses; toggling ON resumes only on the Main Menu', async () => {
  const g = game();
  g.run('bindMenuEvents(); MusicController.setScene(\'menu\');');
  await g.flush();
  g.advance(800);

  // OFF while on the menu → 250ms fade, then paused; settings switch syncs.
  g.run('setMusicEnabled(false)');
  assert.equal(g.run('state.musicOn'), false);
  assert.equal(g.elements.get('setMusicSwitch').classList.contains('is-on'), false);
  assert.equal(g.elements.get('setMusicSwitch').getAttribute('aria-checked'), 'false');
  g.advance(128);
  assert.equal(debug(g).playing, true, 'short 250ms fade before stopping');
  assert.ok(debug(g).volume > 0.1 && debug(g).volume < 0.34);
  g.advance(144);
  assert.equal(debug(g).playing, false, 'paused after ~250ms');
  assert.equal(g.audio().volume, 0);
  const playsAfterOff = g.audio().playCalls;
  g.advance(1500);
  assert.equal(g.audio().playCalls, playsAfterOff, 'stays off while muted');
  assert.equal(g.audio().paused, true);

  // ON while still on the menu → smooth fade back in.
  g.run('setMusicEnabled(true)');
  assert.equal(g.run('state.musicOn'), true);
  assert.equal(g.elements.get('setMusicSwitch').classList.contains('is-on'), true);
  await g.flush();
  assert.equal(g.audio().paused, false);
  assert.equal(debug(g).volume, 0);
  g.advance(768);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6);

  // ON inside a gameplay level does nothing.
  g.run("showScreen('game')");
  g.advance(512);
  const playsInGame = g.audio().playCalls;
  g.run('setMusicEnabled(false); setMusicEnabled(true);');
  await g.flush();
  g.advance(900);
  assert.equal(g.audio().playCalls, playsInGame, 'no playback attempt while inside a level');
  assert.equal(g.audio().paused, true);
  assert.equal(g.run('state.musicOn'), true);

  // Back on the menu, the (still enabled) music starts again.
  g.run("showScreen('menu')");
  await g.flush();
  g.advance(768);
  assert.equal(debug(g).playing, true);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6);

  // The settings switch click handler toggles + persists.
  g.elements.get('setMusicSwitch').click();
  assert.equal(g.run('state.musicOn'), false);
  g.tick(400);
  assert.equal(g.saved().musicOn, false);
  g.elements.get('setMusicSwitch').click();
  assert.equal(g.run('state.musicOn'), true);
  g.tick(400);
  assert.equal(g.saved().musicOn, true);
});

test('musicOn persists through loadSave and defaults to ON for legacy saves', () => {
  const g = game();
  assert.equal(g.run('state.musicOn'), true, 'music defaults to on');
  g.run('setMusicEnabled(false);');
  g.tick(400);
  assert.equal(g.saved().musicOn, false, 'musicOn is written to localStorage');
  assert.equal(g.saved().v, 5, 'save schema version unchanged');

  const reloaded = game({ saved: g.saved() });
  assert.equal(reloaded.run('state.musicOn'), false, 'musicOn reloads from save');

  const legacy = game({ saved: { level: 3, coins: 100 } });
  assert.equal(legacy.run('state.musicOn'), true, 'legacy saves keep music enabled');

  const legacyOff = game({ saved: { level: 3, coins: 100, soundOn: false } });
  assert.equal(legacyOff.run('state.musicOn'), true, 'SFX toggle does not silently disable music');
});

/* ── 6. Background / tab switch protection ─────────────────────────────── */

test('visibilitychange pauses immediately on hide and resumes only on the Main Menu when music is enabled', async () => {
  const g = game();
  g.run("MusicController.setScene('menu')");
  await g.flush();
  g.advance(800);
  assert.equal(debug(g).playing, true);

  // Hide: immediate pause (no background playback, no fade wait).
  const pausesBefore = g.audio().pauseCalls;
  g.setHidden(true);
  assert.equal(g.audio().paused, true, 'paused immediately when hidden');
  assert.equal(g.audio().pauseCalls, pausesBefore + 1);

  // Visible again on the menu: smooth fade-in from silence.
  g.setHidden(false);
  await g.flush();
  assert.equal(g.audio().paused, false, 'resumes when returning to the menu');
  assert.equal(debug(g).volume, 0, 'fades back in from 0');
  g.advance(768);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6);

  // Hidden → visible while inside a level: stays silent.
  g.run("showScreen('game')");
  g.advance(512);
  const playsInGame = g.audio().playCalls;
  g.setHidden(true);
  g.setHidden(false);
  await g.flush();
  g.advance(900);
  assert.equal(g.audio().paused, true, 'no menu music resumed from inside gameplay');
  assert.equal(g.audio().playCalls, playsInGame);

  // Hidden → visible on the menu with music OFF: stays silent.
  g.run("showScreen('menu')");
  await g.flush();
  g.advance(800);
  g.run('setMusicEnabled(false)');
  g.advance(300);
  assert.equal(g.audio().paused, true);
  g.setHidden(true);
  g.setHidden(false);
  await g.flush();
  g.advance(900);
  assert.equal(g.audio().paused, true, 'muted music never resumes on foreground');
  assert.equal(g.audio().volume, 0);

  // pagehide also pauses immediately.
  g.run('setMusicEnabled(true)');
  await g.flush();
  g.advance(800);
  assert.equal(debug(g).playing, true);
  g.pageHide();
  assert.equal(g.audio().paused, true, 'pagehide pauses music immediately');
});

/* ── 7. First-gesture autoplay unlock ──────────────────────────────────── */

test('blocked autoplay is caught silently; the first gesture starts music only if still on the Main Menu', async () => {
  // (a) Player's first tap launches a level → menu music must never start.
  const g = game({ playMode: 'block' });
  g.run("MusicController.setScene('menu')");
  await g.flush();
  let state = debug(g);
  assert.equal(state.playing, false, 'autoplay rejection leaves music paused');
  assert.equal(state.unlockArmed, true, 'one-time gesture unlock armed');
  assert.equal(g.instances.length, 1);
  assert.equal(g.audio().playCalls, 1);
  assert.equal(g.run('state.musicOn'), true, 'music preference untouched by autoplay block');

  g.setPlayMode('allow');
  g.run("showScreen('game')");   // first tap = Play / stage entry
  state = debug(g);
  assert.equal(state.scene, 'gameplay');
  assert.equal(state.unlockArmed, false, 'pending unlock disarmed on level entry');
  for (const type of ['pointerdown', 'touchstart', 'click', 'keydown']) {
    g.gesture(type, null);
  }
  await g.flush();
  g.advance(900);
  assert.equal(g.audio().playCalls, 1, 'first gesture never starts menu music in gameplay');
  assert.equal(g.audio().paused, true);

  // (b) First tap is on the Main Menu (not a stage launcher) → music unlocks & fades in.
  const h = game({ playMode: 'block' });
  h.run("MusicController.setScene('menu')");
  await h.flush();
  assert.equal(debug(h).unlockArmed, true);
  assert.equal(h.audio().playCalls, 1);
  h.setPlayMode('allow');
  h.gesture('pointerdown', null);
  await h.flush();
  assert.equal(h.audio().playCalls, 2, 'gesture on the Main Menu starts playback');
  assert.equal(h.audio().paused, false);
  assert.equal(debug(h).unlockArmed, false, 'unlock listener is one-time');
  h.advance(768);
  assert.ok(Math.abs(debug(h).volume - 0.42) < 1e-6);
  h.gesture('pointerdown', null);
  await h.flush();
  assert.equal(h.audio().playCalls, 2, 'subsequent gestures do not restart playback');

  // (c) First tap lands on the Play CTA itself (pointerdown precedes click): skipped.
  const k = game({ playMode: 'block' });
  k.run("MusicController.setScene('menu')");
  await k.flush();
  k.setPlayMode('allow');
  const playTarget = { closest: selector => (String(selector).includes('#playCtaBtn') ? {} : null) };
  k.gesture('pointerdown', playTarget);
  await k.flush();
  assert.equal(k.audio().playCalls, 1, 'tap on a stage-launch control does not start menu music');
  assert.equal(k.audio().paused, true);

  // (d) Defensive: even if the scene still says menu, a non-menu activeScreen blocks it.
  const m = game({ playMode: 'block' });
  m.run("MusicController.setScene('menu')");
  await m.flush();
  m.setPlayMode('allow');
  m.run("activeScreen = 'game'");
  m.gesture('click', null);
  await m.flush();
  assert.equal(m.audio().playCalls, 1, 'unlock requires activeScreen === menu');
});

/* ── 8. Rapid switching + stale play() resolution ──────────────────────── */

test('rapid menu ↔ level switching cancels stale ramps, never fights and keeps one Audio instance', async () => {
  const g = game();
  g.run("MusicController.setScene('menu')");
  await g.flush();

  g.advance(96);
  assert.equal(debug(g).fading, true);
  g.run("showScreen('game')");      // cancels fade-in, starts fade-out
  g.advance(96);
  g.run("showScreen('menu')");      // cancels fade-out, ramps back up
  await g.flush();
  g.advance(64);
  g.run("showScreen('game')");      // cancels ramp-up again
  g.advance(600);
  let state = debug(g);
  assert.equal(state.playing, false, 'final state is fully stopped in gameplay');
  assert.equal(state.volume, 0);
  assert.equal(state.fading, false);
  assert.ok(g.rafCancels() > 0, 'cancelAnimationFrame was used to drop superseded ramps');
  assert.equal(g.pendingFrames(), 0, 'no orphaned animation frames');

  g.run("showScreen('menu')");
  await g.flush();
  let maxVolume = 0;
  for (let i = 0; i < 60; i++) {
    g.frame(16);
    maxVolume = Math.max(maxVolume, debug(g).volume);
  }
  state = debug(g);
  assert.equal(g.instances.length, 1, 'only one Audio instance ever exists');
  assert.ok(maxVolume <= 0.42 + 1e-6, 'volume never overshoots the 0.42 target');
  assert.ok(Math.abs(state.volume - 0.42) < 1e-6, 'settles exactly at the target');
  assert.equal(state.playing, true);
});

test('a play() that resolves after the player already left the menu is silenced immediately', async () => {
  const g = game({ deferPlay: true });
  g.run("MusicController.setScene('menu')");
  await g.flush();
  assert.equal(g.deferredPlays.length, 1, 'play() is pending');
  assert.equal(g.audio().paused, true);

  // Player enters a level before the browser resolves play().
  g.run("showScreen('game')");
  assert.equal(debug(g).scene, 'gameplay');
  g.deferredPlays[0].resolve();
  await g.flush();
  const state = debug(g);
  assert.equal(state.playing, false, 'late-resolving playback is paused at once');
  assert.equal(state.volume, 0, 'and stays silent (volume 0)');
  assert.equal(g.audio().paused, true);
  assert.equal(state.fading, false, 'no fade-in runs for the stale attempt');
  g.advance(800);
  assert.equal(g.audio().paused, true, 'still paused well after the stale resolution');
});

/* ── 9. Graceful failure for missing / undecodable assets ──────────────── */

test('missing audio file fails quietly without throwing, arming unlock or looping retries', async () => {
  const g = game({ playMode: 'missing' });
  g.run("MusicController.setScene('menu')");
  await g.flush();
  let state = debug(g);
  assert.equal(state.playing, false);
  assert.equal(state.unavailable, true, 'track marked unavailable after NotSupportedError');
  assert.equal(state.unlockArmed, false, 'autoplay unlock is not armed for a broken asset');
  const calls = g.audio().playCalls;

  g.run("MusicController.setScene('menu')");
  await g.flush();
  g.gesture('pointerdown', null);
  await g.flush();
  assert.equal(g.audio().playCalls, calls, 'no retry loop for a broken asset');
  assert.equal(g.audio().paused, true);

  // An error event on the element also degrades gracefully.
  g.audio().emit('error', {});
  assert.equal(debug(g).unavailable, true);
});
