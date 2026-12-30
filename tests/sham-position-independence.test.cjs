// Position- and orientation-independent acceptance of «شام» (and every other
// valid word): horizontal RTL and vertical TTB, every row/column, every offset
// on 3-, 4- and 5-cell lines, completed by a row slide OR a column slide, as a
// target word AND as a «خزانه» bonus word. Runs the real page scripts in a VM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { words, script } = require('./load-game.cjs');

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
  const run = code => vm.runInContext(code, context);
  run(words);
  run(script);
  run(`state.soundOn = false;
    celebrateWord = () => {}; addDiscoveredWordPill = () => {}; updateHUD = () => {};
    saveProgress = () => {}; checkLevelCompletion = () => {}; fxShards = () => {};
    fxSparks = () => {}; announceCascade = () => {}; SFX.landTick = () => {};
    ensureBoardSolvable = () => {};
    window.__shamProbe = function(afterJson, sAxis, sIndex, steps, targetsJson, daily, claimedJson) {
      const after = JSON.parse(afterJson);
      const rows = after.length, cols = after[0].length;
      // Invert applyCyclicShift: new[(c + steps) % span] = old[c]  ⇒  old[c] = new[(c + steps) % span].
      const before = after.map(row => row.slice());
      if (sAxis === 'ROW') {
        const span = cols, k = ((steps % span) + span) % span;
        for (let c = 0; c < cols; c++) before[sIndex][c] = after[sIndex][(c + k) % span];
      } else {
        const span = rows, k = ((steps % span) + span) % span;
        for (let r = 0; r < rows; r++) before[r][sIndex] = after[(r + k) % span][sIndex];
      }
      gridSize = Math.max(rows, cols); state.rows = rows; state.cols = cols;
      state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
      state.targetWords = JSON.parse(targetsJson);
      state.foundTargets = new Set();
      state.claimedWords = new Set(JSON.parse(claimedJson || '[]'));
      state.scoredSignatures = new Set(); state.stageBonusWords = [];
      state.hint = null; lastHintMove = null; state.levelScore = 0; state.piggyCount = 0;
      if (daily && typeof dailyRuntime === 'object' && dailyRuntime) dailyRuntime.active = true;
      state.grid = before.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      const beforeScan = scanLetterMatrix(boardLetterMatrix());
      const beforeSham = beforeScan.some(m => m.word === 'شام');
      applyCyclicShift(sAxis, sIndex, steps);
      const slide = lastSlideContext;
      const afterScan = scanLetterMatrix(boardLetterMatrix());
      const sham = afterScan.find(m => m.word === 'شام');
      const accepted = collectNewMatches({ slide }).map(m => m.word);
      const changed = slide ? Array.from(slide.changed) : [];
      const shamTouchesChanged = !!(slide && sham && sham.cells.some(c => slide.changed.has(c.r + '.' + c.c)));
      if (daily && typeof dailyRuntime === 'object' && dailyRuntime) dailyRuntime.active = false;
      return {
        beforeSham, afterSham: !!sham, shamAxis: sham ? sham.axis : null,
        shamCells: sham ? sham.cells : null, accepted, changed,
        shamTouchesChanged, slideNull: !slide, grid: boardLetterMatrix(),
        targets: state.targetWords.slice(), claimed: Array.from(state.claimedWords),
        bonus: state.stageBonusWords.slice()
      };
    };`);
  return { run, json: code => JSON.parse(JSON.stringify(run(code))) };
}

const FILLER = 'ژ';
const SHAM = 'شام';
const TARGETS_WITH_SHAM = ['شام', 'ابر'];
const TARGETS_WITHOUT_SHAM = ['ابر', 'کتاب'];

// «after» matrix with شام written in reading order:
//   ROW: RTL — ش at the rightmost cell of the span, م at the leftmost;
//   COL: TTB — ش at the top cell, م at the bottom.
function shamMatrix(rows, cols, axis, line, start) {
  const matrix = Array.from({ length: rows }, () => Array(cols).fill(FILLER));
  for (let k = 0; k < SHAM.length; k++) {
    if (axis === 'ROW') matrix[line][cols - 1 - (start + k)] = SHAM[k];
    else matrix[start + k][line] = SHAM[k];
  }
  return matrix;
}

function probe(g, after, sAxis, sIndex, steps, targets, daily = false, claimed = []) {
  return g.json(`__shamProbe(${JSON.stringify(JSON.stringify(after))}, '${sAxis}', ${sIndex}, ${steps}, ${JSON.stringify(JSON.stringify(targets))}, ${daily}, ${JSON.stringify(JSON.stringify(claimed))})`);
}

// Sweeps one orientation (ROW = horizontal RTL, COL = vertical TTB) across every
// line, every offset, every slide line and every slide step, for target + bonus.
function sweep(g, rows, cols, wAxis) {
  const lineCount = wAxis === 'ROW' ? rows : cols;
  const span = wAxis === 'ROW' ? cols : rows;
  const results = [];
  for (let line = 0; line < lineCount; line++) {
    for (let start = 0; start + SHAM.length <= span; start++) {
      const after = shamMatrix(rows, cols, wAxis, line, start);
      for (const sAxis of ['ROW', 'COL']) {
        const sCount = sAxis === 'ROW' ? rows : cols;
        const sSpan = sAxis === 'ROW' ? cols : rows;
        for (let sIndex = 0; sIndex < sCount; sIndex++) {
          for (let steps = 1; steps < sSpan; steps++) {
            for (const mode of ['target', 'bonus']) {
              const targets = mode === 'target' ? TARGETS_WITH_SHAM : TARGETS_WITHOUT_SHAM;
              const res = probe(g, after, sAxis, sIndex, steps, targets);
              results.push({ wAxis, rows, cols, line, start, sAxis, sIndex, steps, mode, ...res });
            }
          }
        }
      }
    }
  }
  return results;
}

function assertSweep(results, label) {
  let newlyFormed = 0;
  let untouchedPreformed = 0;
  for (const r of results) {
    const tag = `${label} ${r.rows}×${r.cols} ${r.wAxis} line=${r.line} start=${r.start} via ${r.sAxis}[${r.sIndex}] steps=${r.steps} (${r.mode})`;
    assert.equal(r.afterSham, true, `${tag}: «شام» really sits in reading order after the slide`);
    assert.equal(r.shamAxis, r.wAxis, `${tag}: scan axis matches the placed orientation`);
    if (r.slideNull) {
      // Full-wrap net-0 shift: the engine records no slide context, so nothing credits.
      assert.equal(r.accepted.includes('شام'), false, `${tag}: net-0 slide credits nothing`);
      continue;
    }
    if (!r.shamTouchesChanged) {
      // The slide never changed a tile of the word: a preformed word must stay unclaimed.
      untouchedPreformed++;
      assert.equal(r.accepted.includes('شام'), false, `${tag}: untouched preformed «شام» never auto-credits`);
      continue;
    }
    newlyFormed++;
    assert.ok(r.accepted.includes('شام'), `${tag}: «شام» formed by the slide MUST be accepted`);
    if (r.mode === 'target') {
      assert.deepEqual(r.accepted.filter(w => w === 'شام'), ['شام']);
    }
  }
  return { newlyFormed, untouchedPreformed };
}

for (const [rows, cols] of [[3, 3], [5, 5]]) {
  test(`«شام» horizontally (RTL) on every row, offset and slide path is accepted — ${rows}×${cols}`, () => {
    const g = game();
    const results = sweep(g, rows, cols, 'ROW');
    const { newlyFormed, untouchedPreformed } = assertSweep(results, `horiz ${rows}×${cols}`);
    assert.ok(newlyFormed > 0, 'the sweep really forms «شام» by sliding');
    assert.ok(untouchedPreformed > 0, 'the sweep also covers untouched preformed positions');
    // Top row, every middle row, and bottom row all present with real accepted hits.
    for (let line = 0; line < rows; line++) {
      assert.ok(results.some(r => r.line === line && r.accepted.includes('شام')),
        `row ${line} has an accepted «شام» formation`);
    }
    // Every offset on a 5-cell line (start / middle / end).
    if (cols === 5) {
      for (let start = 0; start <= 2; start++) {
        assert.ok(results.some(r => r.start === start && r.accepted.includes('شام')),
          `offset ${start} on a 5-cell row has an accepted «شام» formation`);
      }
    }
    // Both slide axes really produce the word: row slide AND column slide.
    for (const sAxis of ['ROW', 'COL']) {
      assert.ok(results.some(r => r.sAxis === sAxis && r.accepted.includes('شام')),
        `«شام» horizontally accepted via ${sAxis} slide`);
    }
    // Both target and bonus modes accepted.
    for (const mode of ['target', 'bonus']) {
      assert.ok(results.some(r => r.mode === mode && r.accepted.includes('شام')),
        `«شام» horizontally accepted as ${mode}`);
    }
  });

  test(`«شام» vertically (TTB) on every column, offset and slide path is accepted — ${rows}×${cols}`, () => {
    const g = game();
    const results = sweep(g, rows, cols, 'COL');
    const { newlyFormed, untouchedPreformed } = assertSweep(results, `vert ${rows}×${cols}`);
    assert.ok(newlyFormed > 0, 'the sweep really forms «شام» by sliding');
    assert.ok(untouchedPreformed > 0, 'the sweep also covers untouched preformed positions');
    // Right column (c = cols - 1), middle columns, left column (c = 0).
    for (let col = 0; col < cols; col++) {
      assert.ok(results.some(r => r.line === col && r.accepted.includes('شام')),
        `column ${col} has an accepted «شام» formation`);
    }
    if (rows === 5) {
      for (let start = 0; start <= 2; start++) {
        assert.ok(results.some(r => r.start === start && r.accepted.includes('شام')),
          `offset ${start} on a 5-cell column has an accepted «شام» formation`);
      }
    }
    for (const sAxis of ['ROW', 'COL']) {
      assert.ok(results.some(r => r.sAxis === sAxis && r.accepted.includes('شام')),
        `«شام» vertically accepted via ${sAxis} slide`);
    }
    for (const mode of ['target', 'bonus']) {
      assert.ok(results.some(r => r.mode === mode && r.accepted.includes('شام')),
        `«شام» vertically accepted as ${mode}`);
    }
  });
}

test('horizontal and vertical acceptance of «شام» are 100% symmetric on 3×3 and 5×5', () => {
  const g = game();
  // Reflection across the anti-diagonal, (r, c) → (cols-1-c, rows-1-r), maps a
  // horizontal RTL word on row L (offset s) to a vertical TTB word on column
  // rows-1-L (offset s), and a slide (axis A, index I, steps S) to the
  // perpendicular axis with index rows-1-I and steps -S. The engine must give
  // every formation and its mirrored twin the exact same verdict and words.
  const swap = axis => (axis === 'ROW' ? 'COL' : 'ROW');
  for (const [rows, cols] of [[3, 3], [5, 5]]) {
    const horizontal = sweep(g, rows, cols, 'ROW');
    const vertical = sweep(g, rows, cols, 'COL');
    assert.equal(horizontal.length, vertical.length);
    const key = r => [r.line, r.start, r.sAxis, r.sIndex, r.steps, r.mode].join('|');
    const vMap = new Map(vertical.map(r => [key(r), r]));
    let compared = 0;
    for (const h of horizontal) {
      const sSpan = h.sAxis === 'ROW' ? cols : rows;
      const twinSteps = ((sSpan - h.steps) % sSpan) || sSpan;
      const twinKey = [rows - 1 - h.line, h.start, swap(h.sAxis), rows - 1 - h.sIndex, twinSteps, h.mode].join('|');
      const v = vMap.get(twinKey);
      assert.ok(v, `mirrored vertical twin exists for ${key(h)} → ${twinKey}`);
      assert.equal(h.accepted.includes('شام'), v.accepted.includes('شام'),
        `${rows}×${cols} ${key(h)} ↔ ${twinKey}: horizontal and vertical acceptance match`);
      assert.equal(h.shamTouchesChanged, v.shamTouchesChanged,
        `${rows}×${cols} ${key(h)} ↔ ${twinKey}: changed-cell contact matches`);
      assert.deepEqual(h.accepted, v.accepted,
        `${rows}×${cols} ${key(h)} ↔ ${twinKey}: identical credited word list`);
      compared++;
    }
    assert.ok(compared > 0, 'symmetry sweep compared real formations');
  }
});

test('every rectangle size accepts «شام» on every line/offset via both slide axes', () => {
  const g = game();
  for (const [rows, cols] of [[2, 3], [3, 3], [3, 4], [4, 4], [4, 5], [5, 5]]) {
    for (const wAxis of ['ROW', 'COL']) {
      const lineCount = wAxis === 'ROW' ? rows : cols;
      const span = wAxis === 'ROW' ? cols : rows;
      if (span < SHAM.length) continue;
      for (let line = 0; line < lineCount; line++) {
        for (let start = 0; start + SHAM.length <= span; start++) {
          const after = shamMatrix(rows, cols, wAxis, line, start);
          for (const sAxis of ['ROW', 'COL']) {
            const sCount = sAxis === 'ROW' ? rows : cols;
            const sSpan = sAxis === 'ROW' ? cols : rows;
            for (let sIndex = 0; sIndex < sCount; sIndex++) {
              for (let steps = 1; steps < sSpan; steps++) {
                const res = probe(g, after, sAxis, sIndex, steps, TARGETS_WITHOUT_SHAM);
                if (!res.shamTouchesChanged) continue;
                assert.ok(res.accepted.includes('شام'),
                  `${rows}×${cols} ${wAxis} line=${line} start=${start} via ${sAxis}[${sIndex}]×${steps}`);
              }
            }
          }
        }
      }
    }
  }
});

test('a slide forming horizontal «شام» beside another word credits BOTH (no longest/slid-line favouritism)', () => {
  const g = game();
  // Column 2 slides up by one: row 1 becomes م ا ش (horizontal «شام», c2..c0) and
  // column 2 becomes ش ی ر (vertical «شیر», r1..r3). «شیر» sits on the slid column;
  // «شام» crosses it. Both touch the changed cell (1,2) and both must be credited.
  const before = [
    ['ژ', 'ژ', 'ر', 'ژ'],
    ['م', 'ا', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ش', 'ژ'],
    ['ژ', 'ژ', 'ی', 'ژ']
  ];
  const res = g.json(`(() => {
    gridSize = 4; state.rows = 4; state.cols = 4; state.level = 12; state.mode = 'IDLE';
    state.grid = ${JSON.stringify(before)}.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    state.targetWords = ['ابر', 'کتاب']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = []; state.hint = null;
    state.levelScore = 0; state.piggyCount = 0;
    applyCyclicShift('COL', 2, -1);
    const slide = lastSlideContext;
    const all = findAllBoardMatches().map(m => ({ word: m.word, axis: m.axis }));
    const accepted = collectNewMatches({ slide }).map(m => m.word);
    return { all, accepted, grid: boardLetterMatrix(), changed: Array.from(slide.changed) };
  })()`);
  assert.equal(res.grid[1][2], 'ش');
  assert.equal(res.grid[1][1], 'ا');
  assert.equal(res.grid[1][0], 'م');
  assert.ok(res.all.some(m => m.word === 'شام' && m.axis === 'ROW'), '«شام» is horizontal on row 1');
  assert.ok(res.all.some(m => m.word === 'شیر' && m.axis === 'COL'), '«شیر» is vertical on column 2');
  assert.ok(res.accepted.includes('شام'), 'horizontal crossing bonus «شام» is credited');
  assert.ok(res.accepted.includes('شیر'), 'vertical slid-column bonus «شیر» is credited');
  assert.equal(res.accepted[0], 'شیر', 'longest/on-line first ordering is deterministic');
  assert.equal(res.accepted[1], 'شام');

  // Same board, now with شام as a target: it is accepted alongside the bonus.
  const res2 = g.json(`(() => {
    gridSize = 4; state.rows = 4; state.cols = 4; state.level = 12; state.mode = 'IDLE';
    state.grid = ${JSON.stringify(before)}.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    state.targetWords = ['شام', 'ابر']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = []; state.hint = null;
    applyCyclicShift('COL', 2, -1);
    return collectNewMatches({ slide: lastSlideContext }).map(m => m.word);
  })()`);
  assert.deepEqual(res2, ['شام', 'شیر'], 'target «شام» + bonus «شیر» both credited');
});

test('a row slide forming vertical «شام» beside a horizontal bonus credits both (mirror of the column case)', () => {
  const g = game();
  // Mirror of the 4×4 column case: row 1 slides right by one, so row 1 reads
  // «شیر» right-to-left (on the slid row) while column 2 reads «شام» top-to-bottom
  // (crossing the slid row at the changed cell (1,2)). Both must be credited.
  const before = [
    ['ژ', 'ژ', 'ژ', 'ژ'],
    ['ی', 'ش', 'ژ', 'ر'],
    ['ژ', 'ژ', 'ا', 'ژ'],
    ['ژ', 'ژ', 'م', 'ژ']
  ];
  const res = g.json(`(() => {
    gridSize = 4; state.rows = 4; state.cols = 4; state.level = 12; state.mode = 'IDLE';
    state.grid = ${JSON.stringify(before)}.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    state.targetWords = ['ابر', 'کتاب']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = []; state.hint = null;
    applyCyclicShift('ROW', 1, 1);
    const slide = lastSlideContext;
    const all = findAllBoardMatches().map(m => ({ word: m.word, axis: m.axis }));
    const accepted = collectNewMatches({ slide }).map(m => m.word);
    return { all, accepted, grid: boardLetterMatrix(), changed: Array.from(slide.changed) };
  })()`);
  assert.deepEqual(res.grid[1], ['ر', 'ی', 'ش', 'ژ']);
  assert.equal(res.grid[2][2], 'ا');
  assert.equal(res.grid[3][2], 'م');
  assert.ok(res.all.some(m => m.word === 'شیر' && m.axis === 'ROW'), '«شیر» is horizontal on the slid row');
  assert.ok(res.all.some(m => m.word === 'شام' && m.axis === 'COL'), '«شام» is vertical crossing column 2');
  assert.ok(res.changed.includes('1.2'), 'the crossing cell (1,2) changed letter');
  assert.ok(res.accepted.includes('شیر'), 'horizontal slid-row bonus «شیر» is credited');
  assert.ok(res.accepted.includes('شام'), 'vertical crossing bonus «شام» formed by a row slide is credited');
  assert.deepEqual(res.accepted, ['شیر', 'شام'], 'on-line word first on a length tie, then the crossing word');
});

test('anti-exploit guards stay intact after the multi-bonus fix', () => {
  const g = game();
  const after5 = shamMatrix(5, 5, 'ROW', 2, 1); // شام at middle row, middle offset

  // 1) Untouched preformed word: slide a different row → not credited.
  const untouched = probe(g, after5, 'ROW', 0, 1, TARGETS_WITHOUT_SHAM);
  assert.equal(untouched.shamTouchesChanged, false);
  assert.equal(untouched.accepted.includes('شام'), false, 'untouched preformed «شام» never credits');

  // 2) Full-wrap net-0 slide: the engine records no slide context (and the UI
  // skips the scan entirely), so nothing is credited.
  const wrap = probe(g, after5, 'ROW', 2, 5, TARGETS_WITHOUT_SHAM);
  assert.equal(wrap.slideNull, true, 'net-0 wrap leaves no slide context');
  assert.equal(wrap.accepted.length, 0, 'net-0 wrap credits nothing');

  // 3) Already-claimed word: re-crediting is blocked.
  const claimed = probe(g, after5, 'COL', 2, 1, TARGETS_WITHOUT_SHAM, false, ['شام']);
  assert.equal(claimed.shamTouchesChanged, true);
  assert.equal(claimed.accepted.includes('شام'), false, 'already-claimed «شام» never re-credits');

  // 4) Passive scan (cascade/refill step) never auto-claims bonus words.
  const g3 = game();
  const passive = g3.json(`(() => {
    gridSize = 5; state.rows = 5; state.cols = 5; state.level = 12; state.mode = 'IDLE';
    state.targetWords = ['ابر', 'کتاب']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = []; state.hint = null;
    const after = ${JSON.stringify(after5)};
    const before = after.map(row => row.slice());
    for (let c = 0; c < 5; c++) before[2][c] = after[2][(c + 1) % 5];
    state.grid = before.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    applyCyclicShift('ROW', 2, 1);
    const slide = lastSlideContext;
    return collectNewMatches({ slide, passive: true }).map(m => m.word);
  })()`);
  assert.deepEqual(passive, [], 'passive scan never auto-claims «شام»');

  // 5) Daily Challenge: bonus words never fire; target «شام» still does.
  const dailyBonus = probe(g, after5, 'COL', 2, 1, TARGETS_WITHOUT_SHAM, true);
  assert.equal(dailyBonus.shamTouchesChanged, true);
  assert.equal(dailyBonus.accepted.includes('شام'), false, 'Daily never credits bonus «شام»');
  const dailyTarget = probe(g, after5, 'COL', 2, 1, TARGETS_WITH_SHAM, true);
  assert.ok(dailyTarget.accepted.includes('شام'), 'Daily credits target «شام»');

  // 6) Stage chest cap: once full, no further bonus words credit (targets still do).
  const g4 = game();
  const capped = g4.json(`(() => {
    gridSize = 5; state.rows = 5; state.cols = 5; state.level = 12; state.mode = 'IDLE';
    state.targetWords = ['ابر', 'کتاب']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = ['a','b','c','d','e','f','g','h','i','j','k','l','m','n','o']; state.hint = null;
    const after = ${JSON.stringify(after5)};
    const before = after.map(row => row.slice());
    for (let c = 0; c < 5; c++) before[2][c] = after[2][(c + 1) % 5];
    state.grid = before.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    applyCyclicShift('ROW', 2, 1);
    return collectNewMatches({ slide: lastSlideContext }).map(m => m.word);
  })()`);
  assert.deepEqual(capped, [], 'full chest stops bonus crediting');

  // 7) A multi-bonus slide never exceeds the remaining chest slots.
  const g5 = game();
  const slots = g5.json(`(() => {
    gridSize = 4; state.rows = 4; state.cols = 4; state.level = 12; state.mode = 'IDLE';
    state.targetWords = ['ابر', 'کتاب']; state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = ['a','b','c','d','e','f','g','h','i','j','k']; state.hint = null;
    state.grid = [['ژ','ژ','ر','ژ'],['م','ا','ژ','ژ'],['ژ','ژ','ش','ژ'],['ژ','ژ','ی','ژ']]
      .map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    applyCyclicShift('COL', 2, -1);
    return collectNewMatches({ slide: lastSlideContext }).map(m => m.word);
  })()`);
  assert.deepEqual(slots, ['شیر'], 'one remaining slot takes the longest formed word only');
});
