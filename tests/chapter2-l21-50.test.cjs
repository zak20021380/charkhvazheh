// Chapter 2 (L21–L50) — ultra-slow wave curve, concrete-everyday filter,
// Amirza cohesion scorer, Band-2 live ease floor, display-only short-to-long
// tray sort and smooth Domino Clue / idle nudge taper. Runs the real page
// scripts in a browser-less VM, exactly like tests/chapter1-l1-20.test.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { html, words, script, ROOT } = require('./load-game.cjs');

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
    globalThis.__origBuildObjectiveSlots = buildObjectiveSlots;
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; positionFeedbackZones = () => {};
    syncMenuHUD = () => {}; hideRewardedBoosterPill = () => {};
    updateHUD = () => {}; saveProgress = () => {};
    addDiscoveredWordPill = () => {}; registerWordDiscovery = () => 1;
    storePiggyBonusWord = () => {}; onLeagueBonusWord = () => {};
    noteVictoryAssistance = () => {}; offerRewardedBooster = () => false; showToast = () => {};
    applyGoalSlotLayout = () => {};`);
  return {
    run, sandbox, elements, storage,
    json: code => JSON.parse(JSON.stringify(run(code)))
  };
}

const sha = value => crypto.createHash('sha256').update(value).digest('hex');

const EXPECTED_LENGTHS = {
  21: [3, 3, 3], 22: [3, 3, 3, 3], 23: [3, 3, 3], 24: [3, 3, 3, 3], 25: [3, 3, 3, 3],
  26: [3, 3, 3], 27: [3, 3, 3, 3], 28: [3, 3, 4], 29: [3, 3, 3], 30: [3, 3, 3, 4],
  31: [3, 3, 3, 4], 32: [3, 3, 4, 4], 33: [3, 4, 4], 34: [3, 3, 3], 35: [3, 3, 4, 4],
  36: [3, 3, 3, 4], 37: [3, 3, 4, 4], 38: [3, 4, 4], 39: [3, 3, 3, 3, 4], 40: [3, 3, 4, 4],
  41: [3, 4, 4, 4], 42: [3, 3, 4], 43: [3, 3, 3, 4, 4], 44: [3, 3, 4, 4], 45: [3, 3, 3, 4, 4],
  46: [3, 4, 4, 4], 47: [3, 3, 4, 4, 4], 48: [4, 4, 4, 4], 49: [3, 3, 4, 4], 50: [3, 4, 4, 4, 4]
};
const BREATHER_LEVELS = [29, 34, 42, 49];

const AUDIT_BANNED_4 = [
  'سفید', 'سیاه', 'بنفش', 'بزرگ', 'کوچک', 'آسان', 'آزاد', 'تازه', 'تمیز', 'خالی',
  'خسته', 'دنیا', 'راحت', 'زیبا', 'سالم', 'قشنگ', 'جدید', 'تشنه', 'گران', 'عالی',
  'درست', 'روشن', 'ساده', 'سریع', 'شروع', 'آرام', 'پیدا', 'بالا', 'باور', 'بهتر',
  'بهره', 'بهشت', 'جالب', 'جرات', 'نجات', 'خدمت', 'شادی', 'نگاه', 'ویژه', 'تلاش',
  'لایه', 'تصور', 'اصلی', 'باقی', 'توان', 'بینش', 'مودب', 'راضی', 'بیمه', 'مربع',
  'مثلث', 'نقطه', 'گوشه', 'ردیف', 'مرکز', 'قطعه', 'فویل', 'گلسر', 'خلال', 'تسمه',
  'اردو', 'دلقک', 'الاغ'
];
const AUDIT_BANNED_3 = [
  'اشک', 'سخت', 'ترس', 'راز', 'خطر', 'سال', 'سبک', 'ظرف', 'زیپ', 'چیز', 'سود', 'بند',
  'جفت', 'شکل', 'درد', 'رمز', 'خشم', 'روح', 'دکل', 'ذوق', 'شغل', 'سخن', 'سند', 'سهم',
  'شرح', 'شرق', 'شعر', 'جهت', 'جهش', 'حکم', 'درک', 'دما', 'ذهن', 'رشد', 'رقم', 'روش',
  'شوک', 'منچ', 'ژله', 'تیپ', 'جنس', 'بغل', 'هال', 'مطب', 'دکه'
];

test('Chapter 2: L1–L20 live boards remain 100% identical to pre-Phase-2', () => {
  const g = game();
  const boards = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 20; lv++) {
      loadLevel(lv, 0);
      out.push({
        level: lv, rows: state.rows, cols: state.cols,
        targets: state.targetWords.slice(),
        grid: state.grid.map(row => row.map(t => t.letter)),
        targetTiles: state.grid.map(row => row.map(t => !!t.isTarget))
      });
    }
    return out;
  })()`);
  assert.equal(boards.length, 20);
  assert.equal(sha(JSON.stringify(boards)), 'd08025ed35701addca5ebff0dffcd9c78f8bdce6e74702fbe2df5cc14c82761d',
    'L1–L20 combined live-board hash is byte-identical to the pre-Phase-2 hash');
  assert.equal(sha(JSON.stringify(boards[0])), '9c963a91231fce10e214903e993f008182d161fd9527bfeb93c990f6e2d3f2a8', 'L1 hash pinned');
  assert.equal(sha(JSON.stringify(boards[19])), '522ed70c22bf0356cb7648c84e72df20aef16eea94b21adbdb0225aa178bc9ed', 'L20 hash pinned');
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'khzaneh-parity-baseline.json'), 'utf8'));
  assert.match(fixture.note, /Phase 2/);
  for (let i = 0; i < 20; i++) {
    assert.equal(sha(JSON.stringify(boards[i])), fixture.levels[i].sha, `L${i + 1} matches the parity baseline`);
  }
});

test('Chapter 2: L21–L50 exact ultra-slow curve, tier caps, concrete filter and 100% Amirza cohesion', () => {
  const g = game();
  const rows = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 50; lv++) {
      loadLevel(lv, 0);
      if (lv < 21) continue;
      const plan = getLevelPlan(lv);
      const targets = state.targetWords.slice();
      const coh = evaluateAmirzaCohesion(targets);
      out.push({
        lv, rows: plan.rows, cols: plan.cols, lengths: plan.lengths.slice(),
        minShifts: plan.minShifts, maxShifts: plan.maxShifts,
        targets, tiers: targets.map(w => wordDifficultyTier(w)),
        cohesion: coh,
        concreteTier2: targets.filter(w => wordDifficultyTier(w) === 2)
          .map(w => [w, CONCRETE_TIER2_BY_LEN[w.length].indexOf(w) !== -1]),
        demoted: targets.filter(w => CONCRETE_DEMOTED_SET.has(w)),
        bannedHit: targets.filter(w => ${JSON.stringify(AUDIT_BANNED_4.concat(AUDIT_BANNED_3))}
          .map(x => normalizeWord(x)).indexOf(w) !== -1)
      });
    }
    return out;
  })()`);
  assert.equal(rows.length, 30);

  // Audit banned lists are all actually registered as demoted at runtime.
  const auditRegistered = g.json(`${JSON.stringify(AUDIT_BANNED_4.concat(AUDIT_BANNED_3))}
    .map(w => normalizeWord(w)).filter(w => !CONCRETE_DEMOTED_SET.has(w))`);
  assert.deepEqual(auditRegistered, [], 'every audit-listed abstract/dry word is demoted at runtime');

  for (const row of rows) {
    const lv = row.lv;
    const label = `L${lv}`;
    const expectedLengths = EXPECTED_LENGTHS[lv];
    const [expRows, expCols] = (lv <= 25 || lv === 29 || lv === 34) ? [3, 3] : [3, 4];
    assert.equal(row.rows, expRows, `${label}: rows`);
    assert.equal(row.cols, expCols, `${label}: cols`);
    assert.deepEqual(row.lengths, expectedLengths, `${label}: exact ordered lengths`);
    assert.equal(row.lengths.length, expectedLengths.length, `${label}: word count`);
    assert.ok(row.lengths.length <= 5, `${label}: zero 6-word stages`);
    assert.ok(row.lengths.every(len => len === 3 || len === 4), `${label}: zero 5-letter words`);
    assert.ok(row.lengths.slice().sort((a, b) => a - b).join('') === row.lengths.join(''),
      `${label}: lengths ordered short-to-long`);
    assert.equal(row.minShifts, 1, `${label}: minShifts 1`);
    assert.equal(row.maxShifts, lv <= 30 ? 1 : 2, `${label}: smooth shift window`);
    assert.deepEqual(row.targets.map(w => w.length), expectedLengths, `${label}: live target lengths match plan`);

    // Tier caps & concrete filter
    assert.equal(row.tiers.filter(t => t === 3).length, 0, `${label}: no Tier-3 words`);
    const t1 = row.tiers.filter(t => t === 1).length;
    const t2 = row.tiers.filter(t => t === 2).length;
    if (lv <= 30) assert.equal(t2, 0, `${label}: 100% Tier 1`);
    else if (lv <= 45) assert.ok(t2 <= 1, `${label}: max 1 Tier-2 word`);
    else assert.ok(t2 <= 2, `${label}: max 2 Tier-2 words`);
    assert.ok(t1 >= 1 && t2 < row.targets.length, `${label}: never an all-Tier-2 stage`);
    assert.deepEqual(row.concreteTier2.filter(([, ok]) => !ok).map(([w]) => w), [],
      `${label}: Tier-2 draws restricted to the curated concrete subset`);
    assert.deepEqual(row.demoted, [], `${label}: zero demoted abstract/dry words`);
    assert.deepEqual(row.bannedHit, [], `${label}: zero audit-banned words`);

    // Amirza cohesion hard guarantee
    const coh = row.cohesion;
    assert.equal(coh.ok, true, `${label}: cohesion rule satisfied (${coh.rule})`);
    assert.ok(['all-same-start', 'three-same-start', 'dual-same-start-pairs', 'rhyme-family', 'semantic-theme']
      .includes(coh.rule), `${label}: verifiable cohesion rule (${coh.rule})`);
    assert.ok(coh.allSameStart || coh.sameStartMax >= 3 || coh.dualPairs || coh.rhymeFamily || coh.themeFamily,
      `${label}: at least one Amirza signal holds`);
    assert.ok(new Set(row.targets).size === row.targets.length, `${label}: unique targets`);
  }

  // Breathers keep word counts light.
  for (const lv of BREATHER_LEVELS) {
    const row = rows.find(r => r.lv === lv);
    assert.ok(row.lengths.length <= 4, `L${lv}: breather stage stays <= 4 words`);
    assert.ok(row.lengths.every(len => len === 3) || lv === 42 || lv === 49,
      `L${lv}: breather stays light on 4-letter words`);
  }
  assert.deepEqual(BREATHER_LEVELS.map(lv => rows.find(r => r.lv === lv).lengths.length), [3, 3, 3, 4]);
  // L28 is the very first 4-letter word, L48 the first all-4-letter stage (4 words).
  assert.deepEqual(rows.find(r => r.lv === 28).lengths, [3, 3, 4]);
  assert.deepEqual(rows.find(r => r.lv === 48).lengths, [4, 4, 4, 4]);
  assert.ok(rows.filter(r => r.lv < 28).every(r => r.targets.every(w => w.length === 3)),
    'no 4-letter word before L28');
  assert.ok(rows.filter(r => r.lv > 48).every(r => !r.targets.every(w => w.length === 4)),
    'L48 is the only all-4-letter stage in L21–L50');
});

test('Chapter 2: 100% of L21–L50 live boards are quiet with >=1 one-slide target and zero >2-slide targets', () => {
  const g = game();
  const rows = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 50; lv++) {
      loadLevel(lv, 0);
      if (lv < 21) continue;
      const matrix = boardLetterMatrix();
      const planted = state.targetWords.slice(0, Math.min(state.targetWords.length, state.rows));
      const floor = evaluateEarlyLiveEaseFloor(matrix, planted, lv);
      out.push({
        lv, rows: state.rows, cols: state.cols,
        targets: state.targetWords.slice(), planted, floor,
        matches: scanLetterMatrix(matrix).length,
        primed: state.priming ? state.priming.primed.length : 0
      });
    }
    return out;
  })()`);
  assert.equal(rows.length, 30);
  for (const row of rows) {
    const label = `L${row.lv}`;
    assert.equal(row.matches, 0, `${label}: live board is quiet (0 preformed words)`);
    assert.equal(row.floor.quiet, true, `${label}: ease floor sees a quiet board`);
    assert.equal(row.floor.band, 2, `${label}: Band-2 ease evaluator active`);
    assert.equal(row.floor.ok, true, `${label}: live ease floor passes`);
    assert.ok(row.floor.oneSlide >= 1, `${label}: >=1 live 1-slide planted target (${row.floor.oneSlide})`);
    assert.equal(row.floor.beyondTwo, 0, `${label}: ZERO planted targets need >2 slides`);
    assert.ok(row.floor.withinTwo === row.planted.length, `${label}: every planted target solvable within 2 slides`);
    assert.ok(row.planted.length === Math.min(row.targets.length, row.rows), `${label}: planted prefix matches rows`);
  }
  // Band-2 priming applies to every L21–L50 stage at nonce 0 and stays ease-safe.
  const primed = g.json(`(() => {
    const bad = [];
    for (let lv = 21; lv <= 50; lv++) {
      state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
      const raw = buildLevelBoard(lv, 0);
      const a = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      const matrix = a.cells.map(r => r.map(c => c.letter));
      const ease = evaluateEarlyLiveEaseFloor(matrix, raw.plantedTargets, lv);
      if (initialPrimingBand(lv) !== 2 || a.band !== 2 || !a.applied || a.primed.length !== 1 ||
          a.primed[0].kind !== 'rtl_l_bend' || !ease.ok || scanLetterMatrix(matrix).length ||
          !initialBoardHasPrimedSolvePath(a.cells, a.primed[0], 3)) {
        bad.push({ lv, applied: a.applied, band: a.band, ease: ease.ok });
      }
    }
    return bad;
  })()`);
  assert.deepEqual(primed, [], 'Band-2 priming applied + ease-safe on all 30 stages');
});

test('Chapter 2: display-only short-to-long tray sort renders 3-letter words before 4-letter words without mutating state.targetWords', () => {
  const g = game();
  g.run(`buildObjectiveSlots = __origBuildObjectiveSlots;
    state.targetWords = ['کتاب', 'ابر', 'ماه', 'باد'];
    state.foundTargets = new Set();
    state.revealedClues = {};
    buildObjectiveSlots();`);
  const snap = g.json(`(() => {
    const groups = Array.from(document.getElementById('hudGoalSlots').querySelectorAll('.obj-word'));
    return {
      order: groups.map(gr => gr.dataset.word),
      slotCounts: groups.map(gr => gr.querySelectorAll('.obj-slot').length),
      targetWords: state.targetWords.slice()
    };
  })()`);
  assert.deepEqual(snap.order, ['ابر', 'ماه', 'باد', 'کتاب'],
    'tray renders 3-letter words first (stable original order) then the 4-letter word');
  assert.deepEqual(snap.slotCounts, [3, 3, 3, 4]);
  assert.deepEqual(snap.targetWords, ['کتاب', 'ابر', 'ماه', 'باد'],
    'state.targetWords canonical order is never mutated by display sorting');

  // Equal-length words keep their relative order (stable sort).
  g.run(`state.targetWords = ['درخت', 'کوه', 'ماهی', 'ابر', 'کتاب'];
    buildObjectiveSlots();`);
  const stable = g.json(`Array.from(document.getElementById('hudGoalSlots').querySelectorAll('.obj-word')).map(gr => gr.dataset.word)`);
  assert.deepEqual(stable, ['کوه', 'ابر', 'درخت', 'ماهی', 'کتاب'], 'stable short-to-long display order');
  assert.deepEqual(g.json('state.targetWords'), ['درخت', 'کوه', 'ماهی', 'ابر', 'کتاب'], 'canonical order preserved');
});

test('Chapter 2: Domino Clue taper (L21–35 starter+chain, L36–50 starter-only, L51+ none), idle nudge 20s bridge and free shuffle', () => {
  const g = game();
  g.run("activeScreen = 'game';");

  // L21–L35: starter clue prefers the 4-letter word when present.
  for (const lv of [21, 25, 28, 30, 33, 35]) {
    g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(${lv}, 0);`);
    const info = g.json(`(() => {
      const targets = state.targetWords.slice();
      const starter = starterClueTargetForLevel(${lv}, targets);
      return { targets, clues: state.revealedClues, starter };
    })()`);
    const longest = info.targets.reduce((best, w) => w.length > best.length ? w : best, info.targets[0]);
    assert.equal(info.starter, longest, `L${lv}: starter is the longest target`);
    if (info.targets.some(w => w.length === 4)) assert.equal(info.starter.length, 4, `L${lv}: starter prefers the 4-letter word`);
    assert.deepEqual(info.clues, { [g.run(`normalizeWord(${JSON.stringify(info.starter)})`)]: [0] },
      `L${lv}: exactly one starter index-0 clue`);
  }

  // L21–L35 chain reveal after a solved target.
  g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(21, 0);`);
  const t21 = g.json('state.targetWords');
  assert.deepEqual(g.json('state.revealedClues'), { [t21[0]]: [0] });
  const clue21 = g.json(`scoreMatch({ word: ${JSON.stringify(t21[0])}, length: 3, cells: [] }, 0).dominoClue`);
  assert.ok(clue21 && clue21.word === t21[1] && clue21.index === 0, 'L21 chains one clue letter to the next unsolved target');
  assert.deepEqual(g.json('state.revealedClues'), { [t21[1]]: [0] }, 'solved clue removed, next word gains index 0');

  g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(35, 0);`);
  const t35 = g.json('state.targetWords');
  const clue35 = g.json(`scoreMatch({ word: ${JSON.stringify(t35[0])}, length: ${t35[0].length}, cells: [] }, 0).dominoClue`);
  assert.ok(clue35, 'L35 still chains a domino clue after a match');
  assert.ok(g.run('state.targetWords.some(w => !state.foundTargets.has(w))'));

  // L36–L50: starter only (longest/4-letter word), no chain reveal after matches.
  for (const lv of [36, 42, 48, 50]) {
    g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(${lv}, 0);`);
    const info = g.json(`(() => {
      const targets = state.targetWords.slice();
      const clues = JSON.parse(JSON.stringify(state.revealedClues));
      const starter = starterClueTargetForLevel(${lv}, targets);
      const solveWord = targets.slice().reverse().find(w => normalizeWord(w) !== normalizeWord(starter));
      const domino = scoreMatch({ word: solveWord, length: solveWord.length, cells: [] }, 0).dominoClue;
      return { targets, clues, after: state.revealedClues, starter, domino, solveWord };
    })()`);
    assert.equal(info.starter.length, 4, `L${lv}: starter is a 4-letter word`);
    assert.deepEqual(info.clues, { [g.run(`normalizeWord(${JSON.stringify(info.starter)})`)]: [0] },
      `L${lv}: starter-only clue`);
    assert.equal(info.domino, null, `L${lv}: no chain reveal after a solved target`);
    assert.deepEqual(info.after, info.clues, `L${lv}: solving a non-starter target adds no new clue`);
  }

  // L51+: no domino clues at all.
  g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(51, 0);`);
  assert.deepEqual(g.json('state.revealedClues'), {}, 'L51+ receives no starter clue');
  const t51 = g.json('state.targetWords');
  assert.equal(g.json(`scoreMatch({ word: ${JSON.stringify(t51[0])}, length: ${t51[0].length}, cells: [] }, 0).dominoClue`), null,
    'L51+ has no chain reveal');

  // Idle nudge taper: 16s (L2–20) / 20s (L21–50) / 24s (L51+).
  const delays = g.json('[0,1,2,20,21,25,35,36,50,51,100].map(lv => idleNudgeDelayForLevel(lv))');
  assert.deepEqual(delays, [0, 0, 16000, 16000, 20000, 20000, 20000, 20000, 20000, 24000, 24000]);
  g.run('state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(30, 0); state.coins = 50;');
  const t30 = g.run('performance.now()');
  assert.equal(g.run(`maybeShowIdleNudge(${t30 + 19999})`), false, 'L21–L50: no nudge before 20 seconds');
  assert.equal(g.run(`maybeShowIdleNudge(${t30 + 20000})`), true, 'L21–L50: nudge fires at 20 seconds');
  assert.equal(g.run('state.coins'), 50, 'L21–L50 idle nudge costs 0 coins');
  g.run('state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(51, 0); state.coins = 50;');
  const t51b = g.run('performance.now()');
  assert.equal(g.run(`maybeShowIdleNudge(${t51b + 23999})`), false, 'L51+: waits 24 seconds');
  assert.equal(g.run(`maybeShowIdleNudge(${t51b + 24000})`), true, 'L51+: fires at 24 seconds');

  // One free shuffle per stage keeps working seamlessly across L21–L50.
  g.run('state.coins = 50; state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = []; loadLevel(30, 0);');
  assert.equal(g.run('state.freeShuffleAvailable'), true, 'L30 fresh stage grants the free shuffle');
  const first = g.json('triggerShuffle()');
  assert.equal(first.usedFreeStage, true, 'L30 first shuffle is the free stage shuffle');
  assert.equal(g.run('state.coins'), 50, 'L30 free shuffle deducts 0 coins');
  const second = g.json('triggerShuffle()');
  assert.equal(second.usedFreeStage, false, 'L30 second shuffle is paid');
  assert.equal(g.run('state.coins'), 35, 'L30 second shuffle charges the normal 15 coins');
});
