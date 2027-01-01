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
  assert.equal(info.dict, 4676, 'Core DICT_SET holds the 4,676 pure-Persian words');
  assert.equal(info.bank, 4676, 'Core WORD_BANK_SIZE matches DICT_SET');
  assert.equal(info.khz, 920, 'strictly vetted KHZANEH additions (zero verbs/participles/infinitives)');
  assert.equal(info.khzBank, 920);
  assert.deepEqual(info.khzByLen, [117, 369, 434], '3/4/5-letter KHZANEH breakdown');
  assert.equal(info.dict + info.khz, 5596, 'total clean recognized words');
  assert.equal(info.overlapDict, 0, 'KHZANEH never duplicates Core DICT_SET');
  assert.equal(info.overlapTargets, 0, 'KHZANEH never leaks into TARGET_WORDS');
  assert.equal(info.overlapBonus, 0, 'KHZANEH never leaks into Core BONUS_WORDS');
  assert.deepEqual(info.bad, [], 'every KHZANEH word is normalized Persian 3–5 letters');
  for (const word of ['رها', 'بها', 'تنها', 'آنها', 'انتها', 'اول', 'سلام', 'چهار', 'زود', 'کاش', 'آفرین', 'آهسته']) {
    const key = g.run(`normalizeWord('${word}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), true, `${word} is in KHZANEH_EXTENDED_SET`);
  }
  for (const plural of ['گلها', 'شبها', 'سدها', 'فنها', 'اتوها', 'بچهها', 'ابرها', 'سالها']) {
    const key = g.run(`normalizeWord('${plural}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `${plural} plural is purged from KHZANEH`);
  }
  assert.equal(g.run("displayWord('افرین')"), 'آفرین', 'authentic آ display spelling preserved');
  assert.equal(g.run("displayWord('اهسته')"), 'آهسته', 'authentic آ display spelling preserved');
});

test('مرد، رها، تنها، اول، سلام، چهار، بزرگ، زود، فرود credit into خزانه horizontally (RTL) and vertically (TTB) on a real slide', () => {
  const wordsToCheck = ['مرد', 'رها', 'تنها', 'اول', 'سلام', 'چهار', 'بزرگ', 'زود', 'فرود'];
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
    'مزار', 'زیارت', 'حلال', 'نماز', 'روزه', 'افطار', 'ایمان', 'دین', 'حجاب', 'پلیدی', 'مجنون'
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

test('KHZANEH has zero ها-plurals and purged junk/proper tokens are gone', () => {
  const g = game();
  const haWords = g.json("Array.from(KHZANEH_EXTENDED_SET).filter(word => word.endsWith('ها')).sort()");
  const allowed = ['رها', 'بها', 'تنها', 'آنها', 'انتها'].map(word => g.run(`normalizeWord('${word}')`)).sort();
  assert.deepEqual(haWords, allowed, 'only the five real non-plural ها-ending stems remain in KHZANEH');
  const purged = [
    'گلها', 'شبها', 'سالها', 'بارها', 'سدها', 'فنها', 'اتوها', 'بچهها', 'ابرها', 'دستها', 'ماهها',
    'چاهها', 'گاهها', 'اژدها', 'باهنر', 'جاهل', 'چید', 'گیر', 'تاک', 'بزم', 'کمپ', 'بکر', 'ترمه',
    'بیرق', 'بذله', 'بوران', 'هنرور', 'دادگر', 'بیریا'
  ];
  for (const raw of purged) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `${raw} is purged from KHZANEH`);
  }
});

test('BONUS_DENY_SET rejects legacy Core junk and purged tokens as bonus words on a real slide', () => {
  const g = game();
  for (const raw of ['تهران', 'شیراز', 'خونه', 'نون', 'باهنر', 'خزف']) {
    const word = g.run(`normalizeWord('${raw}')`);
    const board = bonusBoard(5, 5, { 1: word }, ['شاه']);
    slideInPlace(board, 'ROW', 1);
    const matches = collected(board);
    assert.equal(matches.includes(word), false, `${raw} is rejected as a bonus word: ${JSON.stringify(matches)}`);
    assert.equal(board.run(`state.claimedWords.has('${word}')`), false, `${raw} is never claimed`);
    assert.equal(board.run(`state.stageBonusWords.includes('${word}')`), false, `${raw} never fills the piggy bank`);
    assert.equal(board.run('state.piggyCount'), 0, `${raw} adds no piggy coin`);
    assert.equal(board.run('state.levelScore'), 0, `${raw} adds no score`);
  }
  // Denied Core words stay untouched inside Core DICT_SET so campaign boards never drift;
  // the purged KHZ token باهنر is gone from both layers.
  for (const raw of ['تهران', 'شیراز', 'خونه', 'نون', 'خزف']) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`DICT_SET.has('${key}')`), true, `${raw} stays byte-identical in Core DICT_SET`);
    assert.equal(g.run(`BONUS_DENY_SET.has('${key}')`), true, `${raw} is in BONUS_DENY_SET`);
  }
  assert.equal(g.run("KHZANEH_EXTENDED_SET.has(normalizeWord('باهنر'))"), false, 'باهنر is purged from KHZANEH');
  assert.equal(g.run("DICT_SET.has(normalizeWord('باهنر'))"), false, 'باهنر is not in Core');

  const denyWords = [
    'تهران', 'ایران', 'شیراز', 'مشهد', 'تبریز', 'اهواز', 'کرمان', 'یزد', 'رشت', 'همدان', 'زنجان',
    'قزوین', 'سنندج', 'گرگان', 'گیلان', 'یاسوج', 'ایلام', 'بوشهر', 'سمنان', 'کرج', 'کاشان', 'دزفول',
    'ساوه', 'بابل', 'آمل', 'رامسر', 'چالوس', 'ساری', 'انزلی', 'مراغه', 'بوکان', 'سقز', 'خاش', 'طبس',
    'قشم', 'نکا', 'اهر', 'تفت', 'املش', 'جلفا', 'سهند', 'بزمان', 'توچال', 'تفتان',
    'خونه', 'نون', 'چایی', 'خانوم', 'داداش', 'آبجی', 'مامان',
    'خزف', 'ذیل', 'شغف', 'ضیا', 'علو', 'غنم', 'نمط', 'ابوا', 'احاله', 'ادخال', 'افگار', 'امهات',
    'اصوات', 'تبعات', 'تقاعد', 'شیاف', 'صخری', 'طیفی', 'فربه', 'دوبه', 'دوسو', 'تنب', 'ثلث', 'مصب',
    'نغز', 'نفی'
  ];
  const everyday = [
    'تشت', 'قلک', 'ماش', 'لعل', 'نمد', 'لواش', 'دکان', 'سماق', 'حلیم', 'فرچه', 'شلیل', 'سنگک',
    'سمنو', 'قنات', 'غوره', 'سماور', 'تومان', 'لواشک', 'دمنوش', 'تهچین', 'سنتور', 'نوروز', 'تهدیگ',
    'کشک', 'لبو', 'قوچ', 'کته'
  ];
  const homographTargets = ['خوی', 'گنبد', 'آدم', 'پوتین', 'کره', 'قطر', 'چین'];
  const audit = g.json(`(() => {
    const norm = w => normalizeWord(w);
    const deny = Array.from(BONUS_DENY_SET);
    return {
      size: BONUS_DENY_SET.size,
      nonCore: deny.filter(k => !DICT_SET.has(k)),
      targets: deny.filter(k => [3, 4, 5].some(len => TARGET_BY_LEN[len].includes(k))),
      protectedBlocked: ${JSON.stringify(everyday.concat(homographTargets))}.map(norm).filter(k => BONUS_DENY_SET.has(k)),
      missing: ${JSON.stringify(denyWords)}.map(norm).filter(k => !BONUS_DENY_SET.has(k))
    };
  })()`);
  assert.equal(audit.size, 77, 'BONUS_DENY_SET holds the exact 77 legacy junk entries');
  assert.deepEqual(audit.nonCore, [], 'every denied word is a legacy Core entry');
  assert.deepEqual(audit.targets, [], 'no target word is ever denied');
  assert.deepEqual(audit.protectedBlocked, [], 'everyday words and homograph targets are never blocked');
  assert.deepEqual(audit.missing, [], 'every requested geo/slang/junk word is in BONUS_DENY_SET');
});

test('standard everyday additions and rescued Persian gems (سوال، رییس، کاش، زود، متوجه) are accepted as bonus words on a real slide', () => {
  const g = game();
  for (const raw of ['سوال', 'رییس', 'کاش', 'زود', 'متوجه']) {
    const word = g.run(`normalizeWord('${raw}')`);
    const board = bonusBoard(5, 5, { 1: word }, ['شاه']);
    board.run('window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });');
    slideInPlace(board, 'ROW', 1);
    const matches = collected(board);
    assert.ok(matches.includes(word), `${raw} is accepted as a bonus word: ${JSON.stringify(matches)}`);
    assert.equal(board.run(`BONUS_DENY_SET.has('${word}')`), false, `${raw} is never in BONUS_DENY_SET`);
    board.run('collectNewMatches().forEach(match => scoreMatch(match, 0))');
    assert.ok(board.run(`state.stageBonusWords.includes('${word}')`), `${raw} fills the piggy bank`);
    assert.ok(board.run('state.piggyCount >= 1'), `${raw} increments piggy count`);
    assert.equal(board.run(`state.claimedWords.has('${word}')`), true, `${raw} is claimed`);
    assert.equal(board.json('window.__toasts').some(t => t.msg.includes('سقف خزانه')), false,
      `${raw} never triggers the cap toast`);
  }
});

// Zero-verb cleanup: every verb form, infinitive, stem and past participle is
// purged from the KHZANEH source and rejected by tools/build-wordbank.cjs.
test('verbs, infinitives, stems and past participles are rejected from KHZANEH (نوشته، دیده، ساخته، خندید)', () => {
  const g = game();
  const verbs = [
    'نوشته', 'دیده', 'ساخته', 'خورده', 'گرفته', 'آورده', 'ندیده', 'کشیده', 'نگفته', 'ریخته',
    'شنیده', 'خریده', 'آمده', 'داشته', 'نشسته', 'مانده', 'برده', 'زده', 'خندید', 'رقصید',
    'ترکید', 'رفت', 'آمد', 'گفت', 'کرد', 'دیدن', 'رفتن', 'کندن'
  ];
  for (const raw of verbs) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false,
      `${raw} (verb/participle/infinitive) is rejected from KHZANEH_EXTENDED_SET`);
    assert.equal(g.run(`DICT_SET.has('${key}')`), false, `${raw} is absent from DICT_SET`);
  }
  // The curated source itself must contain none of them (the builder fails on any hit).
  const sourceText = fs.readFileSync(path.join(ROOT, 'tools', 'wordbank', 'words-khzaneh-clean.txt'), 'utf8')
    .replace(/#.*$/gm, '');
  const sourceWords = new Set(sourceText.split(/[\s,،;؛]+/).filter(Boolean)
    .map(word => g.run(`normalizeWord('${word}')`)));
  for (const raw of verbs) {
    assert.equal(sourceWords.has(g.run(`normalizeWord('${raw}')`)), false,
      `${raw} is absent from words-khzaneh-clean.txt`);
  }
  // Builder morphological guards hold at runtime too: no infinitive (دن/تن),
  // past-participle (ده/ته) or simple-past (ید) entry survives in KHZANEH except
  // the explicit non-verb exceptions (معادن، متمدن، وعده، یازده، پدیده، تولید...).
  const exceptions = ['معادن', 'متمدن', 'وعده', 'البته', 'یازده', 'سیزده', 'هفده', 'هجده', 'نوزده',
    'آهسته', 'شعبده', 'پدیده', 'رده', 'قصیده', 'تولید', 'شاید', 'پدید', 'تمجید']
    .map(word => g.run(`normalizeWord('${word}')`)).sort();
  const patterned = g.json(
    "Array.from(KHZANEH_EXTENDED_SET).filter(word => /(دن|تن|ده|ته|ید)$/.test(word)).sort()");
  assert.deepEqual(patterned, exceptions,
    'only non-verb exceptions end like verb forms; zero infinitives/participles/past verbs remain');
  // Headline examples are rejected on a real player slide: no credit, no piggy coin.
  for (const raw of ['نوشته', 'دیده', 'ساخته', 'خندید']) {
    const word = g.run(`normalizeWord('${raw}')`);
    const board = bonusBoard(5, 5, { 1: word }, ['شاه']);
    slideInPlace(board, 'ROW', 1);
    assert.equal(collected(board).includes(word), false,
      `${raw} is rejected as a bonus word on a real slide: ${JSON.stringify(collected(board))}`);
    assert.equal(board.run(`state.claimedWords.has('${word}')`), false, `${raw} is never claimed`);
    assert.equal(board.run(`state.stageBonusWords.includes('${word}')`), false, `${raw} never fills the piggy bank`);
    assert.equal(board.run('state.piggyCount'), 0, `${raw} adds no piggy coin`);
  }
  // Clean non-verb keepers stay accepted.
  for (const raw of ['زود', 'کاش', 'بیست', 'پنجاه', 'قلبی', 'روحی', 'ذهنی', 'فرود', 'پدیده', 'سکونت']) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), true, `non-verb keeper ${raw} stays in KHZANEH`);
  }
});

test('post-cap valid bonus word fires zero toast with zero economy/board change', () => {
  const g = bonusBoard(4, 4, { 1: 'کاش', 2: 'مفت' }, ['شاه']);
  g.run(`window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });
    state.coins = 40; state.levelScore = 120; state.piggyCount = 2;
    state.stageBonusWords = Array.from({ length: maxBonusPerLevel(4, 4) }, (_, i) => 'w' + i);`);
  const cap = g.run('maxBonusPerLevel(4, 4)');
  const snapshot = () => g.json(`({
    coins: state.coins, score: state.levelScore, piggy: state.piggyCount,
    bonus: state.stageBonusWords.slice(), grid: boardLetterMatrix(), claimed: Array.from(state.claimedWords)
  })`);
  const before = snapshot();

  slideInPlace(g, 'ROW', 1);
  assert.deepEqual(collected(g), [], 'capped bonus word is not credited');
  assert.deepEqual(snapshot(), before, 'coins, score, piggy, stageBonusWords, claimedWords and board stay untouched');
  assert.equal(g.run('state.stageBonusWords.length'), cap, 'stage bonus cap is unchanged');
  assert.equal(g.json('window.__toasts').length, 0, 'valid capped bonus word fires zero toast');
  assert.equal(g.run('state.coins'), 40, 'coins unchanged after capped bonus slide');
  assert.equal(g.run('state.levelScore'), 120, 'score unchanged after capped bonus slide');
  assert.equal(g.run('state.piggyCount'), 2, 'piggyCount unchanged after capped bonus slide');

  // Same slide scanned again: still zero toast, zero economy/board change.
  assert.deepEqual(collected(g), []);
  assert.equal(g.json('window.__toasts').length, 0, 'repeat scan fires zero toast');

  // Another valid capped bonus word on a new slide: still zero toast.
  slideInPlace(g, 'ROW', 2);
  assert.deepEqual(collected(g), []);
  assert.equal(g.json('window.__toasts').length, 0, 'new capped bonus slide fires zero toast');
  assert.deepEqual(snapshot(), before, 'still zero economy/board drift');

  // A denied junk word on a capped slide never triggers a toast.
  const denied = bonusBoard(4, 4, { 1: 'خزف' }, ['شاه']);
  denied.run(`window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });
    state.stageBonusWords = Array.from({ length: maxBonusPerLevel(4, 4) }, (_, i) => 'w' + i);`);
  slideInPlace(denied, 'ROW', 1);
  assert.deepEqual(collected(denied), []);
  assert.equal(denied.json('window.__toasts').length, 0, 'denied junk fires zero toast');

  // A target matched on the same capped slide still counts and fires zero toast.
  const withTarget = bonusBoard(4, 4, { 1: 'شاه', 2: 'کاش' }, ['شاه']);
  withTarget.run(`window.__toasts = []; showToast = (msg, type) => window.__toasts.push({ msg, type });
    state.stageBonusWords = Array.from({ length: maxBonusPerLevel(4, 4) }, (_, i) => 'w' + i);`);
  slideInPlace(withTarget, 'ROW', 1);
  assert.deepEqual(collected(withTarget), ['شاه'], 'target still counts on a capped slide');
  assert.equal(withTarget.json('window.__toasts').length, 0, 'zero toast when a target matched on that slide');
  slideInPlace(withTarget, 'ROW', 2);
  assert.deepEqual(collected(withTarget), []);
  assert.equal(withTarget.json('window.__toasts').length, 0, 'bonus-only capped slide fires zero toast');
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
  const untouched = bonusBoard(4, 4, { 1: 'سلام', 2: 'کاش' }, ['شاه']);
  slideInPlace(untouched, 'ROW', 2);
  assert.deepEqual(collected(untouched), ['کاش'], 'only the slid line credits; untouched «سلام» stays unclaimed');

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

// List 1A English/Western loanwords purged from every vocabulary layer on 2026-12-31.
const LIST_1A_PURGED = [
  'اتاری', 'ارلن', 'استند', 'استیک', 'اسنپ', 'اسپرت', 'اسپری', 'اسکاچ', 'اسکن', 'اسکنر', 'اسکیت', 'انتن', 'انچوی', 'اپدیت', 'اپلود', 'اکانت',
  'اکتیو', 'ایفون', 'ایمیل', 'ایکون', 'بارکد', 'بالون', 'باگت', 'بایت', 'برگر', 'بوتیک', 'تاتو', 'تارت', 'تافی', 'تاکو', 'تایمر', 'ترام',
  'ترموس', 'تست', 'تمپو', 'تونر', 'تونیک', 'تیشرت', 'تیک', 'جوک', 'جین', 'جیپ', 'دارت', 'دانتل', 'دانگل', 'درام', 'دراور', 'دمبل',
  'دوبله', 'دومین', 'دونات', 'دکور', 'رامن', 'راک', 'رزومه', 'رسیور', 'رندر', 'روبیک', 'روتر', 'رژلب', 'ریسک', 'ریلز', 'ریمل', 'رینگ',
  'ریکال', 'زوم', 'زومبا', 'زونکن', 'سایبر', 'سایز', 'سایفر', 'سلفون', 'سنسور', 'سوتین', 'سوشی', 'سونار', 'سویچ', 'سوییچ', 'سکوتر', 'سینک',
  'شارژ', 'شارژر', 'شنیسل', 'شوت', 'شورت', 'فایل', 'فوم', 'فونت', 'فکس', 'لمینت', 'لنز', 'لگو', 'لینک', 'مافین', 'ماوس', 'ماگ',
  'مدرن', 'میکسر', 'نودل', 'نوقا', 'هارد', 'هاست', 'هاکی', 'هدست', 'هود', 'هودی', 'هورن', 'هیتر', 'وافل', 'وایبر', 'وبلاگ', 'وبکم',
  'وتو', 'ویدیو', 'ویزا', 'ویفر', 'وینچ', 'پارتی', 'پارکت', 'پاستا', 'پاستل', 'پالت', 'پاپ', 'پرتره', 'پرنسس', 'پرینت', 'پلیور', 'پنل',
  'پنکیک', 'پورت', 'پونز', 'پکیج', 'پیتزا', 'پیکسل', 'چاکلت', 'چکاپ', 'چیپس', 'ژتون', 'ژیلت', 'کاتر', 'کاور', 'کرپ', 'کلیپ', 'کلیک',
  'کمپوت', 'کمیک', 'کوکتل', 'کوکی', 'کپشن', 'کچاپ', 'کیوسک', 'گلف'
];

test('List 1A English loanwords are purged from every layer while قناری and List 1B naturalized words stay', () => {
  const g = game();
  for (const raw of LIST_1A_PURGED) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`DICT_SET.has('${key}')`), false, `${raw} absent from Core DICT_SET`);
    assert.equal(g.run(`[3, 4, 5].some(len => TARGET_BY_LEN[len].includes('${key}'))`), false, `${raw} absent from TARGET pools`);
    assert.equal(g.run(`[3, 4, 5].some(len => BONUS_BY_LEN[len].includes('${key}'))`), false, `${raw} absent from Core BONUS pools`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `${raw} absent from KHZANEH`);
  }
  for (const raw of ['وبکم', 'روتر', 'ریلز', 'زوم', 'جوک', 'سوشی', 'پیتزا', 'ایمیل', 'فایل', 'لینک', 'ماگ', 'ویدیو', 'کوکی', 'سوتین']) {
    const word = g.run(`normalizeWord('${raw}')`);
    const board = bonusBoard(5, 5, { 1: word }, ['شاه']);
    slideInPlace(board, 'ROW', 1);
    assert.equal(collected(board).includes(word), false, `${raw} is rejected as a bonus word on a real slide`);
  }
  for (const raw of ['بانک', 'پارک', 'مبل', 'لیوان', 'سماور', 'قناری']) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`DICT_SET.has('${key}')`), true, `${raw} stays accepted in Core DICT_SET`);
  }
  for (const raw of ['زود', 'کاش', 'بیست', 'پنجاه']) {
    const word = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${word}')`), true, `${raw} is accepted into KHZANEH`);
    const board = bonusBoard(5, 5, { 1: word }, ['شاه']);
    slideInPlace(board, 'ROW', 1);
    assert.ok(collected(board).includes(word), `${raw} is credited as a bonus word on a real slide`);
    assert.equal(board.run(`state.foundTargets.has('${word}')`), false, `${raw} is never a target`);
  }
  // Verbs / past participles are rejected: نوشته، دیده، ساخته، خندید and friends
  // never enter KHZANEH_EXTENDED_SET and never credit on a real slide.
  for (const raw of ['دیده', 'نوشته', 'خندید', 'ساخته']) {
    const word = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${word}')`), false, `${raw} is rejected from KHZANEH`);
    assert.equal(g.run(`DICT_SET.has('${word}')`), false, `${raw} is absent from DICT_SET`);
    const board = bonusBoard(5, 5, { 1: word }, ['شاه']);
    slideInPlace(board, 'ROW', 1);
    assert.equal(collected(board).includes(word), false, `${raw} is rejected as a bonus word on a real slide`);
    assert.equal(board.run(`state.foundTargets.has('${word}')`), false, `${raw} is never a target`);
  }
  for (const raw of ['کشتن', 'مردن', 'مرده', 'کشته', 'جنازه', 'سرطان', 'کشنده', 'شلیک', 'باروت', 'نفرین', 'شورش', 'نفرت', 'تنفر', 'کتک', 'تلف', 'فلج', 'ننگ', 'نحس', 'رعب', 'توهم', 'چندش', 'مطلقه', 'شرور', 'یاغی', 'مختل', 'عزا']) {
    const key = g.run(`normalizeWord('${raw}')`);
    assert.equal(g.run(`KHZANEH_EXTENDED_SET.has('${key}')`), false, `${raw} is excluded from KHZANEH`);
  }
});

test('200/200 campaign boards (L1-L200, live primed) match the pure-Persian baseline with zero List-1A targets', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'khzaneh-parity-baseline.json'), 'utf8'));
  assert.equal(fixture.levels.length, 200);
  assert.equal(fixture.overall, '15ad783beea57a6ed1a34df929234929094b494a8013dccd7b581622a9a788fc');
  assert.match(fixture.note, /Phase 3/);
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
  assert.equal(sha(JSON.stringify(boards)), fixture.overall, 'overall 200-board hash equals the pure-Persian baseline');
  for (let i = 0; i < 200; i++) {
    assert.equal(boards[i].level, i + 1);
    assert.equal(sha(JSON.stringify(boards[i])), fixture.levels[i].sha, `L${i + 1} live primed board matches the pure-Persian baseline`);
  }
  const loanKeys = new Set(LIST_1A_PURGED.map(word => g.run(`normalizeWord('${word}')`)));
  const loanTargets = boards.flatMap(board => board.targets
    .filter(word => loanKeys.has(g.run(`normalizeWord('${word}')`)))
    .map(word => `L${board.level}:${word}`));
  assert.deepEqual(loanTargets, [], '200/200 campaign boards contain zero List-1A English loanword targets');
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
