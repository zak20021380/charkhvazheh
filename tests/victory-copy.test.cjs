// Dependency-free unit tests for the handcrafted victory copy module.
// Run with: node --test tests/victory-copy.test.cjs
//
// The expected copy below is hardcoded verbatim from the requested handcrafted
// pool. It is never derived from the module under test: changing a praise line,
// mood chip or special should make these tests fail until the handcrafted
// expectations are deliberately updated.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MODULE_PATH = path.join(ROOT, 'js', 'victory-copy.js');
const VictoryCopy = require(MODULE_PATH);

// ── Hardcoded expected copy (verbatim from the requested handcrafted pool) ──
const EXPECTED_GENERAL = Object.freeze([ // 16 entries
  { title: "ایول، دمت گرم!", sub: "این مرحله رو راحت رد کردی." },
  { title: "آفرین، چه تمیز!", sub: "عجب ذهن تیزی داری رفیق." },
  { title: "باریکلا!", sub: "خیلی شیک و مجلسی جمعش کردی." },
  { title: "ای‌ول بابا!", sub: "اصلاً معطلش نکردی، رفتی بعدی." },
  { title: "ترکوندی!", sub: "حروف رو رو هوا شکار کردی." },
  { title: "حرف نداری!", sub: "یه ذره هم گیر نکردی." },
  { title: "چه خوب رفتی!", sub: "مرحله بعدی ببینیم چی کار می‌کنی." },
  { title: "دست‌مریزاد!", sub: "دقیق زدی وسط خال." },
  { title: "به به، عالی!", sub: "کلمه‌ها خودشون تسلیم شدن." },
  { title: "عجب سرعتی!", sub: "چشم بهم زدی تموم شد." },
  { title: "خوب اومدی!", sub: "همین‌جوری پیش بری رکورد می‌زنی." },
  { title: "ماشالا به این هوش!", sub: "همه کلمه‌ها رو دونه دونه پیدا کردی." },
  { title: "جمعش کردی!", sub: "این یکی که برات کاری نداشت." },
  { title: "قشنگ بود!", sub: "روون و بی‌دردسر ردش کردی." },
  { title: "خیلی خوب بود!", sub: "بیا بریم سراغ چالش بعدی." },
  { title: "هوشت بیسته!", sub: "حسابی دستت گرم شده ها." }
]);

const EXPECTED_BONUS = Object.freeze([ // 6 entries
  { title: "تیزبینِ واقعی!", sub: "حتی کلمه‌های قایم‌شده رو هم ول نکردی!" },
  { title: "دایرةالمعارف کی بودی تو؟", sub: "کلمه‌های اضافه رو هم ردیف کردی!" },
  { title: "هیچی از دستت در نمیره!", sub: "با کلمه‌های اضافه حسابت پرپیمون‌تر شد." },
  { title: "چشمت عقابه!", sub: "اون کلمه‌های اضافه رو چجوری دیدی؟" },
  { title: "دمت گرم، چه دقتی!", sub: "هم اصلیا رو زدی هم اضافه‌ها رو." },
  { title: "شکارچی کلمه‌ای!", sub: "صندوقچه‌ت با این کلمه‌ها تپل شد." }
]);

const EXPECTED_MILESTONE = Object.freeze([ // 6 entries
  { title: "صندوقچه باز شد!", sub: "حقت بود، اینم جایزه‌ی ویژه‌ی این مرحله." },
  { title: "یه پله دیگه رفتی بالا!", sub: "به این مرحله هم رسیدی، ایول داری!" },
  { title: "جایزه‌ی تپل گرفتی!", sub: "صندوقچه‌ی ۵ مرحله‌ای نصیبت شد." },
  { title: "رسیدی به گنج!", sub: "این سکه‌های اضافه نوش جونت." },
  { title: "تا اینجا عالی اومدی!", sub: "کم‌کم داری استاد این بازی می‌شی." },
  { title: "پنج تا دیگه رفت تو کیسه!", sub: "حسابی افتادی روی دورِ برد." }
]);

const EXPECTED_MOOD_CHIPS = Object.freeze([
  "⚡ سریع و تمیز",
  "🎯 دقیق و بی‌خطا",
  "🧠 ذهنِ تیز",
  "🔥 روی دورِ برد",
  "💎 شکارچی واژه",
  "👑 استادِ جدول"
]);

const EXPECTED_SPECIAL = Object.freeze({
  tutorial: Object.freeze({ title: "ایول، یادش گرفتی!", sub: "حالا دیگه آماده‌ی مراحل اصلی هستی!" }),
  daily: Object.freeze({ title: "گاوصندوقِ امروز باز شد!", sub: "چالش امروز رو با موفقیت رد کردی!" })
});

const EXPECTED_ALL_PRAISE = Object.freeze([
  ...EXPECTED_GENERAL,
  ...EXPECTED_BONUS,
  ...EXPECTED_MILESTONE
]);

// The exact robotic phrases the brief bans from the game. They are expressed
// as Unicode escapes so even a raw repo-wide grep for the literal phrases comes
// back clean; the decoded strings are asserted byte-for-byte against app source.
const BANNED_PHRASES = Object.freeze([
  '\u0645\u062d\u0634\u0631 \u06a9\u0631\u062f\u06cc',
  '\u0648\u0627\u0642\u0639\u0627\u064b \u062e\u0627\u0635\u0651\u06cc',
  '\u06cc\u0647 \u0641\u062a\u062d\u0650 \u062a\u0627\u0632\u0647',
  '\u062e\u0648\u0634\u200c\u0641\u06a9\u0631 \u0648 \u0628\u0627\u0647\u0648\u0634'
]);

// ── Small deterministic helpers (no Math.random anywhere in this suite) ─────

// mulberry32: tiny, fast, fully deterministic seeded PRNG returning [0, 1).
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function titlesOf(results) {
  return results.map(result => result.title);
}

function assertNoConsecutiveRepeats(items, label) {
  for (let i = 1; i < items.length; i += 1) {
    assert.notEqual(
      items[i],
      items[i - 1],
      `${label}: positions ${i} and ${i + 1} are both ${JSON.stringify(items[i])}`
    );
  }
}

// Every contiguous window of `windowSize` consecutive items must be all distinct.
function assertNoRepeatWithinWindow(items, windowSize, label) {
  assert.ok(items.length >= windowSize, `${label}: need at least ${windowSize} items, got ${items.length}`);
  for (let start = 0; start + windowSize <= items.length; start += 1) {
    const seenAt = new Map();
    for (let offset = 0; offset < windowSize; offset += 1) {
      const item = items[start + offset];
      if (seenAt.has(item)) {
        assert.fail(
          `${label}: ${JSON.stringify(item)} repeats at positions ${start + seenAt.get(item) + 1} and ` +
            `${start + offset + 1} (a ${windowSize}-win window must contain ${windowSize} distinct phrases)`
        );
      }
      seenAt.set(item, offset);
    }
  }
}

// Asserts every result is verbatim one of the hardcoded entries for `category`,
// carries the matching handcrafted sub, and carries a handcrafted mood chip.
function assertPraiseResults(results, expectedEntries, category, label) {
  const expectedByTitle = new Map(expectedEntries.map(entry => [entry.title, entry.sub]));
  assert.equal(
    expectedByTitle.size,
    expectedEntries.length,
    `${label}: hardcoded ${category} titles should be unique`
  );
  results.forEach((result, index) => {
    const where = `${label}: win #${index + 1}`;
    assert.equal(result.category, category, `${where} should have category ${JSON.stringify(category)}`);
    assert.equal(typeof result.title, 'string', `${where} should return a string title`);
    assert.equal(typeof result.sub, 'string', `${where} should return a string sub`);
    assert.ok(
      expectedByTitle.has(result.title),
      `${where} returned title ${JSON.stringify(result.title)}, which is not verbatim in the hardcoded ${category} pool`
    );
    assert.equal(
      result.sub,
      expectedByTitle.get(result.title),
      `${where} returned the wrong sub for title ${JSON.stringify(result.title)}`
    );
    assert.ok(
      EXPECTED_MOOD_CHIPS.includes(result.chip),
      `${where} returned chip ${JSON.stringify(result.chip)}, which is not one of the 6 handcrafted mood chips`
    );
  });
}

// ── Banned-phrase scan helpers ───────────────────────────────────────────────

// Folds Arabic/Persian yeh and kaf, tatweel, bidi/zero-width marks, short
// vowels/tanwin/shadda and ZWNJ/NBSP/whitespace so that a banned phrase cannot
// sneak back in as a spelling, diacritic, ZWNJ or spacing variant.
//   - default ("spaced"): ZWNJ/NBSP become spaces, whitespace is collapsed.
//   - { join: true }: ZWNJ/NBSP/whitespace are dropped entirely, so
//     خوش‌فکر / خوش فکر / خوشفکر and word-joined variants all compare equal.
function loosen(text, { join = false } = {}) {
  const folded = String(text)
    .normalize('NFC')
    .replace(/\u064A/g, '\u06CC') // Arabic yeh -> Persian yeh
    .replace(/\u0643/g, '\u06A9') // Arabic kaf -> Persian kaf
    .replace(/\u0640/g, '') // tatweel
    .replace(/[\u064B-\u065F\u0670]/g, '') // harakat / tanwin / shadda / superscript alef
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ''); // zero-width / bidi controls
  return join
    ? folded.replace(/[\s\u200C\u00A0]+/g, '')
    : folded.replace(/[\u200C\u00A0]/g, ' ').replace(/\s+/g, ' ').trim();
}

function exactOccurrenceLines(text, needle) {
  const lines = [];
  text.split('\n').forEach((line, index) => {
    if (line.includes(needle)) lines.push(index + 1);
  });
  return lines;
}

function assertNoBannedPhrasesInText(label, text) {
  // 1) Exact literal occurrences, reported with line numbers.
  for (const phrase of BANNED_PHRASES) {
    const lines = exactOccurrenceLines(text, phrase);
    assert.equal(
      lines.length,
      0,
      `${label}: banned robotic phrase ${JSON.stringify(phrase)} still appears on line(s) ${lines.join(', ')}`
    );
  }
  // 2) Spelling / diacritic / ZWNJ / whitespace variants, anywhere in the file.
  const spacedText = loosen(text);
  const joinedText = loosen(text, { join: true });
  for (const phrase of BANNED_PHRASES) {
    assert.ok(
      !spacedText.includes(loosen(phrase)),
      `${label}: banned robotic phrase ${JSON.stringify(phrase)} (or a spelling/diacritic/ZWNJ/spacing variant) is still present`
    );
    assert.ok(
      !joinedText.includes(loosen(phrase, { join: true })),
      `${label}: banned robotic phrase ${JSON.stringify(phrase)} (or a ZWNJ-joined/spacing variant) is still present`
    );
  }
}

const CODE_FILE_PATTERN = /\.(?:js|mjs|cjs|css|html?)$/i;

function collectCodeFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  const found = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name === 'tools') continue;
      found.push(...collectCodeFiles(absolute));
    } else if (entry.isFile() && CODE_FILE_PATTERN.test(entry.name)) {
      found.push(absolute);
    }
  }
  return found;
}

// ── 1) The 28 handcrafted praise entries, verbatim ───────────────────────────

test('GENERAL_POOL contains all 16 handcrafted colloquial praise entries verbatim', () => {
  assert.ok(Array.isArray(VictoryCopy.GENERAL_POOL), 'VictoryCopy.GENERAL_POOL should be an array');
  assert.equal(VictoryCopy.GENERAL_POOL.length, 16);
  assert.deepEqual(VictoryCopy.GENERAL_POOL, EXPECTED_GENERAL);
});

test('BONUS_POOL contains all 6 handcrafted bonus-word praise entries verbatim', () => {
  assert.ok(Array.isArray(VictoryCopy.BONUS_POOL), 'VictoryCopy.BONUS_POOL should be an array');
  assert.equal(VictoryCopy.BONUS_POOL.length, 6);
  assert.deepEqual(VictoryCopy.BONUS_POOL, EXPECTED_BONUS);
});

test('MILESTONE_POOL contains all 6 handcrafted milestone praise entries verbatim', () => {
  assert.ok(Array.isArray(VictoryCopy.MILESTONE_POOL), 'VictoryCopy.MILESTONE_POOL should be an array');
  assert.equal(VictoryCopy.MILESTONE_POOL.length, 6);
  assert.deepEqual(VictoryCopy.MILESTONE_POOL, EXPECTED_MILESTONE);
});

test('ALL_PRAISE is exactly the 28 handcrafted praise entries (16 + 6 + 6), all titles and subs unique', () => {
  assert.ok(Array.isArray(VictoryCopy.ALL_PRAISE), 'VictoryCopy.ALL_PRAISE should be an array');
  assert.equal(VictoryCopy.ALL_PRAISE.length, 28);
  assert.equal(16 + 6 + 6, 28);
  assert.deepEqual(VictoryCopy.ALL_PRAISE, EXPECTED_ALL_PRAISE);
  assert.equal(new Set(EXPECTED_ALL_PRAISE.map(entry => entry.title)).size, 28, 'hardcoded titles should be unique');
  assert.equal(new Set(EXPECTED_ALL_PRAISE.map(entry => entry.sub)).size, 28, 'hardcoded subs should be unique');
  assert.equal(new Set(titlesOf(VictoryCopy.ALL_PRAISE)).size, 28, 'module titles should be unique');
});

// ── 2) Mood chips ────────────────────────────────────────────────────────────

test('MOOD_CHIPS contains all 6 compact natural mood chips verbatim', () => {
  assert.ok(Array.isArray(VictoryCopy.MOOD_CHIPS), 'VictoryCopy.MOOD_CHIPS should be an array');
  assert.equal(VictoryCopy.MOOD_CHIPS.length, 6);
  assert.deepEqual(VictoryCopy.MOOD_CHIPS, EXPECTED_MOOD_CHIPS);
});

// ── 3) Special one-off victories, verbatim ───────────────────────────────────

test('SPECIAL_COPY.tutorial and SPECIAL_COPY.daily are verbatim', () => {
  assert.ok(VictoryCopy.SPECIAL_COPY && typeof VictoryCopy.SPECIAL_COPY === 'object', 'SPECIAL_COPY should be an object');
  assert.deepEqual(VictoryCopy.SPECIAL_COPY.tutorial, EXPECTED_SPECIAL.tutorial);
  assert.deepEqual(VictoryCopy.SPECIAL_COPY.daily, EXPECTED_SPECIAL.daily);
  assert.deepEqual(VictoryCopy.SPECIAL_COPY, EXPECTED_SPECIAL);
});

// ── 4) Banned robotic phrases: 100% gone from the game code and copy ─────────

const REQUIRED_CLEAN_FILES = Object.freeze([
  'js/victory-copy.js',
  'js/ui-input.js',
  'index.html'
]);

for (const relativePath of REQUIRED_CLEAN_FILES) {
  test(`banned robotic phrases are 100% absent from ${relativePath}`, () => {
    const absolutePath = path.join(ROOT, relativePath);
    assert.ok(fs.existsSync(absolutePath), `${relativePath} should exist`);
    assertNoBannedPhrasesInText(relativePath, fs.readFileSync(absolutePath, 'utf8'));
  });
}

test('banned robotic phrases are absent from every code file under js/ and css/', () => {
  const files = ['js', 'css']
    .map(directory => path.join(ROOT, directory))
    .flatMap(directory => collectCodeFiles(directory));
  assert.ok(files.length >= 10, `expected to scan the js/ and css/ code tree, but found only ${files.length} files`);
  for (const absolutePath of files) {
    const relativePath = path.relative(ROOT, absolutePath).split(path.sep).join('/');
    assertNoBannedPhrasesInText(relativePath, fs.readFileSync(absolutePath, 'utf8'));
  }
});

test('banned robotic phrases are absent from every exported pool/chip/special string and every hardcoded expectation', () => {
  const samples = [];
  const addEntry = (label, entry) => {
    assert.ok(entry && typeof entry === 'object', `${label} should be an entry object`);
    for (const key of ['title', 'sub']) {
      assert.equal(typeof entry[key], 'string', `${label}.${key} should be a string`);
      samples.push({ label: `${label}.${key}`, value: entry[key] });
    }
  };

  for (const [name, pool] of [
    ['GENERAL_POOL', VictoryCopy.GENERAL_POOL],
    ['BONUS_POOL', VictoryCopy.BONUS_POOL],
    ['MILESTONE_POOL', VictoryCopy.MILESTONE_POOL],
    ['ALL_PRAISE', VictoryCopy.ALL_PRAISE]
  ]) {
    assert.ok(Array.isArray(pool), `${name} should be an array`);
    pool.forEach((entry, index) => addEntry(`${name}[${index}]`, entry));
  }

  assert.ok(Array.isArray(VictoryCopy.MOOD_CHIPS), 'MOOD_CHIPS should be an array');
  VictoryCopy.MOOD_CHIPS.forEach((chip, index) => {
    assert.equal(typeof chip, 'string', `MOOD_CHIPS[${index}] should be a string`);
    samples.push({ label: `MOOD_CHIPS[${index}]`, value: chip });
  });

  assert.ok(VictoryCopy.SPECIAL_COPY && typeof VictoryCopy.SPECIAL_COPY === 'object', 'SPECIAL_COPY should be an object');
  addEntry('SPECIAL_COPY.tutorial', VictoryCopy.SPECIAL_COPY.tutorial);
  addEntry('SPECIAL_COPY.daily', VictoryCopy.SPECIAL_COPY.daily);

  // The hardcoded expectations must be clean too.
  EXPECTED_ALL_PRAISE.forEach((entry, index) => addEntry(`EXPECTED_ALL_PRAISE[${index}]`, entry));
  EXPECTED_MOOD_CHIPS.forEach((chip, index) => samples.push({ label: `EXPECTED_MOOD_CHIPS[${index}]`, value: chip }));
  addEntry('EXPECTED_SPECIAL.tutorial', EXPECTED_SPECIAL.tutorial);
  addEntry('EXPECTED_SPECIAL.daily', EXPECTED_SPECIAL.daily);

  for (const { label, value } of samples) {
    const spacedValue = loosen(value);
    const joinedValue = loosen(value, { join: true });
    for (const phrase of BANNED_PHRASES) {
      assert.ok(
        !value.includes(phrase),
        `${label} contains banned robotic phrase ${JSON.stringify(phrase)}: ${JSON.stringify(value)}`
      );
      assert.ok(
        !spacedValue.includes(loosen(phrase)),
        `${label} contains banned robotic phrase ${JSON.stringify(phrase)} (or a normalized variant): ${JSON.stringify(value)}`
      );
      assert.ok(
        !joinedValue.includes(loosen(phrase, { join: true })),
        `${label} contains banned robotic phrase ${JSON.stringify(phrase)} (or a ZWNJ-joined/spacing variant): ${JSON.stringify(value)}`
      );
    }
  }
});

// ── 5) Sequential wins: spacing, no back-to-back repeats ─────────────────────

const GENERAL_SEEDS = Object.freeze([1, 2, 3, 7, 42, 2026, 0x5EED, 0xDECAF]);
const GENERAL_WINS_PER_SEED = 400; // brief requires >= 300

test('300+ general wins per seed: never back-to-back and never a repeat within any 12-win window', () => {
  assert.ok(GENERAL_WINS_PER_SEED >= 300, 'test must run at least 300 general wins');
  assert.ok(GENERAL_SEEDS.length >= 2, 'exercise more than one deterministic seed');

  for (const seed of GENERAL_SEEDS) {
    const selector = VictoryCopy.createSelector(mulberry32(seed));
    const results = [];
    for (let i = 0; i < GENERAL_WINS_PER_SEED; i += 1) {
      // Vary ordinary levels (never level 1, never a major milestone) so every win is general.
      const level = 2 + (i % 7);
      results.push(selector.select({ level, bonusWordsFound: 0, isMilestone: false }));
    }
    const label = `general run (seed ${seed}, ${GENERAL_WINS_PER_SEED} wins)`;
    assert.equal(results.length, GENERAL_WINS_PER_SEED);
    assertPraiseResults(results, EXPECTED_GENERAL, 'general', label);

    const titles = titlesOf(results);
    assertNoConsecutiveRepeats(titles, `${label}: praise titles`);
    assertNoRepeatWithinWindow(titles, 12, `${label}: praise titles`);

    // The mood-chip row also advances one chip per win and may never repeat back-to-back.
    const chips = results.map(result => result.chip);
    assertNoConsecutiveRepeats(chips, `${label}: mood chips`);
  }
});

function buildMixedCampaign() {
  // Level 1 → tutorial; every 10th level → major milestone (no flag needed);
  // other multiples of 7 → chest-milestone flag (outranks bonus words);
  // other multiples of 3 → bonus words; everything else → general.
  const campaign = [{ level: 1, summary: { level: 1 }, expectedCategory: 'tutorial' }];
  for (let level = 2; level <= 120; level += 1) {
    if (level % 10 === 0) {
      campaign.push({ level, summary: { level, bonusWordsFound: 0 }, expectedCategory: 'milestone' });
    } else if (level % 7 === 0) {
      campaign.push({
        level,
        summary: { level, bonusWordsFound: 2, isMilestone: true },
        expectedCategory: 'milestone'
      });
    } else if (level % 3 === 0) {
      campaign.push({ level, summary: { level, bonusWordsFound: 3 }, expectedCategory: 'bonus' });
    } else {
      campaign.push({
        level,
        summary: { level, bonusWordsFound: 0, isMilestone: false },
        expectedCategory: 'general'
      });
    }
  }
  return campaign;
}

test('mixed campaign (tutorial + general + bonus + milestone): priorities hold and no two consecutive wins repeat a phrase', () => {
  const campaign = buildMixedCampaign();
  const expectedByCategory = {
    tutorial: [EXPECTED_SPECIAL.tutorial],
    general: EXPECTED_GENERAL,
    bonus: EXPECTED_BONUS,
    milestone: EXPECTED_MILESTONE
  };
  const categoryCounts = {};
  for (const step of campaign) {
    categoryCounts[step.expectedCategory] = (categoryCounts[step.expectedCategory] || 0) + 1;
  }
  assert.equal(categoryCounts.tutorial, 1, 'campaign should include exactly one tutorial win');
  assert.ok(categoryCounts.general >= 24, `campaign should include enough general wins (got ${categoryCounts.general})`);
  assert.ok(categoryCounts.bonus >= 12, `campaign should include several bonus wins (got ${categoryCounts.bonus})`);
  assert.ok(categoryCounts.milestone >= 12, `campaign should include several milestone wins (got ${categoryCounts.milestone})`);

  for (const seed of [11, 29, 0xC0FFEE]) {
    const selector = VictoryCopy.createSelector(mulberry32(seed));
    const results = campaign.map(step => selector.select(step.summary));
    const label = `mixed campaign (seed ${seed})`;
    assert.equal(results.length, campaign.length);

    // 1) Every step lands in the category required by the priority rules.
    campaign.forEach((step, index) => {
      assert.equal(
        results[index].category,
        step.expectedCategory,
        `${label}: win #${index + 1} (level ${step.level}) should be ${step.expectedCategory}, got ${results[index].category}`
      );
    });

    // 2) Every win is verbatim from the hardcoded category pool with its matching sub and chip.
    for (const category of Object.keys(expectedByCategory)) {
      const group = results.filter(result => result.category === category);
      assert.ok(group.length >= categoryCounts[category], `${label}: missing ${category} results`);
      assertPraiseResults(group, expectedByCategory[category], category, `${label} [${category}]`);
    }

    // 3) No two consecutive wins anywhere in the campaign return the same title.
    const titles = titlesOf(results);
    assertNoConsecutiveRepeats(titles, `${label}: praise titles`);

    // 3b) Mood chips rotate one per win without immediate repeats.
    const chips = results.map(result => result.chip);
    assertNoConsecutiveRepeats(chips, `${label}: mood chips`);

    // 4) Each pool is independent and exhausts its whole bag before repeating.
    for (const category of ['general', 'bonus', 'milestone']) {
      const expectedTitles = expectedByCategory[category].map(entry => entry.title);
      const categoryTitles = results.filter(result => result.category === category).map(result => result.title);
      assert.ok(
        categoryTitles.length >= expectedTitles.length,
        `${label}: campaign needs at least one full ${category} bag`
      );
      assertNoConsecutiveRepeats(categoryTitles, `${label}: ${category} draws`);
      const firstBag = categoryTitles.slice(0, expectedTitles.length);
      assert.equal(
        new Set(firstBag).size,
        expectedTitles.length,
        `${label}: first ${expectedTitles.length} ${category} wins must use every entry once before any repeat`
      );
      assert.deepEqual(
        [...firstBag].sort(),
        [...expectedTitles].sort(),
        `${label}: first ${category} bag should be exactly the hardcoded ${category} pool`
      );
    }

    // 5) General-only subsequence: still no repeat within any 12 general wins.
    const generalTitles = results.filter(result => result.category === 'general').map(result => result.title);
    assert.ok(generalTitles.length >= 24, `${label}: expected many general wins, got ${generalTitles.length}`);
    assertNoRepeatWithinWindow(generalTitles, 12, `${label}: general-only subsequence`);
  }
});

// ── 6) Category priorities ───────────────────────────────────────────────────

test('category priority: level 1 always routes to the tutorial special, even with bonus words or milestone flags', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0x101));
  const summaries = [
    { level: 1 },
    { level: 1, bonusWordsFound: 3 },
    { level: 1, bonus: 4 },
    { level: 1, isMilestone: true },
    { level: 1, isChestMilestone: true, bonusWordsFound: 2 },
    { level: 1, isMilestone: true, isChestMilestone: true, bonusWordsFound: 5 }
  ];
  const results = summaries.map(summary => selector.select(summary));
  results.forEach((result, index) => {
    assert.equal(
      result.category,
      'tutorial',
      `level-1 summary #${index + 1} should route to tutorial, got ${result.category}`
    );
  });
  assertPraiseResults(results, [EXPECTED_SPECIAL.tutorial], 'tutorial', 'level-1 tutorial priority');
  assert.deepEqual(
    titlesOf(results),
    summaries.map(() => EXPECTED_SPECIAL.tutorial.title),
    'every level-1 win should return the hardcoded tutorial title'
  );
  results.forEach((result, index) => {
    assert.equal(result.sub, EXPECTED_SPECIAL.tutorial.sub, `level-1 summary #${index + 1} returned the wrong tutorial sub`);
  });
});

test('category priority: milestone outranks bonus, and bonus outranks general', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0x202));

  // isMilestone (or isChestMilestone) wins the day, even at ordinary levels and even with bonus words.
  const milestoneSummaries = [
    { level: 2, isMilestone: true },
    { level: 3, bonusWordsFound: 3, isMilestone: true },
    { level: 8, isMilestone: true, bonusWordsFound: 1 },
    { level: 9, isMilestone: true },
    { level: 11, isMilestone: true, bonusWordsFound: 2 },
    { level: 6, isChestMilestone: true, bonusWordsFound: 2 }
  ];
  const milestoneResults = milestoneSummaries.map(summary => selector.select(summary));
  milestoneResults.forEach((result, index) => {
    assert.equal(result.category, 'milestone', `milestone summary #${index + 1} should route to milestone`);
  });
  assertPraiseResults(milestoneResults, EXPECTED_MILESTONE, 'milestone', 'milestone priority');

  // Beyond level 1 and non-major levels, any bonus word wins routes to the bonus pool.
  const bonusSummaries = [
    { level: 2, bonusWordsFound: 1 },
    { level: 3, bonusWordsFound: 3 },
    { level: 4, bonus: 2 },
    { level: 6, bonusWordsFound: 1, isMilestone: false },
    { level: 8, bonus: 4, isMilestone: false, isChestMilestone: false }
  ];
  const bonusResults = bonusSummaries.map(summary => selector.select(summary));
  bonusResults.forEach((result, index) => {
    assert.equal(result.category, 'bonus', `bonus summary #${index + 1} should route to bonus`);
  });
  assertPraiseResults(bonusResults, EXPECTED_BONUS, 'bonus', 'bonus priority');

  // No bonus words, not level 1, no milestone flag -> general.
  const generalSummaries = [
    { level: 2 },
    { level: 3, bonusWordsFound: 0 },
    { level: 4, bonus: 0 },
    { level: 5, bonusWordsFound: 0, isMilestone: false },
    { level: 6, isMilestone: false, isChestMilestone: false },
    { level: 8, bonusWordsFound: 0 },
    { level: 9, bonus: 0, isMilestone: false },
    { level: 11, isChestMilestone: false, isMilestone: false }
  ];
  const generalResults = generalSummaries.map(summary => selector.select(summary));
  generalResults.forEach((result, index) => {
    assert.equal(result.category, 'general', `general summary #${index + 1} should route to general`);
  });
  assertPraiseResults(generalResults, EXPECTED_GENERAL, 'general', 'general fallback');
});

test('category priority: major milestones 10/20/30/40 route to milestones even without isMilestone or bonus words', () => {
  const levels = [10, 20, 30, 40];
  const variants = [
    ['no isMilestone flag, no bonus words', level => ({ level, bonusWordsFound: 0 })],
    ['isMilestone explicitly false', level => ({ level, isMilestone: false, bonusWordsFound: 0 })],
    ['bonus words present alongside the major level', level => ({ level, isMilestone: false, bonusWordsFound: 3 })]
  ];

  for (const [description, buildSummary] of variants) {
    const selector = VictoryCopy.createSelector(mulberry32(0x303));
    const results = levels.map(level => selector.select(buildSummary(level)));
    results.forEach((result, index) => {
      assert.equal(
        result.category,
        'milestone',
        `level ${levels[index]} (${description}) should route to milestone, got ${result.category}`
      );
    });
    assertPraiseResults(results, EXPECTED_MILESTONE, 'milestone', `major milestones (${description})`);
  }
});

test('category priority: non-major levels are not mistaken for major milestones', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0x404));
  const levels = [2, 8, 9, 11, 18, 19, 21, 29, 31, 39, 41, 49, 51];
  const results = levels.map(level => selector.select({ level, bonusWordsFound: 0, isMilestone: false }));
  results.forEach((result, index) => {
    assert.equal(
      result.category,
      'general',
      `level ${levels[index]} without a milestone flag should be general, got ${result.category}`
    );
  });
  assertPraiseResults(results, EXPECTED_GENERAL, 'general', 'non-major levels');
});

// ── 7) Shuffle-bag coverage and mood-chip rotation ───────────────────────────

test('GENERAL_POOL shuffle-bag uses every one of the 16 entries once per bag before any repeat', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0x600D));
  const BAGS = 5;
  const results = [];
  for (let i = 0; i < EXPECTED_GENERAL.length * BAGS; i += 1) {
    results.push(selector.select({ level: 2 + (i % 7), bonusWordsFound: 0, isMilestone: false }));
  }
  const label = 'general shuffle-bag';
  assertPraiseResults(results, EXPECTED_GENERAL, 'general', label);
  const titles = titlesOf(results);
  assertNoConsecutiveRepeats(titles, `${label}: praise titles`);

  const expectedTitles = EXPECTED_GENERAL.map(entry => entry.title);
  for (let bag = 0; bag < BAGS; bag += 1) {
    const block = titles.slice(bag * 16, (bag + 1) * 16);
    assert.equal(new Set(block).size, 16, `${label}: bag #${bag + 1} must contain 16 distinct titles`);
    assert.deepEqual(
      [...block].sort(),
      [...expectedTitles].sort(),
      `${label}: bag #${bag + 1} must be exactly the hardcoded 16-entry general pool`
    );
    if (bag > 0) {
      const previousLast = titles[bag * 16 - 1];
      assert.notEqual(block[0], previousLast, `${label}: bag #${bag + 1} must not open with the previous bag's last entry`);
    }
  }
});

test('BONUS_POOL shuffle-bag uses every one of the 6 entries once per bag before any repeat', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0xB0A5));
  const BAGS = 6;
  const results = [];
  for (let i = 0; i < EXPECTED_BONUS.length * BAGS; i += 1) {
    results.push(selector.select({ level: 2 + (i % 7), bonusWordsFound: 2 }));
  }
  const label = 'bonus shuffle-bag';
  assertPraiseResults(results, EXPECTED_BONUS, 'bonus', label);
  const titles = titlesOf(results);
  assertNoConsecutiveRepeats(titles, `${label}: praise titles`);

  const expectedTitles = EXPECTED_BONUS.map(entry => entry.title);
  for (let bag = 0; bag < BAGS; bag += 1) {
    const block = titles.slice(bag * 6, (bag + 1) * 6);
    assert.equal(new Set(block).size, 6, `${label}: bag #${bag + 1} must contain 6 distinct titles`);
    assert.deepEqual(
      [...block].sort(),
      [...expectedTitles].sort(),
      `${label}: bag #${bag + 1} must be exactly the hardcoded 6-entry bonus pool`
    );
    if (bag > 0) {
      const previousLast = titles[bag * 6 - 1];
      assert.notEqual(block[0], previousLast, `${label}: bag #${bag + 1} must not open with the previous bag's last entry`);
    }
  }
});

test('MILESTONE_POOL shuffle-bag uses every one of the 6 entries once per bag before any repeat', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0x3011));
  const BAGS = 6;
  const results = [];
  for (let i = 0; i < EXPECTED_MILESTONE.length * BAGS; i += 1) {
    // Chest-milestone flag at ordinary levels, so the major-milestone path is not needed here.
    results.push(selector.select({ level: 2 + (i % 7), isMilestone: true, bonusWordsFound: 0 }));
  }
  const label = 'milestone shuffle-bag';
  assertPraiseResults(results, EXPECTED_MILESTONE, 'milestone', label);
  const titles = titlesOf(results);
  assertNoConsecutiveRepeats(titles, `${label}: praise titles`);

  const expectedTitles = EXPECTED_MILESTONE.map(entry => entry.title);
  for (let bag = 0; bag < BAGS; bag += 1) {
    const block = titles.slice(bag * 6, (bag + 1) * 6);
    assert.equal(new Set(block).size, 6, `${label}: bag #${bag + 1} must contain 6 distinct titles`);
    assert.deepEqual(
      [...block].sort(),
      [...expectedTitles].sort(),
      `${label}: bag #${bag + 1} must be exactly the hardcoded 6-entry milestone pool`
    );
    if (bag > 0) {
      const previousLast = titles[bag * 6 - 1];
      assert.notEqual(block[0], previousLast, `${label}: bag #${bag + 1} must not open with the previous bag's last entry`);
    }
  }
});

test('mood chips cycle through all 6 handcrafted chips per bag without immediate repeats', () => {
  const DRAWS = 300; // 50 full bags of 6
  for (const seed of [17, 0xBEEF, 0x2026]) {
    const selector = VictoryCopy.createSelector(mulberry32(seed));
    const chips = [];
    for (let i = 0; i < DRAWS; i += 1) {
      chips.push(selector.select({ level: 2 + (i % 7), bonusWordsFound: 0 }).chip);
    }
    const label = `mood chips (seed ${seed}, ${DRAWS} wins)`;
    assert.equal(chips.length, DRAWS);
    for (const chip of chips) {
      assert.ok(EXPECTED_MOOD_CHIPS.includes(chip), `${label}: unexpected chip ${JSON.stringify(chip)}`);
    }
    assertNoConsecutiveRepeats(chips, label);
    for (let start = 0; start + 6 <= chips.length; start += 6) {
      const block = chips.slice(start, start + 6);
      assert.equal(
        new Set(block).size,
        6,
        `${label}: draws ${start + 1}..${start + 6} should be a full bag of six distinct chips, got ${JSON.stringify(block)}`
      );
      assert.deepEqual(
        [...block].sort(),
        [...EXPECTED_MOOD_CHIPS].sort(),
        `${label}: draws ${start + 1}..${start + 6} should be exactly the six hardcoded mood chips`
      );
    }
  }
});

// ── 8) Daily special and seeded-RNG isolation ────────────────────────────────

test('selectDaily returns category daily with the handcrafted daily special verbatim', () => {
  const selector = VictoryCopy.createSelector(mulberry32(0x505));
  const result = selector.selectDaily();
  assert.equal(result.category, 'daily');
  assert.equal(result.title, EXPECTED_SPECIAL.daily.title);
  assert.equal(result.sub, EXPECTED_SPECIAL.daily.sub);
});

test('a seeded selector is deterministic and never falls back to Math.random', () => {
  const originalRandom = Math.random;
  Math.random = () => {
    throw new Error('Math.random must not be called when a seeded RNG is supplied');
  };
  try {
    const first = VictoryCopy.createSelector(mulberry32(0xD1CE));
    const second = VictoryCopy.createSelector(mulberry32(0xD1CE));
    const other = VictoryCopy.createSelector(mulberry32(0xD1CF));
    const draws = [
      selector => selector.select({ level: 3, bonusWordsFound: 0 }),
      selector => selector.select({ level: 2, bonusWordsFound: 2 }),
      selector => selector.select({ level: 21 }),
      selector => selector.select({ level: 1 }),
      selector => selector.select({ level: 10, bonusWordsFound: 0 }),
      selector => selector.select({ level: 7, isMilestone: true, bonusWordsFound: 1 }),
      selector => selector.select({ level: 4, bonusWordsFound: 0 }),
      selector => selector.select({ level: 12, bonusWordsFound: 3 })
    ];
    const runA = draws.map(draw => draw(first));
    const runB = draws.map(draw => draw(second));
    const runOther = draws.map(draw => draw(other));
    assert.deepEqual(runA, runB, 'the same seed must reproduce the exact same sequence of results');
    assert.notDeepEqual(runA, runOther, 'different seeds should produce a different sequence');
    runA.forEach((result, index) => {
      assert.equal(result.category, runB[index].category);
      assert.equal(result.title, runB[index].title);
      assert.equal(result.sub, runB[index].sub);
      assert.equal(result.chip, runB[index].chip);
    });
    // A daily result is fixed data, not random.
    assert.equal(first.selectDaily().title, EXPECTED_SPECIAL.daily.title);
    assert.equal(first.selectDaily().sub, EXPECTED_SPECIAL.daily.sub);
  } finally {
    Math.random = originalRandom;
  }
});
