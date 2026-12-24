// Dependency-free behavioral checks: node --test tests/economy.test.cjs
// Runs the actual page script with a small DOM and controllable clock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { html, words, script } = require('./load-game.cjs');

function game(saved = null) {
  const elements = new Map(), timers = new Map(), storage = new Map();
  let now = 100000, timerId = 0, document;
  const paint = new Proxy({}, { get: () => () => {} });
  class Element {
    constructor(id = '', classes = '') {
      this.id = id; this.dataset = {}; this.style = {}; this.children = [];
      this.attributes = {}; this.isConnected = true; this.textContent = '';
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
    set innerHTML(value) { if (value === '') this.children = []; }
    get innerHTML() { return ''; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 80, height: 40, bottom: 140 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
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
  const packs = [...html.matchAll(/<button[^>]*data-sku="([^"]+)" data-coins="(\d+)"/g)].map(m => {
    const button = new Element(); button.dataset = { sku: m[1], coins: m[2] }; return button;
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
    requestAnimationFrame() {}, addEventListener() {},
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
    run, json: code => JSON.parse(JSON.stringify(run(code))),
    elements, packs, bridge: sandbox.GameMonetization,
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

  const g = game();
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
  const g = game();
  g.run(`celebrateWord = () => {}; registerWordDiscovery = () => 1;
    state.targetWords = ['ابر'];
    const target = { word: 'ابر', length: 3, cells: [{r:0,c:0},{r:0,c:1},{r:0,c:2}] };
    const bonus = { ...target, word: 'باد' };
    scoreMatch(target, 1); scoreMatch(bonus, 1); scoreMatch(bonus, 1);`);
  assert.equal(g.run('state.piggyCount'), 1);
  assert.equal(g.run('state.foundTargets.size'), 1);
  assert.equal(g.run('state.claimedWords.size'), 2);
});

test('bonus word discovery suppresses the bottom word banner, glides a pill to the piggy bank, and cleans up', () => {
  const g = game();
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

  g.run('resolveBoardScan()');
  assert.equal(g.run('state.piggyCount'), 1, 'bonus word is banked');
  assert.deepEqual(g.json('state.stageBonusWords'), [normalized]);
  assert.equal(g.run('state.piggyCount - pendingPiggyFlights.size'), 0,
    'HUD waits for the pill arrival before counting the bonus word');

  // Bottom-of-grid found-word banner is removed for bonus words as well.
  assert.equal(g.elements.get('wordShowcase'), undefined);
  assert.equal(g.elements.get('wsWord'), undefined);
  assert.equal(g.elements.get('wsTag'), undefined);

  // Floating pill is created with the display word and chest tag.
  const host = g.elements.get('game-screen');
  const pill = host.children.find(child => child.classList.contains('bonus-word-flight'));
  assert.ok(pill, 'floating bonus word pill is created');
  assert.equal(pill.querySelectorAll('.bwp-word')[0].textContent, `«${display}»`);
  assert.equal(pill.querySelectorAll('.bwp-tag-text')[0].textContent, '+۱ خزانه');
  assert.equal(pill.style.left.endsWith('px'), true);
  assert.equal(pill.style.top.endsWith('px'), true);

  // Hold phase: pill is still mounted and has not started gliding.
  g.tick(850);
  assert.equal(pill.isConnected, true, 'pill stays readable during the hold');
  assert.equal(pill.classList.contains('is-gliding'), false);
  assert.equal(g.run('state.piggyCount - pendingPiggyFlights.size'), 0,
    'HUD still waits during the readable hold');

  // Glide phase: pill heads to the chest and arrives.
  g.tick(100);
  assert.equal(pill.classList.contains('is-gliding'), true, 'pill begins gliding after the hold');
  assert.match(pill.style.transform, /scale\(0\.24\)/);

  g.tick(600);
  assert.equal(pill.isConnected, false, 'pill DOM node is removed after arrival');
  assert.equal(g.run('bonusWordFlights.length'), 0, 'no active flight records leak');
  assert.equal(g.run('state.piggyCount - pendingPiggyFlights.size'), 1,
    'piggy counter settles on arrival');
  assert.equal(g.elements.get('hudPiggyText').textContent, '۱/۸');
  assert.equal(g.elements.get('piggyFill').style.transform, 'scaleX(0.1250)');
  const pulses = g.json('window.__pulses');
  assert.ok(pulses.some(p => p.id === 'piggyBtn' && p.cls === 'fx-treasure-pulse'),
    'chest pill pulses on arrival');
  assert.ok(pulses.some(p => p.id === 'hudPiggyText' && p.cls === 'fx-piggy-count-pop'),
    'piggy counter pops on arrival');
});

test('simultaneous bonus word pills stagger and offset vertically without leaking', () => {
  const g = game();
  g.run(`state.mode = 'IDLE'; state.inputLocked = false;
    state.targetWords = ['کوه']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0;
    const infoA = { isTargetWord: false, piggyGain: true, piggyTicket: null, gained: 90, combo: 1 };
    const infoB = { isTargetWord: false, piggyGain: true, piggyTicket: null, gained: 90, combo: 1 };
    showWordShowcase('آچار', infoA, { cells: [{ r: 1, c: 0 }, { r: 1, c: 1 }] });
    showWordShowcase('سینی', infoB, { cells: [{ r: 2, c: 0 }, { r: 2, c: 1 }] });`);
  const host = g.elements.get('game-screen');
  const pills = host.children.filter(child => child.classList.contains('bonus-word-flight'));
  assert.equal(pills.length, 2, 'both bonus pills are mounted');
  assert.notEqual(pills[0].style.top, pills[1].style.top, 'pills are offset vertically');
  assert.equal(pills[0].children[0].style.animationDelay, '0ms');
  assert.equal(pills[1].children[0].style.animationDelay, '160ms');
  g.tick(1700);
  assert.equal(g.run('bonusWordFlights.length'), 0, 'both pills clean up after their staggered flights');

  // Forced cleanup (stage exit/reset) removes any in-flight pill and its timers.
  g.run(`const infoC = { isTargetWord: false, piggyGain: true, piggyTicket: null, gained: 90, combo: 1 };
    showWordShowcase('کتاب', infoC, { cells: [{ r: 1, c: 0 }] });`);
  const forced = host.children.filter(child =>
    child.classList.contains('bonus-word-flight') && child.isConnected);
  assert.equal(forced.length, 1, 'a new pill is mounted before forced cleanup');
  g.run('clearBonusWordFlights(true)');
  assert.equal(g.run('bonusWordFlights.length'), 0, 'forced cleanup clears active flight records');
  assert.equal(forced[0].isConnected, false, 'forced cleanup removes the pill DOM node');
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

test('preview waits three visible seconds, rewards once, and persists cooldown', async () => {
  const g = game();
  let notifications = 0;
  const reward = g.bridge.showRewardedAd(coins => { assert.equal(coins, 60); notifications++; });
  assert.equal(await g.bridge.showRewardedAd(), false);
  g.tick(2900);
  assert.equal(g.run('state.coins'), 150);
  g.tick(100);
  assert.equal(await reward, true);
  assert.equal(notifications, 1);
  assert.equal(g.saved().coins, 210);
  assert.equal(await g.bridge.showRewardedAd(), false);
  const reloaded = game(g.saved());
  assert.equal(await reloaded.bridge.showRewardedAd(), false);
  g.tick(30000);
  const again = g.bridge.showRewardedAd();
  g.tick(3000);
  assert.equal(await again, true);
  assert.equal(g.saved().coins, 270);
});

test('closing the ad early never grants coins or starts cooldown', async () => {
  const g = game();
  const pending = g.bridge.showRewardedAd();
  g.tick(1000);
  g.run('closeModal(document.getElementById("rewardedAdModal"))');
  assert.equal(await pending, false);
  g.tick(5000);
  assert.equal(g.run('state.coins'), 150);
  assert.equal(g.run('state.rewardedAdReadyAt'), 0);
});

test('all SHOP_PACKS credit their exact coin amounts and persist cleanly', async () => {
  const g = game();
  const packs = g.json('SHOP_PACKS.map(pack => ({ id: pack.id, coins: pack.coins, stars: pack.stars }))');
  assert.deepEqual(packs.map(pack => pack.id), ['starter_750', 'pack_300', 'pack_1000', 'pack_2500', 'pack_6000']);
  assert.deepEqual(packs.map(pack => pack.coins), [750, 300, 1000, 2500, 6000]);
  assert.deepEqual(packs.map(pack => pack.stars), [35, 25, 65, 125, 250]);
  assert.equal(g.run('Object.isFrozen(SHOP_PACKS)'), true);
  assert.deepEqual(g.json('COIN_PRODUCTS'), {
    starter_750: 750, pack_300: 300, pack_1000: 1000, pack_2500: 2500, pack_6000: 6000
  });

  let expected = 150;
  for (const pack of packs) {
    assert.equal(await g.bridge.purchaseProduct(pack.id, pack.coins), true);
    expected += pack.coins;
    assert.equal(g.run('state.coins'), expected);
    assert.equal(g.saved().coins, expected);
  }
  assert.equal(await g.bridge.purchaseProduct('pack_300', 9999), false);
  assert.equal(await g.bridge.purchaseProduct('unknown', 300), false);
  assert.equal(g.saved().coins, expected);
  const reloaded = game(g.saved());
  assert.equal(reloaded.run('state.coins'), expected);
  assert.equal(reloaded.saved().coins, expected);
});

test('starter_750 is a one-time offer that persists its claim and refuses a second claim', async () => {
  const g = game();
  assert.equal(g.run('state.starterPackClaimed'), false);
  assert.equal(await g.bridge.purchaseProduct('starter_750', 750), true);
  assert.equal(g.run('state.starterPackClaimed'), true);
  assert.equal(g.saved().starterPackClaimed, true);
  assert.equal(g.saved().coins, 900);
  assert.equal(await g.bridge.purchaseProduct('starter_750', 750), false);
  assert.equal(g.run('state.coins'), 900);
  assert.equal(g.saved().coins, 900);
  const reloaded = game(g.saved());
  assert.equal(reloaded.run('state.starterPackClaimed'), true);
  assert.equal(await reloaded.bridge.purchaseProduct('starter_750', 750), false);
  assert.equal(reloaded.run('state.coins'), 900);
  reloaded.run('syncShopUI();');
  assert.equal(reloaded.elements.get('shopStarterCard').hidden, true);

  const fresh = game();
  await fresh.bridge.purchaseProduct('starter_750', 750);
  const card = fresh.elements.get('shopStarterCard');
  assert.equal(card.classList.contains('is-claimed'), true);
  fresh.tick(600);
  assert.equal(card.hidden, true);
});

test('shop UI syncs prices, balance, and sandbox caption from SHOP_PACKS', () => {
  const g = game();
  g.run('syncShopUI();');
  assert.equal(g.run('SHOP_SANDBOX_MODE'), true);
  assert.equal(g.elements.get('shopModeNote').textContent, 'حالت پیش‌نمایش فعال است • خرید بدون کسر هزینه');
  assert.equal(g.elements.get('shopCoinBalance').textContent, '۱۵۰');
  assert.equal(g.elements.get('rewardedAdBadge').textContent, '+۶۰ سکه');
});

test('SDK rewards are idempotent and failed native purchases do not fall back to test mode', async () => {
  const g = game();
  assert.equal(g.bridge.attachSDK({
    showRewardedAd(reward, cancel) { reward(); reward(); cancel(); return Promise.resolve(true); },
    purchaseProduct: () => Promise.reject(new Error('Canceled'))
  }), true);
  assert.equal(await g.bridge.showRewardedAd(), true);
  assert.equal(g.saved().coins, 210);
  assert.equal(await g.bridge.purchaseProduct('pack_300', 300), false);
  assert.equal(g.saved().coins, 210);
});

test('native purchase waits for confirmation, blocks reentry, and times out safely', async () => {
  const g = game();
  let confirm;
  g.bridge.attachSDK({ showRewardedAd: () => false, purchaseProduct: () => new Promise(resolve => { confirm = resolve; }) });
  const pending = g.bridge.purchaseProduct('pack_300', 300);
  assert.equal(await g.bridge.purchaseProduct('pack_1000', 1000), false);
  assert.equal(g.bridge.attachSDK(null), false);
  confirm(true);
  assert.equal(await pending, true);
  assert.equal(g.saved().coins, 450);
  const timedOut = g.bridge.purchaseProduct('pack_300', 300);
  g.tick(120000);
  assert.equal(await timedOut, false);
  confirm(true);
  await Promise.resolve();
  assert.equal(g.saved().coins, 450);
});

test('shop cards and the menu piggy control are bound to the live handlers', async () => {
  const g = game();
  g.run('bindMenuEvents();');
  g.elements.get('menuPiggyBtn').listeners.click[0]();
  assert.equal(g.elements.get('piggyModal').classList.contains('is-open'), true);
  const pack300 = g.packs.find(pack => pack.dataset.sku === 'pack_300');
  await pack300.listeners.click[0]();
  assert.equal(g.saved().coins, 450);
  const ad = g.elements.get('rewardedAdBtn').listeners.click[0]();
  g.tick(3000);
  await ad;
  assert.equal(g.saved().coins, 510);
  assert.equal(g.elements.get('rewardedAdBtn').disabled, true);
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
  const g = game({ coins: 39 });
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
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].type, 'warn');
  assert.match(toasts[0].msg, /۴۰/);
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
  const g = game({ coins: 200 });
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

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 120);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 3, '4-letter word caps at three revealed letters');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);

  // The first word is exhausted; the next tap moves to the next unfound target word.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 80);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 3);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1, '3-letter word reveals one clue letter');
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
  const g = game({ level: 12, coins: 100 });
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

  reloaded.run(`loadLevel(13, 0);`);
  assert.deepEqual(reloaded.json('state.revealedClues'), {}, 'a new stage resets revealed clues');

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
  assert.equal(g.run('AD_REWARD'), 60);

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
  const picked = g.json('buildLevelBoard(12, 0).targets');
  assert.equal(pool.includes(picked[0]), false, '3-letter target avoids the cooldown list');

  g.run(`TARGET_BY_LEN[3] = ['شنا', 'نان', 'دست']; state.recentTargetWords = ['شنا', 'نان', 'دست'];`);
  assert.equal(g.json('buildLevelBoard(4, 0).targets').length, 3, 'exhausted cooldown falls back gracefully');

  const fresh = game();
  fresh.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {}; fxConfetti = () => {}; SFX.victoryFanfare = () => {};
    state.level = 2; state.targetWords = ['شنا', 'نان'];
    state.foundTargets = new Set(['شنا', 'نان']); state.mode = 'IDLE'; slotRevealQueue = 0;
    checkLevelCompletion();`);
  assert.deepEqual(fresh.json('state.recentTargetWords'), ['شنا', 'نان']);
});

test('post-refill scramble scales by campaign level, avoids pre-formed targets, and keeps daily 1-shift', () => {
  const refillAt = (level, nonce) => game().json(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    loadLevel(${level}, ${nonce});
    const N = gridSize;
    const base = emptyCellMatrix(N), newSlots = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const letter = state.grid[r][c].letter;
      if (r < 2) newSlots.push({ r, c });
      else base[r][c] = { letter, isTarget: false };
    }
    const planned = planSolvableRefill(base, newSlots, false);
    const moves = lastRefillScrambleMoves;
    const solved = cloneCells(planned);
    for (let i = moves.length - 1; i >= 0; i--) {
      const m = moves[i];
      shiftCells(solved, m.axis, m.index, (N - (m.steps % N)) % N);
    }
    const remaining = state.targetWords.filter(w => !state.foundTargets.has(w));
    const planted = remaining.slice(0, Math.min(remaining.length, N));
    const needs = targetWordLetterNeeds(state.targetWords);
    const counts = {};
    planned.forEach(row => row.forEach(cell => { counts[cell.letter] = (counts[cell.letter] || 0) + 1; }));
    return {
      N, desired: refillScrambleShiftCount(), moves,
      axes: moves.map(m => m.axis[0]).join(''),
      perTarget: moves.length / Math.max(1, planted.length),
      preformed: Array.from(preformedWords(planned, N, new Set(state.targetWords))),
      capBad: N === 4
        ? Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs)) : [],
      solvable: planted.every(w => solved.some(row => rowHasDetectableWord(row, w)))
    };
  })()`);

  for (const [level, expected] of [[10, 1], [20, 2], [41, 2], [45, 3]]) {
    const r = refillAt(level, 3);
    assert.equal(r.desired, expected, `level ${level} shift count`);
    assert.equal(r.perTarget, expected, `level ${level} shifts per replanted target`);
    assert.deepEqual(r.preformed, [], `level ${level} settled board has zero pre-formed targets`);
    assert.deepEqual(r.capBad, [], `level ${level} preserves the 4×4 letter cap`);
    assert.equal(r.solvable, true, `level ${level} planted words stay solvable`);
    if (expected >= 2) {
      assert.equal(r.axes.includes('R') && r.axes.includes('C') && !/(.)\1/.test(r.axes),
        true, `level ${level} uses alternating axes`);
    } else {
      assert.equal(r.axes, 'R'.repeat(r.moves.length), `level ${level} keeps 1 cyclic row shift`);
    }
  }

  const dailyGame = game();
  dailyGame.run('dailyRuntime.active = true; state.level = 35;');
  const daily = dailyGame.json(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    loadLevel(35, 3);
    const N = gridSize;
    const base = emptyCellMatrix(N), newSlots = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const letter = state.grid[r][c].letter;
      if (r < 2) newSlots.push({ r, c });
      else base[r][c] = { letter, isTarget: false };
    }
    planSolvableRefill(base, newSlots, false);
    const planted = Math.min(state.targetWords.length, N);
    return { perTarget: lastRefillScrambleMoves.length / planted,
      axes: lastRefillScrambleMoves.map(m => m.axis[0]).join('') };
  })()`);
  assert.equal(daily.perTarget, 1, 'daily challenge keeps the original single row shift');
  assert.equal(daily.axes, 'R'.repeat(daily.axes.length));
});

test('objective tray switches to compact mode for 5–6 word and >16-slot stages', () => {
  const g = game();
  const slots = g.elements.get('hudGoalSlots');
  const compactFor = words => {
    g.run(`state.targetWords = ${JSON.stringify(words)}; buildObjectiveSlots();`);
    return slots.classList.contains('obj-slots--compact');
  };

  assert.equal(compactFor(['ابر', 'باد', 'درم', 'شنا']), false, '4×3-letter stage stays roomy');
  assert.equal(compactFor(['کتاب', 'آبشار', 'کوه', 'باران']), true, '4-word >16-slot stage compacts');
  assert.equal(compactFor(['ابر', 'کتاب', 'باد', 'آبشار', 'کوه']), true, '5-word stage compacts');
  assert.equal(compactFor(['کتاب', 'آبشار', 'کوه', 'کتاب', 'باران', 'کوه']), true, '6-word stage compacts');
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

  // موسیقی متن همچنان تمیز در وضعیت غیرفعال می‌ماند
  const musicAt = modal.indexOf('icoMusic');
  const musicRow = modal.slice(musicAt, modal.indexOf('</button>', musicAt));
  assert.match(musicRow, /موسیقی متن<small>به‌زودی<\/small>/);
  assert.match(musicRow, /<button class="switch" type="button" disabled/);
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

