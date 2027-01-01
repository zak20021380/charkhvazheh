// Dependency-free behavioral checks: node --test tests/economy.test.cjs
// Runs the actual page script with a small DOM and controllable clock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { html, words, script } = require('./load-game.cjs');

function game(saved = null) {
  const elements = new Map(), timers = new Map(), storage = new Map(), animationFrames = [];
  let now = 100000, timerId = 0, document;
  const paint = new Proxy({}, { get: () => () => {} });
  class Element {
    constructor(id = '', classes = '') {
      this.id = id; this.dataset = {}; this.children = [];
      this.style = { setProperty() {} };
      this.attributes = {}; this.isConnected = true; this.textContent = ''; this._html = '';
      this.listeners = {}; this.queries = new Map();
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
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 80, height: 40, bottom: 140 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    appendChild(child) { this.children.push(child); }
    remove() { this.isConnected = false; }
    focus() { document.activeElement = this; }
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
  }
  for (const match of html.matchAll(/<\w+[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[1], new Element(match[1], match[0].match(/class="([^"]*)"/)?.[1]));
  }
  // every purchasable button: data-sku (+ optional data-coins for coin packs)
  const packs = [...html.matchAll(/<button[^>]*data-sku="([^"]+)"(?: data-coins="(\d+)")?/g)].map(m => {
    const button = new Element(); button.dataset = { sku: m[1], coins: m[2] }; return button;
  });
  // the VIP CTA and the starter card are the same nodes whether looked up by id or by data-sku
  const byId = { shopVipCta: 'vip_1m', shopStarterCard: 'starter_pack' };
  Object.entries(byId).forEach(([id, sku]) => {
    const node = packs.find(p => p.dataset.sku === sku);
    if (node) elements.set(id, node);
  });
  // the ۱ ماهه / ۳ ماهه plan tabs of the VIP card
  const planTabs = [...html.matchAll(/data-plan="([^"]+)"/g)].map(m => {
    const tab = new Element(); tab.dataset = { plan: m[1] }; return tab;
  });
  document = {
    hidden: false, activeElement: null,
    getElementById: id => elements.get(id),
    createElement: () => new Element(), createDocumentFragment: () => new Element(),
    querySelector(selector) {
      if (selector.startsWith('#shopModal [data-sku=')) return packs.find(p => selector.includes(p.dataset.sku));
      return elements.get(selector.replace(/^#/, '')) || new Element();
    },
    querySelectorAll(selector) {
      if (selector === '#shopModal [data-sku]') return packs;
      if (selector === '#shopModal [data-plan]') return planTabs;
      if (selector.startsWith('.q-modal')) return [...elements.values()].filter(e =>
        e.classList.contains('q-modal') && (!selector.includes('.is-open') || e.classList.contains('is-open')));
      return [];
    }
  };
  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 390, innerHeight: 844, devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } }, performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
    requestAnimationFrame: callback => { animationFrames.push(callback); return animationFrames.length; },
    cancelAnimationFrame() {}, addEventListener() {},
    matchMedia: () => ({ matches: true }), // Deterministic final count; browser harness covers animation.
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  if (saved) storage.set('charkhvazheh_cache', JSON.stringify(saved));
  run('state.soundOn = false; loadSave(); buildMapNodes();');
  return {
    run, sandbox, json: code => JSON.parse(JSON.stringify(run(code))),
    elements, packs, planTabs, bridge: sandbox.GameMonetization,
    saved: () => JSON.parse(storage.get('charkhvazheh_cache')),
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
    // Headless frames for DOM/animation lifecycle regressions: each frame
    // advances the shared clock and runs the callbacks queued for that frame,
    // matching what the browser does for #hintBanner's deferred `.is-on` add.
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

test('full saved piggy survives loading, shatters once, and persists the reward', () => {
  const g = game({ piggyCount: 8, coins: 150 });
  g.run('syncPiggyModal()');
  assert.equal(g.elements.get('modalPiggyCoins').textContent, '۸۰ سکه');
  assert.equal(g.elements.get('breakPiggyBtn').disabled, false);
  g.run('breakPiggyBank(); breakPiggyBank();');
  assert.equal(g.saved().coins, 230);
  assert.equal(g.saved().piggyCount, 0);
  assert.equal(g.run('FX.coins.length > 0 && FX.shards.length > 0 && FX.confetti.length > 0'), true);
});

test('partial bank shows remaining count and bonus words stop at capacity', () => {
  const g = game({ piggyCount: 7 });
  g.run('syncPiggyModal(); breakPiggyBank();');
  assert.equal(g.elements.get('breakPiggyBtn').disabled, true);
  assert.match(g.elements.get('modalPiggyRemaining').textContent, /۱/);
  g.run('storePiggyBonusWord(); storePiggyBonusWord();');
  assert.equal(g.saved().piggyCount, 8);
  assert.equal(g.saved().coins, 150);
});

test('royal vault modal shows dynamic coin value, total payout, ready state, and claim feedback', () => {
  const start = html.indexOf('id="piggyModal"');
  const end = html.indexOf('id="rewardedAdModal"');
  assert.ok(start > 0 && end > start, 'piggy modal markup is present');
  const modal = html.slice(start, end);
  assert.match(modal, /خزانه‌ی واژگان/);
  assert.doesNotMatch(modal, /قلک کلمات|icoPiggy|piggy-hero/);
  assert.match(modal, /assets\/chest-persia\.png/);
  assert.match(modal, /#icoCoin/);
  assert.doesNotMatch(modal, /۳۵/, 'stale 35-coin copy is gone from the vault modal');
  assert.doesNotMatch(modal, /\p{Extended_Pictographic}/u, 'vault modal uses SVG art, not OS emojis');

  const g = game({ freeReveals: 0 });
  g.run('syncPiggyModal(); syncEconomyCopy();');
  assert.equal(g.elements.get('modalPiggyCoins').textContent, '۸۰ سکه');
  assert.equal(g.elements.get('modalPiggyBanked').textContent, '۰ سکه');
  assert.equal(g.elements.get('modalPiggyCount').textContent, '۰/۸');
  assert.equal(g.elements.get('breakPiggyBtn').textContent, 'تکمیل خزانه (۸ واژه باقی‌مانده)');
  assert.equal(g.elements.get('breakPiggyBtn').disabled, true);
  assert.equal(g.elements.get('piggyModal').classList.contains('is-ready'), false);
  const note = g.elements.get('modalPiggyNote').textContent;
  assert.equal(note, 'هر واژه‌ی اضافه، ۱۰ سکه در خزانه ذخیره می‌کند؛ پس از تکمیل، گنج خود را دریافت کنید.');
  assert.match(note, /۱۰/);
  assert.doesNotMatch(note, /۳۵/);
  assert.match(g.elements.get('piggyBtn').title, /۸۰ سکه/);
  assert.doesNotMatch(g.elements.get('piggyBtn').title, /۲۸۰/);

  const full = game({ piggyCount: 8, coins: 150 });
  full.run('syncPiggyModal();');
  assert.equal(full.elements.get('modalPiggyCoins').textContent, '۸۰ سکه');
  assert.equal(full.elements.get('modalPiggyBanked').textContent, '۸۰ سکه');
  assert.equal(full.elements.get('modalPiggyCount').textContent, '۸/۸');
  assert.equal(full.elements.get('breakPiggyBtn').textContent, 'گشودن خزانه و دریافت سکه');
  assert.equal(full.elements.get('breakPiggyBtn').disabled, false);
  assert.equal(full.elements.get('piggyModal').classList.contains('is-ready'), true);
  assert.equal(full.elements.get('modalPiggyRemaining').textContent, 'خزانه پر شده! آماده‌ی دریافت گنج هستید.');

  full.run(`window.__fanfare = 0; window.__haptics = [];
    SFX.victoryFanfare = () => { window.__fanfare++; };
    triggerHaptic = kind => { window.__haptics.push(kind); };`);
  full.run('breakPiggyBank();');
  assert.equal(full.saved().coins, 230, 'claiming the full vault credits 80 coins');
  assert.equal(full.saved().piggyCount, 0, 'claiming resets progress to 0/8');
  assert.equal(full.elements.get('modalPiggyCount').textContent, '۰/۸');
  assert.equal(full.elements.get('modalPiggyBanked').textContent, '۰ سکه');
  assert.equal(full.elements.get('breakPiggyBtn').disabled, true);
  assert.equal(full.elements.get('piggyModal').classList.contains('is-ready'), false);
  assert.equal(full.run('window.__fanfare'), 1, 'claim plays the victory fanfare');
  assert.deepEqual(full.json('window.__haptics'), ['success'], 'claim fires success haptics');
  assert.equal(full.run('FX.coins.length > 0 && FX.shards.length > 0 && FX.confetti.length > 0'), true);
});

test('actual match scoring fills the bank only for unique bonus words', () => {
  const g = game({ freeReveals: 0 });
  g.run(`celebrateWord = () => {}; registerWordDiscovery = () => 1;
    state.targetWords = ['ابر'];
    const target = { word: 'ابر', length: 3, cells: [{r:0,c:0},{r:0,c:1},{r:0,c:2}] };
    const bonus = { ...target, word: 'باد' };
    scoreMatch(target, 1); scoreMatch(bonus, 1); scoreMatch(bonus, 1);`);
  assert.equal(g.run('state.piggyCount'), 1);
  assert.equal(g.run('state.foundTargets.size'), 1);
  assert.equal(g.run('state.claimedWords.size'), 2);
});

test('bonus word discovery creates zero over-board popups, shows the vault chip only at the piggy pill, and cleans up', () => {
  const g = game({ freeReveals: 0 });
  const display = 'آچار';
  const normalized = 'اچار';
  const N = 4;
  const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
  [...normalized].forEach((letter, k) => { matrix[1][N - 1 - k] = letter; });
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0;
    state.targetWords = ['کوه'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {}; state.piggyCount = 0;
    state.grid = ${JSON.stringify(matrix)}.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__pulses = [];
    const __realPulse = pulseElement;
    pulseElement = (el, cls) => { window.__pulses.push({ id: el && el.id, cls }); __realPulse(el, cls); };
    fxSparks = () => {}; fxRing = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.piggySparkle = () => {};
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);

  // Vault chip timing contract: emerge 240 + hold 950 + absorb 320 = ~1.5s, spark 320ms.
  assert.equal(g.run('VAULT_CHIP_EMERGE_MS'), 240);
  assert.equal(g.run('VAULT_CHIP_HOLD_MS'), 950);
  assert.equal(g.run('VAULT_CHIP_ABSORB_MS'), 320);
  assert.equal(g.run('VAULT_CHIP_TOTAL_MS'), 1510);
  assert.equal(g.run('VAULT_SPARK_MS'), 320);

  // a real slide of the word's row that leaves the letters where they are
  g.run(`applyCyclicShift('ROW', 1, -1, { passive: true }); applyCyclicShift('ROW', 1, 1);`);
  g.run('resolveBoardScan()');
  assert.equal(g.run('state.piggyCount'), 1, 'bonus word is banked');
  assert.deepEqual(g.json('state.stageBonusWords'), [normalized]);
  assert.equal(g.run('state.piggyCount - pendingPiggyFlights.size'), 0,
    'HUD waits for the vault chip absorption before counting the bonus word');

  // Zero classic popups anywhere: no bottom banner, no static bonus popup, no old flight pill.
  assert.equal(g.elements.get('wordShowcase'), undefined);
  assert.equal(g.elements.get('bonusWordPopup'), undefined);
  const host = g.elements.get('game-screen');
  assert.equal(host.children.some(child => child.classList.contains('bonus-word-flight')), false,
    'no tile-anchored pill is created over the board');
  assert.equal(host.children.some(child => child.classList.contains('bonus-word-popup')), false,
    'no static bonus popup is created over the board');
  assert.equal(host.children.some(child => child.classList.contains('target-praise-ribbon')), false);

  // Exactly one vault-anchored chip, directly beneath the piggy pill (stub rect bottom = 140).
  const chips = host.children.filter(child => child.classList.contains('vault-intake-chip'));
  assert.equal(chips.length, 1, 'exactly one vault intake chip is mounted');
  const chip = chips[0];
  assert.equal(chip.querySelectorAll('.vbc-word')[0].textContent, display,
    'chip shows the crisp display word');
  assert.doesNotMatch(chip.querySelectorAll('.vbc-word')[0].textContent, /\+|خزانه|دریافت/,
    'word zone is pure: no stray leading + and no vault status glued to the word');
  assert.equal(chip.querySelectorAll('.vbc-tag')[0].textContent, '+۱',
    'filling micro-badge shows only +۱');
  assert.equal(chip.querySelectorAll('.vbc-tag')[0].classList.contains('vbc-tag--gain'), true,
    'filling micro-badge uses the emerald gain zone');
  assert.equal(chip.classList.contains('is-full'), false, 'filling chip is not in the full state');
  assert.equal(chip.listeners.click, undefined, 'filling chip is not tappable');
  assert.ok(chip.querySelectorAll('.vbc-icon')[0], 'chip carries the inline SVG sparkle icon');
  assert.ok(chip.querySelectorAll('.vbc-tag')[0].children.some(child => child.classList.contains('vbc-icon')),
    'sparkle accent lives inside the micro-badge, not next to the word');
  assert.doesNotMatch(chip.querySelectorAll('.vbc-word')[0].textContent +
    chip.querySelectorAll('.vbc-tag')[0].textContent, /\p{Extended_Pictographic}/u,
    'chip text uses zero OS emojis');
  const chipLeft = parseFloat(chip.style.left);
  assert.ok(chip.style.left.endsWith('px') && chipLeft >= 10 && chipLeft <= 390 - 10,
    'chip is clamped at least 10px from the screen edges');
  assert.equal(chip.style.top, '146.0px', 'chip sits directly beneath the piggy pill, never over the board');

  // The vault section itself uses an inline SVG icon and no OS emoji (briefcase/coin/party).
  const vaultSection = script.slice(script.indexOf('VAULT_CHIP_EMERGE_MS'), script.indexOf('const ACTION_TOAST_ICONS'));
  assert.match(vaultSection, /<svg/);
  assert.doesNotMatch(vaultSection, /💼|🪙|🎉|\p{Extended_Pictographic}/u);

  // A textless golden spark travels from the board tiles up to the vault (320ms).
  const spark = host.children.find(child => child.classList.contains('vault-bonus-spark'));
  assert.ok(spark, 'board-to-vault spark is created');
  assert.equal(spark.textContent, '', 'spark carries no text');
  assert.ok(spark.style.left.endsWith('px') && spark.style.top.endsWith('px'));

  // Readable hold: chip steady at the vault, spark gone, HUD still waiting.
  g.tick(1000);
  assert.equal(chip.isConnected, true, 'chip stays readable during the hold');
  assert.equal(chip.classList.contains('is-absorbing'), false);
  assert.equal(spark.isConnected, false, 'spark finishes its 320ms glide and is removed');
  assert.equal(g.run('state.piggyCount - pendingPiggyFlights.size'), 0,
    'HUD still waits during the readable hold');

  // Absorb phase: chip glides up into the piggy pill and fades.
  g.tick(200);
  assert.equal(chip.classList.contains('is-absorbing'), true, 'chip begins absorbing after emerge+hold');
  assert.match(chip.style.transform, /scale\(0\.75\)/);

  g.tick(320);
  assert.equal(chip.isConnected, false, 'chip DOM node is removed after absorption');
  assert.equal(g.run('bonusWordFlights.length'), 0, 'no active flight records leak');
  assert.equal(g.run('bonusVaultQueue.length'), 0, 'vault queue is drained');
  assert.equal(g.run('state.piggyCount - pendingPiggyFlights.size'), 1,
    'piggy counter settles on absorption');
  assert.equal(g.elements.get('hudPiggyText').textContent, '۱/۸');
  assert.equal(g.elements.get('piggyFill').style.transform, 'scaleX(0.1250)');
  const pulses = g.json('window.__pulses');
  assert.ok(pulses.some(p => p.id === 'piggyBtn' && p.cls === 'fx-treasure-pulse'),
    'piggy pill pulses on absorption');
  assert.ok(pulses.some(p => p.id === 'hudPiggyText' && p.cls === 'fx-piggy-count-pop'),
    'piggy counter pops on absorption');
});

test('full vault chip isolates the word, shows the gold دریافت badge, taps open piggyModal, and pulses the badge', () => {
  const g = game({ piggyCount: 8 });
  g.run(`state.mode = 'IDLE'; state.inputLocked = false;
    state.targetWords = ['کوه']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 8;
    fxSparks = () => {}; fxRing = () => {};
    showWordShowcase('کام', { isTargetWord: false, piggyGain: false, piggyCount: 8, piggyTicket: null, gained: 90, combo: 1 },
      { cells: [{ r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }] });`);
  const host = g.elements.get('game-screen');
  const chip = host.children.find(child => child.classList.contains('vault-intake-chip'));

  assert.ok(chip, 'full vault chip is mounted beneath the piggy pill');
  assert.equal(chip.querySelectorAll('.vbc-word')[0].textContent, 'کام',
    'word zone renders the pure display word');
  assert.doesNotMatch(chip.querySelectorAll('.vbc-word')[0].textContent, /\+|خزانه پر|دریافت/,
    'no vault status is glued to the word');
  const tag = chip.querySelectorAll('.vbc-tag')[0];
  assert.equal(tag.textContent, 'دریافت', 'full micro-badge shows only دریافت');
  assert.doesNotMatch(tag.textContent, /خزانه پر/, 'the old glued خزانه پر wording is gone');
  assert.equal(tag.classList.contains('vbc-tag--full'), true, 'full micro-badge uses the gold zone');
  assert.equal(chip.classList.contains('is-full'), true, 'full chip carries the tappable is-full state');
  assert.match(g.run('VAULT_CHECK_SVG'), /width="11"/, 'full badge carries an 11px SVG checkmark');
  assert.match(g.run('VAULT_SPARKLE_SVG'), /width="10"/, 'filling badge carries a 10px SVG sparkle');
  assert.equal(chip.listeners.click.length, 1, 'full chip is tappable');

  // Split-pill / spark / badge-pulse styling contract in the shipped stylesheet.
  const css = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', 'css', 'game.css'), 'utf8');
  assert.match(css, /\.vault-intake-chip\s*\{[^}]*height:\s*29px[^}]*padding:\s*3px 10px 3px 4px[^}]*linear-gradient\(180deg, #16295a, #0b1636\)[^}]*border:\s*1px solid #C9A227/s,
    'slim sapphire split-pill shell with gold border');
  assert.doesNotMatch(css.slice(css.indexOf('.vault-intake-chip {'), css.indexOf('.vault-intake-chip::before')),
    /backdrop-filter/, 'chip never pays for a backdrop blur');
  assert.match(css, /\.vault-intake-chip::before\s*\{[^}]*width:\s*6px[^}]*height:\s*6px[^}]*rotate\(45deg\)/s,
    'tiny upward caret points at the piggy badge');
  assert.match(css, /\.vault-intake-chip\.is-full\s*\{[^}]*pointer-events:\s*auto[^}]*cursor:\s*pointer/s,
    'full chip is actionable');
  assert.match(css, /\.vault-intake-chip \.vbc-word\s*\{[^}]*font-size:\s*14px/s, 'word zone is 14px');
  assert.match(css, /\.vault-intake-chip \.vbc-tag\s*\{[^}]*border-radius:\s*999px[^}]*font-size:\s*11px[^}]*tabular-nums[^}]*#12805c/s,
    'filling emerald micro-pill is tabular 11px');
  assert.match(css, /\.vbc-tag--full\s*\{[^}]*#FFE9A3[^}]*color:\s*#0B1636[^}]*font-size:\s*10\.5px/s,
    'full gold micro-pill uses dark sapphire 10.5px text');
  assert.match(css, /\.vault-bonus-spark\s*\{[^}]*width:\s*12px[^}]*#FFFBEA[^}]*#F5B427/s,
    'flying spark is a small ivory-gold stardust dot');
  assert.doesNotMatch(script, /44, 230, 200/, 'no neon-cyan treasure orb remains in the shipped script');
  assert.match(css, /#piggyBtn\.is-full::after\s*\{[^}]*piggyReadyPulse/s,
    'full badge gets the subtle golden ready-pulse');

  // Tapping the full chip opens the vault modal for the 80-coin claim.
  const modal = g.elements.get('piggyModal');
  assert.equal(modal.classList.contains('is-open'), false, 'vault modal starts closed');
  chip.listeners.click[0]();
  assert.equal(modal.classList.contains('is-open'), true, 'tapping the full chip opens piggyModal');

  // Badge ready-pulse class follows the displayed 8/8 state through updateHUD.
  g.run('state.piggyCount = 8; updateHUD();');
  assert.equal(g.elements.get('piggyBtn').classList.contains('is-full'), true,
    'badge pulses when the vault is full');
  g.run('state.piggyCount = 7; updateHUD();');
  assert.equal(g.elements.get('piggyBtn').classList.contains('is-full'), false,
    'badge pulse clears below capacity');
});

test('simultaneous bonus words queue FIFO at the vault chip without overlapping and clean up', () => {
  const g = game({ freeReveals: 0 });
  g.run(`state.mode = 'IDLE'; state.inputLocked = false;
    state.targetWords = ['کوه']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0;
    const infoA = { isTargetWord: false, piggyGain: true, piggyTicket: null, gained: 90, combo: 1 };
    const infoB = { isTargetWord: false, piggyGain: true, piggyTicket: null, gained: 90, combo: 1 };
    showWordShowcase('آچار', infoA, { cells: [{ r: 1, c: 0 }, { r: 1, c: 1 }] });
    showWordShowcase('سینی', infoB, { cells: [{ r: 2, c: 0 }, { r: 2, c: 1 }] });`);
  const host = g.elements.get('game-screen');
  const mountedChips = () => host.children.filter(child =>
    child.classList.contains('vault-intake-chip') && child.isConnected);

  // FIFO: only the first chip is mounted; the second waits in the queue.
  assert.equal(mountedChips().length, 1, 'only one vault chip is shown at a time');
  assert.equal(mountedChips()[0].querySelectorAll('.vbc-word')[0].textContent, 'آچار');
  assert.equal(g.run('bonusWordFlights.length'), 2, 'active + queued records are tracked');
  assert.equal(g.run('bonusVaultQueue.length'), 1, 'second bonus word waits in the FIFO queue');
  assert.equal(host.children.some(child => child.classList.contains('bonus-word-flight')), false,
    'queued words never spawn over-board pills');

  g.tick(1510);
  assert.equal(mountedChips().length, 1, 'second chip mounts only after the first is absorbed');
  assert.equal(mountedChips()[0].querySelectorAll('.vbc-word')[0].textContent, 'سینی',
    'FIFO order is preserved');
  assert.equal(mountedChips()[0].style.top, '146.0px', 'every chip anchors at the same vault position');
  assert.equal(g.run('bonusWordFlights.length'), 1);

  g.tick(1510);
  assert.equal(g.run('bonusWordFlights.length'), 0, 'both chips clean up after their turns');
  assert.equal(g.run('bonusVaultQueue.length'), 0);
  assert.equal(mountedChips().length, 0);

  // Forced cleanup (stage exit/reset) removes the active chip, its spark, and all timers.
  g.run(`const infoC = { isTargetWord: false, piggyGain: true, piggyTicket: null, gained: 90, combo: 1 };
    showWordShowcase('کتاب', infoC, { cells: [{ r: 1, c: 0 }] });`);
  const forced = mountedChips();
  assert.equal(forced.length, 1, 'a new chip is mounted before forced cleanup');
  const forcedSpark = host.children.find(child => child.classList.contains('vault-bonus-spark'));
  assert.ok(forcedSpark, 'spark is mounted before forced cleanup');
  g.run('clearBonusWordFlights(true)');
  assert.equal(g.run('bonusWordFlights.length'), 0, 'forced cleanup clears active flight records');
  assert.equal(g.run('bonusVaultQueue.length'), 0, 'forced cleanup drains the queue');
  assert.equal(forced[0].isConnected, false, 'forced cleanup removes the chip DOM node');
  assert.equal(forcedSpark.isConnected, false, 'forced cleanup removes the spark DOM node');
});

test('target word discovery creates zero word popups of any kind', () => {
  const g = game({ freeReveals: 0 });
  const word = 'ابر';
  const N = 4;
  const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
  [...word].forEach((letter, k) => { matrix[1][N - 1 - k] = letter; });
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0;
    state.targetWords = ['${word}'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {}; state.piggyCount = 0;
    state.grid = ${JSON.stringify(matrix)}.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    fxSparks = () => {}; fxRing = () => {}; fxShards = () => {}; fxConfetti = () => {};
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);

  g.run('resolveBoardScan()');
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), [word], 'target word is found and fills its slots');
  assert.equal(g.run('state.piggyCount'), 0, 'target words never fill the vault');
  assert.equal(g.run('bonusWordFlights.length'), 0, 'no bonus flight is created for a target word');

  const host = g.elements.get('game-screen');
  assert.equal(host.children.some(child => child.classList.contains('vault-intake-chip')), false,
    'no vault chip for target words');
  assert.equal(host.children.some(child => child.classList.contains('vault-bonus-spark')), false,
    'no vault spark for target words');
  assert.equal(host.children.some(child => child.classList.contains('bonus-word-flight')), false,
    'no over-board pill for target words');
  assert.equal(host.children.some(child => child.classList.contains('target-praise-ribbon')), false,
    'no praise ribbon for target words');
  assert.equal(host.children.some(child => child.id === 'targetPraiseRibbon'), false,
    'target praise ribbon node is never created');
  assert.equal(g.elements.get('bonusWordPopup'), undefined);
  assert.equal(g.elements.get('wordShowcase'), undefined);
});

test('all ten chests use unlocked-level boundaries and pay once across reloads', () => {
  const g = game({ level: 9 });
  const tap = `onMapClick({target:{closest: selector => selector === '.map-chest' ? mapChests[0] : null}})`;
  g.run(tap);
  assert.equal(g.run('state.coins'), 150);
  g.run('state.level = 10; updateMapStates();');
  assert.equal(g.run('mapChests[0].classList.contains("is-claimable")'), true);
  g.run(`${tap}; ${tap};`);
  assert.equal(g.saved().coins, 225);
  assert.deepEqual(g.saved().claimedChests, [10]);
  const reloaded = game(g.saved());
  reloaded.run(tap);
  assert.equal(reloaded.run('state.coins'), 225);
  g.run(`state.level = 100; mapChests.forEach(chest => onMapClick({target:{closest: () => chest}}));`);
  assert.equal(g.saved().coins, 150 + 10 * 75);
  assert.equal(g.saved().claimedChests.length, 10);
});

test('rewarded video pays 50 coins and enforces a clean 3-per-local-day cap', async () => {
  const g = game();
  assert.equal(g.run('REWARDED_AD_COINS'), 50);
  assert.equal(g.run('REWARDED_AD_DAILY_CAP'), 3);
  assert.equal(g.run('getRewardedAdUsesLeft()'), 3);
  let notifications = 0;
  const watch = coins => { assert.equal(coins, 50); notifications++; };

  for (let use = 1; use <= 3; use++) {
    const pending = g.bridge.showRewardedAd(watch);
    assert.equal(await g.bridge.showRewardedAd(), false, 'no re-entry while a video is playing');
    g.tick(3000);
    assert.equal(await pending, true);
    assert.equal(g.run('state.coins'), 150 + use * 50);
    assert.equal(g.run('state.rewardedAdCount'), use);
    assert.equal(g.run('getRewardedAdUsesLeft()'), 3 - use);
  }
  assert.equal(notifications, 3);
  // 4th video of the day: refused, nothing plays, nothing is paid
  assert.equal(await g.bridge.showRewardedAd(), false);
  g.tick(3000);
  assert.equal(g.run('state.coins'), 300);
  g.run('syncShopUI();');
  assert.equal(g.elements.get('rewardedAdBtn').disabled, true);
  assert.equal(g.elements.get('rewardedAdBadge').textContent, 'تکمیل شد');
  assert.equal(g.elements.get('rewardedAdLeft').textContent, 'باقی‌مانده امروز: ۰ از ۳');
  assert.equal(g.elements.get('rewardedAdNote').textContent, '• فردا دوباره فعال می‌شود');

  // the cap survives a reload on the same local day …
  const sameDay = game(g.saved());
  assert.equal(sameDay.run('getRewardedAdUsesLeft()'), 0);
  assert.equal(await sameDay.bridge.showRewardedAd(), false);
  assert.equal(sameDay.run('state.coins'), 300);
  // … and resets on the next local day
  sameDay.tick(24 * 60 * 60 * 1000);
  assert.equal(sameDay.run('getRewardedAdUsesLeft()'), 3);
  const next = sameDay.bridge.showRewardedAd();
  sameDay.tick(3000);
  assert.equal(await next, true);
  assert.equal(sameDay.run('state.coins'), 350);
  assert.equal(sameDay.run('state.rewardedAdCount'), 1);
});

test('closing the ad early never grants coins nor counts a use', async () => {
  const g = game();
  const pending = g.bridge.showRewardedAd();
  g.tick(1000);
  g.run('closeModal(document.getElementById("rewardedAdModal"))');
  assert.equal(await pending, false);
  g.tick(5000);
  assert.equal(g.run('state.coins'), 150);
  assert.equal(g.run('state.rewardedAdCount'), 0);
  assert.equal(g.run('getRewardedAdUsesLeft()'), 3);
  assert.equal(g.elements.get('rewardedAdBtn').disabled, false);
});

test('SHOP_CATALOG: six Cafe Bazaar / Myket SKUs priced in Toman, three coin packs, no stars', () => {
  const g = game();
  const catalog = g.json('SHOP_CATALOG.map(p => ({ ...p }))');
  assert.deepEqual(catalog.map(p => p.sku), ['vip_1m', 'vip_3m', 'starter_pack', 'coins_400', 'coins_1200', 'coins_3500']);
  assert.equal(catalog.length, 6);
  assert.deepEqual(catalog.map(p => p.kind), ['vip', 'vip', 'starter', 'coins', 'coins', 'coins']);
  assert.deepEqual(catalog.map(p => p.toman), [59000, 129000, 29000, 29000, 69000, 149000]);
  assert.deepEqual(catalog.filter(p => p.kind === 'coins').map(p => p.coins), [400, 1200, 3500]);
  assert.deepEqual(catalog.filter(p => p.kind === 'vip').map(p => p.days), [30, 90]);
  assert.equal(catalog.find(p => p.sku === 'starter_pack').freeReveals, 3);
  assert.equal(catalog.find(p => p.sku === 'vip_3m').badge, '۲۷٪ تخفیف');
  assert.equal(catalog.find(p => p.sku === 'coins_1200').badge, 'پرطرفدارترین');
  assert.equal(catalog.find(p => p.sku === 'coins_1200').featured, true);
  assert.equal(catalog.find(p => p.sku === 'coins_3500').badge, 'بهترین ارزش');
  catalog.forEach(p => {
    assert.match(p.sku, /^[a-z][a-z0-9_]*$/, 'store-safe sku');
    assert.equal(p.stars, undefined, 'no Star pricing anywhere');
    assert.equal(typeof p.title, 'string');
  });
  assert.equal(g.run('Object.isFrozen(SHOP_CATALOG)'), true);
  assert.equal(g.run('SHOP_CATALOG.every(Object.isFrozen)'), true);
  assert.deepEqual(g.json('COIN_PRODUCTS'), { coins_400: 400, coins_1200: 1200, coins_3500: 3500 });
  assert.equal(g.run('getShopProduct("vip_3m").toman'), 129000);
  assert.equal(g.run('getShopProduct("starter_750")'), null, 'the Star-era sku is retired');
  assert.equal(g.run('formatTomanPrice(59000)'), '۵۹,۰۰۰ تومان');
  assert.equal(g.run('formatTomanPrice(149000)'), '۱۴۹,۰۰۰ تومان');
  assert.equal(g.run('formatPersianAmount(1200)'), '۱,۲۰۰');
  for (const gone of ['SHOP_PACKS', 'getShopPack', 'formatShopCoins', 'AD_REWARD', 'AD_COOLDOWN_MS']) {
    assert.equal(g.run(`typeof ${gone}`), 'undefined', `${gone} is removed`);
  }

  // the markup is a pure projection of the catalog
  assert.deepEqual([...html.matchAll(/data-sku="([^"]+)"/g)].map(m => m[1]),
    ['vip_1m', 'starter_pack', 'coins_400', 'coins_1200', 'coins_3500']);
  assert.deepEqual([...html.matchAll(/data-plan="([^"]+)"/g)].map(m => m[1]), ['vip_1m', 'vip_3m']);
  const shop = html.slice(html.indexOf('id="shopModal"'), html.indexOf('<!-- STAGE TABLET MODAL'));
  assert.doesNotMatch(shop, /ستاره|⭐|icoTelegramStar|data-pack-price|۶۰ سکه|pack_300|pack_1000|pack_2500|pack_6000|starter_750/);
  assert.doesNotMatch(shop, /\p{Extended_Pictographic}/u, 'the shop uses inline SVG emblems, not OS emojis');
  for (const text of ['فروشگاه زرّین', 'اشتراک زرّین', '۱ ماهه', '۳ ماهه', 'data-plan-badge',
    'بدون تبلیغات', 'روزانه ۵۰ سکه + ۱ کشف', '۱.۵× سکه‌ی مراحل', 'نشان طلایی برترین‌ها', 'بدون تمدید خودکار • کاملاً اختیاری',
    'فعال‌سازی اشتراک زرّین', '۵۹,۰۰۰ تومان',
    'گنجینه‌ی آغازین', 'فقط یک‌بار • ۲× ارزش', '۳</b><span>کشف حرف رایگان',
    'بسته‌های سکه', 'کیسه طلا', 'صندوقچه محبوب', 'پرطرفدارترین', '+۲۰٪ هدیه', 'خزانه‌ی زرّین', '+۵۰٪ هدیه',
    'سکه رایگان • تماشای ویدیو', 'حالت پیش‌نمایش فعال است • خرید بدون کسر هزینه']) {
    assert.ok(shop.includes(text), `shop copy present: ${text}`);
  }
  assert.doesNotMatch(shop, /شاهنشاهی|سلطنتی|شاهانه/, 'shop markup has zero royal/monarchical wording');
  assert.doesNotMatch(shop, /حذف کامل تبلیغات|تاج طلایی در جدول برترین‌ها/, 'old multi-line perk labels are retired');
  for (const emblem of ['icoVipCrest', 'icoVipNoAds', 'icoVipRation', 'icoVipBoost', 'icoVipCrown', 'icoVipCheck',
    'icoFreeReveal', 'icoShopStarter', 'icoShopPouch', 'icoShopChest', 'icoShopVault', 'icoShopPlay', 'icoShopCoffer',
    'shopFrieze', 'royalFriezeGold', 'royalLotusRim', 'royalLotusBoss']) {
    assert.equal((html.match(new RegExp(`id="${emblem}"`, 'g')) || []).length, 1, `${emblem} is defined exactly once`);
  }
  // every <use href="#…"> / url(#…) in the page resolves to a definition (e.g. the piggy chest fallback)
  const definedIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const dangling = [...new Set([...html.matchAll(/(?:href="#|url\(#)([\w-]+)/g)].map(m => m[1]).filter(id => !definedIds.has(id)))];
  assert.deepEqual(dangling, [], 'no dangling SVG references');
  // the #dailyModal keeps its own inline, percent-anchored frieze pattern exactly as before
  assert.equal((html.match(/<pattern id="dmnFrieze" x="50%"/g) || []).length, 1);
  assert.match(html, /<link rel="stylesheet" href="css\/royal-shop\.css" \/>/);
});

test('all three coin packs credit their exact amounts and persist cleanly; VIP and reveals stay untouched', async () => {
  const g = game({ freeReveals: 0 });
  const expected = { coins_400: 400, coins_1200: 1200, coins_3500: 3500 };
  let total = 150;
  for (const [sku, coins] of Object.entries(expected)) {
    assert.equal(await g.bridge.purchaseProduct(sku, coins), true);
    total += coins;
    assert.equal(g.run('state.coins'), total);
    assert.equal(g.saved().coins, total);
    assert.equal(g.run('state.vipExpiresAt'), 0, 'coin packs never touch VIP');
    assert.equal(g.run('getFreeReveals()'), 0, 'coin packs never grant free reveals');
  }
  assert.equal(await g.bridge.purchaseProduct('coins_400', 9999), false, 'a mismatched coin amount is refused');
  assert.equal(await g.bridge.purchaseProduct('coins_400'), true, 'the catalog amount is the default');
  assert.equal(await g.bridge.purchaseProduct('unknown', 300), false);
  assert.equal(await g.bridge.purchaseProduct('starter_750', 750), false, 'retired Star-era sku');
  assert.equal(g.run('state.coins'), 5650);
  const reloaded = game(g.saved());
  assert.equal(reloaded.run('state.coins'), 5650);
  assert.equal(reloaded.saved().coins, 5650);
});

test('starter_pack grants 750 coins + 3 free reveals exactly once, then disappears for good', async () => {
  const g = game({ freeReveals: 0 });
  assert.equal(g.run('state.starterPackPurchased'), false);
  assert.equal(await g.bridge.purchaseProduct('starter_pack'), true);
  assert.equal(g.run('state.starterPackPurchased'), true);
  assert.equal(g.saved().starterPackPurchased, true);
  assert.equal(g.saved().starterPackClaimed, true, 'the legacy key is mirrored for older builds');
  assert.equal(g.saved().v, 5);
  assert.equal(g.run('state.coins'), 900);
  assert.equal(g.run('getFreeReveals()'), 3);
  assert.equal(g.saved().freeReveals, 3);
  assert.equal(await g.bridge.purchaseProduct('starter_pack'), false);
  assert.equal(g.run('state.coins'), 900);
  assert.equal(g.run('getFreeReveals()'), 3, 'a second purchase grants nothing');

  const reloaded = game(g.saved());
  assert.equal(reloaded.run('state.starterPackPurchased'), true);
  assert.equal(reloaded.run('getFreeReveals()'), 3);
  assert.equal(reloaded.run('state.coins'), 900);
  assert.equal(await reloaded.bridge.purchaseProduct('starter_pack'), false);
  reloaded.run('syncShopUI();');
  assert.equal(reloaded.elements.get('shopStarterCard').hidden, true, 'purchased ⇒ the card is gone');
  assert.equal(reloaded.packs.find(p => p.dataset.sku === 'starter_pack').disabled, true);

  // a legacy save written by the Star-era build still hides the one-time offer
  assert.equal(game({ starterPackClaimed: true }).run('state.starterPackPurchased'), true);
  assert.equal(game({ starterPackClaimed: true, coins: 900 }).run('syncShopUI(), document.getElementById("shopStarterCard").hidden'), true);

  // fresh purchase: the card animates out and is hidden right after
  const fresh = game({ freeReveals: 0 });
  await fresh.bridge.purchaseProduct('starter_pack');
  const card = fresh.elements.get('shopStarterCard');
  assert.equal(card.classList.contains('is-claimed'), true);
  fresh.tick(600);
  assert.equal(card.hidden, true);
});

test('shop UI syncs Toman prices, the ۱/۳ ماهه switch, the ad counter and the sandbox caption', () => {
  const g = game();
  g.run('syncShopUI();');
  assert.equal(g.run('SHOP_SANDBOX_MODE'), true);
  assert.equal(g.elements.get('shopModeNote').textContent, 'حالت پیش‌نمایش فعال است • خرید بدون کسر هزینه');
  assert.equal(g.elements.get('shopCoinBalance').textContent, '۱۵۰');
  assert.equal(g.elements.get('rewardedAdBadge').textContent, '+۵۰ سکه');
  assert.equal(g.elements.get('rewardedAdLeft').textContent, 'باقی‌مانده امروز: ۳ از ۳');
  assert.equal(g.elements.get('rewardedAdBtn').disabled, false);
  const bySku = sku => g.packs.find(p => p.dataset.sku === sku);
  assert.equal(bySku('starter_pack').querySelector('[data-product-price]').textContent, '۲۹,۰۰۰ تومان');
  assert.deepEqual([400, 1200, 3500].map(c => bySku(`coins_${c}`).querySelector('[data-product-price]').textContent),
    ['۲۹,۰۰۰ تومان', '۶۹,۰۰۰ تومان', '۱۴۹,۰۰۰ تومان']);
  assert.equal(bySku('coins_3500').dataset.coins, '3500');
  assert.equal(bySku('coins_1200').querySelector('[data-pack-coins]').textContent, '۱,۲۰۰');
  assert.equal(bySku('starter_pack').querySelector('[data-pack-coins]').textContent, '۷۵۰');

  // the VIP CTA follows the selected plan
  const cta = g.elements.get('shopVipCta');
  assert.equal(g.elements.get('shopVipCard').dataset.vip, 'offer');
  assert.equal(cta.dataset.sku, 'vip_1m');
  assert.equal(cta.querySelector('[data-product-price]').textContent, '۵۹,۰۰۰ تومان');
  assert.equal(cta.querySelector('[data-cta-label]').textContent, 'فعال‌سازی اشتراک زرّین');
  assert.equal(cta.getAttribute('aria-label'), 'فعال‌سازی اشتراک زرّین • ۵۹,۰۰۰ تومان');
  assert.equal(g.elements.get('shopVipTitle').textContent, 'اشتراک زرّین');
  assert.equal(g.run('getShopProduct("coins_3500").title'), 'خزانه‌ی زرّین');
  assert.deepEqual(g.planTabs.map(t => t.getAttribute('aria-selected')), ['true', 'false']);
  assert.equal(g.planTabs[1].querySelector('[data-plan-badge]').textContent, '۲۷٪ تخفیف');
  assert.equal(g.planTabs[0].querySelector('[data-plan-badge]').textContent, '');
  assert.equal(g.run("selectVipPlan('vip_3m')"), true);
  assert.equal(cta.dataset.sku, 'vip_3m');
  assert.equal(cta.querySelector('[data-product-price]').textContent, '۱۲۹,۰۰۰ تومان');
  assert.equal(cta.getAttribute('aria-label'), 'فعال‌سازی اشتراک زرّین • ۱۲۹,۰۰۰ تومان');
  assert.deepEqual(g.planTabs.map(t => t.getAttribute('aria-selected')), ['false', 'true']);
  assert.equal(g.run("selectVipPlan('coins_400')"), false, 'only VIP plans can be selected');
  assert.equal(cta.dataset.sku, 'vip_3m');
});

test('VIP shop copy uses زرّین consistently across offer, active, ration, renewal and purchase toast', async () => {
  const g = game();
  g.run('window.__vipToasts = []; showToast = (msg, type) => window.__vipToasts.push({ msg, type }); syncShopUI();');
  assert.equal(g.elements.get('shopVipTitle').textContent, 'اشتراک زرّین');

  assert.equal(await g.bridge.purchaseProduct('vip_1m'), true);
  assert.equal(g.elements.get('shopVipTitle').textContent, 'اشتراک زرّین فعال');
  assert.deepEqual(g.json('window.__vipToasts.map(t => t.msg)'), ['اشتراک زرّین فعال شد! (۳۰ روز)']);
  assert.match(g.elements.get('shopVipClaimLabel').innerHTML, /دریافت جیره‌ی امروز/);
  assert.match(g.elements.get('shopVipClaimLabel').innerHTML, /shop-claim-chip/);

  assert.equal(g.run('claimVipRationFromShop()'), true);
  assert.equal(g.elements.get('shopVipClaimLabel').innerHTML, 'جیره‌ی امروز دریافت شد');

  assert.equal(g.run('toggleVipRenewal()'), true);
  const cta = g.elements.get('shopVipCta');
  assert.equal(g.elements.get('shopVipCard').classList.contains('is-renewing'), true);
  assert.equal(g.elements.get('shopVipTitle').textContent, 'اشتراک زرّین فعال');
  assert.equal(cta.querySelector('[data-cta-label]').textContent, 'تمدید اشتراک زرّین');
  assert.equal(cta.getAttribute('aria-label'), 'تمدید اشتراک زرّین • ۵۹,۰۰۰ تومان');
  assert.equal(g.elements.get('shopVipRenewBtn').textContent, 'بازگشت');
  assert.equal(g.run("selectVipPlan('vip_3m')"), true);
  assert.equal(cta.querySelector('[data-cta-label]').textContent, 'تمدید اشتراک زرّین');
  assert.equal(cta.querySelector('[data-product-price]').textContent, '۱۲۹,۰۰۰ تومان');
  assert.equal(cta.getAttribute('aria-label'), 'تمدید اشتراک زرّین • ۱۲۹,۰۰۰ تومان');

  assert.doesNotMatch(JSON.stringify(g.run('window.__vipToasts')), /شاهنشاهی|سلطنتی|شاهانه/);
});

test('SDK rewards are idempotent and failed native purchases do not fall back to test mode', async () => {
  const g = game();
  assert.equal(g.bridge.attachSDK({
    showRewardedAd(reward, cancel) { reward(); reward(); cancel(); return Promise.resolve(true); },
    purchaseProduct: () => Promise.reject(new Error('Canceled'))
  }), true);
  assert.equal(g.elements.get('shopModeNote').textContent, 'پرداخت امن از طریق کافه‌بازار / مایکت');
  assert.equal(await g.bridge.showRewardedAd(), true);
  assert.equal(g.saved().coins, 200);
  assert.equal(await g.bridge.purchaseProduct('coins_400', 400), false);
  assert.equal(g.saved().coins, 200);
  assert.equal(g.run('state.vipExpiresAt'), 0);
});

test('native purchase waits for store confirmation, blocks reentry, and times out safely', async () => {
  const g = game();
  const calls = [];
  let confirm;
  g.bridge.attachSDK({ showRewardedAd: () => false, purchaseProduct: (sku, coins) => { calls.push([sku, coins]); return new Promise(resolve => { confirm = resolve; }); } });
  const pending = g.bridge.purchaseProduct('coins_400', 400);
  assert.equal(await g.bridge.purchaseProduct('coins_1200', 1200), false);
  assert.equal(g.bridge.attachSDK(null), false);
  assert.deepEqual(calls, [['coins_400', 400]]);
  confirm(true);
  assert.equal(await pending, true);
  assert.equal(g.saved().coins, 550);
  const vip = g.bridge.purchaseProduct('vip_1m');
  g.tick(120000);
  assert.equal(await vip, false, 'a store that never answers never grants VIP');
  confirm(true);
  await Promise.resolve();
  assert.equal(g.run('state.vipExpiresAt'), 0);
  assert.equal(g.saved().coins, 550);
});

test('shop cards, the plan switch, the ration button and the menu piggy control are bound to live handlers', async () => {
  const g = game({ freeReveals: 0 });
  g.run('bindMenuEvents();');
  g.elements.get('menuPiggyBtn').listeners.click[0]();
  assert.equal(g.elements.get('piggyModal').classList.contains('is-open'), true);
  const pouch = g.packs.find(pack => pack.dataset.sku === 'coins_400');
  await pouch.listeners.click[0]();
  assert.equal(g.saved().coins, 550);
  const vip = g.packs.find(pack => pack.dataset.sku === 'vip_1m');
  await vip.listeners.click[0]();
  assert.equal(g.run('isVipActive()'), true);
  assert.equal(g.run('getVipDaysRemaining()'), 30);
  assert.equal(g.planTabs[1].listeners.click[0](), true);
  assert.equal(g.elements.get('shopVipCta').dataset.sku, 'vip_3m');
  assert.equal(g.elements.get('shopVipClaimBtn').listeners.click[0](), true);
  assert.equal(g.run('getFreeReveals()'), 1);
  assert.equal(g.run('state.coins'), 600);
  assert.equal(g.elements.get('shopVipClaimBtn').disabled, true);
  assert.equal(g.elements.get('shopVipClaimBtn').classList.contains('is-claimed'), true);
  assert.equal(g.elements.get('shopVipClaimLabel').innerHTML, 'جیره‌ی امروز دریافت شد');
  assert.equal(g.elements.get('shopVipRenewBtn').listeners.click[0](), true);
  assert.equal(g.elements.get('shopVipCard').classList.contains('is-renewing'), true);
  const ad = g.elements.get('rewardedAdBtn').listeners.click[0]();
  g.tick(3000);
  await ad;
  assert.equal(g.saved().coins, 650);
  assert.equal(g.elements.get('rewardedAdBtn').disabled, false);
  assert.equal(g.elements.get('rewardedAdLeft').textContent, 'باقی‌مانده امروز: ۲ از ۳');
});

test('VIP activates for 30 or 90 days, stacks renewals, expires, and drives the interstitial-ads hook', async () => {
  const g = game({ freeReveals: 0 });
  assert.equal(g.run('isVipActive()'), false);
  assert.equal(g.run('getVipDaysRemaining()'), 0);
  assert.equal(g.run('canClaimVipDailyRation()'), false);
  assert.equal(g.run('areInterstitialAdsDisabled()'), false);
  assert.equal(g.bridge.areInterstitialAdsDisabled(), false);
  assert.equal(await g.bridge.purchaseProduct('vip_1m'), true);
  assert.equal(g.run('isVipActive()'), true);
  assert.equal(g.run('getVipDaysRemaining()'), 30);
  assert.equal(g.run('state.vipExpiresAt'), 100000 + 30 * 86400000);
  assert.equal(g.saved().vipExpiresAt, 100000 + 30 * 86400000);
  assert.equal(g.run('state.coins'), 150, 'VIP grants no coins directly');
  assert.equal(g.run('getFreeReveals()'), 0);
  assert.equal(g.run('areInterstitialAdsDisabled()'), true);
  assert.equal(g.bridge.areInterstitialAdsDisabled(), true);

  // 29 full days later one day is left and the perk still holds
  g.tick(29 * 86400000);
  assert.equal(g.run('getVipDaysRemaining()'), 1);
  assert.equal(g.run('isVipActive()'), true);

  // a renewal stacks on top of the remaining time
  assert.equal(await g.bridge.purchaseProduct('vip_3m'), true);
  assert.equal(g.run('getVipDaysRemaining()'), 91);
  // persists across a reload (a fresh profile starts its own clock 29 days earlier)
  const reloaded = game(g.saved());
  assert.equal(reloaded.run('isVipActive()'), true);
  assert.equal(reloaded.run('getVipDaysRemaining()'), 120);
  reloaded.tick(29 * 86400000);
  assert.equal(reloaded.run('getVipDaysRemaining()'), 91);
  assert.equal(reloaded.run('areInterstitialAdsDisabled()'), true);

  // the moment it expires every hook switches off together
  reloaded.tick(91 * 86400000);
  assert.equal(reloaded.run('isVipActive()'), false);
  assert.equal(reloaded.run('getVipDaysRemaining()'), 0);
  assert.equal(reloaded.run('areInterstitialAdsDisabled()'), false);
  assert.equal(reloaded.run('canClaimVipDailyRation()'), false);
  reloaded.run('syncShopUI();');
  assert.equal(reloaded.elements.get('shopVipCard').dataset.vip, 'offer');
  assert.equal(game({ coins: 5 }).run('isVipActive()'), false, 'legacy saves without VIP fields are inactive');
});

test('VIP daily ration grants 50 coins + 1 free reveal once per local calendar day', async () => {
  const g = game({ freeReveals: 0 });
  assert.equal(g.run('canClaimVipDailyRation()'), false, 'no VIP, no ration');
  assert.equal(g.run('claimVipDailyRation()'), null);
  await g.bridge.purchaseProduct('vip_1m');
  assert.equal(g.run('canClaimVipDailyRation()'), true);
  assert.deepEqual(g.json('claimVipDailyRation()'), { coins: 50, freeReveals: 1, day: g.run('localDayKey()') });
  assert.equal(g.run('state.coins'), 200);
  assert.equal(g.run('getFreeReveals()'), 1);
  assert.equal(g.saved().vipLastClaimDate, g.run('localDayKey()'));
  assert.equal(g.run('canClaimVipDailyRation()'), false);
  assert.equal(g.run('claimVipDailyRation()'), null, 'a second claim on the same day is refused');
  assert.equal(g.run('state.coins'), 200);
  assert.equal(g.run('getFreeReveals()'), 1);

  // the claim marker survives a reload on the same day …
  const same = game(g.saved());
  assert.equal(same.run('canClaimVipDailyRation()'), false);
  // … and a new local day unlocks the ration again
  same.tick(24 * 60 * 60 * 1000);
  assert.equal(same.run('canClaimVipDailyRation()'), true);
  same.run('claimVipDailyRation()');
  assert.equal(same.run('state.coins'), 250);
  assert.equal(same.run('getFreeReveals()'), 2);
});

test('VIP multiplies the campaign stage reward by 1.5 (rounded) and flags the victory badge', () => {
  const solve = level => `buildObjectiveSlots = () => {}; resizeCanvas = () => {}; scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {}; fxConfetti = () => {}; SFX.victoryFanfare = () => {};
    state.level = ${level}; state.targetWords = ['ابر'];
    state.foundTargets = new Set(['ابر']); state.mode = 'IDLE'; slotRevealQueue = 0;
    checkLevelCompletion(); openVictoryModal();`;

  const plain = game();
  assert.deepEqual(plain.json('[15, 16, 18, 20, 25, 29, 30, 0].map(n => getVipStageCoins(n))'), [15, 16, 18, 20, 25, 29, 30, 0],
    'without VIP the reward is untouched');
  plain.run(solve(5));
  assert.equal(plain.run('state.coins'), 150 + 16 + 50, 'non-VIP payout is exactly as before');
  assert.equal(plain.elements.get('victoryCoins').textContent, '+۱۶ سکه');
  assert.equal(plain.elements.get('victoryVipBadge').hidden, true, 'no badge without VIP');

  const vip = game();
  vip.run('activateVip(30);');
  assert.deepEqual(vip.json('[15, 16, 18, 20, 25, 29, 30].map(n => getVipStageCoins(n))'), [23, 24, 27, 30, 38, 44, 45]);
  vip.run(solve(5));
  assert.equal(vip.run('state.coins'), 150 + 24 + 50, 'stage reward ×1.5, the milestone chest stays 50');
  assert.equal(vip.elements.get('victoryCoins').textContent, '+۲۴ سکه');
  assert.equal(vip.elements.get('victoryVipBadge').hidden, false, 'the VIP ×۱.۵ badge shows');
  vip.run('closeModal(document.getElementById("victoryModal")); state.level = 6; state.mode = "IDLE"; slotRevealQueue = 0;');
  vip.run(`state.foundTargets = new Set(['ابر']); checkLevelCompletion(); openVictoryModal();`);
  assert.equal(vip.elements.get('victoryVipBadge').hidden, false);

  // practice / daily boards never pay out, with or without VIP
  const practice = game();
  practice.run(`activateVip(30); state.practiceLevel = 7; ${solve(5)}`);
  assert.equal(practice.run('state.coins'), 150);
});

test('victory presentation tiers, non-repeating handcrafted copy, and neutral zero-coin practice label stay presentation-only', () => {
  const g = game();
  for (const [level, bonus, assistanceUsed, tier] of [[4, 0, 1, 1], [4, 0, 0, 2], [4, 1, 0, 3], [5, 0, 0, 3], [5, 2, 1, 1]]) {
    const fixture = JSON.stringify({ level, bonus, assistanceUsed, reward: 0 });
    let previous;
    for (let i = 0; i < 20; i++) {
      const result = g.json(`selectVictoryPresentation(${fixture})`);
      assert.equal(result.tier, tier);
      assert.equal(result.hasCoins, false);
      for (const key of ['headline', 'rank', 'praise', 'highlight']) assert.ok(result[key].trim());
      if (previous) for (const key of ['headline', 'rank', 'praise']) assert.notEqual(result[key], previous[key]);
      previous = result;
    }
  }
  assert.equal(g.run('selectVictoryPresentation({level: 4, bonus: 0, assistanceUsed: 0, reward: 16}).hasCoins'), true);
  g.run(`pendingVictoryAssistance = 0;
    pendingVictory = {level: 4, reward: 0, bonus: 0, score: 250, solved: 2, total: 2}; openVictoryModal();`);
  assert.equal(g.elements.get('victoryCoins').textContent, 'تمرین آزاد');
  assert.equal(g.elements.get('victoryRewardPill').classList.contains('is-prestige'), true);
  assert.equal(g.elements.get('victoryModal').dataset.category, 'general');
  assert.equal(g.elements.get('victoryEyebrow').textContent, 'مرحله ۴');
  assert.ok(!/\+/.test(g.elements.get('victoryCoins').textContent), 'never renders +۰ for a zero-coin session');
  assert.equal(g.elements.get('sumScore').textContent, '۲۵۰');
  assert.equal(g.elements.get('victoryModal').dataset.tier, 2);
  g.run('victoryAssistanceUsed = 3; loadLevel(4, 0);');
  assert.equal(g.run('victoryAssistanceUsed'), 0);
  g.run('loadLevel(4, 0, {keepProgress: true});');
  assert.equal(g.run('victoryAssistanceUsed'), 1, 'unknown resumed history never claims a clean clear');
});

test('a free reveal is consumed before the 40-coin cost and the dock pill switches to «رایگان (N)»', () => {
  const g = game({ coins: 10, freeReveals: 0 });
  const setup = `state.targetWords = ['ابر']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.revealedClues = {}; state.lastRevealedClueWord = null; state.mode = 'IDLE'; state.inputLocked = false;`;

  // default state: the pill is never rewritten (zero-diff guarantee for the campaign dock)
  g.run('updateHUD();');
  const badge = g.elements.get('btnReveal').querySelector('.cost-badge');
  assert.equal(badge.className, '');
  assert.equal(badge.querySelector('b').textContent, '', 'the static ۴۰ markup is left exactly as authored');
  assert.equal(badge.querySelector('.coin-mini').className, '');
  assert.equal(g.elements.get('btnReveal').classList.contains('is-locked'), true, '10 coins < 40 → locked');

  // no free reveals and too few coins → refused
  g.run(`window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type }); ${setup} triggerRevealWord();`);
  assert.equal(g.run('state.revealedClues["ابر"]'), undefined);
  assert.equal(g.run('window.__toasts.length'), 0, 'no duplicate center toast: merged pill carries the insufficient-coins line');
  assert.equal(g.elements.get('rewardedBoosterPill').classList.contains('is-on'), true, 'compact pill opens under the cap');
  assert.equal(g.elements.get('rewardedPillTitle').textContent, 'کشف حرف رایگان!');
  assert.equal(g.elements.get('rewardedPillCost').textContent, '۴۰');
  assert.equal(g.elements.get('rewardedPillQuota').textContent, '۲/۲');

  // two free reveals in stock → emerald/gold pill, button unlocked
  g.run('grantFreeReveals(2); updateHUD();');
  assert.equal(badge.classList.contains('is-free'), true);
  assert.equal(badge.querySelector('b').textContent, 'رایگان (۲)');
  assert.equal(badge.querySelector('.coin-mini').classList.contains('is-hidden'), true);
  assert.equal(g.elements.get('btnReveal').classList.contains('is-locked'), false);
  assert.equal(g.elements.get('btnReveal').getAttribute('aria-label'), 'کشف حرف — رایگان (۲ کشف رایگان باقی‌مانده)');

  g.run(`${setup} triggerRevealWord();`);
  assert.equal(g.run('state.coins'), 10, 'no coins charged');
  assert.equal(g.run('getFreeReveals()'), 1);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1, 'a clue letter is revealed all the same');
  assert.equal(badge.querySelector('b').textContent, 'رایگان (۱)');

  g.run(`${setup} triggerRevealWord();`);
  assert.equal(g.run('state.coins'), 10);
  assert.equal(g.run('getFreeReveals()'), 0);
  // stock exhausted → the normal ۴۰ pill returns seamlessly
  assert.equal(badge.classList.contains('is-free'), false);
  assert.equal(badge.querySelector('b').textContent, '۴۰');
  assert.equal(badge.querySelector('.coin-mini').classList.contains('is-hidden'), false);
  assert.equal(g.elements.get('btnReveal').classList.contains('is-locked'), true, '10 coins < 40 → locked again');
  assert.match(g.elements.get('btnReveal').getAttribute('aria-label'), /\(۴۰ سکه\)$/);

  // with coins AND free reveals the free one still goes first, then the 40 coins
  const both = game({ coins: 200, freeReveals: 0 });
  both.run(`grantFreeReveals(1); ${setup} triggerRevealWord();`);
  assert.equal(both.run('state.coins'), 200);
  assert.equal(both.run('getFreeReveals()'), 0);
  both.run(`${setup} triggerRevealWord();`);
  assert.equal(both.run('state.coins'), 160);
  assert.equal(both.saved().freeReveals, 0);
  assert.equal(game(both.saved()).run('getFreeReveals()'), 0, 'the inventory persists');

  // guards + the practice snapshot carries it like coins
  assert.equal(g.run('grantFreeReveals(-3)'), 0);
  assert.equal(g.run('consumeFreeReveal()'), false);
  g.run('grantFreeReveals(2); beginPractice(1);');
  g.run('consumeFreeReveal();');
  assert.equal(g.run('getFreeReveals()'), 1);
  assert.equal(g.saved().freeReveals, 2, 'practice spending never reaches the real save');
  g.run('exitPracticeMode();');
  assert.equal(g.run('getFreeReveals()'), 2, 'and is restored on exit');
});

test('the golden VIP crown renders only beside the VIP player\'s own row in the nightly leaderboard', () => {
  const g = game();
  const me = { id: 'local-player', name: 'شما', movesUsed: 4, durationMs: 92000, completedAt: 1000, medal: 'diamond', isCurrentUser: true };
  const other = { ...me, id: 'rival', name: 'رقیب', isCurrentUser: false };
  const row = entry => g.run(`tonightRowHtml(${JSON.stringify(entry)}, 2, 'someone')`);
  assert.doesNotMatch(row(me), /dln-vip-crown/, 'no VIP → no crown');
  assert.match(row(me), /<span class="dln-name"><bdi>شما<\/bdi><\/span>/, 'the non-VIP row markup is unchanged');
  g.run('activateVip(30);');
  assert.match(row(me), /<span class="dln-name-line" title="اشتراک زرّین"><svg class="dln-vip-crown" viewBox="0 0 24 18" aria-hidden="true" focusable="false"><use href="#icoVipCrown"\/><\/svg><bdi>شما<\/bdi><\/span>/);
  assert.doesNotMatch(row(other), /dln-vip-crown/, 'other players never get the crown');
  g.tick(31 * 86400000);
  assert.doesNotMatch(row(me), /dln-vip-crown/, 'expired VIP → the crown disappears');
});

test('reveal power-up is priced at 40 coins in the shared cost table and the dock stays balanced', () => {
  const g = game();
  assert.equal(g.run('POWER_UP_COSTS.reveal'), 40);
  assert.equal(g.run('POWER_UP_COSTS.hint'), 20);
  assert.equal(g.run('POWER_UP_COSTS.shuffle'), 15);
  assert.equal(g.run('Object.isFrozen(POWER_UP_COSTS)'), true);
  assert.equal(g.run('POWER_COSTS.btnReveal'), 40);
  assert.equal(g.run('POWER_COSTS.btnHint'), 20);
  assert.equal(g.run('POWER_COSTS.btnShuffle'), 15);
  assert.equal(g.run('revealWordCost()'), 40);

  const dock = html.slice(html.indexOf('id="btnReveal"'), html.indexOf('id="btnHint"'));
  assert.match(dock, /<span class="power-title">کشف حرف<\/span>/);
  assert.match(dock, /aria-label="کشف حرف/);
  assert.match(dock, /<b>۴۰<\/b>/);
  assert.match(dock, /power-svg--reveal/);
  assert.doesNotMatch(dock, /power-tag|۳×۳|bomb/i);
  assert.doesNotMatch(html, /id="btnBomb"|id="bombPromptBanner"|id="cancelBombBtn"/);
  assert.match(script, /getElementById\('btnReveal'\)\.addEventListener\('click', triggerRevealWord\)/);
  assert.doesNotMatch(script, /toggleBombMode|executeBombAt|playBombBlast|cancelBombMode/);
});

test('spendEconomyCoins deducts atomically, flushes the save, and refuses when short', () => {
  const g = game({ coins: 100 });
  assert.equal(g.run('spendEconomyCoins(40)'), true);
  assert.equal(g.run('state.coins'), 60);
  assert.equal(g.saved().coins, 60);
  assert.equal(g.run('spendEconomyCoins(61)'), false);
  assert.equal(g.run('state.coins'), 60);
  assert.equal(g.saved().coins, 60);
  assert.equal(g.run('spendEconomyCoins(60)'), true);
  assert.equal(g.run('state.coins'), 0);
  assert.equal(g.saved().coins, 0);
  assert.equal(g.run('spendEconomyCoins(-10)'), true);
  assert.equal(g.run('state.coins'), 0);
});

test('reveal refuses when coins are short without charging or touching the board', () => {
  const g = game({ coins: 39, freeReveals: 0 });
  g.run(`window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
    state.targetWords = ['ابر'];
    state.foundTargets = new Set();
    state.mode = 'IDLE';
    state.inputLocked = false;
    triggerRevealWord();`);
  assert.equal(g.run('state.coins'), 39);
  assert.equal(g.saved().coins, 39);
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.deepEqual(g.json('state.revealedClues'), {});
  const toasts = g.run('window.__toasts');
  assert.equal(toasts.length, 0, 'no duplicate center toast: merged pill carries the insufficient-coins line');
  assert.equal(g.elements.get('rewardedBoosterPill').classList.contains('is-on'), true, 'compact pill opens under the cap');
  assert.equal(g.elements.get('rewardedPillTitle').textContent, 'کشف حرف رایگان!');
  assert.equal(g.elements.get('rewardedPillCost').textContent, '۴۰');
  assert.equal(g.elements.get('rewardedPillQuota').textContent, '۲/۲');
});

test('reveal is disabled during daily challenge runs and never charges coins', () => {
  const g = game({ coins: 100 });
  g.run(`dailyRuntime.active = true;
    state.targetWords = ['ابر'];
    state.foundTargets = new Set();
    state.mode = 'IDLE';
    state.inputLocked = false;
    triggerRevealWord();`);
  assert.equal(g.run('state.coins'), 100);
  assert.equal(g.saved().coins, 100);
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.deepEqual(g.json('state.revealedClues'), {});
});

test('کشف حرف deducts 40 coins, reveals 1–2 clue letters, and never solves, scores, clears, or wins', () => {
  const g = game({ coins: 200, freeReveals: 0 });
  const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
  [...'درخت'].forEach((letter, k) => { matrix[1][3 - k] = letter; });
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.levelScore = 0;
    state.targetWords = ['درخت', 'ابر'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {};
    state.grid = ${JSON.stringify(matrix)}.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    scheduleVictoryFinale = () => {};
    pendingVictory = null;`);
  const beforeGrid = g.json('state.grid.map(row => row.map(t => t.letter))');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 160, '40 coins deducted');
  assert.equal(g.saved().coins, 160, 'coin spend is flushed immediately');
  assert.deepEqual(g.saved().revealedClues, g.json('state.revealedClues'), 'clue indices persist with progress');
  assert.equal(g.run('state.revealedClues["درخت"].length'), 2, '4-letter word reveals two clue letters');
  assert.ok(g.run('state.revealedClues["درخت"].length < "درخت".length'), 'at least one letter stays hidden');
  assert.equal(g.run('state.foundTargets.size'), 0, 'word is not marked found');
  assert.equal(g.run('state.claimedWords.size'), 0, 'word is not claimed');
  assert.equal(g.run('state.levelScore'), 0, 'no score is awarded');
  assert.equal(g.run('state.mode'), 'IDLE', 'board stays idle');
  assert.equal(g.run('state.inputLocked'), false, 'board input stays unlocked');
  assert.equal(g.run('state.level'), 12, 'stage does not advance');
  assert.equal(g.run('pendingVictory'), null, 'no victory is triggered');
  assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), beforeGrid, 'board tiles are untouched');

  // Only the newly revealed slots in the top tray carry the clue state.
  const host = g.elements.get('hudGoalSlots');
  const group = host.querySelectorAll('.obj-word').find(item => item.dataset.word === 'درخت');
  const slots = group.querySelectorAll('.obj-slot');
  const clueIndices = g.json('state.revealedClues["درخت"]');
  slots.forEach((slot, i) => {
    assert.equal(slot.classList.contains('obj-slot--clue'), clueIndices.includes(i),
      `slot ${i} clue class matches revealed indices`);
    assert.equal(slot.textContent, clueIndices.includes(i) ? 'درخت'[i] : '');
  });

  // Pass 1 moves to the second unfound word instead of piling more letters onto the first.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 120);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 2, 'first word waits for its Pass 2 turn');
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1, '3-letter word reveals one clue letter');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);

  // Pass 2 wraps back to the first word with the fewest passes.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 80);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 3, '4-letter word caps at three revealed letters');
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1);
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 40);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2);
  assert.ok(g.run('state.revealedClues["ابر"].length < "ابر".length'), 'one letter always remains hidden');

  // No revealable clue slots remain anywhere ⇒ friendly toast and no charge.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 40, 'exhausted clues never charge coins');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('pendingVictory'), null);
  const toasts = g.run('window.__toasts');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, 'همه‌ی حروف راهنمای این مرحله باز شده‌اند');
});

test('revealedClues persists with stage progress, survives reload, and resets on a new stage', () => {
  const g = game({ level: 12, coins: 100, freeReveals: 0 });
  const targets = g.json('buildLevelBoard(12, 0).targets');
  g.run(`state.targetWords = ${JSON.stringify(targets)};
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {};
    state.mode = 'IDLE'; state.inputLocked = false;
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {};
    triggerRevealWord();`);
  const clues = g.json('state.revealedClues');
  const expectedFirst = targets[0].length <= 3 ? 1 : 2;
  assert.equal(clues[targets[0]].length, expectedFirst, 'first target word receives clue letters');
  assert.deepEqual(g.saved().revealedClues, clues, 'clues are persisted in the save payload');

  const reloaded = game(g.saved());
  assert.deepEqual(reloaded.json('state.revealedClues'), clues, 'clues reload from the save');

  reloaded.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    loadLevel(12, 0, { keepProgress: true });`);
  assert.deepEqual(reloaded.json('state.revealedClues'), clues, 'same-stage keepProgress preserves clues');

  reloaded.run(`loadLevel(51, 0);`);
  assert.deepEqual(reloaded.json('state.revealedClues'), {}, 'a new stage outside Chapter 1/2 (L51+) resets revealed clues');

  // A stale save whose clues belong to another stage is dropped on keepProgress.
  reloaded.run(`state.level = 13; state.revealedClues = ${JSON.stringify(clues)};
    loadLevel(12, 0, { keepProgress: true });`);
  assert.deepEqual(reloaded.json('state.revealedClues'), {}, 'cross-stage clues are discarded');
});

test('objective tray renders clue letters with .obj-slot--clue and transitions to golden solved slots', () => {
  const g = game();
  g.run(`state.targetWords = ['درخت', 'ابر'];
    state.foundTargets = new Set();
    state.revealedClues = { 'درخت': [0, 2] };
    buildObjectiveSlots();`);
  const host = g.elements.get('hudGoalSlots');
  const groups = host.querySelectorAll('.obj-word');
  assert.equal(groups.length, 2);
  const group = groups.find(item => item.dataset.word === 'درخت');
  const slots = group.querySelectorAll('.obj-slot');
  assert.equal(slots.length, 4);
  assert.equal(slots[0].classList.contains('obj-slot--clue'), true);
  assert.equal(slots[0].textContent, 'د');
  assert.equal(slots[1].classList.contains('obj-slot--clue'), false);
  assert.equal(slots[1].textContent, '');
  assert.equal(slots[2].classList.contains('obj-slot--clue'), true);
  assert.equal(slots[2].textContent, 'خ');
  assert.equal(slots[3].classList.contains('obj-slot--clue'), false);
  assert.equal(slots[3].textContent, '');
  assert.equal(slots.some(slot => slot.classList.contains('is-filled')), false, 'clue slots are not solved tiles');

  // Finding the word normally transitions every slot to the golden solved state.
  g.run(`state.foundTargets = new Set(['درخت']); buildObjectiveSlots();`);
  assert.equal(slots.every(slot => slot.classList.contains('is-filled')), true);
  assert.equal(slots.every(slot => !slot.classList.contains('obj-slot--clue')), true);
  assert.equal(slots.map(slot => slot.textContent).join(''), 'درخت');
  g.run(`revealWordSlots('درخت');`);
  assert.equal(g.run('state.revealedClues["درخت"]'), undefined, 'clue entry is cleared once found');
});

test('tightened stage, milestone, chest, piggy and ad rates stay balanced', () => {
  const g = game();
  const rewards = g.json('[1, 3, 4, 12, 20, 40, 59, 60, 100].map(n => getLevelConfig(n).reward)');
  assert.deepEqual(rewards, [15, 15, 16, 18, 20, 25, 29, 30, 30]);
  assert.equal(g.run('MILESTONE_STAGE_REWARD'), 50);
  assert.equal(g.run('CHEST_REWARD'), 75);
  assert.equal(g.run('PIGGY_COIN_VALUE'), 10);
  assert.equal(g.run('PIGGY_CAPACITY * PIGGY_COIN_VALUE'), 80);
  assert.equal(g.run('REWARDED_AD_COINS'), 50, 'the old 60-coin video is retired');
  assert.equal(g.run('REWARDED_AD_DAILY_CAP'), 3);
  assert.equal(g.run('VIP_DAILY_RATION.coins'), 50);
  assert.equal(g.run('VIP_DAILY_RATION.freeReveals'), 1);
  assert.equal(g.run('VIP_STAGE_COIN_MULTIPLIER'), 1.5);
  assert.equal(g.run('POWER_UP_COSTS.reveal'), 40);

  g.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {}; fxConfetti = () => {}; SFX.victoryFanfare = () => {};
    state.level = 5; state.targetWords = ['ابر'];
    state.foundTargets = new Set(['ابر']); state.mode = 'IDLE'; slotRevealQueue = 0;
    checkLevelCompletion(); openVictoryModal();`);
  assert.equal(g.run('state.coins'), 150 + 16 + 50, 'milestone adds the shared 50-coin bonus');
  assert.equal(g.elements.get('milestoneChestRow').querySelector('span:last-child').textContent, '+۵۰ سکه');
});

test('recentTargetWords is a persisted 45-word FIFO cooldown used by buildLevelBoard', () => {
  const g = game();
  assert.deepEqual(g.json('state.recentTargetWords'), []);
  const first = g.json('buildLevelBoard(30, 0).targets');
  assert.deepEqual(g.json('buildLevelBoard(30, 0).targets'), first, 'empty cooldown stays deterministic');

  const pool = g.json('TARGET_BY_LEN[3].slice(0, 50)');
  g.run(`rememberTargetWords(${JSON.stringify(pool)}); flushProgress();`);
  assert.equal(g.run('state.recentTargetWords.length'), 45);
  assert.deepEqual(g.saved().recentTargetWords, g.json('state.recentTargetWords'));
  assert.deepEqual(game(g.saved()).json('state.recentTargetWords'), g.json('state.recentTargetWords'));
  const picked = g.json('buildLevelBoard(21, 0).targets');
  assert.equal(pool.includes(picked[0]), false, '3-letter target avoids the cooldown list');

  g.run(`TARGET_BY_LEN[3] = ['شنا', 'نان', 'دست']; state.recentTargetWords = ['شنا', 'نان', 'دست'];`);
  assert.equal(g.json('buildLevelBoard(16, 0).targets').length, 4, 'exhausted cooldown preserves the four-target campaign stage');

  const fresh = game();
  fresh.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {}; fxConfetti = () => {}; SFX.victoryFanfare = () => {};
    state.level = 2; state.targetWords = ['شنا', 'نان'];
    state.foundTargets = new Set(['شنا', 'نان']); state.mode = 'IDLE'; slotRevealQueue = 0;
    checkLevelCompletion();`);
  assert.deepEqual(fresh.json('state.recentTargetWords'), ['شنا', 'نان']);
});

test('post-refill scramble scales by campaign level, avoids pre-formed targets, and keeps daily 1-shift', () => {
  const campaign = game();
  const refillAt = (level, nonce, quiet = false, clearedRows = 2, found = 0) => campaign.json(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    loadLevel(${level}, ${nonce});
    Math.random = createRng('refill:${level}:${nonce}:${quiet}:${clearedRows}:${found}');
    // Keep at least one target unsolved (level 1 has a single word).
    state.foundTargets = new Set(state.targetWords.slice(0, Math.min(${found}, state.targetWords.length - 1)));
    state.claimedWords = new Set(state.foundTargets);
    const nRows = state.rows, nCols = state.cols;
    const base = emptyCellMatrix(nRows, nCols), newSlots = [];
    for (let r = 0; r < nRows; r++) for (let c = 0; c < nCols; c++) {
      const letter = state.grid[r][c].letter;
      if (r < ${clearedRows}) newSlots.push({ r, c });
      else base[r][c] = { letter, isTarget: false };
    }
    const baseBefore = JSON.stringify(base);
    let planned;
    try { planned = planSolvableRefill(base, newSlots, ${quiet}); }
    catch (err) { throw new Error('level ${level}, nonce ${nonce}, quiet ${quiet}: ' + state.targetWords.join(',') + ': ' + err.message); }
    const moves = lastRefillScrambleMoves;
    const solved = cloneCells(planned);
    for (let i = moves.length - 1; i >= 0; i--) {
      const m = moves[i];
      const span = m.axis === 'ROW' ? nCols : nRows;
      shiftCells(solved, m.axis, m.index, (span - (m.steps % span)) % span);
    }
    const remaining = state.targetWords.filter(w => !state.foundTargets.has(w));
    const planted = remaining.filter(word => solved.some(row => rowHasDetectableWord(row, word)));
    const needs = targetWordLetterNeeds(state.targetWords);
    const counts = {};
    planned.forEach(row => row.forEach(cell => { counts[cell.letter] = (counts[cell.letter] || 0) + 1; }));
    return {
      nRows, nCols, desired: refillScrambleShiftCount(), moves,
      axes: moves.map(m => m.axis[0]).join(''),
      planted: planted.length, unchangedBase: baseBefore === JSON.stringify(base),
      full: planned.length === nRows && planned.every(row => row.length === nCols && row.every(cell => !!cell.letter)),
      preformed: Array.from(preformedWords(planned, Math.max(nRows, nCols), new Set(state.targetWords))),
      automatic: scanLetterMatrix(cellsToLetterMatrix(planned)).map(match => match.word),
      capBad: nRows * nCols >= 12
        ? Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs)) : [],
      solvable: solved.every((row, r) => row.every((cell, c) => !cell.isTarget ||
        scanLetterMatrix(cellsToLetterMatrix(solved)).some(match => remaining.includes(match.word) &&
          match.cells.some(pos => pos.r === r && pos.c === c))))
    };
  })()`);

  const expectedRefill = level => (level <= 35 || [51, 52, 76, 77].includes(level)) ? 1 : 2;
  for (let level = 1; level <= 120; level++) {
    const expected = expectedRefill(level);
    for (const [nonce, quiet, rows, found] of [[3, false, 2, 0], [7, true, 1, 0], [11, false, 4, 1]]) {
      const r = refillAt(level, nonce, quiet, rows, found);
      const label = `level ${level}, nonce ${nonce}, quiet ${quiet}`;
      assert.equal(r.desired, expected, `${label} shift count`);
      assert.equal(r.moves.length, expected, `${label} total campaign budget`);
      assert.ok(r.planted > 0, `${label} plants remaining words`);
      assert.equal(r.full && r.unchangedBase, true, `${label} fills board without mutating input`);
      assert.deepEqual(r.preformed, [], `${label} zero pre-formed targets`);
      assert.deepEqual(r.automatic, [], `${label} zero automatic dictionary matches`);
      assert.deepEqual(r.capBad, [], `${label} preserves letter cap`);
      assert.equal(r.solvable, true, `${label} inverse solves all planted words`);
      assert.equal(r.axes, expected === 1 ? 'C' : 'CR',
        `${label} shared-column alternating scramble`);
      assert.ok(r.moves.every(move => {
        const span = move.axis === 'ROW' ? r.nCols : r.nRows;
        const lineCount = move.axis === 'ROW' ? r.nRows : r.nCols;
        return move.steps > 0 && move.steps < span && move.index >= 0 && move.index < lineCount;
      }), `${label} valid cyclic moves`);
    }
  }

  // Explicit (levelNum, isDaily) arguments follow the same 1/2 curve.
  const countGame = game();
  for (const [level, expected] of [[1, 1], [35, 1], [36, 2], [50, 2], [51, 1], [52, 1], [53, 2], [75, 2], [76, 1], [77, 1], [78, 2], [120, 2]]) {
    assert.equal(countGame.run(`refillScrambleShiftCount(${level}, false)`), expected, `campaign L${level} refill count`);
    assert.equal(countGame.run(`refillScrambleShiftCount(${level}, true)`), 1, `daily L${level} refill count`);
  }

  for (const level of [21, 22, 35, 36, 40, 41, 42, 43, 51, 52, 60, 65, 76, 77, 120]) {
    const dailyCount = game();
    dailyCount.run(`dailyRuntime.active = true; state.level = ${level};`);
    assert.equal(dailyCount.run('refillScrambleShiftCount()'), 1, `daily level ${level} short circuit`);
  }

  const dailyGame = game();
  dailyGame.run('dailyRuntime.active = true; state.level = 35;');
  const daily = dailyGame.json(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    loadLevel(70, 3);   // a square 4×4 board, like the real Daily
    Math.random = createRng('daily-refill-regression');
    const N = gridSize;
    const base = emptyCellMatrix(N), newSlots = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const letter = state.grid[r][c].letter;
      if (r < 2) newSlots.push({ r, c });
      else base[r][c] = { letter, isTarget: false };
    }
    const planned = planSolvableRefill(base, newSlots, false);
    const moves = lastRefillScrambleMoves.slice();
    Math.random = createRng('daily-refill-regression');
    const repeated = planSolvableRefill(base, newSlots, false);
    const planted = Math.min(state.targetWords.length, N);
    const solved = cloneCells(planned);
    for (let i = moves.length - 1; i >= 0; i--) {
      const m = moves[i];
      shiftCells(solved, m.axis, m.index, N - m.steps);
    }
    return { perTarget: moves.length / planted,
      axes: moves.map(m => m.axis[0]).join(''),
      deterministic: JSON.stringify(planned) === JSON.stringify(repeated) &&
        JSON.stringify(moves) === JSON.stringify(lastRefillScrambleMoves),
      solvable: state.targetWords.slice(0, planted).every(word =>
        solved.some(row => rowHasDetectableWord(row, word))) };
  })()`);
  assert.equal(daily.perTarget, 1, 'daily challenge keeps the original single row shift');
  assert.equal(daily.axes, 'R'.repeat(daily.axes.length));
  assert.equal(daily.deterministic, true, 'daily refill retains deterministic replay');
  assert.equal(daily.solvable, true, 'daily inverse solves all planted words');
});

test('completed-target refills stay full, quiet and capped across campaign levels 1-120', () => {
  const g = game();
  for (let level = 1; level <= 120; level++) {
    const result = g.json(`(() => {
      buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
      loadLevel(${level}, 5);
      Math.random = createRng('completed-refill:${level}');
      state.foundTargets = new Set(state.targetWords);
      state.claimedWords = new Set(state.targetWords);
      const nRows = state.rows, nCols = state.cols, base = emptyCellMatrix(nRows, nCols), slots = [];
      for (let r = 0; r < nRows; r++) for (let c = 0; c < nCols; c++) {
        if (r === 0) slots.push({ r, c });
        else base[r][c] = { letter: state.grid[r][c].letter, isTarget: false };
      }
      const planned = planSolvableRefill(base, slots, ${level % 2 === 0});
      const needs = targetWordLetterNeeds(state.targetWords), counts = {};
      planned.forEach(row => row.forEach(cell => { counts[cell.letter] = (counts[cell.letter] || 0) + 1; }));
      return { full: planned.length === nRows && planned.every(row => row.length === nCols && row.every(cell => !!cell.letter)),
        moves: lastRefillScrambleMoves,
        automatic: scanLetterMatrix(cellsToLetterMatrix(planned)).map(match => match.word),
        capBad: nRows * nCols >= 12
          ? Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs)) : [] };
    })()`);
    assert.equal(result.full, true, `level ${level} final refill is full`);
    assert.deepEqual(result.moves, [], `level ${level} final refill needs no scramble`);
    assert.deepEqual(result.automatic, [], `level ${level} final refill has no automatic matches`);
    assert.deepEqual(result.capBad, [], `level ${level} final refill preserves letter cap`);
  }
});

test('objective tray switches to compact mode for 5+ word and >16-slot stages', () => {
  const g = game();
  const slots = g.elements.get('hudGoalSlots');
  const compactFor = words => {
    g.run(`state.targetWords = ${JSON.stringify(words)}; buildObjectiveSlots();`);
    return slots.classList.contains('obj-slots--compact');
  };

  assert.equal(compactFor(['ابر', 'باد', 'درم', 'شنا']), false, '4×3-letter stage stays roomy');
  assert.equal(compactFor(['کتاب', 'آبشار', 'کوه', 'باران']), true, '4-word >16-slot stage compacts');
  assert.equal(compactFor(['ابر', 'کتاب', 'باد', 'آبشار', 'کوه']), true, '5-word stage compacts');
  assert.equal(compactFor(['کتاب', 'آبشار', 'کوه', 'کتاب', 'باران', 'کوه']), true, '6-word stress case compacts');
  assert.equal(compactFor(['کتاب', 'آبشار', 'کوه']), false, '3-word stage returns to roomy slots');
});

/* ── Settings modal: About row removed, haptics toggle live ─────────────── */

test('settings modal drops the About row and ships an enabled haptics toggle', () => {
  const start = html.indexOf('id="settingsModal"');
  const end = html.indexOf('id="piggyModal"');
  assert.ok(start > 0 && end > start, 'settings modal markup is present');
  const modal = html.slice(start, end);

  assert.doesNotMatch(modal, /درباره بازی/, 'About row is gone from the settings modal');
  assert.doesNotMatch(modal, /setAboutBtn|icoInfo|set-chevron/, 'no leftover About markup');
  assert.doesNotMatch(script, /setAboutBtn/, 'no leftover About click handler');

  // ردیف لرزش: بدون «به‌زودی»، بدون disabled، با شناسه‌ی کلید
  const hapticsAt = modal.indexOf('id="setHapticsSwitch"');
  assert.ok(hapticsAt > 0, 'haptics switch exists');
  const hapticsButton = modal.slice(hapticsAt, modal.indexOf('</button>', hapticsAt));
  assert.match(hapticsButton, /role="switch"/);
  assert.doesNotMatch(hapticsButton, /disabled|به‌زودی/);
  const hapticsLabel = modal.slice(modal.indexOf('icoVibrate'), hapticsAt);
  assert.match(hapticsLabel, /لرزش \(ویبره\)/);
  assert.doesNotMatch(hapticsLabel, /به‌زودی/);

  // ردیف موسیقی متن: اکنون فعال است (بدون «به‌زودی»، بدون disabled، با شناسه‌ی کلید)
  const musicAt = modal.indexOf('id="setMusicSwitch"');
  assert.ok(musicAt > 0, 'music switch exists');
  const musicButton = modal.slice(musicAt, modal.indexOf('</button>', musicAt));
  assert.match(musicButton, /role="switch"/);
  assert.doesNotMatch(musicButton, /disabled|به‌زودی/);
  const musicLabel = modal.slice(modal.indexOf('icoMusic'), musicAt);
  assert.match(musicLabel, /موسیقی متن/);
  assert.doesNotMatch(musicLabel, /به‌زودی/);
});

test('sound and haptics flags persist and reload through loadSave', () => {
  const g = game();
  assert.equal(g.run('state.hapticsEnabled'), true, 'haptics default to on');
  g.run('setSoundEnabled(false); setHapticsEnabled(false);');
  g.tick(400);   // saveProgress debounced است؛ نوشتنِ یکجای ذخیره را پیش می‌بریم
  assert.equal(g.saved().soundOn, false);
  assert.equal(g.saved().hapticsEnabled, false);
  const reloaded = game(g.saved());
  assert.equal(reloaded.run('state.soundOn'), false);
  assert.equal(reloaded.run('state.hapticsEnabled'), false);

  // ذخیره‌ی قدیمی بدون کلید hapticsEnabled: مقدار پیش‌فرض روشن می‌ماند
  const legacy = game({ level: 3, coins: 100 });
  assert.equal(legacy.run('state.hapticsEnabled'), true);
});

test('toggling sound updates the switch, the mute icon and the save together', () => {
  const g = game();
  g.run('bindMenuEvents();');
  const soundSwitch = g.elements.get('setSoundSwitch');
  const click = soundSwitch.listeners.click[0];

  // راه‌انداز test: state.soundOn = false؛ پس کلیک اول صدا را روشن می‌کند
  assert.equal(g.run('state.soundOn'), false);
  click();
  assert.equal(g.run('state.soundOn'), true);
  assert.equal(g.run('sound.enabled'), true);
  g.tick(400);
  assert.equal(g.saved().soundOn, true);
  assert.equal(soundSwitch.classList.contains('is-on'), true);
  assert.equal(soundSwitch.attributes['aria-checked'], 'true');
  assert.equal(g.elements.get('soundOnIcon').classList.contains('hidden'), false);
  assert.equal(g.elements.get('soundOffIcon').classList.contains('hidden'), true);

  click();
  assert.equal(g.run('state.soundOn'), false);
  assert.equal(g.run('sound.enabled'), false);
  g.tick(400);
  assert.equal(g.saved().soundOn, false);
  assert.equal(soundSwitch.classList.contains('is-on'), false);
  assert.equal(soundSwitch.attributes['aria-checked'], 'false');
  assert.equal(g.elements.get('soundOnIcon').classList.contains('hidden'), true);
  assert.equal(g.elements.get('soundOffIcon').classList.contains('hidden'), false);
});

test('toggling haptics persists and fires a confirmation pulse only when switching on', () => {
  const g = game();
  const pulses = [];
  g.run(`window.__pulses = [];
    window.Telegram = { WebApp: { HapticFeedback: {
      impactOccurred: kind => window.__pulses.push(kind),
      notificationOccurred: () => {},
      selectionChanged: () => {}
    } } };`);
  g.run('setHapticsEnabled(false);');
  g.tick(400);
  assert.deepEqual(g.json('window.__pulses'), [], 'switching off stays silent');
  assert.equal(g.saved().hapticsEnabled, false);

  g.run('setHapticsEnabled(true);');
  g.tick(400);
  assert.deepEqual(g.json('window.__pulses'), ['medium'], 'switching on fires a confirmation pulse');
  assert.equal(g.saved().hapticsEnabled, true);
  assert.equal(g.elements.get('setHapticsSwitch').classList.contains('is-on'), true);
});

test('triggerHaptic prefers Telegram, falls back to navigator.vibrate, and never throws', () => {
  const g = game();
  const stub = `
    window.__tg = [];
    window.__vibes = [];
    window.__currentHaptic = 'tg';
    window.Telegram = { WebApp: { HapticFeedback: {
      impactOccurred: kind => window.__tg.push(kind),
      notificationOccurred: kind => window.__tg.push(kind),
      selectionChanged: () => window.__tg.push('selection')
    } } };
    Object.defineProperty(window, 'navigator', { value: { vibrate: pattern => { window.__vibes.push(pattern); return true; } }, configurable: true });`;
  g.run(stub);

  g.run(`triggerHaptic('light'); triggerHaptic('medium'); triggerHaptic('heavy');
    triggerHaptic('success'); triggerHaptic('warning'); triggerHaptic('error'); triggerHaptic('selection');`);
  assert.deepEqual(g.json('window.__tg'), ['light', 'medium', 'heavy', 'success', 'warning', 'error', 'selection']);
  assert.deepEqual(g.json('window.__vibes'), [], 'Telegram haptics take priority over the Vibration API');

  g.run(`state.hapticsEnabled = false; triggerHaptic('light'); triggerHaptic('success');`);
  assert.deepEqual(g.json('window.__tg'), ['light', 'medium', 'heavy', 'success', 'warning', 'error', 'selection'], 'disabled haptics stay silent');
  assert.deepEqual(g.json('window.__vibes'), []);

  g.run(`state.hapticsEnabled = true; window.Telegram = undefined;
    triggerHaptic('light'); triggerHaptic('success');`);
  assert.deepEqual(g.json('window.__vibes'), [[12], [12, 40, 24]], 'falls back to the Vibration API without Telegram');
});

test('SFX calls respect the sound flag and never throw without AudioContext', () => {
  const g = game();
  g.run(`window.AudioContext = class { constructor() { throw new Error('blocked'); } };
    state.soundOn = false;`);
  assert.doesNotThrow(() => g.run(`SFX.unlockAudio(); SFX.confirmChime(); SFX.tick(); SFX.targetChime(1);
    SFX.piggySparkle(); SFX.victory(); SFX.landTick(1); SFX.chainChime(1);
    SFX.finaleChime(0); SFX.finaleBurstChord(0); SFX.finaleSalvo(0); SFX.finaleVortex(0, 0.3);`));
  assert.equal(g.run('SFX.context()'), null, 'a failing AudioContext constructor leaves no context behind');

  // با بافتِ صوتیِ ساختگی: صدا روشن ⇒ صداهای synthesizer شروع می‌شوند؛ خاموش ⇒ هیچ
  const h = game();
  h.run(`window.__voices = 0;
    const osc = () => ({ type: 'sine', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {}, start() { window.__voices++; }, stop() {} });
    const gain = () => ({ gain: { value: 0.85, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} });
    const fake = { currentTime: 0, state: 'running', destination: {}, createGain: gain, createOscillator: osc };
    window.AudioContext = function () { return fake; };`);
  h.run(`state.soundOn = true; SFX.tick(); SFX.victory(); SFX.piggySparkle();`);
  assert.ok(h.run('window.__voices') > 0, 'enabled sound starts oscillators');
  h.run(`window.__voices = 0; state.soundOn = false;
    SFX.tick(); SFX.victory(); SFX.piggySparkle(); SFX.confirmChime();`);
  assert.equal(h.run('window.__voices'), 0, 'muted sound starts no oscillators');
});

/* ── Hint coin gate + banner lifecycle regressions ────────────────────────
 * Stage 12 with a one-swipe target: row 2 (index 1) «ا ت ک ب» becomes «کتاب»
 * after one shift to the right. The second target «ماه» is unreachable from
 * these letters, so solving «کتاب» does not also advance the stage.
 * ---------------------------------------------------------------------- */
const HINT_ONE_STEP_MATRIX = [
  ['ژ', 'ژ', 'ژ', 'ژ'],
  ['ا', 'ت', 'ک', 'ب'],
  ['ژ', 'ژ', 'ژ', 'ژ'],
  ['ژ', 'ژ', 'ژ', 'ژ']
];

function hintGame(coins = 7) {
  const g = game();
  g.sandbox.testMatrix = HINT_ONE_STEP_MATRIX;
  g.run(`
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {};
    saveProgress = () => {}; checkLevelCompletion = () => {}; celebrateWord = () => {};
    addDiscoveredWordPill = () => {}; announceCascade = () => {}; fxShards = () => {};
    fxSparks = () => {}; fxRing = () => {}; fxGlow = () => {}; fxConfetti = () => {};
    fxBoardShake = () => {}; playClueRevealVfx = () => {}; sound.enabled = false;
    gridSize = 4;
    state.level = 12; state.boardNonce = 0;
    state.mode = 'IDLE'; state.inputLocked = false; state.cascadeDepth = 0;
    state.coins = ${coins}; state.levelScore = 0; state.levelWords = 0; state.levelLongWords = 0;
    state.targetWords = ['کتاب', 'ماه']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.revealedClues = {};
    state.hint = null;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
  `);
  return g;
}

test('Hint with insufficient coins never solves, charges, or leaves a stale banner visible', () => {
  const g = hintGame(7);
  // Stale visible banner + the exact deferred `.is-on` re-show that used to
  // resurrect it after hide. Low-coin tap must wipe both and never solve.
  g.run(`
    ensureHintBanner();
    hintBannerEl.querySelector('.hb-text').textContent = 'سطر ۲ را ۱ بار به راست بکشید';
    hintBannerEl.querySelector('.hb-glyphs').textContent = '› › ›';
    restartAnimationClass(hintBannerEl, 'is-on');
    hintBannerEl.classList.add('is-on');
    window.__hintSolveCalls = 0;
    const __origFindBestHintMove = findBestHintMove;
    findBestHintMove = function () { window.__hintSolveCalls += 1; return __origFindBestHintMove.apply(this, arguments); };
  `);

  g.run('triggerHint()');

  assert.equal(g.run('state.coins'), 7, 'insufficient-coins tap never deducts coins');
  assert.equal(g.run('window.__hintSolveCalls'), 0, 'findBestHintMove is never called on a rejected purchase');
  assert.deepEqual(g.json('window.__toasts'), [], 'no duplicate center toast: the merged pill carries the insufficient-coins line');
  assert.equal(g.elements.get('rewardedBoosterPill').classList.contains('is-on'), true, 'compact pill opens under the cap');
  assert.equal(g.elements.get('rewardedPillTitle').textContent, 'راهنمای رایگان!');
  assert.equal(g.elements.get('rewardedPillCost').textContent, '۲۰');
  assert.equal(g.elements.get('rewardedPillQuota').textContent, '۲/۲');
  assert.equal(g.run('state.hint'), null, 'no active hint state is created');
  assert.equal(g.run('state.activeHint'), null, 'the activeHint alias is empty too');
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false, 'stale banner is hidden immediately');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '', 'stale banner text is cleared');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-glyphs").textContent'), '', 'stale glyphs are cleared');
  assert.equal(g.run('hintBannerEl.dataset.axis'), undefined, 'stale banner axis metadata is removed');
  assert.equal(g.run('animationRestartQueue.some(item => item.el === hintBannerEl && item.cls === "is-on")'), false,
    'the pending deferred banner re-show is cancelled');
  assert.equal(g.run('computeHintTrack({ rows: 4, cols: 4, tile: 40, pitch: 44, spanX: 176, spanY: 176, x: 0, y: 0, gap: 4 })'), null,
    'zero hint row/column highlights exist');

  g.flushFrames();
  assert.equal(g.run('state.coins'), 7, 'still no coins deducted after the next animation frame');
  assert.equal(g.run('state.hint'), null);
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false, 'no deferred frame can re-show the banner');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '');
});

test('paid Hint reveals the banner once, charges 20, and clears banner/highlights when the hinted swipe solves', () => {
  const g = hintGame(50);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 30, 'the 20-coin hint cost is charged exactly once');
  g.flushFrames();   // let the deferred `.is-on` add land like a browser frame
  const hint = g.json('({ axis: state.hint.axis, index: state.hint.index, dir: state.hint.dir, steps: state.hint.steps })');
  assert.deepEqual(hint, { axis: 'ROW', index: 1, dir: 1, steps: 1 });
  assert.equal(g.run('state.activeHint === state.hint'), true);
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), true, 'paid hint shows the banner');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), g.run('hintActionText(state.hint)'));
  assert.equal(g.run('hintActionText(state.hint)'), 'سطر ۲ را ۱ بار به راست بکشید');
  assert.notEqual(g.run('computeHintTrack({ rows: 4, cols: 4, tile: 40, pitch: 44, spanX: 176, spanY: 176, x: 0, y: 0, gap: 4 })'), null,
    'the hinted row has an active highlight while the hint is live');

  // Follow the paid hint. The same tick queues a deferred banner refresh and
  // then solves the target (which clears the hint) — the stale-frame trap.
  g.run(`applyCyclicShift('ROW', ${hint.index}, ${hint.dir});
    consumeHintSwipe('ROW', ${hint.index}, ${hint.dir});
    resolveBoardScan(false);`);
  assert.equal(g.run('state.foundTargets.has("کتاب")'), true, 'the hinted swipe solves the target word');
  assert.equal(g.run('state.coins'), 30, 'no extra coins are spent by the swipe');
  assert.equal(g.run('state.hint'), null, 'hint state clears immediately when the target is solved');
  assert.equal(g.run('state.activeHint'), null);
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false, 'banner hides immediately');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '', 'banner text is cleared');
  assert.equal(g.run('animationRestartQueue.some(item => item.el === hintBannerEl && item.cls === "is-on")'), false,
    'the pending deferred banner re-show from the slide is cancelled');

  g.flushFrames();
  assert.equal(g.run('state.mode'), 'IDLE', 'the cascade settles');
  assert.equal(g.run('state.hint'), null, 'hint stays cleared after settling');
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false, 'no deferred frame resurrects the banner');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '');
  assert.equal(g.run('computeHintTrack({ rows: 4, cols: 4, tile: 40, pitch: 44, spanX: 176, spanY: 176, x: 0, y: 0, gap: 4 })'), null,
    'all hint highlights are gone after the target solve');
});

test('stale hint + low coins: after a paid hint and its clearing move, another Hint tap leaves the banner 100% hidden', () => {
  const g = hintGame(27);
  g.run('triggerHint()');
  g.flushFrames();
  assert.equal(g.run('state.coins'), 7, '27 − 20 = 7 coins left');
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), true);
  const index = g.run('state.hint.index');

  // Make the move that clears the paid hint (the hinted swipe solves the target).
  g.run(`applyCyclicShift('ROW', ${index}, 1);
    consumeHintSwipe('ROW', ${index}, 1);
    resolveBoardScan(false);`);
  g.flushFrames();
  assert.equal(g.run('state.hint'), null, 'the clearing move removed the hint');
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false);
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '');

  // Now tap Hint again while coins are below the 20-coin cost.
  g.run(`
    window.__toasts = [];
    window.__hintSolveCalls = 0;
    const __origFindBestHintMove = findBestHintMove;
    findBestHintMove = function () { window.__hintSolveCalls += 1; return __origFindBestHintMove.apply(this, arguments); };
  `);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 7, 'coins stay at 7');
  assert.equal(g.run('window.__hintSolveCalls'), 0, 'no hint solver call on the rejected tap');
  assert.deepEqual(g.json('window.__toasts'), [{ msg: 'سکه کافی نیست! (۲۰ سکه نیاز است)', type: 'warn' }]);
  assert.equal(g.run('state.hint'), null);
  assert.equal(g.run('state.activeHint'), null);
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false, 'banner stays 100% hidden');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '', 'banner remains empty');
  assert.equal(g.run('computeHintTrack({ rows: 4, cols: 4, tile: 40, pitch: 44, spanX: 176, spanY: 176, x: 0, y: 0, gap: 4 })'), null,
    '0 hint highlights exist on the board');

  g.flushFrames();
  assert.equal(g.run('state.coins'), 7);
  assert.equal(g.run('hintBannerEl.classList.contains("is-on")'), false, 'no deferred frame re-shows the banner');
  assert.equal(g.run('hintBannerEl.querySelector(".hb-text").textContent'), '');
});


// ─────────────────────────────────────────────────────────────────────────────
// Static-board stage persistence + legacy-save migration
// ─────────────────────────────────────────────────────────────────────────────

test('mid-stage save/reload restores the live static board, targets, solved words and clues', () => {
  const g = game({ level: 43, coins: 500, recentTargetWords: [] });
  g.run(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {};
    loadLevel(43, 0);
    globalThis.__initialBoard = boardLetterMatrix();
    // Live mid-stage state: first three targets solved; tiles stay put (static rule).
    state.foundTargets = new Set(state.targetWords.slice(0, 3));
    state.claimedWords = new Set(state.targetWords.slice(0, 3).map(w => normalizeWord(w)));
    state.revealedClues = {};
    const clueTargets = state.targetWords.slice(3).filter(w => normalizeWord(w) === w);
    if (clueTargets.length) state.revealedClues[clueTargets[0]] = [1];
    flushProgress();
  })()`);
  const before = g.json(`({
    level: state.level, nonce: state.boardNonce, targets: state.targetWords,
    found: Array.from(state.foundTargets).sort(), board: boardLetterMatrix(),
    clues: state.revealedClues, info: lastWaveRefillInfo
  })`);
  assert.deepEqual(before.board, g.json('__initialBoard'), 'the static initial board is untouched mid-stage');
  assert.deepEqual(before.found, before.targets.slice(0, 3).sort());
  assert.equal(before.targets.length, 5);
  assert.equal(before.board.flat().filter(Boolean).length, 12);
  assert.equal(before.info, null, 'no wave refill was needed or planted');
  assert.ok(g.saved().stageBoard, 'the live board is persisted with the save');
  assert.deepEqual(g.saved().stageBoard.targets, before.targets, 'the stage target list is persisted verbatim');
  assert.equal(g.saved().stageBoard.grid.length, 3, 'the saved grid keeps the 3×4 shape');

  // Full reload: the board, its target list, solved words and clues survive.
  const reloaded = game(g.saved());
  reloaded.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {};
    loadLevel(state.level, state.boardNonce, { keepProgress: true });`);
  const after = reloaded.json(`({
    level: state.level, nonce: state.boardNonce, targets: state.targetWords,
    found: Array.from(state.foundTargets).sort(), board: boardLetterMatrix(),
    clues: state.revealedClues,
    formable: state.targetWords.map(w => [w, canFormWordFromGrid(state.grid, w)]),
    hint: (h => h ? h.targetWord : null)(findBestHintMove()),
    matches: scanLetterMatrix(boardLetterMatrix()).map(m => m.word)
  })`);
  assert.deepEqual(after.targets, before.targets, 'reload never re-rolls different target words');
  assert.deepEqual(after.found, before.found, 'solved targets survive the reload');
  assert.deepEqual(after.board, before.board, 'the exact live static board is restored');
  assert.deepEqual(after.clues, before.clues, 'revealed clue letters survive the reload');
  assert.equal(after.formable.every(([, ok]) => ok), true, 'every remaining target stays formable from the restored multiset');
  assert.equal(after.targets.slice(3).includes(after.hint), true, 'a hint for a remaining target is available right after reload');
  assert.deepEqual(after.matches, [], 'the restored board stays quiet');
});

test('a legacy save without a saved board rebuilds a statically complete board on load instead of deadlocking', () => {
  // Capture the five real Stage-43 static targets (3×4 Chapter 2 wave), then write a pre-fix save (no stageBoard).
  const seed = game({ level: 43, coins: 500, recentTargetWords: [] });
  seed.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {}; loadLevel(43, 0);`);
  const targets = seed.json('state.targetWords');
  assert.equal(targets.length, 5);
  const legacyBase = {
    v: 5, level: 43, coins: 500, diamonds: 0, piggyCount: 0, claimedChests: [],
    soundOn: false, hapticsEnabled: false, tutorialL1Done: true, boardNonce: 0,
    foundTargets: targets.slice(0, 3), revealedClues: {}, claimedWords: [],
    stageBonusWords: [], recentTargetWords: []
  };
  const g = game(legacyBase);
  g.run(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {};
    loadLevel(state.level, state.boardNonce, { keepProgress: true });
  })()`);
  const state = g.json(`({
    targets: state.targetWords, found: Array.from(state.foundTargets).sort(),
    board: boardLetterMatrix(),
    formable: state.targetWords.map(w => [w, canFormWordFromGrid(state.grid, w)]),
    info: lastWaveRefillInfo,
    hint: (h => h ? h.targetWord : null)(findBestHintMove()),
    matches: scanLetterMatrix(boardLetterMatrix()).map(m => m.word)
  })`);
  assert.deepEqual(state.targets, targets, 'the saved target list is kept (it fits one static board)');
  assert.deepEqual(state.found, targets.slice(0, 3).sort(), 'solved targets are not lost');
  assert.equal(state.info, null, 'no wave refill is ever planted');
  assert.equal(state.formable.every(([, ok]) => ok), true, 'every target is constructible from the rebuilt static board');
  assert.deepEqual(state.matches, [], 'the rebuilt static board is quiet');
  assert.equal(targets.slice(3).includes(state.hint), true, 'the stage is immediately playable with a hint for a remaining target');

  // Ancient wave-era saves whose target list cannot fit a single static board are
  // migrated to fresh static targets instead of loading an unwinnable grid.
  const ancient = {
    ...legacyBase,
    foundTargets: ['فرش', 'جنگل', 'دختر'],
    recentTargetWords: []
  };
  const h = game(ancient);
  h.run(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {};
    loadLevel(state.level, state.boardNonce, { keepProgress: true });
  })()`);
  const healed = h.json(`({
    targets: state.targetWords,
    formable: state.targetWords.every(w => canFormWordFromGrid(state.grid, w)),
    matches: scanLetterMatrix(boardLetterMatrix()).map(m => m.word),
    info: lastWaveRefillInfo
  })`);
  assert.equal(healed.targets.length, 5, 'the stage keeps its exact target count');
  assert.equal(healed.formable, true, 'incompatible old wave targets are replaced by a statically complete board');
  assert.deepEqual(healed.matches, [], 'the migrated board is quiet');
  assert.equal(healed.info, null, 'migration uses the deterministic static generator, never a wave refill');
});

test('entering practice and returning restores the live static board instead of resetting it', () => {
  const g = game({ level: 42, coins: 500, recentTargetWords: [] });
  g.run(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {}; syncMenuHUD = () => {}; pulseBoardShuffle = () => {};
    loadLevel(42, 0);
    state.foundTargets = new Set(state.targetWords.slice(0, 3));
    state.claimedWords = new Set(state.targetWords.slice(0, 3).map(w => normalizeWord(w)));
    state.revealedClues = {};
    const clueTargets = state.targetWords.slice(3).filter(w => normalizeWord(w) === w);
    if (clueTargets.length) state.revealedClues[clueTargets[0]] = [1];
  })()`);
  const before = g.json(`({
    targets: state.targetWords, found: Array.from(state.foundTargets).sort(),
    board: boardLetterMatrix(), clues: state.revealedClues
  })`);
  g.run('beginPractice(3);');
  assert.notDeepEqual(g.json('boardLetterMatrix()'), before.board, 'practice loads its own stage board');
  assert.equal(g.run('state.practiceLevel'), 3);
  g.run('exitPracticeMode();');
  const after = g.json(`({
    targets: state.targetWords, found: Array.from(state.foundTargets).sort(),
    board: boardLetterMatrix(), clues: state.revealedClues,
    formable: state.targetWords.every(w => canFormWordFromGrid(state.grid, w))
  })`);
  assert.deepEqual(after.targets, before.targets, 'returning keeps the real stage targets');
  assert.deepEqual(after.found, before.found, 'returning keeps the solved targets');
  assert.deepEqual(after.board, before.board, 'returning restores the live static board verbatim');
  assert.deepEqual(after.clues, before.clues, 'returning keeps revealed clues');
  assert.equal(after.formable, true, 'the restored board stays solvable');
});
