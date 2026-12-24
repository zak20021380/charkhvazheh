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
// کشف واژه (۴۰ سکه): آشکارسازی فوری یک واژه‌ی هدف با یک ضربه — بدون هدف‌گیری
// دومرحله‌ای، با مسیر واقعی کشف واژه، پر شدن مجدد بدون آبشار و پیروزی مرحله.
// ─────────────────────────────────────────────────────────────────────────────

test('کشف واژه costs 40 coins, reveals the target word, clears its tiles, and refills without a cascade', () => {
  const g = game();
  const word = 'درخت';
  const N = 4;
  const matrix = Array.from({ length: N }, () => Array(N).fill('ژ'));
  const cells = [...word].map((letter, k) => {
    const r = 1, c = N - 1 - k;
    matrix[r][c] = letter;
    return { r, c };
  });
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0;
    state.targetWords = ['درخت', 'جنگل'];
    state.foundTargets = new Set(); state.claimedWords = new Set();
    state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    planSolvableRefill = __originals.planSolvableRefill;
    let scanCalls = 0;
    const realScan = resolveBoardScan;
    resolveBoardScan = (...args) => { scanCalls++; return realScan(...args); };
    const realGravity = applyGravityAndRefill;
    applyGravityAndRefill = (...args) => {
      globalThis.__cleared = state.grid.flatMap((row, r) => row.flatMap((tile, c) => tile ? [] : [{ r, c }]));
      globalThis.__claimedAtRefill = Array.from(state.claimedWords);
      return realGravity(...args);
    };
    globalThis.__scanCalls = () => scanCalls;`);

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 60, 'exactly 40 coins are deducted in one tap');
  assert.equal(g.run('state.mode'), 'POPPING');
  assert.equal(g.run('state.inputLocked'), true);
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), [word], 'next unfound target word is marked found');
  assert.ok(g.run('state.levelScore') > 0, 'stage score updates through the real discovery pipeline');
  assert.equal(g.run('state.claimedWords.has(normalizeWord("درخت"))'), true);

  // A second tap while the reveal is animating/locked is ignored (no double charge)
  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 60);
  assert.equal(g.run('state.mode'), 'POPPING');

  g.frame(460);   // پایان فلاش ۴۵۰ms ⇒ شکستن کاشی‌های منطبق و پر شدن
  assert.deepEqual(g.json('__cleared').map(c => `${c.r}.${c.c}`).sort(),
    cells.map(c => `${c.r}.${c.c}`).sort(), 'only the matching word tiles are cleared');
  assert.deepEqual(g.json('__claimedAtRefill'), [word]);
  assert.equal(g.run('state.mode'), 'FALLING');

  for (let i = 0; i < 200 && g.run('state.mode') !== 'IDLE'; i++) g.frame(16);
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.inputLocked'), false);
  assert.equal(g.run('state.grid.length'), 4);
  assert.equal(g.run('state.grid.flat().filter(t => !t).length'), 0, 'cleared cells are refilled');
  assert.equal(g.run('__scanCalls()'), 0, 'no auto-cascade scan runs after the refill');
  assert.deepEqual(g.json('Array.from(state.foundTargets)'), [word], 'no other target was auto-found');
  assert.equal(g.run('state.claimedWords.size'), 1, 'the refill never auto-claims a word');
  assert.deepEqual(g.json(`(() => {
    const needs = targetWordLetterNeeds(state.targetWords);
    const counts = {};
    state.grid.forEach(row => row.forEach(t => { counts[t.letter] = (counts[t.letter] || 0) + 1; }));
    return Object.keys(counts).filter(ch => counts[ch] > letterRepeatCap(ch, needs));
  })()`), [], 'the 4×4 letter cap still holds after the reveal refill');
});

test('revealing the last unfound target word triggers the normal stage victory flow after the reveal', () => {
  const g = game();
  const matrix = Array.from({ length: 4 }, () => Array(4).fill('ژ'));
  g.sandbox.testMatrix = matrix;
  g.run(`gridSize = 4;
    state.level = 12; state.boardNonce = 0; state.mode = 'IDLE'; state.inputLocked = false;
    state.coins = 100; state.levelScore = 0;
    state.targetWords = ['ابر']; state.foundTargets = new Set();
    state.claimedWords = new Set(); state.scoredSignatures = new Set(); state.stageBonusWords = [];
    state.grid = testMatrix.map((row, r) => row.map((letter, c) => createTile(letter, r, c)));
    fxGlow = () => {}; fxRing = () => {}; fxSparks = () => {}; fxShards = () => {}; fxConfetti = () => {};
    SFX.victoryFanfare = () => {};
    checkLevelCompletion = __originals.checkLevelCompletion;
    scheduleVictoryFinale = () => {};
    pendingVictory = null;`);

  g.run('triggerRevealWord()');
  assert.equal(g.run('state.coins'), 60);
  assert.equal(g.run('state.mode'), 'POPPING');
  assert.equal(g.run('pendingVictory'), null, 'victory waits until the reveal animation finishes');
  assert.equal(g.run('state.level'), 12);

  g.frame(460);   // پایان فلاش آشکارسازی ⇒ جریان عادی پایان مرحله
  assert.equal(g.run('state.mode'), 'VICTORY_WAIT');
  assert.equal(g.run('state.inputLocked'), true);
  assert.deepEqual(g.json('pendingVictory'), {
    level: 12,
    reward: 54,
    isMilestone: false,
    solved: 1,
    total: 1,
    bonus: 0,
    score: g.run('state.levelScore')
  });
  assert.equal(g.run('state.level'), 13, 'stage completion advances the level');
  assert.equal(g.run('state.coins'), 60 + 54, 'the stage reward is paid after the 40-coin spend');
});
