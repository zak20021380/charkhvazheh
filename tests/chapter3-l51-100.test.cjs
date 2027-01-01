// Chapter 3 (L51–L100) — ultra-slow wave curve, 5-letter concrete filter,
// smart tier caps, 4-mode rotating Amirza cohesion, Band-2/Band-3 live ease
// floor, 4 debut starter clues and L1–L50 byte-identical immutability.
// Runs the real page scripts in a browser-less VM (same harness as Chapter 2).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { html, words, script } = require('./load-game.cjs');

function game() {
  const elements = new Map(), timers = new Map(), storage = new Map(), frames = [];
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
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
    remove() {
      this.isConnected = false;
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
    }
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
    hidden: false, visibilityState: 'visible', activeElement: null, listeners: {},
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
    requestAnimationFrame: callback => { frames.push(callback); return frames.length; },
    cancelAnimationFrame() {}, addEventListener() {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  run(`state.soundOn = false; loadSave(); buildMapNodes();
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; positionFeedbackZones = () => {};
    syncMenuHUD = () => {}; hideRewardedBoosterPill = () => {};
    updateHUD = () => {}; saveProgress = () => {};
    addDiscoveredWordPill = () => {}; registerWordDiscovery = () => 1;
    storePiggyBonusWord = () => {}; onLeagueBonusWord = () => {};
    noteVictoryAssistance = () => {}; offerRewardedBooster = () => false; showToast = () => {};
    applyGoalSlotLayout = () => {};`);
  return { run, sandbox, elements, storage, json: code => JSON.parse(JSON.stringify(run(code))) };
}

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const norm = s => String(s).trim().replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه').replace(/\u200c/g, '');

const EXPECTED_PLANS = {"51": [3, 4, [3, 3, 4, 4], 1, 2], "52": [3, 4, [3, 3, 4, 4, 4], 1, 2], "53": [3, 4, [3, 4, 4, 4, 4], 1, 2], "54": [3, 4, [3, 4, 4, 4], 1, 2], "55": [3, 4, [3, 4, 4, 4, 4], 1, 2], "56": [3, 4, [3, 3, 3, 4, 4, 4], 1, 2], "57": [3, 4, [3, 3, 4, 4, 4], 1, 2], "58": [3, 4, [3, 3, 4, 4, 4, 4], 1, 2], "59": [3, 4, [4, 4, 4, 4, 4], 1, 2], "60": [4, 4, [3, 3, 4, 4], 1, 1], "61": [4, 4, [3, 3, 4, 4, 4], 1, 2], "62": [4, 4, [3, 4, 4, 4, 4], 1, 2], "63": [3, 4, [3, 3, 4, 4], 1, 2], "64": [4, 4, [3, 4, 4, 4, 4], 1, 2], "65": [4, 4, [3, 3, 4, 4, 4, 4], 1, 2], "66": [4, 4, [3, 4, 4, 4, 4], 1, 2], "67": [4, 4, [3, 4, 4, 4, 4, 4], 1, 2], "68": [4, 4, [4, 4, 4, 4, 4], 1, 2], "69": [3, 4, [3, 4, 4, 4], 1, 2], "70": [4, 4, [3, 4, 4, 4, 4, 4], 1, 2], "71": [4, 4, [3, 4, 4, 4, 4], 1, 2], "72": [4, 4, [4, 4, 4, 4, 4, 4], 1, 2], "73": [4, 4, [3, 3, 4, 4, 4], 1, 2], "74": [4, 4, [3, 4, 4, 4, 4, 4], 1, 2], "75": [4, 5, [3, 3, 4, 4, 4], 1, 1], "76": [4, 5, [3, 4, 4, 4, 4], 1, 2], "77": [4, 5, [3, 4, 4, 5], 1, 1], "78": [4, 4, [3, 3, 4, 4, 4], 1, 2], "79": [4, 5, [3, 3, 4, 4, 5], 1, 2], "80": [4, 5, [3, 3, 4, 4, 4, 5], 1, 2], "81": [4, 5, [3, 4, 4, 4, 5], 1, 2], "82": [4, 5, [3, 4, 4, 5, 5], 1, 2], "83": [4, 4, [3, 4, 4, 4, 4], 1, 2], "84": [4, 5, [3, 3, 4, 4, 5, 5], 1, 2], "85": [4, 5, [3, 4, 4, 4, 5, 5], 1, 2], "86": [4, 5, [4, 4, 4, 4, 5], 2, 2], "87": [4, 5, [3, 3, 3, 4, 4, 4, 5], 2, 2], "88": [4, 5, [3, 4, 4, 4, 5], 2, 2], "89": [4, 5, [3, 4, 4, 4, 5, 5], 1, 2], "90": [4, 5, [4, 4, 4, 4, 5, 5], 1, 2], "91": [4, 5, [3, 4, 4, 5, 5], 1, 2], "92": [4, 5, [3, 4, 4, 4, 5, 5], 1, 2], "93": [5, 5, [3, 4, 4, 4, 5], 1, 2], "94": [5, 5, [3, 4, 4, 4, 5, 5], 1, 2], "95": [5, 5, [4, 4, 4, 4, 5, 5], 1, 2], "96": [4, 5, [3, 4, 4, 4, 5], 1, 2], "97": [5, 5, [3, 4, 4, 5, 5, 5], 2, 2], "98": [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2], "99": [5, 5, [3, 4, 4, 4, 5], 1, 2], "100": [5, 5, [3, 4, 4, 4, 5, 5, 5], 2, 2]};
const PRE_PHASE3_L1_50_HASHES = ["9c963a91231fce10e214903e993f008182d161fd9527bfeb93c990f6e2d3f2a8", "b6646951c6cb036101ccf70476f4b5f3e03704bd9a56ec4140817e2d51c63716", "ca68ed804fe116bdd67bbb3009abe0930f4628d62adee2f8efcf12529176d131", "ab9ee4688bb88d1dcaad7530c47b339abe849c72caeecb2fd37d701c5a3306ad", "02aacc2421996a580778f4788fda49fc8242987b8c8315ed35a55d31e8d6ccb1", "aa7d3b384ea069cfdc6cdc668ed075ea41946c432a36002f9911386b9133c41c", "b0795b8a86e752a860f08f903458d159a728a92fe8872b702a0a840376292e43", "76ba691fb363f6e463a4f42d55bafae7008b1b4283f7e8f5d223c47aeeeac7f0", "dc2d26a673bf1c0969af0f8cbed505ec4602e33928c145455aebd84b70dd5db3", "e15184f0a47638049b5bc23b08da35ea34b907308ab9bd7a6225b837109dc28b", "ea180f09e34a0c99fd3dc956342c74da7386e149917bc479e631e53737ec12ae", "47dc4ea8c7ab8b1cccebcbcc9872e59a27fd367ffba5b6c3ca5263d81dd85c20", "91d4433471a594d8b79fd239660380fd35922b45b7cd2a6c05f501efe2fd690b", "b3f84817f416a3910d539d871eaee81dc595ea291d955672336eaa78c8591512", "7afc2be7fb23ac11776ac63012ba09799337dfe4c7933e55bb86ae6acb798c5a", "3852309eed0774dba69f0ee5aa4e7e72205303e8df01ad591aef90cfaca44357", "eb7f4bc6738a2654f5c279bddb5f11bc718ca30a3d15bb53f7c170282f21b8cb", "815441721135da258dc196bd37e1346b405b04b27b1f5e4e063d0e6297d8ba12", "a24d658a1ca9fff5005cc149f2fb3b732fd13205101ae7eaf6097a3d0582677f", "522ed70c22bf0356cb7648c84e72df20aef16eea94b21adbdb0225aa178bc9ed", "0590c8dc6ba32fc18df7fd8a0242fdfc3e0fcddb30ae557f68ec983477e3abf3", "bd8ae2d53d5fe717e7fd185045028652fe7e5a7ee22429d5b6d1c2e4dfa04d6e", "79e1c5b2eeb371c4d4cb2d821ab7ce8e8c85ff5a40b4f7622d4058e7f2c84b3b", "bd8f06381a8c8760a13fda1836b1b5305912fd9dcc6891655967013534e03d01", "fd532fb40bc25605146c32d3efab4ed56c4662ef1d0a604fa7484d945aea5e2a", "535ae8ca831ceff9cdff200c5d97040df80204a2800be02483951e0d10467d60", "5ac1f8f9ef725fbd9abc7e02fe1a861a91efffd8b19edfdcaf29c86e1d93a099", "6c1f1dfe843c6bee0b54fa83efe09503efb6e508ee2d90262a8b82df3ba56fcd", "bec5e4c9542c1adea0d5e50f37bc8a20f3ba1b81302ef23de0df9156ebf7a373", "9d20b512542b463d08d2b1a19f260e9f45759c940e5054aad08a7624c928173b", "113b65bfa518284a3feff97322c9faadbd1d50eb3e2485d4cb9e6006e567e363", "83bebfb5a1d32e02b59f6b271cec218905cd39f53354cb6a6ed0f80ca23bcc31", "82ee81992e8a890724e9368dac5d7a28d7f43c6ad40d57a29f7a0d89690aa177", "a32fb274c589210eab51106ff9e88e51570fbb9fbb4b16763a3ea39b46ed3e36", "c2c2255e4a0c569dacd30f78ecace9dd01e5d86853ccf952dbc0461a38366499", "9a57f16eaca0b62843892e722a01f6b12cbe747c058e134064078011b3f0c120", "21947a3c49600f3da736afb3c172fc39bcfb4c8b9da101cee4c6417e9d4962bf", "9590c60cbf4b68611b24a7fd843687801f77d3b799f3b931cd43ecf351fa53a6", "f41990df9383edf0162c047406ea8674825664ef5949c6ca6016a96df165b147", "cfdc0f9e219ca581f61a0fe78d42734ac559eb29e6881b75c7ebbeaa96531a64", "446164cf35950a7eef73f918ba934fb0d2a68888c53a8f65db5318130b2d5700", "9ae23b38df91792ed73c0dedd194804afae40d760f42ab6bc7e5e41b43b528b5", "d08cf831d4478d05ff1a3c58cc64a1fa014851096f6232b4e9cabce1016599f2", "7f32229e33efe64f0cbd48180a1701710412d47e25661a61e5fddcae80c6a100", "ad36cf22dd26d19c0c1dabd2e6b5d23a55131cb93a96179b2a184407f5ed0d1e", "49db7bfeda694ddbf22a68e33e1fbfe617b6622f6a3c281c6671b7d22d8167bc", "67af31b9c1d57758e31284275747a73487a6e972a79f67d369e7a74534e4418f", "35f00aec15149a2e3d0909ce86d17186fa058f07e01df8902373c09dfe699b9e", "498c17a4ba2291ca0b9b7be2a742ce03c5d54629fa019e371701a12fdf77def7", "1d7d4fa22a21d57ea46c3f1f077b51bf60d618b941562315a76b5dbe6bfe65ad"];
const PRE_PHASE3_L1_50_COMBINED = '4d96ebe4ddc998f578bef2368fa5f83c32ac1da2741cabcd00443600bfbfe44a';

const AUDIT_BANNED_5 = [
  'آرامش', 'آرایش', 'آزادی', 'آسایش', 'آسوده', 'آشکار', 'آگاهی', 'آینده', 'اسباب', 'استان',
  'اخلاق', 'اداره', 'اراده', 'امنیت', 'آموزش', 'احساس', 'انصاف', 'انسان', 'مرحله', 'فاصله',
  'منطقه', 'مقدار', 'هزینه', 'کنترل', 'کابوس', 'تصویر', 'اتصال', 'اتفاق', 'ارتقا', 'ارسال',
  'اساسی', 'اشاره', 'اصلاح', 'اضافه', 'اطلاع', 'اعلام', 'اقدام', 'امانت', 'انجمن', 'اهمیت',
  'ایمنی', 'استرس', 'افسوس', 'افکار', 'بودجه', 'تعطیل', 'تخفیف', 'شماره', 'دایره', 'اندام',
  'ژنتیک', 'آلرژی', 'رطوبت', 'تراکت', 'اسکلت', 'فینال', 'استیل'
];

const INTRO_STAGES = new Set([60, 75, 77, 93]);

let cached = null;
function collect() {
  if (cached) return cached;
  const g = game();
  g.run("activeScreen = 'game';");
  const rows = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 100; lv++) {
      state.restoredStage = null;
      loadLevel(lv, 0);
      const matrix = boardLetterMatrix();
      const targets = state.targetWords.slice();
      const planted = targets.slice(0, Math.min(targets.length, state.rows));
      const coh = evaluateAmirzaCohesion(targets);
      const floor = evaluateEarlyLiveEaseFloor(matrix, planted, lv);
      const longest = targets.reduce((best, w) => w.length > best.length ? w : best, targets[0]);
      const starter = starterClueTargetForLevel(lv, targets);
      out.push({
        level: lv, rows: state.rows, cols: state.cols,
        targets: targets, lengths: targets.map(w => w.length),
        grid: state.grid.map(r => r.map(t => t.letter)),
        targetTiles: state.grid.map(r => r.map(t => !!t.isTarget)),
        plan: getLevelPlan(lv),
        tiers: targets.map(w => wordDifficultyTier(w)),
        concreteOk: targets.every(w => {
          const tier = wordDifficultyTier(w);
          if (tier === 1) {
            if (CONCRETE_DEMOTED_SET.has(w)) return false;
            if (w.length === 5 && CONCRETE_DEMOTED_5_SET.has(w)) return false;
            return true;
          }
          if (tier === 2) {
            const pool = w.length === 5 ? PHASE3_CONCRETE_TIER2_BY_LEN[5] : CONCRETE_TIER2_BY_LEN[w.length];
            return pool.indexOf(w) !== -1;
          }
          return PHASE3_CONCRETE_TIER3_BY_LEN[w.length].indexOf(w) !== -1;
        }),
        demoted: targets.filter(w => CONCRETE_DEMOTED_SET.has(w) || CONCRETE_DEMOTED_5_SET.has(w)),
        cohesion: {
          ok: coh.ok, rule: coh.rule, score: coh.score, dominantStart: coh.dominantStart,
          sameStartMax: coh.sameStartMax, dualPairs: coh.dualPairs,
          rhymeFamily: coh.rhymeFamily, themeFamily: coh.themeFamily
        },
        floor: {
          ok: floor.ok, band: floor.band, quiet: floor.quiet, oneSlide: floor.oneSlide,
          nonWrapOneSlide: floor.nonWrapOneSlide, withinTwo: floor.withinTwo, beyondTwo: floor.beyondTwo
        },
        matches: scanLetterMatrix(matrix).length,
        plantedCount: planted.length,
        clues: JSON.parse(JSON.stringify(state.revealedClues)),
        starter: starter, longest: longest,
        freeShuffleAvailable: state.freeShuffleAvailable,
        nudge: idleNudgeDelayForLevel(lv)
      });
    }
    return out;
  })()`);
  cached = { g, rows };
  return cached;
}

test('Chapter 3: L1–L50 live boards remain 100% byte-identical to pre-Phase-3', () => {
  const { rows } = collect();
  const boards = rows.slice(0, 50).map(r => ({
    level: r.level, rows: r.rows, cols: r.cols, targets: r.targets,
    grid: r.grid, targetTiles: r.targetTiles
  }));
  assert.equal(sha(JSON.stringify(boards)), PRE_PHASE3_L1_50_COMBINED,
    'L1–L50 combined live-board hash equals the pre-Phase-3 hash');
  for (let i = 0; i < 50; i++) {
    assert.equal(sha(JSON.stringify(boards[i])), PRE_PHASE3_L1_50_HASHES[i],
      `L${i + 1} live board is byte-identical to pre-Phase-3`);
  }
});

test('Chapter 3: L51–L100 exact ultra-slow curve, milestones, breathers and tier mix', () => {
  const { g, rows } = collect();
  for (let lv = 51; lv <= 100; lv++) {
    const row = rows[lv - 1];
    const exp = EXPECTED_PLANS[lv];
    const [er, ec, elens, emin, emax] = exp;
    const label = `L${lv}`;
    assert.deepEqual(row.plan, {
      rows: er, cols: ec, gridSize: Math.max(er, ec), lengths: elens.slice(), minShifts: emin, maxShifts: emax
    }, `${label}: exact stage plan`);
    assert.equal(row.rows, er, `${label}: rows`);
    assert.equal(row.cols, ec, `${label}: cols`);
    assert.deepEqual(row.lengths, elens, `${label}: live target lengths match plan`);
    assert.equal(row.lengths.length, elens.length, `${label}: word count`);
    assert.ok(row.lengths.every(len => len >= 3 && len <= 5 && len <= ec), `${label}: lengths fit`);
    assert.equal(new Set(row.targets).size, row.targets.length, `${label}: unique targets`);
  }

  // First-ever milestones are isolated on their own stages (never stacked).
  const byLv = lv => rows[lv - 1];
  assert.deepEqual(byLv(51).lengths, [3, 3, 4, 4], 'L51 breather 4w right after L50 finale');
  assert.ok(rows.slice(50, 55).every(r => r.lengths.length < 6), 'no 6-word stage before L56');
  assert.deepEqual(byLv(56).lengths, [3, 3, 3, 4, 4, 4], 'L56 first 6-word stage cushioned with three 3-letters');
  assert.deepEqual([byLv(60).rows, byLv(60).cols, byLv(60).lengths], [4, 4, [3, 3, 4, 4]], 'L60 first 4×4 with 4 words');
  assert.ok(rows.slice(50, 74).every(r => r.rows !== 4 || r.cols !== 4 || r.level === 60 || r.level >= 61),
    '4×4 debuts at L60');
  assert.ok(rows.slice(50, 74).every(r => !(r.rows === 4 && r.cols === 5)), 'no 4×5 before L75');
  assert.deepEqual([byLv(75).rows, byLv(75).cols, byLv(75).lengths], [4, 5, [3, 3, 4, 4, 4]], 'L75 first 4×5 with 5 words');
  assert.ok(byLv(75).lengths.every(len => len < 5), 'L75 first 4×5 has ZERO 5-letter words');
  assert.ok(rows.slice(50, 76).every(r => r.lengths.every(len => len <= 4)), 'no 5-letter word before L77');
  assert.deepEqual([byLv(77).rows, byLv(77).cols, byLv(77).lengths], [4, 5, [3, 4, 4, 5]], 'L77 first 5-letter word with 4w');
  assert.equal(byLv(77).lengths.filter(len => len === 5).length, 1, 'L77 introduces exactly one 5-letter word');
  assert.ok(rows.slice(50, 86).every(r => r.lengths.length < 7), 'no 7-word stage before L87');
  assert.deepEqual(byLv(87).lengths, [3, 3, 3, 4, 4, 4, 5], 'L87 first 7-word stage cushioned with three 3-letters');
  assert.ok(rows.slice(50, 92).every(r => !(r.rows === 5 && r.cols === 5)), 'no 5×5 before L93');
  assert.deepEqual([byLv(93).rows, byLv(93).cols, byLv(93).lengths], [5, 5, [3, 4, 4, 4, 5]], 'L93 first 5×5 with 5 words');
  assert.deepEqual(byLv(100).lengths, [3, 4, 4, 4, 5, 5, 5], 'L100 grand finale 7w');

  // Breathers intact.
  const breathers = {
    51: 4, 54: 4, 57: 5, 60: 4, 63: 4, 66: 5, 69: 4, 73: 5,
    78: 5, 81: 5, 83: 5, 86: 5, 88: 5, 91: 5, 96: 5, 99: 5
  };
  for (const [lv, count] of Object.entries(breathers)) {
    assert.equal(byLv(Number(lv)).lengths.length, count, `L${lv}: breather word count`);
  }
  assert.deepEqual([byLv(63).rows, byLv(63).cols], [3, 4], 'L63 3×4 breather');
  assert.deepEqual([byLv(69).rows, byLv(69).cols], [3, 4], 'L69 3×4 breather');
  assert.deepEqual([byLv(78).rows, byLv(78).cols], [4, 4], 'L78 4×4 breather');
  assert.deepEqual([byLv(83).rows, byLv(83).cols], [4, 4], 'L83 4×4 breather');
  assert.deepEqual([byLv(96).rows, byLv(96).cols], [4, 5], 'L96 4×5 breather');

  // Tier mixes aligned with phase3TierCaps; L1–50 untouched, L101–115/116–150
  // follow Phase 4 (phase4TierCaps) and L151+ follows Phase 5 (phase5TierCaps).
  const mixes = g.json(`[50,51,61,62,80,81,100,101,115,116,150,151].map(lv => tierMixForLevel(lv))`);
  assert.deepEqual(mixes, [
    [0.75, 0.25, 0], [0.65, 0.35, 0], [0.65, 0.35, 0],
    [0.55, 0.35, 0.10], [0.55, 0.35, 0.10], [0.45, 0.35, 0.20],
    [0.45, 0.35, 0.20], [0.55, 0.35, 0.10], [0.55, 0.35, 0.10],
    [0.45, 0.35, 0.20], [0.45, 0.35, 0.20], [0.55, 0.35, 0.10]
  ]);
});

test('Chapter 3: concrete vocabulary, banned dry/abstract filter and strict tier caps', () => {
  const { g, rows } = collect();
  const caps = g.json('Array.from({ length: 50 }, (_, i) => phase3TierCaps(i + 51))');
  for (let i = 0; i < 50; i++) {
    const lv = i + 51;
    const row = rows[lv - 1];
    const label = `L${lv}`;
    const maxT3 = lv <= 61 ? 0 : lv <= 80 ? 1 : 2;
    assert.deepEqual(caps[i], { maxTier2: 2, maxTier3: maxT3, minTier1: 2 }, `${label}: phase3TierCaps`);
    const t1 = row.tiers.filter(t => t === 1).length;
    const t2 = row.tiers.filter(t => t === 2).length;
    const t3 = row.tiers.filter(t => t === 3).length;
    assert.ok(t1 >= 2, `${label}: always >=2 Tier-1 words (got ${t1})`);
    assert.ok(t2 <= 2, `${label}: max 2 Tier-2 words (got ${t2})`);
    assert.ok(t3 <= maxT3, `${label}: Tier-3 cap ${maxT3} (got ${t3})`);
    assert.ok(t1 + t2 + t3 === row.targets.length, `${label}: tier counts cover all targets`);
    assert.equal(row.concreteOk, true, `${label}: 100% concrete vocabulary (Tier-1/2/3 pools)`);
    assert.deepEqual(row.demoted, [], `${label}: zero demoted dry/abstract words`);
    assert.ok(row.targets.every(w => !AUDIT_BANNED_5.map(norm).includes(w)), `${label}: zero audit-banned 5-letter words`);
  }
  // Every audit-banned 5-letter token is actually registered in the runtime demoted set.
  const bannedRegistered = g.json(`${JSON.stringify(AUDIT_BANNED_5)}.map(normalizeWord).filter(w => !CONCRETE_DEMOTED_5_SET.has(w))`);
  assert.deepEqual(bannedRegistered, [], 'every audit 5-letter banned token is demoted at runtime');
  // Concrete Tier-3 allowlist is non-empty for all three lengths and excludes audit tokens.
  const t3 = g.json(`({
    3: PHASE3_CONCRETE_TIER3_BY_LEN[3].length, 4: PHASE3_CONCRETE_TIER3_BY_LEN[4].length, 5: PHASE3_CONCRETE_TIER3_BY_LEN[5].length,
    banned: PHASE3_CONCRETE_TIER3_BY_LEN[3].concat(PHASE3_CONCRETE_TIER3_BY_LEN[4], PHASE3_CONCRETE_TIER3_BY_LEN[5])
      .filter(w => ${JSON.stringify(['خلا','قوس','بخت','جلا','جلد','جوی','لطمه','طعنه','قرعه','تردد','سقوط','شتاب','شعار','شعاع','صنعت','ظاهر','عبور','مانع','محور','پناه','رباط','بخیه','واگن','کانو','شاسی','توده','روند','نماد','گردش','نگرش','گذار','پوزش','پیشه','مصرف','مدار'])}.map(normalizeWord).includes(w))
  })`);
  assert.ok(t3[3] > 0 && t3[4] > 0 && t3[5] > 0, 'concrete Tier-3 allowlist populated for 3/4/5 letters');
  assert.deepEqual(t3.banned, [], 'harsh/abstract Tier-3 words excluded from the allowlist');
});

test('Chapter 3: 100% Amirza cohesion with genuinely varied rules (0 NONE, >=3 types, max <=60%)', () => {
  const { rows } = collect();
  const allowed = new Set(['all-same-start', 'three-same-start', 'dual-same-start-pairs', 'rhyme-family', 'semantic-theme']);
  const counts = {};
  for (let lv = 51; lv <= 100; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    assert.equal(row.cohesion.ok, true, `${label}: cohesion passes (rule ${row.cohesion.rule})`);
    assert.notEqual(row.cohesion.rule, 'none', `${label}: never a disconnected NONE stage`);
    assert.ok(allowed.has(row.cohesion.rule), `${label}: verifiable cohesion rule (${row.cohesion.rule})`);
    counts[row.cohesion.rule] = (counts[row.cohesion.rule] || 0) + 1;
  }
  const distinct = Object.keys(counts).length;
  assert.ok(distinct >= 3, `at least 3 distinct cohesion types across L51–L100 (got ${distinct}: ${JSON.stringify(counts)})`);
  const maxCount = Math.max(...Object.values(counts));
  assert.ok(maxCount <= 30, `no single cohesion rule exceeds 60% of L51–L100 (max ${maxCount}/50: ${JSON.stringify(counts)})`);
});

test('Chapter 3: 100% of L51–L100 live boards are quiet with >=1 live 1-slide target and zero >2-slide targets', () => {
  const { rows } = collect();
  for (let lv = 51; lv <= 100; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    const expectedBand = lv <= 60 ? 2 : 3;
    assert.equal(row.matches, 0, `${label}: live board quiet (0 preformed words)`);
    assert.equal(row.floor.quiet, true, `${label}: ease floor sees a quiet board`);
    assert.equal(row.floor.band, expectedBand, `${label}: Band-${expectedBand} ease evaluator active`);
    assert.equal(row.floor.ok, true, `${label}: live ease floor passes`);
    assert.ok(row.floor.oneSlide >= 1, `${label}: >=1 live 1-slide planted target (${row.floor.oneSlide})`);
    assert.equal(row.floor.beyondTwo, 0, `${label}: ZERO planted targets need >2 slides`);
    assert.equal(row.floor.withinTwo, row.plantedCount, `${label}: every planted target solvable within 2 slides`);
  }
});

test('Chapter 3: starter clue ONLY on debut stages {60,75,77,93}; L51–L100 chain-free; nudge 24s; 1 free shuffle', () => {
  const { g, rows } = collect();
  for (let lv = 51; lv <= 100; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    const keys = Object.keys(row.clues);
    if (INTRO_STAGES.has(lv)) {
      assert.equal(row.starter, row.longest, `${label}: starter targets the longest word`);
      assert.deepEqual(keys, [norm(row.longest)], `${label}: exactly one starter clue on the longest target`);
      assert.deepEqual(row.clues[norm(row.longest)], [0], `${label}: starter clue is index 0 only`);
    } else {
      assert.equal(row.starter, null, `${label}: no starter clue target`);
      assert.deepEqual(keys, [], `${label}: no revealed clues on non-debut stage`);
    }
    assert.equal(row.nudge, 24000, `${label}: idle nudge stays 24000ms`);
    assert.equal(row.freeShuffleAvailable, true, `${label}: fresh stage grants the one free shuffle`);
  }
  // L51 explicitly stays at zero starter clues (Chapter 2 contract).
  assert.deepEqual(rows[50].clues, {}, 'L51 stays chain-free with zero starter clues');
  // L51–L100 never chain a clue after a solved target.
  g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
    state.coins = 50; loadLevel(60, 0);`);
  const t60 = g.json('state.targetWords');
  const nonStarter = t60.find(w => norm(w) !== norm(g.json('starterClueTargetForLevel(60, state.targetWords)')));
  const domino = g.json(`scoreMatch({ word: ${JSON.stringify(nonStarter)}, length: ${nonStarter.length}, cells: [] }, 0).dominoClue`);
  assert.equal(domino, null, 'L51–L100 has no chain reveal after a solved target');
  // 1 free shuffle per stage works across the band (first free, second paid 15).
  for (const lv of [60, 100]) {
    g.run(`state.coins = 50; state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
      loadLevel(${lv}, 0);`);
    assert.equal(g.run('state.freeShuffleAvailable'), true, `L${lv}: fresh stage free shuffle available`);
    const first = g.json('triggerShuffle()');
    assert.equal(first.usedFreeStage, true, `L${lv}: first shuffle is free`);
    assert.equal(g.run('state.coins'), 50, `L${lv}: free shuffle deducts 0 coins`);
    const second = g.json('triggerShuffle()');
    assert.equal(second.usedFreeStage, false, `L${lv}: second shuffle is paid`);
    assert.equal(g.run('state.coins'), 35, `L${lv}: second shuffle charges 15 coins`);
  }
});
