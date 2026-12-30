// «خزانه» two-layer bonus lexicon — strictly vetted KHZANEH_EXTENDED_SET.
// Runs the real page scripts (words.js + js/*.js in index.html order) in a VM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { words, script, ROOT } = require('./load-game.cjs');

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
  run(`state.soundOn = false;
    celebrateWord = () => {}; addDiscoveredWordPill = () => {};
    updateHUD = () => {}; saveProgress = () => {}; checkLevelCompletion = () => {};
    showToast = () => {}; fxShards = () => {}; fxSparks = () => {}; announceCascade = () => {};
    SFX.landTick = () => {}; SFX.targetChime = () => {}; triggerHaptic = () => {};
    syncMenuHUD = () => {}; buildObjectiveSlots = () => {}; resizeCanvas = () => {};
    positionFeedbackZones = () => {}; showPraiseCallout = () => {}; showTargetPraise = () => {};
    planSolvableRefill = cells => cells.map(row => row.map(cell =>
      ({ ...cell, letter: cell.letter || 'ژ' })));`);
  return {
    run, sandbox,
    json: code => JSON.parse(JSON.stringify(run(code))),
    frame(ms) {
      now += ms;
      const pending = frames;
      frames = [];
      pending.forEach(callback => callback(now));
    }
  };
}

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

function slideInPlace(g, axis, index) {
  g.run(`applyCyclicShift('${axis}', ${index}, -1, { passive: true });
    applyCyclicShift('${axis}', ${index}, 1);`);
}

const collected = g => g.json('collectNewMatches().map(m => m.word)');

test('KHZANEH layer is additive, strictly sized, and disjoint from Core DICT_SET / TARGET_WORDS', () => {
  const g = game();
  const info = g.json(`({
    dict: DICT_SET.size,
    bank: WORD_BANK_SIZE,
    khz: KHZANEH_EXTENDED_SET.size,
    khzBank: KHZANEH_BANK_SIZE,
    khzByLen: [3, 4, 5].map(len => KHZANEH_BONUS_3 && [KHZANEH_BONUS_3, KHZANEH_BONUS_4, KHZANEH_BONUS_5][len - 3].length),
    khzWords: Array.from(KHZANEH_EXTENDED_SET),
    overlapDict: Array.from(KHZANEH_EXTENDED_SET).filter(word => DICT_SET.has(word)).length,
    overlapTargets: Array.from(KHZANEH_EXTENDED_SET).filter(word =>
      [3, 4, 5].some(len => TARGET_BY_LEN[len].includes(word))).length,
    overlapBonus: Array.from(KHZANEH_EXTENDED_SET).filter(word =>
      [3, 4, 5].some(len => BONUS_BY_LEN[len].includes(word))).length,
    bad: Array.from(KHZANEH_EXTENDED_SET).filter(word =>
      !/^[ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی]+$/.test(word) || word.length < 3 || word.length > 5)
  })`);
  assert.equal(info.dict, 4813, 'Core DICT_SET stays exactly 4,813 words');
  assert.equal(info.bank, 4813, 'Core WORD_BANK_SIZE stays unchanged');
  assert.equal(info.khz, 792, 'strictly vetted KHZANEH additions');
  assert.equal(info.khzBank, 792);
  assert.deepEqual(info.khzByLen, [80, 211, 501], '3/4/5-letter KHZANEH breakdown');
  assert.equal(info.dict + info.khz, 5605, 'total clean recognized words');
  assert.equal(info.overlapDict, 0, 'KHZANEH never duplicates Core DICT_SET');
  assert.equal(info.overlapTargets, 0, 'KHZANEH never leaks into TARGET_WORDS');
  assert.equal(info.overlapBonus, 0, 'KHZANEH never leaks into Core BONUS_WORDS');
  assert.deepEqual(info.bad, [], 'every KHZANEH word is normalized Persian 3–5 letters');
  for (const word of ['رها', 'تنها', 'اول', 'سلام', 'چهار', 'رفت', 'امد', 'آفرین', 'آهسته', 'گلها', 'شبها']) {
    const key = g.run(`normalizeWord('${word}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), true, `${word} is in KHZANEH_EXTENDED_SET`);
  }
  assert.equal(g.run("displayWord('افرین')"), 'آفرین', 'authentic آ display spelling preserved');
  assert.equal(g.run("displayWord('امد')"), 'آمد', 'authentic آ display spelling preserved for verbs');
});

test('مرد، رها، تنها، اول، سلام، چهار، بزرگ، رفت، آمد credit into خزانه horizontally (RTL) and vertically (TTB) on a real slide', () => {
  const wordsToCheck = ['مرد', 'رها', 'تنها', 'اول', 'سلام', 'چهار', 'بزرگ', 'رفت', 'آمد'];
  for (const raw of wordsToCheck) {
    const word = vm.runInNewContext(`(${JSON.stringify(raw)})`).replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک');
    for (const axis of ['ROW', 'COL']) {
      const g = bonusBoard(4, 4, axis === 'ROW' ? { 1: word } : {}, ['شاه']);
      if (axis === 'COL') {
        g.run(`state.grid.forEach((row, r) => { if (r < ${word.length}) row[3].letter = [...'${word}'][r]; });`);
      }
      slideInPlace(g, axis, axis === 'ROW' ? 1 : 3);
      const matches = collected(g);
      assert.ok(matches.includes(word), `${raw} (${axis}) is credited into خزانه: ${JSON.stringify(matches)}`);
      g.run('collectNewMatches().forEach(match => scoreMatch(match, 0))');
      assert.ok(g.run(`state.stageBonusWords.includes('${word}')`), `${raw} (${axis}) fills the piggy bank`);
      assert.equal(g.run(`state.foundTargets.has('${word}')`), false, `${raw} is never a target`);
      assert.ok(g.run(`state.piggyCount >= 1`));
      assert.equal(g.run('state.claimedWords.has(normalizeWord(' + JSON.stringify(raw) + '))'), true);
    }
  }
});

test('proper names, slang and unsafe words are 100% absent from KHZANEH_EXTENDED_SET (and Core stays clean)', () => {
  const g = game();
  const names = ['علی', 'سارا', 'رضا', 'آرش', 'تام', 'آنا', 'تهران', 'ایران', 'شیراز', 'پاریس', 'لندن'];
  for (const name of names) {
    const key = g.run(`normalizeWord('${name}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `${name} must be absent from KHZANEH`);
  }
  for (const name of ['علی', 'سارا', 'رضا', 'آرش', 'تام', 'آنا']) {
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${name}'))`), false, `${name} must be absent from DICT_SET`);
  }
  // تهران/ایران/شیراز pre-exist in the frozen Core BANK_5 at HEAD; the lock keeps
  // Core byte-identical, so we prove they were not introduced by the KHZANEH layer.
  const headWords = require('node:child_process').execFileSync('git', ['show', 'HEAD:words.js'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 8e6 });
  const headSandbox = { window: {} };
  vm.runInNewContext(headWords, headSandbox);
  const headCore = new Set([3, 4, 5].flatMap(len => (headSandbox.window.BONUS_WORDS[len] || [])
    .map(w => w.replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه'))));
  for (const legacy of ['تهران', 'ایران', 'شیراز']) {
    assert.equal(headCore.has(g.run(`normalizeWord('${legacy}')`)), true, `${legacy} is a frozen HEAD core entry`);
    assert.equal(g.run(`DICT_SET.has(normalizeWord('${legacy}'))`), true, `${legacy} remains in frozen Core DICT_SET`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has(normalizeWord('${legacy}'))`), false, `${legacy} is absent from KHZANEH`);
  }
  const slang = ['آروم', 'آسون', 'برم', 'دونه', 'خونه', 'نون', 'میرم', 'میگه', 'پاشو', 'چیه', 'اون', 'اونا', 'اینا', 'باشه'];
  const legacyCoreSlang = new Set(['خونه', 'نون']); // pre-existing frozen HEAD core entries
  for (const word of slang) {
    const key = g.run(`normalizeWord('${word}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `slang ${word} absent from KHZANEH`);
    if (legacyCoreSlang.has(word)) {
      assert.equal(headCore.has(key), true, `${word} is a frozen HEAD core entry`);
    } else {
      assert.equal(g.run(`DICT_SET.has('${key}')`), false, `slang ${word} absent from DICT_SET`);
    }
  }
  const unsafe = [
    'احمق', 'نادان', 'کور', 'لال', 'زشت', 'لوس', 'پست', 'خسیس', 'فضول', 'مزخرف', 'مسخره', 'ناسزا',
    'بدنام', 'بدبخت', 'ناپاک', 'ناچیز', 'تنبل', 'ترسو', 'مغرور', 'گستاخ', 'بیادب', 'بیشرم', 'بیفکر',
    'نامرد', 'بدخو', 'ظالم', 'فاسد', 'رسوا', 'بدشکل', 'بدقول', 'چاقی', 'کثیفی', 'سیاست', 'سیاسی',
    'وزیر', 'وزارت', 'حکومت', 'رهبر', 'رهبری', 'شورا', 'نظام', 'ارتش', 'سرباز', 'افسر', 'پلیس',
    'ژنرال', 'سردار', 'ستوان', 'سرهنگ', 'جاسوس', 'شهید', 'امام', 'جنگ', 'نبرد', 'بمب', 'تفنگ', 'اسلحه',
    'گلوله', 'شمشیر', 'مبارز', 'اسیر', 'حمله', 'دفاع', 'فرار', 'جرم', 'دزد', 'قاتل', 'زندان', 'خون',
    'زخم', 'مرگ', 'زهر', 'مسموم', 'وحشت', 'وحشی', 'سپر', 'تیغ', 'چماق', 'مشت', 'موشک', 'لشکر', 'کمان',
    'درنده', 'الکل', 'سیگار', 'معتاد', 'برهنه', 'پستان', 'همجنس', 'ناموس', 'شیطان', 'مذهب', 'مذهبی',
    'اسلام', 'قرآن', 'رمضان', 'قبله', 'اذان', 'مسجد', 'معبد', 'منبر', 'تسبیح', 'مقدس', 'عمامه', 'محراب',
    'مزار', 'زیارت', 'حلال', 'نماز', 'روزه', 'افطار', 'ایمان', 'دین', 'حجاب', 'پلیدی', 'مجنون', 'کمین'
  ];
  for (const word of unsafe) {
    const key = g.run(`normalizeWord('${word}')`);
    assert.equal(g.run(`DICT_SET.has('${key}')`), false, `unsafe ${word} absent from DICT_SET`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `unsafe ${word} absent from KHZANEH`);
  }
  const roots = ['سیاس', 'جاسوس', 'بمب', 'تفنگ', 'اسلحه', 'گلوله', 'شمشیر', 'الکل', 'سیگار', 'قمار', 'شراب', 'فحش',
    'ناسزا', 'مزخرف', 'مسخره', 'احمق', 'شیطان', 'شهید', 'مسجد', 'نماز', 'قرآن', 'مذهب', 'برهنه', 'پستان',
    'ناموس', 'همجنس', 'وزارت', 'حکومت', 'سرباز', 'پلیس', 'ژنرال', 'زندان', 'قاتل', 'انقلاب', 'تحریم',
    'ترور', 'کشتار', 'جنایت', 'رهبری', 'ارتش'];
  const hits = g.json(`(() => {
    const all = new Set([...Array.from(DICT_SET), ...Array.from(KHZANEH_EXTENDED_SET)]);
    return ${JSON.stringify(roots)}.flatMap(root => Array.from(all).filter(word => word.includes(root)));
  })()`);
  assert.deepEqual(hits, [], 'zero unsafe roots in either layer');
});

test('KHZANEH never leaks into Daily Challenge and Daily scans never credit it', () => {
  const g = game();
  const daily = g.json(`({
    size: DAILY_COMPAT_DICT.size,
    targetLeak: [3, 4, 5].flatMap(len => TARGET_BY_LEN[len].filter(word => KHZANEH_EXTENDED_SET.has(word))).length
  })`);
  assert.equal(daily.size, 2084, 'frozen Daily dictionary stays 2,084 words');
  assert.equal(daily.targetLeak, 0, 'no KHZANEH word enters TARGET_BY_LEN');
  // The frozen Daily dictionary literal in js/state.js must be byte-identical to HEAD.
  const cp = require('node:child_process');
  const headState = cp.execFileSync('git', ['show', 'HEAD:js/state.js'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 8e6 });
  const currentState = fs.readFileSync(path.join(ROOT, 'js', 'state.js'), 'utf8');
  const literal = source => {
    const match = source.match(/const DAILY_COMPAT_DICT = new Set\(\("([^"]*)"\)\.split\(' '\)\);/);
    assert.ok(match, 'DAILY_COMPAT_DICT literal found');
    return match[1];
  };
  assert.equal(literal(currentState), literal(headState), 'DAILY_COMPAT_DICT is byte-identical to HEAD');
  const dailyDates = g.json(`(() => {
    const out = [];
    for (let i = 0; i < 60; i++) {
      const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      out.push(...goldenTargetWordsFor(date));
    }
    return out;
  })()`);
  assert.equal(dailyDates.some(word => g.run(`KHZANEH_EXTENDED_SET.has(${JSON.stringify(word)})`)), false,
    'no Daily target comes from KHZANEH');

  const matrix = [['ژ', 'ا', 'ه', 'ر'], ['ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ']];
  g.sandbox.testMatrix = matrix;
  g.run('dailyRuntime.active = true;');
  assert.equal(g.json('scanLetterMatrix(testMatrix).some(m => KHZANEH_EXTENDED_SET.has(m.word))'), false,
    'Daily scan ignores KHZANEH-only words');
  g.run('dailyRuntime.active = false;');
  assert.equal(g.json('scanLetterMatrix(testMatrix).some(m => m.word === "رها")'), false,
    'Core scan (and therefore Daily/campaign boards) never detects KHZANEH-only words');
});

test('untouched pre-formed KHZANEH words never auto-credit without a real player slide', () => {
  // No slide context at all.
  const idle = bonusBoard(4, 4, { 1: 'رها' }, ['شاه']);
  assert.deepEqual(idle.json('findAllBoardMatches().map(m => m.word)'), [], 'Core scan never sees KHZANEH-only words');
  assert.deepEqual(collected(idle), [], 'a pre-formed KHZANEH word never auto-credits on a passive/idle scan');
  assert.deepEqual(idle.json('collectNewMatches({ slide: null }).map(m => m.word)'), []);

  // A real slide on a different row leaves the pre-formed word untouched.
  const untouched = bonusBoard(4, 4, { 1: 'سلام', 2: 'رفت' }, ['شاه']);
  slideInPlace(untouched, 'ROW', 2);
  assert.deepEqual(collected(untouched), ['رفت'], 'only the slid line credits; untouched «سلام» stays unclaimed');

  // Full-wrap net-0 slide never credits.
  const wrap = bonusBoard(4, 4, { 1: 'رها' }, ['شاه']);
  wrap.run(`applyCyclicShift('ROW', 1, 4)`);
  assert.deepEqual(collected(wrap), []);

  // Passive cascade step never credits KHZANEH words.
  const passive = bonusBoard(4, 4, { 1: 'اول' }, ['شاه']);
  slideInPlace(passive, 'ROW', 1);
  assert.deepEqual(passive.json('collectNewMatches({ slide: lastSlideContext, passive: true }).map(m => m.word)'), []);

  // Hint intermediate protection suppresses KHZANEH words.
  const hinted = bonusBoard(4, 4, { 1: 'چهار' }, ['شاه']);
  hinted.run(`setActiveHint({ axis: 'ROW', index: 1, dir: 1, steps: 2, shift: 2, word: 'شاه', cells: [] })`);
  slideInPlace(hinted, 'ROW', 1);
  assert.deepEqual(collected(hinted), []);

  // Daily mode never credits KHZANEH words.
  const daily = bonusBoard(4, 4, { 1: 'تنها' }, ['شاه']);
  daily.run('dailyRuntime.active = true;');
  slideInPlace(daily, 'ROW', 1);
  assert.deepEqual(collected(daily), []);
  daily.run('dailyRuntime.active = false;');

  // Already-claimed KHZANEH word never re-credits.
  const claimed = bonusBoard(4, 4, { 1: 'رها' }, ['شاه']);
  claimed.run("state.claimedWords.add('رها');");
  slideInPlace(claimed, 'ROW', 1);
  assert.deepEqual(collected(claimed), []);

  // Full stage cap stops further KHZANEH bonus credit (targets still count).
  const capped = bonusBoard(4, 4, { 1: 'رها' }, ['شاه']);
  capped.run("state.stageBonusWords = Array.from({ length: maxBonusPerLevel(4, 4) }, (_, i) => 'w' + i);");
  slideInPlace(capped, 'ROW', 1);
  assert.deepEqual(collected(capped), []);
});

test('200/200 campaign boards (L1-L200, live primed) are byte-identical to HEAD', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'khzaneh-parity-baseline.json'), 'utf8'));
  assert.equal(fixture.levels.length, 200);
  assert.equal(fixture.overall, '1a02bbb18685a60c576af2a5a64d91b4c68c0f63776eee1927873c4046e17b25');
  const g = game();
  const boards = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 200; lv++) {
      loadLevel(lv, 0);
      out.push({
        level: lv,
        rows: state.rows,
        cols: state.cols,
        targets: state.targetWords.slice(),
        grid: state.grid.map(row => row.map(t => t.letter)),
        targetTiles: state.grid.map(row => row.map(t => !!t.isTarget))
      });
    }
    return out;
  })()`);
  const sha = value => crypto.createHash('sha256').update(value).digest('hex');
  assert.equal(sha(JSON.stringify(boards)), fixture.overall, 'overall 200-board hash equals HEAD');
  for (let i = 0; i < 200; i++) {
    assert.equal(boards[i].level, i + 1);
    assert.equal(sha(JSON.stringify(boards[i])), fixture.levels[i].sha, `L${i + 1} live primed board matches HEAD`);
  }
  // Explicit At-a-Glance priming spot check: primed hooks remain visible on the live board.
  const spot = g.json(`(() => {
    const out = {};
    for (const lv of [2, 5, 15, 25, 50, 85, 100, 150, 200]) {
      loadLevel(lv, 0);
      out['L' + lv] = { targets: state.targetWords.slice(), grid: boardLetterMatrix() };
    }
    return out;
  })()`);
  assert.equal(spot.L2.targets.length >= 2, true);
  assert.equal(spot.L200.grid.length, 5);
});
