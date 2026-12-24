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
      const names = new Set(classes.split(/\s+/));
      this.classList = {
        add: (...items) => items.forEach(item => names.add(item)),
        remove: (...items) => items.forEach(item => names.delete(item)),
        contains: item => names.has(item),
        toggle: (item, force = !names.has(item)) => force ? names.add(item) : names.delete(item)
      };
    }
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
    querySelectorAll() { return []; }
  }
  for (const match of html.matchAll(/<\w+[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[1], new Element(match[1], match[0].match(/class="([^"]*)"/)?.[1]));
  }
  const packs = [...html.matchAll(/<button[^>]*data-sku="([^"]+)" data-coins="(\d+)"/g)].map(m => {
    const button = new Element(); button.dataset = { sku: m[1], coins: m[2] }; return button;
  });
  const tags = packs.map(() => new Element());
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
      if (selector === '[data-purchase-tag]') return tags;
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
    run, elements, packs, bridge: sandbox.GameMonetization,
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
  assert.equal(g.elements.get('modalPiggyCoins').textContent, '۲۸۰ سکه');
  assert.equal(g.elements.get('breakPiggyBtn').disabled, false);
  g.run('breakPiggyBank(); breakPiggyBank();');
  assert.equal(g.saved().coins, 430);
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

test('all ten chests use unlocked-level boundaries and pay once across reloads', () => {
  const g = game({ level: 9 });
  const tap = `onMapClick({target:{closest: selector => selector === '.map-chest' ? mapChests[0] : null}})`;
  g.run(tap);
  assert.equal(g.run('state.coins'), 150);
  g.run('state.level = 10; updateMapStates();');
  assert.equal(g.run('mapChests[0].classList.contains("is-claimable")'), true);
  g.run(`${tap}; ${tap};`);
  assert.equal(g.saved().coins, 270);
  assert.deepEqual(g.saved().claimedChests, [10]);
  const reloaded = game(g.saved());
  reloaded.run(tap);
  assert.equal(reloaded.run('state.coins'), 270);
  g.run(`state.level = 100; mapChests.forEach(chest => onMapClick({target:{closest: () => chest}}));`);
  assert.equal(g.saved().coins, 150 + 10 * 120);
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

test('both test packs credit the configured amounts and reject invalid products', async () => {
  const g = game();
  assert.equal(await g.bridge.purchaseProduct('coins_300', 300), true);
  assert.equal(await g.bridge.purchaseProduct('coins_1000', 1000), true);
  assert.equal(await g.bridge.purchaseProduct('coins_300', 9999), false);
  assert.equal(await g.bridge.purchaseProduct('unknown', 300), false);
  assert.equal(g.saved().coins, 1450);
});

test('SDK rewards are idempotent and failed native purchases do not fall back to test mode', async () => {
  const g = game();
  assert.equal(g.bridge.attachSDK({
    showRewardedAd(reward, cancel) { reward(); reward(); cancel(); return Promise.resolve(true); },
    purchaseProduct: () => Promise.reject(new Error('Canceled'))
  }), true);
  assert.equal(await g.bridge.showRewardedAd(), true);
  assert.equal(g.saved().coins, 210);
  assert.equal(await g.bridge.purchaseProduct('coins_300', 300), false);
  assert.equal(g.saved().coins, 210);
});

test('native purchase waits for confirmation, blocks reentry, and times out safely', async () => {
  const g = game();
  let confirm;
  g.bridge.attachSDK({ showRewardedAd: () => false, purchaseProduct: () => new Promise(resolve => { confirm = resolve; }) });
  const pending = g.bridge.purchaseProduct('coins_300', 300);
  assert.equal(await g.bridge.purchaseProduct('coins_1000', 1000), false);
  assert.equal(g.bridge.attachSDK(null), false);
  confirm(true);
  assert.equal(await pending, true);
  assert.equal(g.saved().coins, 450);
  const timedOut = g.bridge.purchaseProduct('coins_300', 300);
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
  await g.packs[0].listeners.click[0]();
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
  assert.match(dock, /<span class="power-title">کشف واژه<\/span>/);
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
});
