// In-game gear drawer (music / SFX / leave) + leave-stage confirmation modal.
// Runs the real page scripts (words.js + js/*.js in index.html order) in a VM
// with a small fake DOM, controllable timers and listener registries — no browser.
// Run with: node --test tests/ingame-menu.test.cjs
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { html, words, script, ROOT } = require('./load-game.cjs');

const gameCss = fs.readFileSync(path.join(ROOT, 'css', 'game.css'), 'utf8');
const modalsCss = fs.readFileSync(path.join(ROOT, 'css', 'modals.css'), 'utf8');

// ── Lightweight DOM harness (same conventions as menu-music.test.cjs) ───────
function game() {
  const elements = new Map(), timers = new Map(), storage = new Map();
  const windowListeners = new Map();
  const documentListeners = new Map();
  let timerId = 0, document;

  const on = (map, type, cb) => { if (!map.has(type)) map.set(type, []); map.get(type).push(cb); };
  const emit = (map, type, event) => { for (const fn of (map.get(type) || []).slice()) fn(event || {}); };

  class MockAudio {
    constructor(src) {
      this.src = String(src || '');
      this.currentSrc = this.src;
      this.loop = false;
      this.volume = 1;
      this.currentTime = 0;
      this.paused = true;
    }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    addEventListener() {}
    removeEventListener() {}
  }

  class Element {
    constructor(tag = '', id = '', classes = '') {
      this.tagName = String(tag || 'div').toUpperCase();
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
    get innerHTML() { return this._html; }
    set innerHTML(value) { this._html = String(value); if (value === '') this.children = []; }
    getContext() { return new Proxy({}, { get: () => () => {} }); }
    getBoundingClientRect() { return { left: 100, top: 100, width: 80, height: 40, bottom: 140 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    appendChild(child) { this.children.push(child); return child; }
    remove() { this.isConnected = false; }
    contains(other) {
      if (other === this) return true;
      return this.children.some(child => child && typeof child.contains === 'function' && child.contains(other));
    }
    closest(selector) {
      const sel = String(selector || '');
      if (sel.startsWith('#')) return this.id === sel.slice(1) ? this : null;
      if (sel.startsWith('.')) return this._classes.has(sel.slice(1)) ? this : null;
      if (sel === 'button') return this.tagName === 'BUTTON' ? this : null;
      return null; // [data-close] etc. match nothing on these flat fake nodes
    }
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
  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[2], new Element(match[1], match[2], match[0].match(/class="([^"]*)"/)?.[1]));
  }
  document = {
    hidden: false, visibilityState: 'visible', activeElement: null,
    getElementById: id => elements.get(id),
    createElement: tag => new Element(tag), createDocumentFragment: () => new Element(),
    addEventListener: (type, cb) => on(documentListeners, type, cb),
    removeEventListener: () => {},
    querySelector(selector) { return elements.get(selector.replace(/^#/, '')) || new Element(); },
    querySelectorAll(selector) {
      if (selector.startsWith('.q-modal')) return [...elements.values()].filter(e =>
        e.classList.contains('q-modal') && (!selector.includes('.is-open') || e.classList.contains('is-open')));
      return [];
    }
  };
  let now = 100000;
  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 360, innerHeight: 740, devicePixelRatio: 1,
    performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearTimeout: id => timers.delete(id),
    clearInterval: id => timers.delete(id),
    requestAnimationFrame: cb => { const id = ++timerId; timers.set(id, { callback: cb, delay: 16, at: now + 16, repeat: false }); return id; },
    cancelAnimationFrame: id => timers.delete(id),
    addEventListener: (type, cb) => on(windowListeners, type, cb),
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    Audio: MockAudio
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  run(`loadSave(); buildMapNodes();
    applyGoalSlotLayout = () => {}; fitBoardFrame = () => {}; resizeCanvas = () => {};
    invalidateFeedbackGeometry = () => {}; positionToastLayer = () => {}; positionFeedbackZones = () => {};
    wakeBoardLoop = () => {}; updateComboUI = () => {}; syncTutorial = () => {};
    clearHintUI = () => {}; clearBonusWordFlights = () => {}; exitPracticeMode = () => false;
    onExitDailyMode = () => {}; syncMenuHUD = () => {};
    bindEvents();`);
  return {
    run, sandbox, elements,
    json: code => JSON.parse(JSON.stringify(run(code))),
    saved: () => JSON.parse(storage.get('charkhvazheh_cache')),
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let nextId, next;
        for (const [id, timer] of timers) {
          if (timer.at <= end && (!next || timer.at < next.at)) { nextId = id; next = timer; }
        }
        if (!next) break;
        now = next.at;
        if (next.repeat) next.at += next.delay; else timers.delete(nextId);
        next.callback();
      }
      now = end;
    },
    fireWindow(type, event) { emit(windowListeners, type, event); }
  };
}

const gear = g => g.elements.get('gameSettingsBtn');
const drawer = g => g.elements.get('gameSettingsDrawer');
const drawerOpen = g => drawer(g).classList.contains('is-open');
const modalOpen = g => g.elements.get('leaveStageModal').classList.contains('is-open');

// ── 1. Markup + styles ───────────────────────────────────────────────────────

test('HUD gear button and vertical 3-icon drawer replace the old Home button', () => {
  const start = html.indexOf('id="gameSettingsBtn"');
  const end = html.indexOf('id="dailyHeaderPill"');
  assert.ok(start > 0 && end > start, 'gear cluster markup is present');
  const hud = html.slice(start, end);

  assert.match(hud, /id="gameSettingsBtn"[^>]*aria-expanded="false"[^>]*aria-controls="gameSettingsDrawer"/);
  assert.match(hud, /#icoGearRoyal/, 'gear is a custom vector SVG, not an emoji');
  assert.match(hud, /id="gameSettingsDrawer"[^>]*class="settings-drawer hidden"/);

  // Exactly the three drawer actions, in order, with the Persian labels.
  // (The slice starts mid-tag at the gear id, so its own aria-label is checked above.)
  const labels = [...hud.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(labels, ['موسیقی', 'صدای بازی', 'ترک مرحله']);
  assert.match(hud, /^id="gameSettingsBtn"[^>]*aria-label="تنظیمات بازی"/);
  assert.match(hud, /id="gameMusicToggleBtn"[^>]*aria-pressed="true"/);
  assert.match(hud, /#icoMusic/);
  assert.match(hud, /id="soundToggleBtn"[^>]*aria-pressed="true"/);
  assert.match(hud, /id="soundOnIcon"/);
  assert.match(hud, /id="soundOffIcon"/);
  assert.match(hud, /id="leaveStageBtn"[^>]*aria-label="ترک مرحله"/);
  assert.match(hud, /#icoExit/, 'leave uses the exit-door SVG');
  assert.doesNotMatch(hud, /id="homeBtn"|id="helpBtn"|#icoHome/, 'old Home/help popover buttons are gone');
  assert.doesNotMatch(hud, /\p{Extended_Pictographic}/u, 'no raw emojis in the gear cluster');

  // Drawer CSS: vertical frosted capsule under the gear, gear rotates when open,
  // muted slash, and reduced-motion is respected.
  assert.match(gameCss, /\.settings-drawer\s*\{[^}]*flex-direction:\s*column/);
  assert.match(gameCss, /\.settings-btn\[aria-expanded="true"\] svg\s*\{\s*transform:\s*rotate\(90deg\)/);
  assert.match(gameCss, /\.settings-drawer \.icon-btn\.is-muted \.drawer-slash\s*\{\s*opacity:\s*1/);
  assert.match(gameCss, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.settings-btn svg \{ transition: none; transform: none; \}/);
});

test('leave-stage confirmation modal markup and styling', () => {
  const start = html.indexOf('id="leaveStageModal"');
  const end = html.indexOf('id="piggyModal"');
  assert.ok(start > 0 && end > start, '#leaveStageModal is present');
  const modal = html.slice(start, end);
  assert.match(modal, /class="q-modal"/);
  assert.match(modal, /id="leaveStageTitle"[^>]*>ترک مرحله؟</);
  assert.match(modal, /آیا مطمئنی می‌خوای از این مرحله خارج بشی و به منوی اصلی برگردی؟/);
  assert.match(modal, /پیشرفت کلی‌ات حفظ می‌شود/);
  assert.match(modal, /id="leaveStageStayBtn"[^>]*>ادامه‌ی بازی</);
  assert.match(modal, /id="leaveStageConfirmBtn"[^>]*>ترک مرحله</);
  assert.match(modal, /#icoExit/, 'modal crest is the exit SVG');
  assert.doesNotMatch(modal, /\p{Extended_Pictographic}/u, 'modal uses SVG art, not emojis');

  assert.match(modalsCss, /#leaveStageModal \.leave-stage-stay\s*\{/);
  assert.match(modalsCss, /#leaveStageModal \.leave-stage-confirm\s*\{/);
  assert.match(modalsCss, /#leaveStageModal \.leave-stage-emblem\s*\{/);
});

// ── 2. Drawer toggle + auto-dismiss ──────────────────────────────────────────

test('gear button toggles the drawer; outside tap, Escape and the letter grid close it', () => {
  const g = game();
  assert.equal(drawerOpen(g), false, 'drawer starts closed');
  assert.equal(drawer(g).classList.contains('hidden'), true);
  g.run('closeIngameDrawer();'); // fake DOM does not parse HTML attributes; sync the ARIA state
  assert.equal(gear(g).getAttribute('aria-expanded'), 'false');

  gear(g).click();
  assert.equal(drawerOpen(g), true, 'gear tap opens the drawer');
  assert.equal(drawer(g).classList.contains('hidden'), false);
  assert.equal(gear(g).getAttribute('aria-expanded'), 'true');

  gear(g).click();
  assert.equal(drawerOpen(g), false, 'second gear tap closes the drawer');
  assert.equal(gear(g).getAttribute('aria-expanded'), 'false');

  // Outside tap (on the board) closes it.
  gear(g).click();
  assert.equal(drawerOpen(g), true);
  g.fireWindow('pointerdown', { target: g.elements.get('boardCanvas') });
  assert.equal(drawerOpen(g), false, 'outside pointerdown closes the drawer');

  // Escape closes it.
  gear(g).click();
  g.fireWindow('keydown', { key: 'Escape' });
  assert.equal(drawerOpen(g), false, 'Escape closes the drawer');

  // Interacting with the letter grid closes it (wired at the top of onPointerDown).
  assert.match(script, /function onPointerDown\(e\) \{\s*\/\/[^\n]*\n\s*closeIngameDrawer\(\);/);

  // Switching screen always forces it closed.
  gear(g).click();
  assert.equal(drawerOpen(g), true);
  g.run("showScreen('game')");
  assert.equal(drawerOpen(g), false, 'showScreen forces the drawer closed');
});

// ── 3. Music / SFX toggles stay synced with the real settings ────────────────

test('music and SFX drawer buttons drive the real toggles and mirror muted state', () => {
  const g = game();
  const musicBtn = g.elements.get('gameMusicToggleBtn');
  const soundBtn = g.elements.get('soundToggleBtn');
  const musicSwitch = g.elements.get('setMusicSwitch');
  const soundSwitch = g.elements.get('setSoundSwitch');

  // Initial state: both on, switches on.
  assert.equal(g.run('state.musicOn !== false'), true);
  assert.equal(musicBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(musicBtn.classList.contains('is-muted'), false);
  assert.equal(soundBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(soundBtn.classList.contains('is-muted'), false);

  // Music OFF from the drawer → real state + persisted save + Settings switch sync.
  musicBtn.click();
  assert.equal(g.run('state.musicOn'), false);
  assert.equal(g.run('MusicController.isEnabled()'), false);
  assert.equal(musicBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(musicBtn.classList.contains('is-muted'), true, 'muted medallion + slash');
  assert.equal(musicSwitch.classList.contains('is-on'), false, 'Settings switch mirrors the drawer');
  assert.equal(musicSwitch.getAttribute('aria-checked'), 'false');
  g.tick(400);
  assert.equal(g.saved().musicOn, false, 'music preference persists');

  // Music back ON from the drawer.
  musicBtn.click();
  assert.equal(g.run('state.musicOn'), true);
  assert.equal(musicBtn.classList.contains('is-muted'), false);
  assert.equal(musicSwitch.classList.contains('is-on'), true);
  g.tick(400);
  assert.equal(g.saved().musicOn, true);

  // Toggling from Settings (setMusicEnabled) reflects back into the drawer.
  g.run('setMusicEnabled(false)');
  assert.equal(musicBtn.classList.contains('is-muted'), true, 'drawer mirrors Settings changes');
  g.run('setMusicEnabled(true)');
  assert.equal(musicBtn.classList.contains('is-muted'), false);

  // SFX OFF from the drawer → state.soundOn/sound.enabled + icons + switch sync.
  soundBtn.click();
  assert.equal(g.run('state.soundOn'), false);
  assert.equal(g.run('sound.enabled'), false);
  assert.equal(soundBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(soundBtn.classList.contains('is-muted'), true);
  assert.equal(g.elements.get('soundOnIcon').classList.contains('hidden'), true);
  assert.equal(g.elements.get('soundOffIcon').classList.contains('hidden'), false);
  assert.equal(soundSwitch.classList.contains('is-on'), false);
  g.tick(400);
  assert.equal(g.saved().soundOn, false, 'SFX preference persists');

  // SFX back ON.
  soundBtn.click();
  assert.equal(g.run('state.soundOn'), true);
  assert.equal(g.run('sound.enabled'), true);
  assert.equal(soundBtn.classList.contains('is-muted'), false);
  assert.equal(g.elements.get('soundOnIcon').classList.contains('hidden'), false);
  assert.equal(soundSwitch.classList.contains('is-on'), true);

  // Toggling from Settings (setSoundEnabled) reflects back into the drawer.
  g.run('setSoundEnabled(false)');
  assert.equal(soundBtn.classList.contains('is-muted'), true);
  g.run('setSoundEnabled(true)');
  assert.equal(soundBtn.classList.contains('is-muted'), false);
});

// ── 4. Leave-stage confirmation flow ─────────────────────────────────────────

test('leave opens the confirmation modal without leaving; stay cancels; confirm returns to the menu', async () => {
  const g = game();
  g.run("showScreen('game')");
  assert.equal(g.run('activeScreen'), 'game');

  // Leave Stage: drawer collapses, modal opens, player stays in the stage.
  gear(g).click();
  assert.equal(drawerOpen(g), true);
  g.elements.get('leaveStageBtn').click();
  assert.equal(drawerOpen(g), false, 'drawer collapses when the modal opens');
  assert.equal(modalOpen(g), true, '#leaveStageModal opens');
  assert.equal(g.run('activeScreen'), 'game', 'no immediate exit on one tap');

  // ادامه‌ی بازی → closes the modal, resumes the same stage.
  g.elements.get('leaveStageStayBtn').click();
  assert.equal(modalOpen(g), false);
  assert.equal(g.run('activeScreen'), 'game', 'continuing keeps the active stage');

  // Backdrop tap cancels the same way.
  gear(g).click();
  g.elements.get('leaveStageBtn').click();
  assert.equal(modalOpen(g), true);
  g.elements.get('leaveStageModal').click(); // target === backdrop
  assert.equal(modalOpen(g), false, 'backdrop tap closes the modal');
  assert.equal(g.run('activeScreen'), 'game');

  // Escape cancels too.
  gear(g).click();
  g.elements.get('leaveStageBtn').click();
  assert.equal(modalOpen(g), true);
  g.fireWindow('keydown', { key: 'Escape' });
  assert.equal(modalOpen(g), false, 'Escape closes the modal');
  assert.equal(g.run('activeScreen'), 'game', 'Escape never leaves the stage');

  // ترک مرحله → modal closes and the exact return-to-menu flow runs.
  gear(g).click();
  g.elements.get('leaveStageBtn').click();
  assert.equal(modalOpen(g), true);
  g.elements.get('leaveStageConfirmBtn').click();
  assert.equal(modalOpen(g), false, 'modal closes on confirm');
  assert.equal(drawerOpen(g), false);
  assert.equal(g.run('activeScreen'), 'menu', 'confirming returns to the Main Menu');
  assert.equal(g.run('MusicController.getScene()'), 'menu', 'audio transitions back to the menu scene');
});
