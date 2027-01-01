// Rewarded-ad booster pill — compact «▶ تماشا» offer, max 2/stage, Tapsell→Adivery.
// Runs the actual page scripts (words.js + js/*.js in index.html order) in a VM
// with a small DOM and a controllable clock, like tests/economy.test.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { html, words, script } = require('./load-game.cjs');

function game() {
  const elements = new Map(), timers = new Map(), storage = new Map(), animationFrames = [];
  let now = 100000, timerId = 0, document;
  const paint = new Proxy({}, { get: () => () => {} });
  class Element {
    constructor(id = '', classes = '', hidden = false) {
      this.id = id; this.dataset = {}; this.children = [];
      this.style = { setProperty() {} };
      this.attributes = {}; this.isConnected = true; this.textContent = ''; this._html = '';
      this.listeners = {}; this.queries = new Map();
      this.hidden = hidden;
      this._classes = new Set(classes.split(/\s+/).filter(Boolean));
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
      this._classes.clear();
      String(value || '').split(/\s+/).filter(Boolean).forEach(item => this._classes.add(item));
    }
    set innerHTML(value) { this._html = String(value); this.children = []; }
    get innerHTML() { return this._html; }
    get offsetWidth() { return 320; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 320, height: 72, bottom: 172 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    appendChild(child) { this.children.push(child); return child; }
    remove() { this.isConnected = false; }
    contains(node) { return node === this || this.children.some(child => child.contains && child.contains(node)); }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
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
    click() {
      (this.listeners.click || []).forEach(cb => cb({ stopPropagation() {}, preventDefault() {}, target: this }));
    }
  }
  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)) {
    elements.set(match[2], new Element(match[2], (match[0].match(/class="([^"]*)"/) || [])[1] || '', /\bhidden\b/.test(match[3])));
  }
  document = {
    hidden: false, activeElement: null, listeners: {},
    getElementById: id => elements.get(id),
    createElement: () => new Element(), createDocumentFragment: () => new Element(),
    addEventListener(type, cb) { (this.listeners[type] ||= []).push(cb); },
    querySelector(selector) {
      if (selector.startsWith('#')) return elements.get(selector.slice(1)) || new Element();
      return elements.get(selector.replace(/^\./, '')) || new Element();
    },
    querySelectorAll() { return []; }
  };
  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 390, innerHeight: 780, devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } }, performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
    requestAnimationFrame: callback => { animationFrames.push(callback); return animationFrames.length; },
    cancelAnimationFrame() {}, addEventListener() {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
  };
  sandbox.window = sandbox;
  sandbox.__toasts = [];
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  run('state.soundOn = false; loadSave(); buildMapNodes();');
  return {
    run, sandbox, elements, storage,
    json: code => JSON.parse(JSON.stringify(run(code))),
    saved: () => JSON.parse(storage.get('charkhvazheh_cache')),
    pill: () => elements.get('rewardedBoosterPill'),
    preview: () => elements.get('rewardedAdPreview'),
    toasts: () => sandbox.__toasts,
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
    flushFrames(stepMs = 16, limit = 400) {
      let runs = 0;
      while (animationFrames.length && runs < limit) {
        now += stepMs;
        const pending = animationFrames.splice(0, animationFrames.length);
        pending.forEach(callback => callback(now));
        runs += 1;
      }
      return runs;
    }
  };
}

async function flushMicro() {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}

// A fresh, actionable level-1 board with zero coins and captured toasts.
function stage(g) {
  g.run(`state.soundOn = false; loadLevel(1, 0);
    state.coins = 0; state.freeReveals = 0; state.freeShuffleAvailable = false; state.piggyCount = 0;
    state.stageRewardedAds = 0; state.mode = 'IDLE'; state.inputLocked = false;
    showToast = (m) => { __toasts.push(String(m)); };`);
  g.sandbox.__toasts.length = 0;
}

function assertPill(g, booster, title, cost, quota) {
  const pill = g.pill();
  assert.equal(pill.classList.contains('is-on'), true, 'compact pill is shown');
  assert.equal(pill.hidden, false, 'pill is not hidden');
  assert.equal(pill.dataset.boosterType, booster);
  assert.equal(g.elements.get('rewardedPillTitle').textContent, title);
  assert.equal(g.elements.get('rewardedPillCost').textContent, cost);
  assert.equal(g.elements.get('rewardedPillQuota').textContent, quota);
  // Merged line 1 inside the pill: «سکه کافی نیست (cost) • remaining/cap» above the free title.
  const pillStart = html.indexOf('id="rewardedBoosterPill"');
  const pillHtml = html.slice(pillStart, pillStart + 3000);
  assert.ok(pillHtml.includes('سکه کافی نیست'), 'pill markup carries the merged insufficient-coins line');
  assert.ok(pillHtml.indexOf('سکه کافی نیست') < pillHtml.indexOf('id="rewardedPillTitle"'), 'merged line sits above the free title');
  assert.equal(g.elements.has('rewardedPillClose'), false, 'no × close button is rendered in the pill');
  assert.ok(!pillHtml.includes('rewardedPillClose'), 'pill markup carries no close button');
  const merged = `سکه کافی نیست (${g.elements.get('rewardedPillCost').textContent}) • ${g.elements.get('rewardedPillQuota').textContent}`;
  assert.equal(merged, `سکه کافی نیست (${cost}) • ${quota}`, 'merged line shows dynamic cost + remaining quota');
  assert.deepEqual(g.toasts(), [], 'no duplicate center insufficient-coins toast when the pill opens');
  // No full-screen modal lock and no preview before tapping «تماشا».
  assert.equal(g.run('state.inputLocked'), false, 'board input stays unlocked while pill is visible');
  assert.equal(g.elements.get('rewardedAdModal').classList.contains('is-open'), false, 'no big modal opened');
  assert.equal(g.preview().classList.contains('is-on'), false, 'preview ad not started yet');
  assert.equal(g.preview().hidden, true, 'preview overlay stays hidden until watch tap');
}

test('insufficient coins on Reveal shows the compact pill (40c, no modal lock)', () => {
  const g = game(); stage(g);
  g.run('triggerRevealWord()');
  assertPill(g, 'reveal', 'کشف حرف رایگان!', '۴۰', '۲/۲');
  assert.equal(g.run('state.coins'), 0);
  assert.deepEqual(g.json('state.revealedClues'), {}, 'nothing revealed before watching');
});

test('insufficient coins on Hint shows the compact pill (20c, no modal lock)', () => {
  const g = game(); stage(g);
  g.run('triggerHint()');
  assertPill(g, 'hint', 'راهنمای رایگان!', '۲۰', '۲/۲');
  assert.equal(g.run('state.hint'), null, 'no hint granted before watching');
});

test('insufficient coins on Shuffle shows the compact pill (15c, no modal lock)', () => {
  const g = game(); stage(g);
  const before = g.json('state.grid.flatMap(r => r.map(t => t.letter)).sort()');
  g.run('triggerShuffle()');
  assertPill(g, 'shuffle', 'چینش مجدد رایگان!', '۱۵', '۲/۲');
  assert.deepEqual(g.json('state.grid.flatMap(r => r.map(t => t.letter)).sort()'), before, 'board untouched before watching');
});

test('at the 2/stage cap the center toast still fires cleanly and the pill never opens', () => {
  const g = game(); stage(g);
  g.run('state.stageRewardedAds = 2; triggerRevealWord();');
  assert.equal(g.pill().classList.contains('is-on'), false, 'no pill at cap');
  assert.equal(g.pill().hidden, true);
  assert.equal(g.run('state.coins'), 0);
  assert.deepEqual(g.json('state.revealedClues'), {}, 'nothing revealed at cap');
  assert.ok(g.toasts().some(m => m.includes('سکه کافی نیست') && m.includes('سقف کمک ویدیویی این مرحله تکمیل شده')),
    'cap center toast still fires');
});

test('completing a native rewarded ad runs Reveal free at 0 coins and counts the stage use', async () => {
  const g = game(); stage(g);
  g.run(`TapsellBridge = { showRewarded: (payload, onReward) => Promise.resolve(true) };`);
  g.run('triggerRevealWord()');
  assertPill(g, 'reveal', 'کشف حرف رایگان!', '۴۰', '۲/۲');
  const watched = await g.run('watchRewardedBoosterPill()');
  assert.equal(watched, true);
  assert.equal(g.run('state.coins'), 0, 'zero coins deducted');
  assert.equal(g.run('state.stageRewardedAds'), 1, 'stage counter incremented');
  assert.ok(g.json('Object.values(state.revealedClues).flat()').length >= 1, 'clue letters revealed');
  assert.equal(g.pill().classList.contains('is-on'), false, 'pill hidden after reward');
  g.run('flushProgress()');
  assert.equal(g.saved().stageRewardedAds, 1, 'counter persisted to charkhvazheh_cache');
});

test('completing ads runs Hint and Shuffle free, sequentially, still at 0 coins', async () => {
  const g = game(); stage(g);
  g.run(`AdiveryBridge = { showRewarded: () => Promise.resolve({ rewarded: true }) };`);
  g.run('triggerHint()');
  assert.equal(await g.run('watchRewardedBoosterPill()'), true);
  assert.ok(g.run('state.hint') !== null, 'free hint is active');
  assert.equal(g.run('state.coins'), 0);
  assert.equal(g.run('state.stageRewardedAds'), 1);

  const lettersBefore = g.json('state.grid.flatMap(r => r.map(t => t.letter)).sort()');
  g.run('triggerShuffle()');
  assertPill(g, 'shuffle', 'چینش مجدد رایگان!', '۱۵', '۱/۲');
  assert.equal(await g.run('watchRewardedBoosterPill()'), true);
  assert.deepEqual(g.json('state.grid.flatMap(r => r.map(t => t.letter)).sort()'), lettersBefore, 'shuffle only permutes existing letters');
  assert.equal(g.run('state.coins'), 0);
  assert.equal(g.run('state.stageRewardedAds'), 2);
});

test('cancelling the preview ad grants nothing and does not consume the 2/stage cap', async () => {
  const g = game(); stage(g);
  g.run('triggerRevealWord()');
  assertPill(g, 'reveal', 'کشف حرف رایگان!', '۴۰', '۲/۲');
  g.elements.get('rewardedPillWatch').click();   // tap ▶ تماشا → preview starts
  await flushMicro();
  assert.equal(g.preview().classList.contains('is-on'), true, 'preview overlay shown after watch tap');
  assert.equal(g.preview().hidden, false);
  g.elements.get('rewardedPreviewCancel').click();   // بستن بدون جایزه
  await flushMicro();
  assert.deepEqual(g.json('state.revealedClues'), {}, 'no booster granted on cancel');
  assert.equal(g.run('state.coins'), 0);
  assert.equal(g.run('state.stageRewardedAds'), 0, 'cap not consumed');
  assert.ok(g.toasts().some(m => m.includes('برای کمک رایگان')), 'cancel toast shown');
  assert.equal(g.preview().classList.contains('is-on'), false, 'preview closed');
});

test('strict 2-per-stage cap: the 3rd attempt shows the cap toast, never the pill', async () => {
  const g = game(); stage(g);
  g.run(`TapsellBridge = { showRewarded: () => Promise.resolve(true) };`);
  g.run('triggerRevealWord()');
  assert.equal(await g.run('watchRewardedBoosterPill()'), true);
  g.run('triggerShuffle()');
  assert.equal(await g.run('watchRewardedBoosterPill()'), true);
  assert.equal(g.run('state.stageRewardedAds'), 2);

  g.sandbox.__toasts.length = 0;
  g.run('triggerHint()');
  assert.equal(g.pill().classList.contains('is-on'), false, 'no pill beyond the cap');
  assert.equal(g.pill().hidden, true);
  assert.equal(g.run('state.hint'), null, 'no free hint beyond the cap');
  assert.ok(g.toasts().some(m => m.includes('سقف کمک ویدیویی این مرحله تکمیل شده')), 'cap toast shown');
});

test('stage counter persists across save/resume and resets on new stage / retry', async () => {
  const g = game(); stage(g);
  g.run(`TapsellBridge = { showRewarded: () => Promise.resolve(true) };`);
  g.run('triggerRevealWord()');
  assert.equal(await g.run('watchRewardedBoosterPill()'), true);
  g.run('flushProgress()');
  assert.equal(g.saved().stageRewardedAds, 1);

  g.run('state.stageRewardedAds = 0; loadSave();');
  assert.equal(g.run('state.stageRewardedAds'), 1, 'resumed mid-stage save keeps the count');

  g.run('loadLevel(2, 0);');
  assert.equal(g.run('state.stageRewardedAds'), 0, 'new stage resets the counter');

  g.run('state.stageRewardedAds = 2; loadLevel(2, 1);');
  assert.equal(g.run('state.stageRewardedAds'), 0, 'retry of the same stage resets the counter');
});

test('full vault (8/8) slim ribbon appears only when full and claims immediately', () => {
  const g = game(); stage(g);
  const ribbon = g.elements.get('rewardedPillVault');

  g.run('state.piggyCount = 7; triggerRevealWord();');
  assertPill(g, 'reveal', 'کشف حرف رایگان!', '۴۰', '۲/۲');
  assert.equal(ribbon.classList.contains('is-on'), false, 'ribbon hidden at 7/8');
  assert.equal(ribbon.hidden, true);

  g.run('hideRewardedBoosterPill(); state.piggyCount = 8; triggerRevealWord();');
  assert.equal(ribbon.classList.contains('is-on'), true, 'ribbon shown at 8/8');
  assert.equal(ribbon.hidden, false);
  ribbon.click();
  assert.equal(g.run('state.piggyCount'), 0, 'vault opened by ribbon tap');
  assert.equal(g.run('state.coins'), 80, '8 × 10 vault coins claimed');
  assert.equal(g.pill().classList.contains('is-on'), false, 'pill dismissed after claim');
});

test('no × close button; outside tap and 6.5s auto-dismiss still hide the pill', () => {
  const g = game(); stage(g);
  assert.equal(g.elements.has('rewardedPillClose'), false, 'no × close button element is rendered');
  assert.ok(!html.includes('id="rewardedPillClose"'), 'pill markup has no close button');

  g.run('triggerRevealWord()');
  assertPill(g, 'reveal', 'کشف حرف رایگان!', '۴۰', '۲/۲');
  const listeners = g.sandbox.document.listeners.pointerdown || [];
  assert.ok(listeners.length >= 1, 'outside-tap dismiss listener is wired');
  listeners.forEach(cb => cb({ target: {} }));   // tap outside the pill (incl. starting on the board)
  assert.equal(g.pill().classList.contains('is-on'), false, 'outside tap hides the pill');
  assert.equal(g.pill().hidden, true, 'outside tap hides the pill element');

  g.run('triggerRevealWord()');
  assertPill(g, 'reveal', 'کشف حرف رایگان!', '۴۰', '۲/۲');
  g.tick(6499);
  assert.equal(g.pill().classList.contains('is-on'), true, 'pill still open before 6.5s');
  g.tick(1);
  assert.equal(g.pill().classList.contains('is-on'), false, '6.5s auto-dismiss hides the pill');
  assert.equal(g.pill().hidden, true, 'auto-dismiss hides the pill element');
});

test('Tapsell→Adivery waterfall, music pause/restore, input lock only during playback, preview fallback', async () => {
  const g = game(); stage(g);
  g.run(`__scenes = []; __lockedDuring = null;
    MusicController.setScene = s => { __scenes.push(s); };
    MusicController.getScene = () => 'menu';
    TapsellBridge = { showRewarded: () => Promise.reject(new Error('no fill')) };
    AdiveryBridge = { showRewarded: () => { __lockedDuring = state.inputLocked; return Promise.resolve(true); } };`);
  const res = await g.run(`AdManager.showRewardedAd({ placement: 'booster_reveal', boosterType: 'reveal' })`);
  assert.equal(res.rewarded, true);
  assert.equal(res.provider, 'adivery', 'fell back from Tapsell to Adivery');
  assert.deepEqual(g.json('__scenes'), ['silent', 'menu'], 'music paused during ad and restored after');
  assert.equal(g.run('__lockedDuring'), true, 'board locked only while the ad played');
  assert.equal(g.run('state.inputLocked'), false, 'board unlocked after the ad');

  // No native bridges → sleek 3s web preview completes at 0s.
  g.run(`__scenes.length = 0; TapsellBridge = null; AdiveryBridge = null;`);
  const pending = g.run(`AdManager.showRewardedAd({ placement: 'booster_hint', boosterType: 'hint' })`);
  assert.equal(g.preview().classList.contains('is-on'), true, 'preview visible while playing');
  g.tick(3100);
  const previewRes = await pending;
  assert.equal(previewRes.rewarded, true);
  assert.equal(previewRes.provider, 'preview');
  assert.equal(g.elements.get('rewardedPreviewCountdown').textContent, '۰', 'countdown reached zero');
  assert.deepEqual(g.json('__scenes'), ['silent', 'menu'], 'music paused/restored around preview too');
});
