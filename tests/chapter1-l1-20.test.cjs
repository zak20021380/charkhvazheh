// Chapter 1 (L1–L20) — ultra-slow onboarding curve, curated 55-word map,
// ease-preserving priming, Domino Clue Reveal, free stage shuffle, starter
// boost, L2 micro-tip and free idle nudge. Runs the real page scripts in a VM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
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
    noteVictoryAssistance = () => {}; offerRewardedBooster = () => false; showToast = () => {};`);
  return {
    run, sandbox, elements, storage,
    json: code => JSON.parse(JSON.stringify(run(code))),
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

const EXPECTED_TARGETS = {
  1: ['موز', 'فیل'],
  2: ['سیب', 'سبد'],
  3: ['تاج', 'کاج'],
  4: ['چای', 'جام'],
  5: ['برف', 'برگ'],
  6: ['هلو', 'سوپ', 'پلو'],
  7: ['موش', 'گوش'],
  8: ['مار', 'مزه', 'ماه'],
  9: ['شاه', 'راه'],
  10: ['قند', 'نمک', 'دیگ'],
  11: ['چوب', 'چتر', 'چمن'],
  12: ['ابر', 'باد', 'رود'],
  13: ['توت', 'توپ'],
  14: ['خرس', 'گرگ', 'ببر'],
  15: ['باغ', 'بره', 'برج'],
  16: ['کوه', 'کفش', 'کمد', 'کدو'],
  17: ['پتو', 'پدر', 'پسر'],
  18: ['سکه', 'سطل', 'شهر', 'شکر'],
  19: ['سنگ', 'رنگ', 'زنگ'],
  20: ['شیر', 'شمع', 'چرخ', 'چشم']
};

const EXPECTED_PLANS = {
  1: [2, 3, 2], 2: [2, 3, 2], 3: [2, 3, 2], 4: [2, 3, 2], 5: [2, 3, 2],
  6: [2, 3, 3], 7: [2, 3, 2], 8: [2, 3, 3],
  9: [3, 3, 2], 10: [3, 3, 3], 11: [3, 3, 3], 12: [3, 3, 3], 13: [3, 3, 2],
  14: [3, 3, 3], 15: [3, 3, 3], 16: [3, 3, 4], 17: [3, 3, 3], 18: [3, 3, 4],
  19: [3, 3, 3], 20: [3, 3, 4]
};

test('Chapter 1: LEVEL_ONE_LESSON is 100% untouched (handcrafted 2×3 موز/فیل lesson)', () => {
  const g = game();
  const lesson = g.json('LEVEL_ONE_LESSON');
  assert.deepEqual(lesson, {
    targets: ['موز', 'فیل'],
    start: [['ف', 'و', 'م'], ['ز', 'ل', 'ی']],
    afterFirst: [['ز', 'و', 'م'], ['ف', 'ل', 'ی']],
    moves: [{ axis: 'ROW', index: 1, steps: 1 }, { axis: 'COL', index: 0, steps: 1 }]
  });
  g.run('loadLevel(1, 0);');
  assert.deepEqual(g.json('state.targetWords'), ['موز', 'فیل']);
  assert.deepEqual(g.json('boardLetterMatrix()'), [['ف', 'و', 'م'], ['ز', 'ل', 'ی']]);
  assert.equal(g.run('initialPrimingBand(1)'), 0);
  assert.deepEqual(g.json('state.revealedClues'), {}, 'L1 never receives a starter clue');
});

test('Chapter 1: exact L1–20 ultra-slow grid/word curve with 55 unique Tier-1 concrete words', () => {
  const g = game();
  const plans = g.json('Array.from({ length: 20 }, (_, i) => getLevelPlan(i + 1))');
  const builtTargets = g.json(`(() => {
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    const out = [];
    for (let lv = 1; lv <= 20; lv++) {
      const built = buildLevelBoard(lv, 0);
      out.push(built.targets.slice());
      rememberTargetWords(built.targets);
    }
    return out;
  })()`);

  const allWords = [];
  for (let lv = 1; lv <= 20; lv++) {
    const [rows, cols, count] = EXPECTED_PLANS[lv];
    const plan = plans[lv - 1];
    assert.equal(plan.rows, rows, `L${lv} rows`);
    assert.equal(plan.cols, cols, `L${lv} cols`);
    assert.equal(plan.minShifts, 1, `L${lv} minShifts`);
    assert.equal(plan.maxShifts, 1, `L${lv} maxShifts`);
    assert.equal(plan.lengths.length, count, `L${lv} word count`);
    assert.ok(plan.lengths.every(len => len === 3), `L${lv} all targets 3 letters`);
    const expected = EXPECTED_TARGETS[lv].map(word => g.run(`normalizeWord(${JSON.stringify(word)})`));
    assert.deepEqual(builtTargets[lv - 1], expected, `L${lv} curated target set`);
    allWords.push(...builtTargets[lv - 1]);
  }

  assert.equal(allWords.length, 55, '55 target slots across L1–L20');
  assert.equal(new Set(allWords).size, 55, 'zero repeated words across L1–L20');
  const tiers = g.json(`(() => {
    const words = ${JSON.stringify(allWords)};
    return {
      notTier1: words.filter(w => wordDifficultyTier(w) !== 1),
      notTarget: words.filter(w => !TARGET_BY_LEN[3].includes(w)),
      notEasy: words.filter(w => !EASY_TARGET_3.includes(w))
    };
  })()`);
  assert.deepEqual(tiers.notTier1, [], 'every Chapter 1 word is Tier 1');
  assert.deepEqual(tiers.notTarget, [], 'every Chapter 1 word is a TARGET_3 word');
  assert.deepEqual(tiers.notEasy, [], 'every Chapter 1 word lives in the Tier-1 onboarding pool');
  const banned = ['اشک', 'سخت', 'ترس', 'راز', 'خطر', 'سال', 'سبک', 'ظرف', 'زیپ'];
  for (const word of banned) {
    assert.equal(allWords.includes(g.run(`normalizeWord(${JSON.stringify(word)})`)), false,
      `dry/harsh word ${word} never leaks into L1–L20`);
  }

  // Cohesion families: same-start, rhyme and dual pairs.
  const startsWith = (lv, ch) => builtTargets[lv - 1].every(w => w.startsWith(ch));
  assert.ok(startsWith(2, 'س') && startsWith(5, 'ب') && startsWith(8, 'م'), 'same-start L2/L5/L8');
  assert.ok(startsWith(11, 'چ') && startsWith(13, 'ت') && startsWith(15, 'ب'), 'same-start L11/L13/L15');
  assert.ok(startsWith(16, 'ک'), 'L16 all-ک family');
  assert.ok(startsWith(17, 'پ'), 'L17 same-start پ');
  assert.ok(builtTargets[2].every(w => w.endsWith('اج')), 'L3 rhyme اج');
  assert.ok(builtTargets[8].every(w => w.endsWith('اه')), 'L9 rhyme اه');
  assert.ok(builtTargets[18].every(w => w.endsWith('نگ')), 'L19 rhyme نگ');
  assert.deepEqual(builtTargets[17].map(w => w[0]).sort(), ['س', 'س', 'ش', 'ش'], 'L18 dual pairs س+ش');
  assert.deepEqual(builtTargets[19].map(w => w[0]).sort(), ['ش', 'ش', 'چ', 'چ'], 'L20 finale dual pairs ش+چ');

  // L21–L50 follow the Phase 2 ultra-slow curve; L51–L100 follow the Phase 3
  // ultra-slow wave curve; L101–L200 endless rows stay untouched.
  const legacy = g.json(`({
    p21: getLevelPlan(21), p24: getLevelPlan(24), p25: getLevelPlan(25),
    p26: getLevelPlan(26), p28: getLevelPlan(28), p29: getLevelPlan(29), p30: getLevelPlan(30),
    p34: getLevelPlan(34), p48: getLevelPlan(48), p50: getLevelPlan(50),
    p51: getLevelPlan(51), p60: getLevelPlan(60), p81: getLevelPlan(81), p100: getLevelPlan(100)
  })`);
  assert.deepEqual([legacy.p21.rows, legacy.p21.cols, legacy.p21.lengths, legacy.p21.minShifts, legacy.p21.maxShifts], [3, 3, [3, 3, 3], 1, 1]);
  assert.deepEqual([legacy.p24.rows, legacy.p24.cols, legacy.p24.lengths, legacy.p24.minShifts, legacy.p24.maxShifts], [3, 3, [3, 3, 3, 3], 1, 1]);
  assert.deepEqual([legacy.p25.rows, legacy.p25.cols, legacy.p25.lengths, legacy.p25.minShifts, legacy.p25.maxShifts], [3, 3, [3, 3, 3, 3], 1, 1]);
  assert.deepEqual([legacy.p26.rows, legacy.p26.cols, legacy.p26.lengths], [3, 4, [3, 3, 3]]);
  assert.deepEqual([legacy.p28.rows, legacy.p28.cols, legacy.p28.lengths], [3, 4, [3, 3, 4]]);
  assert.deepEqual([legacy.p29.rows, legacy.p29.cols, legacy.p29.lengths, legacy.p29.minShifts, legacy.p29.maxShifts], [3, 3, [3, 3, 3], 1, 1]);
  assert.deepEqual([legacy.p30.rows, legacy.p30.cols, legacy.p30.lengths, legacy.p30.minShifts, legacy.p30.maxShifts], [3, 4, [3, 3, 3, 4], 1, 1]);
  assert.deepEqual([legacy.p34.rows, legacy.p34.cols, legacy.p34.lengths], [3, 3, [3, 3, 3]]);
  assert.deepEqual([legacy.p48.rows, legacy.p48.cols, legacy.p48.lengths], [3, 4, [4, 4, 4, 4]]);
  assert.deepEqual([legacy.p50.rows, legacy.p50.cols, legacy.p50.lengths, legacy.p50.minShifts, legacy.p50.maxShifts], [3, 4, [3, 4, 4, 4, 4], 1, 2]);
  assert.deepEqual([legacy.p51.rows, legacy.p51.cols, legacy.p51.lengths, legacy.p51.minShifts, legacy.p51.maxShifts], [3, 4, [3, 3, 4, 4], 1, 2]);
  assert.deepEqual([legacy.p60.rows, legacy.p60.cols, legacy.p60.lengths, legacy.p60.minShifts, legacy.p60.maxShifts], [4, 4, [3, 3, 4, 4], 1, 1]);
  assert.deepEqual([legacy.p81.rows, legacy.p81.cols, legacy.p81.lengths, legacy.p81.minShifts, legacy.p81.maxShifts], [4, 5, [3, 4, 4, 4, 5], 1, 2]);
  assert.deepEqual([legacy.p100.rows, legacy.p100.cols, legacy.p100.lengths, legacy.p100.minShifts, legacy.p100.maxShifts], [5, 5, [3, 4, 4, 4, 5, 5, 5], 2, 2]);
});

test('Chapter 1: every L2–20 live board is quiet, meets the live ease floor and has zero >2-slide targets', () => {
  const g = game();
  g.run("activeScreen = 'game';");
  for (let lv = 2; lv <= 20; lv++) {
    g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
      loadLevel(${lv}, 0);`);
    const row = g.json(`(() => {
      const matrix = boardLetterMatrix();
      const rows = matrix.length;
      const planted = state.targetWords.slice(0, Math.min(state.targetWords.length, rows));
      const floor = evaluateEarlyLiveEaseFloor(matrix, planted, ${lv});
      return {
        matrix, planted, matches: scanLetterMatrix(matrix).length, floor,
        targets: state.targetWords.slice(), rows, cols: matrix[0].length
      };
    })()`);
    const label = `L${lv}`;
    assert.equal(row.matches, 0, `${label}: live board is quiet`);
    assert.equal(row.floor.quiet, true, `${label}: floor sees a quiet board`);
    assert.equal(row.floor.ok, true, `${label}: live ease floor passes`);
    assert.equal(row.floor.beyondTwo, 0, `${label}: zero planted targets exceed 2 slides`);
    if (row.planted.length >= 3) {
      assert.ok(row.floor.oneSlide >= 2, `${label}: >=2 planted targets solve in 1 slide`);
      assert.ok(row.floor.nonWrapOneSlide >= 1, `${label}: >=1 non-wrap 1-slide solve`);
    } else {
      assert.ok(row.floor.nonWrapOneSlide >= 1, `${label}: >=1 non-wrap 1-slide solve`);
    }
    assert.equal(new Set(row.targets).size, row.targets.length, `${label}: unique targets`);
    assert.deepEqual(row.targets, EXPECTED_TARGETS[lv].map(w => g.run(`normalizeWord(${JSON.stringify(w)})`)),
      `${label}: curated targets on the live board`);
  }
});

test('Chapter 1: Domino Clue Reveal pre-reveals one starter letter and chains one letter per match without auto-completing', () => {
  const g = game();
  g.run("activeScreen = 'game';");
  g.run('loadLevel(2, 0);');
  const targets2 = g.json('state.targetWords');
  assert.deepEqual(g.json('state.revealedClues'), { [targets2[0]]: [0] },
    'L2 fresh load pre-reveals index 0 of the first target only');

  // Resume never overwrites existing clues.
  g.run('state.revealedClues = { [state.targetWords[0]]: [1] }; loadLevel(2, 0, { keepProgress: true });');
  assert.deepEqual(g.json('state.revealedClues'), { [targets2[0]]: [1] },
    'keepProgress keeps resumed clues intact');

  // A fresh stage outside Chapter 1 gets the Phase 2 starter clue (L21–L50), never a blind tray.
  g.run('loadLevel(21, 0);');
  const targets21 = g.json('state.targetWords');
  assert.deepEqual(g.json('state.revealedClues'), { [targets21[0]]: [0] },
    'L21 receives a starter clue on its first target (L21–L35 taper)');

  // Solving a target chains one letter to the next unsolved target, never the same word twice.
  g.run('state.recentTargetWords = []; lastBuiltLevelNum = null; loadLevel(3, 0);');
  const targets3 = g.json('state.targetWords');
  assert.deepEqual(g.json('state.revealedClues'), { [targets3[0]]: [0] });
  const firstInfo = g.json(`scoreMatch({ word: ${JSON.stringify(targets3[0])}, length: 3, cells: [] }, 0)`);
  assert.equal(firstInfo.isNewTarget, true);
  assert.equal(firstInfo.dominoClue.word, targets3[1]);
  assert.equal(firstInfo.dominoClue.index, 0);
  assert.deepEqual(g.json('state.revealedClues'), { [targets3[1]]: [0] },
    'solved word clue is removed and the next word gains index 0');
  const finalInfo = g.json(`scoreMatch({ word: ${JSON.stringify(targets3[1])}, length: 3, cells: [] }, 0)`);
  assert.equal(finalInfo.dominoClue, null, 'no clue is chained after the final target');
  assert.deepEqual(g.json('state.revealedClues'), {});

  // A word with only 1 hidden letter is never auto-completed.
  g.run(`loadLevel(2, 0);
    state.revealedClues = { [state.targetWords[1]]: [0, 1] };
    scoreMatch({ word: state.targetWords[0], length: 3, cells: [] }, 0);`);
  assert.deepEqual(g.json('state.revealedClues[state.targetWords[1]]'), [0, 1],
    'a word with one hidden letter is skipped (never auto-completed)');
  const partial = g.json(`(() => {
    state.revealedClues = { [state.targetWords[1]]: [0] };
    const clue = revealDominoClueForUnsolved();
    return { clue, clues: state.revealedClues[state.targetWords[1]] };
  })()`);
  assert.equal(partial.clue.index, 1, 'prefers the lowest unrevealed index');
  assert.equal(partial.clues.length, 2);
  assert.ok(partial.clues.length < 3, 'at least one letter always stays hidden');

  // Paid «کشف حرف» skips already-revealed letters cleanly.
  g.run(`loadLevel(2, 0);
    state.targetWords = ['سیب']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.revealedClues = { سیب: [0] };
    state.freeReveals = 1; state.coins = 100; state.mode = 'IDLE'; state.inputLocked = false;
    triggerRevealWord();`);
  assert.deepEqual(g.json('state.revealedClues["سیب"]'), [0, 1],
    'paid reveal adds a fresh index without repeating index 0');
  assert.equal(g.run('state.freeReveals'), 0, 'free reveal stock is consumed');
  assert.equal(g.run('state.coins'), 100, 'no coins charged while a free reveal exists');
});

test('Chapter 1: first shuffle per stage is free (0 coins), second costs 15; fresh profiles start with 3 free reveals', () => {
  const g = game();
  assert.equal(g.run('getFreeReveals()'), 3, 'fresh profile starts with 3 free reveals');
  assert.equal(g.run('state.freeReveals'), 3);
  assert.equal(g.run('state.freeShuffleAvailable'), true);

  g.run("activeScreen = 'game'; state.coins = 50; loadLevel(2, 0);");
  assert.equal(g.run('state.freeShuffleAvailable'), true, 'fresh stage grants the free shuffle');
  g.run('updatePowerStates();');
  const badge = g.elements.get('btnShuffleFreeBadge');
  assert.equal(badge.hidden, false, 'رایگان badge is visible while available');
  assert.equal(badge.classList.contains('is-on'), true);

  const first = g.json('triggerShuffle()');
  assert.equal(first.usedFreeStage, true, 'first shuffle is the free stage shuffle');
  assert.equal(g.run('state.coins'), 50, 'first shuffle deducts 0 coins');
  assert.equal(g.run('state.freeShuffleAvailable'), false);
  g.run('updatePowerStates();');
  assert.equal(badge.hidden, true, 'badge hides after the free shuffle is used');

  const second = g.json('triggerShuffle()');
  assert.equal(second.usedFreeStage, false, 'second shuffle is paid');
  assert.equal(g.run('state.coins'), 35, 'second shuffle charges the normal 15 coins');

  g.run('state.freeShuffleAvailable = false; loadLevel(3, 0);');
  assert.equal(g.run('state.freeShuffleAvailable'), true, 'every fresh stage load resets the free shuffle');
});

test('Chapter 1: free idle nudge fires at 16s (L2–20) / 20s (L21–50) / 24s (L51+) with 0 coin cost and clears on interaction', () => {
  const g = game();
  g.run("activeScreen = 'game'; loadLevel(2, 0); state.coins = 50;");
  const t0 = g.run('performance.now()');
  assert.equal(g.run(`maybeShowIdleNudge(${t0 + 15999})`), false, 'no nudge before 16 seconds');
  assert.equal(g.run(`maybeShowIdleNudge(${t0 + 16000})`), true, 'nudge fires at 16 seconds on L2–20');
  const nudge = g.json('state.idleNudge');
  assert.ok(['ROW', 'COL'].includes(nudge.axis), 'nudge targets a row or column');
  assert.ok(Number.isInteger(nudge.index) && nudge.index >= 0);
  assert.ok(nudge.depth === 1 || nudge.depth === 2, 'nudge uses a shortest valid 1–2 slide move');
  assert.ok(nudge.plan.length === nudge.depth);
  assert.equal(g.run('state.coins'), 50, 'idle nudge costs 0 coins');

  // Clears immediately on player interaction (drag/slide/hint/shuffle/match).
  g.run("notePlayerInteraction('drag');");
  assert.equal(g.run('state.idleNudge'), null, 'nudge clears on interaction');

  // L21–L50 use the smooth 20-second bridge.
  g.run('loadLevel(21, 0); state.coins = 50;');
  const t21 = g.run('performance.now()');
  assert.equal(g.run(`maybeShowIdleNudge(${t21 + 19999})`), false, 'L21–L50 waits 20 seconds');
  assert.equal(g.run(`maybeShowIdleNudge(${t21 + 20000})`), true, 'L21–L50 fires at 20 seconds');
  assert.equal(g.run('state.coins'), 50, 'L21–L50 idle nudge is also free');

  // L51+ keeps the 24-second delay.
  g.run('loadLevel(51, 0); state.coins = 50;');
  const t51 = g.run('performance.now()');
  assert.equal(g.run(`maybeShowIdleNudge(${t51 + 23999})`), false, 'L51+ waits 24 seconds');
  assert.equal(g.run(`maybeShowIdleNudge(${t51 + 24000})`), true, 'L51+ fires at 24 seconds');
  assert.equal(g.run('state.coins'), 50, 'L51+ idle nudge is also free');

  // L1 tutorial, modals, ads, victory, reels and hidden tabs pause the nudge.
  g.run('loadLevel(1, 0);');
  const t1 = g.run('performance.now()');
  assert.equal(g.run(`maybeShowIdleNudge(${t1 + 30000})`), false, 'L1 tutorial never shows the nudge');

  g.run("activeScreen = 'game'; loadLevel(2, 0);");
  const t2 = g.run('performance.now()');
  g.run('document.hidden = true;');
  assert.equal(g.run(`maybeShowIdleNudge(${t2 + 20000})`), false, 'hidden tab pauses the nudge');
  g.run('document.hidden = false;');
  g.run('document.getElementById("victoryModal").classList.remove("hidden"); document.getElementById("victoryModal").classList.add("is-open");');
  assert.equal(g.run(`maybeShowIdleNudge(${t2 + 20000})`), false, 'open modal pauses the nudge');
  g.run('document.getElementById("victoryModal").classList.add("hidden"); document.getElementById("victoryModal").classList.remove("is-open");');
  g.run('adPending = true;');
  assert.equal(g.run(`maybeShowIdleNudge(${t2 + 20000})`), false, 'playing ad pauses the nudge');
  g.run('adPending = false;');
  g.run("activeScreen = 'reels';");
  assert.equal(g.run(`maybeShowIdleNudge(${t2 + 20000})`), false, '#screenReels pauses the nudge');
  g.run("activeScreen = 'game'; state.mode = 'VICTORY_WAIT';");
  assert.equal(g.run(`maybeShowIdleNudge(${t2 + 20000})`), false, 'victory pauses the nudge');
  g.run("state.mode = 'IDLE';");

  // The scheduled timer itself fires the nudge after the idle window.
  g.run('loadLevel(2, 0); state.coins = 50;');
  assert.equal(g.run('state.idleNudge'), null);
  g.tick(16000);
  assert.ok(g.run('state.idleNudge') !== null, 'timer-driven nudge activates after 16s');
  assert.equal(g.run('state.coins'), 50, 'timer-driven nudge still costs 0 coins');
});

test('Chapter 1: Level 2 one-time micro-tip appears once, auto-dismisses after 5s or on first slide', () => {
  const g = game();
  g.run("activeScreen = 'game'; loadLevel(2, 0);");
  assert.equal(g.run('state.l2TipSeen'), true, 'L2 tip is marked seen on first entry');
  const overlay = g.elements.get('toastOverlay');
  const tip = overlay.children.find(child => child.classList.contains('l2-micro-tip'));
  assert.ok(tip, 'L2 micro-tip is appended to the toast overlay');
  assert.equal(tip.textContent, 'ردیف‌ها و ستون‌ها رو بلغزون تا حروف کنار هم واژه بسازن! ✨');
  g.tick(5000);
  assert.equal(tip.isConnected, false, 'L2 micro-tip auto-dismisses after 5 seconds');

  // Second entry never shows the tip again.
  g.run('loadLevel(2, 0);');
  assert.equal(overlay.children.some(child => child.classList.contains('l2-micro-tip')), false,
    'L2 micro-tip is shown only on the first entry');

  // A fresh profile dismisses it immediately on the first real slide.
  const h = game();
  h.run("activeScreen = 'game'; loadLevel(2, 0);");
  const hTip = h.elements.get('toastOverlay').children.find(child => child.classList.contains('l2-micro-tip'));
  assert.ok(hTip, 'fresh profile shows the L2 tip');
  h.run("applyCyclicShift('ROW', 0, 1);");
  assert.equal(hTip.isConnected, false, 'first slide dismisses the L2 micro-tip immediately');
});
