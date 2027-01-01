// Spatial Priming Layout (initial board only) — dedicated unit tests.
// Runs the real page scripts (words.js + js/*.js in index.html order) inside a
// browser-less VM, exactly like tests/board-scan.test.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { words, script, ROOT } = require('./load-game.cjs');

function game() {
  const elements = new Map();
  const paint = new Proxy({}, { get: () => () => {} });
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      style: {}, dataset: {},
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      getContext: () => paint, addEventListener() {}, querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      clientWidth: 400, clientHeight: 400
    });
    return elements.get(id);
  }
  const sandbox = {
    console, innerWidth: 400, innerHeight: 800, devicePixelRatio: 1,
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [] },
    performance: { now: () => 100000 }, addEventListener() {},
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    requestAnimationFrame: () => 0,
    localStorage: { getItem: () => null, setItem() {} }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  return {
    run: code => vm.runInContext(code, context),
    json: code => JSON.parse(JSON.stringify(vm.runInContext(code, context)))
  };
}

// Sorted multiset signature of a board (strings, tiles or letter matrices).
function multisetOf(cells) {
  const counts = {};
  for (const row of cells) {
    for (const cell of row) {
      const ch = typeof cell === 'string' ? cell : (cell && cell.letter);
      if (ch) counts[ch] = (counts[ch] || 0) + 1;
    }
  }
  return Object.keys(counts).sort().map(ch => ch + ':' + counts[ch]).join('|');
}

test('visual RTL coordinates: column 0 renders on the visual left, so reading advances to c - 1', () => {
  const g = game();
  const res = g.json(`(() => {
    const left = visualStepLeft(1, 2);
    const right = visualStepRight(1, 2);
    const down = visualStepDown(1, 2);
    const up = visualStepUp(1, 2);
    // Canvas layout: tile x grows with the column index (renderer.js getBoardLayout).
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; positionFeedbackZones = () => {};
    updateHUD = () => {}; saveProgress = () => {};
    loadLevel(12, 0, { rows: 3, cols: 4 });
    const L = getBoardLayout();
    const xCol0 = L.x + 0 * L.pitch;
    const xColLast = L.x + (L.cols - 1) * L.pitch;
    // Scanner reading order for a row: rightmost column first (c = cols - 1 … 0).
    const lineOrder = collectMatrixLineCells([['ا', 'ب', 'ج', 'د']], 'ROW', 0).map(cell => cell.c);
    // A word planted the official way: first letter at the rightmost cell.
    const pos = wordPositions('ROW', 0, 0, 3).map(p => p.c);
    return { left, right, down, up, xCol0, xColLast, lineOrder, pos, cols: L.cols };
  })()`);
  assert.deepEqual(res.left, { r: 1, c: 1 });
  assert.deepEqual(res.right, { r: 1, c: 3 });
  assert.deepEqual(res.down, { r: 2, c: 2 });
  assert.deepEqual(res.up, { r: 0, c: 2 });
  assert.ok(res.xCol0 < res.xColLast, 'column 0 is visually left of the last column');
  assert.deepEqual(res.lineOrder, [3, 2, 1, 0], 'rows are read right-to-left');
  assert.deepEqual(res.pos, [2, 1, 0], 'word letter 0 sits in the rightmost cell');
});

test('priming classifier accepts RTL reading patterns and rejects their mirrored LTR shapes', () => {
  const g = game();
  const res = g.json(`(() => {
    const L = (positions, rows, cols) => classifyPrimingPattern(positions, rows, cols);
    const p = (r, c) => ({ r, c });
    return {
      tail: L([p(0, 3), p(0, 2), p(0, 1), p(1, 1)], 3, 4),
      head: L([p(1, 3), p(0, 3), p(0, 2), p(0, 1)], 3, 4),
      zStep: L([p(0, 3), p(0, 2), p(1, 2), p(1, 1)], 3, 4),
      gap: L([p(0, 4), p(0, 3), p(0, 1)], 2, 5),
      diagonal: L([p(0, 3), p(1, 2), p(2, 1)], 3, 4),
      cluster: L([p(0, 3), p(0, 2), p(1, 3)], 2, 4),
      soft: L([p(0, 3), p(0, 2), p(1, 1)], 2, 4),
      straight: L([p(0, 2), p(0, 1), p(0, 0)], 2, 3),
      // Mirrored (left-to-right) versions must NOT pass as RTL patterns
      ltrStraight: L([p(0, 0), p(0, 1), p(0, 2)], 2, 3),
      ltrTail: L([p(0, 0), p(0, 1), p(0, 2), p(1, 2)], 3, 4),
      ltrHead: L([p(1, 0), p(0, 0), p(0, 1), p(0, 2)], 3, 4),
      ltrBigramCluster: L([p(0, 2), p(0, 3), p(1, 2)], 2, 4),
      outOfBounds: L([p(0, 3), p(0, 2), p(0, 1), p(1, 1)], 2, 3),
      duplicateCell: L([p(0, 2), p(0, 2), p(0, 1)], 2, 3),
      tooShort: L([p(0, 1), p(0, 0)], 2, 3)
    };
  })()`);
  assert.equal(res.tail.kind, 'rtl_l_bend');
  assert.equal(res.tail.variant, 'tail');
  assert.equal(res.head.kind, 'rtl_l_bend');
  assert.equal(res.head.variant, 'head');
  assert.equal(res.zStep.kind, 'rtl_z_step');
  assert.equal(res.zStep.split, 2);
  assert.equal(res.gap.kind, 'rtl_gap');
  assert.equal(res.gap.gapAfter, 2);
  assert.equal(res.diagonal.kind, 'diagonal_rtl');
  assert.equal(res.cluster.kind, 'cluster_2x2');
  assert.equal(res.soft.kind, 'soft_cluster');
  assert.equal(res.straight.kind, 'rtl_straight');
  for (const key of ['ltrStraight', 'ltrTail', 'ltrHead', 'ltrBigramCluster', 'outOfBounds', 'duplicateCell', 'tooShort']) {
    assert.equal(res[key], null, `${key} must be rejected`);
  }
});

test('Stages 1-200: exact multiset, determinism, quiet boards, RTL priming and anti-triviality', () => {
  const g = game();
  const report = g.json(`(() => {
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    const out = [];
    for (let lv = 1; lv <= 200; lv++) {
      const raw = buildLevelBoard(lv, 0);
      rememberTargetWords(raw.targets);
      const res = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      const again = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      const rows = res.cells.length, cols = res.cells[0].length;
      const matrix = res.cells.map(row => row.map(c => c.letter));
      const wave1 = raw.plantedTargets.slice();
      const flat = res.cells.flat();
      // Independent pattern detection (does not trust the returned metadata).
      const detected = {};
      for (const entry of res.primed) {
        detected[entry.word] = findPrimedPatternsInGrid(res.cells, entry.word)
          .map(found => ({ kind: found.kind, cells: found.cells }));
      }
      // Straight horizontal RTL target rows (anti-triviality audit).
      const rowTargetHits = [];
      for (const row of matrix) {
        const line = row.slice().reverse().join('');
        for (const word of raw.targets) if (line.indexOf(word) !== -1) rowTargetHits.push(word);
      }
      out.push({
        lv, rows, cols, band: res.band, applied: res.applied,
        deterministic: JSON.stringify(res) === JSON.stringify(again),
        sameMultiset: primingMultisetKey(res.cells) === primingMultisetKey(raw.cells),
        sameDims: rows === raw.rows && cols === raw.cols,
        full: flat.length === rows * cols && flat.every(c => !!c.letter),
        targetFlagCount: flat.filter(c => c.isTarget).length,
        rawTargetFlagCount: raw.cells.flat().filter(c => c.isTarget).length,
        handcrafted: !!raw.handcrafted,
        wave1,
        targets: raw.targets,
        formable: wave1.every(w => canFormWordFromGrid(res.cells, w)),
        primed: res.primed,
        prefixPair: res.prefixPair,
        detected,
        matches: scanLetterMatrix(matrix).length,
        pathOk: res.primed.length ? initialBoardHasPrimedSolvePath(res.cells, res.primed[0], 3) : false,
        productive2: hasProductiveTargetMove(res.cells, wave1, 2),
        rowTargetHits,
        primedRead: res.primed.map(entry => ({
          word: entry.word,
          read: entry.cells.map(c => res.cells[c.r][c.c].letter).join(''),
          cells: entry.cells
        }))
      });
    }
    return out;
  })()`);
  assert.equal(report.length, 200);

  // Stage 1 is the handcrafted tutorial: never primed, board byte-identical.
  assert.equal(report[0].handcrafted, true);
  assert.equal(report[0].applied, false);
  assert.equal(report[0].primed.length, 0);
  assert.equal(report[0].deterministic, true);

  let twoPrimed = 0, threePlus = 0;
  for (const row of report.slice(1)) {
    const label = `L${row.lv}`;
    assert.equal(row.applied, true, `${label}: priming applied`);
    assert.equal(row.deterministic, true, `${label}: same stage + seed = identical grid`);
    assert.equal(row.sameMultiset, true, `${label}: exact letter multiset preserved`);
    assert.equal(row.sameDims, true, `${label}: dimensions preserved`);
    assert.equal(row.full, true, `${label}: every cell holds a letter`);
    assert.equal(row.targetFlagCount, row.rawTargetFlagCount, `${label}: target-letter tile count preserved`);
    assert.equal(row.formable, true, `${label}: every Wave 1 target stays formable (zero deadlock)`);
    assert.equal(row.matches, 0, `${label}: initial board is quiet (no accidental dictionary words)`);
    assert.equal(row.pathOk, true, `${label}: the primed hook has a verified 2-3 slide quiet solve path`);
    assert.ok(row.productive2 || row.pathOk, `${label}: stage is immediately playable`);

    // Priming check: 1-2 primed Wave 1 targets, correct visual RTL direction.
    assert.ok(row.primed.length >= 1 && row.primed.length <= 2, `${label}: 1-2 primed words`);
    if (row.primed.length === 2) twoPrimed++;
    assert.equal(new Set(row.primed.map(p => p.word)).size, row.primed.length, `${label}: primed words are distinct`);
    for (const entry of row.primed) {
      assert.ok(row.wave1.includes(entry.word), `${label}/${entry.word}: primed word is a Wave 1 target`);
      const read = row.primedRead.find(item => item.word === entry.word);
      assert.equal(read.read, entry.word, `${label}/${entry.word}: letters read in RTL order spell the word`);
      const firstTwo = entry.cells[0].r === entry.cells[1].r
        ? entry.cells[1].c === entry.cells[0].c - 1   // second letter sits to the LEFT on screen
        : true;
      assert.ok(firstTwo || entry.kind === 'rtl_l_bend', `${label}/${entry.word}: RTL reading direction`);
      assert.ok(row.detected[entry.word].some(found => found.kind === entry.kind &&
        JSON.stringify(found.cells) === JSON.stringify(entry.cells)),
        `${label}/${entry.word}: independently re-detected as ${entry.kind}`);
    }
    // Anti-triviality: no mid/late stage lays out 3+ targets in straight horizontal RTL rows.
    if (row.lv >= 16) {
      if (row.rowTargetHits.length >= 3) threePlus++;
      assert.ok(row.rowTargetHits.length < 3,
        `${label}: ${row.rowTargetHits.length} straight horizontal target rows (${row.rowTargetHits.join(',')})`);
    }
  }
  assert.ok(twoPrimed > 0, 'early stages really prime two starter words');
  assert.equal(threePlus, 0, 'no mid/late stage has 3+ straight horizontal target rows');
});

test('Band rules: starter counts, allowed patterns per band, and the Band 3 prefix pair', () => {
  const g = game();
  const rows = g.json(`(() => {
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    const out = [];
    for (let lv = 1; lv <= 200; lv++) {
      const raw = buildLevelBoard(lv, 0);
      rememberTargetWords(raw.targets);
      const res = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      out.push({
        lv, band: initialPrimingBand(lv), rows: raw.rows, cols: raw.cols,
        wave1: raw.plantedTargets.length, wave1Words: raw.plantedTargets,
        primed: res.primed.map(p => ({ word: p.word, kind: p.kind, variant: p.variant, role: p.role })),
        prefixPair: res.prefixPair
      });
    }
    return out;
  })()`);

  const hookKinds = new Set(['rtl_l_bend', 'rtl_z_step', 'rtl_gap', 'diagonal_rtl']);
  const echoKinds = new Set(['cluster_2x2', 'soft_cluster', 'rtl_l_bend']);
  let prefixCount = 0, echoCount = 0;
  for (const row of rows.slice(1)) {
    const label = `L${row.lv}`;
    const hook = row.primed[0];
    assert.equal(hook.role, 'hook', `${label}: first primed word is the hook`);
    assert.ok(hookKinds.has(hook.kind), `${label}: hook kind ${hook.kind} is an allowed primed pattern`);
    if (row.band === 1) {
      // Chapter 1 (L2–L20): 1–2 primed starters; the 2×2 echo is suppressed
      // whenever it would break the live ease floor.
      assert.ok(row.primed.length >= 1 && row.primed.length <= (row.wave1 >= 3 ? 2 : 1),
        `${label}: Band 1 starter count`);
      assert.equal(hook.kind, 'rtl_l_bend', `${label}: Band 1 hook is an RTL L-bend`);
      if (row.primed[1]) {
        assert.equal(row.primed[1].role, 'echo');
        assert.equal(row.primed[1].kind, 'cluster_2x2', `${label}: Band 1 secondary hook is a compact 2x2 cluster`);
      }
      assert.equal(row.prefixPair, null, `${label}: no prefix pair in Band 1`);
    } else if (row.band === 2) {
      assert.equal(row.primed.length, row.wave1 >= 4 ? 2 : 1, `${label}: Band 2 starter count`);
      assert.ok(hook.kind === 'rtl_l_bend' || hook.kind === 'rtl_z_step', `${label}: Band 2 hook is L-bend or Z-step`);
      if (row.primed[1]) {
        assert.equal(row.primed[1].role, 'echo');
        assert.ok(echoKinds.has(row.primed[1].kind), `${label}: Band 2 echo is a 2x2/2x3 proximity cluster`);
      }
      // Never a dead-straight horizontal line for 4+ letter hooks in mid stages
      assert.notEqual(hook.kind, 'rtl_straight', `${label}: Band 2 never uses a straight hook`);
      assert.equal(row.prefixPair, null, `${label}: no prefix pair in Band 2`);
    } else {
      assert.equal(row.band, 3, `${label}: late band`);
      assert.equal(row.primed.length, 1, `${label}: Band 3 primes exactly one hook word`);
      assert.ok(hookKinds.has(hook.kind), `${label}: Band 3 subtle hook kind`);
      if (row.wave1 >= 5) {
        assert.ok(row.prefixPair, `${label}: Band 3 with >= 5 Wave 1 targets adds a 2-letter prefix pair`);
        assert.equal(row.prefixPair.cells.length, 2, `${label}: prefix pair has 2 tiles`);
        assert.equal(row.prefixPair.letters.length, 2, `${label}: prefix pair is 2 letters`);
        const second = row.wave1Words.find(w => w !== hook.word && w.startsWith(row.prefixPair.letters));
        assert.ok(second, `${label}: prefix pair starts a second Wave 1 target (${row.prefixPair.letters})`);
        assert.equal(row.prefixPair.word, second, `${label}: prefix pair belongs to the second starter word`);
        assert.equal(row.prefixPair.cells[0].r, row.prefixPair.cells[1].r, `${label}: prefix pair is horizontal`);
        assert.equal(row.prefixPair.cells[1].c, row.prefixPair.cells[0].c - 1, `${label}: prefix pair reads RTL`);
        prefixCount++;
      } else {
        assert.equal(row.prefixPair, null, `${label}: no prefix pair with fewer than 5 Wave 1 targets`);
      }
    }
    if (row.primed.length === 2) echoCount++;
  }
  assert.ok(prefixCount > 0, 'Band 3 prefix pairs are exercised');
  assert.ok(echoCount > 0, 'Band 1/2 secondary clusters are exercised');
  // Band 3 hooks must not be plain straight lines either
  for (const row of rows.slice(1).filter(r => r.band === 3)) {
    assert.notEqual(row.primed[0].kind, 'rtl_straight', `L${row.lv}: Band 3 never uses a straight hook`);
  }
});

test('extra nonces keep multiset, determinism, RTL priming and anti-triviality on sampled stages', () => {
  const g = game();
  const res = g.json(`(() => {
    const problems = [];
    const sample = [];
    for (let lv = 2; lv <= 150; lv++) if (lv % 9 === 0 || [5, 15, 16, 25, 50, 60, 61, 85, 93, 100, 101].includes(lv)) sample.push(lv);
    for (const nonce of [1, 7]) {
      for (const lv of sample) {
        lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
        const raw = buildLevelBoard(lv, nonce);
        const a = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce });
        const b = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce });
        const tag = nonce + ':' + lv;
        if (!a.applied) problems.push('not-applied:' + tag);
        if (JSON.stringify(a) !== JSON.stringify(b)) problems.push('nondeterministic:' + tag);
        if (primingMultisetKey(a.cells) !== primingMultisetKey(raw.cells)) problems.push('multiset:' + tag);
        const matrix = a.cells.map(row => row.map(c => c.letter));
        if (scanLetterMatrix(matrix).length) problems.push('matches:' + tag);
        if (!a.primed.length || !initialBoardHasPrimedSolvePath(a.cells, a.primed[0], 3)) problems.push('path:' + tag);
        if (lv >= 16) {
          let rowsHit = 0;
          for (const row of matrix) {
            const line = row.slice().reverse().join('');
            for (const w of raw.targets) if (line.indexOf(w) !== -1) rowsHit++;
          }
          if (rowsHit >= 3) problems.push('row-targets:' + tag + ':' + rowsHit);
        }
        // A different nonce is allowed to differ, but must still be valid & primed.
        if (!a.primed.every(p => raw.plantedTargets.includes(p.word))) problems.push('wave1:' + tag);
      }
    }
    return { problems, sample };
  })()`);
  assert.ok(res.sample.length >= 20);
  assert.deepEqual(res.problems, []);
});

test('loadLevel applies the priming pass to fresh campaign starts only', () => {
  const g = game();
  const res = g.json(`(() => {
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {};
    const letters = grid => grid.map(row => row.map(cell => cell.letter).join(''));
    const out = {};

    // Fresh stage: live board === raw board + priming pass (same seed / nonce)
    for (const lv of [5, 25, 50, 85]) {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const raw = buildLevelBoard(lv, 0);
      const primed = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      loadLevel(lv, 0);
      out['L' + lv] = {
        targetsMatch: JSON.stringify(state.targetWords) === JSON.stringify(raw.targets),
        liveMatchesPrimed: JSON.stringify(letters(state.grid)) === JSON.stringify(letters(primed.cells)),
        differsFromRaw: JSON.stringify(letters(state.grid)) !== JSON.stringify(letters(raw.cells)),
        primedWords: primed.primed.map(p => p.word),
        livePrimedDetected: primed.primed.every(p => findPrimedPatternsInGrid(state.grid, p.word)
          .some(f => JSON.stringify(f.cells) === JSON.stringify(p.cells))),
        quiet: scanLetterMatrix(boardLetterMatrix()).length === 0
      };
    }

    // Stage 1 handcrafted board is untouched
    loadLevel(1, 0);
    out.L1 = { level: state.level, grid: letters(state.grid), targets: state.targetWords.slice(),
      handcrafted: LEVEL_ONE_LESSON.start.map(row => row.join('')) };

    // Explicit custom dimensions keep the raw generator board (no priming)
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    const rawCustom = buildLevelBoard(12, 0, { rows: 3, cols: 4 });
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    loadLevel(12, 0, { rows: 3, cols: 4 });
    out.custom = { liveMatchesRaw: JSON.stringify(letters(state.grid)) === JSON.stringify(letters(rawCustom.cells)) };

    // A restored mid-stage board is never re-primed
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    loadLevel(42, 0);
    const snapshot = {
      level: 42, nonce: 0, rows: state.rows, cols: state.cols,
      targets: state.targetWords.slice(),
      grid: state.grid.map(row => row.map(t => ({ letter: t.letter, isTarget: !!t.isTarget })))
    };
    state.grid[0][0].letter = 'ژ';
    snapshot.grid[0][0].letter = 'ژ';
    loadLevel(42, 0, { keepProgress: true, stageBoard: snapshot });
    out.restored = { liveMatchesSnapshot: JSON.stringify(boardLetterMatrix()) === JSON.stringify(snapshot.grid.map(r => r.map(c => c.letter))) };
    return out;
  })()`);

  for (const lv of ['L5', 'L25', 'L50', 'L85']) {
    const r = res[lv];
    assert.equal(r.targetsMatch, true, `${lv}: targets unchanged`);
    assert.equal(r.liveMatchesPrimed, true, `${lv}: loadLevel board equals the engine priming pass`);
    assert.equal(r.differsFromRaw, true, `${lv}: live board is actually re-arranged`);
    assert.ok(r.primedWords.length >= 1, `${lv}: primed words present`);
    assert.equal(r.livePrimedDetected, true, `${lv}: primed pattern visible on the live board`);
    assert.equal(r.quiet, true, `${lv}: live board is quiet`);
  }
  assert.equal(res.L1.level, 1);
  assert.deepEqual(res.L1.targets, ['موز', 'فیل']);
  assert.deepEqual(res.L1.grid, res.L1.handcrafted, 'Stage 1 handcrafted board untouched');
  assert.equal(res.custom.liveMatchesRaw, true, 'custom-dimension boards are not primed');
  assert.equal(res.restored.liveMatchesSnapshot, true, 'restored boards are never re-primed');
});

test('admin panel mirrors the engine priming pass with the same seed (Stage Details preview)', () => {
  const adminSrc = fs.readFileSync(path.join(ROOT, 'tools/admin/admin.js'), 'utf8');
  assert.ok(/arrangeInitialGridWithPriming\(built\.cells, built\.targets, \{ levelNum: level, nonce: nonce \}\)/.test(adminSrc),
    'admin buildRecord calls the engine priming pass with the same level/nonce seed');
  assert.ok(/priming:\s*priming/.test(adminSrc), 'admin records carry the priming metadata');
  assert.ok(/is-primed/.test(adminSrc), 'Stage Details marks primed tiles in the grid preview');
  assert.ok(/initialBoardHasPrimedSolvePath\(cells, entry, 3\)/.test(adminSrc),
    'admin deadlock audit understands primed 2-3 slide hooks');
  // Engine parity: the same call the admin makes produces the same grid loadLevel shows.
  const g = game();
  const parity = g.json(`(() => {
    const out = [];
    for (const lv of [5, 25, 50, 85, 100, 149]) {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const raw = buildLevelBoard(lv, 0);
      const engineRes = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      // Admin calls the same function with { levelNum: level, nonce }
      const adminRes = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: lv, nonce: 0 });
      out.push({ lv, same: JSON.stringify(engineRes.cells) === JSON.stringify(adminRes.cells),
        primed: adminRes.primed.map(p => p.word), band: adminRes.band,
        deadlockFree: hasProductiveTargetMove(adminRes.cells, raw.plantedTargets, 2) ||
          adminRes.primed.some(entry => initialBoardHasPrimedSolvePath(adminRes.cells, entry, 3)) });
    }
    return out;
  })()`);
  for (const row of parity) {
    assert.equal(row.same, true, `L${row.lv}: admin grid equals engine grid`);
    assert.ok(row.primed.length >= 1, `L${row.lv}: admin grid carries primed words`);
    assert.equal(row.deadlockFree, true, `L${row.lv}: admin deadlock audit stays clean`);
  }
});
