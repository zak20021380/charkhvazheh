// Stage-completion victory music (assets/victory.mp3 via MusicController) —
// asset wiring, clean 0-start with ~90ms fade-in, mute obedience, 280ms
// fade-out exits with zero leak on rapid transitions, and tab-hide / ad-pause
// safety. Runs the real page scripts in a Node VM (no browser, no Chrome).
// Run with: node --test tests/victory-audio.test.cjs
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { html, words, script, ROOT } = require('./load-game.cjs');

const VICTORY_SRC = 'assets/victory.mp3';
const MENU_SRC = 'assets/mainmenu.mp3';

// ── DOM + HTMLAudioElement harness (mirrors tests/menu-music.test.cjs) ───────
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
  const failSrc = opts.failSrc || '';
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
      this.duration = 12;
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
      if (failSrc && this.src === failSrc) {
        const error = new Error('no supported sources');
        error.name = 'NotSupportedError';
        return Promise.reject(error);
      }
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
  run(`state.soundOn = false; loadSave(); buildMapNodes();
    applyGoalSlotLayout = () => {}; fitBoardFrame = () => {}; resizeCanvas = () => {};
    invalidateFeedbackGeometry = () => {}; positionToastLayer = () => {}; positionFeedbackZones = () => {};
    wakeBoardLoop = () => {}; updateComboUI = () => {}; syncTutorial = () => {};
    clearHintUI = () => {}; clearBonusWordFlights = () => {}; exitPracticeMode = () => false;
    onExitDailyMode = () => {}; syncMenuHUD = () => {}; loadLevel = () => {}; updateHUD = () => {};`);
  return {
    run, sandbox, elements, instances, deferredPlays,
    json: code => JSON.parse(JSON.stringify(run(code))),
    saved: () => JSON.parse(storage.get('charkhvazheh_cache')),
    audio: src => {
      const list = src ? instances.filter(a => a.src === src) : instances;
      return list[list.length - 1];
    },
    count: src => instances.filter(a => a.src === src).length,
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
const victoryState = g => debug(g).victory;

function enterStage(g) {
  g.run("showScreen('game')");
}

function openVictoryModal(g, level = 3) {
  g.run(`pendingVictory = { level: ${level}, reward: 18, vipBoost: false, isMilestone: false,
    solved: 3, total: 3, bonus: 0, score: 120 };
    pendingVictoryAssistance = 0; openVictoryModal();`);
}

function stageCheckStubs(g) {
  g.run(`
    showScreen('game');
    state.level = 3; state.mode = 'IDLE'; state.targetWords = ['کوه'];
    state.foundTargets = new Set(['کوه']); state.stageBonusWords = [];
    state.levelScore = 40; state.practiceLevel = null;
    slotRevealQueue = 0;
    allTargetsFound = () => true;
    getLevelConfig = () => ({ reward: 15 });
    getVipStageCoins = n => n;
    pulseStageClearCard = () => {};
    getBoardLayout = () => ({ W: 100, H: 100 });
    boardToViewport = () => ({ x: 10, y: 10 });
    fxConfetti = () => {};
    triggerHaptic = () => {};
    scheduleVictoryFinale = () => {};
    SFX.victoryFanfare = () => { window.__fanfare++; };
    window.__fanfare = 0;`);
}

/* ── 1. Asset + wiring ─────────────────────────────────────────────────── */

test('victory.mp3 asset, MusicController victory constants, and cache-busted script wiring', () => {
  const assetPath = path.join(ROOT, 'assets', 'victory.mp3');
  assert.ok(fs.existsSync(assetPath), 'assets/victory.mp3 exists in the repo');
  assert.ok(fs.statSync(assetPath).size > 1024, 'victory.mp3 is a real audio asset');

  const g = game();
  assert.equal(g.run('MusicController.VICTORY_TRACK_SRC'), VICTORY_SRC);
  assert.equal(g.run('MusicController.VICTORY_VOLUME'), 0.5);
  assert.equal(g.run('MusicController.VICTORY_FADE_IN_MS'), 90);
  assert.equal(g.run('MusicController.VICTORY_FADE_OUT_MS'), 280);
  assert.equal(g.run('MusicController.TRACKS.victory.loop'), false, 'one-shot sting (loop = false)');
  assert.equal(g.run('MusicController.SCENE_TRACKS.victory'), 'victory');
  assert.match(script, /assets\/victory\.mp3/);

  // Script order and cache-busting in index.html.
  const audioAt = html.indexOf('src="js/audio.js?v=20261231-victoryaudio"');
  const musicAt = html.indexOf('src="js/music.js?v=20261231-victoryaudio"');
  const uiAt = html.indexOf('src="js/ui-input.js"');
  assert.ok(audioAt > 0 && musicAt > audioAt && uiAt > musicAt, 'audio.js → music.js → ui-input.js order');
  assert.ok(html.includes('src="js/audio.js?v=20261231-victoryaudio"'), 'audio.js carries the victory cache-bust');
  assert.ok(html.includes('src="js/music.js?v=20261231-victoryaudio"'), 'music.js carries the victory cache-bust');
  assert.ok(html.includes('src="js/ui-input.js"'), 'ui-input.js tag stays literal');
  assert.ok(html.includes('src="js/historical-facts.js"'), 'historical-facts.js tag stays literal');
  assert.ok(html.includes('src="js/daily-riddles.js"'), 'daily-riddles.js tag stays literal');

  // UI lifecycle hooks + daily win hook exist.
  const uiJs = fs.readFileSync(path.join(ROOT, 'js', 'ui-input.js'), 'utf8');
  const dailyJs = fs.readFileSync(path.join(ROOT, 'js', 'daily-leaderboard.js'), 'utf8');
  assert.match(uiJs, /openVictoryModal\(\)[\s\S]*?startVictoryMusic\(/);
  assert.match(uiJs, /function startNextLevel\(\)\s*\{[\s\S]*?stopVictoryMusic\(280\)/);
  assert.match(uiJs, /if \(!victoryMusicWillPlay\(\)\)/);
  assert.match(dailyJs, /openModalById\('dailyRecordModal'\)[\s\S]*?startVictoryMusic\(/);
});

/* ── 2. Preload + clean start from currentTime = 0 at modal open ────────── */

test('victory.mp3 preloads with preload=auto/loop=false and starts from currentTime 0 with ~90ms ramp-in when the modal opens', async () => {
  const g = game();
  enterStage(g);
  assert.equal(g.count(VICTORY_SRC), 0, 'victory audio is lazy (not created on menu / stage entry)');

  // Preload (called during the stage-clear finale pause): element ready, silent.
  assert.equal(g.run('MusicController.preloadVictory()'), true);
  assert.equal(g.run('MusicController.preloadVictory()'), true, 'preload is idempotent');
  assert.equal(g.count(VICTORY_SRC), 1, 'exactly one victory Audio element');
  const audio = g.audio(VICTORY_SRC);
  assert.equal(audio.src, VICTORY_SRC);
  assert.equal(audio.loop, false, 'loop = false');
  assert.equal(audio.preload, 'auto', 'preload = auto');
  assert.equal(audio.playsInline, true);
  assert.equal(audio.paused, true, 'preload never starts playback');
  assert.equal(audio.volume, 0);
  const playsBefore = audio.playCalls;

  // Simulate a stale position from an earlier playback: modal open must rewind to 0.
  audio.currentTime = 5.4;
  openVictoryModal(g, 3);
  await g.flush();

  assert.equal(g.count(VICTORY_SRC), 1, 'modal reuses the preloaded element');
  assert.equal(audio.playCalls, playsBefore + 1, 'play() invoked once');
  assert.equal(audio.currentTime, 0, 'starts from currentTime = 0');
  assert.equal(audio.paused, false, 'playing');
  assert.equal(audio.volume, 0, 'ramp starts from silence (no click/pop)');
  let state = victoryState(g);
  assert.equal(state.playing, true);
  assert.equal(state.fading, true);
  assert.equal(state.fadeKind, 'in');
  assert.equal(state.requested, true);
  assert.equal(state.active, true);
  assert.equal(debug(g).scene, 'victory');
  assert.ok(g.pendingFrames() > 0, 'fade is driven by requestAnimationFrame');

  g.advance(48); // 3 frames
  const mid = victoryState(g);
  assert.ok(mid.volume > 0.2 && mid.volume < 0.33, `about halfway at ~48ms (got ${mid.volume})`);

  g.advance(48);
  state = victoryState(g);
  assert.ok(Math.abs(state.volume - 0.5) < 1e-6, 'reaches the balanced 0.5 target');
  assert.equal(state.fading, false, 'fade completes and releases its frame');
  assert.equal(state.playing, true);
  assert.equal(g.pendingFrames(), 0, 'no idle animation frames remain');

  // Re-triggering playVictory() restarts cleanly from 0 again (rapid re-open).
  audio.currentTime = 7.7;
  g.run('MusicController.playVictory()');
  await g.flush();
  assert.equal(audio.currentTime, 0, 'playVictory resets currentTime to 0');
  assert.equal(audio.paused, false);
  assert.equal(victoryState(g).volume, 0, 'restarts the 90ms ramp from 0');
  g.advance(96);
  assert.ok(Math.abs(victoryState(g).volume - 0.5) < 1e-6);
});

/* ── 3. Synth fanfare is only a fallback ───────────────────────────────── */

test('synthesized victory fanfare is suppressed when music is on and kept only as fallback when muted/unavailable', async () => {
  const g = game();
  stageCheckStubs(g);
  g.run('checkLevelCompletion()');
  assert.equal(g.run('window.__fanfare'), 0, 'no competing synth melody when victory.mp3 is available');
  assert.equal(g.count(VICTORY_SRC), 1, 'victory sting preloaded during the finale pause');
  assert.equal(g.audio(VICTORY_SRC).paused, true, 'preload stays silent until the modal opens');
  assert.equal(g.audio(VICTORY_SRC).loop, false);
  assert.equal(g.audio(VICTORY_SRC).preload, 'auto');

  // Muting music → the short synth fanfare is the fallback at completion.
  g.run(`setMusicEnabled(false);
    state.mode = 'IDLE'; pendingVictory = null; state.foundTargets = new Set(['کوه']);
    checkLevelCompletion();`);
  assert.equal(g.run('window.__fanfare'), 1, 'synth fanfare plays as fallback when music is off');

  // Opening the modal while muted must not double the fanfare or start audio.
  const playsBefore = g.audio(VICTORY_SRC).playCalls;
  g.run(`pendingVictory = { level: 4, reward: 15, vipBoost: false, isMilestone: false,
    solved: 1, total: 1, bonus: 0, score: 10 }; pendingVictoryAssistance = 0; openVictoryModal();`);
  await g.flush();
  assert.equal(g.run('window.__fanfare'), 1, 'no second fanfare when the muted modal opens');
  assert.equal(g.audio(VICTORY_SRC).playCalls, playsBefore, 'muted modal never starts victory.mp3');
  assert.equal(g.audio(VICTORY_SRC).paused, true);

  // Broken asset discovered during preload → fanfare fallback at modal open.
  const h = game();
  stageCheckStubs(h);
  h.run('checkLevelCompletion()');
  assert.equal(h.run('window.__fanfare'), 0);
  h.audio(VICTORY_SRC).emit('error', {});
  assert.equal(h.run('MusicController.getDebugState().victory.unavailable'), true);
  h.run(`pendingVictory = { level: 4, reward: 15, vipBoost: false, isMilestone: false,
    solved: 1, total: 1, bonus: 0, score: 10 }; pendingVictoryAssistance = 0; openVictoryModal();`);
  await h.flush();
  assert.equal(h.run('window.__fanfare'), 1, 'synth fanfare covers an unavailable victory asset');
  assert.equal(victoryState(h).playing, false, 'broken asset fails quietly');
});

/* ── 4. Music mute obedience ───────────────────────────────────────────── */

test('music toggle OFF prevents victory playback, and muting mid-modal fades it out; unmute resumes unless finished', async () => {
  // (a) Muted before the modal opens → never starts, even if unmuted later.
  const g = game();
  enterStage(g);
  g.run('setMusicEnabled(false)');
  openVictoryModal(g, 2);
  await g.flush();
  assert.equal(g.count(VICTORY_SRC), 0, 'muted modal does not even create/start the sting');
  assert.equal(victoryState(g).playing, false);
  assert.equal(victoryState(g).requested, false);
  g.run('setMusicEnabled(true)');
  await g.flush();
  g.advance(200);
  assert.equal(victoryState(g).playing, false, 'unmuting after a muted open never starts a stale sting');
  assert.equal(g.count(VICTORY_SRC), 0);

  // (b) Muting while the sting is playing → 250ms fade-out, pause, rewind.
  const h = game();
  enterStage(h);
  openVictoryModal(h, 3);
  await h.flush();
  h.advance(120);
  assert.ok(Math.abs(victoryState(h).volume - 0.5) < 1e-6);
  const audio = h.audio(VICTORY_SRC);
  audio.currentTime = 2.4;
  h.run('setMusicEnabled(false)');
  let state = victoryState(h);
  assert.equal(state.fading, true);
  assert.equal(state.fadeKind, 'out');
  assert.equal(state.playing, true, 'short smooth fade before stopping');
  h.advance(128);
  state = victoryState(h);
  assert.equal(state.playing, true, 'still fading at ~128ms');
  assert.ok(state.volume > 0.1 && state.volume < 0.4, `mid fade-out volume (got ${state.volume})`);
  h.advance(144);
  state = victoryState(h);
  assert.equal(state.playing, false, 'paused after the ~250ms mute fade');
  assert.equal(audio.paused, true);
  assert.equal(audio.volume, 0, 'volume fully zero');
  assert.equal(audio.currentTime, 0, 'rewound cleanly');
  assert.equal(state.fading, false);
  const playsMuted = audio.playCalls;
  h.advance(600);
  assert.equal(audio.playCalls, playsMuted, 'stays silent while muted');
  assert.equal(audio.paused, true);

  // Unmuting while the modal is still open resumes the sting cleanly.
  h.run('setMusicEnabled(true)');
  await h.flush();
  assert.equal(audio.playCalls, playsMuted + 1, 'unmute resumes while victory modal is open');
  assert.equal(audio.paused, false);
  assert.equal(audio.volume, 0, 'ramps in from silence');
  h.advance(96);
  assert.ok(Math.abs(victoryState(h).volume - 0.5) < 1e-6);

  // (c) A finished sting never restarts after a mute toggle.
  const k = game();
  enterStage(k);
  openVictoryModal(k, 3);
  await k.flush();
  k.advance(120);
  const doneAudio = k.audio(VICTORY_SRC);
  doneAudio.currentTime = doneAudio.duration;
  doneAudio.paused = true;
  doneAudio.emit('ended', {});
  assert.equal(victoryState(k).completed, true);
  const playsDone = doneAudio.playCalls;
  k.run('setMusicEnabled(false); setMusicEnabled(true);');
  await k.flush();
  k.advance(300);
  assert.equal(doneAudio.playCalls, playsDone, 'finished sting is not replayed on unmute');
  assert.equal(doneAudio.paused, true);
});

/* ── 5. Clean fade-out exits: Next Stage / Menu / rapid clicks / stale play ─ */

test('Next Stage fades victory.mp3 out over ~280ms, pauses, rewinds, and stays silent in the next stage', async () => {
  const g = game();
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  g.advance(120);
  const audio = g.audio(VICTORY_SRC);
  audio.currentTime = 3.2;
  assert.ok(Math.abs(victoryState(g).volume - 0.5) < 1e-6);

  g.run('startNextLevel()');
  assert.equal(g.elements.get('victoryModal').classList.contains('is-open'), false, 'modal closed');
  assert.equal(g.run('MusicController.getScene()'), 'gameplay');
  let state = victoryState(g);
  assert.equal(state.playing, true, 'still fading, not cut abruptly');
  assert.equal(state.fadeKind, 'out');
  assert.ok(state.volume > 0.45 && state.volume <= 0.5, `fade-out begins from the current level (got ${state.volume})`);

  g.advance(144);
  state = victoryState(g);
  assert.equal(state.playing, true, 'mid fade-out at ~144ms');
  assert.ok(state.volume > 0.05 && state.volume < 0.35, `mid fade-out volume (got ${state.volume})`);

  g.advance(144); // 288ms total > 280ms
  state = victoryState(g);
  assert.equal(state.playing, false, 'paused once the fade completes');
  assert.equal(audio.paused, true);
  assert.equal(state.volume, 0, 'volume fully zero');
  assert.equal(audio.currentTime, 0, 'rewound to 0');
  assert.equal(state.fading, false);
  assert.equal(state.requested, false);
  assert.equal(g.pendingFrames(), 0, 'fade animation frame cleaned up');

  const playsAfterStop = audio.playCalls;
  g.advance(2000);
  assert.equal(audio.playCalls, playsAfterStop, 'never leaks into the next stage');
  assert.equal(audio.paused, true);
  assert.equal(audio.volume, 0);
});

test('returning to the Main Menu fades victory out (~280ms) while crossfading mainmenu.mp3 back in', async () => {
  const g = game();
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  g.advance(120);
  const victory = g.audio(VICTORY_SRC);
  victory.currentTime = 2.5;

  g.run("showScreen('menu')");
  await g.flush();
  assert.equal(g.run('MusicController.getScene()'), 'menu');
  assert.equal(g.count(MENU_SRC), 1, 'menu track created for the crossfade');
  const menu = g.audio(MENU_SRC);
  assert.equal(menu.paused, false, 'menu music starts');
  assert.equal(menu.volume, 0, 'menu fades in from silence');
  let state = victoryState(g);
  assert.equal(state.playing, true, 'victory still fading out');
  assert.equal(state.fadeKind, 'out');
  assert.equal(debug(g).fadeKind, 'in');

  g.advance(144);
  assert.equal(victoryState(g).playing, true, 'victory still fading at ~144ms');
  const menuMid = debug(g).volume;
  assert.ok(menuMid > 0.04 && menuMid < 0.14, `menu fading in (got ${menuMid})`);

  g.advance(144); // 288ms: victory fade done, menu still rising
  state = victoryState(g);
  assert.equal(state.playing, false, 'victory paused after ~280ms');
  assert.equal(state.volume, 0);
  assert.equal(victory.currentTime, 0, 'victory rewound to 0');
  assert.equal(victory.paused, true);
  assert.equal(menu.paused, false, 'menu keeps playing');

  g.advance(600);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6, 'menu reaches its 0.42 target');
  assert.equal(victory.paused, true, 'victory stays silent on the menu');
  assert.equal(g.count(VICTORY_SRC), 1);
  assert.equal(g.count(MENU_SRC), 1);
  assert.equal(g.pendingFrames(), 0);
});

test('rapid Next Stage / reopen / menu clicks cancel stale ramps and never leak victory audio', async () => {
  const g = game();
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  g.advance(48); // mid fade-in

  // Tap Next Stage, immediately win again, then double-tap Next Stage.
  g.run('startNextLevel()');
  openVictoryModal(g, 4);
  await g.flush();
  g.advance(32);
  g.run('startNextLevel(); startNextLevel();');
  g.advance(400);

  const audio = g.audio(VICTORY_SRC);
  let state = victoryState(g);
  assert.equal(g.count(VICTORY_SRC), 1, 'one Audio element reused across rapid transitions');
  assert.equal(state.playing, false, 'fully stopped after rapid clicks');
  assert.equal(state.volume, 0);
  assert.equal(audio.currentTime, 0, 'rewound to 0');
  assert.equal(state.fading, false);
  assert.equal(g.pendingFrames(), 0, 'no orphaned animation frames');
  const playsAfter = audio.playCalls;
  g.advance(1200);
  assert.equal(audio.playCalls, playsAfter, 'no delayed restart after rapid clicks');
  assert.equal(audio.paused, true);

  // Reopen then jump to menu mid-fade: victory fades out, menu takes over.
  openVictoryModal(g, 5);
  await g.flush();
  g.advance(48);
  g.run("showScreen('menu')");
  await g.flush();
  g.advance(320);
  assert.equal(victoryState(g).playing, false, 'victory stopped after returning to menu');
  assert.equal(audio.volume, 0);
  assert.equal(audio.currentTime, 0);
  const menu = g.audio(MENU_SRC);
  assert.equal(menu.paused, false);
  g.advance(600);
  assert.ok(Math.abs(debug(g).volume - 0.42) < 1e-6, 'menu settles at its target');
  assert.equal(g.pendingFrames(), 0);
});

test('a play() resolving after the modal already closed is silenced immediately (no leak)', async () => {
  const g = game({ deferPlay: true });
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  const audio = g.audio(VICTORY_SRC);
  assert.ok(audio, 'victory element created');
  const pending = g.deferredPlays.find(entry => entry.audio === audio);
  assert.ok(pending, 'play() is pending');

  // Player taps Next Stage before the browser resolves play().
  g.run('startNextLevel()');
  pending.resolve();
  await g.flush();
  const state = victoryState(g);
  assert.equal(state.playing, false, 'late-resolving playback is paused at once');
  assert.equal(state.volume, 0, 'and stays silent');
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 0, 'rewound cleanly');
  assert.equal(state.fading, false, 'no fade-in runs for the stale attempt');
  g.advance(800);
  assert.equal(audio.paused, true, 'still paused well after the stale resolution');
  assert.equal(g.pendingFrames(), 0);
});

/* ── 6. Tab visibility + rewarded-ad pause/resume ──────────────────────── */

test('visibilitychange pauses victory immediately in place and resumes only while the modal is still open and unfinished', async () => {
  const g = game();
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  g.advance(120);
  const audio = g.audio(VICTORY_SRC);
  audio.currentTime = 4.2;
  const playsBefore = audio.playCalls;

  // Hide: immediate pause, position preserved.
  g.setHidden(true);
  assert.equal(audio.paused, true, 'paused immediately when hidden');
  assert.equal(audio.currentTime, 4.2, 'currentTime preserved (no rewind)');
  assert.equal(g.pendingFrames(), 0, 'fade frames cancelled on hide');

  // Visible again with the modal still open → resume from 4.2 (never from 0).
  g.setHidden(false);
  await g.flush();
  assert.equal(audio.playCalls, playsBefore + 1, 'resumed on visibility return');
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 4.2, 'resumes mid-sting without restarting from 0');
  assert.equal(victoryState(g).volume, 0, 'smooth re-entry ramp from silence');
  g.advance(96);
  assert.ok(Math.abs(victoryState(g).volume - 0.5) < 1e-6);
  assert.equal(audio.currentTime, 4.2);

  // A finished sting must never restart from 0 on tab return.
  audio.currentTime = audio.duration;
  audio.paused = true;
  audio.emit('ended', {});
  const playsAfterEnd = audio.playCalls;
  g.setHidden(true);
  g.setHidden(false);
  await g.flush();
  g.advance(300);
  assert.equal(audio.playCalls, playsAfterEnd, 'finished victory sting is not replayed');
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, audio.duration);

  // Closing the modal while hidden → returning to the tab must not restart it.
  const h = game();
  enterStage(h);
  openVictoryModal(h, 3);
  await h.flush();
  h.advance(120);
  const hAudio = h.audio(VICTORY_SRC);
  hAudio.currentTime = 1.8;
  h.setHidden(true);
  h.run('startNextLevel()');
  assert.equal(hAudio.paused, true);
  assert.equal(hAudio.currentTime, 0, 'stop while hidden rewinds to 0');
  h.setHidden(false);
  await h.flush();
  h.advance(400);
  assert.equal(victoryState(h).playing, false, 'closed modal never resumes on foreground');
  assert.equal(hAudio.paused, true);
  assert.equal(hAudio.volume, 0);
});

test('AdManager pause/resume holds victory position mid-sting, never restarts a finished sting, and drops stale restores', async () => {
  // (a) Mid-sting ad → paused in place, restored from the same position.
  const g = game();
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  g.advance(120);
  const audio = g.audio(VICTORY_SRC);
  audio.currentTime = 5.5;
  const playsBefore = audio.playCalls;

  const ad = g.run("AdManager.showRewardedAd({ placement: 'booster_hint', previewMs: 10 })");
  assert.equal(g.run('MusicController.getScene()'), 'silent', 'ad pauses music through silent scene');
  assert.equal(audio.paused, true, 'victory paused during the ad');
  assert.equal(audio.currentTime, 5.5, 'position held during the ad');
  g.tick(150);
  const result = await ad;
  assert.equal(result.rewarded, true);
  await g.flush();
  assert.equal(g.run('MusicController.getScene()'), 'victory', 'scene restored after the ad');
  assert.equal(audio.playCalls, playsBefore + 1, 'resumed after the ad');
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 5.5, 'resumed from 5.5, never from 0');
  assert.equal(victoryState(g).volume, 0, 'ramps in from silence');
  g.advance(96);
  assert.ok(Math.abs(victoryState(g).volume - 0.5) < 1e-6);

  // (b) Finished sting + ad → restore must not restart from 0.
  const h = game();
  enterStage(h);
  openVictoryModal(h, 3);
  await h.flush();
  h.advance(120);
  const doneAudio = h.audio(VICTORY_SRC);
  doneAudio.currentTime = doneAudio.duration;
  doneAudio.paused = true;
  doneAudio.emit('ended', {});
  const playsDone = doneAudio.playCalls;
  const adDone = h.run("AdManager.showRewardedAd({ placement: 'booster_hint', previewMs: 10 })");
  h.tick(150);
  await adDone;
  await h.flush();
  h.advance(200);
  assert.equal(doneAudio.playCalls, playsDone, 'finished sting never restarts after an ad');
  assert.equal(doneAudio.paused, true);
  assert.equal(victoryState(h).playing, false);
  assert.equal(victoryState(h).volume, 0);

  // (c) Modal closed during the ad → stale restore drops to silent gameplay.
  const k = game();
  enterStage(k);
  openVictoryModal(k, 3);
  await k.flush();
  k.advance(120);
  const kAudio = k.audio(VICTORY_SRC);
  const playsK = kAudio.playCalls;
  const adK = k.run("AdManager.showRewardedAd({ placement: 'booster_hint', previewMs: 10 })");
  k.run('startNextLevel()');
  k.tick(150);
  await adK;
  await k.flush();
  k.advance(400);
  assert.equal(k.run('MusicController.getScene()'), 'gameplay', 'stale victory restore falls back to gameplay');
  assert.equal(kAudio.playCalls, playsK, 'no stale restart after the modal closed during the ad');
  assert.equal(kAudio.paused, true);
  assert.equal(kAudio.volume, 0);
  assert.equal(kAudio.currentTime, 0);
  assert.equal(victoryState(k).requested, false);
});

/* ── 7. Blocked autoplay: gesture retry on the victory modal ───────────── */

test('blocked victory autoplay is caught silently and retried once on the next real gesture', async () => {
  const g = game({ playMode: 'block' });
  enterStage(g);
  openVictoryModal(g, 3);
  await g.flush();
  const audio = g.audio(VICTORY_SRC);
  let state = victoryState(g);
  assert.equal(state.playing, false, 'autoplay rejection leaves the sting paused');
  assert.equal(state.volume, 0);
  assert.equal(state.requested, true, 'request stays armed while the modal is open');
  assert.equal(debug(g).unlockArmed, true, 'one-time gesture unlock armed');
  assert.equal(audio.playCalls, 1);

  // The next real gesture on the open modal unlocks and starts from 0.
  g.setPlayMode('allow');
  g.gesture('pointerdown', null);
  await g.flush();
  assert.equal(audio.playCalls, 2, 'gesture retries playback once');
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 0, 'starts from 0');
  assert.equal(debug(g).unlockArmed, false, 'unlock listener is one-time');
  g.advance(96);
  assert.ok(Math.abs(victoryState(g).volume - 0.5) < 1e-6);
  g.gesture('pointerdown', null);
  await g.flush();
  assert.equal(audio.playCalls, 2, 'subsequent gestures do not restart playback');

  // A tap on the Next Stage control must never start the sting.
  const h = game({ playMode: 'block' });
  enterStage(h);
  openVictoryModal(h, 3);
  await h.flush();
  const hAudio = h.audio(VICTORY_SRC);
  h.setPlayMode('allow');
  const nextTarget = { closest: selector => (String(selector).includes('#nextLevelBtn') ? {} : null) };
  h.gesture('pointerdown', nextTarget);
  await h.flush();
  h.advance(120);
  assert.equal(hAudio.playCalls, 1, 'tap on Next Stage does not start victory audio');
  assert.equal(hAudio.paused, true);
});

/* ── 8. Node-VM safety without Audio / modal DOM ───────────────────────── */

test('victory methods fail quietly in a bare Node VM without Audio or modal elements', () => {
  const noop = () => {};
  const paint = new Proxy({}, { get: () => noop });
  const makeElement = () => new Proxy({
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    style: { setProperty: noop },
    dataset: {},
    hidden: false,
    textContent: '',
    innerHTML: '',
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => makeElement(),
    querySelectorAll: () => [],
    getContext: () => paint,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, bottom: 0 }),
    setAttribute: noop,
    getAttribute: () => null,
    removeAttribute: noop,
    appendChild: child => child,
    remove: noop,
    focus: noop,
    closest: () => null
  }, {
    get(target, prop) { return prop in target ? target[prop] : noop; },
    set(target, prop, value) { target[prop] = value; return true; }
  });
  const sandbox = {
    console,
    document: {
      hidden: false,
      visibilityState: 'visible',
      body: makeElement(),
      documentElement: makeElement(),
      getElementById: () => makeElement(),
      querySelector: () => makeElement(),
      querySelectorAll: () => [],
      createElement: () => makeElement(),
      createDocumentFragment: () => makeElement(),
      addEventListener: noop,
      removeEventListener: noop
    },
    addEventListener: noop,
    removeEventListener: noop,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    performance: { now: () => 0 }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  const result = vm.runInContext(`(() => {
    const out = {};
    out.preload = MusicController.preloadVictory();
    out.canPlay = MusicController.canPlayVictory();
    out.play = MusicController.playVictory();
    out.stop = MusicController.stopVictory({ fadeMs: 280 });
    out.scene = MusicController.setScene('victory');
    out.back = MusicController.setScene('menu');
    out.state = MusicController.getDebugState();
    return out;
  })()`, context);
  assert.equal(result.preload, false);
  assert.equal(result.canPlay, false);
  assert.equal(result.play, false);
  assert.equal(result.stop, false, 'stopVictory on an inactive sting is a safe no-op');
  assert.equal(result.scene, 'gameplay', 'stale victory scene without Audio falls back to gameplay');
  assert.equal(result.back, 'menu');
  assert.equal(result.state.victory.playing, false);
  assert.equal(result.state.victory.audioCreated, false);
});
