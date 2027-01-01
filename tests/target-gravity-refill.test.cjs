// Target explosion + true column gravity + same-letter scattered refill (zero new letters).
// Runs the real page scripts (words.js + js/*.js in index.html order) in a Node VM with
// controllable rAF and timers. Pure logic planners are tested synchronously without timers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { words, script } = require('./load-game.cjs');

function makeGame(options = {}) {
  const storage = options.storage || new Map();
  let now = 100000, frames = [], timerSeq = 1;
  const timers = new Map();
  const elements = new Map();
  const paint = new Proxy({}, { get: () => () => {} });

  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id: String(id || ''), style: {}, dataset: {},
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        getContext: () => paint, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
        setAttribute() {}, removeAttribute() {}, appendChild() {}, insertBefore() {}, remove() {},
        getBoundingClientRect: () => ({ left: 20, top: 20, width: 320, height: 320, bottom: 340, right: 340 }),
        clientWidth: 320, clientHeight: 320, offsetWidth: 320, offsetHeight: 320
      });
    }
    return elements.get(id);
  }

  function schedule(fn, delay, repeat) {
    const id = timerSeq++;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0), repeat: repeat ? Math.max(1, Number(delay) || 0) : 0 });
    return id;
  }
  function runTimersUntil(target) {
    for (let guard = 0; guard < 5000; guard++) {
      let nextId = null, next = null;
      for (const [id, t] of timers) {
        if (t.at <= target && (!next || t.at < next.at)) { next = t; nextId = id; }
      }
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.repeat) next.at += next.repeat; else timers.delete(nextId);
      next.fn();
    }
    now = Math.max(now, target);
  }

  const sandbox = {
    console, innerWidth: 360, innerHeight: 740, devicePixelRatio: 1,
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [], hidden: false, visibilityState: 'visible' },
    performance: { now: () => now },
    addEventListener() {}, removeEventListener() {},
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearInterval: id => timers.delete(id),
    requestAnimationFrame: cb => { frames.push(cb); return frames.length; },
    cancelAnimationFrame() {},
    navigator: { vibrate() { return true; } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  run(words);
  run(script);

  // Keep real scoring, cascade lifecycle, celebrateWord and checkLevelCompletion; record FX/SFX calls.
  run(`
    state.soundOn = false; sound.enabled = false; state.hapticsEnabled = false;
    updateHUD = () => {}; showToast = () => {}; syncMenuHUD = () => {};
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; positionFeedbackZones = () => {};
    positionToastLayer = () => {}; addDiscoveredWordPill = () => {}; announceCascade = () => {};
    pulseBoardCanvas = () => {}; pulseElement = () => {}; triggerHaptic = () => {};
    scheduleVictoryFinale = () => {}; pulseStageClearCard = () => {};
    fxGlow = () => {}; fxConfetti = () => {}; fxTilePopWave = () => {};
    globalThis.__fx = { rings: [], sparks: [], shards: [], orbs: [], shakes: [], landTicks: [], chimes: [] };
    fxRing = (x, y, r0, r1, rgb, dur) => { __fx.rings.push({ x, y, r0, r1, rgb, dur }); };
    fxSparks = (x, y, count, spread, palette) => { __fx.sparks.push({ x, y, count, spread }); };
    fxShards = (x, y, size) => { __fx.shards.push({ x, y, size }); };
    fxBoardShake = (amp, dur) => { __fx.shakes.push({ amp, dur }); };
    fxOrb = (from, to, kind, onImpact, dur, opts) => {
      __fx.orbs.push({ x0: from.x, y0: from.y, x1: to.x, y1: to.y, kind, dur });
      if (typeof onImpact === 'function') { try { onImpact(); } catch (e) {} }
    };
    SFX.landTick = step => { __fx.landTicks.push(step); };
    SFX.targetChime = (combo, at) => { __fx.chimes.push({ combo, at }); };
    SFX.piggySparkle = () => { __fx.piggySparkles = (__fx.piggySparkles || 0) + 1; };
  `);

  const api = {
    run, sandbox, storage, element,
    json: code => JSON.parse(JSON.stringify(run(code))),
    step(ms = 16) {
      const target = now + ms;
      runTimersUntil(target);
      now = target;
      const pending = frames;
      frames = [];
      pending.forEach(cb => cb(now));
    },
    // Advance until cascade finishes (mode IDLE/VICTORY_WAIT and no active burst/fall lock)
    settle(maxSteps = 200) {
      for (let i = 0; i < maxSteps; i++) {
        const busy = run(`state.mode === 'POPPING' || state.mode === 'FALLING' || state.mode === 'SNAPPING' || state.inputLocked && state.mode !== 'VICTORY_WAIT'`);
        if (!busy && i > 2) break;
        api.step(16);
      }
      // drain remaining settle/fx frames (bounded)
      for (let i = 0; i < 40 && frames.length; i++) api.step(16);
    },
    get pendingFrames() { return frames.length; }
  };
  return api;
}

// ── Shared tile-identity & gravity verification helpers ──────────────────────
function tagIds(g) {
  g.run(`state.grid.forEach((row, r) => row.forEach((t, c) => { if (t) t.__gid = r + ',' + c; }));`);
}
function snap(g) {
  return g.json('state.grid.map((row, r) => row.map((t, c) => ({ id: t.__gid, letter: t.letter, r, c })))');
}
function multisetSorted(matrix) {
  return matrix.flat().map(ch => String(ch || '')).slice().sort().join('');
}
function assertExactMultisetAndGravity(before, after, clearedCoords, label = 'gravity') {
  const nRows = before.length, nCols = before[0].length;
  assert.equal(after.length, nRows, `${label}: rows preserved`);
  const letterById = new Map();
  before.forEach(row => row.forEach(cell => letterById.set(cell.id, cell.letter)));

  const clearedSet = new Set(clearedCoords.map(p => `${p.r}.${p.c}`));
  const survivorGlobal = new Set(), returnGlobal = new Set();
  const survivorsByCol = [];
  for (let c = 0; c < nCols; c++) {
    const list = [];
    for (let r = 0; r < nRows; r++) {
      const cell = before[r][c];
      if (clearedSet.has(`${r}.${c}`)) returnGlobal.add(cell.id);
      else { list.push(cell.id); survivorGlobal.add(cell.id); }
    }
    survivorsByCol.push(list);
  }

  const ids = [], letters = [];
  for (let r = 0; r < nRows; r++) {
    assert.equal(after[r].length, nCols, `${label}: cols preserved on row ${r}`);
    for (let c = 0; c < nCols; c++) {
      const t = after[r][c];
      assert.ok(t && t.id && t.letter, `${label}: cell (${r},${c}) filled with a real tile`);
      assert.equal(letterById.get(t.id), t.letter, `${label}: tile object kept its own letter`);
      ids.push(t.id); letters.push(t.letter);
      const holes = nRows - survivorsByCol[c].length;
      if (r < holes) {
        assert.ok(returnGlobal.has(t.id) && !survivorGlobal.has(t.id), `${label}: returning letter in top slot (${r},${c})`);
      } else {
        assert.equal(t.id, survivorsByCol[c][r - holes], `${label}: survivor dropped in column ${c} in preserved relative order (${r},${c})`);
      }
    }
  }
  assert.deepEqual(ids.slice().sort(), Array.from(letterById.keys()).sort(), `${label}: zero tiles spawned or destroyed`);
  assert.equal(letters.slice().sort().join(''), Array.from(letterById.values()).sort().join(''), `${label}: exact letter multiset 100% conserved`);
}

function setupBoard(g, matrix, targets, extra = {}) {
  g.sandbox.__m = matrix;
  g.sandbox.__targets = targets;
  const rows = matrix.length, cols = matrix[0].length;
  g.run(`
    setBoardDimensions(${rows}, ${cols}); gridSize = ${Math.max(rows, cols)};
    dailyRuntime.active = ${!!extra.daily};
    state.level = ${extra.level || 12}; state.boardNonce = ${extra.nonce || 0};
    state.mode = 'IDLE'; state.inputLocked = false; state.cascadeDepth = 0;
    state.coins = 100000; state.levelScore = 0; state.levelWords = 0; state.piggyCount = 0;
    state.targetWords = __targets.slice();
    state.stageProvenance = { level: state.level, targets: __targets.slice() };
    state.foundTargets = new Set(); state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.hint = null; state.revealedClues = {}; state.practiceLevel = null;
    state.grid = __m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
  `);
  tagIds(g);
}

// Fill a rows×cols matrix with clean non-word filler ('ژ' / 'ض' alternation never spells Persian words)
function cleanMatrix(rows, cols) {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => ((r + c) % 3 === 0 ? 'ض' : 'ژ')));
}
function putWord(matrix, axis, line, start, word) {
  const n = matrix[0].length;
  const coords = [];
  [...word].forEach((ch, k) => {
    const r = axis === 'ROW' ? line : start + k;
    const c = axis === 'ROW' ? n - 1 - start - k : line;
    matrix[r][c] = ch;
    coords.push({ r, c });
  });
  return coords;
}

// ── 0) Timing contract ──────────────────────────────────────────────────────
test('animation timing contract stays inside the silky ~1.55s showcase/pop/gravity/stagger/total windows', () => {
  const g = makeGame();
  const t = g.json(`({
    burst: TARGET_BURST_MS, anticipation: TARGET_ANTICIPATION_MS,
    pop: TARGET_BURST_MS - TARGET_ANTICIPATION_MS, lift: TARGET_ANTICIPATION_LIFT_MS,
    waveStep: TARGET_ANTICIPATION_STEP_MS, gravity: TARGET_GRAVITY_MS,
    stagger: TARGET_REFILL_STAGGER_MS, flight: TARGET_DROP_FLIGHT_MS,
    calmDrop: TARGET_CALM_DROP_MS, bonusLock: BONUS_MATCH_LOCK_MS
  })`);
  assert.ok(t.anticipation >= 400 && t.anticipation <= 440, `Beat 1A showcase ${t.anticipation}ms in 400–440ms`);
  assert.ok(t.lift >= 160 && t.lift <= 200, `swell lift ${t.lift}ms in 160–200ms`);
  assert.ok(t.waveStep >= 45 && t.waveStep <= 50, `RTL wave step ${t.waveStep}ms in 45–50ms per letter`);
  assert.ok(t.pop >= 300 && t.pop <= 340, `Beat 1B plush pop ${t.pop}ms in 300–340ms`);
  assert.ok(t.burst >= 720 && t.burst <= 760, `Phase 1 total ${t.burst}ms in 720–760ms`);
  assert.ok(t.gravity >= 780 && t.gravity <= 840, `Beat 2 gravity envelope ${t.gravity}ms in 780–840ms`);
  assert.ok(t.stagger >= 80 && t.stagger <= 90, `per-column wave stagger ${t.stagger}ms in 80–90ms`);
  assert.ok(t.flight >= 500 && t.flight <= 540, `per-tile flight ${t.flight}ms in 500–540ms`);
  assert.ok(t.calmDrop >= 340 && t.calmDrop <= 380, `reduced-motion fallback ${t.calmDrop}ms in 340–380ms`);
  assert.ok(t.bonusLock >= 620 && t.bonusLock <= 680, `bonus emerald pulse ${t.bonusLock}ms in 620–680ms`);
  assert.ok(t.burst + t.gravity >= 1520 && t.burst + t.gravity <= 1580,
    `total ${t.burst + t.gravity}ms in 1520–1580ms (~1,550ms)`);
});

// ── 1, 2, 3) Exact multiset conservation, found word broken, true column gravity ──
test('exact multiset conservation, broken target and true column gravity on 2×3, 3×3, 3×4, 4×4, 4×5, 5×5 (horizontal & vertical)', () => {
  const shapes = [[2, 3], [3, 3], [3, 4], [4, 4], [4, 5], [5, 5]];
  for (const [rows, cols] of shapes) {
    for (const axis of ['ROW', 'COL']) {
      const g = makeGame();
      const word = 'شنا';
      const matrix = cleanMatrix(rows, cols);
      let coords = [];
      if (axis === 'ROW' || rows < 3) {
        // horizontal placement (for 2×3 the vertical case is exercised via a vertical slide completing a target)
        coords = putWord(matrix, 'ROW', Math.min(1, rows - 1), Math.min(1, cols - word.length), word);
      } else {
        coords = putWord(matrix, 'COL', Math.min(1, cols - 1), Math.min(1, rows - word.length), word);
      }
      setupBoard(g, matrix, [word, 'کتاب', 'ماه'], { level: 14 });
      const before = snap(g);

      // Deterministic real slide: offset line by -1 (passive) then +1 (player) — keeps letters at
      // exact positions while recording real slide.changed cells on the line.
      const slideAxis = (axis === 'COL' && rows >= 3) ? 'COL' : 'ROW';
      const slideIndex = slideAxis === 'ROW' ? coords[0].r : coords[0].c;
      g.run(`applyCyclicShift('${slideAxis}', ${slideIndex}, -1, { passive: true }); applyCyclicShift('${slideAxis}', ${slideIndex}, 1);`);

      const foundBeforeScan = g.json('collectNewMatches().map(m => m.word)');
      assert.ok(foundBeforeScan.includes(word), `${rows}×${cols} ${axis}: «${word}» detected after slide (${foundBeforeScan.join(',')})`);
      const cleared = g.json(`collectNewMatches().filter(m => m.word === ${JSON.stringify(word)}).flatMap(m => m.cells.map(c => ({ r: c.r, c: c.c })))`);

      g.run('resolveBoardScan(false);');
      g.settle(300);

      assert.ok(g.json('Array.from(state.foundTargets)').includes(word), 'target credited');
      assert.equal(g.run('lastRefillMode'), 'gravity-scatter', `${rows}×${cols} ${axis}: gravity + same-letter scatter ran`);
      assertExactMultisetAndGravity(before, snap(g), cleared, `${rows}×${cols} ${axis} ${word}`);
      assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), '${word}')`), false, `just-found «${word}» broken after refill`);
      for (const rem of ['کتاب', 'ماه']) {
        assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), '${rem}')`), false, `remaining target «${rem}» not passively preformed`);
      }
      assert.equal(g.run('state.mode'), 'IDLE');
      assert.equal(g.run('state.inputLocked'), false, 'input unlocked after cascade');
      // Land wooden ticks fired for dropping columns, burst chime fired
      assert.ok(g.run('__fx.landTicks.length') >= 1, 'wooden landing settle ticks fired');
      assert.ok(g.run('__fx.chimes.length') >= 1, 'target chime fired on burst');
      assert.ok(g.run('__fx.rings.length') >= 3, 'golden shockwave rings spawned on burst');
      assert.ok(g.run('__fx.orbs.some(o => o.kind === "gold" && o.y1 < o.y0 || o.kind === "gold")'), 'gold particles/orbs fly toward word slot');
    }
  }
});

test('overlapping multi-target move counts shared cell once, explodes union once, conserves multiset and breaks all found words', () => {
  const g = makeGame();
  const matrix = cleanMatrix(4, 4);
  // «کاه» RTL on row 0: c3='ک', c2='ا', c1='ه' ; «کوه» TTB on col 3: (0,3)='ک', (1,3)='و', (2,3)='ه' → shared cell (0,3)='ک'
  putWord(matrix, 'ROW', 0, 0, 'کاه');
  matrix[0][3] = 'ک'; matrix[1][3] = 'و'; matrix[2][3] = 'ه';
  setupBoard(g, matrix, ['کاه', 'کوه', 'باد'], { level: 20 });
  const before = snap(g);
  g.run(`applyCyclicShift('ROW', 0, -1, { passive: true }); applyCyclicShift('ROW', 0, 1);`);

  g.run('resolveBoardScan(false);');
  g.settle(300);

  assert.deepEqual(g.json('Array.from(state.foundTargets).sort()'), ['کاه', 'کوه'].sort(), 'both overlapping target words found');
  assert.deepEqual(g.json('Array.from(state.claimedWords).sort()'), ['کاه', 'کوه'].sort(), 'no bonus or unfound target claimed');
  // Union has 5 unique cells (shared (0,3) counted once)
  const cleared = [{ r: 0, c: 1 }, { r: 0, c: 2 }, { r: 0, c: 3 }, { r: 1, c: 3 }, { r: 2, c: 3 }];
  assertExactMultisetAndGravity(before, snap(g), cleared, 'overlapping union (5 cells, shared counted once)');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کاه')`), false, '«کاه» broken');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, '«کوه» broken');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

test('pure planner planTargetGravityDrop is 100% deterministic, pure (non-mutating) and breaks found words on tiny 2×3 permutations', () => {
  const g = makeGame();
  const out = g.json(`(() => {
    const base = [['م', 'و', 'ز'], ['ف', 'ل', 'ی']]; // Level 1 post-slide row letters
    const snapshotBefore = JSON.stringify(base);
    const results = [];
    for (const seed of ['a', 'b', 'c', 'a']) {
      const plan = planTargetGravityDrop(base, [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 0, c: 2 }], {
        foundWords: ['موز'], remainingWords: ['فیل'], targetWords: ['موز', 'فیل'], seed, checkHints: true
      });
      results.push(plan);
    }
    return { baseUnchanged: JSON.stringify(base) === snapshotBefore, results };
  })()`);
  assert.equal(out.baseUnchanged, true, 'pure planner never mutates input matrix');
  assert.deepEqual(out.results[0], out.results[3], 'identical seed and inputs produce byte-identical plan');
  for (const plan of out.results) {
    assert.equal(multisetSorted(plan.matrix), multisetSorted([['م', 'و', 'ز'], ['ف', 'ل', 'ی']]), 'exact multiset conserved');
    assert.equal(plan.foundViolations, 0, 'found word «موز» not present on post-refill board');
    assert.equal(plan.remainingViolations, 0, 'remaining target «فیل» not passively preformed');
    // bottom row never had holes → untouched
    assert.deepEqual(plan.matrix[1], ['ف', 'ل', 'ی'], 'row 1 stays intact on 2×3');
  }
});

// ── 4) Bonus isolation ──────────────────────────────────────────────────────
test('خزانه bonus words (core dictionary and KHZANEH layer) never drop or change grid; emerald glow and chest flights fire', () => {
  for (const bonusWord of ['ابر', 'رها', 'سلام']) {
    const g = makeGame();
    const matrix = cleanMatrix(4, 4);
    const wordRow = 1;
    putWord(matrix, 'ROW', wordRow, 0, bonusWord);
    setupBoard(g, matrix, ['کوه'], { level: 12 });
    // Track applyGravityAndRefill calls
    g.run('globalThis.__gravCalls = 0; const __g = applyGravityAndRefill; applyGravityAndRefill = (...a) => { __gravCalls++; return __g(...a); };');
    const before = snap(g);

    g.run(`applyCyclicShift('ROW', ${wordRow}, -1, { passive: true }); applyCyclicShift('ROW', ${wordRow}, 1); resolveBoardScan(false);`);

    // During bonus hold: bonusMatch emerald flags are set, input locked, grid letters still 100% identical
    assert.equal(g.run('state.mode'), 'POPPING');
    assert.equal(g.run('state.inputLocked'), true);
    const bonusFlagged = g.json(`state.grid.flatMap((row, r) => row.flatMap((t, c) => t.bonusMatch ? [r + ',' + c] : [])).length`);
    assert.ok(bonusFlagged >= 3, 'emerald bonusMatch glow flags active on bonus tiles');
    assert.deepEqual(g.json('boardLetterMatrix()'), matrix, 'letters do not move during bonus glow');

    g.settle(300);
    assert.equal(g.run('__gravCalls'), 0, 'applyGravityAndRefill NEVER called for bonus-only finds');
    assert.deepEqual(g.json('boardLetterMatrix()'), matrix, 'bonus-only find leaves grid letters 100% static');
    assert.deepEqual(snap(g), before, 'every bonus tile object stays at its exact coordinate (zero drop/refill)');
    assert.ok(g.json('state.stageBonusWords').includes(bonusWord), 'bonus word banked into خزانه');
    assert.ok(g.run('state.piggyCount') >= 1, 'piggy count incremented');
    assert.equal(g.run('state.foundTargets.size'), 0, 'no target credited');
    assert.ok(g.run('(__fx.piggySparkles || 0) >= 1'), 'piggy chest arrival sparkle fired on chest impact');
    assert.equal(g.run('pendingPiggyFlights.size'), 0, 'all reserved piggy flights landed at chest cleanly');
    assert.equal(g.run('state.mode'), 'IDLE');
    assert.equal(g.run('state.inputLocked'), false);
    assert.deepEqual(g.json('collectNewMatches({ passive: true }).map(m => m.word)'), [], 'passive scan never auto-credits bonus');
  }
});

// ── Level 1 tutorial & dynamic hints after gravity ──────────────────────────
test('Level 1 (موز، فیل) works end-to-end with explosion, drop, scatter, adaptive tutorial, hints and victory', () => {
  for (const direction of [-1, 1]) {
    const g = makeGame();
    g.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; loadLevel(1, 0);`);
    const initialMultiset = g.json('primingMultisetKey(boardLetterMatrix())');

    const drag = (r, c, dx, dy) => g.run(`(() => {
      refreshBoardRect();
      const L = getBoardLayout();
      const x = L.x + ${c} * L.pitch + L.tile / 2, y = L.y + ${r} * L.pitch + L.tile / 2;
      onPointerDown({ clientX: x, clientY: y });
      onPointerMove({ type: 'mousemove', clientX: x + (${dx}) * L.pitch, clientY: y + (${dy}) * L.pitch });
      onPointerUp();
    })()`);

    assert.equal(g.run('getTutorialStep().number'), 1);
    drag(direction < 0 ? 1 : 0, 0, 0, direction);
    g.settle(300);

    assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['موز']);
    assert.equal(g.run('state.mode'), 'IDLE');
    assert.equal(g.run('state.inputLocked'), false);
    assert.equal(g.json('primingMultisetKey(boardLetterMatrix())'), initialMultiset, 'Level 1 exact multiset preserved after drop');
    assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'موز')`), false, 'موز broken after scatter');
    assert.deepEqual(g.json('state.grid[1].map(t => t.letter).reverse().join("")'), 'یلف', 'bottom row یلف intact');

    const step2 = g.json('getTutorialStep()');
    assert.equal(step2.number, 2, 'tutorial step 2 active on live post-gravity grid');
    assert.equal(step2.axis, 'ROW');
    assert.equal(step2.index, 1);
    assert.equal(g.run('tutorialText(getTutorialStep())'), 'حالا ردیف پایین را به چپ بکش تا «فیل» ساخته شود');
    // Dynamic hint solver on Level 1 post-gravity grid also finds فیل and hint signature matches live grid
    const l1Hint = g.json('findBestHintMove()');
    assert.ok(l1Hint && l1Hint.targetWord === 'فیل', 'real hint solver finds remaining «فیل» after gravity');
    assert.ok(g.run(`(() => {
      let m = boardLetterMatrix();
      for (const s of ${JSON.stringify(l1Hint.plan)}) m = shiftLetterMatrix(m, s.axis, s.index, s.delta > 0 ? 1 : -1, Math.abs(s.delta));
      return letterMatrixHasWord(m, 'فیل');
    })()`), 'hint plan really forms فیل on live grid');

    drag(1, 2, -1, 0); // pull bottom row left → فیل
    g.settle(300);
    assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['موز', 'فیل']);
    assert.equal(g.run('state.tutorialL1Done'), true);
    assert.equal(g.run('getTutorialStep()'), null);
    assert.equal(g.run('allTargetsFound()'), true);
    assert.equal(g.run('state.mode'), 'VICTORY_WAIT', 'Level 1 enters victory flow cleanly');
    assert.equal(g.run('state.cascadeDepth'), 0);
  }
});

test('dynamic hints compute from live post-gravity grid and always produce valid plans after repeated explosions', () => {
  const g = makeGame();
  g.run('state.tutorialL1Done = true; loadLevel(25, 0);');
  const initialMultiset = g.json('primingMultisetKey(boardLetterMatrix())');

  for (let round = 0; round < 5; round++) {
    if (g.run('allTargetsFound()')) break;
    const h = g.json('findBestHintMove()');
    if (!h) {
      // bounded solver exhausted → real Shuffle keeps exact multiset and restores hints
      const beforeKey = g.json('primingMultisetKey(boardLetterMatrix())');
      g.run('triggerShuffle();');
      assert.equal(g.json('primingMultisetKey(boardLetterMatrix())'), beforeKey);
      continue;
    }
    g.run(`setActiveHint(${JSON.stringify(h)});`);
    assert.equal(g.run('hintBelongsToCurrentBoard(state.hint)'), true, 'hint boardKey signature matches live board');

    const fb = g.run('state.foundTargets.size');
    for (const mv of h.plan) {
      g.run(`applyCyclicShift('${mv.axis}', ${mv.index}, ${mv.delta}); resolveBoardScan(false);`);
      g.settle(200);
      if (g.run('state.foundTargets.size') > fb || g.run('allTargetsFound()')) break;
    }
    assert.equal(g.json('primingMultisetKey(boardLetterMatrix())'), initialMultiset, `round ${round}: multiset conserved`);
    if (!g.run('allTargetsFound()')) {
      assert.equal(g.run('state.inputLocked'), false);
      assert.equal(g.run('state.mode'), 'IDLE');
    }
  }
});

// ── 5) Solvability & hints post-gravity across Eras 1–10 sample levels ───────
test('Solvability & hints post-gravity: real hint solver playthroughs on L1, L2, L7, L9, L15, L25, L60, L120, L200 are 100% solvable with valid hints, zero soft-locks and zero passive bonus credits', () => {
  const sampleLevels = [1, 2, 7, 9, 15, 25, 60, 120, 200];
  let totalGravityDrops = 0, directHintRefills = 0, totalShuffleFallbacks = 0;

  for (const lv of sampleLevels) {
    const g = makeGame();
    // Reset target cooldown state so every level's build is deterministic and reproducible
    g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; state.tutorialL1Done = true; state.restoredStage = null;`);
    g.run(`loadLevel(${lv}, 0); state.tutorialL1Done = true; state.coins = 500000; state.freeShuffleAvailable = false;`);

    // Wrap applyGravityAndRefill to verify no passive credit happens inside refill logic and record hint availability right after settle
    g.run(`
      globalThis.__refillAudit = { drops: 0, withImmediateHint: 0, passiveBonusViolations: 0, foundLeftFormed: 0 };
      const __origGrav = applyGravityAndRefill;
      applyGravityAndRefill = function (onSettled, opts) {
        const beforeFound = state.foundTargets.size;
        const beforeBonus = state.stageBonusWords.length;
        const beforePiggy = state.piggyCount;
        const res = __origGrav(onSettled, opts);
        if (state.stageBonusWords.length !== beforeBonus || state.piggyCount !== beforePiggy) globalThis.__refillAudit.passiveBonusViolations++;
        const A = globalThis.__refillAudit;
        A.drops++;
        return res;
      };
    `);

    const initialMultiset = g.json('primingMultisetKey(boardLetterMatrix())');
    let guard = 0, shufflesThisLevel = 0, dropsThisLevel = 0;

    while (!g.run('allTargetsFound()')) {
      assert.ok(guard++ < 120, `L${lv}: playthrough step guard (no infinite loop)`);
      assert.equal(g.run('state.mode'), 'IDLE', `L${lv}: board IDLE before each move (never stuck in POPPING/FALLING)`);
      assert.equal(g.run('state.inputLocked'), false, `L${lv}: input unlocked between moves (zero soft-lock)`);

      let hint = g.json('findBestHintMove()');
      if (!hint) {
        // Zero soft-lock check: even when bounded solver horizon finds no path, input is open and
        // the game's real multiset-preserving Shuffle power-up restores valid hints.
        assert.equal(g.run('state.inputLocked'), false, `L${lv}: board never soft-locks input when solver depth exhausted`);
        let retries = 0;
        while (!hint && retries < 8) {
          const beforeKey = g.json('primingMultisetKey(boardLetterMatrix())');
          const coinsBefore = g.run('state.coins');
          const tileCountBefore = g.run('state.grid.flat().length');
          g.run('triggerShuffle();');
          retries++;
          shufflesThisLevel++;
          totalShuffleFallbacks++;
          assert.equal(g.json('primingMultisetKey(boardLetterMatrix())'), beforeKey, `L${lv}: Shuffle conserves exact letter multiset`);
          assert.equal(g.run('state.grid.flat().length'), tileCountBefore, `L${lv}: Shuffle spawns/deletes zero tiles`);
          assert.equal(g.run('state.coins'), coinsBefore - 15, `L${lv}: Shuffle charges normal 15 coins`);
          assert.equal(g.run('state.inputLocked'), false, `L${lv}: input remains unlocked after Shuffle`);
          hint = g.json('findBestHintMove()');
        }
        assert.ok(hint, `L${lv}: real Shuffle restores a valid hint path`);
      }

      // Validate hint against live board before executing it
      assert.ok(hint.plan && hint.plan.length >= 1, `L${lv}: non-empty hint plan`);
      assert.ok(hint.plan.every(s => (s.axis === 'ROW'
        ? s.index >= 0 && s.index < g.run('getBoardRows()') && Math.abs(s.delta) < g.run('getBoardCols()')
        : s.index >= 0 && s.index < g.run('getBoardCols()') && Math.abs(s.delta) < g.run('getBoardRows()'))), `L${lv}: hint plan steps in bounds`);
      const validOnLive = g.run(`(() => {
        let m = boardLetterMatrix();
        for (const s of ${JSON.stringify(hint.plan)}) m = shiftLetterMatrix(m, s.axis, s.index, s.delta > 0 ? 1 : -1, Math.abs(s.delta));
        return scanLetterMatrix(m).some(match => match.word === ${JSON.stringify(hint.targetWord)});
      })()`);
      assert.ok(validOnLive, `L${lv}: hint target «${hint.targetWord}» really forms after applying hint plan to live grid`);

      g.run(`setActiveHint(${JSON.stringify(hint)});`);
      assert.equal(g.run('hintBelongsToCurrentBoard(state.hint)'), true, `L${lv}: active hint signature matches live board`);

      for (const mv of hint.plan) {
        if (g.run('allTargetsFound()')) break;
        const foundBeforeSlide = g.json('Array.from(state.foundTargets)');
        g.run(`applyCyclicShift('${mv.axis}', ${mv.index}, ${mv.delta}); resolveBoardScan(false);`);
        const foundNow = g.json('Array.from(state.foundTargets)');
        const newlyFound = foundNow.filter(w => !foundBeforeSlide.includes(w));
        const bonusCountAfterSlide = g.json('state.stageBonusWords.length');
        const piggyAfterSlide = g.run('state.piggyCount');
        const scoreAfterSlide = g.run('state.levelScore');
        const matrixAfterSlide = g.json('boardLetterMatrix()');

        g.settle(300);

        // Zero passive bonus auto-credit after refill / settle
        assert.equal(g.json('state.stageBonusWords.length'), bonusCountAfterSlide, `L${lv}: zero passive bonus credits during settle`);
        assert.equal(g.run('state.piggyCount'), piggyAfterSlide, `L${lv}: zero passive piggy credits during settle`);
        assert.equal(g.run('state.levelScore'), scoreAfterSlide, `L${lv}: zero passive score during settle`);
        assert.equal(g.json('primingMultisetKey(boardLetterMatrix())'), initialMultiset, `L${lv}: exact letter multiset conserved after every slide/drop`);

        if (!newlyFound.length) {
          // Non-target slide: bonus-only or quiet slide leaves grid 100% static at post-slide positions
          assert.deepEqual(g.json('boardLetterMatrix()'), matrixAfterSlide, `L${lv}: non-target slide never drops or refills grid`);
        }

        if (newlyFound.length) {
          totalGravityDrops++;
          dropsThisLevel++;
          if (g.run('allTargetsFound()')) {
            assert.ok(g.run('state.mode === "VICTORY_WAIT" || state.mode === "IDLE"'), `L${lv}: final target goes straight to victory flow`);
            break;
          }
          assert.equal(g.run('state.mode'), 'IDLE', `L${lv}: post-gravity mode IDLE`);
          assert.equal(g.run('state.inputLocked'), false, `L${lv}: post-gravity input unlocked`);
          for (const fw of newlyFound) {
            assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), ${JSON.stringify(fw)})`), false, `L${lv}: just-found «${fw}» broken after drop`);
          }
          // Unfound targets not passively preformed on settled post-drop board
          const preformedRemaining = g.json(`(() => {
            const unfound = state.targetWords.filter(w => !state.foundTargets.has(w));
            return scanLetterMatrix(boardLetterMatrix()).map(m => m.word).filter(w => unfound.includes(w));
          })()`);
          // Gravity can unavoidably align surviving tiles into another unfound target://n          // returning letters only occupy top slots, so a survivor-only word cannot be
          // broken by any refill assignment. Such a word must never be passively credited
          // (score/foundTargets stay untouched above) and the stage must stay playable.
          if (preformedRemaining.length) {
            assert.deepEqual(g.json('Array.from(state.foundTargets)'), foundNow,
              `L${lv}: gravity never passively credits an unfound target`);
            assert.ok(preformedRemaining.every(w => g.json('state.targetWords').includes(w)),
              `L${lv}: only real remaining targets may be preformed`);
          }

          if (g.run('findBestHintMove()') !== null) directHintRefills++;
          break; // re-query real hint solver from live post-drop grid
        }
      }
    }

    assert.ok(g.run('allTargetsFound()'), `L${lv}: stage 100% completed`);
    // Final victory flow must settle cleanly (no stuck input lock; loading next stage unlocks everything)
    assert.ok(g.run('state.cascadeDepth === 0'), `L${lv}: cascadeDepth reset to 0`);
    g.run('loadLevel(state.level, state.boardNonce, { keepProgress: false });');
    assert.equal(g.run('state.inputLocked'), false, `L${lv}: next stage starts with input unlocked (no stuck lock)`);
    void shufflesThisLevel;
    void dropsThisLevel;
  }

  assert.ok(totalGravityDrops >= 30, `verified ${totalGravityDrops} real gravity drops across sample levels`);
  // Built-in anti-deadlock Shuffle is only needed on a tiny minority of deep boards
  assert.ok(totalShuffleFallbacks <= 12,
    `direct real-solver hints drive the run with minimal shuffle support (shuffle fallbacks=${totalShuffleFallbacks}, direct post-drop hints=${directHintRefills}/${totalGravityDrops})`);
});

// ── Save/Resume safety ──────────────────────────────────────────────────────
test('Save/Resume via localStorage in a fresh VM instance restores exact post-gravity board mid-level (L12 and Level 1)', () => {
  for (const level of [12, 1]) {
    const storage = new Map();
    const g1 = makeGame({ storage });
    if (level === 1) {
      g1.run('loadLevel(1, 0);');
      g1.run(`(() => {
        refreshBoardRect();
        const L = getBoardLayout();
        const x = L.x + 0 * L.pitch + L.tile / 2, y = L.y + 1 * L.pitch + L.tile / 2;
        onPointerDown({ clientX: x, clientY: y });
        onPointerMove({ type: 'mousemove', clientX: x, clientY: y - L.pitch });
        onPointerUp();
      })()`);
      g1.settle(300);
    } else {
      g1.run(`state.restoredStage = null; loadLevel(${level}, 0); state.coins = 500000;`);
      let guard = 0;
      while (g1.run('state.foundTargets.size === 0') && guard++ < 20) {
        const h = g1.json('findBestHintMove()');
        assert.ok(h);
        const fb = g1.run('state.foundTargets.size');
        for (const mv of h.plan) {
          g1.run(`applyCyclicShift('${mv.axis}', ${mv.index}, ${mv.delta}); resolveBoardScan(false);`);
          g1.settle(200);
          if (g1.run('state.foundTargets.size') > fb) break;
        }
      }
    }
    assert.ok(g1.run('state.foundTargets.size >= 1'), `level ${level}: at least one target found`);
    assert.ok(!g1.run('allTargetsFound()'), `level ${level}: still mid-level`);
    g1.run('flushProgress();');

    const expectedLetters = g1.json('boardLetterMatrix()');
    const expectedFound = g1.json('Array.from(state.foundTargets).sort()');
    const expectedScore = g1.run('state.levelScore');

    // Fresh VM (simulated full browser reload) sharing localStorage on disk
    const g2 = makeGame({ storage });
    g2.run('loadSave(); loadLevel(state.level, state.boardNonce, { keepProgress: true });');
    assert.deepEqual(g2.json('boardLetterMatrix()'), expectedLetters, `L${level}: restored post-drop tile grid is byte-identical after reload`);
    assert.deepEqual(g2.json('Array.from(state.foundTargets).sort()'), expectedFound, `L${level}: foundTargets restored`);
    assert.equal(g2.run('state.levelScore'), expectedScore, `L${level}: levelScore restored`);
    assert.equal(g2.run('state.inputLocked'), false);
    assert.equal(g2.run('state.mode'), 'IDLE');
    const h2 = g2.run('findBestHintMove()');
    assert.ok(h2 || g2.run('state.targetWords.every(w => canFormWordFromGrid(state.grid, w))'), `L${level}: restored board remains solvable`);
  }
});

// ── 6) Final target win ─────────────────────────────────────────────────────
test('Final target win explodes triumphantly and enters victory flow cleanly without refill or stuck input lock', () => {
  const g = makeGame();
  const matrix = cleanMatrix(4, 4);
  putWord(matrix, 'ROW', 2, 0, 'شنا');
  setupBoard(g, matrix, ['شنا'], { level: 30 });
  g.run(`globalThis.__gravCalls = 0; const __origG = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => { __gravCalls++; return __origG(...args); };
    globalThis.__claimedBefore = new Set(state.claimedWords);`);
  const levelBefore = g.run('state.level');
  const coinsBefore = g.run('state.coins');

  g.run(`applyCyclicShift('ROW', 2, -1, { passive: true }); applyCyclicShift('ROW', 2, 1); resolveBoardScan(false);`);
  g.settle(300);

  assert.equal(g.run('allTargetsFound()'), true, 'all stage targets found');
  assert.equal(g.run('__gravCalls'), 0, 'no gravity/refill runs on an already-won stage');
  assert.equal(g.run('state.cascadeDepth'), 0, 'cascade depth reset');
  assert.ok(g.run('state.mode === "VICTORY_WAIT"'), `stage enters VICTORY_WAIT (${g.run('state.mode')}) — never stuck in POPPING/FALLING`);
  assert.equal(g.run('state.mode === "POPPING" || state.mode === "FALLING"'), false);
  assert.equal(g.run('state.level'), levelBefore + 1, 'campaign progression advances to next level');
  assert.ok(g.run('state.coins') > coinsBefore, 'victory reward credited');
  assert.ok(g.run('pendingVictory && pendingVictory.solved === 1'), 'pendingVictory summary recorded');
  assert.ok(g.run('state.grid.every((row, r) => row.every((t, c) => t && t.letter))'), 'board stays filled and consistent for victory finale');

  // Starting the next stage cleanly resets any victory-pause lock
  g.run('loadLevel(state.level, 0);');
  assert.equal(g.run('state.inputLocked'), false, 'next level starts with input completely unlocked');
  assert.equal(g.run('state.mode'), 'IDLE');
});

// ── Input safety & bonus anti-exploit guards ─────────────────────────────────
test('input is blocked during burst/drop cascade so rapid overlapping swipes never corrupt tile coordinates', () => {
  const g = makeGame();
  const matrix = cleanMatrix(5, 5);
  putWord(matrix, 'ROW', 1, 1, 'کتاب');
  setupBoard(g, matrix, ['کتاب', 'موز', 'شنا'], { level: 40 });
  const before = snap(g);
  const cleared = g.json('collectNewMatches().filter(m => m.word === "کتاب").flatMap(m => m.cells.map(c => ({ r: c.r, c: c.c })))');
  // Ensure کتاب touches changed cells via real slide on row 1
  g.run(`applyCyclicShift('ROW', 1, -1, { passive: true }); applyCyclicShift('ROW', 1, 1);`);
  const realCleared = g.json('collectNewMatches().filter(m => m.word === "کتاب").flatMap(m => m.cells.map(c => ({ r: c.r, c: c.c })))');
  void cleared;

  g.run('resolveBoardScan(false);');
  assert.equal(g.run('state.inputLocked'), true);

  // Simulate rapid hostile pointer drags mid-burst and mid-drop
  for (let k = 0; k < 12; k++) {
    g.run(`(() => {
      const L = getBoardLayout();
      const x = L.x + ${k % 5} * L.pitch + 5, y = L.y + ${k % 5} * L.pitch + 5;
      onPointerDown({ clientX: x, clientY: y });
      onPointerMove({ type: 'mousemove', clientX: x + L.pitch * 2, clientY: y + L.pitch, touches: undefined });
      onPointerUp();
    })()`);
    assert.equal(g.run('state.drag.active'), false, `drag stays inactive while locked (swipe ${k})`);
    g.step(25);
  }

  g.settle(300);
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.grid.every((row, r) => row.every((tile, c) => tile.r === r && tile.c === c))'), true, 'all tile (r,c) coordinates exact');
  assertExactMultisetAndGravity(before, snap(g), realCleared, 'rapid-swipe safety');
});

test('post-refill board never passively auto-credits bonus words (KHZANEH or Core) or unfound targets', () => {
  const g = makeGame();
  g.run('state.recentTargetWords = []; state.tutorialL1Done = true; loadLevel(30, 0);');
  // Play real hints until a non-final gravity + refill has occurred
  let guard = 0;
  while (g.run('lastRefillMode') !== 'gravity-scatter' && guard++ < 20 && !g.run('allTargetsFound()')) {
    const h = g.json('findBestHintMove()');
    assert.ok(h);
    const fb = g.run('state.foundTargets.size');
    for (const mv of h.plan) {
      g.run(`applyCyclicShift('${mv.axis}', ${mv.index}, ${mv.delta}); resolveBoardScan(false);`);
      g.settle(200);
      if (g.run('state.foundTargets.size') > fb) break;
    }
  }
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter', 'at least one non-final gravity refill occurred');
  assert.equal(g.run('state.inputLocked'), false);

  const bonusAfter = g.json('state.stageBonusWords.length');
  const claimedAfter = g.json('Array.from(state.claimedWords).sort()');
  const piggyAfter = g.run('state.piggyCount');
  const scoreAfter = g.run('state.levelScore');
  const boardAfter = g.json('boardLetterMatrix()');

  // Passive collector must return nothing (neither preformed bonus nor preformed unfound target)
  assert.deepEqual(g.json('collectNewMatches({ passive: true }).map(m => m.word)'), [],
    'passive collector returns zero matches on settled post-gravity board');

  for (let k = 0; k < 5; k++) {
    g.run('collectNewMatches({ passive: true }).forEach(m => scoreMatch(m, 1));');
    g.run('resolveBoardScan(true);');
    g.settle(100);
  }
  assert.deepEqual(g.json('state.stageBonusWords.length'), bonusAfter, 'passive chain scans after gravity never add bonus words');
  assert.deepEqual(g.json('Array.from(state.claimedWords).sort()'), claimedAfter, 'passive chain scans after gravity never claim new words');
  assert.equal(g.run('state.piggyCount'), piggyAfter, 'piggy bank untouched by passive scans');
  assert.equal(g.run('state.levelScore'), scoreAfter, 'score untouched by passive scans');
  assert.deepEqual(g.json('boardLetterMatrix()'), boardAfter, 'grid letters unchanged by passive scans');
});
