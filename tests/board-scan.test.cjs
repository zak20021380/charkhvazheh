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
    updateHUD = () => {}; saveProgress = () => {}; checkLevelCompletion = () => {};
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

test('common three-letter Persian nouns and verbs are ingested, including شنا once', () => {
  const g = game();
  for (const word of ['شنا', 'نان', 'دست', 'رفت', 'کرد', 'داد', 'گفت', 'دید', 'آمد', 'برد', 'گشت']) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), true, word);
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
    row.map((letter, c) => createTile(letter, r, c))); state.claimedWords.add('کاهو');`);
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

test('an L-shaped pair resolves one straight word at a time', () => {
  const g = game();
  const matrix = Array.from({ length: 5 }, () => Array(5).fill('ژ'));
  matrix[0][4] = 'ک'; matrix[0][3] = 'ا'; matrix[0][2] = 'ه';
  matrix[1][4] = 'و'; matrix[2][4] = 'ه';
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 5; state.targetWords = ['کوه'];
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    const originalGravity = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => {
      globalThis.clearedCells = state.grid.flatMap((row, r) => row.flatMap((tile, c) => tile ? [] : [{r, c}]));
      globalThis.claimedAtShatter = Array.from(state.claimedWords);
      originalGravity(...args);
    };`);

  g.run('resolveBoardScan()');
  g.frame(760);   // ضربه ۱ — قفل و نمایش
  g.frame(330);   // ضربه ۲ — متلاشی شدن

  // فقط واژه‌ی افقی (ردیف ۰) شکست؛ خانه‌ی مشترک رفته و واژه‌ی عمودی کنار گذاشته شد
  assert.deepEqual(g.json('clearedCells').map(cell => `${cell.r}.${cell.c}`).sort(), ['0.2', '0.3', '0.4']);
  assert.deepEqual(g.json('claimedAtShatter'), ['کاه']);
});

for (const size of [4, 5]) {
  for (const axis of ['ROW', 'COL']) {
    for (const start of [0, 1]) {
      test(`${size}×${size} ${axis} offset ${start}: only شنا shatters and survivors fall intact`, () => {
        const g = game();
        const { matrix, cells } = placement(size, axis, size - 1, start, 'شنا');
        const extra = axis === 'ROW'
          ? { r: size - 1, c: size - 1 - (start === 0 ? 3 : 0) }
          : { r: start === 0 ? 3 : 0, c: size - 1 };
        matrix[extra.r][extra.c] = 'ا';
        g.sandbox.testMatrix = matrix;
        g.run(`gridSize = ${size}; state.targetWords = ['کوه'];
          state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
          const originalGravity = applyGravityAndRefill;
          applyGravityAndRefill = (...args) => {
            globalThis.cleared = state.grid.flatMap((row, r) => row.flatMap((tile, c) => tile ? [] : [{r, c}]));
            originalGravity(...args);
          };`);
        const before = g.run('state.grid.map(row => row.slice())');
        g.run('resolveBoardScan()');
        assert.equal(g.run(`state.mode === 'POPPING' && state.inputLocked`), true);
        const sorted = items => items.map(({r, c}) => `${r}.${c}`).sort();
        const marked = g.json('state.grid.flatMap((row, r) => row.flatMap((tile, c) => tile.matched ? [{r, c}] : []))');
        assert.deepEqual(sorted(marked), sorted(cells));
        assert.equal(before[extra.r][extra.c].matched, false);
        // ضربه ۱ (۷۵۰ms) قفل/هاله، ضربه ۲ (۳۲۰ms) متلاشی شدن
        g.frame(760);
        assert.equal(g.run(`state.mode === 'POPPING' && state.inputLocked`), true);
        g.frame(330);
        assert.deepEqual(sorted(g.json('cleared')), sorted(cells));
        for (let i = 0; g.pendingFrames && i < 100; i++) g.frame(16);
        assert.equal(g.pendingFrames, 0);
        assert.equal(g.run(`state.mode === 'IDLE' && !state.inputLocked`), true);
        const after = g.run('state.grid');
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            if (cells.some(cell => cell.r === r && cell.c === c)) {
              assert.equal(after.flat().includes(before[r][c]), false);
            } else {
              const drop = cells.filter(cell => cell.c === c && cell.r > r).length;
              assert.equal(after[r + drop][c], before[r][c]);
              assert.equal(after[r + drop][c].letter, matrix[r][c]);
            }
          }
        }
        assert.deepEqual(g.json('Array.from(state.claimedWords)'), ['شنا']);
      });
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// دیکشنری سراسری: هر واژه‌ی روزمره‌ی بانک، در هر مرحله‌ای شناسایی می‌شود و
// قلک را پر می‌کند — حتی اگر واژه‌ی هدف همان مرحله نباشد.
// ─────────────────────────────────────────────────────────────────────────────

test('the bonus bank is a global dictionary of 3,000+ everyday Persian words', () => {
  const g = game();
  const total = g.run('WORD_BANK_SIZE');
  assert.ok(total >= 3000, `word bank must hold 3000+ words, got ${total}`);

  const everyday = [
    'فندک', 'آچار', 'چکمه', 'گیره', 'سینی', 'کارت', 'دکمه', 'قفسه',
    'هاون', 'آبکش', 'صافی', 'کهنه', 'رنده', 'کوله', 'پریز', 'نرده',
    'شستن', 'پختن', 'کارد', 'گوشی', 'چراغ', 'کلید', 'حوله', 'شانه'
  ];
  for (const word of everyday) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${word}'))`), true, `${word} must be in the dictionary`);
  }
});

test('everyday four-letter bonus words are detected on any stage and fill the piggy bank', () => {
  const everyday = ['فندک', 'آچار', 'چکمه', 'سینی', 'دکمه'];

  // مرحله‌های ۱۰/۳۰ (تخته‌ی ۴×۴) و ۴۵/۷۰ (تخته‌ی ۵×۵)
  for (const stage of [12, 30, 45, 70]) {
    for (const word of everyday) {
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
    state.coins = 100; state.levelScore = 0;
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
      state.coins = 200; state.levelScore = 0;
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

test('کشف حرف moves to the next unfound target word once the first word has no revealable clue slots', () => {
  const g = game();
  const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 200; state.levelScore = 0;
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

  g.run('triggerRevealWord()');
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 120);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2);
  assert.equal(g.run('state.revealedClues["درخت"]'), undefined, 'second word waits until the first is exhausted');

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 80);
  assert.equal(g.run('state.revealedClues["ابر"].length'), 2);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 2, 'next unfound target word receives the clues');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 40);
  assert.equal(g.run('state.revealedClues["درخت"].length'), 3);

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 40, 'no charge once every target word has no revealable slots');
  assert.equal(g.run('state.foundTargets.size'), 0);
  assert.equal(g.run('state.levelScore'), 0);
  assert.equal(g.run('pendingVictory'), null);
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
    state.coins = 100; state.levelScore = 0;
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
    isMilestone: false,
    solved: 1,
    total: 1,
    bonus: 0,
    score: g.run('state.levelScore')
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// پیشرفت کمپین: موج اره‌ای ۵ مرحله‌ای (۲ → ۶ واژه) و کاشت چندموجی ایمن
// ─────────────────────────────────────────────────────────────────────────────

test('campaign progression follows the 5-stage sawtooth across all 105 levels', () => {
  const g = game();
  const plans = g.json(`Array.from({ length: 105 }, (_, i) => getLevelPlan(i + 1))`);

  // ۱) ثابتِ سخت: هر طول واژه بین ۳ و اندازه‌ی شبکه است
  plans.forEach((plan, index) => {
    const level = index + 1;
    assert.ok([3, 4, 5].includes(plan.gridSize), `L${level} grid size`);
    assert.ok(plan.lengths.length >= 2 && plan.lengths.length <= 6, `L${level} word count range`);
    assert.ok(plan.minShifts >= 2 && plan.maxShifts >= plan.minShifts, `L${level} shift range`);
    plan.lengths.forEach(len => {
      assert.ok(len >= 3 && len <= plan.gridSize,
        `L${level}: word length ${len} must fit ${plan.gridSize}×${plan.gridSize}`);
    });
  });

  // ۲) شمارش واژه‌ها طبق برنامه‌ی موج اره‌ای
  const expectedCounts = {
    1: 2, 3: 2, 4: 3, 5: 3, 6: 2, 7: 3, 9: 3, 10: 4, 11: 3,
    12: 2, 13: 3, 14: 3, 15: 4, 16: 3, 17: 3, 18: 3, 19: 4, 20: 4,
    21: 3, 22: 4, 25: 4, 26: 3, 30: 4, 31: 3, 35: 5, 36: 3, 40: 5,
    41: 3, 42: 3, 43: 3, 44: 4, 45: 4, 46: 3, 50: 5, 51: 3, 55: 5, 56: 3, 60: 5,
    61: 4, 65: 5, 66: 4, 70: 5, 71: 4, 75: 6, 76: 4, 80: 6,
    81: 4, 85: 6, 86: 4, 90: 6, 91: 4, 95: 6, 96: 4, 100: 6,
    101: 4, 102: 5, 103: 5, 104: 5, 105: 6
  };
  for (const [level, count] of Object.entries(expectedCounts)) {
    assert.equal(plans[Number(level) - 1].lengths.length, count, `L${level} word count`);
  }
  assert.deepEqual([...new Set(plans.map(plan => plan.lengths.length))].sort(), [2, 3, 4, 5, 6],
    'word counts reach 2, 3, 4, 5 and 6 cleanly');

  // ۳) نقاط عطف طول واژه‌ها و اندازه‌ی شبکه
  const expectedLengths = {
    1: [3, 3], 10: [3, 3, 3, 3], 12: [3, 4], 25: [4, 4, 4, 4],
    35: [3, 4, 4, 3, 4], 40: [4, 4, 3, 4, 4], 43: [4, 4, 5],
    50: [3, 4, 5, 4, 4], 60: [4, 5, 4, 5, 4], 75: [3, 4, 5, 4, 4, 5],
    80: [4, 4, 5, 4, 5, 4], 100: [4, 5, 5, 4, 5, 5], 105: [4, 5, 5, 4, 5, 5]
  };
  for (const [level, lengths] of Object.entries(expectedLengths)) {
    assert.deepEqual(plans[Number(level) - 1].lengths, lengths, `L${level} target lengths`);
  }

  // ۴) نخستین‌ها: ۴ واژه در L10، ۵ واژه در L35، ۵ حرفی در L43، ۶ واژه در L75
  assert.ok(plans.slice(0, 9).every(plan => plan.lengths.length <= 3), 'no 4-word stage before L10');
  assert.ok(plans.slice(0, 34).every(plan => plan.lengths.length <= 4), 'no 5-word stage before L35');
  assert.ok(plans.slice(0, 42).every(plan => plan.lengths.every(len => len <= 4)), 'no 5-letter word before L43');
  assert.ok(plans.slice(0, 74).every(plan => plan.lengths.length <= 5), 'no 6-word stage before L75');
  assert.ok(plans.slice(0, 11).every(plan => plan.gridSize === 3 && plan.lengths.every(len => len === 3)),
    'Era 1 3×3 uses only 3-letter words');
  assert.ok(plans.slice(11, 40).every(plan => plan.gridSize === 4 && plan.lengths.every(len => len <= 4)),
    'Era 1–2 4×4 uses only 3/4-letter words');
  assert.ok(plans.slice(40).every(plan => plan.gridSize === 5 && plan.lengths.every(len => len <= 5)),
    'Era 3–5 5×5 uses only 4/5-letter words');
});

test('buildLevelBoard plants multi-wave targets safely on every milestone stage', () => {
  const g = game();
  const milestones = [1, 10, 12, 25, 35, 40, 43, 50, 60, 75, 80, 100, 105];

  for (const level of milestones) {
    const result = g.json(`(() => {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const plan = getLevelPlan(${level});
      const built = buildLevelBoard(${level}, 0);
      const N = built.gridSize;
      const targetSet = new Set(built.targets);
      const preformed = Array.from(preformedWords(built.cells, N, targetSet));
      const needs = targetWordLetterNeeds(built.targets);
      const counts = {};
      built.cells.forEach(row => row.forEach(cell => { counts[cell.letter] = (counts[cell.letter] || 0) + 1; }));
      const capBad = N === 4
        ? Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs))
        : [];
      const solved = cloneCells(built.cells);
      for (let i = built.moves.length - 1; i >= 0; i--) {
        const m = built.moves[i];
        shiftCells(solved, m.axis, m.index, (N - (m.steps % N)) % N);
      }
      const solvedWords = scanLetterMatrix(cellsToLetterMatrix(solved)).map(m => m.word);
      const expectedPlanted = built.targets.slice(0, Math.min(built.targets.length, N));
      return {
        plan,
        gridSize: N,
        targets: built.targets,
        targetLengths: built.targets.map(word => word.length),
        uniqueTargets: new Set(built.targets).size,
        preformed,
        capBad,
        moves: built.moves.length,
        plantedOk: expectedPlanted.every(word => solvedWords.includes(word)),
        allCellsFilled: built.cells.every(row => row.length === N && row.every(cell => !!cell.letter))
      };
    })()`);

    assert.equal(result.gridSize, result.plan.gridSize, `L${level} grid size`);
    assert.equal(result.targets.length, result.plan.lengths.length, `L${level} keeps all target words`);
    assert.equal(result.uniqueTargets, result.targets.length, `L${level} target words are unique`);
    assert.deepEqual(result.targetLengths, result.plan.lengths, `L${level} target lengths match plan`);
    assert.deepEqual(result.preformed, [], `L${level} has zero pre-formed target words`);
    assert.deepEqual(result.capBad, [], `L${level} respects the 4×4 letter cap`);
    assert.ok(result.moves > 0, `L${level} has a scramble path`);
    assert.equal(result.plantedOk, true, `L${level} plants the first min(targets, gridSize) words`);
    assert.equal(result.allCellsFilled, true, `L${level} fills every board cell`);

    if (result.targets.length > result.gridSize) {
      assert.ok(result.targets.length > result.gridSize, `L${level} exercises multi-wave planting`);
    }
  }

  // مراحل چندموجی صریح: ۴ واژه روی ۳×۳، ۵ واژه روی ۴×۴، ۶ واژه روی ۵×۵
  for (const [level, gridSize, count] of [[10, 3, 4], [35, 4, 5], [40, 4, 5], [75, 5, 6], [80, 5, 6], [100, 5, 6], [105, 5, 6]]) {
    const built = g.json(`(() => {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const b = buildLevelBoard(${level}, 0);
      return { gridSize: b.gridSize, count: b.targets.length };
    })()`);
    assert.equal(built.gridSize, gridSize, `L${level} grid size`);
    assert.equal(built.count, count, `L${level} target count`);
    assert.ok(built.count > built.gridSize, `L${level} has more targets than rows`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// پایان مرحله با واژه‌ی آخر: تخته هرگز نباید با خانه‌های خالی/حالت POPPING یا
// FALLING معلق بماند — حتی وقتی واژه‌ی آخر و یک واژه‌ی جایزه هم‌زمان شکسته
// می‌شوند، «کشف حرف» استفاده شده و مرحله ۳۰ (نقطه‌ی عطف) است.
// ─────────────────────────────────────────────────────────────────────────────

function level30FinalWordGame(bonusWord) {
  const g = game();
  g.run('buildObjectiveSlots = () => {}; resizeCanvas = () => {};');
  g.run('loadLevel(30)');
  const targets = g.json('state.targetWords');
  assert.equal(g.run('gridSize'), 4, 'Level 30 is a 4×4 board');
  assert.equal(targets.length, 4, 'Level 30 has 4 target words');
  const finalWord = targets[3];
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
    state.coins = 100; state.levelScore = 0;
    state.foundTargets = new Set(state.targetWords.slice(0, 3));
    state.claimedWords = new Set(state.targetWords.slice(0, 3).map(word => normalizeWord(word)));
    state.scoredSignatures = new Set();
    state.stageBonusWords = [];
    state.revealedClues = {};
    state.revealedClues[normalizeWord(state.targetWords[3])] = [0, 2];
    gridSize = 4;
    const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
    const finalWord = state.targetWords[3];
    [...finalWord].forEach((ch, k) => { matrix[0][3 - k] = ch; });
    ${bonusWord ? `const bonusWord = ${JSON.stringify(bonusWord)};
    [...bonusWord].forEach((ch, k) => { matrix[2][3 - k] = ch; });` : ''}
    state.grid = matrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
  `);
  return { g, targets, finalWord };
}

function settleAllFrames(g, maxFrames = 400) {
  for (let i = 0; g.pendingFrames && i < maxFrames; i++) g.frame(16);
  assert.equal(g.pendingFrames, 0, 'every animation frame settles');
}

test('Level 30 final target + simultaneous 3-letter bonus word (7 cells) settles and wins with milestone reward', () => {
  const bonusWord = 'ابر';
  const { g, finalWord } = level30FinalWordGame(bonusWord);
  const matches = g.json('collectNewMatches().map(m => ({ word: m.word, cells: m.cells.length }))');
  assert.equal(matches.length, 2, 'final target and bonus word are both detected in the same scan');
  assert.equal(matches.reduce((sum, m) => sum + m.cells, 0), 7, '4 target cells + 3 bonus cells clear together');
  assert.ok(matches.some(m => m.word === finalWord && m.cells === 4));
  assert.ok(matches.some(m => m.word === bonusWord && m.cells === 3));

  g.run('resolveBoardScan()');
  settleAllFrames(g);

  assert.equal(g.run('state.foundTargets.size'), 4, 'all four target words are found');
  assert.equal(g.run('state.mode'), 'VICTORY_WAIT', 'stage enters victory wait instead of hanging in POPPING/FALLING');
  assert.equal(g.run('state.mode === "POPPING" || state.mode === "FALLING"'), false);
  assert.equal(g.run('state.cascadeDepth'), 0);
  assert.equal(g.run('state.grid.length'), 4);
  assert.equal(g.run('state.grid.every(row => row.length === 4 && row.every(tile => !!tile && !!tile.letter))'), true,
    'no null holes remain on the board');
  assert.equal(g.run(`(() => {
    const needs = targetWordLetterNeeds(state.targetWords);
    const counts = {};
    state.grid.forEach(row => row.forEach(tile => { counts[tile.letter] = (counts[tile.letter] || 0) + 1; }));
    return Object.keys(counts).every(ch => counts[ch] <= letterRepeatCap(ch, needs));
  })()`), true, '4×4 letter repeat cap holds after the final refill');
  assert.deepEqual(g.json('collectNewMatches().map(m => m.word)'), [],
    'refill leaves no pre-formed word for an automatic cascade');
  assert.equal(g.run('state.revealedClues[normalizeWord(state.targetWords[3])]'), undefined,
    'clue entry is cleared once the final target word is found');
  assert.deepEqual(g.json('state.stageBonusWords'), [bonusWord], 'bonus word is recorded');
  assert.deepEqual(g.json('pendingVictory'), {
    level: 30,
    reward: 22,
    isMilestone: true,
    solved: 4,
    total: 4,
    bonus: 1,
    score: g.run('state.levelScore')
  });
  assert.equal(g.run('state.level'), 31, 'milestone stage advances to the next level');
  assert.equal(g.run('state.coins'), 100 + 22 + 50, 'stage reward and milestone chest are both credited');
  assert.equal(g.run('state.inputLocked'), true, 'input is locked during the victory pause');
});

test('Level 30 normal 4th-word finish without a bonus word advances cleanly to victory', () => {
  const { g, finalWord } = level30FinalWordGame(null);
  const matches = g.json('collectNewMatches().map(m => ({ word: m.word, cells: m.cells.length }))');
  assert.deepEqual(matches, [{ word: finalWord, cells: 4 }], 'only the final target word is detected');

  g.run('resolveBoardScan()');
  settleAllFrames(g);

  assert.equal(g.run('state.foundTargets.size'), 4);
  assert.equal(g.run('state.mode'), 'VICTORY_WAIT');
  assert.equal(g.run('state.grid.every(row => row.length === 4 && row.every(tile => !!tile && !!tile.letter))'), true,
    'no null holes remain on the board');
  assert.equal(g.run('state.revealedClues[normalizeWord(state.targetWords[3])]'), undefined);
  assert.deepEqual(g.json('pendingVictory'), {
    level: 30,
    reward: 22,
    isMilestone: true,
    solved: 4,
    total: 4,
    bonus: 0,
    score: g.run('state.levelScore')
  });
  assert.equal(g.run('state.level'), 31);
  assert.equal(g.run('state.coins'), 100 + 22 + 50);
});
