// Runs the actual dictionaries and page script; no browser dependencies.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { words, script } = require('./load-game.cjs');

function game() {
  let now = 100000, frames = [];
  const elements = new Map();
  const paint = new Proxy({}, { get: () => () => {} });
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      getContext: () => paint, addEventListener() {}, querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      clientWidth: 400, clientHeight: 400
    });
    return elements.get(id);
  }
  const sandbox = {
    console, innerWidth: 400, innerHeight: 800, devicePixelRatio: 1,
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [] },
    performance: { now: () => now }, addEventListener() {},
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    requestAnimationFrame: callback => frames.push(callback),
    localStorage: { getItem: () => null, setItem() {} }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  run(words);
  run(script);
  // Isolate presentation, persistence, and random refill planning. Scanning,
  // scoring, clearing, gravity, and the cascade lifecycle all stay live.
  run(`state.soundOn = false;
    globalThis.__originals = { checkLevelCompletion, planSolvableRefill };
    celebrateWord = () => {}; addDiscoveredWordPill = () => {};
    updateHUD = () => {}; saveProgress = () => {}; checkLevelCompletion = () => {}; showToast = () => {};
    fxShards = () => {}; fxSparks = () => {}; announceCascade = () => {}; SFX.landTick = () => {};
    planSolvableRefill = cells => cells.map(row => row.map(cell =>
      ({ ...cell, letter: cell.letter || 'ژ' })));`);
  return {
    run, sandbox,
    json: code => JSON.parse(JSON.stringify(run(code))),
    scan(matrix) { sandbox.testMatrix = matrix; return this.json('scanLetterMatrix(testMatrix)'); },
    frame(ms) {
      now += ms;
      const pending = frames;
      frames = [];
      pending.forEach(callback => callback(now));
    },
    get pendingFrames() { return frames.length; }
  };
}

function placement(size, axis, line, start, word) {
  const matrix = Array.from({ length: size }, () => Array(size).fill('ژ'));
  const cells = [...word].map((letter, k) => {
    const r = axis === 'ROW' ? line : start + k;
    const c = axis === 'ROW' ? size - 1 - start - k : line;
    matrix[r][c] = letter;
    return { r, c };
  });
  return { matrix, cells };
}

// Records a real player slide of one line while leaving the letters where they
// are (bonus words are only ever credited on the line the player slid).
function slideInPlace(g, axis, index) {
  g.run(`applyCyclicShift('${axis}', ${index}, -1, { passive: true });
    applyCyclicShift('${axis}', ${index}, 1);`);
}

// Tags every tile with a JSON-serializable identity marker so assertions can prove
// exact tile-object conservation (zero spawned/destroyed tiles) and true column gravity.
function tagTileIds(g) {
  g.run(`state.grid.forEach((row, r) => row.forEach((tile, c) => { if (tile) tile.__testId = r + '_' + c; }));`);
}

function snapshotTaggedGrid(g) {
  return g.json('state.grid.map((row, r) => row.map((t, c) => ({ id: t.__testId, letter: t.letter, r, c })))');
}

// Strong assertions for Candy-Crush target explosion + true column gravity + same-letter refill:
//   • exact letter multiset preserved and every tile object survives with its own letter;
//   • survivors occupy the bottom rows of their column in preserved top-to-bottom order;
//   • the exploded tiles (returning letters) occupy only the newly emptied top slots of each column.
function assertGravityConservation(before, after, clearedCoords, label = 'gravity') {
  const nRows = before.length, nCols = before[0].length;
  assert.equal(after.length, nRows, `${label}: row count unchanged`);
  const beforeById = new Map();
  before.forEach((row, r) => {
    assert.equal(row.length, nCols, `${label}: before row ${r} width`);
    row.forEach(cell => {
      assert.ok(cell && cell.id && cell.letter, `${label}: tagged tile present`);
      beforeById.set(cell.id, cell.letter);
    });
  });
  const afterIds = [];
  const afterLetters = [];
  const clearedSet = new Set(clearedCoords.map(p => `${p.r}.${p.c}`));
  const survivorIdGlobal = new Set();
  const returningIdGlobal = new Set();

  // Column-by-column survivor order (survivors never change columns; returning letters scatter across top slots)
  const survivorIdsByCol = [];
  for (let c = 0; c < nCols; c++) {
    const colSurvivors = [];
    for (let r = 0; r < nRows; r++) {
      const cell = before[r][c];
      if (clearedSet.has(`${r}.${c}`)) returningIdGlobal.add(cell.id);
      else { colSurvivors.push(cell.id); survivorIdGlobal.add(cell.id); }
    }
    survivorIdsByCol.push(colSurvivors);
  }

  for (let c = 0; c < nCols; c++) {
    const survivorIds = survivorIdsByCol[c];
    const holes = nRows - survivorIds.length;
    for (let r = 0; r < nRows; r++) {
      const tile = after[r] && after[r][c];
      assert.ok(tile && tile.id && tile.letter, `${label}: no null/empty cell at (${r},${c})`);
      assert.equal(beforeById.get(tile.id), tile.letter, `${label}: tile ${tile.id} kept its exact letter (zero letter rewrites)`);
      afterIds.push(tile.id);
      afterLetters.push(tile.letter);
      if (r < holes) {
        assert.ok(returningIdGlobal.has(tile.id) && !survivorIdGlobal.has(tile.id), `${label}: top empty slot (${r},${c}) holds a returning letter (id ${tile.id}), not a survivor`);
      } else {
        assert.equal(tile.id, survivorIds[r - holes], `${label}: survivor at (${r},${c}) dropped in its own column in preserved relative order`);
      }
    }
  }
  assert.deepEqual(afterIds.slice().sort(), Array.from(beforeById.keys()).sort(), `${label}: exact same tile objects (zero spawned/deleted)`);
  assert.deepEqual(afterLetters.slice().sort(), Array.from(beforeById.values()).sort(), `${label}: exact letter multiset conserved 100%`);
}

test('common three-letter Persian nouns are ingested (شنا once); pure verbs are absent', () => {
  const g = game();
  for (const word of ['شنا', 'نان', 'دست', 'کاه', 'ماه', 'برف']) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), true, word);
  }
  for (const word of ['رفت', 'کرد', 'داد', 'گفت', 'دید', 'آمد', 'برد', 'گشت', 'بود', 'شد']) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), false, word);
  }
  assert.equal(g.run(`BONUS_WORDS[3].filter(word => word === 'شنا').length`), 1);
});

for (const size of [3, 4, 5]) {
  for (const axis of ['ROW', 'COL']) {
    test(`${size}×${size} ${axis}: every dictionary word at every contiguous position`, () => {
      const g = game();
      const words = g.json(`Array.from(DICT_SET).filter(word => word.length <= ${size})`);
      for (const word of words) {
        for (let line = 0; line < size; line++) {
          for (let start = 0; start + word.length <= size; start++) {
            const { matrix, cells } = placement(size, axis, line, start, word);
            const match = g.scan(matrix).find(m => m.word === word &&
              JSON.stringify(m.cells) === JSON.stringify(cells));
            assert.ok(match, `${word} at line ${line}, offset ${start}`);
            assert.equal(match.length, word.length);
          }
        }
      }
    });
  }
}

test('overlapping substrings and full five-letter words are all returned', () => {
  const g = game();
  for (const axis of ['ROW', 'COL']) {
    const { matrix } = placement(5, axis, 2, 0, 'کاهوژ');
    assert.deepEqual(g.scan(matrix).map(m => m.word), ['کاهو', 'کاه', 'اهو']);
    const { matrix: full } = placement(5, axis, 2, 0, 'ابشار');
    assert.equal(g.scan(full).some(m => m.word === 'ابشار'), true);
  }
  assert.equal(g.run(`rowHasDetectableWord([...'ژوهاک'].map(letter => ({letter})), 'کاه')`), true);
});

test('scanning respects direction and gaps and never wraps around an edge', () => {
  const g = game();
  for (const axis of ['ROW', 'COL']) {
    for (const letters of ['انش', 'نژژشا', 'شژژنا', 'شژنا']) {
      const { matrix } = placement(letters.length, axis, 0, 0, letters);
      assert.equal(g.scan(matrix).some(m => m.word === 'شنا'), false);
    }
    for (const gap of ['', null]) {
      const { matrix, cells } = placement(4, axis, 0, 0, 'شژنا');
      matrix[cells[1].r][cells[1].c] = gap;
      assert.equal(g.scan(matrix).some(m => m.word === 'شنا'), false);
    }
  }
});

test('a claimed longer word cannot hide a fresh substring', () => {
  const g = game();
  g.sandbox.testMatrix = placement(4, 'ROW', 0, 0, 'کاهو').matrix;
  g.run(`gridSize = 4; state.grid = testMatrix.map((row, r) =>
    row.map((letter, c) => createTile(letter, r, c))); state.claimedWords.add('کاهو');
    state.targetWords = ['کاه', 'اهو'];`);
  assert.deepEqual(g.json('collectNewMatches().map(match => match.word)'), ['کاه', 'اهو']);
});

test('scan output is always one straight row or column — never L-shaped or diagonal', () => {
  const g = game();

  // خوشه‌ی L: «کاه» افقی در ردیف ۰ و «کوه» عمودی در ستون ۴، با خانه‌ی مشترک (۰،۴)
  const matrix = Array.from({ length: 5 }, () => Array(5).fill('ژ'));
  matrix[0][4] = 'ک'; matrix[0][3] = 'ا'; matrix[0][2] = 'ه';
  matrix[1][4] = 'و'; matrix[2][4] = 'ه';

  const matches = g.scan(matrix);
  const words = matches.map(match => match.word);
  assert.ok(words.includes('کاه'), 'horizontal word is found');
  assert.ok(words.includes('کوه'), 'vertical word is found');

  for (const match of matches) {
    const rows = new Set(match.cells.map(cell => cell.r));
    const cols = new Set(match.cells.map(cell => cell.c));
    assert.ok(rows.size === 1 || cols.size === 1, `${match.word} must lie on one line`);
    assert.equal(match.axis, rows.size === 1 ? 'ROW' : 'COL');
    assert.equal(g.run(`isStraightMatch(${JSON.stringify(match)})`), true, `${match.word} passes the audit`);
  }

  // چیدمان قطری هرگز واژه نمی‌سازد
  const diagonal = Array.from({ length: 5 }, () => Array(5).fill('ژ'));
  'کاه'.split('').forEach((letter, k) => { diagonal[k][4 - k] = letter; });
  assert.equal(g.scan(diagonal).some(match => match.word === 'کاه'), false);
});

test('an L-shaped pair resolves as straight target words and explodes their shared union once with gravity', () => {
  const g = game();
  const matrix = Array.from({ length: 5 }, () => Array(5).fill('ژ'));
  matrix[0][4] = 'ک'; matrix[0][3] = 'ا'; matrix[0][2] = 'ه';
  matrix[1][4] = 'و'; matrix[2][4] = 'ه';
  g.sandbox.testMatrix = matrix;
  g.run(`setBoardDimensions(5, 5); gridSize = 5; state.targetWords = ['کاه', 'کوه', 'باد'];
    state.foundTargets = new Set(); state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    globalThis.__gravityCalls = 0;
    const originalGravity = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => { __gravityCalls++; return originalGravity(...args); };`);
  tagTileIds(g);
  const before = snapshotTaggedGrid(g);

  const straightMatches = g.json('collectNewMatches().map(m => ({ word: m.word, axis: m.axis, straight: isStraightMatch(m) }))');
  assert.deepEqual(straightMatches.map(m => m.word).sort(), ['کاه', 'کوه'].sort(), 'both straight target words match');
  assert.ok(straightMatches.every(m => m.straight), 'every match is a straight row/column — never an L-shaped cluster');

  g.run('resolveBoardScan()');
  assert.equal(g.run(`state.mode === 'POPPING' && state.inputLocked`), true, 'burst phase locks input');
  assert.deepEqual(g.json('Array.from(state.foundTargets).sort()'), ['کاه', 'کوه'].sort(), 'both overlapping targets credited immediately');
  assert.deepEqual(g.json('state.grid.flatMap((row, r) => row.flatMap((tile, c) => tile && tile.matched ? [r + "." + c] : [])).sort()'),
    ['0.2', '0.3', '0.4', '1.4', '2.4'],
    'union of target cells bursts with the shared cell (0,4) counted exactly once');

  for (let i = 0; g.pendingFrames && i < 400; i++) g.frame(16);

  assert.equal(g.run('__gravityCalls'), 1, 'gravity + same-letter refill runs once for the whole overlapping wave');
  assert.deepEqual(g.json('Array.from(state.claimedWords).sort()'), ['کاه', 'کوه'].sort(), 'no bonus or unfound target auto-claimed');
  assert.deepEqual(g.json('Array.from(state.foundTargets).sort()'), ['کاه', 'کوه'].sort());
  assertGravityConservation(before, snapshotTaggedGrid(g), [
    { r: 0, c: 2 }, { r: 0, c: 3 }, { r: 0, c: 4 }, { r: 1, c: 4 }, { r: 2, c: 4 }
  ], 'overlapping multi-target gravity');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کاه')`), false, 'just-found «کاه» is broken after refill');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, 'just-found «کوه» is broken after refill');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

for (const size of [4, 5]) {
  for (const axis of ['ROW', 'COL']) {
    for (const start of [0, 1]) {
      test(`${size}×${size} ${axis} offset ${start}: only شنا explodes, survivors drop down and exact letters refill from top`, () => {
        const g = game();
        const { matrix, cells } = placement(size, axis, size - 1, start, 'شنا');
        const extra = axis === 'ROW'
          ? { r: size - 1, c: size - 1 - (start === 0 ? 3 : 0) }
          : { r: start === 0 ? 3 : 0, c: size - 1 };
        matrix[extra.r][extra.c] = 'ا';
        g.sandbox.testMatrix = matrix;
        g.run(`setBoardDimensions(${size}, ${size}); gridSize = ${size}; state.targetWords = ['شنا', 'کوه'];
          state.foundTargets = new Set(); state.claimedWords = new Set(); state.scoredSignatures = new Set();
          state.mode = 'IDLE'; state.inputLocked = false;
          state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
          globalThis.__gravityCalls = 0;
          const originalGravity = applyGravityAndRefill;
          applyGravityAndRefill = (...args) => { __gravityCalls++; return originalGravity(...args); };`);
        tagTileIds(g);
        const before = snapshotTaggedGrid(g);

        g.run('resolveBoardScan()');
        assert.equal(g.run(`state.mode === 'POPPING' && state.inputLocked`), true, 'phase 1 burst runs with input locked');
        const sorted = items => items.map(({r, c}) => `${r}.${c}`).sort();
        const marked = g.json('state.grid.flatMap((row, r) => row.flatMap((tile, c) => tile.matched ? [{r, c}] : []))');
        assert.deepEqual(sorted(marked), sorted(cells), 'only the straight شنا cells burst, never adjacent شنا-like extra');
        assert.equal(g.run('__gravityCalls'), 0, 'gravity has not run during the burst phase itself');

        for (let i = 0; i < 50; i++) g.frame(16);   // beyond TARGET_BURST_MS (740ms): phase 1 finishes, gravity phase begins
        assert.ok(g.run('__gravityCalls >= 1') || g.run('state.mode') === 'IDLE');
        for (let i = 0; g.pendingFrames && i < 200; i++) g.frame(16);
        assert.equal(g.pendingFrames, 0, 'all cascade animation frames settle cleanly');
        assert.equal(g.run(`state.mode === 'IDLE' && !state.inputLocked`), true, 'input unlocked after gravity settle');
        assert.equal(g.run('__gravityCalls'), 1, 'exactly one gravity + same-letter refill step runs');
        assert.equal(g.run('state.grid.every((row, r) => row.every((tile, c) => tile && tile.letter && tile.r === r && tile.c === c && !tile.matched && !tile.locked))'), true,
          'board is full, coordinates consistent, no tile left matched or locked');

        assertGravityConservation(before, snapshotTaggedGrid(g), cells, `${size}×${size} ${axis} offset ${start}`);
        assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'شنا')`), false, 'found «شنا» is no longer formed on board');
        assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, 'unfound target «کوه» is not passively preformed');
        assert.deepEqual(g.json('Array.from(state.claimedWords)'), ['شنا']);
        assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['شنا']);
        assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus word fabricated by refill');
      });
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// دیکشنری سراسری: هر واژه‌ی روزمره‌ی بانک، در هر مرحله‌ای شناسایی می‌شود و
// قلک را پر می‌کند — حتی اگر واژه‌ی هدف همان مرحله نباشد.
// ─────────────────────────────────────────────────────────────────────────────

test('the expanded bonus bank accounts for unique normalized entries and retains everyday anchors', () => {
  const g = game();
  const bank = g.json(`({ total: WORD_BANK_SIZE, accepted: Array.from(DICT_SET),
    words: [3, 4, 5].flatMap(len => BONUS_WORDS[len].map(normalizeWord)) })`);
  assert.equal(bank.total, bank.words.length, 'reported size equals the exported bank');
  assert.equal(new Set(bank.words).size, bank.total, 'no normalized duplicates');
  assert.deepEqual(bank.accepted.slice().sort(), bank.words.slice().sort(),
    'scanner dictionary contains exactly the exported bank');
  // Structural quality checks do not certify the requested 3,200+ bonus volume.

  const everyday = [
    'فندک', 'آچار', 'چکمه', 'گیره', 'سینی', 'کارت', 'دکمه', 'قفسه',
    'هاون', 'آبکش', 'صافی', 'رنده', 'کوله', 'پریز', 'نرده',
    'کارد', 'گوشی', 'چراغ', 'کلید', 'حوله', 'شانه'
  ];
  for (const word of everyday) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), true, `${word} must be in the dictionary`);
  }

  // Familiar anchor words called out by the Amirza-grade audit must survive.
  for (const word of ['ماه', 'برف', 'کتاب', 'درخت', 'باران', 'سنگ', 'نان', 'شیر', 'خواب', 'براق', 'غلط', 'کاه']) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), true, `${word} must remain in the dictionary`);
  }
});

test('purged obscure, archaic and dialect words (لای and friends) are rejected by the dictionary', () => {
  const g = game();
  const purged = [
    'لای', 'شفق', 'مور', 'ایل', 'باج', 'اذن', 'اجل', 'بدل', 'تهی', 'جرس', 'چکه', 'چله',
    'سار', 'شرف', 'قیر', 'گرز', 'حجت', 'زجر', 'غرض', 'لگن', 'نیش', 'نود', 'شصت', 'قوا',
    'مزد', 'ملی', 'خفتن', 'چریدن', 'گزیدن', 'مکیدن', 'رهیدن', 'تاختن', 'هیمه', 'گدار',
    'لگام', 'نیام', 'خلسه', 'برزخ', 'بلغم', 'بلیغ', 'تجسس', 'جلوس', 'حمال', 'خازن',
    'دیبا', 'رکوع', 'سریر', 'شکوک', 'ضمیر', 'طالع', 'عنبر', 'عیار', 'غلام', 'فهیم',
    'قاصد', 'قبیل', 'مبین', 'متین', 'کلام', 'نغمه', 'ادعا', 'اساس', 'باعث', 'حدود',
    'خطاب', 'سهام', 'صرفه', 'وعده', 'واحد', 'تفکر', 'ترحم', 'تکبر', 'توبه', 'تضاد',
    'جدال', 'مکتب', 'واجب', 'حسرت', 'جناب', 'جمعی', 'حدیث', 'خنثی', 'علنی', 'فارغ',
    'فلات', 'کروی', 'مسلح', 'ملاک', 'نهضت', 'وصیت', 'وقوع', 'آوازه', 'ارباب', 'اعماق',
    'اقامت', 'بنیان', 'تظاهر', 'تحقیر', 'تشویش', 'حواله', 'احشام', 'احضار', 'اعجاز',
    'لازمه', 'متمدن', 'منافق', 'مقتدر', 'بدرقه', 'بسنده', 'بشارت', 'تاختن', 'تفاهم',
    'تواضع', 'توالی', 'جارچی', 'حضانت', 'خفقان', 'دزدکی', 'رهگذر', 'زراعت', 'ستایش',
    'شفاعت', 'شیفته', 'صیانت', 'ضیافت', 'طریقت', 'عزیمت', 'غنیمت', 'فراست', 'قناعت',
    'لبریز', 'لفافه', 'مصالح', 'مندرس', 'موعظه', 'نزاکت', 'هشیار', 'وجاهت', 'پیکره',
    'چارقد', 'چنبره', 'کیمیا', 'گزافه', 'گشوده', 'یکدلی'
  ];
  for (const word of purged) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), false, `${word} must stay purged`);
  }
  // None of the purged words may sneak back through the build pipeline either.
  const blocklist = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', 'tools', 'wordbank', 'blocklist.txt'), 'utf8');
  const blocked = new Set(blocklist.replace(/#.*$/gm, '').split(/\s+/).filter(Boolean));
  for (const word of ['لای', 'شفق', 'خفتن', 'چریدن', 'هیمه', 'کلام', 'اعماق', 'چارقد', 'یکدلی']) {
    assert.equal(blocked.has(word), true, `${word} must stay in tools/wordbank/blocklist.txt`);
  }
});

test('everyday four-letter bonus words are detected on any stage and fill the piggy bank', () => {
  const everyday = ['فندک', 'آچار', 'چکمه', 'سینی', 'دکمه'];

  // مرحله‌های ۳۰/۴۵ (تخته‌ی ۴×۴) و ۸۰/۱۰۰ (تخته‌ی ۵×۵)
  for (const stage of [30, 45, 80, 100]) {
    // واژه‌های هدفِ تخته‌ی ثابت ممکن است هر واژه‌ی روزمره‌ای باشند؛ پس از میان
    // واژه‌های نمونه فقط آن‌هایی را برمی‌گزینیم که در این مرحله هدف نیستند.
    const probe = game();
    probe.run('buildObjectiveSlots = () => {}; resizeCanvas = () => {};');
    probe.run(`loadLevel(${stage})`);
    const stageTargets = probe.json('state.targetWords');
    const stageWords = everyday.filter(word => !stageTargets.includes(probe.run(`normalizeWord('${word}')`)));
    assert.ok(stageWords.length >= 3, `level ${stage} leaves everyday bonus words outside its target set`);
    for (const word of stageWords) {
      for (const axis of ['ROW', 'COL']) {
        const g = game();
        // کارت هدف/رندر بیرون از دامنه‌ی این آزمون است؛ فقط وضعیت مرحله لازم است.
        g.run('buildObjectiveSlots = () => {}; resizeCanvas = () => {};');
        g.run(`loadLevel(${stage})`);

        const size = g.run('gridSize');
        assert.ok(size >= word.length, `${size}×${size} board can hold ${word}`);

        // واژه‌ی هدف این مرحله نیست ⇒ باید «واژه اضافه» شمرده شود
        assert.equal(g.run(`state.targetWords.includes(normalizeWord('${word}'))`), false,
          `${word} must not be a stage target in level ${stage}`);

        // تخته همیشه حروف نرمال‌شده دارد (آ→ا، حذف نیم‌فاصله)
        const letters = g.run(`normalizeWord('${word}')`);
        const { matrix } = placement(size, axis, 1, 0, letters);
        g.sandbox.testMatrix = matrix;
        g.run(`state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
          state.foundTargets = new Set();
          state.claimedWords = new Set();
          state.scoredSignatures = new Set();
          state.stageBonusWords = [];
          state.piggyCount = 0;`);

        // اسکن تخته واژه را روی ردیف/ستون پیدا می‌کند
        assert.ok(g.scan(matrix).some(match => match.word === letters),
          `${word} is detected on a ${axis} in level ${stage}`);

        // اجرای واقعی چرخه: شکستن کاشی‌ها + پر شدن قلک
        slideInPlace(g, axis, 1);
        g.run('resolveBoardScan()');

        assert.equal(g.run('state.piggyCount'), 1,
          `${word} on level ${stage} (${axis}) must add exactly one piggy step`);
        assert.deepEqual(g.json('state.stageBonusWords'), [g.run(`normalizeWord('${word}')`)],
          `${word} must be recorded as a bonus word, not a target`);
        assert.equal(g.run('state.foundTargets.size'), 0,
          `${word} must not count toward the stage targets`);
        assert.ok(g.run('state.levelScore') > 0, 'bonus word still scores');

        // قفل یکتایی: همان واژه دوباره قلک را پر نمی‌کند
        // (واژه‌های تازه‌ای که پس از پر شدن تخته ساخته می‌شوند حساب جدا دارند)
        g.run('resolveBoardScan()');
        assert.equal(g.run(`state.stageBonusWords.filter(key => key === '${letters}').length`), 1,
          `${word} is only banked once per stage`);
      }
    }
  }
});

test('bonus words hold with a distinct emerald-gold glow, pulse in place and settle cleanly', () => {
  const g = game();
  const word = 'ابر';
  const N = 4;
  const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
  [...word].forEach((letter, k) => { matrix[1][N - 1 - k] = letter; });
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['کوه'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {}; state.piggyCount = 0;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    globalThis.__bonusTilesBefore = state.grid.map(row => row.slice());
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);
  slideInPlace(g, 'ROW', 1);

  assert.ok(g.run('BONUS_MATCH_LOCK_MS >= 620 && BONUS_MATCH_LOCK_MS <= 680'),
    'bonus emerald pulse stays in the 620–680ms (~650ms) window');

  g.run('resolveBoardScan()');
  assert.equal(g.run('state.mode'), 'POPPING');
  assert.equal(g.run('state.inputLocked'), true);
  const bonusTiles = g.json(`state.grid.flatMap((row, r) => row.flatMap((tile, c) =>
    tile && tile.bonusMatch ? [{ r, c, locked: tile.locked, shimmer: tile.bonusShimmer }] : []))`);
  assert.equal(bonusTiles.length, 3, 'all three bonus tiles carry the bonus glow flag');
  assert.equal(bonusTiles.every(tile => tile.locked), true);

  for (let i = 0; i < 20; i++) g.frame(16);   // ~300ms into the 650ms emerald hold
  assert.equal(g.run('state.mode'), 'POPPING');
  assert.equal(g.run('state.grid.flat().filter(tile => tile && tile.bonusMatch).length'), 3,
    'bonus tiles stay highlighted during the readable hold');
  assert.equal(g.run('state.grid.flat().filter(tile => tile && tile.bonusMatch).every(tile => tile.bonusShimmer > 0)'),
    true, 'bonus shimmer is active mid-hold');
  assert.equal(g.run('state.claimedWords.has("ابر")'), true, 'bonus word is claimed immediately');

  for (let i = 0; i < 23; i++) g.frame(16);   // ~670ms total: 650ms hold completes, golden in-place pulse begins
  assert.equal(g.run('state.mode'), 'POPPING');
  assert.equal(g.run('state.grid.flat().filter(tile => tile && tile.bonusMatch).length'), 3,
    'bonus tiles keep glowing through the pulse (no shatter/removal)');
  for (let i = 0; i < 25; i++) g.frame(16);   // 320ms pulse completes
  assert.equal(g.run('state.grid.flat().filter(tile => tile && tile.bonusMatch).length'), 0,
    'bonus glow flags clear when the pulse finishes');
  assert.equal(g.run('state.piggyCount'), 1, 'bonus word fills the piggy bank');

  settleAllFrames(g);
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('state.grid.every((row, r) => row.every((tile, c) => tile === __bonusTilesBefore[r][c] && tile.letter === testMatrix[r][c] && tile.r === r && tile.c === c))'), true,
    'the exact same tiles stay on the board at their original coordinates (nothing removed or refilled)');
  assert.equal(g.run('state.grid.flat().every(tile => !tile.bonusMatch && !tile.bonusShimmer && !tile.matched && !tile.locked)'), true,
    'no glow or lock flags remain after settling');
});

// ─────────────────────────────────────────────────────────────────────────────
// ضدآبشار شانسی: واژه‌ی خزانه فقط روی خط(های) تحت تأثیر لغزش مستقیم بازیکن
// ثبت می‌شود؛ خطوط دست‌نخورده و گام‌های غیرفعال (گرانش/پر شدن) هرگز
// واژه‌ی خزانه را خودکار نمی‌سوزانند.
// ─────────────────────────────────────────────────────────────────────────────

test('a direct slide only credits bonus words on affected lines — an untouched preformed bonus word stays unclaimed', () => {
  const g = game();
  // ردیف ۱ با یک لغزش به راست، ستون ۰ را «ک و ه» می‌کند (واژه‌ی هدف «کوه»).
  // ردیف ۳ از قبل «ابر» را دارد ولی لغزش به آن دست نمی‌زند.
  const matrix = [
    ['ک', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'و'],
    ['ه', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ر', 'ب', 'ا']
  ];
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['کوه'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = []; state.piggyCount = 0;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));`);

  assert.equal(g.scan(matrix).some(m => m.word === 'ابر'), true, 'bonus word «ابر» is really on the untouched row');
  assert.deepEqual(g.json('collectNewMatches({ passive: true }).map(m => m.word)'), [],
    'passive scan never accepts an unclaimed bonus word');

  g.run('applyCyclicShift("ROW", 1, 1); resolveBoardScan(false);');
  settleAllFrames(g);

  assert.equal(g.run(`state.foundTargets.has('کوه')`), true, 'the target formed on the slid row is solved');
  assert.equal(g.run(`state.claimedWords.has('کوه')`), true);
  assert.equal(g.run(`state.claimedWords.has('ابر')`), false, 'the untouched bonus word is never claimed by this slide');
  assert.equal(g.run('state.piggyCount'), 0, 'piggy bank stays untouched');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus word recorded');
  assert.equal(g.run('state.mode'), 'IDLE');
});

test('a bonus word on an orthogonal line through a changed intersection cell is credited by the slide', () => {
  const g = game();
  // ردیف ۱ با یک لغزش به راست، خانه‌ی تقاطع (۱،۰) را «ا» می‌کند و ستون ۰
  // را عمودی «ن ا ن» (واژه‌ی خزانه‌ی «نان») می‌سازد؛ با قواعد تازه همین خزانه ثبت می‌شود.
  const matrix = [
    ['ن', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ا'],
    ['ن', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ژ']
  ];
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['کوه']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));`);
  g.run('applyCyclicShift("ROW", 1, 1); resolveBoardScan(false);');
  settleAllFrames(g);
  assert.equal(g.scan(g.json('boardLetterMatrix()')).some(m => m.word === 'نان'), true, '«نان» really formed in column 0');
  assert.equal(g.run(`state.claimedWords.has('نان')`), true, 'a crossing bonus touching a moved cell is credited');
  assert.deepEqual(g.json('state.stageBonusWords'), ['نان']);
  assert.equal(g.run('state.piggyCount'), 1);
  assert.equal(g.run('state.levelScore'), 90, 'bonus word keeps flat base points without combo');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.mode'), 'IDLE');
  // Anti-exploit: the now-persistent crossing word never re-credits or duplicates
  assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [], 'settled persistent bonus never re-triggers');
});

test('a target explosion and gravity refill never run a passive bonus scan or re-credit words', () => {
  const g = game();
  // «کوه» افقی در ردیف آخر آماده است؛ پس از منفجرشدن، کاشی‌ها سقوط می‌کنند و همان حروف از بالا برمی‌گردند.
  // نباید هیچ اسکن غیرفعالی واژه‌ی خزانه یا هدف تازه‌ای را خودکار ثبت کند.
  const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
  'کوه'.split('').forEach((ch, k) => { matrix[3][3 - k] = ch; });
  g.sandbox.testMatrix = matrix;
  g.run(`setBoardDimensions(4, 4); gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['کوه', 'باد'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = []; state.piggyCount = 0;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    globalThis.__scoredClaims = [];
    globalThis.__gravityCalls = 0;
    const __origGravity = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => { __gravityCalls++; return __origGravity(...args); };
    const __origScore = scoreMatch;
    scoreMatch = function (match, depth) {
      const info = __origScore(match, depth);
      if (info) globalThis.__scoredClaims.push({ word: match.word, target: !!info.isTargetWord, depth });
      return info;
    };`);
  tagTileIds(g);
  const before = snapshotTaggedGrid(g);

  g.run('resolveBoardScan();');
  settleAllFrames(g);

  assert.deepEqual(g.json('__scoredClaims'), [{ word: 'کوه', target: true, depth: 0 }], 'only the direct target claim is scored, once');
  assert.equal(g.run('__gravityCalls'), 1, 'gravity + refill ran once after target explosion');
  assert.equal(g.run('state.piggyCount'), 0, 'no passive bonus word fills the piggy bank');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus word is recorded by refill');
  assert.equal(g.run(`state.claimedWords.has('نان')`), false, 'no bonus word is ever claimed');
  assert.equal(g.run('state.claimedWords.size'), 1, 'only «کوه» is in claimedWords');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assertGravityConservation(before, snapshotTaggedGrid(g), [{ r: 3, c: 1 }, { r: 3, c: 2 }, { r: 3, c: 3 }], 'bottom-row target explosion');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, 'found «کوه» no longer sits on board');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'باد')`), false, 'remaining target «باد» is not passively formed');
  assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [], 'settled post-refill board awards nothing passively');

  g.run('resolveBoardScan();');
  settleAllFrames(g);
  assert.deepEqual(g.json('__scoredClaims').map(c => c.word), ['کوه'], 're-scanning awards no duplicate credit');
  assert.equal(g.run('__gravityCalls'), 1, 're-scanning an already-settled quiet board never re-triggers gravity');
});

test('passive chain scan (resolveBoardScan(true)) never auto-claims bonus words', () => {
  const g = game();
  const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
  'ابر'.split('').forEach((ch, k) => { matrix[2][3 - k] = ch; });
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.mode = 'IDLE'; state.inputLocked = false;
    state.targetWords = ['کوه']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));`);
  g.run('resolveBoardScan(true);');
  settleAllFrames(g);
  assert.equal(g.run('state.piggyCount'), 0);
  assert.deepEqual(g.json('state.stageBonusWords'), []);
  assert.equal(g.run(`state.claimedWords.size`), 0);
  assert.equal(g.run('state.mode'), 'IDLE');
});

test('anti-trap filler avoids completing a three-letter word next to existing letters', () => {
  const g = game();
  // ردیف راست‌به‌چپ: «ک» + خانه‌ی خالی + «ه» ⇒ حرف «ا» واژه‌ی «کاه» را می‌سازد.
  const picked = g.run(`(() => {
    const cells = [[{ letter: 'ه' }, null, { letter: 'ک' }]];
    return pickCleanFillerLetter(() => 0, ['ه', 'ک'], [], { cells, r: 0, c: 1 });
  })()`);
  assert.notEqual(picked, 'ا', 'the trap letter that would form «کاه» is avoided');
  assert.equal(typeof picked, 'string');
  assert.equal(picked.length, 1);
});

// ─────────────────────────────────────────────────────────────────────────────
// کشف حرف (۴۰ سکه): آشکارسازی ۱ تا ۲ حرف راهنما در سینی هدف — بدون حل
// خودکار واژه، بدون امتیاز/شکستن/پر شدن تخته و بدون پیروزی مرحله.
// ─────────────────────────────────────────────────────────────────────────────

test('کشف حرف reveals one clue letter for a 3-letter target without solving, scoring, clearing, or winning', () => {
  const g = game();
  const word = 'ابر';
  const N = 4;
  const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
  [...word].forEach((letter, k) => { matrix[1][N - 1 - k] = letter; });
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['ابر'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {};
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;
    let scanCalls = 0;
    const realScan = resolveBoardScan;
    resolveBoardScan = (...args) => { scanCalls++; return realScan(...args); };
    let refillCalls = 0;
    const realGravity = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => { refillCalls++; return realGravity(...args); };
    let scoreCalls = 0;
    const realScore = scoreMatch;
    scoreMatch = (...args) => { scoreCalls++; return realScore(...args); };
    globalThis.__counts = () => ({ scanCalls, refillCalls, scoreCalls });`);
  const beforeGrid = g.json('state.grid.map(row => row.map(t => t.letter))');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 60, 'exactly 40 coins are deducted in one tap');
  assert.equal(g.run('state.mode'), 'IDLE', 'board stays idle');
  assert.equal(g.run('state.inputLocked'), false, 'board input stays unlocked');
  assert.equal(g.run('state.foundTargets.size'), 0, 'the target word is not marked found');
  assert.equal(g.run('state.claimedWords.size'), 0, 'the word is not claimed');
  assert.equal(g.run('state.levelScore'), 0, 'no score is awarded');
  assert.equal(g.run('state.level'), 12, 'stage does not advance');
  assert.equal(g.run('pendingVictory'), null, 'no victory is triggered');
  assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), beforeGrid,
    'board tiles are untouched');
  assert.deepEqual(g.json('__counts()'), { scanCalls: 0, refillCalls: 0, scoreCalls: 0 },
    'no scan, refill, or scoreMatch runs');
  const firstClues = g.json('state.revealedClues["ابر"]');
  assert.equal(firstClues.length, 1, 'a 3-letter word reveals exactly one clue letter per tap');
  assert.ok(firstClues[0] >= 0 && firstClues[0] < word.length);
  assert.ok(firstClues.length < word.length, 'at least one letter stays hidden');

  // Second tap reveals the second (and final) clue letter; one letter still stays hidden.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 20);
  const secondClues = g.json('state.revealedClues["ابر"]');
  assert.equal(secondClues.length, 2, '3-letter word caps at two revealed clue letters');
  assert.equal(new Set(secondClues).size, 2, 'revealed indices are unique');
  assert.ok(secondClues.length < word.length, 'one letter always remains hidden');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);
  assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), beforeGrid);

  // Third tap: no revealable clue slots left ⇒ friendly toast, no coin deduction.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 20, 'exhausted clues never charge coins');
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2);
  const toasts = g.run('window.__toasts');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, 'همه‌ی حروف راهنمای این مرحله باز شده‌اند');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('pendingVictory'), null);
});

test('کشف حرف reveals two clue letters for 4- and 5-letter targets and always leaves at least one hidden', () => {
  for (const word of ['درخت', 'باران']) {
    const g = game();
    const N = word.length === 5 ? 5 : 4;
    const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
    g.sandbox.testMatrix = matrix;
    g.run(`gridSize = ${N};
      state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
      state.coins = 200; state.levelScore = 0; state.freeReveals = 0;
      state.targetWords = ['${word}'];
      state.foundTargets = new Set(); state.claimedWords = new Set();
      state.scoredSignatures = new Set(); state.stageBonusWords = [];
      state.revealedClues = {};
      state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
      window.__toasts = [];
      showToast = (msg, type) => window.__toasts.push({ msg, type });
      fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
      SFX.victoryFanfare = () => {};
      checkLevelCompletion = __originals.checkLevelCompletion;
      scheduleVictoryFinale = () => {};
      pulseStageClearCard = () => {};
      pendingVictory = null;`);
    const beforeGrid = g.json('state.grid.map(row => row.map(t => t.letter))');

    g.run('triggerRevealWord()');
    assert.equal(g.run('state.coins'), 160, `${word}: 40 coins deducted`);
    const first = g.json(`state.revealedClues['${word}']`);
    assert.equal(first.length, 2, `${word}: first tap reveals two clue letters`);
    assert.ok(first.length < word.length, `${word}: at least one letter stays hidden`);
    assert.equal(g.run('state.foundTargets.size'), 0, `${word}: not marked found`);
    assert.equal(g.run('state.levelScore'), 0, `${word}: no score`);
    assert.equal(g.run('state.mode'), 'IDLE');
    assert.equal(g.run('pendingVictory'), null);
    assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), beforeGrid);

    g.run('triggerRevealWord()');
    assert.equal(g.run('state.coins'), 120);
    const second = g.json(`state.revealedClues['${word}']`);
    assert.equal(second.length, word.length - 1, `${word}: caps at word.length - 1 revealed letters`);
    assert.equal(new Set(second).size, second.length, `${word}: unique indices`);
    second.forEach(idx => assert.ok(Number.isInteger(idx) && idx >= 0 && idx < word.length));
    assert.ok(second.length < word.length, `${word}: at least one letter remains hidden`);
    assert.equal(g.run('state.foundTargets.size'), 0);
    assert.equal(g.run('state.levelScore'), 0);
    assert.equal(g.run('pendingVictory'), null);

    g.run('triggerRevealWord()');
    assert.equal(g.run('state.coins'), 120, `${word}: no charge when no clue slots remain`);
    assert.equal(g.run(`state.revealedClues['${word}'].length`), word.length - 1);
    const toasts = g.run('window.__toasts');
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].msg, 'همه‌ی حروف راهنمای این مرحله باز شده‌اند');
  }
});

test('کشف حرف distributes clues round-robin across unfound target words and wraps to Pass 2', () => {
  const g = game();
  const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 200; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['ابر', 'درخت'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {};
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);

  // Pass 1: each unfound word gets its first clue before any word gets a second.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 160);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1);
  assert.equal(g.run('state.revealedClues["درخت"]'), undefined, 'second word waits for its Pass 1 turn');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 120);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1, 'first word is not piled on while the second has zero clues');
  assert.equal(g.run('state.revealedClues["درخت"].length'), 2, 'second unfound target word receives its first clues');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);

  // Pass 2 wraps back to the first word (fewest passes), then finishes the second.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 80);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2, 'first word receives its Pass 2 reveal');
  assert.equal(g.run('state.revealedClues["درخت"].length'), 2);
  assert.ok(g.run('state.revealedClues["ابر"].length < "ابر".length'), 'one letter always remains hidden');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 40);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 3, 'second word finishes its Pass 2 reveal');
  assert.ok(g.run('state.revealedClues["درخت"].length < "درخت".length'), 'one letter always remains hidden');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 40, 'no charge once every target word has no revealable slots');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);
  const toasts = g.run('window.__toasts');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, 'همه‌ی حروف راهنمای این مرحله باز شده‌اند');
});

test('کشف حرف spreads three unfound target words across Pass 1 and wraps cleanly into Pass 2', () => {
  const g = game();
  const matrix = Array.from({ length: 5 }, () => Array(5).fill('ژ'));
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 5;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 300; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['درخت', 'ابر', 'باران'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {};
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);

  const clueCounts = () => g.json(`state.targetWords.map(word => (state.revealedClues[word] || []).length)`);

  // Pass 1: Word 1 → Word 2 → Word 3, one word per tap.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 260);
  assert.deepEqual(clueCounts(), [2, 0, 0], 'tap 1 reveals only in Word 1');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 220);
  assert.deepEqual(clueCounts(), [2, 1, 0], 'tap 2 skips Word 1 and reveals in Word 2');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 180);
  assert.deepEqual(clueCounts(), [2, 1, 2], 'tap 3 skips Word 1 and Word 2 and reveals in Word 3');

  // Pass 2: wraps back to Word 1, then Word 2, then Word 3.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 140);
  assert.deepEqual(clueCounts(), [3, 1, 2], 'tap 4 wraps to Pass 2 on Word 1');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 100);
  assert.deepEqual(clueCounts(), [3, 2, 2], 'tap 5 gives Word 2 its Pass 2 reveal');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 60);
  assert.deepEqual(clueCounts(), [3, 2, 4], 'tap 6 gives Word 3 its Pass 2 reveal');

  // Never auto-solve: every word keeps at least one hidden letter.
  const words = g.json('state.targetWords');
  const counts = clueCounts();
  words.forEach((word, i) => {
    assert.ok(counts[i] > 0 && counts[i] < word.length, `${word}: ${counts[i]} of ${word.length} letters revealed`);
  });
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);

  // No eligible words remain ⇒ friendly toast and no charge.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 60, 'exhausted clues never charge coins');
  const toasts = g.run('window.__toasts');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, 'همه‌ی حروف راهنمای این مرحله باز شده‌اند');
});

test('کشف حرف prefers the fewest reveal passes and never repeats the same word twice in a row', () => {
  const g = game();
  const matrix = Array.from({ length: 5 }, () => Array(5).fill('ژ'));
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 5;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 200; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['درخت', 'ابر', 'باران'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = { 'باران': [0, 1, 2], 'درخت': [0, 1], 'ابر': [0] };
    state.lastRevealedClueWord = 'ابر';
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);

  // باران has already had two passes; درخت and ابر have one each.
  // ابر was just revealed, so the next tap must skip it and pick درخت (fewest passes).
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 160);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 3, 'fewest-pass word gets the reveal');
  assert.equal(g.run('state.revealedClues["ابر"].length'), 1, 'last revealed word is skipped while another eligible word exists');
  assert.equal(g.run('state.revealedClues["باران"].length'), 3, 'two-pass word waits for one-pass words');

  // Next tap: ابر (one pass) is now the only one-pass word left.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 120);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2, 'remaining one-pass word gets its second pass');
  assert.equal(g.run('state.revealedClues["باران"].length'), 3);

  // Next tap: باران finishes its second pass.
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 80);
  assert.equal(g.run('state.revealedClues["باران"].length'), 4);
  assert.ok(g.run('state.revealedClues["باران"].length < "باران".length'), 'one letter always remains hidden');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 80, 'exhausted clues never charge coins');
  const toasts = g.run('window.__toasts');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, 'همه‌ی حروف راهنمای این مرحله باز شده‌اند');
});

test('finding a word manually after clue reveals works normally and transitions it to found', () => {
  const g = game();
  const word = 'ابر';
  const N = 4;
  const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
  [...word].forEach((letter, k) => { matrix[1][N - 1 - k] = letter; });
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['ابر']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.revealedClues = {};
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    pendingVictory = null;`);

  g.run('triggerRevealWord()');
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 20);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2);
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('pendingVictory'), null, 'revealing clues never wins the stage');

  // Player now forms the word on the board and slides: the normal scan finds it.
  g.run('resolveBoardScan()');
  g.frame(760);   // ضربه ۱ — قفل و نمایش
  g.frame(330);   // ضربه ۲ — متلاشی شدن
  for (let i = 0; g.pendingFrames && i < 200; i++) g.frame(16);

  assert.deepEqual(g.json('Array.from(state.foundTargets)'), [word], 'manual find marks the word found');
  assert.ok(g.run('state.levelScore') > 0, 'manual find scores normally');
  assert.equal(g.run('state.revealedClues["ابر"]'), undefined, 'clue entry is cleared once the word is found');
  assert.equal(g.run('state.mode'), 'VICTORY_WAIT');
  assert.equal(g.run('state.level'), 13, 'normal stage victory advances the level');
  assert.equal(g.run('state.coins'), 20 + 18, 'normal stage reward is paid after the clue spend');
  assert.deepEqual(g.json('pendingVictory'), {
    level: 12,
    reward: 18,
    vipBoost: false,   // بدون اشتراک زرّین، پاداش دقیقاً همان عدد پایه است
    isMilestone: false,
    solved: 1,
    total: 1,
    bonus: 0,
    score: g.run('state.levelScore')
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// پیشرفت کمپین: منحنی ۱۰۰ مرحله‌ای ۲×۳ → ۳×۳ → ۳×۴ → ۴×۴ (از ۶۰) → ۴×۵ → ۵×۵
// ─────────────────────────────────────────────────────────────────────────────

// [first, last, 'rows×cols', target lengths, 'min max'] — written out independently of js/state.js
const CURVE = [
  // Chapter 1 (L1–L20): ultra-slow 2×3 → 3×3 waves with curated 2/3/4-word counts.
  [1, 1, '2x3', '33', '11'],
  [2, 5, '2x3', '33', '11'], [6, 6, '2x3', '333', '11'],
  [7, 7, '2x3', '33', '11'], [8, 8, '2x3', '333', '11'],
  [9, 9, '3x3', '33', '11'], [10, 12, '3x3', '333', '11'],
  [13, 13, '3x3', '33', '11'], [14, 15, '3x3', '333', '11'],
  [16, 16, '3x3', '3333', '11'], [17, 17, '3x3', '333', '11'],
  [18, 18, '3x3', '3333', '11'], [19, 19, '3x3', '333', '11'],
  [20, 20, '3x3', '3333', '11'],
  // Chapter 2 (L21–L50): ultra-slow wave-paced 3×3 → 3×4 curve with breathers
  // at L29/L34/L42/L49, zero 6-word stages and zero 5-letter words.
  [21, 21, '3x3', '333', '11'],
  [22, 22, '3x3', '3333', '11'], [23, 23, '3x3', '333', '11'],
  [24, 24, '3x3', '3333', '11'], [25, 25, '3x3', '3333', '11'],
  [26, 26, '3x4', '333', '11'], [27, 27, '3x4', '3333', '11'],
  [28, 28, '3x4', '334', '11'], [29, 29, '3x3', '333', '11'],
  [30, 30, '3x4', '3334', '11'],
  [31, 31, '3x4', '3334', '12'], [32, 32, '3x4', '3344', '12'],
  [33, 33, '3x4', '344', '12'], [34, 34, '3x3', '333', '12'],
  [35, 35, '3x4', '3344', '12'], [36, 36, '3x4', '3334', '12'],
  [37, 37, '3x4', '3344', '12'], [38, 38, '3x4', '344', '12'],
  [39, 39, '3x4', '33334', '12'], [40, 40, '3x4', '3344', '12'],
  [41, 41, '3x4', '3444', '12'], [42, 42, '3x4', '334', '12'],
  [43, 43, '3x4', '33344', '12'], [44, 44, '3x4', '3344', '12'],
  [45, 45, '3x4', '33344', '12'], [46, 46, '3x4', '3444', '12'],
  [47, 47, '3x4', '33444', '12'], [48, 48, '3x4', '4444', '12'],
  [49, 49, '3x4', '3344', '12'], [50, 50, '3x4', '34444', '12'],
  // Chapter 3 (L51–L100): ultra-slow wave-paced 3×4 → 4×4 → 4×5 → 5×5 curve;
  // every grid/count/5-letter debut sits on its own stage with frequent breathers.
  [51, 51, '3x4', '3344', '12'],
  [52, 52, '3x4', '33444', '12'],
  [53, 53, '3x4', '34444', '12'],
  [54, 54, '3x4', '3444', '12'],
  [55, 55, '3x4', '34444', '12'],
  [56, 56, '3x4', '333444', '12'],
  [57, 57, '3x4', '33444', '12'],
  [58, 58, '3x4', '334444', '12'],
  [59, 59, '3x4', '44444', '12'],
  [60, 60, '4x4', '3344', '11'],
  [61, 61, '4x4', '33444', '12'],
  [62, 62, '4x4', '34444', '12'],
  [63, 63, '3x4', '3344', '12'],
  [64, 64, '4x4', '34444', '12'],
  [65, 65, '4x4', '334444', '12'],
  [66, 66, '4x4', '34444', '12'],
  [67, 67, '4x4', '344444', '12'],
  [68, 68, '4x4', '44444', '12'],
  [69, 69, '3x4', '3444', '12'],
  [70, 70, '4x4', '344444', '12'],
  [71, 71, '4x4', '34444', '12'],
  [72, 72, '4x4', '444444', '12'],
  [73, 73, '4x4', '33444', '12'],
  [74, 74, '4x4', '344444', '12'],
  [75, 75, '4x5', '33444', '11'],
  [76, 76, '4x5', '34444', '12'],
  [77, 77, '4x5', '3445', '11'],
  [78, 78, '4x4', '33444', '12'],
  [79, 79, '4x5', '33445', '12'],
  [80, 80, '4x5', '334445', '12'],
  [81, 81, '4x5', '34445', '12'],
  [82, 82, '4x5', '34455', '12'],
  [83, 83, '4x4', '34444', '12'],
  [84, 84, '4x5', '334455', '12'],
  [85, 85, '4x5', '344455', '12'],
  [86, 86, '4x5', '44445', '22'],
  [87, 87, '4x5', '3334445', '22'],
  [88, 88, '4x5', '34445', '22'],
  [89, 89, '4x5', '344455', '12'],
  [90, 90, '4x5', '444455', '12'],
  [91, 91, '4x5', '34455', '12'],
  [92, 92, '4x5', '344455', '12'],
  [93, 93, '5x5', '34445', '12'],
  [94, 94, '5x5', '344455', '12'],
  [95, 95, '5x5', '444455', '12'],
  [96, 96, '4x5', '34445', '12'],
  [97, 97, '5x5', '344555', '22'],
  [98, 98, '5x5', '3344455', '22'],
  [99, 99, '5x5', '34445', '12'],
  [100, 100, '5x5', '3444555', '22']
];

test('levels 1-100 follow the exact shape, target-length and shift curve', () => {
  const g = game();
  const plans = g.json('Array.from({ length: 100 }, (_, i) => getLevelPlan(i + 1))');
  let next = 1;
  for (const [first, last, shape, lens, range] of CURVE) {
    assert.equal(first, next, 'curve table has no gaps');
    next = last + 1;
    const [rows, cols] = shape.split('x').map(Number);
    for (let level = first; level <= last; level++) {
      assert.deepEqual(plans[level - 1], {
        rows, cols, gridSize: Math.max(rows, cols), lengths: [...lens].map(Number),
        minShifts: Number(range[0]), maxShifts: Number(range[1])
      }, `L${level} exact curve`);
    }
  }
  assert.equal(next, 101);
});

test('level milestones: every new grid size debuts where promised', () => {
  const g = game();
  const at = level => {
    const p = g.json(`getLevelPlan(${level})`);
    return `${p.rows}x${p.cols} [${p.lengths}]`;
  };
  for (let level = 1; level <= 5; level++) assert.equal(at(level), '2x3 [3,3]');
  assert.equal(at(6), '2x3 [3,3,3]');
  assert.equal(at(7), '2x3 [3,3]');
  assert.equal(at(8), '2x3 [3,3,3]');
  assert.equal(at(9), '3x3 [3,3]');
  assert.equal(at(10), '3x3 [3,3,3]');
  assert.equal(at(13), '3x3 [3,3]');
  assert.equal(at(16), '3x3 [3,3,3,3]');
  assert.equal(at(17), '3x3 [3,3,3]');
  assert.equal(at(18), '3x3 [3,3,3,3]');
  assert.equal(at(19), '3x3 [3,3,3]');
  assert.equal(at(20), '3x3 [3,3,3,3]');
  assert.equal(at(26), '3x4 [3,3,3]');
  assert.equal(at(28), '3x4 [3,3,4]');
  assert.equal(at(29), '3x3 [3,3,3]');
  assert.equal(at(34), '3x3 [3,3,3]');
  assert.equal(at(48), '3x4 [4,4,4,4]');
  assert.equal(at(56), '3x4 [3,3,3,4,4,4]');
  assert.equal(at(60), '4x4 [3,3,4,4]');
  assert.equal(at(75), '4x5 [3,3,4,4,4]');
  assert.equal(at(77), '4x5 [3,4,4,5]');
  assert.equal(at(87), '4x5 [3,3,3,4,4,4,5]');
  assert.equal(at(93), '5x5 [3,4,4,4,5]');
});

test('endless levels (L151+) cycle exact seven-word plans on 4×5 and 5×5 with row-bounded planting', () => {
  const g = game();
  const start = 151;
  const plans = g.json(`Array.from({ length: 60 }, (_, i) => getLevelPlan(${start} + i))`);
  const cycle = [
    [4, 5, '3445344', 2, 2], [5, 5, '4454445', 2, 2],
    [4, 5, '4454445', 2, 3], [5, 5, '4545454', 2, 3],
    [4, 5, '4445444', 2, 3], [5, 5, '4454544', 2, 3]
  ];
  const offset = (start - 101) % cycle.length;
  const shapes = new Set();
  plans.forEach((p, i) => {
    shapes.add(`${p.rows}x${p.cols}`);
    const [rows, cols, lengths, minShifts, maxShifts] = cycle[(offset + i) % cycle.length];
    assert.deepEqual(p, { rows, cols, gridSize: 5, lengths: [...lengths].map(Number), minShifts, maxShifts },
      `L${start + i} exact endless plan`);
    assert.equal(p.lengths.length, 7, `L${start + i} word count`);
    assert.ok(p.lengths.every(len => len <= p.cols), `L${start + i} words fit`);
    assert.deepEqual(p, plans[i % 6], `L${start + i} repeats every 6 levels`);
    if (i < cycle.length) {
      const built = g.json(`buildLevelBoard(${start + i}, 0)`);
      assert.equal(built.targets.length, 7, 'all targets survive the deferred queue');
      assert.equal(built.plantedTargets.length, rows, 'only one target per row is planted');
      assert.deepEqual(built.plantedTargets, built.targets.slice(0, rows));
      assert.ok(built.plantedTargets.reduce((sum, word) => sum + word.length, 0) < rows * cols,
        'planted words leave breathing room; deferred words do not occupy the board');
    }
  });
  assert.deepEqual([...shapes].sort(), ['4x5', '5x5']);
});

test('target-count boundaries build deterministically with the exact planted/deferred split', () => {
  const boundaries = [[5, 2], [6, 3], [7, 2], [8, 3], [9, 2], [10, 3], [13, 2], [16, 4],
    [17, 3], [18, 4], [19, 3], [20, 4], [21, 3], [22, 4], [23, 3], [24, 4], [25, 4], [26, 3],
    [27, 4], [28, 3], [29, 3], [30, 4], [31, 4], [32, 4], [33, 3], [34, 3], [35, 4], [36, 4],
    [37, 4], [38, 3], [39, 5], [40, 4], [41, 4], [42, 3], [43, 5], [44, 4], [45, 5], [46, 4],
    [47, 5], [48, 4], [49, 4], [50, 5], [51, 4], [52, 5], [54, 4], [55, 5], [56, 6], [59, 5],
    [60, 4], [61, 5], [63, 4], [65, 6], [68, 5], [70, 6], [72, 6], [73, 5], [75, 5], [77, 4],
    [80, 6], [82, 5], [84, 6], [86, 5], [87, 7], [88, 5], [90, 6], [93, 5], [96, 5], [97, 6],
    [98, 7], [99, 5], [100, 7], [120, 7]];
  const g = game();
  for (const [level, count] of boundaries) {
    const build = () => g.json(`(() => {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      return buildLevelBoard(${level}, 7);
    })()`);
    const built = build();
    assert.deepEqual(build(), built, `L${level}: same nonce produces the same board and queue`);
    assert.equal(built.targets.length, count, `L${level}: exact stage count`);
    assert.equal(new Set(built.targets).size, count, `L${level}: unique targets`);
    assert.deepEqual(built.plantedTargets, built.targets.slice(0, Math.min(count, built.rows)),
      `L${level}: row-bounded planted prefix leaves ${count - built.rows} deferred targets`);
    const audit = g.json(`evaluateBoardReadability(${JSON.stringify(built.cells)}, ${JSON.stringify(built.plantedTargets)}, 2)`);
    assert.equal(audit.initialMatches, 0, `L${level}: quiet initial board`);
    assert.equal(audit.adjacentDuplicatePairs, 0, `L${level}: no adjacent duplicates`);
    assert.equal(audit.maxTargetsPerSingleSlide, 1, `L${level}: no multi-target slide`);
    assert.equal(audit.atAGlanceCount, built.plantedTargets.length, `L${level}: all planted targets are L-1 readable`);
    assertDistinctSilhouetteRows(assert, built, audit, `L${level}`);
  }
});

test('curated easy words are valid, familiar-tier subsets of TARGET_3 / TARGET_4', () => {
  const g = game();
  for (const len of [3, 4]) {
    const res = g.json(`(() => {
      const list = EASY_TARGET_${len};
      const target = new Set(window.TARGET_WORDS[${len}].map(normalizeWord));
      return { size: list.length, unique: new Set(list).size,
        outside: list.filter(w => !target.has(w)), wrongLength: list.filter(w => w.length !== ${len}) };
    })()`);
    const maxEasy = len === 3 ? 185 : 240;
    assert.ok(res.size >= 100 && res.size <= maxEasy, `EASY_TARGET_${len} has 100-${maxEasy} words (${res.size})`);
    assert.equal(res.unique, res.size, 'no duplicates');
    assert.deepEqual(res.outside, [], 'every word exists in words.js targets');
    assert.deepEqual(res.wrongLength, []);
  }
});

test('levels 2-25 are all Tier 1 and 26-45 never draw Tier 3, even with the recency cooldown full', () => {
  const g = game();
  for (const nonce of [0, 3, 11]) {
    const res = g.json(`(() => {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const bad = [], repeats = [];
      for (let level = 1; level <= 35; level++) {
        const { targets } = buildLevelBoard(level, ${nonce});
        for (const word of targets) {
          if (level >= 2 && level <= 25 && wordDifficultyTier(word) !== 1) bad.push(level + ':' + word);
          if (level >= 26 && level <= 45 && wordDifficultyTier(word) > 2) bad.push(level + ':' + word);
          if (state.recentTargetWords.includes(word)) repeats.push(level + ':' + word);
        }
        rememberTargetWords(targets);
      }
      return { bad, repeats };
    })()`);
    assert.deepEqual(res.bad, [], 'only tier-curated words in the onboarding bands');
    assert.deepEqual(res.repeats, [], 'recency cooldown still holds');
  }
});

test('hasProductiveTargetMove counts only target words, within the slide budget', () => {
  const g = game();
  // Target «ماه» is one or two slides away; «نان» only counts when it is a target.
  const res = g.json(`(() => {
    const cells = m => m.map(row => row.map(letter => ({ letter })));
    const solvable = cells([['ا','م','ه'], ['ژ','ژ','ژ'], ['ژ','ژ','ژ']]);
    const twoMoves = cells([['م','ژ','ژ'], ['ژ','ا','ژ'], ['ژ','ژ','ه']]);
    const bonusOnly = cells([['ا','ن','ن'], ['ژ','ژ','ژ']]);
    return {
      one: hasProductiveTargetMove(solvable, ['ماه'], 1),
      bonusOnly: hasProductiveTargetMove(bonusOnly, ['ماه'], 1),
      asTarget: hasProductiveTargetMove(bonusOnly, ['نان'], 1),
      twoWithOne: hasProductiveTargetMove(twoMoves, ['ماه'], 1),
      twoWithTwo: hasProductiveTargetMove(twoMoves, ['ماه'], 2)
    };
  })()`);
  assert.deepEqual(res, { one: true, bonusOnly: false, asTarget: true, twoWithOne: false, twoWithTwo: true });
});

function assertDistinctSilhouetteRows(assert, built, audit, label) {
  assert.equal(audit.silhouettes.length, built.plantedTargets.length, `${label}: one silhouette entry per planted target`);
  const assign = (i, used) => i === audit.silhouettes.length || audit.silhouettes[i].fragments.some(f =>
    !used.has(f.row) && assign(i + 1, new Set([...used, f.row])));
  assert.ok(assign(0, new Set()), `${label}: a distinct core row exists for each planted target`);
  for (const s of audit.silhouettes) {
    assert.ok(s.fragments.length > 0, `${label}/${s.word}: non-empty L-1 core`);
    for (const f of s.fragments) {
      assert.equal(f.core.length, s.word.length - 1);
      assert.ok(f.core === s.word.slice(0, -1) || f.core === s.word.slice(1));
      assert.equal(built.cells[f.row].map(c => c.letter).reverse().join('').slice(f.start, f.start + f.core.length), f.core);
    }
  }
}

function independentSingleSlideReport(g, built) {
  g.sandbox.__inCells = built.cells;
  g.sandbox.__inPlanted = built.plantedTargets;
  g.sandbox.__inTargets = built.targets;
  return g.json(`(() => {
    const base = cellsToLetterMatrix(__inCells);
    const rows = __inCells.length, cols = __inCells[0].length;
    const movesByWord = new Map(__inPlanted.map(w => [w, []]));
    let maxPerSlide = 0, maxAllPerSlide = 0, multiSlides = 0;
    for (const axis of ['ROW', 'COL']) {
      const lineCount = axis === 'ROW' ? rows : cols, span = axis === 'ROW' ? cols : rows;
      for (let index = 0; index < lineCount; index++) for (let steps = 1; steps < span; steps++) {
        const next = base.map(r => r.slice());
        shiftCells(next, axis, index, steps);
        const found = new Set(scanLetterMatrix(next).map(h => h.word));
        let np = 0, na = 0;
        for (const w of __inPlanted) if (found.has(w)) np++;
        for (const w of __inTargets) if (found.has(w)) na++;
        if (np > maxPerSlide) maxPerSlide = np;
        if (na > maxAllPerSlide) maxAllPerSlide = na;
        if (np > 1) multiSlides++;
        for (const w of __inPlanted) if (found.has(w)) movesByWord.get(w).push({ axis, index, steps });
      }
    }
    let sharedSlideCount = 0;
    for (let i = 0; i < __inPlanted.length; i++) {
      const a = new Set(movesByWord.get(__inPlanted[i]).map(m => m.axis + ':' + m.index + ':' + m.steps));
      if (!a.size) continue;
      for (let j = i + 1; j < __inPlanted.length; j++) {
        const b = movesByWord.get(__inPlanted[j]);
        if (!b.length) continue;
        const bKeys = new Set(b.map(m => m.axis + ':' + m.index + ':' + m.steps));
        for (const k of a) if (bKeys.has(k)) sharedSlideCount++;
      }
    }
    return {
      maxPerSlide, maxAllPerSlide, multiSlides, sharedSlideCount,
      oneSlideWords: __inPlanted.filter(w => movesByWord.get(w).length),
      movesByWord: Object.fromEntries(__inPlanted.map(w => [w, movesByWord.get(w)]))
    };
  })()`);
}

for (const [name, start, end] of [['early', 2, 25], ['middle', 26, 60], ['late', 61, 100], ['Phase 4', 101, 110]]) {
  test(`${name}: strict L-1 contiguous horizontal campaign silhouettes on distinct rows`, () => {
    const g = game();
    for (let level = start; level <= end; level++) for (const seed of [0, 1, 7, 24]) {
      const result = g.json(`(() => {
        lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
        const built = buildLevelBoard(${level}, ${seed});
        return { built, audit: evaluateBoardReadability(built.cells, built.plantedTargets, 2),
          matches: scanLetterMatrix(cellsToLetterMatrix(built.cells)).length };
      })()`);
      const { built, audit } = result;
      const P = built.plantedTargets.length;
      const oneCount = audit.oneSlideAtAGlanceCount;
      assert.equal(result.matches, 0);
      assert.equal(audit.adjacentDuplicatePairs, 0);
      assert.equal(audit.maxTargetsPerSingleSlide, 1, `L${level}/${seed}: maxTargetsPerSingleSlide === 1`);
      assert.equal(audit.oneSlideFullClear, false);
      if (level <= 35) assert.equal(oneCount, P, `L${level}/${seed}: all planted targets are 1-slide AT_A_GLANCE`);
      else if (level <= 60) assert.ok(oneCount >= 2, `L${level}/${seed}: at least 2 one-slide targets`);
      else if (level <= 100) assert.ok(oneCount >= 2 && P - oneCount >= 1, `L${level}/${seed}: >=2 one-slide and >=1 two-slide targets`);
      else assert.ok(oneCount >= 1, `L${level}/${seed}: >=1 live one-slide target (Phase 4 ease floor)`);
      assert.equal(audit.atAGlanceCount, P, `L${level}/${seed}: 100% L-1 near-ready compliance`);
      assertDistinctSilhouetteRows(assert, built, audit, `L${level}/${seed}`);
    }
  });
}

test('L2-100 and Phase 4 forbid multi-target single slides, disjoint 1-slide solving slides, and verify exact paths', () => {
  const g = game();
  let rowSolvableTargets = 0, colSolvableTargets = 0, oneSlideTargetTotal = 0, twoSlideTargetTotal = 0;
  for (let level = 2; level <= 110; level++) {
    for (const seed of [0, 1, 7]) {
      const built = g.json(`(() => {
        lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
        return buildLevelBoard(${level}, ${seed});
      })()`);
      const audit = g.json(`evaluateBoardReadability(${JSON.stringify(built.cells)}, ${JSON.stringify(built.plantedTargets)}, 2)`);
      const label = `L${level}/${seed}`;
      assert.equal(audit.initialMatches, 0, `${label}: zero initial dictionary matches`);
      assert.equal(audit.adjacentDuplicatePairs, 0, `${label}: zero adjacent duplicate pairs`);
      assert.equal(audit.maxTargetsPerSingleSlide, 1, `${label}: readability maxTargetsPerSingleSlide === 1`);
      assert.equal(audit.atAGlanceCount, built.plantedTargets.length, `${label}: 100% L-1 readability compliance`);
      assertDistinctSilhouetteRows(assert, built, audit, label);

      const indep = independentSingleSlideReport(g, built);
      assert.equal(indep.maxPerSlide, 1, `${label}: independent exhaustive maxTargetsPerSingleSlide === 1`);
      assert.equal(indep.maxAllPerSlide, 1, `${label}: no slide solves 2 words even including deferred queue targets`);
      assert.equal(indep.multiSlides, 0, `${label}: zero multi-target slides on the entire board`);
      assert.equal(indep.sharedSlideCount, 0, `${label}: 1-slide targets have pairwise disjoint solving slides`);

      const P = built.plantedTargets.length, oneCount = audit.oneSlideAtAGlanceCount;
      if (level <= 35) assert.equal(oneCount, P, `${label}: L2-35 all 1-slide`);
      else if (level <= 60) assert.ok(oneCount >= 2, `${label}: L36-60 >=2 one-slide`);
      else if (level <= 100) assert.ok(oneCount >= 2 && P - oneCount >= 1, `${label}: L61-100 >=2 one-slide and >=1 two-slide`);
      else assert.ok(oneCount >= 1, `${label}: L101+ >=1 live one-slide target (Phase 4 ease floor)`);
      twoSlideTargetTotal += (P - oneCount);

      // Replay real solver paths for every planted target via game shiftCells + scanner.
      for (const word of built.plantedTargets) {
        const maxSlides = audit.halfReadyWords.includes(word) ? 1 : 2;
        const paths = g.json(`findTargetSlidePaths(${JSON.stringify(built.cells)}, ${JSON.stringify(word)}, ${maxSlides}, 4)`);
        assert.ok(paths.length >= 1, `${label}/${word}: has a real ${maxSlides}-slide path`);
        for (const path of paths) {
          assert.ok(path.length === 1 || path.length === 2);
          const replay = g.json(`(() => {
            const m = ${JSON.stringify(built.cells)};
            const steps = ${JSON.stringify(path)};
            const grid = m.map(r => r.map(c => ({ ...c })));
            shiftCells(grid, steps[0].axis, steps[0].index, steps[0].steps);
            const midQuiet = steps.length === 1 || scanLetterMatrix(cellsToLetterMatrix(grid)).length === 0;
            if (steps.length === 2) shiftCells(grid, steps[1].axis, steps[1].index, steps[1].steps);
            const hits = scanLetterMatrix(cellsToLetterMatrix(grid)).map(h => h.word);
            return { midQuiet, solved: hits.includes(${JSON.stringify(word)}) };
          })()`);
          assert.ok(replay.midQuiet, `${label}/${word}: two-slide intermediate board is quiet`);
          assert.ok(replay.solved, `${label}/${word}: replaying path completes target`);
        }
      }

      for (const word of audit.halfReadyWords) {
        const ms = indep.movesByWord[word] || [];
        const hasRow = ms.some(m => m.axis === 'ROW'), hasCol = ms.some(m => m.axis === 'COL');
        if (hasRow) rowSolvableTargets++;
        if (hasCol) colSolvableTargets++;
        oneSlideTargetTotal++;
      }
    }
  }
  assert.ok(oneSlideTargetTotal > 600, `sampled plenty of 1-slide targets (${oneSlideTargetTotal})`);
  assert.ok(rowSolvableTargets > oneSlideTargetTotal * 0.2, `row-slide solves well represented (${rowSolvableTargets}/${oneSlideTargetTotal})`);
  assert.ok(colSolvableTargets > oneSlideTargetTotal * 0.2, `col-slide solves well represented (${colSolvableTargets}/${oneSlideTargetTotal})`);
  assert.ok(twoSlideTargetTotal >= 150, `late levels include genuine 2-slide targets (${twoSlideTargetTotal})`);
});

test('sequential campaign play with the real 45-word cooldown list keeps every stage exploit-free', () => {
  const g = game();
  const report = g.json(`(() => {
    lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
    const out = [];
    for (let level = 2; level <= 110; level++) {
      const built = buildLevelBoard(level, 0);
      const audit = evaluateBoardReadability(built.cells, built.plantedTargets, 2);
      const base = cellsToLetterMatrix(built.cells);
      const rows = base.length, cols = base[0].length;
      let maxAnyTargetPerSlide = 0;
      for (const axis of ['ROW', 'COL']) {
        const lineCount = axis === 'ROW' ? rows : cols, span = axis === 'ROW' ? cols : rows;
        for (let index = 0; index < lineCount; index++) for (let steps = 1; steps < span; steps++) {
          const next = base.map(row => row.slice());
          shiftCells(next, axis, index, steps);
          const found = new Set(scanLetterMatrix(next).map(hit => hit.word));
          let solved = 0;
          for (const word of built.targets) if (found.has(word)) solved++;
          if (solved > maxAnyTargetPerSlide) maxAnyTargetPerSlide = solved;
        }
      }
      out.push({
        level, planted: built.plantedTargets.length,
        one: audit.oneSlideAtAGlanceCount,
        atAGlance: audit.atAGlanceCount,
        matches: scanLetterMatrix(base).length,
        duplicates: audit.adjacentDuplicatePairs,
        maxPerSlide: Math.max(audit.maxTargetsPerSingleSlide, maxAnyTargetPerSlide),
        cooldown: state.recentTargetWords.length
      });
      rememberTargetWords(built.targets);
    }
    return out;
  })()`);
  assert.equal(report.length, 109);
  for (const row of report) {
    const label = `sequential L${row.level}`;
    assert.equal(row.matches, 0, `${label}: spawn quiet`);
    assert.equal(row.duplicates, 0, `${label}: zero adjacent duplicates`);
    assert.equal(row.maxPerSlide, 1, `${label}: maxTargetsPerSingleSlide === 1 (incl. deferred queue)`);
    assert.equal(row.atAGlance, row.planted, `${label}: 100% L-1 compliance`);
    if (row.level <= 35) assert.equal(row.one, row.planted, `${label}: all planted targets 1-slide`);
    else if (row.level <= 60) assert.ok(row.one >= 2, `${label}: >=2 one-slide targets`);
    else if (row.level <= 100) assert.ok(row.one >= 2 && row.planted - row.one >= 1, `${label}: >=2 one-slide and >=1 two-slide targets`);
    else assert.ok(row.one >= 1, `${label}: >=1 live one-slide target (Phase 4 ease floor)`);
  }
  assert.equal(report.at(-1).cooldown, 45, 'cooldown list fills to its 45-word cap during real play');
});

test('L-1 silhouettes reject gapped and reversed cores and accept a legal cyclic-row anchor', () => {
  const g = game();
  for (const row of [['د', 'ی', 'ژ', 'ر', 'ا'], ['ا', 'ر', 'ی', 'د', 'ژ']]) {
    g.sandbox.testMatrix = [row, ['ژ', 'ژ', 'ژ', 'ژ', 'ژ']];
    assert.equal(g.run(`evaluateBoardReadability(testMatrix.map(row => row.map(letter => ({letter}))), ['دریا'], 1).atAGlanceCount`), 0);
  }
  const cyclic = g.json(`evaluateBoardReadability([['ی','ر','د','ا']].map(row => row.map(letter => ({letter}))), ['دریا'], 1)`);
  assert.equal(cyclic.oneSlideAtAGlanceCount, 1);
});

test('tutorial and 120 Daily dates remain byte-equivalent to HEAD behavior', () => {
  const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..');
  let originalScript = script;
  for (const file of ['js/state.js', 'js/board-engine.js']) {
    originalScript = originalScript.replace(fs.readFileSync(path.join(root, file), 'utf8'),
      execFileSync('git', ['show', 'HEAD:' + file], { cwd: root, encoding: 'utf8', maxBuffer: 8e6 }));
  }
  // Both contexts have no browser/audio APIs; current game helper exposes its realm.
  const current = game(), original = game();
  const fresh = vm.createContext({ ...original.sandbox });
  const originalWords = execFileSync('git', ['show', 'HEAD:words.js'], { cwd: root, encoding: 'utf8', maxBuffer: 8e6 });
  vm.runInContext(originalWords, fresh); vm.runInContext(originalScript, fresh);
  const baseline = code => JSON.parse(JSON.stringify(vm.runInContext(code, fresh)));
  assert.deepEqual(current.json('buildLevelBoard(1, 0)'), baseline('buildLevelBoard(1, 0)'));
  const dailyCode = `(() => {
    const out = [];
    for (let i = 0; i < 120; i++) {
      const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      out.push({ date, targets: goldenTargetWordsFor(date), puzzle: goldenBuildPuzzle(date, goldenTargetWordsFor(date)) });
    }
    return out;
  })()`;
  assert.deepEqual(current.json(dailyCode), baseline(dailyCode));
  // Campaign state, board engine, words.js and the victory modal stylesheet are
  // explicitly editable. Keep tutorial/Daily behavior guarded above and keep
  // audio, economy and the verbatim victory copy frozen.
  for (const file of ['js/audio.js', 'js/victory-copy.js', 'js/economy.js']) {
    // Respect Git's checkout line-ending conversion; compare canonical blob hashes.
    const actual = execFileSync('git', ['hash-object', '--path=' + file, file], { cwd: root, encoding: 'utf8' }).trim();
    const expected = execFileSync('git', ['rev-parse', 'HEAD:' + file], { cwd: root, encoding: 'utf8' }).trim();
    assert.equal(actual, expected, file);
  }
});

function legacyReadability(result) {
  const { halfReadyCount, nearReadyCount, oneSlideFullClear, intactFragmentRatio, halfReadyWords, nearReadyWords } = result;
  return { halfReadyCount, nearReadyCount, oneSlideFullClear, intactFragmentRatio, halfReadyWords, nearReadyWords };
}

test('evaluateBoardReadability is pure, RNG-free, and audits only the explicit planted prefix', () => {
  const g = game();
  const result = g.json(`(() => {
    const cells = [['و', 'ک', 'ه'], ['ژ', 'ژ', 'ژ']].map(row =>
      Object.freeze(row.map(letter => Object.freeze({ letter, isTarget: true }))));
    Object.freeze(cells);
    const queue = Object.freeze(['کوه', 'درخت']);
    const planted = Object.freeze(queue.slice(0, 1));
    state.targetWords = queue.slice();
    const beforeCells = JSON.stringify(cells), beforeState = JSON.stringify(state);
    const random = Math.random, rng = createRng;
    let randomCalls = 0;
    Math.random = createRng = () => { randomCalls++; throw new Error('readability must not use RNG'); };
    try {
      const first = evaluateBoardReadability(cells, planted);
      const repeat = evaluateBoardReadability(cells, planted, 2);
      const wholeQueue = evaluateBoardReadability(cells, queue, 2);
      const empty = evaluateBoardReadability(cells, [], 2);
      return { first, repeat, wholeQueue, empty, randomCalls,
        cellsUnchanged: JSON.stringify(cells) === beforeCells,
        stateUnchanged: JSON.stringify(state) === beforeState,
        queue: Array.from(queue), planted: Array.from(planted) };
    } finally { Math.random = random; createRng = rng; }
  })()`);
  assert.deepEqual(legacyReadability(result.first), {
    halfReadyCount: 1, nearReadyCount: 1, oneSlideFullClear: true,
    intactFragmentRatio: 2 / 3, halfReadyWords: ['کوه'], nearReadyWords: ['کوه']
  });
  assert.deepEqual(result.repeat, result.first, 'default budget is two slides');
  assert.equal(result.wholeQueue.oneSlideFullClear, false, 'an absent deferred word prevents full clear only when explicitly included');
  assert.deepEqual(result.wholeQueue.halfReadyWords, ['کوه']);
  assert.deepEqual(result.wholeQueue.nearReadyWords, ['کوه']);
  assert.equal(result.wholeQueue.intactFragmentRatio, 1 / 3, 'deferred words are not silently included in the prefix denominator');
  assert.deepEqual(legacyReadability(result.empty), {
    halfReadyCount: 0, nearReadyCount: 0, oneSlideFullClear: false,
    intactFragmentRatio: 0, halfReadyWords: [], nearReadyWords: []
  });
  assert.equal(result.randomCalls, 0);
  assert.equal(result.cellsUnchanged, true);
  assert.equal(result.stateUnchanged, true);
  assert.deepEqual(result.queue, ['کوه', 'درخت']);
  assert.deepEqual(result.planted, ['کوه']);
});

test('evaluateBoardReadability requires a horizontal fragment in reading direction without edge wrap', () => {
  const g = game();
  for (const [letters, ratio] of [['انش', 1 / 3], ['ناژژش', 2 / 3], ['شژنا', 2 / 3]]) {
    g.sandbox.testMatrix = placement(letters.length, 'ROW', 0, 0, letters).matrix;
    const result = g.json(`evaluateBoardReadability(
      testMatrix.map(row => row.map(letter => ({ letter }))), ['شنا'], 1)`);
    assert.equal(result.intactFragmentRatio, ratio, `${letters}: only contiguous RTL fragments count`);
    if (letters === 'انش') {
      assert.equal(result.halfReadyCount, 0, 'reversed letters are not a half-ready word');
      assert.deepEqual(result.halfReadyWords, []);
    }
  }
  g.sandbox.testMatrix = placement(3, 'COL', 0, 0, 'شنا').matrix;
  const vertical = g.json(`evaluateBoardReadability(
    testMatrix.map(row => row.map(letter => ({ letter }))), ['شنا'], 1)`);
  assert.equal(vertical.intactFragmentRatio, 1 / 3, 'an intact vertical word is not a horizontal fragment');
  assert.equal(vertical.halfReadyCount, 0, 'a preformed board is not a playable half anchor');
  assert.equal(vertical.nearReadyCount, 0);
  assert.equal(vertical.oneSlideFullClear, false);
});

test('evaluateBoardReadability full clear requires one shared slide, not separate one-slide solves', () => {
  const g = game();
  const result = g.json(`evaluateBoardReadability(
    [['م', 'ه', 'ا'], ['و', 'ک', 'ه']].map(row => row.map(letter => ({ letter }))),
    ['ماه', 'کوه'], 1)`);
  assert.deepEqual(legacyReadability(result), {
    halfReadyCount: 2, nearReadyCount: 2, oneSlideFullClear: false,
    intactFragmentRatio: 2 / 3, halfReadyWords: ['ماه', 'کوه'], nearReadyWords: ['ماه', 'کوه']
  });
});

test('evaluateBoardReadability distinguishes one-slide half readiness from two-slide near readiness', () => {
  const g = game();
  const result = g.json(`(() => {
    const cells = [['ژ', 'ژ', 'ا', 'ت', 'ک'], ['ب', 'ژ', 'ژ', 'ژ', 'ژ']]
      .map(row => row.map(letter => ({ letter })));
    const first = cloneCells(cells);
    shiftCells(first, 'ROW', 1, 1);
    const final = cloneCells(first);
    shiftCells(final, 'COL', 1, 1);
    return { one: evaluateBoardReadability(cells, ['کتاب'], 1),
      two: evaluateBoardReadability(cells, ['کتاب'], 2),
      defaults: evaluateBoardReadability(cells, ['کتاب']),
      initialMatches: scanLetterMatrix(cellsToLetterMatrix(cells)).map(m => m.word),
      firstMatches: scanLetterMatrix(cellsToLetterMatrix(first)).map(m => m.word),
      finalMatches: scanLetterMatrix(cellsToLetterMatrix(final)).map(m => m.word) };
  })()`);
  assert.deepEqual(result.initialMatches, []);
  assert.deepEqual(result.firstMatches, [], 'the first slide is quiet');
  assert.ok(result.finalMatches.includes('کتاب'), 'the second slide completes the planted target');
  assert.deepEqual(legacyReadability(result.one), {
    halfReadyCount: 0, nearReadyCount: 0, oneSlideFullClear: false,
    intactFragmentRatio: 3 / 4, halfReadyWords: [], nearReadyWords: []
  });
  assert.deepEqual(legacyReadability(result.two), {
    halfReadyCount: 0, nearReadyCount: 1, oneSlideFullClear: false,
    intactFragmentRatio: 3 / 4, halfReadyWords: [], nearReadyWords: ['کتاب']
  });
  assert.deepEqual(result.defaults, result.two);
});

test('evaluateBoardReadability rejects two-slide paths whose first slide forms any dictionary word', () => {
  const g = game();
  const result = g.json(`(() => {
    const cells = [['ژ', 'ژ', 'ا', 'ت', 'ک'], ['ب', 'ژ', 'ژ', 'ژ', 'ژ']]
      .map(row => row.map(letter => ({ letter })));
    const clean = evaluateBoardReadability(cells, ['کتاب'], 2);
    const firstBoards = new Set();
    for (const axis of ['ROW', 'COL']) {
      const lines = axis === 'ROW' ? 2 : 5, span = axis === 'ROW' ? 5 : 2;
      for (let index = 0; index < lines; index++) for (let steps = 1; steps < span; steps++) {
        const next = cloneCells(cells);
        shiftCells(next, axis, index, steps);
        const matrix = cellsToLetterMatrix(next);
        if (JSON.stringify(matrix) !== JSON.stringify(cellsToLetterMatrix(cells))) {
          firstBoards.add(JSON.stringify(matrix));
        }
      }
    }
    const scan = scanLetterMatrix;
    // Keep the real target scanner; inject a bonus at every intermediate board
    // so no alternative quiet first slide can mask the regression.
    scanLetterMatrix = matrix => {
      const hits = scan(matrix);
      return firstBoards.has(JSON.stringify(matrix))
        ? hits.concat({ word: 'نان', axis: 'ROW', cells: [] }) : hits;
    };
    try { return { clean, blocked: evaluateBoardReadability(cells, ['کتاب'], 2) }; }
    finally { scanLetterMatrix = scan; }
  })()`);
  assert.equal(result.clean.nearReadyCount, 1, 'the unmodified scanner finds a quiet two-slide path');
  assert.deepEqual(legacyReadability(result.blocked), {
    halfReadyCount: 0, nearReadyCount: 0, oneSlideFullClear: false,
    intactFragmentRatio: 3 / 4, halfReadyWords: [], nearReadyWords: []
  }, 'a bonus-forming intermediate board cannot be searched as though nothing shattered');
});

for (const [tier, levels] of [
  ['L1-20 horizontal onboarding', Array.from({ length: 20 }, (_, i) => i + 1)],
  ['L21-34 horizontal progression', Array.from({ length: 14 }, (_, i) => i + 21)],
  ['L35-59 primary horizontal anchor', Array.from({ length: 25 }, (_, i) => i + 35)],
  ['L60/61/81/93 breathers', [60, 61, 81, 93]]
]) {
  test(`${tier}: planted metadata, half anchors, and deterministic builds`, () => {
    const g = game();
    for (const level of levels) for (const nonce of [0, 1, 7]) {
      const build = () => g.json(`(() => {
        lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
        const built = buildLevelBoard(${level}, ${nonce});
        const initial = cloneCells(built.cells);
        for (let i = built.moves.length - 1; i >= 0; i--) {
          const move = built.moves[i], span = move.axis === 'ROW' ? built.cols : built.rows;
          shiftCells(initial, move.axis, move.index, (span - move.steps % span) % span);
        }
        return { built, initialMatches: scanLetterMatrix(cellsToLetterMatrix(initial)),
          spawnMatches: scanLetterMatrix(cellsToLetterMatrix(built.cells)),
          readability: evaluateBoardReadability(built.cells, built.plantedTargets, 2) };
      })()`);
      const result = build();
      const label = `L${level}/${nonce}`;
      assert.deepEqual(build(), result, `${label}: reset recency and adjacent-level state before each repeat`);
      const { built, readability } = result;
      const prefix = built.targets.slice(0, Math.min(built.targets.length, built.rows));
      assert.deepEqual(built.plantedTargets, prefix, `${label}: exact queue prefix, not longest-first placement order`);
      assert.equal(built.plantedOrientations.length, prefix.length, `${label}: one initial orientation per planted word`);
      assert.deepEqual(built.plantedOrientations.map(({ word }) => word).sort(), prefix.slice().sort(),
        `${label}: orientation metadata excludes deferred targets`);
      for (const orientation of built.plantedOrientations) {
        assert.deepEqual(Object.keys(orientation).sort(), ['axis', 'word']);
        assert.ok(['ROW', 'COL'].includes(orientation.axis), `${label}: valid initial axis`);
        if (built.handcrafted) {
          assert.ok(result.initialMatches.some(match => match.word === orientation.word && match.axis === orientation.axis),
            `${label}/${orientation.word}: handcrafted orientation exists after inverse lesson moves`);
        }
      }
      assert.deepEqual(result.spawnMatches, [], `${label}: spawn is quiet`);
      assert.ok(readability.halfReadyCount >= 1, `${label}: at least one planted half anchor`);
      assert.equal(readability.halfReadyCount, readability.halfReadyWords.length);
      assert.equal(readability.nearReadyCount, readability.nearReadyWords.length);
      assert.ok(readability.nearReadyCount >= readability.halfReadyCount);
      assert.ok(readability.intactFragmentRatio >= 0 && readability.intactFragmentRatio <= 1);
      if (!built.handcrafted) {
        assert.equal(readability.maxTargetsPerSingleSlide, 1, `${label}: maxTargetsPerSingleSlide === 1`);
        if (level <= 35) assert.equal(readability.halfReadyCount, prefix.length, `${label}: all planted targets half-ready`);
        else assert.ok(readability.halfReadyCount >= 2, `${label}: at least two 1-slide AT_A_GLANCE anchors`);
        if (level >= 61) assert.ok(readability.nearReadyCount > readability.halfReadyCount, `${label}: late level mixes 2-slide targets`);
        assert.equal(readability.nearReadyCount, prefix.length, `${label}: all planted targets near-ready`);
      }
      for (const word of readability.halfReadyWords) {
        assert.ok(prefix.includes(word), `${label}: half anchor is planted`);
        assert.ok(readability.nearReadyWords.includes(word), `${label}: half readiness implies near readiness`);
      }
      if (level <= 34 || level === 60 || level === 61) {
        assert.ok(built.plantedOrientations.every(({ axis }) => axis === 'ROW'), `${label}: horizontal-only initial layout`);
      }
      const primary = prefix.reduce((longest, word) => word.length > longest.length ? word : longest);
      assert.ok(built.plantedOrientations.some(({ word, axis }) => word === primary && axis === 'ROW'),
        `${label}: primary longest planted anchor starts horizontally`);
    }
  });
}

test('letter replacements prefer counts below two and relax only to three on exhaustion', () => {
  const g = game();
  assert.equal(g.run(`pickLetterWithinRepeatCap(() => 0, { 'ا': 2 }, { 'ا': 5 }, null) === 'ا'`), false);
  assert.equal(g.run(`(() => {
    const counts = Object.fromEntries(CLEAN_FILLER_POOL.map(ch => [ch, 2]));
    counts[CLEAN_FILLER_POOL[1]] = 1;
    return pickLetterWithinRepeatCap(() => 0, counts, {}, null) === CLEAN_FILLER_POOL[1];
  })()`), true);
  assert.equal(g.run(`(() => {
    const counts = Object.fromEntries(CLEAN_FILLER_POOL.map(ch => [ch, 2]));
    const next = pickLetterWithinRepeatCap(() => 0, counts, {}, null);
    counts[next]++;
    return next === CLEAN_FILLER_POOL[0] && counts[next] === 3;
  })()`), true);
  assert.equal(g.run(`pickLetterWithinRepeatCap(() => 0,
    Object.fromEntries(CLEAN_FILLER_POOL.map(ch => [ch, 3])), {}, null)`), null);
});

test('buildLevelBoard plants multi-wave targets safely at all 120 levels and multiple nonces', () => {
  const g = game();
  // Level 1 is handcrafted (no scramble attempts); its own tests are at the end of this file.
  const milestones = Array.from({ length: 119 }, (_, i) => i + 2);
  const unitSlideLevels = [2, 7, 8, 26, 27, 60, 75, 77];
  g.run(`const realInitialScramble = applyTwoAxisScramble;
    let scrambleAttempts = []; let sweepLevel = 0;
    applyTwoAxisScramble = (N, rng, applyMove, min, max, rows, cols) => {
      const applied = [];
      const nRows = rows || N, nCols = cols || N;
      realInitialScramble(N, rng, (axis, index, steps) => {
        const unitSpan = axis === 'ROW' ? nCols : nRows;
        applied.push({ axis, index, steps: (max === 1 || sweepLevel <= 32) && unitSpan > 2
          ? (steps % 2 ? 1 : unitSpan - 1) : steps });
        applyMove(axis, index, steps);
      }, min, max, rows, cols);
      scrambleAttempts.push(applied);
    };`);

  for (const nonce of [0, 1, 7]) for (const level of milestones) {
    const result = g.json(`(() => {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const plan = getLevelPlan(${level});
      scrambleAttempts = []; sweepLevel = ${level};
      const built = buildLevelBoard(${level}, ${nonce});
      const N = built.gridSize;
      const targetSet = new Set(built.targets);
      const preformed = Array.from(preformedWords(built.cells, N, targetSet));
      const needs = targetWordLetterNeeds(built.targets);
      const counts = {};
      built.cells.forEach(row => row.forEach(cell => { counts[cell.letter] = (counts[cell.letter] || 0) + 1; }));
      const capBad = built.rows * built.cols >= 12
        ? Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs))
        : [];
      const expectedPlanted = built.targets.slice(0, Math.min(built.targets.length, built.rows));
      const readability = evaluateBoardReadability(built.cells, expectedPlanted, 2);
      const maxSlidesBudget = ${level <= 35 ? 1 : 2};
      const pathReplayOk = expectedPlanted.every(word => {
        const paths = findTargetSlidePaths(built.cells, word, maxSlidesBudget, 3);
        if (!paths.length) return false;
        return paths.every(path => {
          const grid = cloneCells(built.cells);
          for (let i = 0; i < path.length; i++) {
            const m = path[i];
            shiftCells(grid, m.axis, m.index, m.steps);
            if (i < path.length - 1 && scanLetterMatrix(cellsToLetterMatrix(grid)).length) return false;
          }
          return scanLetterMatrix(cellsToLetterMatrix(grid)).some(h => h.word === word);
        });
      });
      return {
        plan,
        gridSize: N,
        rows: built.rows,
        cols: built.cols,
        targets: built.targets,
        targetLengths: built.targets.map(word => word.length),
        uniqueTargets: new Set(built.targets).size,
        preformed,
        allMatches: scanLetterMatrix(cellsToLetterMatrix(built.cells)).length,
        maxTargetsPerSingleSlide: readability.maxTargetsPerSingleSlide,
        productive: hasProductiveTargetMove(built.cells, built.targets, ${level <= 35 ? 1 : 2}),
        unitSolves: countOneStepTargetSolves(built.cells, N, targetSet),
        pathReplayOk,
        recordedAttempt: scrambleAttempts.some(attempt => JSON.stringify(attempt) === JSON.stringify(built.moves)),
        attemptBudgets: scrambleAttempts.every(attempt => attempt.length >= plan.minShifts && attempt.length <= plan.maxShifts),
        legalMoves: built.moves.every(m => ['ROW', 'COL'].includes(m.axis) &&
          Number.isInteger(m.index) && m.index >= 0 &&
          m.index < (m.axis === 'ROW' ? built.rows : built.cols) &&
          Number.isInteger(m.steps) && m.steps > 0 &&
          m.steps < (m.axis === 'ROW' ? built.cols : built.rows)),
        unitMoves: built.moves.every(m => {
          const span = m.axis === 'ROW' ? built.cols : built.rows;
          return m.steps === 1 || m.steps === span - 1;
        }),
        capBad,
        moves: built.moves.length,
        plantedCount: expectedPlanted.length,
        plantedOk: expectedPlanted.every(word => readability.atAGlanceWords.includes(word)),
        allCellsFilled: built.cells.length === built.rows &&
          built.cells.every(row => row.length === built.cols && row.every(cell => !!cell.letter))
      };
    })()`);

    assert.equal(result.gridSize, result.plan.gridSize, `L${level} grid size`);
    assert.equal(result.rows, result.plan.rows, `L${level} rows`);
    assert.equal(result.cols, result.plan.cols, `L${level} cols`);
    assert.equal(result.targets.length, result.plan.lengths.length, `L${level} keeps all target words`);
    assert.equal(result.uniqueTargets, result.targets.length, `L${level} target words are unique`);
    assert.deepEqual(result.targetLengths, result.plan.lengths, `L${level} target lengths match plan`);
    assert.deepEqual(result.preformed, [], `L${level} has zero pre-formed target words`);
    assert.deepEqual(result.capBad, [], `L${level} respects the letter repeat cap`);
    assert.ok(result.moves >= result.plantedCount && result.moves <= 2 * result.plantedCount,
      `L${level}/${nonce}: constructive displacement moves stay proportional to planted targets`);
    assert.equal(result.maxTargetsPerSingleSlide, 1, `L${level}/${nonce} never multi-solves in one slide`);
    assert.equal(result.allMatches, 0, `L${level}/${nonce} has zero dictionary matches`);
    assert.equal(result.productive, true, `L${level}/${nonce} has a target-word move on turn 1`);
    assert.equal(result.recordedAttempt, false, `L${level}/${nonce}: campaign bypasses blind scramble sampling`);
    assert.equal(result.attemptBudgets, true, `L${level}/${nonce}: no blind attempts are made`);
    assert.equal(result.legalMoves, true, `L${level}/${nonce} records legal shifts`);
    assert.equal(result.pathReplayOk, true, `L${level}/${nonce} every planted target has a verified quiet solving path`);
    if (level <= 32) assert.equal(result.unitMoves, true, `L${level}/${nonce} only unit slides`);
    if (unitSlideLevels.includes(level)) {
      assert.ok(result.moves >= 1, `L${level}/${nonce} records displacement moves`);
      assert.equal(result.unitMoves, true, `L${level}/${nonce} uses unit slides`);
      assert.ok(result.unitSolves > 0, `L${level}/${nonce} has a unit target solve`);
    }
    assert.equal(result.plantedOk, true, `L${level} plants the first min(targets, rows) words`);
    assert.equal(result.allCellsFilled, true, `L${level} fills every board cell`);

    if (result.targets.length > result.rows) {
      assert.ok(result.targets.length > result.rows, `L${level} exercises multi-wave planting`);
    }
  }

  // Explicit multi-wave stages: six words on a three-row board (L56 and L58).
  for (const level of [56, 58]) {
    const built = g.json(`(() => {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const b = buildLevelBoard(${level}, 0);
      return { rows: b.rows, cols: b.cols, count: b.targets.length };
    })()`);
    assert.deepEqual(built, { rows: 3, cols: 4, count: 6 }, `L${level} has three deferred targets`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// پایان مرحله با واژه‌ی آخر: تخته هرگز نباید با خانه‌های خالی/حالت POPPING یا
// FALLING معلق بماند — حتی وقتی واژه‌ی آخر و یک واژه‌ی جایزه هم‌زمان شکسته
// می‌شوند، «کشف حرف» استفاده شده و مرحله ۳۰ (نقطه‌ی عطف) است.
// ─────────────────────────────────────────────────────────────────────────────

function level70FinalWordGame(bonusWord) {
  const g = game();
  g.run('buildObjectiveSlots = () => {}; resizeCanvas = () => {};');
  // Use the sixth target, with the first five already found, to exercise
  // the richer stage's actual final-word completion path.
  g.run('loadLevel(70, 2)');
  const targets = g.json('state.targetWords');
  assert.equal(g.run('gridSize'), 4, 'Level 70 is a 4×4 board');
  assert.equal(targets.length, 6, 'Level 70 has 6 target words');
  const finalWord = targets[5];
  assert.equal(finalWord.length, 4, 'the sixth target follows the exact 344444 length plan');
  g.run(`planSolvableRefill = __originals.planSolvableRefill;
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pulseStageClearCard = () => {};
    fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    triggerHaptic = () => {};
    flushProgress = () => {};
    rememberTargetWords = () => {};
    pendingVictory = null;
    state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.foundTargets = new Set(state.targetWords.slice(0, 5));
    state.claimedWords = new Set(state.targetWords.slice(0, 5).map(word => normalizeWord(word)));
    state.scoredSignatures = new Set();
    state.stageBonusWords = [];
    state.revealedClues = {};
    state.revealedClues[normalizeWord(state.targetWords[5])] = [0, 2];
    gridSize = 4;
    const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
    const finalWord = state.targetWords[5];
    [...finalWord].forEach((ch, k) => { matrix[0][3 - k] = ch; });
    ${bonusWord ? `const bonusWord = ${JSON.stringify(bonusWord)};
    [...bonusWord].forEach((ch, k) => { matrix[2][3 - k] = ch; });` : ''}
    state.grid = matrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    globalThis.__matrixBefore = boardLetterMatrix();
    globalThis.__tilesBefore = state.grid.map(row => row.slice());
  `);
  return { g, targets, finalWord };
}

function settleAllFrames(g, maxFrames = 400) {
  for (let i = 0; g.pendingFrames && i < maxFrames; i++) g.frame(16);
  assert.equal(g.pendingFrames, 0, 'every animation frame settles');
}

test('Level 70 final target beside a 3-letter bonus word wins without crediting the piggyback word', () => {
  const bonusWord = 'ابر';
  const { g, finalWord } = level70FinalWordGame(bonusWord);
  const matches = g.json('collectNewMatches().map(m => ({ word: m.word, cells: m.cells.length }))');
  assert.equal(g.scan(g.json('boardLetterMatrix()')).some(m => m.word === bonusWord), true, 'bonus word is on the board');
  assert.deepEqual(matches, [{ word: finalWord, cells: 4 }], 'a target solve never auto-claims a bonus word');

  g.run('resolveBoardScan()');
  settleAllFrames(g);

  assert.equal(g.run('state.foundTargets.size'), 6, 'all six target words are found');
  assert.equal(g.run('state.mode'), 'VICTORY_WAIT', 'stage enters victory wait instead of hanging in POPPING/FALLING');
  assert.equal(g.run('state.mode === "POPPING" || state.mode === "FALLING"'), false);
  assert.equal(g.run('state.cascadeDepth'), 0);
  assert.equal(g.run('state.grid.length'), 4);
  assert.equal(g.run('state.grid.every(row => row.length === 4 && row.every(tile => !!tile && !!tile.letter))'), true,
    'no null holes remain on the board');
  assert.deepEqual(g.json('boardLetterMatrix()'), g.json('__matrixBefore'),
    'static board: the final match removes, shifts and spawns zero tiles');
  assert.equal(g.run('state.grid.every((row, r) => row.every((tile, c) => tile === __tilesBefore[r][c] && tile.r === r && tile.c === c))'), true,
    'every tile object stays at its exact coordinate');
  assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [],
    'the found target and untouched bonus word sitting on the grid never auto-trigger');
  assert.equal(g.run('state.revealedClues[normalizeWord(state.targetWords[5])]'), undefined,
    'clue entry is cleared once the final target word is found');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus word is recorded');
  assert.deepEqual(g.json('pendingVictory'), {
    level: 70,
    reward: 30,
    vipBoost: false,
    isMilestone: true,
    solved: 6,
    total: 6,
    bonus: 0,
    score: g.run('state.levelScore')
  });
  assert.equal(g.run('state.level'), 71, 'milestone stage advances to the next level');
  assert.equal(g.run('state.coins'), 100 + 30 + 50, 'stage reward and milestone chest are both credited');
  assert.equal(g.run('state.inputLocked'), true, 'input is locked during the victory pause');
});

test('Level 70 normal 6th-word finish without a bonus word advances cleanly to victory', () => {
  const { g, finalWord } = level70FinalWordGame(null);
  const matches = g.json('collectNewMatches().map(m => ({ word: m.word, cells: m.cells.length }))');
  assert.deepEqual(matches, [{ word: finalWord, cells: 4 }], 'only the final target word is detected');

  g.run('resolveBoardScan()');
  settleAllFrames(g);

  assert.equal(g.run('state.foundTargets.size'), 6);
  assert.equal(g.run('state.mode'), 'VICTORY_WAIT');
  assert.equal(g.run('state.grid.every(row => row.length === 4 && row.every(tile => !!tile && !!tile.letter))'), true,
    'no null holes remain on the board');
  assert.deepEqual(g.json('boardLetterMatrix()'), g.json('__matrixBefore'),
    'static board: the final match removes, shifts and spawns zero tiles');
  assert.equal(g.run('state.revealedClues[normalizeWord(state.targetWords[5])]'), undefined);
  assert.deepEqual(g.json('pendingVictory'), {
    level: 70,
    reward: 30,
    vipBoost: false,
    isMilestone: true,
    solved: 6,
    total: 6,
    bonus: 0,
    score: g.run('state.levelScore')
  });
  assert.equal(g.run('state.level'), 71);
  assert.equal(g.run('state.coins'), 100 + 30 + 50);
});

// ─────────────────────────────────────────────────────────────────────────────
// راهنمای پولی (۲۰ سکه): محافظت گام‌های میانی چندمرحله‌ای از خزانه‌ی اتفاقی،
// بازمحاسبه‌ی رایگان پس از حرکت خارج از مسیر و عدم کسر دوباره‌ی سکه.
// ─────────────────────────────────────────────────────────────────────────────

// ۴×۴: با لغزش سطر ۲ (index 1) یک بار به راست، «نان» عمودی در ستون ۰ ساخته می‌شود
// (واژه‌ی خزانه‌ی غیرهدف)؛ با لغزش دوم همان سطر یک بار دیگر به راست «کتاب» کامل می‌شود.
const MULTI_STEP_HINT_MATRIX = [
  ['ن', 'ژ', 'ژ', 'ژ'],
  ['ت', 'ک', 'ب', 'ا'],
  ['ن', 'ژ', 'ژ', 'ژ'],
  ['ژ', 'ژ', 'ژ', 'ژ']
];

// ۴×۴: واژه‌ی هدف «ساک» با یک لغزش ستون ۲ به بالا (index 2, dir -1) حل می‌شود؛
// لغزش خارج از مسیرِ سطر ۲ (index 1) یک خانه به راست واژه‌ی خزانه‌ی «ابر» را روی
// همان سطر می‌سازد (بدون هیچ واژه‌ی هدف). پس از ترکیدن «ابر» و پر شدن، راهنما
// باید رایگان از نو محاسبه شود.
const OFF_PATH_BONUS_MATRIX = [
  ['ژ', 'ژ', 'ک', 'ژ'],
  ['ب', 'ا', 'ژ', 'ر'],
  ['ژ', 'ژ', 'س', 'ا'],
  ['ن', 'ژ', 'ا', 'ژ']
];

// ۴×۴: «زمین» با +۲ یا −۲ روی سطر ۱ (index 0) ساخته می‌شود؛ مسیر +۱ گام اول واژه‌ی
// خزانه‌ی «ماه» را می‌سازد، ولی مسیر −۱ گام اول کاملاً بدون واژه‌ی خزانه است.
const TWO_STEP_DIRECTION_MATRIX = [
  ['م', 'ز', 'ن', 'ی'],
  ['ژ', 'ا', 'ژ', 'ژ'],
  ['ژ', 'ه', 'ژ', 'ژ'],
  ['ژ', 'ژ', 'ژ', 'ژ']
];

function hintBoardGame(matrix, targetWords, coins = 100) {
  const g = game();
  g.sandbox.testMatrix = matrix;
  g.sandbox.testTargets = targetWords;
  g.run(`
    gridSize = ${matrix.length};
    state.level = 12; state.boardNonce = 0;
    state.mode = 'IDLE'; state.inputLocked = false; state.cascadeDepth = 0;
    state.coins = ${coins}; state.levelScore = 0; state.levelWords = 0;
    state.targetWords = testTargets.slice(); state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.revealedClues = {};
    state.hint = null;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    sound.enabled = false;
    fxRing = () => {}; fxGlow = () => {}; fxConfetti = () => {}; fxBoardShake = () => {};
    window.__toasts = [];
    showToast = (msg, type) => window.__toasts.push({ msg, type });
  `);
  return g;
}

// تابع کمکی برای کشیدن واقعی اشاره‌گر (onPointerDown/Move/Up) در هارنس Node
function pointerSwipeCells(g, row, col, deltaCells, axis = 'ROW', onDragging) {
  g.sandbox.__swipeArgs = { row, col, deltaCells, axis };
  g.run(`(() => {
    const __L = getBoardLayout();
    refreshBoardRect();
    const __x = __L.x + __swipeArgs.col * __L.pitch + __L.tile / 2;
    const __y = __L.y + __swipeArgs.row * __L.pitch + __L.tile / 2;
    const __dx = __swipeArgs.axis === 'ROW' ? __swipeArgs.deltaCells * __L.pitch : 0;
    const __dy = __swipeArgs.axis === 'COL' ? __swipeArgs.deltaCells * __L.pitch : 0;
    onPointerDown({ clientX: __x, clientY: __y });
    onPointerMove({ clientX: __x + __dx, clientY: __y + __dy, type: 'mousemove' });
    window.__dragModeAfterMove = state.mode;
    window.__hintAliveDuringDrag = !!state.hint;
    onPointerUp();
  })()`);
  if (onDragging) onDragging(g.json('({ mode: window.__dragModeAfterMove, hintAlive: window.__hintAliveDuringDrag })'));
  return settleAllFrames(g);
}

// یک گام از نقشه‌ی راهنما را مثل کشیدن واقعیِ بازیکن اجرا می‌کند
function performHintStep(g, step) {
  if (step.axis === 'ROW') return pointerSwipeCells(g, step.index, 0, step.delta, 'ROW');
  return pointerSwipeCells(g, 0, step.index, step.delta, 'COL');
}

test('multi-step hint step 1 suppresses incidental bonus word, keeps board and hint 2→1, and step 2 completes target', () => {
  // کنترل بدون راهنما: «نان» روی ستونِ متقاطع ساخته شده و در لغزش عادی ثبت می‌شود؛
  // پس سکوتِ گام میانی در ادامه‌ی آزمون دقیقاً به محافظتِ گام‌های میانی راهنما نسبت داده می‌شود.
  const control = hintBoardGame(MULTI_STEP_HINT_MATRIX, ['کتاب']);
  control.run(`applyCyclicShift('ROW', 1, 1); consumeHintSwipe('ROW', 1, 1); resolveBoardScan(false);`);
  settleAllFrames(control);
  assert.equal(control.run(`state.claimedWords.has('نان')`), true,
    'control check: without hint protection, a crossing bonus word touching changed cells is credited');

  // حالا با راهنمای واقعی خریداری‌شده:
  const g = hintBoardGame(MULTI_STEP_HINT_MATRIX, ['کتاب'], 100);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 80, 'buying the 2-step hint costs 20 coins once');
  assert.deepEqual(g.json('({ axis: state.hint.axis, index: state.hint.index, dir: state.hint.dir, steps: state.hint.steps, remaining: state.hint.remaining, remainingSteps: state.hint.remainingSteps })'),
    { axis: 'ROW', index: 1, dir: 1, steps: 2, remaining: 2, remainingSteps: 2 });
  assert.equal(g.run('hintActionText(state.hint)'), 'سطر ۲ را ۲ بار به راست بکشید');

  // مرجع کاشی‌ها پیش از گام اول — برای اثبات اینکه حتی یک کاشی هم شکسته/جایگزین نشده است
  g.run('window.__tilesBeforeStep1 = state.grid.map(row => row.map(tile => tile));');

  let dragState = null;
  pointerSwipeCells(g, 1, 1, 1, 'ROW', s => { dragState = s; });
  assert.deepEqual(dragState, { mode: 'DRAGGING', hintAlive: true },
    'hint highlight stays alive while dragging the hinted line');

  assert.notEqual(g.run('state.hint'), null, 'hint is NOT cancelled on intermediate step');
  assert.equal(g.run('state.hint.remaining'), 1, 'remaining steps decrement 2 → 1');
  assert.equal(g.run('state.hint.remainingSteps'), 1, 'remainingSteps decrements 2 → 1');
  assert.equal(g.run('hintActionText(state.hint)'), 'سطر ۲ را ۱ بار به راست بکشید',
    'banner text updates to 1 remaining right swipe');
  assert.equal(g.run('state.piggyCount'), 0, 'incidental bonus never reaches the piggy bank');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus word recorded on intermediate step');
  assert.equal(g.run('state.claimedWords.size'), 0, 'no word claimed or shattered on intermediate step');
  assert.equal(g.run('state.levelScore'), 0, 'no score awarded on intermediate step');
  assert.equal(g.run('state.foundTargets.size'), 0, 'target not claimed early');
  assert.equal(g.json('collectNewMatches().length'), 0, 'collector suppresses non-target bonus words');
  assert.equal(g.run('state.grid.flat().every(tile => !tile.matched && !tile.locked)'), true,
    'no tile is marked for shatter/lock');
  assert.equal(g.run(`(() => {
    const beforeTiles = window.__tilesBeforeStep1.flat();
    const nowTiles = state.grid.flat();
    return nowTiles.length === 16 && beforeTiles.every(tile => nowTiles.includes(tile));
  })()`), true, 'every original tile object is still on the board (only shifted, never shattered or replaced)');
  assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), [
    ['ن', 'ژ', 'ژ', 'ژ'],
    ['ا', 'ت', 'ک', 'ب'],
    ['ن', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ژ']
  ], 'row 2 is shifted by exactly one step and nothing refilled');
  assert.equal(g.run('state.mode'), 'IDLE', 'board stays idle and ready for step 2');
  assert.equal(g.run('state.inputLocked'), false, 'input is not locked');
  assert.equal(g.run('state.coins'), 80, 'no extra coins spent');

  // گام دوم: همان سطر یک بار دیگر به راست ⇒ اسکن کامل عادی و حل هدف و پاک‌شدن راهنما
  pointerSwipeCells(g, 1, 1, 1, 'ROW');
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['کتاب'], 'promised target word is found on step 2');
  assert.equal(g.run(`state.claimedWords.has('کتاب')`), true, 'target word scored normally');
  assert.ok(g.run('state.levelScore') > 0, 'target word awarded score');
  assert.equal(g.run(`state.claimedWords.has('نان')`), false, 'interrupted bonus «نان» was never shattered/scored');
  assert.equal(g.run(`state.stageBonusWords.includes('نان')`), false, 'incidental «نان» never entered bonus list');
  assert.deepEqual(g.json('state.stageBonusWords'), ['تاب'],
    'only the fresh co-target bonus «تاب» formed by step 2 credits alongside «کتاب», never step-1 «نان»');
  assert.equal(g.run('state.piggyCount'), 1, 'piggy bank gains only the step-2 co-target bonus, not step-1 «نان»');
  assert.equal(g.run('state.hint'), null, 'active hint clears once target is found');
  assert.equal(g.run('state.grid.flat().every(tile => !!tile && !!tile.letter)'), true, 'board is full after refill');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

test('an early target match on a protected intermediate step scores normally and fulfills the hint', () => {
  // ردیف ۰ پس از لغزش −۱ واژه‌ی هدف «درخت» را می‌سازد؛ راهنما ۲ گامی در همان جهت −۱ است
  const solved = placement(4, 'ROW', 0, 0, 'درخت').matrix;
  const g = game();
  g.sandbox.solvedRowMatrix = solved;
  g.run(`gridSize = 4;
    const baseM = shiftLetterMatrix(solvedRowMatrix, 'ROW', 0, 1, 1);
    window.__baseLetters = baseM;
    state.level = 12; state.mode = 'IDLE'; state.inputLocked = false;
    state.targetWords = ['درخت']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.levelScore = 0; state.stageBonusWords = []; state.piggyCount = 0;
    state.grid = baseM.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    setActiveHint({ axis: 'ROW', index: 0, dir: -1, steps: 2, shift: -2, word: 'درخت', cells: [] });
  `);
  g.run(`applyCyclicShift('ROW', 0, -1); consumeHintSwipe('ROW', 0, -1); resolveBoardScan(false);`);
  assert.equal(g.run(`state.foundTargets.has('درخت')`), true, 'early target is matched and marked found');
  assert.equal(g.run(`state.claimedWords.has('درخت')`), true, 'early target is claimed and scored');
  assert.equal(g.run('state.hint'), null, 'hint is marked fulfilled and cleared immediately');
  settleAllFrames(g);
  assert.equal(g.run('state.grid.flat().every(tile => !!tile && !!tile.letter)'), true);
});

test('off-hint bonus shatter/refill never cancels the hint and recomputes it for free after settling', () => {
  const g = hintBoardGame(OFF_PATH_BONUS_MATRIX, ['ساک'], 100);
  g.run(`triggerHint(); window.__paidHint = state.hint;`);
  assert.equal(g.run('state.coins'), 80, 'initial hint costs 20 coins');
  assert.deepEqual(g.json('({ axis: state.hint.axis, index: state.hint.index, dir: state.hint.dir })'),
    { axis: 'COL', index: 2, dir: -1 }, 'hint initially points at column 3 (index 2) upward');

  // حرکت خارج از مسیر روی سطر دیگر (index 1) با کشیدن واقعی اشاره‌گر:
  // هم هنگام DRAGGING و هم در لغزش نادرست راهنما نباید پاک شود.
  let duringDrag = null;
  g.run(`window.__paidHintBeforeMove = state.hint;`);
  pointerSwipeCells(g, 1, 1, 1, 'ROW', s => { duringDrag = s; });
  assert.deepEqual(duringDrag, { mode: 'DRAGGING', hintAlive: true },
    'dragging a different row does NOT clear the active hint before commit');

  // واژه‌ی خزانه واقعاً شکسته و پاداش داده شده و تخته دوباره پر شده است
  assert.equal(g.run(`state.claimedWords.has('ابر')`), true, 'off-hint bonus word «ابر» actually shattered');
  assert.deepEqual(g.json('state.stageBonusWords'), ['ابر'], 'bonus word was banked');
  assert.equal(g.run('state.piggyCount'), 1, 'piggy bank gained the bonus word');
  assert.equal(g.run('state.foundTargets.size'), 0, 'no target word was found by the off-path move');

  // راهنما نه تنها پاک نشده، بلکه پس از نشستن تخته رایگان بازمحاسبه شده است
  assert.notEqual(g.run('state.hint'), null, 'active hint is still live after bonus refill');
  assert.equal(g.run('state.hint !== window.__paidHint'), true, 'hint object was recomputed on the settled board');
  assert.equal(g.run('state.hint.remainingSteps'), g.run('state.hint.steps'), 'fresh hint starts with full steps');
  assert.ok(g.run('state.hint.remainingSteps') >= 1, 'recomputed hint has a valid remaining step count');
  assert.equal(g.run('state.hint.needsRecompute'), false, 'recompute flag is consumed after recalculation');
  assert.match(g.run('hintActionText(state.hint)'), /^(قدم [۰-۹]+ از [۰-۹]+ • )?(سطر .+ را [۰-۹]+ بار به (راست|چپ) بکشید|ستون .+ را [۰-۹]+ بار به (بالا|پایین) بکشید)$/,
    'banner reflects the recomputed hint');
  assert.equal(g.run('state.coins'), 80, 'recomputation after refill cost ZERO coins');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);

  // همچنین حرکت خارج از مسیرِ بدون واژه هم راهنما را حذف نمی‌کند و رایگان به‌روز نگه می‌دارد
  g.run(`state.hint.needsRecompute = true; finishCascade();`);
  assert.notEqual(g.run('state.hint'), null, 'hint survives non-shattering settles too');
  assert.equal(g.run('state.coins'), 80, 'still no extra coin deduction');
});

test('tapping Hint while a hint is already active does not deduct another 20 coins and pulses the active hint', () => {
  const g = hintBoardGame(MULTI_STEP_HINT_MATRIX, ['کتاب'], 60);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 40, 'first tap charges 20 coins (60 → 40)');
  assert.equal(g.run('state.hint.remainingSteps'), 2);

  g.run('window.__firstHint = state.hint;');
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 40, 'second tap while active charges 0 coins');
  assert.equal(g.run('state.hint === window.__firstHint'), true, 'same active hint is kept (not reset)');
  assert.equal(g.run('state.hint.pulseAt > 0'), true, 're-tap triggers the gentle emphasis pulse');
  assert.equal(g.run('hintActionText(state.hint)'), 'سطر ۲ را ۲ بار به راست بکشید');

  // حتی بعد از انجام گام اول (۱ گام باقی‌مانده) تپ مجدد نباید شمارش را ریست یا سکه کم کند
  g.run(`applyCyclicShift('ROW', 1, 1); consumeHintSwipe('ROW', 1, 1);`);
  assert.equal(g.run('state.hint.remainingSteps'), 1);
  g.run('triggerHint()');
  assert.equal(g.run('state.hint.remainingSteps'), 1, 're-tap does NOT reset remaining steps');
  assert.equal(g.run('state.coins'), 40);

  // حتی وقتی موجودی سکه از ۲۰ کمتر است، راهنمای از پیش فعال مجانی پالس می‌گیرد
  g.run('state.coins = 5; triggerHint();');
  assert.equal(g.run('state.coins'), 5, 'no deduction and no negative coins');
  assert.notEqual(g.run('state.hint'), null, 'existing hint remains active with low balance');
  assert.deepEqual(g.json('window.__toasts'), [], 'no false "not enough coins" toast when hint is already paid');
  settleAllFrames(g);
});

test('2-step hint direction on 4×4 prefers the path with zero incidental bonus on step 1', () => {
  const g = hintBoardGame(TWO_STEP_DIRECTION_MATRIX, ['زمین'], 100);

  // بررسی مقدمه: +۱ واژه‌ی «ماه» را می‌سازد، −۱ هیچ واژه‌ای نمی‌سازد، و هر دو در نهایت «زمین» را می‌دهند
  assert.deepEqual(g.json(`scanLetterMatrix(shiftLetterMatrix(boardLetterMatrix(), 'ROW', 0, 1, 1)).map(m => m.word)`), ['ماه']);
  assert.deepEqual(g.json(`scanLetterMatrix(shiftLetterMatrix(boardLetterMatrix(), 'ROW', 0, -1, 1)).map(m => m.word)`), []);
  const finalPlus = g.json(`shiftLetterMatrix(boardLetterMatrix(), 'ROW', 0, 1, 2)`);
  const finalMinus = g.json(`shiftLetterMatrix(boardLetterMatrix(), 'ROW', 0, -1, 2)`);
  assert.deepEqual(finalPlus, finalMinus, '+2 and -2 reach the identical final board on 4×4');

  g.run('triggerHint()');
  assert.equal(g.run('state.hint.dir'), -1, 'solver chooses the clean (-1) direction over the bonus-forming (+1) path');
  assert.equal(g.run('state.hint.steps'), 2);
  assert.equal(g.run('hintActionText(state.hint)'), 'سطر ۱ را ۲ بار به چپ بکشید');

  // دنبال کردن هر دو گام به چپ: گام اول تمیز و محافظت‌شده، گام دوم «زمین» را حل می‌کند
  g.run(`applyCyclicShift('ROW', 0, -1); consumeHintSwipe('ROW', 0, -1); resolveBoardScan(false);`);
  assert.equal(g.run('state.hint && state.hint.remainingSteps'), 1);
  assert.equal(g.run('state.claimedWords.size'), 0, 'no bonus word formed or claimed on clean step 1');

  g.run(`applyCyclicShift('ROW', 0, -1); consumeHintSwipe('ROW', 0, -1); resolveBoardScan(false);`);
  settleAllFrames(g);
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['زمین']);
  assert.equal(g.run(`state.claimedWords.has('ماه')`), false, 'incidental «ماه» on the rejected path never scored');
  assert.equal(g.run('state.hint'), null, 'hint clears once «زمین» is solved');
});

// ─────────────────────────────────────────────────────────────────────────────
// راهنمای چندحرکتیِ هدف‌محور: نقشه‌ی دوخطی با محافظت گام میانی، تخته‌ی واقعی
// مرحله‌ی ۳۲ (برهم‌زدن دو محوره)، و حذف کامل حلقه‌ی بی‌پایان واژه‌ی خزانه.
// ─────────────────────────────────────────────────────────────────────────────

// ۴×۴: نقشه‌ی دوحرکتیِ «ستون ۳ یک خانه به بالا ← سطر ۱ یک خانه به چپ» که
// گام اولش واژه‌ی خزانه‌ی «تاب» را می‌سازد؛ گام میانی باید ساکت بماند و
// گام دوم «کتاب» را کامل کند.
const CROSS_LINE_HINT_MATRIX = [
  ['ک', 'ژ', 'ا', 'ت'],
  ['ن', 'ب', 'ژ', 'ژ'],
  ['ژ', 'ژ', 'ژ', 'ا'],
  ['ن', 'ژ', 'ژ', 'ژ']
];

// ۴×۴: «کتاب» فقط با ۴ حرکت قابل ساخت است (عمق مجاز ۳ نیست)، ولی لغزش سطر ۳
// به راست واژه‌ی خزانه‌ی «نان» را می‌سازد — طعمه‌ی حلقه‌ی قدیمی راهنما.
const UNREACHABLE_TARGET_MATRIX = [
  ['ک', 'ت', 'ا', 'ب'],
  ['ن', 'ژ', 'ژ', 'ژ'],
  ['ژ', 'ژ', 'ژ', 'ا'],
  ['ن', 'ژ', 'ژ', 'ژ']
];

test('2-line hint plan shows step prefixes, suppresses intermediate bonus, advances highlight, and completes target on step 2', () => {
  // کنترل بدون راهنما: «تاب» روی سطرِ متقاطع ساخته شده و در لغزش عادی ثبت می‌شود؛
  // سکوتِ گام میانی با راهنمای فعال پس از این، اثبات محافظتِ گام میانی است.
  const control = hintBoardGame(CROSS_LINE_HINT_MATRIX, ['کتاب']);
  control.run(`applyCyclicShift('COL', 1, -1); consumeHintSwipe('COL', 1, -1); resolveBoardScan(false);`);
  settleAllFrames(control);
  assert.equal(control.run(`state.claimedWords.has('تاب')`), true,
    'control check: without hint protection, a crossing bonus word touching changed cells is credited');

  const g = hintBoardGame(CROSS_LINE_HINT_MATRIX, ['کتاب'], 100);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 80, '2-move hint costs 20 coins once');
  assert.equal(g.run('state.activeHint === state.hint'), true, 'state.activeHint aliases state.hint');
  assert.deepEqual(g.json(`({
    totalSteps: state.activeHint.totalSteps,
    currentStepIndex: state.activeHint.currentStepIndex,
    targetWord: state.activeHint.targetWord,
    plan: state.activeHint.plan
  })`), {
    totalSteps: 2,
    currentStepIndex: 0,
    targetWord: 'کتاب',
    plan: [
      { axis: 'COL', index: 1, delta: -1 },
      { axis: 'ROW', index: 0, delta: -1 }
    ]
  });
  assert.equal(g.run('hintActionText(state.activeHint)'), 'قدم ۱ از ۲ • ستون ۳ را ۱ بار به بالا بکشید');
  assert.deepEqual(g.json(`({ axis: state.hint.axis, index: state.hint.index, dir: state.hint.dir, steps: state.hint.steps, remainingSteps: state.hint.remainingSteps })`),
    { axis: 'COL', index: 1, dir: -1, steps: 1, remainingSteps: 1 });

  g.run('window.__tilesBeforeStep1 = state.grid.map(row => row.map(tile => tile));');

  // گام ۱: ستون ۳ یک خانه به بالا — «تاب» ساخته می‌شود اما باید ساکت بماند
  performHintStep(g, { axis: 'COL', index: 1, delta: -1 });
  assert.notEqual(g.run('state.hint'), null, 'hint stays alive after step 1');
  assert.equal(g.run('state.hint.currentStepIndex'), 1, 'plan advances to move 2');
  assert.deepEqual(g.json(`({ axis: state.hint.axis, index: state.hint.index, dir: state.hint.dir, steps: state.hint.steps, remainingSteps: state.hint.remainingSteps })`),
    { axis: 'ROW', index: 0, dir: -1, steps: 1, remainingSteps: 1 }, 'highlight moves to move 2 line immediately');
  assert.equal(g.run('hintActionText(state.hint)'), 'قدم ۲ از ۲ • سطر ۱ را ۱ بار به چپ بکشید');
  assert.deepEqual(g.json('scanLetterMatrix(boardLetterMatrix()).map(m => m.word)'), ['تاب'],
    'intermediate board really contains the incidental bonus word');
  assert.equal(g.json('collectNewMatches().length'), 0, 'protected intermediate suppresses the bonus word');
  assert.equal(g.run('state.claimedWords.size'), 0, 'no word claimed or shattered on step 1');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus recorded on step 1');
  assert.equal(g.run('state.piggyCount'), 0, 'vault stays untouched on step 1');
  assert.equal(g.run('state.levelScore'), 0, 'no score awarded on step 1');
  assert.equal(g.run('state.foundTargets.size'), 0, 'target not claimed early');
  assert.equal(g.run('state.grid.flat().every(tile => !tile.matched && !tile.locked)'), true,
    'no tile is marked for shatter/lock on step 1');
  assert.equal(g.run(`(() => {
    const beforeTiles = window.__tilesBeforeStep1.flat();
    const nowTiles = state.grid.flat();
    return nowTiles.length === 16 && beforeTiles.every(tile => nowTiles.includes(tile));
  })()`), true, 'every original tile object stays on the board (only shifted, never refilled)');
  assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), [
    ['ک', 'ب', 'ا', 'ت'],
    ['ن', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ا'],
    ['ن', 'ژ', 'ژ', 'ژ']
  ], 'column 3 is shifted up by exactly one step and nothing refilled');
  assert.equal(g.run('state.mode'), 'IDLE', 'board stays idle and ready for step 2');
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('state.coins'), 80, 'no extra coins spent');

  // گام ۲: سطر ۱ یک خانه به چپ — اسکن کامل، «کتاب» ساخته و راهنما پاک می‌شود
  performHintStep(g, { axis: 'ROW', index: 0, delta: -1 });
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['کتاب'], 'promised target word is found on step 2');
  assert.equal(g.run(`state.claimedWords.has('کتاب')`), true, 'target word scored normally');
  assert.ok(g.run('state.levelScore') > 0, 'target word awarded score');
  assert.equal(g.run('state.hint'), null, 'active hint clears once target is found');
  assert.equal(g.run('state.activeHint'), null, 'activeHint alias is cleared too');
  assert.equal(g.run('state.grid.flat().every(tile => !!tile && !!tile.letter)'), true, 'board is full after refill');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

test('Level 80 explicit two-axis sandbox: Hint preserves its real 2-move target plan', () => {
  const g = game();
  g.run(`
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    fxRing = () => {}; fxGlow = () => {}; fxConfetti = () => {}; fxBoardShake = () => {};
    sound.enabled = false;
    let hintNonce = 0;
    for (; hintNonce < 240; hintNonce++) {
      loadLevel(80, hintNonce, { rows: 4, cols: 4, lengths: [4, 4, 4, 4], minShifts: 2, maxShifts: 3 });
      const candidate = findBestHintMove();
      if (candidate && candidate.plan.length === 2 && candidate.solvedCount === 1) break;
    }
    state.coins = 100; state.hint = null;
    state.foundTargets = new Set(); state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.levelScore = 0; state.stageBonusWords = []; state.piggyCount = 0;
    window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });
  `);

  const boardInfo = g.json('({ targets: state.targetWords, level: state.level, moves: buildLevelBoard(80, 0, { rows: 4, cols: 4, lengths: [4, 4, 4, 4], minShifts: 2, maxShifts: 3 }).moves })');
  assert.equal(boardInfo.level, 80);
  assert.ok(boardInfo.moves.some(m => m.axis === 'ROW') && boardInfo.moves.some(m => m.axis === 'COL'),
    'Level 80 board is scrambled with alternating ROW and COL shifts');

  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 80, 'hint costs 20 coins once');
  assert.deepEqual(g.json('window.__toasts'), [], 'no failure toast on a solvable Level 80 board');

  const hint = g.json(`({
    plan: state.activeHint.plan,
    totalSteps: state.activeHint.totalSteps,
    currentStepIndex: state.activeHint.currentStepIndex,
    targetWord: state.activeHint.targetWord,
    word: state.activeHint.word,
    depth: state.activeHint.depth
  })`);
  assert.equal(hint.plan.length, 2, 'Level 80 hint is a real 2-move plan (never a bonus-only word)');
  assert.equal(hint.totalSteps, 2);
  assert.equal(hint.currentStepIndex, 0);
  assert.equal(hint.depth, 2);
  assert.ok(boardInfo.targets.includes(hint.targetWord), 'promised word is one of the stage target words');
  assert.equal(boardInfo.targets.includes(hint.word), true);
  assert.equal(hint.plan[0].axis === hint.plan[1].axis && hint.plan[0].index === hint.plan[1].index, false,
    'the two moves are on distinct lines');
  assert.match(g.run('hintActionText(state.activeHint)'),
    /^قدم ۱ از ۲ • (سطر|ستون) [۰-۹]+ را [۰-۹]+ بار به (راست|چپ|بالا|پایین) بکشید$/);

  const firstStep = hint.plan[0];
  const secondStep = hint.plan[1];

  performHintStep(g, firstStep);
  assert.notEqual(g.run('state.activeHint'), null, 'hint survives step 1');
  assert.equal(g.run('state.activeHint.currentStepIndex'), 1, 'plan advances cleanly to step 2');
  assert.equal(g.run('state.activeHint.axis'), secondStep.axis, 'highlight follows move 2 line axis');
  assert.equal(g.run('state.activeHint.index'), secondStep.index, 'highlight follows move 2 line index');
  assert.equal(g.run('hintActionText(state.activeHint)').startsWith('قدم ۲ از ۲ • '), true,
    'banner updates to step 2 of 2');
  assert.equal(g.run('state.foundTargets.size'), 0, 'no target word solved on step 1');
  assert.equal(g.json('state.stageBonusWords.length'), 0, 'no incidental bonus banked on step 1');
  assert.equal(g.run('state.claimedWords.size'), 0, 'no incidental bonus shattered on step 1');
  assert.equal(g.run('state.piggyCount'), 0, 'vault stays untouched on step 1');
  assert.equal(g.run('state.levelScore'), 0, 'no score awarded on step 1');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);

  performHintStep(g, secondStep);
  assert.equal(g.run('state.foundTargets.size'), 1, 'found.size increases by exactly 1');
  assert.equal(g.run(`state.foundTargets.has(${JSON.stringify(hint.targetWord)})`), true,
    'promised target word is completed on step 2');
  assert.equal(g.run(`state.claimedWords.has(${JSON.stringify(hint.targetWord)})`), true,
    'target word scored normally');
  assert.ok(g.run('state.levelScore') > 0, 'target word awarded score');
  assert.equal(g.run('state.activeHint'), null, 'activeHint clears once the target word is found');
  assert.equal(g.run('state.hint'), null);
  assert.equal(g.run('state.grid.flat().every(tile => !!tile && !!tile.letter)'), true, 'board is full after refill');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('state.coins'), 80, 'no extra coins spent');
});

test('Hint never suggests bonus-only moves and never charges when no target path exists within the solver depth limit', () => {
  const g = hintBoardGame(UNREACHABLE_TARGET_MATRIX, ['کتاب'], 100);

  // پیش‌شرط: یک حرکت خزانه‌ی «نان» را می‌سازد، ولی «کتاب» در عمق مجاز (≤۳) ساختنی نیست
  assert.deepEqual(g.json(`scanLetterMatrix(shiftLetterMatrix(boardLetterMatrix(), 'ROW', 2, 1, 1)).map(m => m.word)`), ['نان']);
  assert.equal(g.run('findBestHintMove()'), null, 'no target path exists within depth 3');

  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 100, 'no 20-coin deduction when no target path exists');
  assert.equal(g.run('state.hint'), null, 'no hint starts (bonus-only move is never recommended)');
  assert.equal(g.run('state.activeHint'), null);
  const toasts = g.json('window.__toasts');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, 'مسیر مستقیم پیدا نشد؛ از چینش مجدد استفاده کنید');
  assert.deepEqual(g.json('state.grid.map(row => row.map(t => t.letter))'), UNREACHABLE_TARGET_MATRIX,
    'board is left untouched');

  // تپ‌های بعدی هم همین رفتار را دارند؛ هرگز حلقه‌ی راهنمای خزانه شکل نمی‌گیرد
  g.run('triggerHint(); triggerHint();');
  assert.equal(g.run('state.coins'), 100, 'still zero coins charged');
  assert.equal(g.run('state.hint'), null, 'still no hint');
  assert.equal(g.json('window.__toasts').length, 3, 'each tap shows the helpful toast once');
  assert.equal(g.json('window.__toasts').every(t => t.msg === 'مسیر مستقیم پیدا نشد؛ از چینش مجدد استفاده کنید'), true);
});

test('free auto-recompute clears the hint cleanly when the board has no reachable target path', () => {
  const g = hintBoardGame(OFF_PATH_BONUS_MATRIX, ['ساک'], 100);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 80, 'initial hint costs 20 coins');
  assert.notEqual(g.run('state.hint'), null);

  // تخته را دستی به چیدمانی ببر که هدف در عمق مجاز ساختنی نیست ولی واژه‌ی خزانه هست
  g.sandbox.unreachableMatrix = UNREACHABLE_TARGET_MATRIX;
  g.run(`state.targetWords = ['کتاب']; state.foundTargets = new Set();
    state.grid = unreachableMatrix.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
    state.hint.needsRecompute = true;
    finishCascade();`);

  assert.equal(g.run('state.hint'), null, 'hint is cleared instead of looping on bonus words');
  assert.equal(g.run('state.activeHint'), null);
  assert.equal(g.run('state.coins'), 80, 'clearing a recomputed hint never charges or refunds');
  assert.deepEqual(g.json('window.__toasts'), [], 'no misleading toast during free auto-recompute');
});

test('free off-path auto-recomputes are capped at 2 per paid hint and then the hint clears', () => {
  const g = hintBoardGame(MULTI_STEP_HINT_MATRIX, ['کتاب'], 100);
  g.run('triggerHint()');
  assert.equal(g.run('state.coins'), 80);
  assert.equal(g.run('state.hint.freeRecomputes'), 0);

  for (const expected of [1, 2]) {
    g.run('state.hint.needsRecompute = true; finishCascade();');
    assert.notEqual(g.run('state.hint'), null, `free recompute ${expected} keeps the hint alive`);
    assert.equal(g.run('state.hint.freeRecomputes'), expected, 'free recompute counter increments');
    assert.equal(g.run('state.coins'), 80, 'free recomputes never cost coins');
    assert.equal(g.run('state.hint.needsRecompute'), false, 'recompute flag is consumed');
  }

  g.run('state.hint.needsRecompute = true; finishCascade();');
  assert.equal(g.run('state.hint'), null, 'third off-path settle hits the hard cap and clears the hint');
  assert.equal(g.run('state.coins'), 80, 'no extra coins ever deducted');
  assert.equal(g.run('state.mode'), 'IDLE');
});

// ─────────────────────────────────────────────────────────────────────────────
// ROYAL PERSIAN VAULT DOOR — Daily Challenge 3D vault state machine
// ─────────────────────────────────────────────────────────────────────────────

function vaultGame() {
  let now = 100000, frames = [], nextTimerId = 1;
  const timers = new Map();
  const elements = new Map();
  const paint = new Proxy({}, { get: () => () => {} });

  function makeClassList() {
    const set = new Set();
    return {
      add(...names) { names.forEach(name => set.add(name)); },
      remove(...names) { names.forEach(name => set.delete(name)); },
      toggle(name, force) {
        if (force === undefined) {
          if (set.has(name)) { set.delete(name); return false; }
          set.add(name); return true;
        }
        if (force) { set.add(name); return true; }
        set.delete(name); return false;
      },
      contains(name) { return set.has(name); },
      _set: set
    };
  }

  function makeElement(id) {
    return {
      id: id || '',
      style: {},
      dataset: {},
      classList: makeClassList(),
      children: [],
      textContent: '',
      innerHTML: '',
      attributes: {},
      getContext: () => paint,
      listeners: {},
      addEventListener(type, fn) {
        if (!this.listeners[type]) this.listeners[type] = [];
        this.listeners[type].push(fn);
      },
      removeEventListener(type, fn) {
        const list = this.listeners[type];
        if (!list) return;
        const index = list.indexOf(fn);
        if (index !== -1) list.splice(index, 1);
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      appendChild(child) { this.children.push(child); return child; },
      insertBefore(child) { this.children.unshift(child); return child; },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      removeAttribute(name) { delete this.attributes[name]; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 }),
      clientWidth: 400, clientHeight: 400,
      offsetWidth: 400, offsetHeight: 400,
      focus() {},
      closest() { return null; }
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  }
  function schedule(fn, delay, repeat) {
    const id = nextTimerId++;
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { fn, at: now + ms, delay: ms, repeat: repeat ? Math.max(1, ms) : 0 });
    return id;
  }
  function clearTimer(id) { timers.delete(id); }
  const store = new Map();
  const sandbox = {
    console, innerWidth: 360, innerHeight: 640, devicePixelRatio: 2,
    document: {
      getElementById: element,
      querySelector: selector => element(String(selector)),
      querySelectorAll: () => [],
      createElement: tag => makeElement(tag),
      createDocumentFragment: () => makeElement('fragment'),
      addEventListener() {},
      body: makeElement('body'),
      hidden: false
    },
    performance: { now: () => now },
    addEventListener() {},
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    clearTimeout: clearTimer,
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearInterval: clearTimer,
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame() {},
    localStorage: {
      getItem: key => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: key => store.delete(key)
    },
    navigator: { vibrate() { return true; } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    URLSearchParams,
    location: { search: '', hash: '', origin: 'http://localhost', pathname: '/' },
    history: { replaceState() {} }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  run(words);
  run(script);
  run(`
    state.soundOn = false;
    activeScreen = 'game';
    globalThis.__vaultSfx = [];
    globalThis.__vaultHaptics = [];
    celebrateWord = () => {};
    addDiscoveredWordPill = () => {};
    updateHUD = () => {};
    saveProgress = () => {};
    fxShards = () => {}; fxSparks = () => {}; fxRing = () => {}; fxGlow = () => {};
    fxConfetti = () => {}; fxOrb = () => {}; fxTilePopWave = () => {};
    announceCascade = () => {};
    SFX.landTick = () => {};
    SFX.targetChime = () => {};
    SFX.victoryFanfare = () => {};
    SFX.playVaultBoltUnlock = n => { __vaultSfx.push(['bolt', n]); };
    SFX.playVaultDoorOpen = () => { __vaultSfx.push(['door']); };
    triggerHaptic = kind => { __vaultHaptics.push(kind); };
    buildObjectiveSlots = () => {};
    resizeCanvas = () => {};
    positionFeedbackZones = () => {};
    positionToastLayer = () => {};
    wakeBoardLoop = () => {};
    showToast = () => {};
    pulseStageClearCard = () => {};
    const __realFlush = flushProgress;
    flushProgress = () => {};
    rememberTargetWords = () => {};
    syncMenuHUD = () => {};
    royalRefreshMedallion = () => {};
    // Pin the Daily test clock to a fixed date with 3 non-overlapping riddle targets
    // (some calendar dates e.g. 2026-12-31 draw «اواز» and «اوا» where اوا is a substring
    // of اواز, which breaks single-word placement fixtures independent of engine changes).
    royalTodayKey = () => '2026-12-15';
    planNewSlotsRefill = cells => cells.map(row => row.map(cell => ({ ...cell, letter: cell.letter || 'ژ' })));
    planSolvableRefill = cells => cells.map(row => row.map(cell => ({ ...cell, letter: cell.letter || 'ژ' })));
    globalThis.__originals = { checkLevelCompletion, planNewSlotsRefill, planSolvableRefill, flushProgress: __realFlush };
  `);

  function runTimersUntil(target) {
    let guard = 0;
    while (guard++ < 4000) {
      let nextId = null, nextAt = Infinity;
      for (const [id, timer] of timers) {
        if (timer.at <= target && timer.at < nextAt) { nextAt = timer.at; nextId = id; }
      }
      if (nextId === null) break;
      const timer = timers.get(nextId);
      now = Math.max(now, timer.at);
      if (timer.repeat) timer.at = now + timer.repeat;
      else timers.delete(nextId);
      timer.fn();
    }
    if (target > now) now = target;
    return guard;
  }

  return {
    run, sandbox, elements,
    json: code => JSON.parse(JSON.stringify(run(code))),
    frame(ms) {
      const target = now + ms;
      now = target;
      const pending = frames;
      frames = [];
      pending.forEach(callback => callback(now));
      runTimersUntil(target);
    },
    tick(ms) {
      return runTimersUntil(now + ms);
    },
    get pendingFrames() { return frames.length; },
    hasClass(id, name) { return element(id).classList.contains(name); },
    dispatch(id, type, event) {
      const el = element(id);
      const list = (el.listeners && el.listeners[type]) || [];
      list.forEach(fn => fn(event));
    },
    unlocked() { return element('game-screen').dataset.vaultUnlocked; },
    boltUnlocked(n) { return element('vaultBolt' + n).classList.contains('is-unlocked'); },
    sfx() { return JSON.parse(JSON.stringify(run('__vaultSfx'))); },
    haptics() { return JSON.parse(JSON.stringify(run('__vaultHaptics'))); },
    placeDailyWord(word, row) {
      run(`(() => {
        const N = gridSize;
        const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
        const word = ${JSON.stringify(word)};
        [...word].forEach((ch, k) => { matrix[${row}][N - 1 - k] = ch; });
        state.grid = matrix.map((r, ri) => r.map((letter, ci) => createTile(letter, ri, ci)));
        state.mode = 'IDLE';
        state.inputLocked = false;
      })()`);
    },
    settleWord(word, row, expectedFound, stopOnVaultTimer) {
      this.placeDailyWord(word, row);
      run('resolveBoardScan()');
      for (let i = 0; i < 400; i++) {
        this.frame(16);
        const found = run('dailyRuntime.foundTargets.length');
        const idle = run('state.mode') === 'IDLE';
        const pendingVault = run('vaultRuntime.timers.length');
        if (found >= expectedFound && idle && (stopOnVaultTimer ? pendingVault > 0 : pendingVault === 0)) return i + 1;
      }
      throw new Error('daily cascade did not settle');
    }
  };
}

test('Daily vault activates locked (0/3) and target words retract bolts 1 → 2 → 3 with the grand door swing into the in-vault reward', () => {
  const g = vaultGame();
  g.run('royalStartDailyChallenge()');

  assert.equal(g.run('dailyRuntime.active'), true);
  assert.equal(g.hasClass('game-screen', 'is-daily-vault'), true, 'Daily mode activates the vault');
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), false);
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), false);
  assert.equal(g.unlocked(), '0', 'vault starts with 0 bolts unlocked');
  assert.deepEqual([1, 2, 3].map(n => g.boltUnlocked(n)), [false, false, false]);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false);

  const targets = g.json('dailyRuntime.targetWords');
  assert.equal(targets.length, 3);

  // Word 1 → bolt #1 retracts, emerald-gold gem lights up.
  g.settleWord(targets[0], 0, 1, false);
  assert.equal(g.unlocked(), '1');
  assert.deepEqual([1, 2, 3].map(n => g.boltUnlocked(n)), [true, false, false]);
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), false, 'door stays transform-free during play');
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), false);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false);

  // Word 2 → bolt #2 retracts, seam leak state (data-vault-unlocked="2").
  g.settleWord(targets[1], 1, 2, false);
  assert.equal(g.unlocked(), '2');
  assert.deepEqual([1, 2, 3].map(n => g.boltUnlocked(n)), [true, true, false]);
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), false);
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), false);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false);

  // Word 3 → bolt #3 retracts + side lever unlatches; door swing waits 240ms.
  g.settleWord(targets[2], 2, 3, true);
  assert.equal(g.unlocked(), '3');
  assert.deepEqual([1, 2, 3].map(n => g.boltUnlocked(n)), [true, true, true]);
  assert.equal(g.hasClass('vaultHandle', 'is-unlatched'), true, 'side lever unlatches on unlock');
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), false, 'door swing waits for the 240ms unlatch beat');
  assert.equal(g.hasClass('game-screen', 'is-vault-unlatching'), true, 'unlatch beat starts at once');
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), false);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false, 'victory modal waits for the vault sequence');

  assert.equal(g.run('boardLoop.frozen'), true, 'board canvas is parked the instant the sequence starts');

  // 240ms → the door swings away.
  g.tick(239);
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), false, 'unlatch beat lasts 240ms');
  g.tick(1);
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), true, 'door swing starts after 240ms');
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), false);

  // 880ms → the door has cleared; only then do the rewards pop in.
  g.tick(639);
  assert.equal(g.hasClass('game-screen', 'is-vault-reward'), false, 'rewards wait for the door');
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), false);
  g.tick(1);
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), true, 'vault is fully open at 880ms');
  assert.equal(g.hasClass('game-screen', 'is-vault-reward'), true, 'reward showcase appears');
  assert.equal(g.hasClass('game-screen', 'is-vault-unlatching'), false, 'swing hints are dropped');
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), false, 'swing hints are dropped');

  // The open vault stays center-stage: no modal until the player claims.
  g.tick(10000);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false, 'nothing covers the treasury unprompted');
  assert.equal(g.run('vaultClaimReward()'), true);
  g.tick(1080 + 949);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false, 'modal follows 950ms after the last coin');
  g.tick(1);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), true, 'victory modal follows the collection');
  assert.equal(g.run('state.mode'), 'VICTORY');

  const sfx = g.sfx();
  assert.deepEqual(sfx.filter(item => item[0] === 'bolt').map(item => item[1]), [1, 2, 3], 'rising bolt SFX 1 → 2 → 3');
  assert.equal(sfx.filter(item => item[0] === 'door').length, 1, 'door-open SFX fires once');
  assert.ok(g.haptics().includes('success'), 'victory haptic fires');
  assert.ok(g.haptics().includes('heavy'), 'door swing haptic fires');
});

test('leaving Daily for Campaign clears every vault class, bolt, lever and pending door timer', () => {
  const g = vaultGame();
  g.run('royalStartDailyChallenge()');
  const targets = g.json('dailyRuntime.targetWords');
  g.settleWord(targets[0], 0, 1, false);
  g.settleWord(targets[1], 1, 2, false);
  g.settleWord(targets[2], 2, 3, true);

  // Start the 3D swing, then exit mid-sequence (before the rewards appear).
  g.tick(240);
  assert.equal(g.hasClass('game-screen', 'is-vault-opening'), true);
  assert.ok(g.run('vaultRuntime.timers.length') > 0, 'door timers are pending');

  g.run('exitPracticeMode()');

  assert.equal(g.run('dailyRuntime.active'), false, 'daily runtime is torn down');
  assert.equal(g.run('state.practiceLevel'), null, 'campaign practice snapshot is restored');
  for (const cls of ['is-daily-vault', 'is-vault-unlatching', 'is-vault-opening', 'is-vault-open', 'is-vault-reward']) {
    assert.equal(g.hasClass('game-screen', cls), false, `${cls} is cleared`);
  }
  assert.equal(g.unlocked(), '0', 'data-vault-unlocked resets to 0');
  assert.deepEqual([1, 2, 3].map(n => g.boltUnlocked(n)), [false, false, false], 'all bolts lock again');
  assert.equal(g.hasClass('vaultHandle', 'is-unlatched'), false, 'lever resets');
  assert.equal(g.run('vaultRuntime.timers.length'), 0, 'pending vault timers are cancelled');
  assert.equal(g.run('boardLoop.frozen'), false, 'Campaign board paints again');

  // Advancing time after exit must never open the Daily result modal.
  g.tick(3000);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false, 'cancelled door sequence never opens the modal');
  assert.equal(g.hasClass('game-screen', 'is-daily-vault'), false, 'Campaign stays vault-free');
});

test('Daily has no move limit: play continues past 12 moves and a late solve still wins', () => {
  const g = vaultGame();
  g.run('royalStartDailyChallenge()');
  const targets = g.json('dailyRuntime.targetWords');
  g.settleWord(targets[0], 0, 1, false);

  g.run('dailyRuntime.movesUsed = 40; dailyRuntime.moveLog = Array(40).fill("step"); onDailyCascadeSettled();');
  g.tick(3000);
  assert.equal(g.run('dailyRuntime.status'), 'playing');
  assert.equal(g.run('dailyRuntime.finished'), false);
  assert.equal(g.run('state.inputLocked'), false, 'input stays open');
  assert.equal(g.run('noteDailyMove()'), 'step', 'further moves are still accepted');
  assert.equal(g.run('dailyRuntime.movesUsed'), 41);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false, 'no failure modal');
  assert.equal(g.run('goldenLoadRecord(royalTodayKey()).movesUsed'), 41, 'count is saved unclamped');

  g.settleWord(targets[1], 1, 2, false);
  g.settleWord(targets[2], 2, 3, true);
  g.tick(3000);
  assert.equal(g.run('dailyRuntime.status'), 'won');
  assert.equal(g.run('dailyRuntime.medal'), 'silver');
  assert.equal(g.hasClass('game-screen', 'is-vault-reward'), true);
  g.run('vaultClaimReward()');
  g.tick(3000);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), true);
  const entries = g.json("JSON.parse(localStorage.getItem('charkhvazheh_daily_lb_' + royalTodayKey()))");
  assert.equal(entries[0].movesUsed, 41, 'leaderboard accepts long solves');
  assert.ok(g.run('goldenShareText(goldenLoadRecord(royalTodayKey()))').split('\n').some(line => Array.from(line).length === 12 && /^(🟩|🟦)+$/u.test(line)),
    'long share strip is compacted to 12 cells');
});

test('a record locked out under the old 12-move rules resumes as playable', () => {
  const g = vaultGame();
  g.run('royalStartDailyChallenge()');
  const targets = g.json('dailyRuntime.targetWords');
  g.settleWord(targets[0], 0, 1, false);
  g.run('exitPracticeMode()');
  g.run(`(() => {
    const raw = JSON.parse(localStorage.getItem(GOLDEN_STORE_KEY));
    const board = goldenBuildPuzzle(royalTodayKey(), goldenTargetWordsFor(royalTodayKey())).map(row => row.join(''));
    Object.assign(raw.records[royalTodayKey()], { status: 'lost', movesUsed: 12, board });
    localStorage.setItem(GOLDEN_STORE_KEY, JSON.stringify(raw));
  })()`);

  g.run('royalStartDailyChallenge()');
  assert.equal(g.run('dailyRuntime.status'), 'playing');
  assert.equal(g.run('dailyRuntime.finished'), false);
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('dailyRuntime.movesUsed'), 12);
  assert.equal(g.unlocked(), '1', 'found word is kept');
});

test('vault markup and CSS keep the 3D door contract strictly scoped to Daily mode', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'game.css'), 'utf8');

  for (const id of ['vaultStage', 'vaultMouth', 'vaultChamber', 'vaultOuter', 'vaultDoor', 'vaultBezel', 'vaultHandle']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} exists in index.html`);
  }
  assert.match(css, /:is\(\.is-vault-unlatching, \.is-vault-opening\) \.vault-mouth\s*\{[^}]*perspective:\s*1400px/s);
  assert.doesNotMatch(css, /#game-screen\.is-daily-vault \.vault-mouth\s*\{[^}]*perspective/s, 'no 3D during play');
  assert.match(css, /#game-screen\.is-daily-vault \.vault-door\s*\{[^}]*transform:\s*none;[^}]*transform-origin:\s*right center;/s);
  assert.match(css, /\.is-vault-opening \.vault-door,\s*#game-screen\.is-daily-vault\.is-vault-open \.vault-door\s*\{[^}]*transform:\s*rotateY\(92deg\);[^}]*opacity:\s*0;[^}]*visibility:\s*hidden;[^}]*pointer-events:\s*none/s);
  assert.match(css, /\.is-vault-opening \.vault-door\s*\{[^}]*contain:\s*layout paint;[^}]*transform 620ms cubic-bezier\(0\.25, 0\.85, 0\.3, 1\)/s);
  assert.doesNotMatch(css, /preserve-3d/, 'the swinging layer is flat');
  assert.match(css, /#game-screen\.is-daily-vault \.vault-chamber\s*\{[^}]*pointer-events:\s*none;[^}]*visibility:\s*hidden;[^}]*opacity:\s*0;/s);
  assert.match(css, /#game-screen\.is-daily-vault\[data-vault-unlocked="2"\] \.vault-seam-leak/);
  assert.doesNotMatch(css, /locked-fail/, 'no lockout styling remains');
  assert.doesNotMatch(html, /dailyMoveTrack|vaultDial|۱۲ حرکت/, 'no bottom wheel drawer or move-limit copy');
  assert.match(css, /backface-visibility:\s*hidden/);
  assert.doesNotMatch(css, /\.vault-cabinet[^{}]*\{[^}]*(transform|animation)\s*:/s, 'the cabinet never shrinks, shifts or shakes');
  assert.match(css, /\.vault-loot,\s*\.vault-handle \{ display: none; \}/, 'Campaign never renders the reward showcase');

  // mobile GPU budget: no backface slab, no blur filters, no looping light show
  const vaultDom = html.slice(html.indexOf('id="vaultStage"'), html.indexOf('<!-- /.vault-cabinet -->'));
  assert.ok(vaultDom.length > 1000);
  assert.doesNotMatch(vaultDom, /<filter|feGaussianBlur|feDropShadow|backdrop-filter/);
  assert.doesNotMatch(html, /vault-door-back|vault-door-edge|vault-mote|vault-rays/);
  const golden = fs.readFileSync(path.join(__dirname, '..', 'css', 'daily-golden.css'), 'utf8');
  assert.match(golden, /#game-screen\.daily-mode:is\(\[data-vault-unlocked="1"\], \[data-vault-unlocked="2"\], \[data-vault-unlocked="3"\]\) \.vault-deadbolt--1 \.vdb-bolt[\s\S]*?transform:\s*translateX\(18px\)/, 'the three physical deadbolts retract as words are solved');
  const vaultCss = golden.slice(0, golden.indexOf('RESULT OVERLAY CHROME'));
  assert.ok(vaultCss.length > 1000);
  assert.doesNotMatch(vaultCss, /feTurbulence|feGaussianBlur|[^-]filter:\s*drop-shadow\(0 0/, 'no SVG-filter textures in the vault');
  assert.doesNotMatch(golden, /vault[A-Za-z]*(Spin|Pulse)[^;{]*infinite/, 'the open treasury is static');
});

// ─────────────────────────────────────────────────────────────────────────────
// IN-VAULT REWARD CLAIM — coins + diamonds are paid once, on the button only
// ─────────────────────────────────────────────────────────────────────────────

function openDailyVault(moves) {
  const g = vaultGame();
  g.run('flushProgress = __originals.flushProgress; state.coins = 150;');
  g.run('royalStartDailyChallenge()');
  const targets = g.json('dailyRuntime.targetWords');
  g.settleWord(targets[0], 0, 1, false);
  g.settleWord(targets[1], 1, 2, false);
  g.run(`dailyRuntime.movesUsed = ${moves}`);
  g.settleWord(targets[2], 2, 3, true);
  g.tick(1300);
  return g;
}

const balances = g => g.json('({ coins: state.coins, diamonds: getDiamonds() })');
const saved = g => g.json('(({ coins, diamonds }) => ({ coins, diamonds }))(JSON.parse(localStorage.getItem(CACHE_KEY)))');

test('solving the third word opens an unclaimed vault with coin and diamond amounts by move tier', () => {
  for (const [moves, medal, coins, diamonds] of [[6, 'diamond', 75, 3], [7, 'gold', 50, 2], [9, 'gold', 50, 2], [10, 'silver', 50, 1]]) {
    const g = openDailyVault(moves);
    const state = g.json('dailyVaultRewardState()');
    assert.deepEqual([state.medal, state.claimed, state.coins, state.diamonds], [medal, false, coins, diamonds], `${moves} moves`);
    assert.equal(g.hasClass('game-screen', 'is-vault-reward'), true);
    assert.equal(g.run("document.getElementById('vaultLootCoins').textContent"), g.run(`'+' + toPersianNum(${coins})`));
    assert.equal(g.run("document.getElementById('vaultLootDiamonds').textContent"), g.run(`'+' + toPersianNum(${diamonds})`));
    assert.deepEqual(balances(g), { coins: 150, diamonds: 3 }, 'solving pays no coins (the 3 diamonds are the per-word ones)');
    assert.equal(g.run('goldenTodayRecord().rewardClaimed'), false);
  }
});

test('claiming credits coins and diamonds once, persists them during Daily and marks rewardClaimed', () => {
  const g = openDailyVault(5);
  assert.equal(g.run('vaultClaimReward()'), true);
  assert.deepEqual(balances(g), { coins: 225, diamonds: 6 });
  assert.deepEqual(saved(g), { coins: 225, diamonds: 6 }, 'on disk while still inside Daily mode');
  const rec = g.json('goldenTodayRecord()');
  assert.deepEqual([rec.rewardClaimed, rec.claimedCoins, rec.claimedDiamonds], [true, 75, 3]);

  g.tick(3000);
  g.run('exitPracticeMode()');
  assert.deepEqual(balances(g), { coins: 225, diamonds: 6 }, 'campaign keeps the reward');
  assert.equal(g.run('vaultRuntime.timers.length'), 0);
});

test('a second claim, a re-entry and a legacy auto-paid day never pay again', () => {
  const g = openDailyVault(8);
  g.run('vaultClaimReward()');
  assert.equal(g.run('vaultClaimReward()'), false, 'double tap');
  assert.equal(g.run('claimDailyVaultReward()'), null);
  const paid = { coins: 200, diamonds: 5 };
  assert.deepEqual(balances(g), paid);

  g.run('exitPracticeMode()');
  g.run('royalStartDailyChallenge()');
  assert.equal(g.hasClass('game-screen', 'is-vault-open'), true, 'treasury is shown already open');
  assert.equal(g.hasClass('game-screen', 'is-vault-reward'), true);
  assert.equal(g.run("document.getElementById('vaultClaimBtn').hidden"), true);
  assert.equal(g.run("document.getElementById('vaultLootBadge').hidden"), false);
  assert.equal(g.run("document.getElementById('vaultResultBtn').hidden"), false);
  assert.equal(g.run('vaultClaimReward()'), false);
  assert.deepEqual(balances(g), paid);
  g.tick(3000);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), false, 'result waits for its button');

  // no later write may re-arm the claim
  g.run('goldenSaveRecord(royalTodayKey(), { rewarded: false, rewardClaimed: false })');
  assert.equal(g.run('goldenTodayRecord().rewardClaimed'), true);

  // a day solved before this flow was already paid at solve time
  g.run('exitPracticeMode()');
  g.run(`(() => {
    const raw = JSON.parse(localStorage.getItem(GOLDEN_STORE_KEY));
    const rec = raw.records[royalTodayKey()];
    delete rec.rewardClaimed; delete rec.claimedCoins; delete rec.claimedDiamonds;
    rec.rewarded = true;
    localStorage.setItem(GOLDEN_STORE_KEY, JSON.stringify(raw));
  })()`);
  g.run('royalStartDailyChallenge()');
  assert.equal(g.run('dailyVaultRewardState().claimed'), true);
  assert.equal(g.run('claimDailyVaultReward()'), null);
  assert.deepEqual(balances(g), paid);
});

test('the next launch pays solved-but-unclaimed past days exactly once and leaves today in its vault', () => {
  const g = openDailyVault(5);   // today: solved, not claimed
  g.run('exitPracticeMode()');
  g.run(`(() => {
    const raw = JSON.parse(localStorage.getItem(GOLDEN_STORE_KEY));
    const today = raw.records[royalTodayKey()];
    const day = back => { let key = royalTodayKey(); while (back--) key = goldenDateBefore(key); return key; };
    const put = (back, patch) => { raw.records[day(back)] = { ...today, date: day(back), ...patch }; };
    put(1, {});                                                             // diamond pace
    put(2, { status: 'playing', medal: null, movesUsed: 12 });              // closed before the finale
    put(3, { rewarded: true, rewardClaimed: true });                        // already claimed
    put(4, { rewarded: true, rewardClaimed: undefined });                   // auto-paid by the old flow
    put(5, { status: 'playing', foundTargets: today.foundTargets.slice(0, 2) });   // never solved
    localStorage.setItem(GOLDEN_STORE_KEY, JSON.stringify(raw));
    globalThis.__toasts = [];
    showToast = message => { __toasts.push(message); };
  })()`);
  assert.deepEqual(balances(g), { coins: 150, diamonds: 3 });

  g.run('initDailyLeaderboard()');
  const paid = { coins: 150 + 75 + 50, diamonds: 3 + 3 + 1 };
  assert.deepEqual(balances(g), paid);
  assert.deepEqual(saved(g), paid, 'persisted at once');
  assert.deepEqual(g.json('__toasts'), [g.run(
    "'جایزه‌ی ' + toPersianNum(2) + ' خزانه‌ی شبانه‌ی قبلی رسید: +' + toPersianNum(125) + '\\u00a0سکه و +' + toPersianNum(4) + '\\u00a0الماس'"
  )]);
  const records = g.json(`(() => {
    const out = [];
    let key = royalTodayKey();
    for (let i = 0; i <= 5; i++) { const r = goldenLoadRecord(key); out.push([r.rewardClaimed === true, r.claimedCoins || 0]); key = goldenDateBefore(key); }
    return out;
  })()`);
  assert.deepEqual(records.slice(0, 3), [[false, 0], [true, 75], [true, 50]], 'today waits; past days are marked');
  assert.equal(records[5][0], false, 'an unsolved day is never paid');

  g.run('initDailyLeaderboard()');
  assert.equal(g.run('royalPayPastVaultRewards()'), null);
  assert.deepEqual(balances(g), paid, 'a second launch pays nothing');
  assert.equal(g.run('__toasts.length'), 1);
});

test('an unclaimed reward is still waiting after leaving and coming back', () => {
  const g = openDailyVault(5);
  g.run('exitPracticeMode()');
  assert.deepEqual(balances(g), { coins: 150, diamonds: 3 });
  g.run('royalStartDailyChallenge()');
  assert.equal(g.run('dailyVaultRewardState().claimed'), false);
  assert.equal(g.run("document.getElementById('vaultClaimBtn').hidden"), false);
  assert.equal(g.run('vaultClaimReward()'), true);
  assert.deepEqual(balances(g), { coins: 225, diamonds: 6 });
  g.tick(3000);
  assert.equal(g.hasClass('dailyRecordModal', 'is-open'), true, 're-entry claim also ends on the result card');
});

// ─────────────────────────────────────────────────────────────────────────────
// RECTANGULAR GRID SUPPORT (Step 1): rows × cols across generator, scanner,
// solvable refill, cyclic shifts, hints, smart shuffle, square-tile layout & drag.
// Shapes use [rows × cols]: 3×4, 4×3, and 4×5. Campaign curve now uses 3×4/4×5; Daily stays square.
// ─────────────────────────────────────────────────────────────────────────────

function rectGame() {
  let now = 100000, frames = [], nextTimerId = 1;
  const timers = new Map();
  const elements = new Map();
  const paint = new Proxy({}, { get: () => () => {} });

  function makeElement(id) {
    return {
      id: id || '',
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      children: [],
      textContent: '',
      innerHTML: '',
      width: 0,
      height: 0,
      getContext: () => paint,
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      appendChild(child) { return child; },
      insertBefore(child) { return child; },
      setAttribute() {},
      getAttribute() { return null; },
      removeAttribute() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 313, height: 313, right: 313, bottom: 313 }),
      clientWidth: 313, clientHeight: 313,
      offsetWidth: 313, offsetHeight: 313,
      focus() {},
      closest() { return null; }
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  }
  function schedule(fn, delay, repeat) {
    const id = nextTimerId++;
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { fn, at: now + ms, delay: Math.max(1, ms), repeat: !!repeat });
    return id;
  }
  function runTimersUntil(target) {
    for (let guard = 0; guard < 6000; guard++) {
      let nextId = null, nextTimer = null;
      for (const [id, timer] of timers) {
        if (timer.at <= target && (!nextTimer || timer.at < nextTimer.at)) { nextTimer = timer; nextId = id; }
      }
      if (!nextTimer) break;
      now = Math.max(now, nextTimer.at);
      if (nextTimer.repeat) nextTimer.at += nextTimer.delay;
      else timers.delete(nextId);
      nextTimer.fn();
    }
    now = Math.max(now, target);
  }

  const sandbox = {
    console, innerWidth: 360, innerHeight: 640, devicePixelRatio: 1,
    document: {
      getElementById: element,
      querySelector: selector => element(String(selector)),
      querySelectorAll: () => [],
      createElement: tag => makeElement(tag),
      createDocumentFragment: () => makeElement('fragment'),
      addEventListener() {},
      body: makeElement('body'),
      hidden: false
    },
    performance: { now: () => now },
    addEventListener() {},
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearInterval: id => timers.delete(id),
    requestAnimationFrame: cb => frames.push(cb),
    cancelAnimationFrame() {},
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { vibrate() { return true; } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  run(words);
  run(script);
  run(`
    state.soundOn = false;
    sound.enabled = false;
    celebrateWord = () => {}; addDiscoveredWordPill = () => {};
    fxShards = () => {}; fxSparks = () => {}; fxRing = () => {}; fxGlow = () => {};
    fxConfetti = () => {}; fxOrb = () => {}; fxBoardShake = () => {}; fxTilePopWave = () => {};
    announceCascade = () => {}; SFX.landTick = () => {}; SFX.targetChime = () => {}; SFX.playCoin = () => {};
    pulseBoardCanvas = () => {}; pulseBoardShuffle = () => {}; pulseElement = () => {};
    positionFeedbackZones = () => {}; positionToastLayer = () => {};
    triggerHaptic = () => {}; flushProgress = () => {};
    showToast = () => {};
    // Keep the REAL planSolvableRefill and real gravity/cascade loop live.
    checkLevelCompletion = () => {};
  `);

  return {
    run, sandbox,
    json: code => JSON.parse(JSON.stringify(run(code))),
    scan(matrix) { sandbox.testMatrix = matrix; return this.json('scanLetterMatrix(testMatrix)'); },
    frame(ms) {
      runTimersUntil(now + ms);
      const pending = frames;
      frames = [];
      pending.forEach(cb => cb(now));
    },
    settle(maxFrames = 1200) {
      let i = 0;
      for (; i < maxFrames && frames.length; i++) this.frame(16);
      return i;
    }
  };
}

// Shapes are written [rows, cols].
const RECT_SHAPES = [
  { rows: 2, cols: 3, cases: [
    { lengths: [3], minShifts: 1, maxShifts: 1 },
    { lengths: [3, 3], minShifts: 1, maxShifts: 1 }
  ] },
  { rows: 3, cols: 4, cases: [
    { lengths: [3, 3], minShifts: 1, maxShifts: 1 },
    { lengths: [3, 4, 3], minShifts: 1, maxShifts: 2 },
    { lengths: [3, 4, 3, 4], minShifts: 2, maxShifts: 2 },
    { lengths: [4, 4, 4], minShifts: 2, maxShifts: 3 },
    { lengths: [3, 4, 3, 4, 3], minShifts: 2, maxShifts: 3 }
  ] },
  { rows: 4, cols: 3, cases: [
    { lengths: [3, 3], minShifts: 1, maxShifts: 1 },
    { lengths: [3, 3, 3], minShifts: 1, maxShifts: 2 },
    { lengths: [3, 3, 3, 3, 3], minShifts: 2, maxShifts: 2 },
    { lengths: [3, 3, 3, 3], minShifts: 2, maxShifts: 3 }
  ] },
  { rows: 4, cols: 5, cases: [
    { lengths: [4, 4], minShifts: 1, maxShifts: 1 },
    { lengths: [4, 5, 4], minShifts: 2, maxShifts: 3 },
    { lengths: [4, 5, 4, 5, 4], minShifts: 2, maxShifts: 3 },
    { lengths: [4, 5, 4, 5, 5, 4], minShifts: 3, maxShifts: 4 },
    { lengths: [3, 4, 5, 4], minShifts: 3, maxShifts: 3 }
  ] }
];

function assertRectDimensions(cells, rows, cols, label) {
  assert.equal(cells.length, rows, `${label}: row count`);
  cells.forEach((row, r) => assert.equal(row.length, cols, `${label}: row ${r} column count`));
}

// Run pure checks inside a VM context via its own lexical functions.
function assertRectLetterCapIn(g, cells, targetWords, label) {
  if (cells.length * cells[0].length < 12) return; // LETTER_CAP_MIN_CELLS: smaller boards are uncapped
  g.sandbox.__capCells = cells;
  g.sandbox.__capTargets = targetWords;
  const res = g.json(`(() => {
    const needs = targetWordLetterNeeds(__capTargets);
    const counts = {};
    __capCells.forEach(row => row.forEach(c => { counts[c.letter] = (counts[c.letter] || 0) + 1; }));
    return { counts, over: Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs)) };
  })()`);
  assert.deepEqual(res.over, [], `${label}: letter-cap violations`);
}

function placementRect(rows, cols, axis, line, start, word) {
  const matrix = Array.from({ length: rows }, () => Array(cols).fill('ژ'));
  const cells = [...word].map((letter, k) => {
    const r = axis === 'ROW' ? line : start + k;
    const c = axis === 'ROW' ? cols - 1 - start - k : line;
    matrix[r][c] = letter;
    return { r, c };
  });
  return { matrix, cells };
}

test('rectangular model: resolveBoardDimensions, state rows/cols, gridSize alias and getLevelConfig stay compatible', () => {
  const g = rectGame();
  assert.deepEqual(g.json('resolveBoardDimensions({ gridSize: 4 })'), { rows: 4, cols: 4, gridSize: 4 });
  assert.deepEqual(g.json('resolveBoardDimensions({ gridSize: 5 })'), { rows: 5, cols: 5, gridSize: 5 });
  assert.deepEqual(g.json('resolveBoardDimensions({ rows: 3, cols: 4 })'), { rows: 3, cols: 4, gridSize: 4 });
  assert.deepEqual(g.json('resolveBoardDimensions({ rows: 4, cols: 3 })'), { rows: 4, cols: 3, gridSize: 4 });
  assert.deepEqual(g.json('resolveBoardDimensions({ rows: 4, cols: 5 })'), { rows: 4, cols: 5, gridSize: 5 });

  g.run('loadLevel(60, 0);');
  assert.equal(g.run('gridSize'), 4);
  assert.equal(g.run('state.rows'), 4);
  assert.equal(g.run('state.cols'), 4);
  assert.equal(g.run('getBoardRows()'), 4);
  assert.equal(g.run('getBoardCols()'), 4);
  assert.equal(g.run('getLevelConfig(60).rows'), 4);
  assert.equal(g.run('getLevelConfig(60).cols'), 4);

  // Rectangular loadLevel via explicit options updates state, rows, cols, gridSize = max(rows, cols)
  g.run('loadLevel(13, 0, { rows: 3, cols: 4 });');
  assert.equal(g.run('gridSize'), 4);
  assert.equal(g.run('state.rows'), 3);
  assert.equal(g.run('state.cols'), 4);
  assert.equal(g.run('getBoardRows()'), 3);
  assert.equal(g.run('getBoardCols()'), 4);
  assert.equal(g.run('state.grid.length'), 3);
  assert.equal(g.run('state.grid.every(row => row.length === 4)'), true);
  assert.equal(g.run('getLevelConfig(13).rows'), 3);
  assert.equal(g.run('getLevelConfig(13).cols'), 4);

  // Legacy direct `gridSize = N` assignment (and legacy square state.grid) still work
  g.run(`gridSize = 5;
    state.grid = Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => createTile('ا', r, c)));`);
  assert.equal(g.run('getBoardRows()'), 5);
  assert.equal(g.run('getBoardCols()'), 5);
  assert.equal(g.run('state.rows'), 5);
  assert.equal(g.run('state.cols'), 5);

  // Loading a square Campaign level and Daily restore square rows/cols afterwards
  g.run('loadLevel(70, 0);');
  assert.equal(g.run('gridSize'), 4);
  assert.equal(g.run('getBoardRows()'), 4);
  assert.equal(g.run('getBoardCols()'), 4);
  assert.deepEqual(g.json('[getLevelPlan(1), getLevelPlan(9), getLevelPlan(26), getLevelPlan(60), getLevelPlan(81), getLevelPlan(93)].map(p => [p.rows, p.cols, p.gridSize])'),
    [[2, 3, 3], [3, 3, 3], [3, 4, 4], [4, 4, 4], [4, 5, 5], [5, 5, 5]]);
  assert.deepEqual(g.json('[getLevelPlan(1), getLevelPlan(70), getLevelPlan(100)].map(p => p.gridSize)'), [3, 4, 5]);
});

test('emptyCellMatrix and placeWord honour rows×cols capacity and never write out of bounds', () => {
  const g = rectGame();
  for (const [rows, cols] of [[3, 4], [4, 3], [4, 5]]) {
    const res = g.json(`(() => {
      const matrix = emptyCellMatrix(${rows}, ${cols});
      const dimsOk = matrix.length === ${rows} && matrix.every(r => r.length === ${cols});
      const rng = createRng('place-${rows}-${cols}');
      const horizWord = ${cols} >= 4 ? 'کتاب' : 'درخت';
      const hOk = horizWord.length <= ${cols} ? placeWord(matrix, ${cols}, horizWord, rng) : true;
      // A 5-letter word cannot fit on ${rows}×${cols} (rows=${rows}, cols=${cols})
      const tooLongFit = placeWord(matrix, ${cols}, 'باران', createRng('too-long'));
      const colMatrix = emptyCellMatrix(${rows}, ${cols});
      const vWord = ${rows} >= 4 ? 'درخت' : 'کوه';
      const vOk = placeWord(colMatrix, ${cols}, vWord, createRng('vert'));
      const scan = scanLetterMatrix(cellsToLetterMatrix(matrix));
      const foundHoriz = horizWord.length <= ${cols} ? scan.some(m => m.word === horizWord) : true;
      const vScan = scanLetterMatrix(cellsToLetterMatrix(colMatrix));
      const foundVert = vScan.some(m => m.word === vWord);
      return { dimsOk, hOk, tooLongFit, vOk, foundHoriz, foundVert,
        allInBounds: matrix.every((r, ri) => r.length === ${cols} && r.every((c, ci) => !!c)) };
    })()`);
    assert.equal(res.dimsOk, true, `${rows}×${cols} matrix shape`);
    assert.equal(res.allInBounds, true, `${rows}×${cols} cells populated`);
    assert.equal(res.tooLongFit, false, `5-letter word must not fit ${rows}×${cols}`);
    if (cols >= 4) { assert.equal(res.hOk, true); assert.equal(res.foundHoriz, true); }
    if (rows >= 4 || (rows === 3 && true)) { assert.equal(res.vOk, true); assert.equal(res.foundVert, true); }
  }
});

for (const { rows: R, cols: C, cases } of RECT_SHAPES) {
  test(`buildLevelBoard on ${R}×${C} (rows=${R}, cols=${C}): exact dimensions, no preformed words, inverse scramble & letter cap`, () => {
    const g = rectGame();
    for (const cfg of cases) {
      for (const nonce of [0, 1, 2, 7, 13]) {
        const label = `${R}×${C} lengths=[${cfg.lengths}] nonce=${nonce}`;
        const res = g.json(`(() => {
          lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
          const origPlan = getLevelPlan;
          // Step-2 style plan: explicit rows/cols without even needing gridSize
          getLevelPlan = () => Object.assign({ rows: ${R}, cols: ${C} }, ${JSON.stringify(cfg)});
          const viaPlan = buildLevelBoard(25, ${nonce});
          getLevelPlan = origPlan;
          const viaOpts = buildLevelBoard(25, ${nonce}, {
            rows: ${R}, cols: ${C}, lengths: ${JSON.stringify(cfg.lengths)},
            minShifts: ${cfg.minShifts}, maxShifts: ${cfg.maxShifts}
          });

          const b = viaOpts;
          const solved = cloneCells(b.cells);
          for (let i = b.moves.length - 1; i >= 0; i--) {
            const m = b.moves[i];
            const span = m.axis === 'ROW' ? ${C} : ${R};
            shiftCells(solved, m.axis, m.index, (span - (m.steps % span)) % span);
          }
          // Replaying forward from the unscrambled board must reproduce the exact board
          const replay = cloneCells(solved);
          for (const m of b.moves) shiftCells(replay, m.axis, m.index, m.steps);

          const solvedWords = scanLetterMatrix(cellsToLetterMatrix(solved)).map(m => m.word);
          const expectedPlanted = b.targets.slice(0, Math.min(b.targets.length, ${R}));
          return {
            same: JSON.stringify(viaPlan) === JSON.stringify(viaOpts),
            rows: b.rows, cols: b.cols, gridSize: b.gridSize,
            targets: b.targets, moves: b.moves,
            matches: scanLetterMatrix(cellsToLetterMatrix(b.cells)).map(m => m.word),
            preformedTargets: Array.from(preformedWords(b.cells, b.gridSize, new Set(b.targets))),
            expectedPlantedOk: expectedPlanted.every(w => solvedWords.includes(w)),
            replayExact: JSON.stringify(cellsToLetterMatrix(replay)) === JSON.stringify(cellsToLetterMatrix(b.cells)),
            cells: b.cells
          };
        })()`);

        assert.equal(res.same, true, `${label}: getLevelPlan rows/cols and options agree`);
        assert.equal(res.rows, R, `${label}: built.rows`);
        assert.equal(res.cols, C, `${label}: built.cols`);
        assert.equal(res.gridSize, Math.max(R, C), `${label}: gridSize = max(rows, cols)`);
        assertRectDimensions(res.cells, R, C, label);
        assert.equal(res.targets.length, cfg.lengths.length, `${label}: target count`);
        res.targets.forEach((word, i) => {
          assert.equal(word.length, cfg.lengths[i], `${label}: target ${i} length`);
          assert.ok(word.length <= C, `${label}: target fits cols`);
        });
        assert.equal(res.moves.length >= cfg.minShifts && res.moves.length <= cfg.maxShifts, true,
          `${label}: scramble count ${res.moves.length} in budget ${cfg.minShifts}..${cfg.maxShifts}`);
        res.moves.forEach(m => {
          if (m.axis === 'ROW') {
            assert.ok(m.index >= 0 && m.index < R && m.steps >= 1 && m.steps < C,
              `${label}: ROW move in bounds (index < rows=${R}, steps < cols=${C})`);
          } else {
            assert.equal(m.axis, 'COL');
            assert.ok(m.index >= 0 && m.index < C && m.steps >= 1 && m.steps < R,
              `${label}: COL move in bounds (index < cols=${C}, steps < rows=${R})`);
          }
        });
        assert.deepEqual(res.matches, [], `${label}: zero preformed dictionary matches`);
        assert.deepEqual(res.preformedTargets, [], `${label}: zero preformed target words`);
        assert.equal(res.expectedPlantedOk, true, `${label}: inverse moves restore all initially planted words`);
        assert.equal(res.replayExact, true, `${label}: forward moves replay inverse-scrambled board`);
        assertRectLetterCapIn(g, res.cells, res.targets, label);
      }
    }
  });

  test(`scanLetterMatrix on ${R}×${C} (rows=${R}, cols=${C}): horizontal up to cols, vertical up to rows, zero OOB`, () => {
    const g = rectGame();

    // Horizontal words up to cols (3, 4 and 5-letter on 4×5)
    const hLengths = [...new Set([3, 4, 5].filter(len => len <= C))];
    for (const len of hLengths) {
      const sample = len === 3 ? ['ابر', 'باد', 'برف', 'دشت', 'کوه', 'رود']
        : len === 4 ? ['درخت', 'جنگل', 'دریا', 'زمین', 'نسیم', 'بهار']
        : ['باران', 'ستاره', 'ریحان', 'شقایق', 'سپیده'];
      for (const word of sample) {
        const expectedWord = word.replace(/آ/g, 'ا'); // scanner matches normalized letters
        for (let row = 0; row < R; row++) {
          for (let start = 0; start + word.length <= C; start++) {
            const { matrix, cells } = placementRect(R, C, 'ROW', row, start, word);
            const match = g.scan(matrix).find(m => m.word === expectedWord && JSON.stringify(m.cells) === JSON.stringify(cells));
            assert.ok(match, `${R}×${C} horizontal «${word}» row=${row} start=${start}`);
            assert.equal(match.axis, 'ROW');
            assert.equal(match.length, word.length);
            assert.ok(match.cells.every(p => p.r >= 0 && p.r < R && p.c >= 0 && p.c < C), 'all cells inside bounds');
          }
        }
      }
    }

    // Vertical words up to rows (3-letter up to rows=3, 4-letter up to rows=4)
    const vLengths = [...new Set([3, 4].filter(len => len <= R))];
    for (const len of vLengths) {
      const sample = len === 3 ? ['ابر', 'باد', 'برف', 'دشت', 'کوه', 'رود'] : ['درخت', 'جنگل', 'دریا', 'زمین', 'نسیم'];
      for (const word of sample) {
        for (let col = 0; col < C; col++) {
          for (let start = 0; start + word.length <= R; start++) {
            const { matrix, cells } = placementRect(R, C, 'COL', col, start, word);
            const match = g.scan(matrix).find(m => m.word === word && JSON.stringify(m.cells) === JSON.stringify(cells));
            assert.ok(match, `${R}×${C} vertical «${word}» col=${col} start=${start}`);
            assert.equal(match.axis, 'COL');
            assert.equal(match.length, word.length);
            assert.ok(match.cells.every(p => p.r >= 0 && p.r < R && p.c >= 0 && p.c < C), 'all cells inside bounds');
          }
        }
      }
    }

    // Boundary safety: a 4-letter word cannot run past cols or wrap to the next row,
    // and cannot run vertically past rows on a 3-row board.
    if (C >= 4) {
      const { matrix } = placementRect(R, C, 'ROW', 0, C - 4, 'کتاب');
      // Move last RTL letter ('ب') into the next row's rightmost slot: linear concatenation would form کتاب
      matrix[1][C - 1] = matrix[0][0];
      matrix[0][0] = 'ژ';
      // Also remove potential partial overlaps by scanning for 4-cell matches
      const found = g.scan(matrix).filter(m => m.word === 'کتاب');
      assert.equal(found.length, 0, `${R}×${C}: word never wraps across row boundary`);
    }
    if (R < 4) {
      const { matrix } = placementRect(R, C, 'COL', 0, 0, 'کتاب'.slice(0, R));
      const wordsFound = g.scan(matrix).map(m => m.word);
      assert.equal(wordsFound.includes('کتاب'), false, `${R}×${C}: 4-letter word never detected vertically on ${R} rows`);
    }
  });

  test(`planSolvableRefill on ${R}×${C} (rows=${R}, cols=${C}): quiet boards, valid inverse moves, no OOB`, () => {
    const g = rectGame();
    for (const level of [5, 15, 25, 35, 45, 65, 70]) {
      for (const [clearedRows, foundCount, quiet] of [[1, 0, false], [2, 1, false], [R - 1, 0, true]]) {
        for (const nonce of [0, 3]) {
          const label = `${R}×${C} L${level} nonce=${nonce} clearedRows=${clearedRows} found=${foundCount} quiet=${quiet}`;
          const res = g.json(`(() => {
            loadLevel(${level}, ${nonce}, { rows: ${R}, cols: ${C} });
            Math.random = createRng('refill-test:${R}x${C}:${level}:${nonce}:${clearedRows}:${foundCount}:${quiet}');
            state.foundTargets = new Set(state.targetWords.slice(0, ${foundCount}));
            state.claimedWords = new Set(state.foundTargets);
            const base = emptyCellMatrix(${R}, ${C});
            const newSlots = [];
            for (let r = 0; r < ${R}; r++) {
              for (let c = 0; c < ${C}; c++) {
                if (r < ${clearedRows}) newSlots.push({ r, c });
                else base[r][c] = { letter: state.grid[r][c].letter, isTarget: false };
              }
            }
            const baseBefore = JSON.stringify(base);
            const planned = planSolvableRefill(base, newSlots, ${quiet});
            const moves = lastRefillScrambleMoves.slice();
            const solved = cloneCells(planned);
            for (let i = moves.length - 1; i >= 0; i--) {
              const m = moves[i];
              const span = m.axis === 'ROW' ? ${C} : ${R};
              shiftCells(solved, m.axis, m.index, (span - (m.steps % span)) % span);
            }
            const remaining = state.targetWords.filter(w => !state.foundTargets.has(w));
            const solvedMatches = scanLetterMatrix(cellsToLetterMatrix(solved));
            const solvable = solved.every((row, r) => row.every((cell, c) => !cell.isTarget ||
              solvedMatches.some(match => remaining.includes(match.word) &&
                match.cells.some(pos => pos.r === r && pos.c === c))));
            return {
              planned, moves, remainingCount: remaining.length,
              rows: planned.length, cols: planned[0].length,
              baseUnchanged: baseBefore === JSON.stringify(base),
              automatic: scanLetterMatrix(cellsToLetterMatrix(planned)).map(m => m.word),
              preformedTargets: Array.from(preformedWords(planned, Math.max(${R}, ${C}), new Set(state.targetWords))),
              solvable, targets: state.targetWords
            };
          })()`);

          assert.equal(res.rows, R, `${label}: planned rows`);
          assert.equal(res.cols, C, `${label}: planned cols`);
          assertRectDimensions(res.planned, R, C, label);
          assert.equal(res.baseUnchanged, true, `${label}: baseCells not mutated`);
          assert.deepEqual(res.automatic, [], `${label}: zero preformed words after refill`);
          assert.deepEqual(res.preformedTargets, [], `${label}: zero preformed targets after refill`);
          res.moves.forEach(m => {
            if (m.axis === 'ROW') {
              assert.ok(m.index >= 0 && m.index < R && m.steps >= 1 && m.steps < C, `${label}: legal ROW inverse move`);
            } else {
              assert.equal(m.axis, 'COL');
              assert.ok(m.index >= 0 && m.index < C && m.steps >= 1 && m.steps < R, `${label}: legal COL inverse move`);
            }
          });
          assert.equal(res.solvable, true, `${label}: inverse moves restore all planted targets cleanly`);
          assertRectLetterCapIn(g, res.planned, res.targets, label);
        }
      }
    }
  });

  test(`${R}×${C} (rows=${R}, cols=${C}): cyclic shifts, smart shuffle, hints and static match lifecycle`, () => {
    const g = rectGame();

    // 1) applyCyclicShift on live state.grid wraps ROW by cols and COL by rows and updates tile coords
    const shiftRes = g.json(`(() => {
      loadLevel(12, 0, { rows: ${R}, cols: ${C} });
      const rowBefore = state.grid[${R - 1}].map(t => t.letter);
      applyCyclicShift('ROW', ${R - 1}, ${C + 1}); // wraps to +1 modulo cols
      const rowOk = state.grid[${R - 1}].every((t, c) =>
        t.letter === rowBefore[(c - 1 + ${C}) % ${C}] && t.r === ${R - 1} && t.c === c);
      applyCyclicShift('ROW', ${R - 1}, -1); // back
      const rowBack = state.grid[${R - 1}].every((t, c) => t.letter === rowBefore[c]);

      const colBefore = state.grid.map(r => r[${C - 1}].letter);
      applyCyclicShift('COL', ${C - 1}, ${R + 1}); // wraps to +1 modulo rows
      const colOk = state.grid.every((r, ri) =>
        r[${C - 1}].letter === colBefore[(ri - 1 + ${R}) % ${R}] && r[${C - 1}].r === ri && r[${C - 1}].c === ${C - 1});
      return { rowOk, rowBack, colOk, dimsOk: state.grid.length === ${R} && state.grid.every(r => r.length === ${C}) };
    })()`);
    assert.deepEqual(shiftRes, { rowOk: true, rowBack: true, colOk: true, dimsOk: true });

    // 2) smart shuffle preserves rectangular dimensions and letters
    const mixRes = g.json(`(() => {
      let shuffleChecked = 0;
      for (let seed = 0; seed < 10; seed++) {
        loadLevel(15 + seed, seed, { rows: ${R}, cols: ${C} });
        const beforeLetters = state.grid.flat().map(t => t.letter).sort().join('');
        const plan = planSmartShuffle();
        if (plan && applyShuffleMatrix(plan.matrix)) {
          assertRectDimCheck: {
            if (state.grid.length !== ${R} || state.grid.some(r => r.length !== ${C})) throw new Error('shuffle broke dims');
            if (beforeLetters !== state.grid.flat().map(t => t.letter).sort().join('')) throw new Error('shuffle changed letters');
            if (!state.grid.flat().every((t, i) => t.r === Math.floor(i / ${C}) && t.c === i % ${C})) throw new Error('tile coords wrong');
            shuffleChecked++;
          }
        }
      }
      return { shuffleChecked };
    })()`);
    assert.ok(mixRes.shuffleChecked > 0, 'smart shuffle found plans on rectangular boards');

    // 3) Hint solver: line-state updates match matrix shifts and findBestHintMove/triggerHint stay in bounds
    const hintRes = g.json(`(() => {
      loadLevel(20, 1, { rows: ${R}, cols: ${C} });
      const matrix = boardLetterMatrix();
      const moves = hintCanonicalMoves(${R}, ${C});
      let mismatch = 0, badBounds = 0;
      for (const mv of moves) {
        const lines = buildHintLines(matrix);
        applyHintMoveToLines(lines, ${R}, mv);
        const a = hintLinesToMatrix(lines);
        const b = shiftLetterMatrix(matrix, mv.axis, mv.index, mv.dir, mv.steps);
        if (JSON.stringify(a) !== JSON.stringify(b)) mismatch++;
        if (mv.axis === 'ROW' && (mv.index >= ${R} || Math.abs(mv.delta) >= ${C})) badBounds++;
        if (mv.axis === 'COL' && (mv.index >= ${C} || Math.abs(mv.delta) >= ${R})) badBounds++;
      }

      let plansTested = 0, badPlans = 0;
      for (const lv of [11, 15, 22, 33, 43, 55]) {
        for (const nonce of [0, 1, 2]) {
          loadLevel(lv, nonce, { rows: ${R}, cols: ${C} });
          const best = findBestHintMove();
          if (!best) continue;
          plansTested++;
          const legal = best.plan.every(s => s.axis === 'ROW'
            ? (s.index >= 0 && s.index < ${R} && s.delta !== 0 && Math.abs(s.delta) < ${C})
            : (s.index >= 0 && s.index < ${C} && s.delta !== 0 && Math.abs(s.delta) < ${R}));
          const after = applyHintPlan(boardLetterMatrix(), best.plan);
          if (!legal || !scanLetterMatrix(after).some(m => m.word === best.word)) badPlans++;
        }
      }

      // Full triggerHint flow on a solvable rectangular board
      let activeHintOk = true;
      for (let nonce = 0; nonce < 30; nonce++) {
        loadLevel(15, nonce, { rows: ${R}, cols: ${C} });
        state.coins = 100; state.hint = null;
        triggerHint();
        if (state.hint) {
          const p = state.hint.plan[0];
          const rowOk = p.axis !== 'ROW' || (p.index >= 0 && p.index < ${R});
          const colOk = p.axis !== 'COL' || (p.index >= 0 && p.index < ${C});
          activeHintOk = rowOk && colOk && state.hint.targetWord.length <= ${C};
          break;
        }
      }
      return { mismatch, badBounds, plansTested, badPlans, activeHintOk };
    })()`);
    assert.equal(hintRes.mismatch, 0, 'hint string-line state equals matrix shifts');
    assert.equal(hintRes.badBounds, 0, 'canonical hint moves stay in bounds');
    assert.ok(hintRes.plansTested > 0, 'hint solver found target plans');
    assert.equal(hintRes.badPlans, 0, 'every hint plan solves its promised target legally');
    assert.equal(hintRes.activeHintOk, true, 'triggerHint activates a valid rectangular hint');

    // 4) Full live match: target explodes → gravity + same-letter top refill → IDLE unlocked board
    g.run(`(() => {
      loadLevel(12, 0, { rows: ${R}, cols: ${C} });
      setBoardDimensions(${R}, ${C});
      state.targetWords = ['کوه', 'باد', 'ابر'];
      const m = Array.from({ length: ${R} }, () => Array(${C}).fill('ژ'));
      [...'کوه'].forEach((ch, k) => { m[0][${C} - 1 - k] = ch; });
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set(); state.claimedWords = new Set();
      state.mode = 'IDLE'; state.inputLocked = false;
      state.grid.forEach((row, r) => row.forEach((t, c) => { t.__rectId = r + ':' + c; }));
      globalThis.__rectExpectedIds = state.grid.flat().map(t => t.__rectId).sort();
      globalThis.__rectExpectedLetters = state.grid.flat().map(t => t.letter).sort().join('');
      resolveBoardScan(false);
    })()`);
    g.settle(1500);
    const afterCascade = g.json(`({
      mode: state.mode,
      locked: state.inputLocked,
      found: Array.from(state.foundTargets),
      dims: [state.grid.length, state.grid[0].length],
      full: state.grid.every((row, ri) => row.length === ${C} && row.every((t, ci) => t && !!t.letter && t.r === ri && t.c === ci && !t.matched && !t.locked)),
      ids: state.grid.flat().map(t => t.__rectId).sort(),
      letters: state.grid.flat().map(t => t.letter).sort().join(''),
      expectedIds: globalThis.__rectExpectedIds,
      expectedLetters: globalThis.__rectExpectedLetters,
      foundStillFormed: letterMatrixHasWord(boardLetterMatrix(), 'کوه')
    })`);
    assert.equal(afterCascade.found.includes('کوه'), true, 'target was found and credited');
    assert.equal(afterCascade.mode, 'IDLE', 'board settles back to IDLE after gravity refill');
    assert.equal(afterCascade.locked, false, 'input unlocked after settling');
    assert.deepEqual(afterCascade.dims, [R, C], 'board keeps exact rows×cols');
    assert.equal(afterCascade.full, true, 'every cell holds a clean filled tile');
    assert.deepEqual(afterCascade.ids, afterCascade.expectedIds, 'exact same tile objects remain on board (zero spawned/lost)');
    assert.equal(afterCascade.letters, afterCascade.expectedLetters, 'exact letter multiset conserved through gravity + refill');
    assert.equal(afterCascade.foundStillFormed, false, 'found «کوه» broken after refill');
  });
}

test('rectangular renderer layout: uniform square tiles, centered margins, and pixel-accurate hit-testing/dragging', () => {
  for (const { rows: R, cols: C } of RECT_SHAPES) {
    const g = rectGame();
    const res = g.json(`(() => {
      loadLevel(12, 0, { rows: ${R}, cols: ${C} });
      invalidateBoardMetrics();
      refreshBoardRect();
      const L = getBoardLayout();

      // Square tiles: single tile size constrained by both width (cols) and height (rows)
      const widthLimit = (L.W - 2 * L.pad - (L.cols - 1) * L.gap) / L.cols;
      const heightLimit = (L.H - 2 * L.pad - (L.rows - 1) * L.gap) / L.rows;
      const squareOk = Math.abs(L.tile - Math.min(widthLimit, heightLimit)) < 1e-9;
      const fitsWidth = L.spanX <= L.W - 2 * L.pad + 1e-9;
      const fitsHeight = L.spanY <= L.H - 2 * L.pad + 1e-9;

      // Balanced margins on all sides (grid centered inside board area)
      const leftMargin = L.x, rightMargin = L.W - (L.x + L.spanX);
      const topMargin = L.y, bottomMargin = L.H - (L.y + L.spanY);
      const centeredOk = Math.abs(leftMargin - rightMargin) < 1e-9 && Math.abs(topMargin - bottomMargin) < 1e-9;

      // Hit-testing maps every cell center to exact (r, c) and clamps margins to 0..rows-1 / 0..cols-1
      let hitOk = true;
      for (let r = 0; r < ${R}; r++) {
        for (let c = 0; c < ${C}; c++) {
          const pt = { x: L.x + c * L.pitch + L.tile / 2, y: L.y + r * L.pitch + L.tile / 2 };
          const cell = getCellAtPoint(pt);
          if (cell.r !== r || cell.c !== c) hitOk = false;
        }
      }
      const bottomClamp = getCellAtPoint({ x: L.W / 2, y: L.H - 1 });
      const topClamp = getCellAtPoint({ x: L.W / 2, y: 1 });
      const clampOk = bottomClamp.r === ${R - 1} && bottomClamp.r < ${R} &&
        topClamp.r === 0 && bottomClamp.c >= 0 && bottomClamp.c < ${C};

      return { squareOk, fitsWidth, fitsHeight, centeredOk, hitOk, clampOk,
        L: { rows: L.rows, cols: L.cols, tile: L.tile, pitch: L.pitch, x: L.x, y: L.y } };
    })()`);

    assert.equal(res.L.rows, R);
    assert.equal(res.L.cols, C);
    assert.equal(res.squareOk, true, `${R}×${C}: tiles are crisp squares bounded by width & height`);
    assert.equal(res.fitsWidth, true, `${R}×${C}: fits available width`);
    assert.equal(res.fitsHeight, true, `${R}×${C}: fits available height`);
    assert.equal(res.centeredOk, true, `${R}×${C}: centered with balanced margins`);
    assert.equal(res.hitOk, true, `${R}×${C}: every cell center hit-tests to exact (r, c)`);
    assert.equal(res.clampOk, true, `${R}×${C}: pointer clamps within 0..rows-1 and 0..cols-1`);

    // Touch drag a row horizontally by one pitch (+1 step modulo cols): applyCyclicShift runs
    // at the end of the SNAPPING rAF animation, so advance frames before asserting.
    g.run(`(() => {
      state.targetWords = ['درخت'];
      state.grid = Array.from({ length: ${R} }, (_, r) => Array.from({ length: ${C} }, (_, c) => {
        const t = createTile('ژ', r, c); t.__id = r * ${C} + c; return t;
      }));
      const ry = L.y + ${R - 1} * L.pitch + L.tile / 2;
      const rx = L.x + 1 * L.pitch + L.tile / 2;
      onPointerDown({ touches: [{ clientX: rx, clientY: ry }], cancelable: true, preventDefault() {} });
    })()`.replace(/\bL\./g, 'getBoardLayout().'));

    const pickedRow = g.json('({ row: state.drag.row, col: state.drag.col })');
    assert.deepEqual(pickedRow, { row: R - 1, col: 1 }, `${R}×${C}: touch down maps to exact cell`);

    g.run(`(() => {
      const L = getBoardLayout();
      const ry = L.y + ${R - 1} * L.pitch + L.tile / 2;
      const rx = L.x + 1 * L.pitch + L.tile / 2;
      onPointerMove({ touches: [{ clientX: rx + L.pitch, clientY: ry }], type: 'touchmove', cancelable: true, preventDefault() {} });
      onPointerUp();
    })()`);
    for (let i = 0; i < 15; i++) g.frame(16);

    const afterRow = g.json(`({
      axisOk: state.grid[${R - 1}].every((t, c) => t.__id === ${R - 1} * ${C} + ((c - 1 + ${C}) % ${C}) && t.r === ${R - 1} && t.c === c),
      mode: state.mode, locked: state.inputLocked
    })`);
    assert.equal(afterRow.axisOk, true, `${R}×${C}: horizontal touch drag shifts exact row modulo cols=${C}`);
    assert.equal(afterRow.mode, 'IDLE');
    assert.equal(afterRow.locked, false);

    // Touch drag a column vertically by one pitch (-1 step modulo rows)
    g.sandbox.__colBeforeIds = g.run(`state.grid.map(r => r[${C - 2}].__id)`);
    const colDrag = g.run(`(() => {
      const L = getBoardLayout();
      const cx = L.x + ${C - 2} * L.pitch + L.tile / 2;
      const cy = L.y + L.pitch + L.tile / 2;
      onPointerDown({ touches: [{ clientX: cx, clientY: cy }], cancelable: true, preventDefault() {} });
      onPointerMove({ touches: [{ clientX: cx, clientY: cy - L.pitch }], type: 'touchmove', cancelable: true, preventDefault() {} });
      onPointerUp();
      return { axis: state.drag.axis, index: state.drag.index };
    })()`);
    for (let i = 0; i < 15; i++) g.frame(16);
    assert.deepEqual({ axis: colDrag.axis, index: colDrag.index }, { axis: 'COL', index: C - 2 });
    const afterCol = g.json(`({
      ok: state.grid.every((r, ri) => r[${C - 2}].__id === window.__colBeforeIds[(ri + 1) % ${R}] && r[${C - 2}].r === ri && r[${C - 2}].c === ${C - 2}),
      mode: state.mode, locked: state.inputLocked
    })`);
    assert.equal(afterCol.ok, true, `${R}×${C}: vertical touch drag shifts exact col modulo rows=${R}`);
    assert.equal(afterCol.mode, 'IDLE');
    assert.equal(afterCol.locked, false);
  }

  // Square layouts remain bit-identical to the original N×N formula
  for (const n of [3, 4, 5]) {
    const g = rectGame();
    const L = g.json(`(() => { gridSize = ${n}; state.rows = ${n}; state.cols = ${n}; state.grid = Array.from({ length: ${n} }, () => Array(${n}).fill({ letter: 'ا' })); invalidateBoardMetrics(); return getBoardLayout(); })()`);
    const S = L.W, pad = S * 0.03, gap = S * 0.021;
    const tile = (S - pad * 2 - gap * (n - 1)) / n;
    assert.equal(L.tile, tile, `square ${n}×${n} tile unchanged`);
    assert.equal(L.x, pad, `square ${n}×${n} x unchanged`);
    assert.equal(L.y, pad, `square ${n}×${n} y unchanged`);
    assert.equal(L.span, tile * n + gap * (n - 1), `square ${n}×${n} span unchanged`);
    assert.equal(L.period, L.pitch * n, `square ${n}×${n} period unchanged`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DAILY RIDDLES TEMPLATE (js/daily-riddles.js) — normalized author keys,
// custom proper-noun answers, riddle-driven Daily selection, Campaign untouched
// ─────────────────────────────────────────────────────────────────────────────

test('CharkhDailyRiddles keys with آ, Arabic ي/ك, spaces and ZWNJ normalize to board spelling and resolve their exact riddle', () => {
  const g = vaultGame();
  g.run(`window.CharkhDailyRiddles = {
    '  آینه  ': 'چیستان آینه',
    'آرش': 'چیستان آرش',
    'كريم': 'چیستان کریم',
    'كتاب': 'چیستان کتاب',
    'بازي': 'چیستان بازی',
    'آوا\\u200c': 'چیستان آوا',
    'کوتاه': 'این کلید پنج‌حرفی باید نادیده گرفته شود'
  };`);

  assert.equal(g.run(`dailyRiddleFor('اینه', 0)`), 'چیستان آینه');
  assert.equal(g.run(`dailyRiddleFor('آینه', 0)`), 'چیستان آینه', 'unnormalized آ input resolves too');
  assert.equal(g.run(`dailyRiddleFor('ارش', 0)`), 'چیستان آرش');
  assert.equal(g.run(`dailyRiddleFor('کریم', 0)`), 'چیستان کریم', 'Arabic ك/ي key matches Persian board letters');
  assert.equal(g.run(`dailyRiddleFor('کتاب', 0)`), 'چیستان کتاب', 'Arabic ك key matches Persian ک');
  assert.equal(g.run(`dailyRiddleFor('بازی', 0)`), 'چیستان بازی', 'Arabic ي key matches Persian ی');
  assert.equal(g.run(`dailyRiddleFor('اوا', 0)`), 'چیستان آوا', 'ZWNJ is stripped from the key');
  assert.equal(g.run(`dailyRiddleFor('ناموجود', 0)`), 'واژه‌ی پنهانِ خزانه را کشف کن',
    'missing riddle falls back to the single clean placeholder string');

  assert.deepEqual(g.json('dailyRiddleBook().pools'), {
    3: ['ارش', 'اوا'],
    4: ['اینه', 'کریم', 'کتاب', 'بازی']
  }, 'only valid 3/4-letter keys survive, in normalized spelling');
  assert.equal(g.run(`dailyRiddleBook().byKey.has('کوتاه')`), false, '5-letter keys are ignored by Daily');
  assert.equal(g.run(`dailyRiddleHasWord('اینه') && dailyRiddleHasWord('کریم') && !dailyRiddleHasWord('کوتاه')`), true);
  assert.equal(g.run(`displayWord('ارش')`), 'آرش', 'author spelling is used for display cards');
});

test('Daily picks a custom proper-noun riddle, builds a clean solvable 4×4 board, unlocks its vault and shows its exact riddle', () => {
  const g = vaultGame();
  const riddles = {
    'کاوه': 'چیستان کاوه آهنگر',
    'رستم': 'چیستان رستم دستان',
    'ضحاک': 'چیستان ضحاک ماردوش',
    'خیام': 'چیستان خیام نیشابوری',
    'آرش': 'چیستان آرش کمانگیر',
    'بابک': 'چیستان بابک'
  };
  const expected = {
    'کاوه': 'چیستان کاوه آهنگر',
    'رستم': 'چیستان رستم دستان',
    'ضحاک': 'چیستان ضحاک ماردوش',
    'خیام': 'چیستان خیام نیشابوری',
    'ارش': 'چیستان آرش کمانگیر',
    'بابک': 'چیستان بابک'
  };
  g.sandbox.__riddles = riddles;
  g.run('window.CharkhDailyRiddles = __riddles;');

  // Proper nouns outside words.js: Campaign's dictionary must not know them.
  for (const word of ['کاوه', 'رستم', 'ضحاک', 'خیام', 'ارش', 'بابک']) {
    assert.equal(g.run(`DICT_SET.has('${word}')`), false, `${word} is not in the campaign dictionary`);
  }

  g.run('royalStartDailyChallenge()');
  const targets = g.json('dailyRuntime.targetWords');
  assert.equal(targets.length, 3);
  assert.deepEqual(targets.map(word => word.length), [4, 4, 3], 'Daily uses two 4-letter and one 3-letter riddle');
  assert.equal(new Set(targets).size, 3, 'no duplicate words on the same day');
  targets.forEach(word => assert.ok(Object.prototype.hasOwnProperty.call(expected, word),
    `${word} comes strictly from normalized CharkhDailyRiddles keys`));
  assert.ok(targets.some(word => !g.run(`DICT_SET.has('${word}')`)),
    'at least one target is a proper noun that exists only in the riddle template');

  // Board: clean 4×4, no pre-formed word, first target reachable in ≤3 shifts.
  const boardInfo = g.json(`(() => {
    const board = dailyRuntime.board;
    const cells = board.map(row => row.map(letter => ({ letter, isTarget: false })));
    return {
      rows: board.length,
      colsOk: board.every(row => row.length === 4),
      full: board.every(row => row.every(ch => typeof ch === 'string' && ch.length === 1)),
      scan: scanLetterMatrix(board).map(match => match.word),
      preformed: Array.from(preformedWords(cells, 4, new Set(dailyRuntime.targetWords))),
      solvable: goldenFirstWordWithinDepth(cells, new Set(dailyRuntime.targetWords), 3)
    };
  })()`);
  assert.equal(boardInfo.rows, 4);
  assert.equal(boardInfo.colsOk, true);
  assert.equal(boardInfo.full, true, 'every cell holds a real letter');
  assert.deepEqual(boardInfo.preformed, [], 'no target is pre-formed on the fresh board');
  assert.deepEqual(boardInfo.scan.filter(word => targets.includes(word) || Object.keys(expected).includes(word)), [],
    'no target or riddle word is pre-formed on the fresh board');
  assert.equal(boardInfo.solvable, true, 'a target is solvable within the 3-shift diamond depth');

  // The terminal shows the exact riddle of the active target word.
  const riddleText = () => g.run("document.getElementById('dailyRiddleText').textContent");
  assert.equal(riddleText(), expected[targets[0]], 'first riddle matches the first target exactly');

  // Forming the proper noun on the board scans, unlocks bolt #1, and advances the riddle.
  g.settleWord(targets[0], 0, 1, false);
  assert.equal(g.run(`dailyRuntime.foundTargets.includes(${JSON.stringify(targets[0])})`), true,
    'the custom proper noun is recognized as a target match');
  assert.equal(g.unlocked(), '1', 'the proper-noun word retracts the first vault bolt');
  assert.equal(riddleText(), expected[targets[1]], 'the terminal advances to the next unsolved riddle');

  // And the remaining custom words finish the day normally.
  g.settleWord(targets[1], 1, 2, false);
  assert.equal(g.unlocked(), '2');
  assert.equal(riddleText(), expected[targets[2]]);
  g.settleWord(targets[2], 2, 3, true);
  assert.equal(g.unlocked(), '3');
  assert.equal(g.run('dailyRuntime.foundTargets.length'), 3, 'all three custom targets unlock');
  assert.equal(g.run('dailyRuntime.status'), 'won');
});

test('Daily riddle selection is deterministic per date, duplicate-free, avoids recent days, and falls back safely when the pool is too small', () => {
  const g = vaultGame();
  g.run(`window.CharkhDailyRiddles = {
    'آینه': 'r1', 'آواز': 'r2', 'کاوه': 'r3', 'رستم': 'r4', 'ضحاک': 'r5', 'خیام': 'r6',
    'آرش': 's1', 'آوا': 's2', 'هما': 's3'
  };`);
  const info = g.json(`(() => {
    const days = [];
    let key = royalTodayKey();
    for (let i = 0; i < 4; i++) { days.push(key); key = goldenDateBefore(key); }
    return {
      days,
      first: days.map(day => goldenTargetWordsFor(day)),
      again: days.map(day => goldenTargetWordsFor(day))
    };
  })()`);

  const poolKeys = new Set(['اینه', 'اواز', 'کاوه', 'رستم', 'ضحاک', 'خیام', 'ارش', 'اوا', 'هما']);
  info.first.forEach((words, i) => {
    assert.deepEqual(words, info.again[i], `day ${i}: selection is deterministic`);
    assert.deepEqual(words.map(word => word.length), [4, 4, 3], `day ${i}: lengths`);
    assert.equal(new Set(words).size, 3, `day ${i}: no duplicate words`);
    words.forEach(word => assert.ok(poolKeys.has(word), `day ${i}: ${word} is a normalized riddle key`));
  });
  // 6 four-letter + 3 three-letter entries cover 3 consecutive days without repeats.
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      const overlap = info.first[i].filter(word => info.first[j].includes(word));
      assert.deepEqual(overlap, [], `days ${i} and ${j} share no words while the pool is large enough`);
    }
  }
  assert.deepEqual(info.first[3].slice().sort(), info.first[0].slice().sort(),
    'the rotation wraps only after every riddle word has been used');

  // Fallback: the legacy dictionary picker, untouched, whenever riddles are insufficient/empty.
  const fallback = g.json(`(() => {
    const dateKey = royalTodayKey();
    window.CharkhDailyRiddles = { 'آینه': 'only one 4-letter', 'آرش': 'only one 3-letter' };
    const small = goldenTargetWordsFor(dateKey);
    window.CharkhDailyRiddles = {};
    const empty = goldenTargetWordsFor(dateKey);
    const rng = createRng('charkhvazheh:daily-rubik:' + dateKey + ':words');
    const yesterday = goldenDateBefore(dateKey);
    const yRng = createRng('charkhvazheh:daily-rubik:' + yesterday + ':words');
    let legacy = pickTargetWords(GOLDEN_WORD_LENGTHS, rng, []);
    const prevWords = pickTargetWords(GOLDEN_WORD_LENGTHS, yRng, []);
    if (prevWords.length === legacy.length && legacy.every((w, i) => w === prevWords[i])) {
      const pool = TARGET_BY_LEN[3].length ? TARGET_BY_LEN[3] : [];
      if (pool.length) {
        const pick = pool[rng.int(pool.length)];
        if (legacy.indexOf(pick) === -1) legacy[2] = pick;
        else legacy[2] = pool[(pool.indexOf(pick) + 1) % pool.length];
      }
    }
    return { small, empty, legacy };
  })()`);
  assert.deepEqual(fallback.empty, fallback.legacy, 'empty riddle book falls back to the exact legacy picker');
  assert.deepEqual(fallback.small, fallback.legacy, 'too-small riddle pool falls back to the exact legacy picker');
  assert.ok(fallback.small.every(word => g.run(`DICT_SET.has(${JSON.stringify(word)})`)),
    'fallback words come from the campaign dictionary');
});

test('Daily riddles never touch Campaign dictionary, target pools, or board scanning', () => {
  // Expected campaign pools straight from words.js.
  const raw = {};
  raw.window = raw;
  vm.runInNewContext(words, raw);
  const norm = value => value.trim()
    .replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه').replace(/\u200c/g, '');
  const expectedTargets = {};
  const expectedBonus = {};
  const expectedDict = new Set();
  [3, 4, 5].forEach(len => {
    expectedTargets[len] = [];
    (raw.TARGET_WORDS[len] || []).forEach(word => {
      const normalized = norm(word);
      if (normalized.length < 3 || normalized.length > 5) return;
      expectedDict.add(normalized);
      if (expectedTargets[len].indexOf(normalized) === -1) expectedTargets[len].push(normalized);
    });
    expectedBonus[len] = [];
    (raw.BONUS_WORDS[len] || []).forEach(word => {
      const normalized = norm(word);
      if (normalized.length < 3 || normalized.length > 5) return;
      expectedDict.add(normalized);
      if (expectedBonus[len].indexOf(normalized) === -1) expectedBonus[len].push(normalized);
    });
  });

  const g = game();   // Campaign sandbox: Daily is never started.
  assert.deepEqual(g.json('TARGET_BY_LEN'), expectedTargets, 'campaign target pool is identical to words.js');
  assert.deepEqual(g.json('BONUS_BY_LEN'), expectedBonus, 'campaign bonus pool is identical to words.js');
  assert.deepEqual(g.json('Array.from(DICT_SET).sort()'), Array.from(expectedDict).sort(),
    'campaign dictionary holds only words.js entries');
  for (const key of ['کاوه', 'رستم', 'ارش', 'بابک']) {
    assert.equal(g.run(`DICT_SET.has('${key}')`), false, `${key} is never injected into DICT_SET`);
  }

  // A proper-noun riddle word is invisible to Campaign scanning...
  const { matrix } = placement(4, 'ROW', 1, 0, 'کاوه');
  assert.deepEqual(g.scan(matrix).map(match => match.word), [],
    'Campaign scan ignores custom riddle words (and their substrings)');

  // ...but the same scanner recognizes it while Daily is active.
  const daily = vaultGame();
  daily.sandbox.testMatrix = matrix;
  daily.run('dailyRuntime.active = true;');
  assert.deepEqual(daily.json('scanLetterMatrix(testMatrix).map(match => match.word)'), ['کاوه'],
    'Daily scan recognizes the custom proper noun');
  daily.run('dailyRuntime.active = false;');
  assert.deepEqual(daily.json('scanLetterMatrix(testMatrix).map(match => match.word)'), [],
    'leaving Daily restores the Campaign dictionary view');
});

test('Daily header pill replaces the puzzle number with a live tabular countdown and stops its interval on exit', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'daily-golden.css'), 'utf8');

  const pillMatch = html.match(/<div id="dailyHeaderPill"[\s\S]*?<\/div>/);
  assert.ok(pillMatch, 'the Daily header pill exists in index.html');
  const pillHtml = pillMatch[0];
  const pillText = pillHtml.replace(/<[^>]+>/g, ' ');
  assert.match(pillHtml, /id="dailyHeaderCountdown"/, 'the header pill carries the live countdown');
  assert.match(pillHtml, /class="dhp-timer"/, 'the countdown sits inside the recessed timer chip');
  assert.match(pillHtml, /class="dhp-countdown"/, 'the countdown uses the tabular numeric span');
  assert.doesNotMatch(pillHtml, /dailyChallengeNo/, 'the old puzzle-number element is gone');
  assert.doesNotMatch(pillText, /#/, 'no hashtag puzzle number remains in the header pill');
  assert.doesNotMatch(pillHtml, /aria-live="polite"/, 'the ticking pill is not a live region');

  assert.doesNotMatch(html, /vault-riddle-head|dailyRiddleIndex|vaultLock[123]|vaultBolt[123]|vaultGem[123]|dailyPacePill|رمز ۱ از ۳/,
    'the lock-pill row and its index label are removed from the vault markup');
  assert.match(css, /#game-screen\.daily-mode #dailyHeaderPill \.dhp-countdown\s*\{[^}]*font-variant-numeric:\s*tabular-nums/s,
    'the countdown uses tabular numerals so its width never jitters');
  assert.match(css, /#game-screen\.daily-mode #dailyHeaderPill \.dhp-countdown\s*\{[^}]*direction:\s*ltr/s,
    'the countdown digits read left-to-right inside the RTL pill');
  assert.doesNotMatch(css, /\.vault-lock-pill|\.vault-riddle-head|\.vault-riddle-index/,
    'the removed lock-pill styles are gone');

  const g = vaultGame();
  g.run('royalMsToMidnight = () => 12345000;');
  g.run('royalStartDailyChallenge()');
  assert.equal(g.run('dailyRuntime.headerCountdownId != null'), true, 'the header countdown interval starts with Daily');
  assert.equal(g.run("document.getElementById('dailyHeaderCountdown').textContent"), '۰۳:۲۵:۴۵');
  g.run('royalMsToMidnight = () => 12344000;');
  g.tick(1000);
  assert.equal(g.run("document.getElementById('dailyHeaderCountdown').textContent"), '۰۳:۲۵:۴۴',
    'the header countdown ticks once per second');
  g.run('royalTeardownDaily()');
  assert.equal(g.run('dailyRuntime.headerCountdownId'), null, 'leaving Daily clears the header countdown interval');
  assert.equal(g.run('dailyRuntime.active'), false);
  g.run('royalMsToMidnight = () => 12343000;');
  g.tick(1000);
  assert.equal(g.run("document.getElementById('dailyHeaderCountdown').textContent"), '۰۳:۲۵:۴۴',
    'the cleared interval never updates the header again');

  const g2 = vaultGame();
  g2.run('royalMsToMidnight = () => 12345000;');
  g2.run('royalStartDailyChallenge()');
  g2.run("document.getElementById('game-screen').classList.remove('daily-mode');");
  g2.tick(1000);
  assert.equal(g2.run('dailyRuntime.headerCountdownId'), null,
    'the header countdown self-stops if Daily mode is no longer active');
});

test('tapping a Daily word plaque switches the active riddle and highlight', () => {
  const g = vaultGame();
  g.run(`window.CharkhDailyRiddles = {
    'آینه': 'چیستان آینه', 'آواز': 'چیستان آواز', 'کاوه': 'چیستان کاوه', 'رستم': 'چیستان رستم', 'ضحاک': 'چیستان ضحاک', 'خیام': 'چیستان خیام',
    'آرش': 'چیستان آرش', 'آوا': 'چیستان آوا', 'هما': 'چیستان هما'
  };`);
  g.run('royalBindEvents()');
  g.run('royalStartDailyChallenge()');
  const targets = g.json('dailyRuntime.targetWords');
  const expected = g.json('dailyRuntime.targetWords.map((w, i) => dailyRiddleFor(w, i))');
  const riddleText = () => g.run("document.getElementById('dailyRiddleText').textContent");
  assert.equal(g.run('dailyRuntime.riddleIndex'), 0);
  assert.equal(riddleText(), expected[0]);

  const thirdGroup = { dataset: { word: targets[2] }, closest: () => thirdGroup };
  const innerSlot = { closest: () => thirdGroup };
  g.dispatch('hudGoalSlots', 'click', { target: innerSlot });
  assert.equal(g.run('dailyRuntime.riddleIndex'), 2, 'tapping the third plaque selects its riddle');
  assert.equal(riddleText(), expected[2]);

  const secondGroup = { dataset: { word: targets[1] }, closest: () => secondGroup };
  g.dispatch('hudGoalSlots', 'click', { target: secondGroup });
  assert.equal(g.run('dailyRuntime.riddleIndex'), 1);
  assert.equal(riddleText(), expected[1]);

  const unknownGroup = { dataset: { word: 'ناموجود' }, closest: () => unknownGroup };
  g.dispatch('hudGoalSlots', 'click', { target: unknownGroup });
  assert.equal(g.run('dailyRuntime.riddleIndex'), 1, 'a non-target plaque never changes the riddle');

  const firstGroup = { dataset: { word: targets[0] }, closest: () => firstGroup };
  let prevented = false;
  g.dispatch('hudGoalSlots', 'keydown', { key: 'Enter', target: firstGroup, preventDefault() { prevented = true; } });
  assert.equal(g.run('dailyRuntime.riddleIndex'), 0, 'keyboard Enter selects the plaque too');
  assert.equal(riddleText(), expected[0]);
  assert.equal(prevented, true);
});

// ─────────────────────────────────────────────────────────────────────────────
// Anti-luck engine: position/orientation-independent bonus words (every valid
// word touching a changed cell of the slide), per-stage chest cap, and a refill
// that leaves the player's setup alone.
// ─────────────────────────────────────────────────────────────────────────────

// A rows×cols board of inert «ژ» with words written right-to-left on given rows.
function bonusBoard(rows, cols, rowWords, targets) {
  const g = game();
  g.sandbox.testMatrix = Array.from({ length: rows }, (_, r) => {
    const row = Array(cols).fill('ژ');
    [...(rowWords[r] || '')].forEach((ch, k) => { row[cols - 1 - k] = ch; });
    return row;
  });
  g.sandbox.testTargets = targets;
  g.run(`state.targetWords = testTargets.slice(); state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.hint = null;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));`);
  return g;
}
const collected = g => g.json('collectNewMatches().map(m => m.word)');

test('a column slide credits crossing bonus words touching changed cells and still accepts a crossing target', () => {
  for (const [targets, expected] of [[['شاه'], ['ابر']], [['ابر'], ['ابر']]]) {
    const g = bonusBoard(4, 4, { 1: 'ابر' }, targets);
    slideInPlace(g, 'COL', 3);
    assert.deepEqual(collected(g), expected);
  }
  // Anti-exploit guards: untouched perpendicular rows and no-op letter changes never credit
  const untouchedRow = bonusBoard(4, 4, { 1: 'ابر', 2: 'نان' }, ['شاه']);
  slideInPlace(untouchedRow, 'ROW', 2);
  assert.deepEqual(collected(untouchedRow), ['نان'], 'slid row «نان» credits while untouched row «ابر» stays unclaimed');
  const noLetterChange = bonusBoard(4, 4, { 1: 'ابر' }, ['شاه']);
  slideInPlace(noLetterChange, 'ROW', 0);
  assert.deepEqual(collected(noLetterChange), [], 'a slide where no letter in the line changes credits nothing');
});

test('a slide with no net movement (full wrap) never credits a preformed bonus word', () => {
  const g = bonusBoard(4, 4, { 1: 'ابر' }, ['شاه']);
  g.run(`applyCyclicShift('ROW', 1, 4)`);
  assert.deepEqual(collected(g), []);
});

test('a target-solving slide credits every valid bonus word formed, and a non-target slide credits all of them too', () => {
  const solving = bonusBoard(4, 4, { 1: 'کاهو' }, ['کاه']);
  slideInPlace(solving, 'ROW', 1);
  assert.deepEqual(collected(solving), ['کاه', 'کاهو', 'اهو'],
    'target «کاه» plus every valid bonus formed by the same slide («کاهو» and «اهو»)');

  const plain = bonusBoard(4, 4, { 1: 'کاهو' }, ['شاه']);
  slideInPlace(plain, 'ROW', 1);
  assert.deepEqual(collected(plain), ['کاهو', 'کاه', 'اهو'],
    'no valid word is dropped in favour of a longer one: longest first, then scan order');

  // Real scoring path: target and every co-formed bonus score and reach the vault;
  // bonus scoring stays flat (combo pinned at 1, no combo build/break).
  solving.run('collectNewMatches().forEach(match => scoreMatch(match, 0))');
  assert.deepEqual(solving.json('Array.from(state.foundTargets)'), ['کاه']);
  assert.deepEqual(solving.json('state.stageBonusWords'), ['کاهو', 'اهو']);
  assert.equal(solving.run('state.piggyCount'), 2, 'each credited bonus word fills the piggy bank once');
  assert.equal(solving.run('currentCombo'), 1, 'bonus does not build combo');
});

for (const [rows, cols, cap] of [[2, 3, 5], [3, 3, 8], [3, 4, 10], [4, 4, 12], [4, 5, 15], [5, 5, 15]]) {
  test(`${rows}×${cols}: the stage chest accepts at most ${cap} bonus word(s); targets still count`, () => {
    const g = bonusBoard(rows, cols, {}, ['شاه']);
    assert.equal(g.run(`maxBonusPerLevel(${rows}, ${cols})`), cap);
    const place = word => g.run(`[...'${word}'].forEach((ch, k) => { state.grid[0][${cols} - 1 - k].letter = ch; });`);
    ['ابر', 'باد', 'نان', 'ماه', 'کوه', 'سیب', 'برف', 'توت', 'موز', 'میز', 'سنگ', 'شیر', 'اسب', 'گاو', 'دست'].forEach((word, i) => {
      place(word);
      slideInPlace(g, 'ROW', 0);
      assert.deepEqual(collected(g), i < cap ? [word] : [], `bonus #${i + 1}`);
      g.run('collectNewMatches().forEach(match => scoreMatch(match, 0))');
    });
    assert.equal(g.run('state.stageBonusWords.length'), cap);
    assert.equal(g.run('state.piggyCount'), Math.min(cap, 8), 'piggy bank stays capped at 8 words');

    place('شاه');
    slideInPlace(g, 'ROW', 0);
    assert.deepEqual(collected(g), ['شاه']);
  });
}

test('the chest cap never touches the Daily Challenge', () => {
  const g = bonusBoard(4, 4, { 1: 'ابر' }, ['ابر']);
  g.run(`dailyRuntime.active = true; state.stageBonusWords = ['a', 'b', 'c', 'd', 'e', 'f'];`);
  slideInPlace(g, 'COL', 3);
  assert.deepEqual(collected(g), ['ابر']);
});

test('a bonus word earns flat base points and neither builds nor feeds the combo', () => {
  const g = bonusBoard(4, 4, {}, ['شاه']);
  const gains = g.json(`(() => {
    const cells = [{ r: 0, c: 3 }, { r: 0, c: 2 }, { r: 0, c: 1 }];
    const score = word => scoreMatch({ word, length: 3, cells, axis: 'ROW' }, 0);
    const bonus = [score('ابر').gained, score('باد').gained];
    const target = score('شاه');
    return { bonus, targetCombo: target.combo, after: score('نان').gained, combo: currentCombo };
  })()`);
  assert.deepEqual(gains, { bonus: [90, 90], targetCombo: 1, after: 90, combo: 1 });
});

test('an active 2-step hint still suppresses a bonus word formed on the slid line itself', () => {
  for (const [hinted, expected] of [[false, ['ابر']], [true, []]]) {
    const g = bonusBoard(4, 4, {}, ['شاه']);
    g.run(`state.grid[1].forEach((tile, c) => { tile.letter = ['ب', 'ا', 'ژ', 'ر'][c]; });`);
    if (hinted) g.run(`setActiveHint({ axis: 'ROW', index: 1, dir: 1, steps: 2, shift: 2, word: 'شاه', cells: [] })`);
    g.run(`applyCyclicShift('ROW', 1, 1)`);
    assert.deepEqual(collected(g), expected, `hinted=${hinted}`);
  }
});

// 3×4: «کوه» is ready on row 2. Under the static-board rule, matching it must
// keep every tile (including the shared cells) at its exact coordinate.
function preservationGame(targets) {
  const g = game();
  g.sandbox.testMatrix = [['ژ', 'د', 'ژ', 'ژ'], ['ژ', 'ژ', 'ا', 'ب'], ['ژ', 'ه', 'و', 'ک']];
  g.sandbox.testTargets = targets;
  g.run(`setBoardDimensions(3, 4);
    state.targetWords = testTargets.slice(); state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    globalThis.__planned = 0;
    const stub = planSolvableRefill;
    planSolvableRefill = (...args) => { __planned++; return stub(...args); };
    globalThis.__gravityCalls = 0;
    const realGravity = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => { __gravityCalls++; return realGravity(...args); };`);
  tagTileIds(g);
  g.__beforeSnapshot = snapshotTaggedGrid(g);
  slideInPlace(g, 'ROW', 2);
  g.__clearedCoords = g.json('collectNewMatches().filter(m => m.word === "کوه").flatMap(m => m.cells.map(c => ({ r: c.r, c: c.c })))');
  assert.equal(g.__clearedCoords.length, 3, 'کوه 3 target cells detected before explosion');
  g.run('resolveBoardScan()');
  settleAllFrames(g);
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['کوه']);
  return g;
}

test('matching a target word conserves exact tile objects and letter multiset through gravity refill', () => {
  const g = preservationGame(['کوه', 'باد']);
  assert.equal(g.run('__planned'), 0, 'the old wave-refill planner never runs');
  assert.equal(g.run('__gravityCalls'), 1, 'exactly one gravity + same-letter refill runs after explosion');
  assert.equal(g.run('lastRefillAutoReshuffled'), false, 'no auto-reshuffle runs');
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter', 'refill mode is deterministic same-letter gravity scatter');
  assert.equal(g.run('lastRefillSilentMutations'), 0, 'zero silent letter rewrites');
  assertGravityConservation(g.__beforeSnapshot, snapshotTaggedGrid(g), g.__clearedCoords, 'preservation 3×4');
  assert.equal(g.run('state.grid.flat().every(tile => !!tile && !!tile.letter && !tile.matched && !tile.locked && !tile.morph)'), true,
    'no tile is left locked, matched or morphing after settle');
  assert.equal(g.run('state.grid.flat().length'), g.__beforeSnapshot.flat().length, 'exact same tile count');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, 'found word broken and no longer aligned');
  assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [], 'post-refill board credits nothing passively');
  g.run('resolveBoardScan();');
  settleAllFrames(g);
  assert.deepEqual(g.json('[...state.foundTargets]'), ['کوه'], 'no duplicate target credit');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no bonus word is fabricated by any refill');
  assert.equal(g.run('__gravityCalls'), 1, 'second scan does not trigger extra gravity');
});

test('matching a word never introduces new letters for another target mid-level', () => {
  const g = preservationGame(['کوه', 'باد', 'سیب']);
  assert.equal(g.run('__planned'), 0, 'the old refill planner never runs');
  assert.equal(g.run('__gravityCalls'), 1, 'gravity + same-letter refill runs once');
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter');
  assertGravityConservation(g.__beforeSnapshot, snapshotTaggedGrid(g), g.__clearedCoords, 'no-new-letters 3×4');
  const letters = g.json('boardLetterMatrix().flat().sort()');
  assert.equal(letters.includes('س'), false, 'no س tile appears from nowhere');
  assert.equal(letters.includes('ی'), false, 'no ی tile appears from nowhere');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'سیب')`), false, 'unfound «سیب» is never fabricated or preformed');
});

test('an already-found exploded target never re-triggers or awards duplicate credit', () => {
  const g = game();
  const matrix = [
    ['ژ', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ژ'],
    ['ه', 'و', 'ک', 'ژ']
  ];
  g.sandbox.testMatrix = matrix;
  g.run(`setBoardDimensions(4, 4); gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0; state.levelWords = 0;
    state.targetWords = ['کوه', 'باد']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.hint = null;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));`);
  g.run('resolveBoardScan();');
  settleAllFrames(g);
  const first = g.json(`({ found: [...state.foundTargets], score: state.levelScore, words: state.levelWords,
    claimed: Array.from(state.claimedWords), board: boardLetterMatrix() })`);
  assert.deepEqual(first.found, ['کوه'], 'the target is found once');
  assert.equal(first.words, 1, 'exactly one word is credited');
  assert.ok(first.score > 0, 'first discovery scores');
  assert.equal(g.scan(first.board).some(m => m.word === 'کوه'), false, 'found target exploded and was cleared from board');
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter', 'non-final target find ran gravity refill');

  // 1) Re-scanning the settled post-refill board awards zero extra score.
  g.run('resolveBoardScan();');
  settleAllFrames(g);
  assert.equal(g.run('state.levelScore'), first.score, 're-scan awards zero extra score');
  assert.equal(g.run('state.levelWords'), 1, 'word counter stays at one');
  assert.deepEqual(g.json('[...state.foundTargets]'), ['کوه'], 'no duplicate found entry');

  // 2) Re-forming «کوه» physically on row 3 and touching it with a real slide still awards nothing.
  g.run(`state.grid[3][3].letter = 'ک'; state.grid[3][2].letter = 'و'; state.grid[3][1].letter = 'ه';`);
  assert.equal(g.scan(g.json('boardLetterMatrix()')).some(m => m.word === 'کوه'), true, 'کوه physically re-formed on board');
  slideInPlace(g, 'ROW', 3);   // real non-passive slide context on row 3 so کوه touches changed cells
  const beforeRescanScore = g.run('state.levelScore');
  g.run(`resolveBoardScan();`);
  settleAllFrames(g);
  assert.equal(g.run('state.levelScore'), beforeRescanScore, 're-forming an already-found target awards zero score even on a real slide');
  assert.equal(g.run('state.levelWords'), 1, 'word counter never increments again');
  assert.deepEqual(g.json('[...state.foundTargets]'), ['کوه'], 'found set unchanged');
  assert.equal(g.run(`state.claimedWords.has('کوه')`), true, 'word stays claimed exactly once');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

test('enforceQuietRefillBoard only adjusts newSlots and never mutates surviving tiles', () => {
  const g = game();
  const res = g.json(`(() => {
    const cells = emptyCellMatrix(3, 3);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells[r][c] = { letter: 'ژ', isTarget: false };
    // «ابر» right-to-left on row 0: col2=ا (survivor), col1=ب (newSlot), col0=ر (survivor)
    cells[0][2] = { letter: 'ا', isTarget: false };
    cells[0][1] = { letter: 'ب', isTarget: false };
    cells[0][0] = { letter: 'ر', isTarget: false };
    const newSlots = [{ r: 0, c: 1 }];
    const before = cells.map(row => row.map(cell => cell.letter));
    const out = enforceQuietRefillBoard(cells, newSlots);
    const survivorSame = out.every((row, r) => row.every((cell, c) =>
      (r === 0 && c === 1) || cell.letter === before[r][c]));
    const newSlotChanged = out[0][1].letter !== before[0][1];
    const quiet = scanLetterMatrix(cellsToLetterMatrix(out)).length === 0;

    // A match made only of survivors cannot be fixed without touching them.
    const cells2 = emptyCellMatrix(3, 3);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells2[r][c] = { letter: 'ژ', isTarget: false };
    cells2[0][2] = { letter: 'ا', isTarget: false };
    cells2[0][1] = { letter: 'ب', isTarget: false };
    cells2[0][0] = { letter: 'ر', isTarget: false };
    cells2[1][0] = { letter: 'ژ', isTarget: false };
    const before2 = cells2.map(row => row.map(cell => cell.letter));
    const out2 = enforceQuietRefillBoard(cells2, [{ r: 1, c: 0 }]);
    const survivorOnlyUntouched = out2.every((row, r) => row.every((cell, c) => cell.letter === before2[r][c]));
    const survivorOnlyMatchRemains = scanLetterMatrix(cellsToLetterMatrix(out2)).some(m => m.word === 'ابر');
    return { survivorSame, newSlotChanged, quiet, survivorOnlyUntouched, survivorOnlyMatchRemains };
  })()`);
  assert.equal(res.survivorSame, true, 'surviving cells keep their exact letters');
  assert.equal(res.newSlotChanged, true, 'the newSlot letter is adjusted to break the match');
  assert.equal(res.quiet, true, 'the board becomes quiet');
  assert.equal(res.survivorOnlyUntouched, true, 'a survivor-only match is never fixed by mutating survivors');
  assert.equal(res.survivorOnlyMatchRemains, true, 'the survivor-only match is left for the honest auto-reshuffle');
});

test('deferred refill prefers an L-1 horizontal silhouette when a fresh row permits it', () => {
  const g = game();
  const result = g.json(`(() => {
    state.level = 48; state.targetWords = ['کتاب']; state.foundTargets = new Set();
    const base = emptyCellMatrix(3, 4);
    for (let r = 1; r < 3; r++) for (let c = 0; c < 4; c++) base[r][c] = { letter: 'ژ', isTarget: false };
    const before = JSON.stringify(base);
    const slots = Array.from({length: 4}, (_, c) => ({r: 0, c}));
    const planned = planNewSlotsRefill(base, slots, { enforceCap: false });
    return { planned: !!planned, baseUnchanged: before === JSON.stringify(base),
      survivors: planned && planned.slice(1).every((row, i) => JSON.stringify(row) === JSON.stringify(base[i + 1])),
      audit: planned && evaluateBoardReadability(planned, ['کتاب'], 2),
      matches: planned && scanLetterMatrix(cellsToLetterMatrix(planned)).length };
  })()`);
  assert.equal(result.planned, true);
  assert.equal(result.baseUnchanged, true);
  assert.equal(result.survivors, true);
  assert.equal(result.matches, 0);
  assert.equal(result.audit.atAGlanceCount, 1);
});

test('a matched word on a crowded board never triggers a free auto-reshuffle, toast, or letter rewrite', () => {
  const g = game();
  g.sandbox.testMatrix = [
    ['ا', 'ژ', 'ژ', 'ژ'],
    ['ه', 'و', 'ک', 'ژ'],
    ['ب', 'ژ', 'ژ', 'ژ'],
    ['ر', 'ژ', 'ژ', 'ژ']
  ];
  g.run(`setBoardDimensions(4, 4); gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['کوه', 'باد']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.hint = null;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });
    window.__shufflePulses = 0; pulseBoardShuffle = () => { window.__shufflePulses++; };`);
  tagTileIds(g);
  const before = snapshotTaggedGrid(g);
  g.run('resolveBoardScan();');
  settleAllFrames(g);

  assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['کوه']);
  assert.equal(g.run('lastRefillAutoReshuffled'), false, 'no auto-reshuffle runs');
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter', 'same-letter gravity refill runs (not a free shuffle)');
  assert.equal(g.run('state.coins'), 100, 'no coins touched');
  assert.deepEqual(g.json('window.__toasts'), [], 'no auto-reshuffle notice appears');
  assert.equal(g.run('window.__shufflePulses'), 0, 'no board-shuffle visual feedback fires');
  assertGravityConservation(before, snapshotTaggedGrid(g), [{ r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }], 'crowded board gravity');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, 'found «کوه» broken after gravity refill');
  assert.equal(g.run('state.grid.flat().every(tile => !tile.morph)'), true, 'no tile left morphing after settle');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

test('matching a word never injects missing letters for another target and never auto-reshuffles', () => {
  const g = game();
  g.sandbox.testMatrix = [
    ['ژ', 'ژ', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ژ'],
    ['ه', 'و', 'ک', 'ژ']
  ];
  g.run(`setBoardDimensions(3, 4); gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0; state.freeReveals = 0;
    state.targetWords = ['کوه', 'کتاب']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.hint = null;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });
    window.__shufflePulses = 0; pulseBoardShuffle = () => { window.__shufflePulses++; };`);
  tagTileIds(g);
  const before = snapshotTaggedGrid(g);
  g.run('resolveBoardScan();');
  settleAllFrames(g);

  assert.deepEqual(g.json('Array.from(state.foundTargets)'), ['کوه']);
  assert.equal(g.run('lastRefillAutoReshuffled'), false, 'no auto-reshuffle runs');
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter');
  assert.deepEqual(g.json('window.__toasts'), [], 'no toast appears');
  assert.equal(g.run('window.__shufflePulses'), 0, 'no shuffle pulse fires');
  assertGravityConservation(before, snapshotTaggedGrid(g), [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }], 'no missing-letter injection');
  const flatLetters = g.json('boardLetterMatrix().flat()');
  for (const missing of ['ت', 'ا', 'ب']) {
    assert.equal(flatLetters.includes(missing), false, `missing letter «${missing}» is never injected for «کتاب»`);
  }
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کتاب')`), false, '«کتاب» never fabricated');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
});

test('applyGravityAndRefill is synchronous, deterministic, conserves multiset, and never refills on zero cleared target cells', () => {
  const g = bonusBoard(4, 4, {}, ['شاه']);
  g.run(`dailyRuntime.active = true; onDailyCascadeSettled = () => {};
    state.foundTargets = new Set(['شاه']);
    state.claimedWords = new Set(['شاه']);
    globalThis.__beforeMatrix = boardLetterMatrix();`);
  tagTileIds(g);

  // 1) With no cleared target cells (e.g. pure bonus path): callback fires synchronously and grid is 100% static.
  g.run(`globalThis.__settledIdle = 0;
    applyGravityAndRefill(() => { __settledIdle++; });`);
  assert.equal(g.run('__settledIdle'), 1, 'idle settle callback fires synchronously');
  assert.equal(g.run('lastRefillMode'), 'static', 'zero cleared cells never trigger gravity');
  assert.deepEqual(g.json('boardLetterMatrix()'), g.json('__beforeMatrix'), 'zero-cleared board letters untouched');

  // 2) With real cleared target cells (top row 0 cols 1..3): exact same letters drop/scatter deterministically.
  const runOnce = () => g.json(`(() => {
    state.grid.forEach((row, r) => row.forEach((t, c) => { t.__testId = r + '_' + c; }));
    const before = state.grid.map((row, r) => row.map((t, c) => ({ id: t.__testId, letter: t.letter, r, c })));
    let settled = 0;
    const res = applyGravityAndRefill(() => { settled++; }, {
      clearedCoords: [{ r: 0, c: 1 }, { r: 0, c: 2 }, { r: 0, c: 3 }],
      foundWords: ['شاه'],
      seed: 'daily-deterministic-test',
      checkHints: false
    });
    return {
      settled, after: state.grid.map((row, r) => row.map((t, c) => ({ id: t.__testId, letter: t.letter, r, c }))),
      before, matrix: res.matrix,
      lettersPos: state.grid.map(row => row.map(t => t.letter))
    };
  })()`);
  const r1 = runOnce();
  const r2 = runOnce();
  assert.equal(r1.settled, 1, 'target-cleared settle callback fires synchronously (no animation timer dependency)');
  assert.deepEqual(r1.matrix, r2.matrix, 'same-letter scatter is 100% deterministic for identical seed and inputs');
  assert.deepEqual(r1.lettersPos, r2.lettersPos, 'tile letter placement is deterministic for identical seed and inputs');
  assertGravityConservation(r1.before, r1.after, [{ r: 0, c: 1 }, { r: 0, c: 2 }, { r: 0, c: 3 }], 'Daily synchronous gravity');
  g.run('dailyRuntime.active = false;');
});

test('Daily target matches explode with gravity and same-letter refill while preserving exact multiset', () => {
  const g = game();
  const matrix = [
    ['ژ', 'د', 'ژ', 'ژ'],
    ['ژ', 'ژ', 'ا', 'ب'],
    ['ه', 'و', 'ک', 'ژ'],
    ['ژ', 'ژ', 'ژ', 'ژ']
  ];
  g.sandbox.testMatrix = matrix;
  g.run(`setBoardDimensions(4, 4); gridSize = 4;
    dailyRuntime.active = true; goldenRefillRng = null;
    onDailyCascadeSettled = () => {};
    state.targetWords = ['کوه', 'باد'];
    state.foundTargets = new Set(); state.claimedWords = new Set(); state.scoredSignatures = new Set();
    state.stageBonusWords = []; state.piggyCount = 0; state.hint = null; state.levelScore = 0;
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));`);
  tagTileIds(g);
  const before = snapshotTaggedGrid(g);
  const cleared = g.json('collectNewMatches().filter(m => m.word === "کوه").flatMap(m => m.cells.map(c => ({ r: c.r, c: c.c })))');
  assert.equal(cleared.length, 3);

  g.run('resolveBoardScan(false);');
  settleAllFrames(g);

  assert.deepEqual(g.json('[...state.foundTargets]'), ['کوه']);
  assertGravityConservation(before, snapshotTaggedGrid(g), cleared, 'Daily target match gravity');
  assert.equal(g.run('lastRefillAutoReshuffled'), false);
  assert.equal(g.run('lastRefillMode'), 'gravity-scatter');
  assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'کوه')`), false, 'Daily found word broken after refill');
  assert.equal(g.run('state.piggyCount'), 0, 'zero bonus credited in Daily');
  assert.deepEqual(g.json('state.stageBonusWords'), [], 'no Daily bonus words fabricated');
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [], 'settled Daily board never auto-credits passively');
  g.run('dailyRuntime.active = false;');
});

test('filler avoids a letter that would let one slide form a bonus word, unless it is a target', () => {
  // Read right-to-left «برژ?» — with «ا» one slide turns it into «ابرژ».
  const g = game();
  const pick = goals => g.run(`pickCleanFillerLetter(() => 0, ['ر', 'ب'], ${JSON.stringify(goals)},
    { cells: [[null, { letter: 'ژ' }, { letter: 'ر' }, { letter: 'ب' }]], r: 0, c: 0 })`);
  assert.notEqual(pick([]), 'ا');
  assert.equal(pick(['ابر']), 'ا');
});

test('the per-stage bonus count survives reload and practice mode, and resets on a new stage', () => {
  const g = game();
  g.run(`const disk = {};
    localStorage.setItem = (key, value) => { disk[key] = value; };
    localStorage.getItem = key => disk[key] || null;
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; syncMenuHUD = () => {};
    loadLevel(12);
    state.stageBonusWords = ['ابر'];
    flushProgress();
    state.stageBonusWords = [];
    loadSave();`);
  assert.deepEqual(g.json('state.stageBonusWords'), ['ابر'], 'restored from disk');

  g.run(`beginPractice(3); state.stageBonusWords.push('باد'); exitPracticeMode();`);
  assert.deepEqual(g.json('state.stageBonusWords'), ['ابر'], 'practice never spends the real stage cap');

  g.run('loadLevel(13, 0, { keepProgress: true })');
  assert.deepEqual(g.json('state.stageBonusWords'), []);
});

// ─────────────────────────────────────────────────────────────────────────────
// Curated vocabulary expansion: integrity, minimum counts, safety denylist
// ─────────────────────────────────────────────────────────────────────────────

test('every target and bonus word is clean Persian, normalized, correctly sized, and duplicate-free', () => {
  const g = game();
  const report = g.json(`(() => {
    const allowed = new Set('اآبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی'.split(''));
    const norm = word => String(word).trim()
      .replace(/[\\u064B-\\u065F\\u0670\\u0640]/g, '')
      .replace(/\\u200c/g, '')
      .replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه');
    const problems = [];
    const counts = {};
    for (const [name, source] of [['TARGET', window.TARGET_WORDS], ['BONUS', window.BONUS_WORDS]]) {
      counts[name] = {};
      for (const len of [3, 4, 5]) {
        const list = source[len] || [];
        counts[name][len] = list.length;
        const seen = new Set();
        for (const raw of list) {
          if (typeof raw !== 'string' || raw !== raw.trim() || !raw) { problems.push(name + len + ':trim:' + raw); continue; }
          if ([...raw].some(ch => !allowed.has(ch))) problems.push(name + len + ':char:' + raw);
          const key = norm(raw);
          if (key.length !== len) problems.push(name + len + ':len:' + raw);
          if (seen.has(key)) problems.push(name + len + ':dup:' + raw);
          seen.add(key);
        }
      }
    }
    const bonusKeys = new Set([3, 4, 5].flatMap(len => (window.BONUS_WORDS[len] || []).map(norm)));
    const missingFromBonus = [3, 4, 5].flatMap(len => (window.TARGET_WORDS[len] || [])
      .map(norm).filter(key => !bonusKeys.has(key)));
    const easyProblems = [];
    for (const len of [3, 4]) {
      const targetKeys = new Set((window.TARGET_WORDS[len] || []).map(norm));
      const easy = window['EASY_TARGET_' + len] || [];
      if (new Set(easy).size !== easy.length) easyProblems.push('dup' + len);
      easy.forEach(word => {
        if (word.length !== len || !targetKeys.has(word)) easyProblems.push('easy' + len + ':' + word);
      });
    }
    return { problems, missingFromBonus, easyProblems, counts, bankSize: window.WORD_BANK_SIZE };
  })()`);
  assert.deepEqual(report.problems, [], 'no malformed, non-Persian, mis-sized or duplicate entries');
  assert.deepEqual(report.missingFromBonus, [], 'every target word is also accepted in the bonus dictionary');
  assert.deepEqual(report.easyProblems, [], 'EASY_TARGET_3/4 are unique normalized subsets of the targets');
  assert.equal(report.bankSize, report.counts.BONUS[3] + report.counts.BONUS[4] + report.counts.BONUS[5]);
});

test('expanded vocabulary preserves target variety, bonus supersets and onboarding pool quality', () => {
  const g = game();
  const report = g.json(`(() => {
    const target = {}, bonus = {}, exclusive = {}, missing = [];
    for (const len of [3, 4, 5]) {
      const targets = TARGET_BY_LEN[len], bonuses = BONUS_BY_LEN[len];
      const targetSet = new Set(targets), bonusSet = new Set(bonuses);
      target[len] = targets.length; bonus[len] = bonuses.length;
      exclusive[len] = bonuses.filter(word => !targetSet.has(word)).length;
      missing.push(...targets.filter(word => !bonusSet.has(word)));
    }
    return { target, bonus, exclusive, missing, total: WORD_BANK_SIZE,
      easy3: EASY_TARGET_3.length, easy4: EASY_TARGET_4.length };
  })()`);
  for (const [len, minimum] of [[3, 220], [4, 420], [5, 310]]) {
    assert.ok(report.target[len] >= minimum, `${len}-letter targets retain reviewed variety`);
    assert.ok(report.exclusive[len] > 0, `${len}-letter bank includes bonus-only vocabulary`);
    assert.equal(report.bonus[len], report.target[len] + report.exclusive[len],
      `${len}-letter exported bonus pool counts targets once`);
  }
  assert.deepEqual(report.missing, [], 'all targets remain accepted bonus words');
  assert.equal(report.total, Object.values(report.bonus).reduce((sum, count) => sum + count, 0));
  assert.ok(report.easy3 >= 100 && report.easy3 <= 185 && report.easy4 >= 100 && report.easy4 <= 240,
    `easy onboarding pools stay within size bounds (${report.easy3}/${report.easy4})`);
  // Size accounting is not a claim that the requested huge expansion is complete.
});

test('pure-noun overhaul: representative verbs, adverbs/fillers and -ها plurals are absent everywhere and blocklisted', () => {
  const g = game();
  const banned = [
    'بود', 'شد', 'رفت', 'خواست', 'گرفت', 'ماند', 'نشست', 'میدوید', 'سوختن', 'جویدن',
    'خیلی', 'شاید', 'کاملا', 'مرسی', 'برعکس', 'عقب', 'اصل', 'تولید',
    'تبها', 'توتها', 'صداها'
  ];
  for (const word of banned) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), false, `${word} must be absent from DICT_SET`);
    assert.equal(g.run(`[3, 4, 5].some(len => TARGET_BY_LEN[len].includes(normalizeWord('${word}')))`), false,
      `${word} must be absent from TARGET pools`);
    assert.equal(g.run(`[3, 4, 5].some(len => BONUS_BY_LEN[len].includes(normalizeWord('${word}')))`), false,
      `${word} must be absent from BONUS pools`);
  }
  const fs = require('node:fs'), path = require('node:path');
  const blocklist = fs.readFileSync(path.join(__dirname, '..', 'tools', 'wordbank', 'blocklist.txt'), 'utf8');
  const blocked = new Set(blocklist.replace(/#.*$/gm, '').split(/\s+/).filter(Boolean));
  for (const word of banned) {
    assert.equal(blocked.has(word), true, `${word} must stay in tools/wordbank/blocklist.txt`);
  }
  assert.equal(g.run(`Array.from(DICT_SET).some(word => word.endsWith('ها'))`), false,
    'no dictionary word may end with the mechanical plural suffix ها');
});

test('3-tier pools partition TARGET exactly and rank everyday familiarity, never letter rarity', () => {
  const g = game();
  const res = g.json(`(() => {
    const problems = [], counts = {};
    for (const len of [3, 4, 5]) {
      const tiers = [1, 2, 3].map(t => TARGET_TIER_POOLS[len][t]);
      counts[len] = tiers.map(a => a.length);
      const all = tiers.flat();
      const targetSet = new Set(TARGET_BY_LEN[len]);
      if (new Set(all).size !== all.length) problems.push('dup' + len);
      if (all.some(w => !targetSet.has(w))) problems.push('outside' + len);
      if (targetSet.size !== all.length) problems.push('size' + len + ':' + targetSet.size + '/' + all.length);
    }
    if (EASY_TARGET_3 !== TARGET_TIER_POOLS[3][1] || EASY_TARGET_4 !== TARGET_TIER_POOLS[4][1]) problems.push('easy-alias');
    const totals = [1, 2, 3].map(t => [3, 4, 5].reduce((s, len) => s + TARGET_TIER_POOLS[len][t].length, 0));
    // Everyday-familiar words stay Tier 1 even when spelled with ع ح ص ط ق غ:
    const tier1Anchors = ['عسل', 'قاشق', 'اتاق', 'صابون', 'شمع', 'پنجره', 'ساعت', 'طوطی', 'صبح', 'عکس', 'غذا']
      .map(normalizeWord);
    const anchorBad = tier1Anchors.filter(w => wordDifficultyTier(w) !== 1);
    // Niche words are bonus-only (still in DICT_SET), never required targets:
    const niche = ['زین', 'بید', 'گونیا', 'بلم', 'نعل'].map(normalizeWord);
    const nicheBad = niche.filter(w =>
      [3, 4, 5].some(len => TARGET_BY_LEN[len].includes(w)));
    const nicheMissingDict = niche.filter(w => !DICT_SET.has(w));
    return { problems, counts, totals, anchorBad, nicheBad, nicheMissingDict };
  })()`);
  assert.deepEqual(res.problems, [], 'tier pools are an exact duplicate-free partition of TARGET_BY_LEN');
  assert.ok(res.counts[3][0] >= 100 && res.counts[4][0] >= 100,
    `Tier 1 pools stay onboarding-sized (${res.counts[3][0]}/${res.counts[4][0]})`);
  assert.ok(res.counts[3][2] >= 30 && res.counts[4][2] >= 30 && res.counts[5][2] >= 30,
    `Tier 3 pools stay fed for late levels (${res.counts[3][2]}/${res.counts[4][2]}/${res.counts[5][2]})`);
  assert.ok(res.totals[0] >= 350 && res.totals[0] <= 600, `Tier 1 total in 350-600 (${res.totals[0]})`);
  assert.ok(res.totals[1] >= 300 && res.totals[1] <= 600, `Tier 2 total in 300-600 (${res.totals[1]})`);
  assert.ok(res.totals[2] >= 150 && res.totals[2] <= 400, `Tier 3 total in 150-400 (${res.totals[2]})`);
  assert.deepEqual(res.anchorBad, [], 'ultra-everyday anchors (incl. rare-letter spellings) are Tier 1');
  assert.deepEqual(res.nicheBad, [], 'niche words زین/بید/گونیا/بلم/نعل are NOT in TARGET');
  assert.deepEqual(res.nicheMissingDict, [], 'demoted niche words remain in DICT_SET as BONUS-only');
});

test('progressive difficulty curve: average tier climbs Early (L2-25) < Mid (L46-65) < Late (L80-100)', () => {
  const g = game();
  const averageTier = levels => {
    const tiers = g.json(`(() => {
      const out = [];
      for (const lv of ${JSON.stringify(levels)}) {
        for (const seed of [0, 1, 7, 24]) {
          const rng = createRng('tier-curve:' + lv + ':' + seed);
          const words = pickTargetWords(getLevelPlan(lv).lengths, rng, [], lv);
          words.forEach(word => out.push(wordDifficultyTier(word)));
        }
      }
      return out;
    })()`);
    return tiers.reduce((sum, t) => sum + t, 0) / tiers.length;
  };
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const early = averageTier(range(2, 25));
  const mid = averageTier(range(46, 65));
  const late = averageTier(range(80, 100));
  assert.ok(Math.abs(early - 1) < 1e-9, `L2-25 must be 100% Tier 1, got average ${early}`);
  assert.ok(early < mid, `Early (${early}) < Mid (${mid})`);
  assert.ok(mid < late, `Mid (${mid}) < Late (${late})`);
});

test('safety denylist: no offensive, political, violent, adult or sensitive roots exist in any word pool', () => {
  const g = game();
  const banned = [
    'احمق', 'نادان', 'کور', 'لال', 'زشت', 'لوس', 'پست', 'خسیس', 'فضول', 'مزخرف', 'مسخره', 'ناسزا',
    'بدنام', 'بدبخت', 'ناپاک', 'ناچیز', 'تنبل', 'ترسو', 'مغرور', 'گستاخ', 'بیادب', 'بیشرم', 'بیفکر',
    'نامرد', 'بدخو', 'ظالم', 'فاسد', 'رسوا', 'بدشکل', 'بدقول', 'چاقی', 'کثیفی',
    'سیاست', 'سیاسی', 'وزیر', 'وزارت', 'حکومت', 'رهبر', 'رهبری', 'شورا', 'نظام', 'ارتش', 'سرباز', 'افسر',
    'پلیس', 'ژنرال', 'سردار', 'ستوان', 'سرهنگ', 'جاسوس', 'شهید', 'امام',
    'جنگ', 'نبرد', 'بمب', 'تفنگ', 'اسلحه', 'گلوله', 'شمشیر', 'مبارز', 'اسیر', 'حمله', 'دفاع', 'فرار',
    'جرم', 'دزد', 'قاتل', 'زندان', 'خون', 'زخم', 'مرگ', 'زهر', 'مسموم', 'وحشت', 'وحشی', 'سپر', 'تیغ',
    'چماق', 'مشت', 'موشک', 'لشکر', 'کمان', 'درنده',
    'الکل', 'سیگار', 'معتاد', 'برهنه', 'پستان', 'همجنس', 'ناموس',
    'شیطان', 'مذهب', 'مذهبی', 'اسلام', 'قرآن', 'رمضان', 'قبله', 'اذان', 'مسجد', 'معبد', 'منبر', 'تسبیح',
    'مقدس', 'عمامه', 'محراب', 'مزار', 'زیارت', 'حلال', 'نماز', 'روزه', 'افطار', 'ایمان', 'دین', 'حجاب',
    'پلیدی', 'مجنون', 'کمین'
  ];
  const unsafeRoots = [
    'سیاس', 'جاسوس', 'بمب', 'تفنگ', 'اسلحه', 'گلوله', 'شمشیر', 'الکل', 'سیگار', 'قمار', 'شراب', 'فحش',
    'ناسزا', 'مزخرف', 'مسخره', 'احمق', 'شیطان', 'شهید', 'مسجد', 'نماز', 'قرآن', 'مذهب', 'برهنه', 'پستان',
    'ناموس', 'همجنس', 'وزارت', 'حکومت', 'سرباز', 'پلیس', 'ژنرال', 'زندان', 'قاتل', 'انقلاب', 'تحریم',
    'ترور', 'کشتار', 'جنایت', 'رهبری', 'ارتش', 'اسلحه'
  ];
  const report = g.json(`(() => {
    const norm = word => String(word).trim()
      .replace(/[\\u064B-\\u065F\\u0670\\u0640]/g, '')
      .replace(/\\u200c/g, '')
      .replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه');
    const all = new Set();
    for (const len of [3, 4, 5]) {
      (window.TARGET_WORDS[len] || []).forEach(word => all.add(norm(word)));
      (window.BONUS_WORDS[len] || []).forEach(word => all.add(norm(word)));
    }
    const banned = ${JSON.stringify(banned)}.map(norm);
    const roots = ${JSON.stringify(unsafeRoots)};
    return {
      total: all.size,
      bannedHits: banned.filter(word => all.has(word)),
      rootHits: Array.from(all).filter(word => roots.some(root => word.indexOf(root) !== -1)),
      newPoolHits: ['اوا', 'پلو', 'کاج', 'پژوهش'].filter(word => !all.has(norm(word)))
    };
  })()`);
  assert.ok(report.total > 0);
  assert.deepEqual(report.bannedHits, [], 'zero banned words in target or bonus pools');
  assert.deepEqual(report.rootHits, [], 'zero unsafe/political/offensive roots in any pool');
  assert.deepEqual(report.newPoolHits, [], 'expansion words are present');
  for (const word of ['چاق', 'کثیف']) {
    assert.equal(g.run(`BONUS_BY_LEN[${word.length}].includes(normalizeWord('${word}'))`), true,
      `${word}: explicitly requested everyday adjective is in the bonus bank`);
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), true,
      `${word}: scanner accepts the requested adjective`);
    assert.equal(g.run(`TARGET_BY_LEN[${word.length}].includes(normalizeWord('${word}'))`), false,
      `${word}: bonus expansion does not dilute concrete-noun targets`);
  }
});

test('anti-archaic regression: literary, poetic, architectural and specialist words never return', () => {
  const g = game();
  const archaic = [
    'چکامه', 'مقرنس', 'تیمچه', 'کجاوه', 'آبنوس', 'سپهر', 'رعشه', 'رتیل', 'سنج',
    'چامه', 'کاشانه', 'هودج', 'فرجام', 'شکیب', 'نغمه', 'چنگک', 'درفش', 'ارغوان',
    'پرند', 'دیبا', 'گنبدخانه'
  ];
  const blocklist = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', 'tools', 'wordbank', 'blocklist.txt'), 'utf8');
  const norm = word => String(word).trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\u200c/g, '')
    .replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه');
  const blocked = new Set(blocklist.replace(/#.*$/gm, '').split(/\s+/).filter(Boolean).map(norm));
  const notInBlocklist = archaic.filter(word => !blocked.has(norm(word)));
  assert.deepEqual(notInBlocklist, [], 'every archaic word is locked in blocklist.txt');
  const report = g.json(`(() => {
    const norm = word => String(word).trim()
      .replace(/[\\u064B-\\u065F\\u0670\\u0640]/g, '')
      .replace(/\\u200c/g, '')
      .replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه');
    const targetKeys = new Set([3, 4, 5].flatMap(len => (window.TARGET_WORDS[len] || []).map(norm)));
    const bonusKeys = new Set([3, 4, 5].flatMap(len => (window.BONUS_WORDS[len] || []).map(norm)));
    const words = ${JSON.stringify(archaic)};
    return {
      inTargets: words.filter(w => targetKeys.has(norm(w))),
      inBonus: words.filter(w => bonusKeys.has(norm(w))),
      inDict: words.filter(w => DICT_SET.has(norm(w)))
    };
  })()`);
  assert.deepEqual(report.inTargets, [], 'no archaic/literary word is a Main Target');
  assert.deepEqual(report.inBonus, [], 'no archaic/literary word is in the Bonus Vault');
  assert.deepEqual(report.inDict, [], 'no archaic/literary word is in the active dictionary');
});

test('Daily filler scoring stays pinned to the original 2,084-word dictionary', () => {
  const g = game();
  const info = g.json(`({
    size: DAILY_COMPAT_DICT.size,
    hasOld: ['ابر', 'کتاب', 'فنجان', 'باران'].map(word => DAILY_COMPAT_DICT.has(normalizeWord(word))),
    hasNew: ['اوا', 'پلو', 'کاج', 'پژوهش'].map(word => DAILY_COMPAT_DICT.has(normalizeWord(word)))
  })`);
  assert.equal(info.size, 2084, 'frozen Daily dictionary is the pre-expansion campaign dictionary');
  assert.deepEqual(info.hasOld, [true, true, true, true]);
  assert.deepEqual(info.hasNew, [false, false, false, false]);

  const compat = g.json(`(() => {
    const matrix = [['و', 'ل', 'پ'], ['ژ', 'ژ', 'ژ']]; // RTL row reads پلو (post-expansion word)
    dailyRuntime.active = true;
    const frozen = scanDailyCompatMatrix(matrix).map(match => match.word);
    const live = scanLetterMatrix(matrix).map(match => match.word);
    dailyRuntime.active = false;
    return { frozen, live };
  })()`);
  assert.deepEqual(compat.frozen, [], 'frozen Daily scan ignores post-expansion dictionary words');
  assert.deepEqual(compat.live, ['پلو'], 'live scan still detects the expanded campaign dictionary');
});

// ─────────────────────────────────────────────────────────────────────────────
// مرحله‌ی ۱: تخته‌ی دست‌ساز و آموزش تعاملی دو گامی
// ─────────────────────────────────────────────────────────────────────────────

function lessonGame() {
  const g = game();
  g.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; syncMenuHUD = () => {};
    loadLevel(1, 0);
    globalThis.lines = () => state.grid.map(row => row.map(t => t.letter).reverse().join(''));
    // drag real pointer handlers from the centre of cell (r, c) by whole-tile multiples
    globalThis.drag = (r, c, dx, dy) => {
      refreshBoardRect();
      const L = getBoardLayout();
      const x = L.x + c * L.pitch + L.tile / 2, y = L.y + r * L.pitch + L.tile / 2;
      onPointerDown({ clientX: x, clientY: y });
      onPointerMove({ type: 'mousemove', clientX: x + dx * L.pitch, clientY: y + dy * L.pitch });
      onPointerUp();
    };`);
  g.settle = () => { for (let i = 0; i < 400; i++) g.frame(50); };
  return g;
}

test('level 1 is the handcrafted two-word board with no preformed match', () => {
  const g = lessonGame();
  for (const nonce of [0, 1, 9]) {
    const built = g.json(`buildLevelBoard(1, ${nonce})`);
    assert.deepEqual(built.targets, ['موز', 'فیل']);
    assert.deepEqual([built.rows, built.cols], [2, 3]);
    assert.deepEqual(built.cells.map(row => row.map(c => c.letter).reverse().join('')), ['موف', 'یلز']);
  }
  assert.deepEqual(g.json('findAllBoardMatches()'), []);
  assert.deepEqual(g.json("['موز', 'فیل', 'موف', 'یلز', 'یلف'].map(w => DICT_SET.has(w))"),
    [true, true, false, false, false]);
  // The only target on turn 1 is موز (visual-left column = code column 0). The middle column also
  // spells the bonus word یوز; the guided lock keeps it out of reach during the lesson.
  const solving = g.json(`(() => {
    const built = buildLevelBoard(1, 0), out = [];
    for (const [axis, lines, span] of [['ROW', 2, 3], ['COL', 3, 2]]) {
      for (let index = 0; index < lines; index++) for (let k = 1; k < span; k++) {
        const cells = snapshotCells(built.cells);
        shiftCells(cells, axis, index, k);
        const words = scanLetterMatrix(cellsToLetterMatrix(cells)).map(m => m.word);
        if (words.length) out.push([axis, index, words.join()]);
      }
    }
    return out;
  })()`);
  assert.deepEqual(solving, [['COL', 0, 'موز'], ['COL', 1, 'یوز']]);
});

for (const direction of [-1, 1]) {
  test(`level 1 guided flow: column slide ${direction < 0 ? 'up' : 'down'} makes موز, row slide left makes فیل`, () => {
    const g = lessonGame();
    assert.deepEqual(g.json('(({ number, axis, index, sign }) => ({ number, axis, index, sign }))(getTutorialStep())'),
      { number: 1, axis: 'COL', index: 0, sign: -1 });
    g.run('globalThis.bottom = state.grid[1].slice(); globalThis.startTiles = state.grid.map(row => row.slice());');
    g.run(`drag(${direction < 0 ? 1 : 0}, 0, 0, ${direction});`);
    g.settle();

    assert.deepEqual(g.json('[...state.foundTargets]'), ['موز']);
    // Step 1 explodes row 0 («موز») and refills row 0 with the SAME 3 letters scattered; bottom row never moves.
    const row0Letters = g.json('state.grid[0].map(t => t.letter).slice().sort()');
    assert.deepEqual(row0Letters, ['ز', 'م', 'و'].sort(), 'returned top-row letters are the exact same 3 letters of موز');
    assert.equal(g.json('lines()')[1], 'یلف', 'bottom row letters stay intact (holes were in top row)');
    assert.notEqual(g.json('lines()')[0], 'موز', 'top row no longer reads موز in reading order');
    assert.equal(g.run(`letterMatrixHasWord(boardLetterMatrix(), 'موز')`), false, 'موز exploded and is no longer formed on board');
    assert.equal(g.run(`(() => {
      const before = startTiles.flat();
      const now = state.grid.flat();
      return now.length === before.length && now.every(tile => before.includes(tile)) &&
        state.grid.every((row, r) => row.every((tile, c) => tile.r === r && tile.c === c));
    })()`), true, 'the exact same tile objects remain on the board (dropped/refilled, never deleted or spawned)');
    assert.equal(g.run(`primingMultisetKey(boardLetterMatrix()) === primingMultisetKey(startTiles.map(row => row.map(t => t.letter)))`), true,
      'the board letter multiset is unchanged (zero letters added or removed)');
    assert.equal(g.run('state.grid[1][0] === startTiles[0][0] && state.grid[1][1] === bottom[1] && state.grid[1][2] === bottom[2]'), true,
      'post-slide bottom survivors stay at their exact cells through step-1 gravity');
    assert.equal(g.run('state.mode'), 'IDLE');
    assert.equal(g.run('state.inputLocked'), false, 'input unlocked after step-1 gravity settle');
    assert.equal(g.run('getTutorialStep().number'), 2, 'tutorial advances cleanly to step 2 on post-gravity board');
    assert.equal(g.run('getTutorialStep().axis'), 'ROW');
    assert.equal(g.run('getTutorialStep().index'), 1);
    assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [],
      'post-refill board never re-triggers found target or unfound فیل');
    const scoreAfterFirst = g.run('state.levelScore');
    assert.ok(scoreAfterFirst > 0, 'first target scored');

    assert.equal(g.run('tutorialText(getTutorialStep())'), 'حالا ردیف پایین را به چپ بکش تا «فیل» ساخته شود');
    g.run('drag(1, 2, -1, 0);');
    g.settle();
    assert.deepEqual(g.json('[...state.foundTargets]'), ['موز', 'فیل']);
    assert.equal(g.json('lines()')[1], 'فیل', 'final target فیل sits solved on bottom row and goes straight to victory flow (no refill)');
    assert.ok(g.run('state.levelScore') > scoreAfterFirst, 'second target scores; the first is never credited twice');
    assert.equal(g.run('state.tutorialL1Done'), true);
    assert.equal(g.run('getTutorialStep()'), null);
    assert.equal(g.run('state.inputLocked'), false, 'no stuck input lock after final target settles in test harness');
  });
}

test('level 1 guided lock bounces every wrong slide in both steps without touching the board', () => {
  const g = lessonGame();
  assert.equal(g.run('tutorialText(getTutorialStep())'), 'ستون چپ را بالا بکش تا «موز» ساخته شود');
  const rejected = moves => {
    const before = g.json('lines()');
    const found = g.json('[...state.foundTargets]');
    for (const move of moves) {
      g.run(`drag(${move.join(', ')});`);
      g.settle();
      assert.deepEqual(g.json('lines()'), before, `drag ${move}`);
      assert.deepEqual(g.json('[...state.foundTargets]'), found);
      assert.equal(g.run('state.mode'), 'IDLE');
    }
  };
  // [row, col, dx, dy] in tiles: other columns, both rows, long drags, tiny nudges
  rejected([[0, 1, 0, 1], [1, 2, 0, -1], [0, 0, 1, 0], [1, 1, -2, 0], [0, 2, -1, 0], [1, 0, 0, -0.2]]);
  g.run('drag(1, 0, 0, -0.4);');   // a short swipe of the right column is enough
  g.settle();
  assert.deepEqual(g.json('[...state.foundTargets]'), ['موز']);
  rejected([[1, 1, 1, 0], [1, 0, 2, 0], [0, 1, -1, 0], [1, 0, 0, -1], [0, 2, 0, 1], [1, 1, -0.2, 0]]);
  g.run('drag(1, 0, -3, 0);');     // over-dragging the right way still lands exactly one tile
  g.settle();
  assert.deepEqual(g.json('[...state.foundTargets]'), ['موز', 'فیل']);
});

test('level 1 tutorial is campaign-only, one-time, persisted and resumes mid-way after reload', () => {
  const g = lessonGame();
  assert.equal(g.run('getTutorialStep().number'), 1);
  assert.equal(g.run('state.practiceLevel = 1; const p = getTutorialStep(); state.practiceLevel = null; p'), null);
  assert.equal(g.run('dailyRuntime.active = true; const d = getTutorialStep(); dailyRuntime.active = false; d'), null);

  g.run(`state.foundTargets = new Set(['موز']); state.claimedWords = new Set(['موز']);
    loadLevel(1, 0, { keepProgress: true });`);
  assert.deepEqual(g.json('lines()'), ['موز', 'یلف'], 'mid-way resume restores the static post-step-1 board (no refill row)');
  assert.equal(g.run('getTutorialStep().number'), 2);
  g.run(`state.foundTargets = new Set(); state.claimedWords = new Set(['موز']);
    loadLevel(1, 0, { keepProgress: true });`);
  assert.equal(g.run("state.claimedWords.has('موز')"), false, 'an old save cannot block a lesson target');
  g.run('loadLevel(1, 1);');
  assert.equal(g.run('getTutorialStep().number'), 1, 'a fresh launch restarts the lesson');
  assert.deepEqual(g.json('lines()'), ['موف', 'یلز']);

  g.run(`globalThis.disk = {};
    localStorage.setItem = (key, value) => { disk[key] = value; };
    localStorage.getItem = key => disk[key] || null;
    state.tutorialL1Done = true; flushProgress(); state.tutorialL1Done = false; loadSave();`);
  assert.equal(g.run('state.tutorialL1Done'), true);
  assert.equal(g.run('getTutorialStep()'), null);
  assert.deepEqual(g.json('buildLevelBoard(1, 0).targets'), ['موز', 'فیل'], 'the board itself stays');

  g.run('state.tutorialL1Done = false; loadLevel(2, 0);');
  assert.equal(g.run('getTutorialStep()'), null);
});

// ─────────────────────────────────────────────────────────────────────────────
// Static-board rule: one reusable letter multiset per level, zero wave refills
// ─────────────────────────────────────────────────────────────────────────────

test('multiset formability counts duplicate letters and ignores already-found targets', () => {
  const g = game();
  const r = g.json(`({
    oneJim: canFormWordFromGrid([['ج', 'و', 'ه', 'ا']], 'جوجه'),
    twoJim: canFormWordFromGrid([['ج', 'و', 'ج', 'ه']], 'جوجه'),
    tiles: canFormWordFromGrid([[{ letter: 'ج' }, { letter: 'و' }, { letter: 'ج' }, { letter: 'ه' }]], 'جوجه'),
    matrix: canFormWordFromGrid([['ش', 'ک', 'ل', 'ا']], 'شکل'),
    formable: hasFormableUnsolvedTarget([['ج', 'و', 'ج', 'ه']], ['جوجه', 'شکل'], new Set()),
    onlyFound: hasFormableUnsolvedTarget([['ج', 'و', 'ج', 'ه']], ['جوجه', 'شکل'], new Set(['جوجه'])),
    noneLeft: hasFormableUnsolvedTarget([['ج', 'و', 'ج', 'ه']], ['جوجه'], new Set(['جوجه']))
  })`);
  assert.equal(r.oneJim, false, 'one ج is not enough for جوجه');
  assert.equal(r.twoJim, true, 'two ج + و + ه form جوجه');
  assert.equal(r.tiles, true, 'tile grids count the same way as letter matrices');
  assert.equal(r.matrix, true);
  assert.equal(r.formable, true, 'one formable unsolved target is enough');
  assert.equal(r.onlyFound, false, 'solved targets never count as formable');
  assert.equal(r.noneLeft, false, 'a completed stage has no unsolved target');
});

test('every target word in levels 1-150 is 100% constructible from that level\'s single initial static board', () => {
  const g = game();
  g.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; syncMenuHUD = () => {};
    positionFeedbackZones = () => {}; state.soundOn = false;`);
  let checkedTargets = 0;
  for (let level = 1; level <= 150; level++) {
    g.run(`state.restoredStage = null; loadLevel(${level}, 0);`);
    const r = g.json(`(() => {
      const targets = state.targetWords.slice();
      const grid = boardLetterMatrix();
      const rows = grid.length, cols = grid[0].length;
      const planted = Math.min(targets.length, rows);
      const plan = staticBoardLetterPlan(targets, planted);
      const counts = {};
      grid.flat().forEach(ch => { counts[ch] = (counts[ch] || 0) + 1; });
      return {
        level: state.level, rows, cols, targets,
        maxCountsOk: Object.keys(plan.maxNeed).every(ch => (counts[ch] || 0) >= plan.maxNeed[ch]),
        planTotal: plan.total,
        formable: targets.map(w => canFormWordFromGrid(state.grid, w)),
        matches: scanLetterMatrix(grid).length,
        full: state.grid.length === rows && state.grid.every(row => row.length === cols && row.every(tile => !!tile && !!tile.letter))
      };
    })()`);
    assert.equal(r.level, level, `L${level}: live stage loaded`);
    assert.equal(r.full, true, `L${level}: every cell holds a real tile`);
    assert.ok(r.planTotal <= r.rows * r.cols, `L${level}: static letter plan fits the ${r.rows}×${r.cols} grid`);
    assert.equal(r.maxCountsOk, true, `L${level}: count(L, board) >= max(count(L, target)) for every letter`);
    assert.deepEqual(r.formable.map((ok, i) => ok ? null : r.targets[i]).filter(Boolean), [],
      `L${level}: every target word is constructible from the single initial static board`);
    assert.equal(r.matches, 0, `L${level}: the initial static board is quiet`);
    checkedTargets += r.targets.length;
  }
  // Phase-4 breathers (16 five-word stages across L101–L150) bring the exact
  // 150-stage total to 730 targets; keep the audit threshold aligned.
  assert.ok(checkedTargets >= 700, `audited every target across 150 stages (${checkedTargets} targets)`);
});

test('ensureBoardSolvable, hint, shuffle and reveal keep the static persistent tile multiset intact', () => {
  const g = game();
  g.run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; syncMenuHUD = () => {};
    positionFeedbackZones = () => {};
    loadLevel(42, 0);
    state.coins = 200;
    state.freeShuffleAvailable = false;
    state.freeReveals = 0;
    globalThis.__multisetKey = () => primingMultisetKey(boardLetterMatrix());
    globalThis.__before = __multisetKey();
    globalThis.__tiles = state.grid.flat().slice();
    globalThis.__tileCoordKey = () => state.grid.flatMap((row, r) => row.map((tile, c) => tile.letter + '@' + tile.r + ',' + tile.c)).sort().join('|');
    globalThis.__beforeCoords = __tileCoordKey();`);

  // 1) Safety net never adds, removes or rewrites tiles.
  assert.equal(g.run('ensureBoardSolvable({ source: "settle" })'), false, 'healthy static boards are left alone');
  assert.equal(g.run('__multisetKey()'), g.run('__before'), 'ensureBoardSolvable keeps the exact multiset');
  assert.equal(g.run('__tileCoordKey()'), g.run('__beforeCoords'), 'every tile stays at its coordinate');
  assert.equal(g.run('lastWaveRefillInfo'), null, 'no wave refill ever runs');
  assert.equal(g.run('state.targetWords.every(w => canFormWordFromGrid(state.grid, w))'), true, 'all targets formable');

  // 2) Hint works from the static multiset and never touches tiles.
  const hint = g.json('findBestHintMove()');
  assert.ok(hint && hint.plan.length >= 1 && hint.plan.length <= 2, 'a valid solving plan exists');
  assert.equal(g.run(`state.targetWords.includes(${JSON.stringify(hint.targetWord)})`), true, 'hint promises a stage target');
  assert.equal(g.run('__multisetKey()'), g.run('__before'), 'hint leaves the multiset untouched');
  const solved = g.json(`(() => {
    let m = boardLetterMatrix();
    for (const step of ${JSON.stringify(hint.plan)}) {
      m = shiftLetterMatrix(m, step.axis, step.index, step.delta > 0 ? 1 : -1, Math.abs(step.delta));
    }
    return scanLetterMatrix(m).map(match => match.word);
  })()`);
  assert.equal(solved.includes(hint.targetWord), true, 'applying the hint plan completes the promised target');

  // 3) Shuffle only permutes the same tiles/letters (no new letters, no deletions).
  const shuffled = g.run(`(() => {
    const before = state.grid.flat().slice();
    const coinsBefore = state.coins;
    triggerShuffle();
    return { coinsSpent: coinsBefore - state.coins,
      sameTiles: state.grid.flat().every(tile => before.includes(tile)),
      sameCount: state.grid.flat().length === before.length,
      coordsOk: state.grid.every((row, r) => row.every((tile, c) => tile.r === r && tile.c === c)),
      key: __multisetKey() };
  })()`);
  assert.equal(shuffled.sameTiles, true, 'shuffle keeps the exact same tile objects');
  assert.equal(shuffled.sameCount, true, 'no tile is created or removed');
  assert.equal(shuffled.coordsOk, true, 'tile coordinates stay consistent');
  assert.equal(shuffled.key, g.run('__before'), 'shuffle preserves the letter multiset');
  assert.equal(shuffled.coinsSpent, 15, 'shuffle still costs its normal 15 coins');

  // 4) Reveal letter works without touching tiles.
  g.run('triggerRevealWord();');
  assert.equal(g.run('__multisetKey()'), g.run('__before'), 'reveal keeps the multiset untouched');
  assert.equal(g.run('state.coins'), 200 - 15 - 40, 'reveal still costs its normal 40 coins');
  assert.ok(g.json('Object.values(state.revealedClues).flat().length') >= 1, 'clue letters were recorded');
  assert.equal(g.run('state.grid.every((row, r) => row.every((tile, c) => tile.r === r && tile.c === c && __tiles.includes(tile)))'), true,
    'every tile object is still present on the board');
});
