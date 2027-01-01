/* ============================================================================
 *  js/state.js — constants, seeded PRNG, 100-level generator, state, storage
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: Persian digit/letter helpers · word-list ingestion · level plan ·
 *  seeded PRNG + guaranteed-solvable board generator · `state` · localStorage
 *  save/load (`charkhvazheh_cache` + legacy key) · tile factory.
 * ==========================================================================*/

/********************************************************************
 * ۱. ابزار ارقام فارسی و نرمال‌سازی حروف
 ********************************************************************/
const PERSIAN_DIGITS = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];
function toPersianNum(n) {
  return String(Math.floor(n)).replace(/\d/g, d => PERSIAN_DIGITS[d]);
}

function normalizeWord(str) {
  return str
    .trim()
    .replace(/آ/g, 'ا')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/\u200c/g, '');
}

// کلید تقویم محلی (YYYY-MM-DD): مبنای سقف‌های «روزانه» (جیره‌ی اشتراک، ویدیوی جایزه)
// همیشه از Date.now() خوانده می‌شود تا همه‌ی فراخوان‌ها یک ساعت را ببینند.
// شمارنده‌ی کمک ویدیویی مرحله: نامنفی و بریده‌شده در سقف مرحله (MAX_STAGE_REWARDED_ADS)
function normalizeStageRewardedAds(value) {
  const n = Math.floor(Number(value) || 0);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_STAGE_REWARDED_ADS, n) : 0;
}

function localDayKey(date) {
  const d = date == null ? new Date(Date.now()) : (date instanceof Date ? date : new Date(date));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}


// وزن حروف فارسی برای تولید هوشمند و بدون بن‌بست
const LETTER_WEIGHTS = [
  { char: 'ا', weight: 16 },
  { char: 'ر', weight: 13 },
  { char: 'ن', weight: 12 },
  { char: 'و', weight: 12 },
  { char: 'ی', weight: 12 },
  { char: 'م', weight: 11 },
  { char: 'د', weight: 11 },
  { char: 'س', weight: 10 },
  { char: 'ب', weight: 10 },
  { char: 'ت', weight: 10 },
  { char: 'ه', weight: 10 },
  { char: 'ک', weight: 9 },
  { char: 'ل', weight: 9 },
  { char: 'ش', weight: 8 },
  { char: 'پ', weight: 7 },
  { char: 'گ', weight: 7 },
  { char: 'ز', weight: 7 },
  { char: 'خ', weight: 6 },
  { char: 'ف', weight: 6 },
  { char: 'ق', weight: 6 },
  { char: 'ع', weight: 5 },
  { char: 'ج', weight: 5 },
  { char: 'چ', weight: 5 },
  { char: 'ح', weight: 5 },
  { char: 'ط', weight: 3 },
  { char: 'ص', weight: 3 },
  { char: 'غ', weight: 2 },
  { char: 'ض', weight: 1.5 },
  { char: 'ظ', weight: 1.2 },
  { char: 'ذ', weight: 1.2 },
  { char: 'ث', weight: 1.0 },
  { char: 'ژ', weight: 1.0 }
];
const VOWEL_CONNECTORS = new Set(['ا', 'و', 'ی', 'ه', 'ر', 'ن']);

// حوضچه‌ی تمیزِ حروف پرکننده‌ی روزمره و حروف نادر/پرهزینه‌ای که هرگز نباید
// به‌عنوان کاشی پرکننده‌ی تصادفی بیایند (مگر اینکه در واژه‌ی هدف همین مرحله باشند)
const CLEAN_FILLER_POOL = ['ا', 'ن', 'ر', 'د', 'م', 'س', 'ت', 'ب', 'ک', 'ی', 'و', 'ه', 'ل'];
const RARE_FILLER_LETTERS = ['ث', 'ذ', 'ض', 'ظ', 'ط', 'غ', 'ق', 'ص', 'ح', 'ع', 'پ', 'چ', 'ژ'];


/********************************************************************
 * ۴. طرح مرحله، مولد قطعی (Seeded) و حافظه‌ی محلی
 ********************************************************************/
const CACHE_KEY = 'charkhvazheh_cache';
const LEGACY_KEY = 'charkh_vazheh_save_v1';
const PIGGY_CAPACITY = 8;
const PIGGY_COIN_VALUE = 10;
const CHEST_REWARD = 75;
const MILESTONE_STAGE_REWARD = 50;
const RECENT_TARGET_WORDS_CAP = 45;  // ~۱۵ مرحله × ۳ واژه هدف، سرد شدن چرخان
const REWARDED_AD_COINS = 50;        // جایزه‌ی هر ویدیوی کامل‌شده (js/economy.js)
const REWARDED_AD_DAILY_CAP = 3;     // سقف ویدیوی جایزه‌دار در هر روزِ تقویم محلی
const MAX_STAGE_REWARDED_ADS = 2;    // سقف کمک ویدیویی رایگان (قرص «تماشا») در هر مرحله
const LEVEL_SEED_PREFIX = 'charkhvazheh:v2';

// ۴.۱ — طرح مرحله: شبکه‌ی مستطیلی، طول واژه‌های هدف و بازه‌ی لغزش برهم‌زدن
//   منحنی ۱۰۰ مرحله‌ای: ۲×۳ → ۳×۳ → ۳×۴ → ۴×۴ (از ۶۰) → ۴×۵ → ۵×۵
//   · هر اندازه‌ی تازه با یک مرحله‌ی نفس‌گیر (واژه یا لغزش کمتر) آغاز می‌شود.
//   · هر ردیف: [آخرین مرحله‌ی بازه، rows، cols، طول واژه‌ها، minShifts، maxShifts]
const LEVEL_CURVE = [
  [1,   2, 3, '33',    1, 1],   // آموزش تعاملی: تخته‌ی دست‌ساز (LEVEL_ONE_LESSON)
  [8,   2, 3, '3333',  1, 1],   // فصل ۱ (L2–L8): ۲×۳ با موج‌های آرام ۲/۲/۲/۲/۳/۲/۳ واژه
  [20,  3, 3, '3333',  1, 1],   // فصل ۱ (L9–L20): ۳×۳ با آهنگ ۲..۴ واژه و نفس‌گیرهای برنامه‌ریزی‌شده
  [25,  3, 3, '333',   1, 1],   // فصل ۲ (L21–L25): ۳×۳، فقط ۳ حرفی، ۱۰۰٪ سطح ۱ (نفس‌گیر بعد از پایان فصل ۱)
  [28,  3, 4, '3334',  1, 1],   // فصل ۲ (L26–L28): ورود نرم ۳×۴، هنوز ۱۰۰٪ سطح ۱؛ نخستین واژه‌ی ۴ حرفی در L28
  [29,  3, 3, '333',   1, 1],   // فصل ۲ (L29): نفس‌گیر سریع ۳×۳
  [30,  3, 4, '3334',  1, 1],   // فصل ۲ (L30): نقطه‌عطف ۳×۴، ۱۰۰٪ سطح ۱
  [33,  3, 4, '3334',  1, 2],   // فصل ۲ (L31–L33): پنجره‌ی لغزش ۱–۲
  [34,  3, 3, '333',   1, 2],   // فصل ۲ (L34): نفس‌گیر برق‌آسای ۳×۳
  [50,  3, 4, '3334',  1, 2],   // فصل ۲ (L35–L50): ۳×۴ با سقف ۱–۲ واژه‌ی سطح ۲ (هیچ ۶ واژه‌ای)
  [52,  3, 4, '444',   2, 2],
  [59,  3, 4, '3344',  2, 2],
  [61,  4, 4, '334',   1, 1],   // آغاز ۴×۴
  [65,  4, 4, '344',   1, 2],
  [69,  4, 4, '444',   2, 2],
  [74,  4, 4, '3344',  2, 2],
  [78,  4, 4, '3444',  2, 2],
  [79,  4, 4, '4444',  2, 2],
  [80,  4, 4, '4444',  2, 3],
  [81,  4, 5, '345',   1, 1],   // آغاز ۴×۵ و نخستین واژه‌ی ۵ حرفی
  [83,  4, 5, '345',   1, 2],
  [86,  4, 5, '445',   1, 2],
  [89,  4, 5, '3445',  2, 2],
  [92,  4, 5, '4454',  2, 2],
  [94,  5, 5, '3454',  1, 2],   // آغاز ۵×۵
  [96,  5, 5, '4454',  2, 2],
  [98,  5, 5, '4545',  2, 3],
  [99,  5, 5, '44545', 2, 3],
  [100, 5, 5, '44545', 3, 3]
];

// پس از مرحله‌ی ۱۰۰: چرخه‌ی متعادل ۴×۵ و ۵×۵ (هرگز تخته‌ی صددرصد پر از هدف)
const ENDLESS_CURVE = [
  [4, 5, '3445',  2, 2],
  [5, 5, '4454',  2, 2],
  [4, 5, '4454',  2, 3],
  [5, 5, '4545',  2, 3],
  [4, 5, '4445',  2, 3],
  [5, 5, '44545', 2, 3]
];

// ۴.۱الف — مرحله‌ی ۱: تخته‌ی دست‌ساز آموزشی (ماتریس‌ها به ترتیب ستون کد: ۰ = چپِ دیداری)
//   شروع:  ردیف بالا «م و ف»، ردیف پایین «ی ل ز» (خوانش راست‌به‌چپ)
//   گام ۱: ستون چپ عمودی ⇒ «موز» بالا؛ ردیف پایین «ی ل ف» می‌شود.
//          قاعده‌ی «تخته‌ی ثابت»: کاشی‌ها هرگز حذف/جایگزین نمی‌شوند؛ «موز» روی تخته می‌ماند.
//   گام ۲: همان ردیف پایین یک خانه به چپ ⇒ «فیل» (بدون هیچ کاشی تازه‌ای)
const LEVEL_ONE_LESSON = {
  targets: ['موز', 'فیل'],
  start: [['ف', 'و', 'م'], ['ز', 'ل', 'ی']],
  // تخته‌ی ثابت پس از گام ۱ (لغزش ستون چپ به بالا): ردیف بالا «م و ز» و ردیف پایین «ف ل ی»
  afterFirst: [['ز', 'و', 'م'], ['ف', 'ل', 'ی']],
  // وارونِ این دو لغزش (به ترتیب معکوس) تخته را حل می‌کند
  moves: [{ axis: 'ROW', index: 1, steps: 1 }, { axis: 'COL', index: 0, steps: 1 }]
};

function levelOneCells(matrix) {
  const targetLetters = new Set(LEVEL_ONE_LESSON.targets.join(''));
  return matrix.map(row => row.map(letter => ({ letter, isTarget: targetLetters.has(letter) })));
}

// Chapter 1 (L2–L20) ultra-slow word-count waves: L2–L8 on 2×3, L9–L20 on 3×3.
// Chapter 2 (L21–L50) exact per-stage lengths: ultra-slow wave-paced 3×3 → 3×4
// with breathers at L29/L34/L42/L49, zero 6-word or 5-letter spikes.
const CHAPTER1_STAGE_WORD_COUNTS = Object.freeze({
  2: 2, 3: 2, 4: 2, 5: 2, 6: 3, 7: 2, 8: 3,
  9: 2, 10: 3, 11: 3, 12: 3, 13: 2, 14: 3, 15: 3,
  16: 4, 17: 3, 18: 4, 19: 3, 20: 4
});

// Chapter 2 (L21–L50): ordered short-to-long length lists per stage so 3-letter
// words always occupy the planted slots first whenever a stage mixes lengths.
const CHAPTER2_STAGE_LENGTHS = Object.freeze({
  21: Object.freeze([3, 3, 3]),
  22: Object.freeze([3, 3, 3, 3]),
  23: Object.freeze([3, 3, 3]),
  24: Object.freeze([3, 3, 3, 3]),
  25: Object.freeze([3, 3, 3, 3]),
  26: Object.freeze([3, 3, 3]),
  27: Object.freeze([3, 3, 3, 3]),
  28: Object.freeze([3, 3, 4]),
  29: Object.freeze([3, 3, 3]),
  30: Object.freeze([3, 3, 3, 4]),
  31: Object.freeze([3, 3, 3, 4]),
  32: Object.freeze([3, 3, 4, 4]),
  33: Object.freeze([3, 4, 4]),
  34: Object.freeze([3, 3, 3]),
  35: Object.freeze([3, 3, 4, 4]),
  36: Object.freeze([3, 3, 3, 4]),
  37: Object.freeze([3, 3, 4, 4]),
  38: Object.freeze([3, 4, 4]),
  39: Object.freeze([3, 3, 3, 3, 4]),
  40: Object.freeze([3, 3, 4, 4]),
  41: Object.freeze([3, 4, 4, 4]),
  42: Object.freeze([3, 3, 4]),
  43: Object.freeze([3, 3, 3, 4, 4]),
  44: Object.freeze([3, 3, 4, 4]),
  45: Object.freeze([3, 3, 3, 4, 4]),
  46: Object.freeze([3, 4, 4, 4]),
  47: Object.freeze([3, 3, 4, 4, 4]),
  48: Object.freeze([4, 4, 4, 4]),
  49: Object.freeze([3, 3, 4, 4]),
  50: Object.freeze([3, 4, 4, 4, 4])
});

// Chapter 3 (L51–L100) ultra-slow, wave-paced plans. Kept as an immutable
// per-stage table so custom layouts/tests can never be mistaken for the
// standard campaign plan. L1–L50 and L101–L200 remain on their existing paths.
const CHAPTER3_STAGE_PLANS = (function buildChapter3Plans() {
  const raw = {
    51:  [3, 4, [3, 3, 4, 4], 1, 2],
    52:  [3, 4, [3, 3, 4, 4, 4], 1, 2],
    53:  [3, 4, [3, 4, 4, 4, 4], 1, 2],
    54:  [3, 4, [3, 4, 4, 4], 1, 2],
    55:  [3, 4, [3, 4, 4, 4, 4], 1, 2],
    56:  [3, 4, [3, 3, 3, 4, 4, 4], 1, 2],
    57:  [3, 4, [3, 3, 4, 4, 4], 1, 2],
    58:  [3, 4, [3, 3, 4, 4, 4, 4], 1, 2],
    59:  [3, 4, [4, 4, 4, 4, 4], 1, 2],
    60:  [4, 4, [3, 3, 4, 4], 1, 1],
    61:  [4, 4, [3, 3, 4, 4, 4], 1, 2],
    62:  [4, 4, [3, 4, 4, 4, 4], 1, 2],
    63:  [3, 4, [3, 3, 4, 4], 1, 2],
    64:  [4, 4, [3, 4, 4, 4, 4], 1, 2],
    65:  [4, 4, [3, 3, 4, 4, 4, 4], 1, 2],
    66:  [4, 4, [3, 4, 4, 4, 4], 1, 2],
    67:  [4, 4, [3, 4, 4, 4, 4, 4], 1, 2],
    68:  [4, 4, [4, 4, 4, 4, 4], 1, 2],
    69:  [3, 4, [3, 4, 4, 4], 1, 2],
    70:  [4, 4, [3, 4, 4, 4, 4, 4], 1, 2],
    71:  [4, 4, [3, 4, 4, 4, 4], 1, 2],
    72:  [4, 4, [4, 4, 4, 4, 4, 4], 1, 2],
    73:  [4, 4, [3, 3, 4, 4, 4], 1, 2],
    74:  [4, 4, [3, 4, 4, 4, 4, 4], 1, 2],
    75:  [4, 5, [3, 3, 4, 4, 4], 1, 1],
    76:  [4, 5, [3, 4, 4, 4, 4], 1, 2],
    77:  [4, 5, [3, 4, 4, 5], 1, 1],
    78:  [4, 4, [3, 3, 4, 4, 4], 1, 2],
    79:  [4, 5, [3, 3, 4, 4, 5], 1, 2],
    80:  [4, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    81:  [4, 5, [3, 4, 4, 4, 5], 1, 2],
    82:  [4, 5, [3, 4, 4, 5, 5], 1, 2],
    83:  [4, 4, [3, 4, 4, 4, 4], 1, 2],
    84:  [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    85:  [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    86:  [4, 5, [4, 4, 4, 4, 5], 2, 2],
    87:  [4, 5, [3, 3, 3, 4, 4, 4, 5], 2, 2],
    88:  [4, 5, [3, 4, 4, 4, 5], 2, 2],
    89:  [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    90:  [4, 5, [4, 4, 4, 4, 5, 5], 1, 2],
    91:  [4, 5, [3, 4, 4, 5, 5], 1, 2],
    92:  [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    93:  [5, 5, [3, 4, 4, 4, 5], 1, 2],
    94:  [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    95:  [5, 5, [4, 4, 4, 4, 5, 5], 1, 2],
    96:  [4, 5, [3, 4, 4, 4, 5], 1, 2],
    97:  [5, 5, [3, 4, 4, 5, 5, 5], 2, 2],
    98:  [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    99:  [5, 5, [3, 4, 4, 4, 5], 1, 2],
    100: [5, 5, [3, 4, 4, 4, 5, 5, 5], 2, 2]
  };
  const out = {};
  Object.keys(raw).forEach(key => {
    const row = raw[key];
    out[Number(key)] = Object.freeze({
      rows: row[0], cols: row[1], lengths: Object.freeze(row[2].slice()),
      minShifts: row[3], maxShifts: row[4]
    });
  });
  return Object.freeze(out);
})();

// Chapter 4 (L101–L150) ultra-slow 4-wave plans. Immutable per-stage table so
// custom layouts/tests can never be mistaken for the standard campaign plan.
// L1–L100 and L151–L200 remain on their existing paths (the ENDLESS_CURVE
// anchor at (lv - 101) % 6 stays untouched for L151+).
const CHAPTER4_STAGE_PLANS = (function buildChapter4Plans() {
  const raw = {
    // Wave 1 (L101–L110): gentle re-entry, shifts 1–2.
    101: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    102: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    103: [4, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    104: [5, 5, [3, 4, 4, 4, 5], 1, 2],
    105: [4, 5, [3, 3, 4, 4, 4], 1, 2],
    106: [5, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    107: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    108: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    109: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    110: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    // Wave 2 (L111–L120): smooth consolidation, L120 first 7-word climax (2–2).
    111: [4, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    112: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    113: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    114: [5, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    115: [5, 5, [4, 4, 4, 4, 5, 5], 1, 2],
    116: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    117: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    118: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    119: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    120: [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    // Wave 3 (L121–L135): confident rhythm, cushioned 7w peaks at L125/130/134.
    121: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    122: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    123: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    124: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    125: [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    126: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    127: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    128: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    129: [5, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    130: [4, 5, [3, 3, 3, 4, 4, 4, 5], 2, 2],
    131: [5, 5, [3, 4, 4, 4, 5], 1, 2],
    132: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    133: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    134: [5, 5, [3, 3, 4, 4, 5, 5, 5], 2, 2],
    135: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    // Wave 4 (L136–L150): rich maturation and grand L150 finale (2–2).
    136: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    137: [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    138: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    139: [5, 5, [4, 4, 4, 4, 5, 5], 1, 2],
    140: [5, 5, [3, 3, 4, 4, 5, 5, 5], 2, 2],
    141: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    142: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    143: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    144: [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    145: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    146: [5, 5, [3, 3, 4, 4, 5, 5, 5], 2, 2],
    147: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    148: [5, 5, [4, 4, 4, 5, 5, 5], 2, 2],
    149: [5, 5, [3, 3, 4, 4, 5], 1, 2],
    150: [5, 5, [3, 4, 4, 4, 5, 5, 5], 2, 2]
  };
  const out = {};
  Object.keys(raw).forEach(key => {
    const row = raw[key];
    out[Number(key)] = Object.freeze({
      rows: row[0], cols: row[1], lengths: Object.freeze(row[2].slice()),
      minShifts: row[3], maxShifts: row[4]
    });
  });
  return Object.freeze(out);
})();

// Chapter 5 (L151–L200) Grand Finale 4-wave plans + permanent Endless protection
// (L201+). Immutable per-stage table so custom layouts/tests can never be
// mistaken for the standard campaign plan. L1–L150 remain on their existing
// paths; ENDLESS_CURVE[(lv - 101) % 6] stays byte-identical for L201+.
const CHAPTER5_STAGE_PLANS = (function buildChapter5Plans() {
  const raw = {
    // Wave 1 (L151–L165): gentle re-entry after L150 finale, shifts 1–2.
    151: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    152: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    153: [4, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    154: [5, 5, [3, 4, 4, 4, 5], 1, 2],
    155: [4, 5, [3, 3, 4, 4, 4], 1, 2],
    156: [5, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    157: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    158: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    159: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    160: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    161: [4, 5, [3, 3, 4, 4, 4, 5], 1, 2],
    162: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    163: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    164: [5, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    165: [5, 5, [4, 4, 4, 4, 5, 5], 1, 2],
    // Wave 2 (L166–L180): consolidation + first Phase-5 7w climax at L180 (2–2).
    166: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    167: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    168: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    169: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    170: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    171: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    172: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    173: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    174: [5, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    175: [5, 5, [4, 4, 4, 4, 5, 5], 1, 2],
    176: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    177: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    178: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    179: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    180: [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    // Wave 3 (L181–L195): confident rhythm, cushioned 7w peaks L185/190/195 (2–2).
    181: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    182: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    183: [5, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    184: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    185: [5, 5, [3, 3, 4, 4, 4, 5, 5], 2, 2],
    186: [4, 5, [3, 3, 4, 4, 5], 1, 2],
    187: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    188: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    189: [5, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    190: [4, 5, [3, 3, 3, 4, 4, 4, 5], 2, 2],
    191: [5, 5, [3, 4, 4, 4, 5], 1, 2],
    192: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    193: [4, 5, [3, 3, 4, 4, 5, 5], 1, 2],
    194: [4, 5, [3, 4, 4, 4, 5], 1, 2],
    195: [5, 5, [3, 3, 4, 4, 5, 5, 5], 2, 2],
    // Wave 4 (L196–L200): grand campaign finale ascent, peaks L198/L200 (2–2).
    196: [4, 5, [3, 4, 4, 4, 5, 5], 1, 2],
    197: [5, 5, [3, 4, 4, 5, 5, 5], 1, 2],
    198: [5, 5, [3, 3, 4, 4, 5, 5, 5], 2, 2],
    199: [5, 5, [3, 3, 4, 4, 5], 1, 2],
    200: [5, 5, [3, 4, 4, 4, 5, 5, 5], 2, 2]
  };
  const out = {};
  Object.keys(raw).forEach(key => {
    const row = raw[key];
    out[Number(key)] = Object.freeze({
      rows: row[0], cols: row[1], lengths: Object.freeze(row[2].slice()),
      minShifts: row[3], maxShifts: row[4]
    });
  });
  return Object.freeze(out);
})();

// Chapter 1 curated 53-word L2–L20 map (plus L1's موز/فیل = 55 unique concrete
// Tier-1 nouns, zero repeats). Every set is injected through the existing
// forced-targets path in buildLevelBoard, strictly gated to 2 <= lv <= 20.
// Display spelling is normalized at use time (آلو → الو).
const CURATED_EARLY_STAGE_WORDS = Object.freeze({
  2: Object.freeze(['سیب', 'سبد']),                 // same-start س
  3: Object.freeze(['تاج', 'کاج']),                 // rhyme اج
  4: Object.freeze(['چای', 'جام']),                 // theme tea-time (کیک → جام: static-board / multi-slide capacity)
  5: Object.freeze(['برف', 'برگ']),                 // same-start ب
  6: Object.freeze(['هلو', 'سوپ', 'پلو']),          // rhyme + theme لو (آلو → سوپ: static-board capacity)
  7: Object.freeze(['موش', 'گوش']),                 // breather rhyme وش
  8: Object.freeze(['مار', 'مزه', 'ماه']),          // same-start م (2×3 finale; میز → مزه: static-board capacity)
  9: Object.freeze(['شاه', 'راه']),                 // gentle 3×3 rhyme اه
  10: Object.freeze(['قند', 'نمک', 'دیگ']),         // theme kitchen
  11: Object.freeze(['چوب', 'چتر', 'چمن']),         // same-start چ
  12: Object.freeze(['ابر', 'باد', 'رود']),         // theme nature
  13: Object.freeze(['توت', 'توپ']),                // breather same-start ت
  14: Object.freeze(['خرس', 'گرگ', 'ببر']),         // theme animals
  15: Object.freeze(['باغ', 'بره', 'برج']),         // milestone same-start ب
  16: Object.freeze(['کوه', 'کفش', 'کمد', 'کدو']),  // first 4-word all-ک family (کیف → کوه: static-board capacity)
  17: Object.freeze(['پتو', 'پدر', 'پسر']),         // breather same-start پ
  18: Object.freeze(['سکه', 'سطل', 'شهر', 'شکر']),  // dual pairs س + ش (شال → شهر: static-board capacity)
  19: Object.freeze(['سنگ', 'رنگ', 'زنگ']),         // breather rhyme نگ
  20: Object.freeze(['شیر', 'شمع', 'چرخ', 'چشم'])   // finale dual pairs ش + چ
});
const CURATED_EARLY_STAGE_WORDS_NORMALIZED = Object.freeze(
  Object.keys(CURATED_EARLY_STAGE_WORDS).reduce((acc, key) => {
    acc[Number(key)] = CURATED_EARLY_STAGE_WORDS[key].map(word => normalizeWord(word));
    return acc;
  }, {})
);

function getLevelPlan(levelNum) {
  const lv = Math.max(1, Math.floor(levelNum));
  const chapter3 = CHAPTER3_STAGE_PLANS[lv];
  if (chapter3) {
    return {
      rows: chapter3.rows, cols: chapter3.cols, gridSize: Math.max(chapter3.rows, chapter3.cols),
      lengths: chapter3.lengths.slice(), minShifts: chapter3.minShifts, maxShifts: chapter3.maxShifts
    };
  }
  const chapter4 = CHAPTER4_STAGE_PLANS[lv];
  if (chapter4) {
    return {
      rows: chapter4.rows, cols: chapter4.cols, gridSize: Math.max(chapter4.rows, chapter4.cols),
      lengths: chapter4.lengths.slice(), minShifts: chapter4.minShifts, maxShifts: chapter4.maxShifts
    };
  }
  const chapter5 = CHAPTER5_STAGE_PLANS[lv];
  if (chapter5) {
    return {
      rows: chapter5.rows, cols: chapter5.cols, gridSize: Math.max(chapter5.rows, chapter5.cols),
      lengths: chapter5.lengths.slice(), minShifts: chapter5.minShifts, maxShifts: chapter5.maxShifts
    };
  }
  const last = LEVEL_CURVE[LEVEL_CURVE.length - 1][0];
  const [rows, cols, lengths, minShifts, maxShifts] = lv <= last
    ? LEVEL_CURVE.find(row => lv <= row[0]).slice(1)
    : ENDLESS_CURVE[(lv - last - 1) % ENDLESS_CURVE.length];
  const earlyCount = CHAPTER1_STAGE_WORD_COUNTS[lv];
  const chapter2Lengths = CHAPTER2_STAGE_LENGTHS[lv];
  const targetCount = earlyCount != null
    ? earlyCount
    : chapter2Lengths
      ? chapter2Lengths.length
      : lv <= 4 ? 2 : lv <= 8 ? 3 : lv <= 24 ? 4 : lv <= 45 ? 5 : lv <= 85 ? 6 : 7;
  const targetLengths = chapter2Lengths
    ? chapter2Lengths.slice()
    : Array.from({ length: targetCount }, (_, i) => Number(lengths[i % lengths.length]));
  return { rows, cols, gridSize: Math.max(rows, cols), lengths: targetLengths, minShifts, maxShifts };
}

// ۴.۱ب — نرمال‌سازی ابعاد تخته با سازگاری کامل با gridSize قدیمی:
//   · اگر rows یا cols صریح داده شود: همان ابعاد ملاک است و gridSize = max(rows, cols)
//   · در غیر این صورت: rows = cols = gridSize (پیش‌فرض ۳)
function resolveBoardDimensions(source) {
  const src = source || {};
  const num = v => (Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.floor(Number(v)) : 0);
  const explicitR = num(src.rows);
  const explicitC = num(src.cols);
  const legacyN = num(src.gridSize) || 3;
  const rows = explicitR || legacyN;
  const cols = explicitC || legacyN;
  return { rows, cols, gridSize: Math.max(rows, cols) };
}

// ۴.۲ — پیکربندی نمایشی مرحله (واژه‌های هدف از تخته‌ی جاری خوانده می‌شوند)
function getLevelConfig(levelNum) {
  const total = state.targetWords.length;
  return {
    gridSize: gridSize,
    rows: getBoardRows(),
    cols: getBoardCols(),
    targetWords: state.targetWords,
    target: total,
    title: `مرحله ${toPersianNum(levelNum)}: ساخت ${toPersianNum(total)} واژه`,
    reward: 15 + Math.min(Math.floor(levelNum / 4), 15)
  };
}


/********************************************************************
 * ۵. وضعیت بازی، بوم و شبکه‌ی پویا (۳×۳ → ۴×۴ → ۵×۵ + مستطیلی rows×cols)
 ********************************************************************/
let gridSize = 3;
let lastSyncedGridSize = 3; // تشخیص تغییر مستقیم `gridSize = N` در کد/تست‌های قدیمی
const canvas = document.getElementById('boardCanvas');
const ctx = canvas.getContext('2d');

let state = {
  level: 1,
  coins: 150,
  diamonds: 0,
  piggyCount: 0,
  claimedChests: [],
  // فروشگاه زرّین (js/economy.js): خرید یک‌باره‌ی گنجینه‌ی آغازین
  starterPackPurchased: false,
  // موجودی «کشف حرف» رایگان (شروع تازه: ۳ کشف رایگانِ خوش‌آمد + گنجینه‌ی آغازین + جیره‌ی روزانه)
  freeReveals: 3,
  // فصل ۱: یک «چینش مجدد» رایگان در هر مرحله (با هر بار شروع تازه از نو فعال می‌شود)
  freeShuffleAvailable: true,
  // ریزآموزش یک‌باره‌ی مرحله ۲ (فقط نخستین ورود)
  l2TipSeen: false,
  // نشانگر نرمِ بی‌حرکتی (۱۶ ثانیه در L2–L20، ۲۰ ثانیه در L21–L50، ۲۴ ثانیه در L51+؛ هزینه: صفر سکه)
  idleNudge: null,
  // ویدیوی جایزه‌دار: سقف روزانه بر پایه‌ی تقویم محلی
  rewardedAdDay: '',
  rewardedAdCount: 0,
  // کمک ویدیویی قدرت‌ها: حداکثر ۲ تبلیغ جایزه‌دار در هر مرحله (قرص شناور «تماشا»)
  stageRewardedAds: 0,
  // اشتراک زرّین (VIP): لحظه‌ی پایان (ms) و روزِ آخرین جیره
  vipExpiresAt: 0,
  vipLastClaimDate: '',
  soundOn: true,
  // موسیقی متن منوی اصلی (js/music.js) — مستقل از افکت‌های صوتی
  musicOn: true,
  hapticsEnabled: true,
  boardNonce: 0,
  // آموزش تعاملی مرحله‌ی ۱ (js/tutorial.js) یک‌بار برای همیشه تمام شده است؟
  tutorialL1Done: false,
  // واژه‌های هدف مرحله و پیشرفت آن
  targetWords: [],
  foundTargets: new Set(),
  scoredSignatures: new Set(),
  // حروف راهنمای بازشده‌ی هر واژه‌ی هدف (کلید: واژه‌ی نرمال‌شده ← آرایه‌ی اندیس حروف)
  revealedClues: {},
  // آخرین واژه‌ای که «کشف حرف» روی آن اعمال شد (برای چرخش نوبتی بدون تکرار پشت‌سرهم)
  lastRevealedClueWord: null,
  // قفل یکتایی مرحله: هر واژه (بر اساس رشته‌ی نرمال‌شده) فقط یک‌بار پاداش می‌گیرد
  claimedWords: new Set(),
  // آمار مرحله جاری
  levelScore: 0,
  levelWords: 0,
  levelLongWords: 0,
  stageBonusWords: [], // واژه‌های اضافه‌ی کشف‌شده در همین مرحله (در آغاز هر مرحله صفر می‌شود)
  recentWords: [],
  // سرد شدن چرخان واژه‌های هدف (~۱۵ مرحله): جلوگیری از تکرار واژه در مراحل نزدیک
  recentTargetWords: [],
  // وضعیت تعاملی صفحه
  rows: 3,  // تعداد ردیف‌های تخته‌ی جاری
  cols: 3,  // تعداد ستون‌های تخته‌ی جاری
  grid: [], // آرایه‌ی rows × cols از آبجکت‌های کاشی
  mode: 'IDLE', // 'IDLE' | 'DRAGGING' | 'SNAPPING' | 'POPPING' | 'FALLING' | 'VICTORY_WAIT' | 'VICTORY'
  inputLocked: false, // قفل موقت ورودی فقط در حین شکستن/سقوط کاشی‌ها
  cascadeDepth: 0,    // پله‌ی فعلی آبشار زنجیره‌ای (۰ = حرکت خود بازیکن)
  drag: {
    active: false,
    startX: 0,
    startY: 0,
    row: 0,
    col: 0,
    axis: null, // 'ROW' | 'COL'
    index: -1,
    offsetPx: 0,
    lastTickStep: 0
  },
  hint: null, // { plan: [{axis,index,delta}], axis, index, dir, steps, remainingSteps, word, ... }
  particles: [],
  floatingTexts: [],
  // عکس تخته‌ی ذخیره‌شده که loadSave خوانده و loadLevelِ بعدی مصرف می‌کند (keepProgress)
  restoredStage: null,
  // تبار تخته: هدف‌های همان مرحله‌ای که loadLevel روی تخته نشانده است. تور ایمنی
  // ضد بن‌بست فقط روی تخته‌ی همین مرحله عمل می‌کند (نه تخته‌های ساختگی/روزانه).
  stageProvenance: null
};

// نام مستعار: state.activeHint همیشه همان شیء راهنمای فعال (state.hint) است؛
// هر دو نام هم‌زمان به‌روز می‌شوند تا کد قدیمی و تست‌های تازه هر دو کار کنند.
Object.defineProperty(state, 'activeHint', {
  get() { return this.hint; },
  set(value) { this.hint = value; },
  enumerable: false,
  configurable: true
});

// هم‌گام‌سازی قطبیِ ابعاد با `gridSize` و `state.grid`:
// تست‌ها/فراخوان‌های قدیمی گاهی فقط `gridSize = N` یا مستقیماً `state.grid` مربعی
// می‌گذارند؛ در برابر هر دو ابعاد تخته همیشه درست خوانده می‌شود.
function syncBoardDimensionsFromLiveState() {
  if (gridSize !== lastSyncedGridSize) {
    const n = Math.max(1, Math.floor(Number(gridSize) || 3));
    state.rows = n;
    state.cols = n;
    lastSyncedGridSize = gridSize;
    return;
  }
  const grid = state.grid;
  if (Array.isArray(grid) && grid.length > 0 && Array.isArray(grid[0]) && grid[0].length > 0) {
    const gr = grid.length;
    const gc = grid[0].length;
    if (gr !== state.rows || gc !== state.cols) {
      state.rows = gr;
      state.cols = gc;
      gridSize = Math.max(gr, gc);
      lastSyncedGridSize = gridSize;
    }
  }
}

function setBoardDimensions(rows, cols) {
  const nRows = Math.max(1, Math.floor(Number(rows) || 3));
  const nCols = Math.max(1, Math.floor(Number(cols) || nRows));
  gridSize = Math.max(nRows, nCols);
  lastSyncedGridSize = gridSize;
  state.rows = nRows;
  state.cols = nCols;
}

function getBoardRows() {
  syncBoardDimensionsFromLiveState();
  return Math.max(1, Math.floor(Number(state.rows) || gridSize || 3));
}

function getBoardCols() {
  syncBoardDimensionsFromLiveState();
  return Math.max(1, Math.floor(Number(state.cols) || gridSize || 3));
}

// ۵.۱ — تولید عدد شبه‌تصادفی قطعی (mulberry32) تا هر مرحله همیشه یکسان ساخته شود
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRng(seedStr) {
  const rng = mulberry32(hashSeed(seedStr));
  rng.int = n => Math.floor(rng() * n);
  return rng;
}

function levelSeed(levelNum, nonce) {
  return `${LEVEL_SEED_PREFIX}:${levelNum}:${nonce || 0}`;
}

function shuffleInPlace(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

// نرمال‌سازی حروف راهنمای بازشده: کلید نرمال‌شده، اندیس‌های یکتا و معتبر،
// و همیشه دست‌کم یک حرف پنهان (حداکثر word.length - 1 اندیس)
function normalizeRevealedClues(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  Object.keys(raw).forEach(key => {
    const word = normalizeWord(String(key || ''));
    if (!word) return;
    const list = Array.isArray(raw[key]) ? raw[key] : [];
    const maxReveal = Math.max(0, word.length - 1);
    const merged = new Set(out[word] || []);
    list.forEach(value => {
      const idx = Number(value);
      if (!Number.isInteger(idx) || idx < 0 || idx >= word.length) return;
      merged.add(idx);
    });
    const indices = Array.from(merged).sort((a, b) => a - b).slice(0, maxReveal);
    if (indices.length) out[word] = indices;
    else delete out[word];
  });
  return out;
}

// اندیس‌های معتبر حروف راهنمای یک واژه‌ی هدف (همیشه دست‌کم یک حرف پنهان)
function revealedClueIndices(word) {
  const key = normalizeWord(String(word || ''));
  const raw = state.revealedClues && typeof state.revealedClues === 'object'
    ? state.revealedClues[key]
    : null;
  if (!Array.isArray(raw)) return [];
  const maxReveal = Math.max(0, key.length - 1);
  const out = [];
  raw.forEach(value => {
    const idx = Number(value);
    if (!Number.isInteger(idx) || idx < 0 || idx >= key.length) return;
    if (out.indexOf(idx) !== -1) return;
    out.push(idx);
  });
  out.sort((a, b) => a - b);
  return out.slice(0, maxReveal);
}

// شماره‌ی دورِ آشکارسازی حروف راهنما برای یک واژه‌ی هدف:
// هر تپ ۱ حرف (واژه‌ی ۳ حرفی) یا حداکثر ۲ حرف (واژه‌ی ۴/۵ حرفی) روشن می‌کند،
// پس تعداد دورها = سقفِ تعداد حروف بازشده تقسیم بر حروف هر تپ.
function revealedCluePassCount(word) {
  const key = normalizeWord(String(word || ''));
  if (!key.length) return 0;
  const perTap = key.length <= 3 ? 1 : 2;
  return Math.ceil(revealedClueIndices(word).length / perTap);
}

// ۵.۲ — حافظه‌ی محلی (کش موقت تا اتصال Supabase)
function loadSave() {
  let parsed = null;

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) parsed = JSON.parse(raw);
  } catch (e) { parsed = null; }

  // مهاجرت از کلید قدیمی
  if (!parsed) {
    try {
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        const old = JSON.parse(legacy) || {};
        parsed = {
          level: old.level,
          coins: old.coins,
          piggyCount: old.piggyWords,
          soundOn: old.soundOn
        };
      }
    } catch (e) {}
  }

  if (!parsed) return;

  if (typeof parsed.level === 'number' && parsed.level >= 1) {
    state.level = Math.floor(parsed.level);
  }
  if (typeof parsed.coins === 'number' && parsed.coins >= 0) {
    state.coins = Math.floor(parsed.coins);
  }
  if (typeof parsed.diamonds === 'number' && parsed.diamonds >= 0) {
    state.diamonds = Math.floor(parsed.diamonds);
  }
  if (typeof parsed.piggyCount === 'number' && parsed.piggyCount >= 0) {
    state.piggyCount = Math.min(PIGGY_CAPACITY, Math.floor(parsed.piggyCount));
  }
  if (Array.isArray(parsed.claimedChests)) {
    state.claimedChests = [...new Set(parsed.claimedChests.filter(level =>
      Number.isInteger(level) && level >= 10 && level <= MAP_TOTAL && level % 10 === 0
    ))];
  }
  // گنجینه‌ی آغازین: کلید تازه + مهاجرتِ کلید قدیمی (starterPackClaimed)
  if (parsed.starterPackPurchased === true || parsed.starterPackClaimed === true) {
    state.starterPackPurchased = true;
  }
  if (typeof parsed.freeReveals === 'number' && parsed.freeReveals >= 0) {
    state.freeReveals = Math.floor(parsed.freeReveals);
  }
  if (typeof parsed.l2TipSeen === 'boolean') {
    state.l2TipSeen = parsed.l2TipSeen;
  }
  // شمارنده‌ی ویدیو فقط برای همان روزِ محلی معتبر است: روزِ ذخیره‌شده و شمارنده با هم
  // برمی‌گردند و اگر روز گذشته باشد، از صفر شروع می‌شود
  if (typeof parsed.rewardedAdDay === 'string') {
    state.rewardedAdDay = parsed.rewardedAdDay === localDayKey() ? parsed.rewardedAdDay : '';
  }
  if (state.rewardedAdDay && typeof parsed.rewardedAdCount === 'number' && parsed.rewardedAdCount > 0) {
    state.rewardedAdCount = Math.min(REWARDED_AD_DAILY_CAP, Math.floor(parsed.rewardedAdCount));
  }
  // شمارنده‌ی کمک ویدیویی همین مرحله: ادامه‌ی مرحله پس از بارگذاری دوباره از صفر شروع نمی‌شود
  if (typeof parsed.stageRewardedAds === 'number') {
    state.stageRewardedAds = normalizeStageRewardedAds(parsed.stageRewardedAds);
  }
  if (Number.isFinite(parsed.vipExpiresAt) && parsed.vipExpiresAt > 0) {
    state.vipExpiresAt = parsed.vipExpiresAt;
  }
  if (typeof parsed.vipLastClaimDate === 'string') {
    state.vipLastClaimDate = parsed.vipLastClaimDate;
  }
  if (typeof parsed.soundOn === 'boolean') {
    state.soundOn = parsed.soundOn;
    sound.enabled = parsed.soundOn;
  }
  // ذخیره‌های قدیمی کلید musicOn ندارند: موسیقی متن به‌طور پیش‌فرض روشن می‌ماند
  if (typeof parsed.musicOn === 'boolean') {
    state.musicOn = parsed.musicOn;
  }
  if (typeof parsed.hapticsEnabled === 'boolean') {
    state.hapticsEnabled = parsed.hapticsEnabled;
  }
  if (typeof parsed.boardNonce === 'number' && parsed.boardNonce >= 0) {
    state.boardNonce = Math.floor(parsed.boardNonce);
  }
  if (parsed.tutorialL1Done === true) {
    state.tutorialL1Done = true;
  }
  if (typeof parsed.levelScore === 'number' && parsed.levelScore >= 0) {
    state.levelScore = Math.floor(parsed.levelScore);
  }
  if (Array.isArray(parsed.foundTargets)) {
    state.foundTargets = new Set(parsed.foundTargets);
  }
  if (parsed.revealedClues && typeof parsed.revealedClues === 'object' && !Array.isArray(parsed.revealedClues)) {
    state.revealedClues = normalizeRevealedClues(parsed.revealedClues);
  }
  // واژه‌های خزانه‌ی همین مرحله: سقف مرحله با بارگذاری دوباره‌ی صفحه صفر نمی‌شود
  if (Array.isArray(parsed.stageBonusWords)) {
    state.stageBonusWords = parsed.stageBonusWords.filter(word => typeof word === 'string' && word);
  }
  // واژه‌های یکتای claim‌شده (کلید: رشته‌ی نرمال‌شده)
  if (Array.isArray(parsed.claimedWords)) {
    state.claimedWords = new Set(
      parsed.claimedWords.filter(word => typeof word === 'string' && word)
    );
  }
  // فهرست سرد شدن واژه‌های هدف (جدیدترین ابتدا/انتها، حداکثر ۴۵ واژه)
  if (Array.isArray(parsed.recentTargetWords)) {
    state.recentTargetWords = normalizeRecentTargetWords(parsed.recentTargetWords);
  }
  // سابقه‌ی هدف‌های کمپین (شماره‌ی مرحله ← واژه‌ها) برای ادامه‌ی تنوع پس از بارگذاری
  restoreCampaignTargetHistory(parsed.campaignTargetHistory);
  // عکس زنده‌ی تخته‌ی مرحله (نسخه‌های تازه). ذخیره‌ی قدیمی این فیلد را ندارد؛
  // در آن صورت loadLevel تخته را بازمی‌سازد و تور ایمنی ضد بن‌بست آن را ترمیم می‌کند.
  state.restoredStage = normalizeStageBoard(parsed.stageBoard);
}

// نرمال‌سازی، یکتاسازی و بریدن FIFO فهرست سرد شدن: تازه‌ترین واژه‌ها می‌مانند
function normalizeRecentTargetWords(words) {
  const seen = new Set();
  const out = [];
  const list = Array.isArray(words) ? words : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const word = normalizeWord(String(list[i] || ''));
    if (!word || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }
  return out.reverse().slice(-RECENT_TARGET_WORDS_CAP);
}

// ثبت واژه‌های هدف یک مرحله در فهرست سرد شدن (فقط کمپین واقعی، نه تمرین/چالش روزانه)
function rememberTargetWords(words) {
  if (state.practiceLevel != null) return;
  if (typeof isDailyMode === 'function' && isDailyMode()) return;
  if (!Array.isArray(words) || !words.length) return;
  state.recentTargetWords = normalizeRecentTargetWords(state.recentTargetWords.concat(words));
}

/* ── ذخیره‌ی هم‌گشوده (debounced) روی localStorage ───────────────────────
 * هر saveProgress() وسط آبشار یک localStorage.setItem همگام روی main thread
 * بود؛ روی موبایل همان نوشتنِ دیسکی، یک فریم ۳۰–۶۰ms می‌ساخت. حالا نوشتن‌ها
 * در یک بازه‌ی ۲۸۰ms یکی می‌شوند و پیشرفت هرگز گم نمی‌شود چون flushProgress()
 * روی visibilitychange(hidden) / pagehide / پایان مرحله / تراکنش‌های اقتصاد
 * بی‌درنگ صدا زده می‌شود.
 * ======================================================================*/
const SAVE_DEBOUNCE_MS = 280;
let saveTimer = null;

/* ── عکسِ زنده‌ی تخته‌ی مرحله (برای ادامه‌ی دقیق پس از بارگذاری مجدد) ───────
 * پیش‌تر ذخیره فقط level/nonce/foundTargets را نگه می‌داشت و بارگذاری، تخته را
 * از نو از seed مرحله می‌ساخت: یعنی همیشه تخته‌ی اولیه‌ی «موج ۱» (فقط واژه‌های
 * کاشته‌شده‌ی ردیف‌ها). اگر بازیکن موج ۱ را حل کرده بود، تخته به همان حروفِ
 * حل‌شده برمی‌گشت و واژه‌های موج ۲ هرگز روی تخته نبودند ⇒ بن‌بست کامل.
 * حالا خودِ تخته (حروف + پرچم هدف) و فهرست هدف‌های همان مرحله هم ذخیره و
 * بازگردانی می‌شوند؛ و اگر ذخیره‌ی قدیمی/خراب تخته نداشته باشد، تور ایمنی
 * هنگام loadLevel تخته را با موج تازه ترمیم می‌کند.
 * ======================================================================*/
let lastRealStageBoard = null;

function captureStageBoard() {
  if (!Array.isArray(state.grid) || !state.grid.length) return null;
  const rows = getBoardRows();
  const cols = getBoardCols();
  if (state.grid.length !== rows) return null;
  const targets = Array.isArray(state.targetWords) ? state.targetWords.slice() : [];
  if (!targets.length) return null;
  const grid = [];
  for (let r = 0; r < rows; r++) {
    const row = state.grid[r];
    if (!Array.isArray(row) || row.length !== cols) return null;
    const out = [];
    for (let c = 0; c < cols; c++) {
      const tile = row[c];
      if (!tile || typeof tile.letter !== 'string' || !tile.letter) return null;
      out.push([tile.letter, tile.isTarget ? 1 : 0]);
    }
    grid.push(out);
  }
  // مرحله‌ی مالکِ تخته از تبار تخته خوانده می‌شود، نه از state.level؛ در لحظه‌ی
  // پیروزی state.level یکی جلو می‌رود ولی تخته هنوز متعلق به مرحله‌ی تمام‌شده است.
  const provenance = state.stageProvenance;
  const ownerLevel = provenance && Array.isArray(provenance.targets) &&
    provenance.targets.join('|') === targets.join('|') ? provenance.level : state.level;
  return {
    level: ownerLevel,
    nonce: Number(state.boardNonce) || 0,
    rows,
    cols,
    targets,
    grid
  };
}

// اعتبارسنجی سختِ عکس تخته‌ی ذخیره‌شده؛ هر چیز خراب/ناقص ⇒ null (ترمیم با تور ایمنی)
function normalizeStageBoard(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const level = Number(raw.level);
  const nonce = Number(raw.nonce);
  const rows = Math.floor(Number(raw.rows));
  const cols = Math.floor(Number(raw.cols));
  if (!Number.isFinite(level) || level < 1) return null;
  if (!(rows >= 2 && rows <= 8 && cols >= 2 && cols <= 8)) return null;
  if (!Array.isArray(raw.targets) || !raw.targets.length) return null;
  const targets = raw.targets.filter(word =>
    typeof word === 'string' && word.length >= 3 && word.length <= 5 && word.length <= cols);
  if (targets.length !== raw.targets.length) return null;
  if (new Set(targets).size !== targets.length) return null;
  let grid = null;
  if (Array.isArray(raw.grid) && raw.grid.length === rows) {
    const built = [];
    let ok = true;
    for (let r = 0; r < rows && ok; r++) {
      const row = raw.grid[r];
      if (!Array.isArray(row) || row.length !== cols) { ok = false; break; }
      const cells = [];
      for (let c = 0; c < cols; c++) {
        const cell = row[c];
        const letter = Array.isArray(cell) ? cell[0] : (cell && typeof cell === 'object' ? cell.letter : cell);
        const isTarget = Array.isArray(cell) ? !!cell[1] : !!(cell && cell.isTarget);
        if (typeof letter !== 'string' || !letter) { ok = false; break; }
        cells.push({ letter, isTarget });
      }
      if (!ok) break;
      built.push(cells);
    }
    if (ok && built.length === rows) grid = built;
  }
  return { level, nonce: Number.isFinite(nonce) ? nonce : 0, rows, cols, targets, grid };
}

// تخته‌ی واقعیِ بازیکن برای ذخیره: در تمرین/چالش شبانه، عکسِ گرفته‌شده در snapshot
// (وگرنه آخرین تخته‌ی واقعی کمپین) تا پیشرفت واقعی هرگز با تخته‌ی تمرین قاطی نشود.
function persistedStageBoard(real) {
  if (real) {
    if (real.stageBoard) return real.stageBoard;
    return lastRealStageBoard;
  }
  // در تمرین/چالش بدون snapshot معتبر، هرگز تخته‌ی تمرین را به‌جای تخته‌ی واقعی ذخیره نکن
  if (state.practiceLevel != null) return lastRealStageBoard;
  const snap = captureStageBoard();
  if (snap) lastRealStageBoard = snap;
  return snap;
}

// نوشتنِ بی‌درنگ و همگام — تنها مسیر واقعیِ رسیدن به localStorage
function flushProgress() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  // حالت تمرین امن: ذخیره همیشه پیشرفت واقعی بازیکن را نگه می‌دارد، نه مرحله‌ی تمرینی
  const real = state.practiceLevel != null ? state.practiceSnapshot : null;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      v: 5,
      level: real ? real.level : state.level,
      coins: real ? real.coins : state.coins,
      diamonds: getDiamonds(),
      piggyCount: real ? real.piggyCount : state.piggyCount,
      claimedChests: real ? real.claimedChests : state.claimedChests,
      starterPackPurchased: state.starterPackPurchased === true,
      starterPackClaimed: state.starterPackPurchased === true,   // کلید قدیمی: نسخه‌های پیشین هم کارت را پنهان می‌کنند
      freeReveals: real ? Math.max(0, Math.floor(Number(real.freeReveals) || 0)) : getFreeReveals(),
      l2TipSeen: state.l2TipSeen === true,
      rewardedAdDay: state.rewardedAdDay,
      rewardedAdCount: Math.min(REWARDED_AD_DAILY_CAP, Math.max(0, Math.floor(Number(state.rewardedAdCount) || 0))),
      stageRewardedAds: normalizeStageRewardedAds(real && real.stageRewardedAds != null ? real.stageRewardedAds : state.stageRewardedAds),
      vipExpiresAt: Math.max(0, Math.floor(Number(state.vipExpiresAt) || 0)),
      vipLastClaimDate: typeof state.vipLastClaimDate === 'string' ? state.vipLastClaimDate : '',
      soundOn: state.soundOn,
      musicOn: state.musicOn !== false,
      hapticsEnabled: state.hapticsEnabled,
      tutorialL1Done: state.tutorialL1Done === true,
      boardNonce: real ? real.boardNonce : state.boardNonce,
      levelScore: real ? real.levelScore : state.levelScore,
      foundTargets: Array.from(real ? real.foundTargets : state.foundTargets),
      revealedClues: normalizeRevealedClues(real ? real.revealedClues : state.revealedClues),
      claimedWords: Array.from(real ? real.claimedWords : state.claimedWords),
      // چالش شبانه این فهرست را عوض نمی‌کند، پس snapshot آن لازم ندارد
      stageBonusWords: (real && real.stageBonusWords) || state.stageBonusWords,
      recentTargetWords: real
        ? real.recentTargetWords.slice()
        : state.recentTargetWords.slice(),
      campaignTargetHistory: campaignTargetHistorySnapshot(),
      // عکس زنده‌ی تخته‌ی کمپین: ادامه‌ی همان تخته پس از بارگذاری مجدد
      stageBoard: persistedStageBoard(real) || null,
      savedAt: Date.now()
    }));
  } catch (e) {}
}

function saveProgress() {
  if (saveTimer) return;   // نوشتن‌های پیاپی در یک بازه یکی می‌شوند
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushProgress();
  }, SAVE_DEBOUNCE_MS);
}

// الماس‌های شبانه: موجودی پایدار و نامنفی در کنار سکه‌ها (تراکنش بی‌درنگ)
function getDiamonds() {
  const n = Math.floor(Number(state.diamonds));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function addDiamonds(amount) {
  const delta = Math.floor(Number(amount));
  if (!Number.isFinite(delta) || delta <= 0) return getDiamonds();
  state.diamonds = getDiamonds() + delta;
  flushProgress();
  return state.diamonds;
}

// «کشف حرف» رایگان: موجودی پایدار و نامنفی (منبع: گنجینه‌ی آغازین و جیره‌ی روزانه‌ی اشتراک)
function getFreeReveals() {
  const n = Math.floor(Number(state.freeReveals));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// ۵.۳ — انتخاب حرف بر اساس وزن فارسی و توازن مصوت/صامت
function weightedLetter(rand, contextLetters) {
  let connectors = 0;
  for (const ch of contextLetters) {
    if (VOWEL_CONNECTORS.has(ch)) connectors++;
  }
  const needConnectors = contextLetters.length > 0 && (connectors / contextLetters.length) < 0.34;

  let total = 0;
  const adjusted = LETTER_WEIGHTS.map(item => {
    let w = item.weight;
    if (needConnectors && VOWEL_CONNECTORS.has(item.char)) w *= 1.9;
    total += w;
    return { char: item.char, weight: w };
  });

  let r = rand() * total;
  for (const item of adjusted) {
    if (r < item.weight) return item.char;
    r -= item.weight;
  }
  return 'ا';
}

// حروف پرخطر برای «خوشه‌ی تصادفی»: همگی پرتکرار و مولد واژه‌های سه‌حرفی‌اند.
// هنگام چیدن حرف پرکننده، اگر چند نامزد امتیاز واژه‌سازی برابر داشتند،
// نامزدی که کنار حروف مشابه/پرخطر کمتر بنشیند ترجیح داده می‌شود.
const FILLER_TRAP_LETTERS = new Set(['ا', 'ر', 'ن', 'ی', 'د', 'م', 'و', 'ه', 'ت', 'س', 'ب', 'ک', 'ل']);

// چند «تک‌لغزشِ» سطر یا ستونِ این خانه، واژه‌ی خزانه‌ای می‌سازد که حرف همین
// خانه در آن است. واژه‌ی خزانه فقط روی خط لغزش‌خورده ثبت می‌شود، پس چرخش‌های
// همین دو خط همه‌ی خطرِ تصادفیِ این حرف‌اند.
function countSlideBonusRisk(cells, r, c, goalSet) {
  const nCols = cells[0].length;
  const letterAt = cell => (cell && cell.letter) || '';
  // هر خط در جهت خوانش: سطر راست‌به‌چپ، ستون بالا‌به‌پایین
  const lines = [
    [cells[r].map(letterAt).reverse(), nCols - 1 - c],
    [cells.map(row => letterAt(row[c])), r]
  ];
  let risk = 0;
  lines.forEach(([letters, at]) => {
    const n = letters.length;
    for (let k = 1; k < n; k++) {
      const turned = letters.map((_, i) => letters[(i - k + n) % n]);
      if (hasBonusWordThrough(turned, (at + k) % n, goalSet)) risk += 1;
    }
  });
  return risk;
}

function hasBonusWordThrough(letters, at, goalSet) {
  for (let len = 3; len <= Math.min(5, letters.length); len++) {
    for (let start = Math.max(0, at - len + 1); start <= Math.min(at, letters.length - len); start++) {
      const part = letters.slice(start, start + len);
      if (part.indexOf('') !== -1) continue;
      const word = part.join('');
      if (DICT_SET.has(word) && !goalSet.has(word)) return true;
    }
  }
  return false;
}

/* ── سازگاری چالش شبانه (Daily Golden Challenge) ──────────────────────────
 * تخته‌های چالش شبانه با واژه‌نامه‌ی اصلی تنظیم و آزمایش شده‌اند. امتیازدهی
 * حروف پرکننده و پاک‌سازی واژه‌های ناخواسته در چالش شبانه باید دقیقاً به همان
 * مجموعه‌ی واژه‌ی اصلی گره بخورد تا گسترش words.js هیچ تخته‌ی روزانه‌ای را
 * تغییر ندهد. این رشته همان دیکشنری اصلی (نرمال‌شده) است؛ دستی ویرایش نشود. */
const DAILY_COMPAT_DICT = new Set(("اباد ابادی ابتدا ابدار ابداع ابر ابرو ابزار ابشار ابکش ابگیر ابی اتاق اتاقک اتش اتشین اتفاق اتو اجاره اجازه اجاق اجداد اجرا اجرت اجیل احساس احمق اخبار اخراج اخرین اخلاق اداری ادامه ادمک ادویه اذان اذر اراده ارام ارامش ارایش ارتش ارد اردو اردک ارزان ارزش ارزن ارزو ارسال ارنج ارگ ازاد ازادی ازمون اساسی اسان اسانس اسایش اسب استاد استان استخر استرس استین اسفنج اسفند اسلام اسلحه اسمان اسوده اسکله اسیر اشاره اشتی اشغال اشوب اشپز اشپزی اشک اشکار اصلاح اضافه اضافی اطراف اعصاب اغوش افتاب افرین افسر افسوس افطار افق اقلیم الاغ البوم الماس الهام الو الوده الکل الگو اماده امام امانت امد امدن امروز امسال امشب املا املت امن امنیت اموزش امپول امید امیر انار انبار انبر انبه انبوه انجمن انجیر اندام اندک انرژی انسان انشا انصاف انگشت انگور اهرم اهسته اهلی اهمیت اهن اهنگ اهنگر اهو اوار اواز اوضاع اول اولیه اویشن اچار اژدها اگاهی ایالت ایده ایراد ایمان ایمن ایمنی اینده اینه باب بابا باجه باخبر باخت باد بادام بار باران باربر بارش بارکش باریک باز بازار بازو باغ باغچه بافتن باقلا باقی بالش بالشت بالغ بالکن بام بامزه بامیه بانو بانک بانکی باهوش باور ببر بحران بخار بخاری بخشش بدبخت بدتر بدحال بدخو بدرود بدشکل بدقول بدنام بدنه برابر برادر براق برتر برج برد بردن بررسی برزگر برطرف برعکس برف برق برنج برنجی برنده بره برهنه برچسب برکه برگ بریده بزاق بزرگ بزرگی بساط بستر بستن بستنی بسیار بشقاب بشکه بطری بقال بقالی بقیه بلبل بلغور بلند بلندی بلوغ بلوک بلیت بمب بنا بنایی بند بندر بنزین بنفش بنفشه بنگاه بهار بهانه بهبود بهتر بهره بهروز بهشت بهشتی بهمن بوته بودجه بورس بوسه بوی بچه بیادب بیان بیتاب بیحال بیخبر بیداد بیدار بیدرد بیرق بیرون بیزار بیست بیشرم بیشه بیصدا بیضی بیفکر بیل بیمار بیمه بینش بینی بیهوش بیوه بیکار تاب تابان تابش تابلو تابه تابوت تاج تاجر تار تاریخ تاریک تازه تازگی تاسف تالاب تالار تاکسی تایر تبر تبریک تجارت تجاری تجربه تحرک تحصیل تحفه تحویل تخت تخته تخفیف تخم تخمه تدریس تراز ترازو تراش ترانه ترب تربچه تربیت ترتیب ترجمه ترخون تردید ترس ترسو ترش ترشی ترفند ترمز ترکه تساوی تسبیح تسلیت تسمه تشخیص تشنه تشویق تشک تشکر تصادف تصفیه تصمیم تصور تصویر تعادل تعارف تعجب تعریف تعطیل تعمیر تغذیه تغییر تفاوت تفریح تفنگ تقاضا تقسیم تقصیر تقلا تقلب تقلبی تلاش تلخ تلفظ تلفن تلفنی تماس تماشا تمبر تمدن تمرکز تمرین تمیز تنبل تنبک تند تندیس تنظیم تنفس تنفسی تنه تنها تنور تنگ تنیس تهدید توافق توان توانا توت توده تور تورم توری توصیه توضیح توفان تولد تولید تومان توهین توپ تپه تکان تکرار تکلیف تگرگ تیتر تیر تیره تیز تیشه تیغ ثابت ثانیه ثروت جاده جادو جاذبه جارو جاری جاسوس جام جامد جامعه جان جای جایزه جبران جدا جدایی جدول جدی جدید جذاب جرات جراح جراحی جرم جریمه جزوه جزیره جستجو جشن جعبه جعفری جغد جلسه جلگه جلیقه جمجمه جمع جمعه جمعیت جمله جنجال جنس جنوب جنوبی جنون جنگ جنگل جهان جهانی جهت جواب جوان جوانه جوانی جواهر جوجه جوراب جوش جوهر جویدن جگر جیب جیغ جیوه حادثه حاشیه حاصل حاضر حافظ حافظه حال حالت حامی حاکم حباب حجاب حداقل حراج حراجی حرارت حرف حرفه حرکتی حریف حساب حسابی حساس حشره حصار حصیر حضور حضوری حفاظت حفره حقیقت حلال حلزون حلق حلقه حلوا حلیم حماسه حمام حمایت حمله حنجره حوالی حوصله حوض حوله حکایت حکم حکومت حکیم حیاط حیران حیوان خار خارج خارجی خاطر خاطره خالص خاله خام خامه خاموش خانم خانه خانگی خاک خاکی خبر خجالت خدا خدمت خراب خرابه خرابی خراش خربزه خرد خرس خرما خروج خروس خرچنگ خرگوش خرید خریدن خزان خزانه خزه خسارت خسته خستگی خسیس خشم خشک خشکی خطر خطکش خطکشی خفاش خلاصه خلاف خلاق خلبان خلوت خلیج خمیده خمیر خندان خنده خنک خواب خواهر خواهش خوب خوبی خودرو خوراک خورد خوردن خوش خوشبو خوشخط خوشدل خوشرو خوشه خوشگل خوشی خون خیار خیاط خیاطی خیال خیانت خیس خیمه داخل داد دادن دارو داشتن داغ دام داماد دامن دامنه دانا دانش دانه داور دایره دایی دبیر دختر دخترک دراز درامد درب دربان درخت درد دردسر درس درست درستی درشت درصد درمان درنده دره درود دروغ درون درک دریا دریچه دزد دست دسته دستور دستکش دشت دشمن دشمنی دشوار دعا دعوا دعوت دفاع دفتر دقیق دقیقه دلار دلاور دلتنگ دلخوش دلسرد دلسوز دلفین دلمه دلگرم دلگیر دلیر دلیری دمنوش دمیدن دندان دنیا دهان دهانه دهه دوختن دود دور دوره دوست دوستی دوغ دوید دویدن دکان دکتر دکمه دکور دید دیدن دیدنی دیده دیروز دیشب دین دیوار دیکته دیگ ذخیره ذرت ذره ذهن رابطه راحت راحتی رادیو راز راست راستی راسو راضی راه راهرو رای رایج رایحه رباب رتبه رخت ردیف رزرو رسم رسمی رسوا رسید رسیدن رشته رشد رضایت رعایت رعد رفاقت رفت رفتن رفیق رقابت رقص رقم رمان رمز رمضان رنج رنده رنگ رنگین رها رهبر رهبری روان روانی روایت روباه روح رود روده روز روزنه روزه روستا روسری روش روشن روشنی روغن رویا رکاب رکود رگبار ریاضی ریحان ریختن ریسک ریش ریشه ریه ریگ زاغ زانو زاویه زباله زبان زبانه زحمت زخم زرافه زرد زردک زرشک زرشکی زرنگ زشت زلزله زمان زمزمه زمین زمینی زنبور زنبیل زنجیر زندان زنده زندگی زنگ زهر زهره زود زور زیاد زیارت زیان زیبا زیتون زیر زیره زیرک زیرکی زینت زیپ ساحل ساخت ساختن ساده سادگی ساز ساعت ساعتی سال سالاد سالم سالن ساک ساکت سایه سبز سبزه سبزی سبک سبیل ستاد ستاره ستمگر ستوان ستون سحر سخاوت سخت سختی سخن سراب سرباز سربند سرحال سرخ سرخوش سرد سردار سردی سرسبز سرسخت سرسره سرشیر سرعت سرما سرمه سرهنگ سرود سرکه سرگرم سریع سست سطل سفارش سفت سفر سفره سفیدی سفیر سلام سلامت سلسله سلطان سلول سلیقه سماق سماور سمنو سمور سنتور سنجاب سنجاق سند سنگ سنگین سهم سواد سوار سواری سوال سوختن سود سوزن سوسن سوسک سوسیس سوغات سوهان سوپ سپاس سپر سپرده سپید سپیده سکه سیاحت سیاره سیاست سیاسی سیاه سیاهی سیب سیر سیزده سیل سیلاب سیم سیما سیمرغ سینما سینه سینی سیگار شاخ شاخه شاد شاداب شادی شاعر شاعری شال شام شامپو شانس شانه شاه شاهین شاگرد شایعه شبانه شبنم شبپره شبگرد شتر شجاع شجاعت شخصی شخصیت شدید شرافت شرایط شربت شرق شرم شروع شرکت شرکتی شریف شریک شستشو شستن شطرنج شعار شعبه شغال شغل شفاف شقایق شلغم شلنگ شلوار شلوغ شلوغی شلیل شمار شمارش شماره شمال شمردن شمشیر شمع شنا شناخت شناگر شنبه شنید شنیدن شنیسل شهاب شهامت شهر شهرت شهری شهریه شهید شوخ شور شورا شوق شوید شکار شکاف شکایت شکر شکستن شکسته شکفتن شکل شکلات شکم شکوفا شکوفه شکوه شگفت شگفتی شگون شیار شیر شیره شیرین شیشه شیطان شیپور شیک صابون صاحب صادق صاف صافی صبح صبور صبوری صحبت صحرا صحنه صخره صدا صداقت صراف صریح صلح صمیمی صندل صندلی صندوق صنعت صنعتی صنوبر صورت صورتی صیاد ضامن ضرب ضربه ضرر طاقت طاقچه طالبی طاووس طبق طبقه طبل طبیعت طبیعی طحال طراحی طرح طرف طعم طلا طلایی طلب طلسم طلوع طناب طوطی طوفان طول ظالم ظاهر ظرف ظرفیت ظریف ظلم ظهر عابر عادی عاشق عاشقی عاطفه عاقبت عاقل عالم عالی عبا عبارت عجله عجیب عدالت عدد عدس عدل عربی عرق عروس عروسک عروسی عزیز عسل عشایر عشق عطر عطسه عقاب عقرب عقل عقیده علاقه علامت علف علم علمی عمامه عملی عمه عمو عمیق عنابی عنوان عکاسی عکس عید عینک غار غاز غبار غذا غذایی غرامت غرب غرق غروب غرور غریب غریبه غزال غصه غلاف غلتک غلط غمناک غمگین غنچه غواص غیبت غیرت فارسی فاسد فاصله فال فامیل فانوس فایده فرار فراری فرد فردا فرش فرشته فرصت فرق فرمان فرمول فرنگی فرهنگ فروتن فروش فریاد فریب فریزر فسفر فسیل فشردن فشرده فصل فضا فضول فعال فقیر فلسفه فلفل فلوت فنجان فندق فندک فهرست فهم فولاد فکر فیزیک فیل فیلتر فیلم قاب قابل قاتل قاره قارچ قاشق قاضی قاطر قالب قالی قانع قانون قایق قبض قبل قبله قبول قبولی قبیله قدم قدیم قدیمی قرار قران قرص قرض قرمز قرن قسمت قشنگ قصاب قصر قضاوت قطار قطره قطعی قفسه قفل ققنوس قلابی قلب قلعه قلم قلمرو قله قنات قناری قند قندان قهر قهوه قورمه قوری قوزک قوطی قول قوچ قیافه قیسی قیمت قیمتی قیمه قیچی لازم لاغر لاغری لال لاله لامپ لانه لایق لایه لباس لبخند لثه لجباز لجن لحاف لحظه لذیذ لرزش لشکر لطف لطیف لطیفه لغزش لقمه لنگه لوازم لوبیا لوس لوستر لولا لوله لپه لکه لیتر لیست لیمو لیوان ماجرا مادر مادری ماده مار ماساژ ماست ماسه ماسک ماشین مالک مالی مانتو مانع ماه ماهی ماژیک مایع مایه مبارز مبارک مبل مبلغ متخصص متر مترجم متن متنوع مثبت مثلث مجانی مجبور مجسمه مجلس مجله محافظ محبت محبوب محترم محتوا محدود محراب محروم محصول محله محلی محکم محیط مخاطب مخالف مخفی مخلوط مخمل مداد مدال مدرسه مدل مدیر مدیون مذهب مذهبی مراقب مربا مربع مربی مرتب مرخص مرخصی مرد مردم مردمی مرز مرطوب مرغ مرغوب مرفه مرمر مرموز مرکب مرکز مرکزی مرگ مزاحم مزار مزخرف مزرعه مزه مساحت مسافت مسافر مستقل مسجد مسخره مسدود مسموم مسواک مسکن مسیر مشابه مشاور مشت مشترک مشتری مشخص مشغول مشهور مشورت مشوق مشکل مشکی مصرف مطرح مطلب مظلوم معبد معتاد معتبر معتدل معجزه معدن معدنی معده معرفی معروف معصوم معطر معلم معلوم معما معنا معنوی معنی مغازه مغرب مغرور مغز مفصل مفقود مفید مقابل مقاله مقبره مقدار مقدس مقدمه مقصد مقصر مقنعه مقوا ملافه ملایم ملخ ملوان ملودی ممنوع ممنون ممکن مناره مناسب منبر منتظر منزل منطق منطقه منظر منظره منظم منفی منقل منگنه مهاجر مهارت مهتاب مهر مهره مهلت مهمان مهندس مهیج مواظب موافق موتور موج موجود مودب مورچه موز موزیک موسسه موسم موش موشک موفق موقت موکت مژه مکان مکانی مکعب مکمل مگس میانه میخ میدان میراث میز میزان میش میل میمون مینا میهن میوه میگو ناامن نابغه ناخدا ناخن ناخوش نادان نارنج ناز نازک ناساز ناسزا ناشاد ناف ناقوس ناله نام نامرد نامزد نامه ناموس نان نانوا ناهار ناپاک ناچار ناچیز ناکام نایاب نبات نبرد نبض نبوغ نتیجه نجابت نجات نجار نجومی نجیب نخبه نخست نخل نخود نرخ نرده نرم نرگس نزدیک نسخه نسیم نشانه نشانی نشریه نشست نشستن نشیمن نشین نصف نصیب نصیحت نظافت نظام نظر نظیر نعمت نعنا نفت نفر نفس نفوذ نقاش نقاشی نقره نقش نقطه نماد نماز نمایش نمونه نمک نهاد نهنگ نوار نوازش نوبت نور نوروز نوزاد نوشت نوشتن نوشته نوه نوک نکته نگاه نگران نگین نیاز نیرو نیشکر نیم نیمه نیمکت هاله هاون هدف هدیه هرم هزینه هسته هستی هشدار هفت هفتاد هفتم هفته هفتگی هفده هلال هلو همایش همجنس همدرد همدست همدلی همراه همرنگ همستر همسر همسفر همشکل همصدا همنام هموطن همکار هندسه هنر هنری هنگام هوا هوایی هوش هویت هویج هیاهو هیجان هیزم هیولا واحه وارد واریز واسطه واشر واضح واقع واقعی وانیل واژه واکس واکسن واکنش وجدان وجود وحشت وحشی ورزش ورزشی ورقه ورود ورودی وزارت وزیدن وزیر وسایل وسوسه وسیع وسیله وصله وضعیت وطن وظیفه وقفه ولخرج وکیل ویران ویروس ویزا ویولن ویژه پاتوق پاداش پارسی پاره پارچ پارچه پارک پازل پاساژ پاستا پاسخ پالتو پاندا پانصد پاک پاکت پاکی پاییز پایین پختن پخته پدال پدر پدری پربرگ پرتاب پرتو پردرد پرده پرزور پرستو پرسش پرسود پرش پرشور پرصدا پرمهر پرنده پرواز پرورش پروژه پرچم پرچین پرکار پرگار پرید پریدن پریز پزشک پزشکی پست پستان پسته پسر پشت پشه پلنگ پله پلکان پلیس پناه پنبه پنجاه پنجره پنهان پنکیک پنیر پهلو پهن پودر پوره پوست پوشاک پوشش پوشه پول پولک پولکی پونه پوچ پیاده پیاز پیام پیانو پیتزا پیر پیروز پیشکش پیمان پینه پیوند پیکان چابک چابکی چادر چاره چاشنی چاق چاقو چاقی چالاک چالش چاله چانه چاه چاپگر چای چتر چراغ چرب چربی چرخ چروک چسب چشایی چشم چشمه چشیدن چغندر چلچله چماق چمدان چمن چنار چنگال چهار چهارم چهره چوب چوبی چوپان چکاوک چکش چکمه چکیده چگالی چیپس ژاله ژنرال کابوس کاخ کار کارت کارد کارگر کاسب کاسه کاشتن کاغذ کاغذی کافی کالا کام کامل کانال کاه کاهو کاپشن کاپوت کاکل کباب کبد کبریت کبوتر کبک کتاب کتابی کتان کتانی کتری کتلت کثیف کثیفی کدخدا کرایه کرد کردن کرسی کرفس کرم کره کرگدن کسر کشتی کشمش کشمکش کشور کشوری کشید کشیدن کشیده کفاش کفتار کفش کفیر کلاس کلاغ کلافه کلان کلاه کلاهک کلبه کلفت کلم کلمه کلوچه کلید کلیه کلیپ کلیک کمان کمد کمر کمرنگ کمک کمیاب کمیت کنار کنایه کنترل کنجد کند کنده کنکور کنگره کهربا کهنه کوتاه کودک کودکی کور کوره کوزه کوسن کوسه کوشا کوشش کوفته کولر کوله کوه کوچه کوچک کوکو کویر کیسه کیف کیفیت کیلو کینه کیوی کیک گاراژ گاز گام گاو گذشتن گذشته گراز گرامی گران گرانی گرایش گربه گرد گردش گردن گردو گرسنه گرفتن گرم گرما گرمک گره گروه گروهی گرگ گریه گزارش گستاخ گشاد گشت گشنیز گفت گفتن گفتگو گلاب گلابی گلایه گلبرگ گلدان گلزار گلو گلوله گلیم گمان گمراه گمرک گمشده گمنام گناه گنج گنجشک گندم گوارا گوارش گواه گواهی گوجه گوریل گوزن گوش گوشت گوشه گوشی گونه گوهر گیاه گیاهی گیتار گیره گیلاس گیوه یاد یار یاری یاس یاسمن یبوست یتیم یخچال یقه یقین یلدا یونجه یکتا یگانه ییلاق").split(' '));

function isDailyCompatWord(word) {
  if (DAILY_COMPAT_DICT.has(word)) return true;
  return typeof dailyRiddleHasWord === 'function' && dailyRiddleHasWord(word);
}

// هم‌ارز scanLetterMatrix روی دیکشنری منجمد چالش شبانه: ردیف‌ها راست‌به‌چپ،
// ستون‌ها بالا‌به‌پایین، طول‌های ۳ تا ۵ و زیررشته‌های پیوسته.
function scanDailyCompatMatrix(letterMatrix) {
  const nRows = Array.isArray(letterMatrix) ? letterMatrix.length : 0;
  const nCols = nRows && Array.isArray(letterMatrix[0]) ? letterMatrix[0].length : 0;
  const matches = [];
  if (!nRows || !nCols) return matches;
  const scanLine = (letters, coords) => {
    const n = letters.length;
    for (let len = Math.min(5, n); len >= 3; len--) {
      for (let start = 0; start + len <= n; start++) {
        let word = '';
        let valid = true;
        for (let k = 0; k < len; k++) {
          const ch = letters[start + k];
          if (!ch) { valid = false; break; }
          word += ch;
        }
        if (valid && isDailyCompatWord(word)) {
          const cells = [];
          for (let k = 0; k < len; k++) cells.push({ r: coords[start + k][0], c: coords[start + k][1] });
          matches.push({ word, cells, length: len });
        }
      }
    }
  };
  for (let r = 0; r < nRows; r++) {
    const letters = [], coords = [];
    for (let c = nCols - 1; c >= 0; c--) { letters.push(letterMatrix[r][c] || ''); coords.push([r, c]); }
    scanLine(letters, coords);
  }
  for (let c = 0; c < nCols; c++) {
    const letters = [], coords = [];
    for (let r = 0; r < nRows; r++) { letters.push((letterMatrix[r] && letterMatrix[r][c]) || ''); coords.push([r, c]); }
    scanLine(letters, coords);
  }
  return matches;
}

function countDailyCompatWordsThrough(letterMatrix, atR, atC) {
  let count = 0;
  const matches = scanDailyCompatMatrix(letterMatrix);
  for (let i = 0; i < matches.length; i++) {
    const cells = matches[i].cells;
    for (let k = 0; k < cells.length; k++) {
      if (cells[k].r === atR && cells[k].c === atC) { count += 1; break; }
    }
  }
  return count;
}

// ارزیابی یک نامزد پرکننده در یک خانه‌ی مشخص: چند واژه‌ی دیکشنری از عبور
// همان خانه ساخته می‌شود، چند تک‌لغزش واژه‌ی خزانه می‌سازد و چقدر حروف پرخطر
// کنار هم جمع می‌شوند.
function scoreFillerPlacement(cells, r, c, candidate, goalSet) {
  const none = { words: 0, slides: 0, cluster: 0 };
  if (!Array.isArray(cells) || !cells[r]) return none;
  const nRows = cells.length;
  const nCols = Array.isArray(cells[0]) ? cells[0].length : 0;
  if (c < 0 || c >= nCols) return none;
  const previous = cells[r][c];
  cells[r][c] = { letter: candidate, isTarget: false };
  let words = 0;
  try {
    if (typeof cellsToLetterMatrix === 'function') {
      const matrix = cellsToLetterMatrix(cells);
      if (typeof isDailyRiddleDictionaryActive === 'function' && isDailyRiddleDictionaryActive()) {
        // چالش شبانه روی دیکشنری منجمد اصلی می‌ماند تا گسترش words.js تخته‌ها را عوض نکند
        words = countDailyCompatWordsThrough(matrix, r, c);
      } else if (typeof scanLetterMatrix === 'function') {
        const matches = scanLetterMatrix(matrix);
        for (let i = 0; i < matches.length; i++) {
          const hit = matches[i].cells;
          for (let k = 0; k < hit.length; k++) {
            if (hit[k].r === r && hit[k].c === c) { words += 1; break; }
          }
        }
      }
    }
  } catch (err) {
    words = 0;
  }
  // چالش شبانه (ساخت و پر کردن تخته‌اش) دست‌نخورده می‌ماند
  const daily = typeof isDailyRiddleDictionaryActive === 'function' && isDailyRiddleDictionaryActive();
  const slides = daily ? 0 : countSlideBonusRisk(cells, r, c, goalSet || new Set());
  let cluster = 0;
  const neighbours = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]];
  for (let i = 0; i < neighbours.length; i++) {
    const nr = neighbours[i][0];
    const nc = neighbours[i][1];
    if (nr < 0 || nr >= nRows || nc < 0 || nc >= nCols) continue;
    const cell = cells[nr] && cells[nr][nc];
    const letter = cell && cell.letter;
    if (!letter) continue;
    if (letter === candidate) cluster += 2;
    else if (FILLER_TRAP_LETTERS.has(letter) && FILLER_TRAP_LETTERS.has(candidate)) cluster += 0.25;
  }
  cells[r][c] = previous || null;
  return { words, slides, cluster };
}

// از میان نامزدهای مجاز، بهترین را از نظر کمترین واژه‌ی ناخواسته، سپس کمترین
// واژه‌ی تک‌لغزشی و سپس کمترین خوشه‌ی حروف پرخطر برمی‌دارد؛ گره تصادفی می‌شکند.
// مهم: دقیقاً یک بار (و فقط وقتی useRandom !== false) random() صدا زده می‌شود تا
// جریان اعداد تصادفیِ مولد تخته/برهم‌زدن نسبت به قبل دست‌نخورده بماند.
function pickPlacementAwareFiller(random, candidates, placement, useRandom, goalSet) {
  const roll = useRandom === false ? 0 : random();
  let best = [];
  let bestScore = null;
  for (let k = 0; k < candidates.length; k++) {
    const ch = candidates[k];
    const score = scoreFillerPlacement(placement.cells, placement.r, placement.c, ch, goalSet);
    const diff = bestScore
      ? (score.words - bestScore.words) || (score.slides - bestScore.slides) || (score.cluster - bestScore.cluster)
      : -1;
    if (diff < 0) {
      bestScore = score;
      best = [ch];
    } else if (diff === 0) {
      best.push(ch);
    }
  }
  if (useRandom === false) return best[0];
  return best[Math.floor(roll * best.length) % best.length];
}

// انتخاب حرف پرکننده‌ی تمیز و قابل‌حدس برای پر کردن اولیه‌ی تخته:
// فقط از حوضچه‌ی روزمره برمی‌دارد؛ حرف نادر فقط وقتی مجاز است که عین همان حرف
// در یکی از واژه‌های هدف (`goalWords`) مرحله‌ی جاری باشد. حرفی که روی تخته
// از پیش دست‌کم ۲ بار آمده هرگز به‌عنوان پرکننده اضافه نمی‌شود؛ اگر همه‌ی
// حوضچه دست‌کم ۲ بار آمده باشند، کم‌شمارترین حرف حوضچه برمی‌گردد.
// `placement` اختیاری ({ cells, r, c }) باعث می‌شود از میان نامزدهای مجاز،
// حرفی انتخاب شود که کمترین واژه‌ی ناخواسته (به‌ویژه سه‌حرفی) و کمترین
// هم‌نشینی حروف پرخطر را بسازد.
function pickCleanFillerLetter(rand, contextLetters, goalWords, placement) {
  const random = typeof rand === 'function' ? rand : Math.random;
  const goals = Array.isArray(goalWords) ? goalWords : state.targetWords;
  const goalLetters = new Set();
  const goalSet = new Set();
  goals.forEach(word => {
    const key = normalizeWord(String(word || ''));
    goalSet.add(key);
    key.split('').forEach(ch => goalLetters.add(ch));
  });

  const pool = CLEAN_FILLER_POOL.slice();
  RARE_FILLER_LETTERS.forEach(ch => {
    if (goalLetters.has(ch)) pool.push(ch);
  });

  const counts = {};
  (contextLetters || []).forEach(ch => {
    if (ch) counts[ch] = (counts[ch] || 0) + 1;
  });

  const hasPlacement = !!(placement && Array.isArray(placement.cells) &&
    typeof placement.r === 'number' && typeof placement.c === 'number');
  const eligible = pool.filter(ch => (counts[ch] || 0) < 2);
  if (eligible.length) {
    if (hasPlacement) return pickPlacementAwareFiller(random, eligible, placement, true, goalSet);
    const index = Math.floor(random() * eligible.length);
    return eligible[Math.max(0, Math.min(eligible.length - 1, index))];
  }

  let best = pool[0];
  let bestCount = Infinity;
  pool.forEach(ch => {
    const count = counts[ch] || 0;
    if (count < bestCount) { bestCount = count; best = ch; }
  });
  if (hasPlacement) {
    const tied = pool.filter(ch => (counts[ch] || 0) === bestCount);
    // در حالت اتمام حوضچه، قدیمی‌ترها random() مصرف نمی‌کردند؛ اینجا هم مصرف نمی‌شود.
    if (tied.length) return pickPlacementAwareFiller(random, tied, placement, false, goalSet);
  }
  return best;
}

// سقف تکرار حروف روی تخته‌ی ۴×۴: هیچ حرفی بیش از ۲ بار هم‌زمان روی ۱۶ خانه
// نمی‌نشیند، مگر آنکه واژه‌های هدفِ همان مرحله خودشان به ۳ نسخه یا بیشتر از
// آن حرف نیاز داشته باشند. خانه‌های محافظت‌شده (حروف کاشته‌شده‌ی واژه‌های هدف)
// هرگز دست نمی‌خورند؛ فقط نسخه‌های اضافیِ غیرمحافظت‌شده با حروف پرکننده‌ی
// زیر سقف جایگزین می‌شوند تا سقف حتی پس از کاشت واژه‌های هدف هم پابرجا بماند.
const BOARD_LETTER_REPEAT_CAP = 2;
const LETTER_CAP_GRID_SIZE = 4;
const LETTER_CAP_MIN_CELLS = 12; // سقف حروف از تخته‌های ۱۲ خانه‌ای به بالا (۴×۴، ۳×۴، ۴×۳، ۵×۵، ۴×۵، ...)

function targetWordLetterNeeds(words) {
  const needs = {};
  (Array.isArray(words) ? words : []).forEach(raw => {
    const word = normalizeWord(String(raw || ''));
    for (let i = 0; i < word.length; i++) {
      needs[word[i]] = (needs[word[i]] || 0) + 1;
    }
  });
  return needs;
}

function letterRepeatCap(ch, needs) {
  return Math.max(BOARD_LETTER_REPEAT_CAP, (needs && needs[ch]) || 0);
}

function pickLetterWithinRepeatCap(rand, counts, needs, avoid, placement) {
  const random = typeof rand === 'function' ? rand : Math.random;
  const pool = CLEAN_FILLER_POOL.slice();
  RARE_FILLER_LETTERS.forEach(ch => {
    if (needs && needs[ch]) pool.push(ch);
  });
  let eligible = pool.filter(ch => ch !== avoid && (counts[ch] || 0) < BOARD_LETTER_REPEAT_CAP);
  // Only relax to three when every available replacement is already at two.
  if (!eligible.length) {
    eligible = pool.filter(ch =>
      ch !== avoid && (counts[ch] || 0) < 3
    );
  }
  if (!eligible.length) return null;
  if (placement && Array.isArray(placement.cells) &&
      typeof placement.r === 'number' && typeof placement.c === 'number') {
    return pickPlacementAwareFiller(random, eligible, placement);
  }
  const index = Math.floor(random() * eligible.length);
  return eligible[Math.max(0, Math.min(eligible.length - 1, index))];
}

function enforceBoardLetterCap(cells, N, rand, goalWords, protectedKeys, preferredKeys) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : (Number(N) || 0);
  if (!nRows || !nCols || nRows * nCols < LETTER_CAP_MIN_CELLS) return cells;
  const random = typeof rand === 'function' ? rand : Math.random;
  const needs = targetWordLetterNeeds(goalWords || state.targetWords);
  const protectedSet = protectedKeys instanceof Set ? protectedKeys : null;
  const preferredSet = preferredKeys instanceof Set ? preferredKeys : new Set(preferredKeys || []);

  const counts = {};
  cells.forEach(row => row.forEach(cell => {
    if (cell && cell.letter) counts[cell.letter] = (counts[cell.letter] || 0) + 1;
  }));

  Object.keys(counts).forEach(ch => {
    let excess = counts[ch] - letterRepeatCap(ch, needs);
    if (excess <= 0) return;

    const candidates = [];
    for (let r = 0; r < nRows; r++) {
      const rowArr = cells[r] || [];
      for (let c = 0; c < nCols; c++) {
        const cell = rowArr[c];
        if (!cell || cell.letter !== ch) continue;
        const key = `${r}.${c}`;
        const locked = protectedSet ? protectedSet.has(key) : !!cell.isTarget;
        if (locked) continue;
        const tier = preferredSet.has(key) ? 0 : (cell.isTarget ? 2 : 1);
        candidates.push({ r, c, tier });
      }
    }
    candidates.sort((a, b) => a.tier - b.tier);

    for (let i = 0; i < candidates.length && excess > 0; i++) {
      const pos = candidates[i];
      const next = pickLetterWithinRepeatCap(random, counts, needs, ch, { cells, r: pos.r, c: pos.c });
      if (!next) break;
      counts[ch] -= 1;
      counts[next] = (counts[next] || 0) + 1;
      cells[pos.r][pos.c] = { letter: next, isTarget: false };
      excess -= 1;
    }
  });

  return cells;
}

let seedBag = [];
function pickSmartLetter(currentGridLetters = []) {
  if (seedBag.length === 0 && Math.random() < 0.35) {
    const pool = Math.random() < 0.5 ? BONUS_BY_LEN[4] : BONUS_BY_LEN[3];
    if (pool.length) seedBag = pool[Math.floor(Math.random() * pool.length)].split('');
  }
  if (seedBag.length > 0 && Math.random() < 0.6) return seedBag.pop();
  return weightedLetter(Math.random, currentGridLetters);
}

function createTile(letter, r, c) {
  return {
    letter,
    r,
    c,
    isTarget: false,
    yOffset: 0,   // برای انیمیشن سقوط گرانشی (منفی = بالاتر از جای نهایی)
    vy: 0,        // سرعت عمودی (px/ms)
    fallDelay: 0, // تأخیر شروع سقوط (stagger ستونی)
    bounceT: -1,  // زمان سپری‌شده‌ی جهش فرود (−1 = در حال جهش نیست)
    bounceAmp: 0, // دامنه‌ی جهش فرود (px)
    scale: 1,
    glow: 0,
    matched: false,
    bonusMatch: false,   // واژه‌ی خزانه: هاله‌ی زمردی-طلایی پیش از شکستن
    bonusShimmer: 0,     // شدت درخشش زمردی-طلایی در مکث خوانای واژه‌ی خزانه
    flash: 0,     // درخشش طلایی لحظه‌ی شکستن کاشی
    morph: 0,     // درخشش کوتاه حرفِ بازکاشت‌شده
    foundPulse: 0 // هایلایت ملایم واژه‌های تازه‌یافته
  };
}


/********************************************************************
 * ۵.۴ — مولد تضمین‌شده‌ی مرحله
 *   ۱) واژه‌های هدف تمیز در ردیف/ستون‌های جداگانه چیده می‌شوند
 *   ۲) خانه‌های خالی با حروف طبیعی فارسی پر می‌شوند
 *   ۳) برهم‌زدن حلقوی در بازه‌ی دقیق طرح مرحله (تک‌لغزشی برای آغاز هر شکل و نفس‌گیری‌ها)،
 *      هر تلاش از نسخه‌ی تمیز تخته آغاز می‌شود؛ لغزش‌ها روی هم انباشته نمی‌شوند
 *   چون هر جابجایی حلقوی وارون‌پذیر است، بازیکن همیشه می‌تواند با
 *   اعمال وارونِ همان حرکت‌ها (به ترتیب معکوس) تخته را حل کند.
 ********************************************************************/
function emptyCellMatrix(N, cols) {
  let nRows, nCols;
  if (N && typeof N === 'object') {
    const dims = resolveBoardDimensions(N);
    nRows = dims.rows;
    nCols = dims.cols;
  } else {
    nRows = Math.max(1, Math.floor(Number(N) || 3));
    nCols = Math.max(1, Math.floor(Number(cols) || nRows));
  }
  return Array.from({ length: nRows }, () =>
    Array.from({ length: nCols }, () => ({ letter: '', isTarget: false }))
  );
}

// آخرین مرحله‌ی ساخته‌شده و واژه‌های هدفش؛ برای جلوگیری از تکرار واژه‌های
// هدف در دو مرحله‌ی پشت‌سرهم (فقط وقتی مرحله‌ی تازه دقیقاً بعدیِ قبلی است)
let lastBuiltLevelNum = null;
let lastBuiltTargetWords = [];

// تاریخچه‌ی هدف‌های کمپین (شماره‌ی مرحله ← واژه‌های نرمال‌شده): انتخاب هدف در
// هر مرحله نخست واژه‌های استفاده‌نشده/کم‌استفاده‌ی همان سطح و طول را ترجیح می‌دهد
// تا هدف‌ها در ۲۰۰ مرحله پخش شوند و تکرار بی‌مورد از بین برود. بازسازی همان
// مرحله idempotent است (سابقه‌ی خود مرحله در شمارش کنار گذاشته می‌شود).
const campaignTargetHistory = new Map();

function campaignTargetUsageCounts(excludeLevel) {
  const counts = new Map();
  campaignTargetHistory.forEach((words, level) => {
    if (level === excludeLevel) return;
    for (let i = 0; i < words.length; i++) {
      counts.set(words[i], (counts.get(words[i]) || 0) + 1);
    }
  });
  return counts;
}

function recordCampaignTargets(levelNum, targets) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 1) || !Array.isArray(targets)) return;
  const words = [];
  for (let i = 0; i < targets.length; i++) {
    const key = normalizeWord(String(targets[i] || ''));
    if (key) words.push(key);
  }
  if (words.length) campaignTargetHistory.set(lv, words);
}

function campaignTargetHistorySnapshot() {
  const out = {};
  campaignTargetHistory.forEach((words, level) => { out[level] = words.slice(); });
  return out;
}

function restoreCampaignTargetHistory(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  Object.keys(raw).forEach(key => {
    const lv = Math.floor(Number(key));
    const list = raw[key];
    if (!(lv >= 1) || !Array.isArray(list)) return;
    const words = [];
    for (let i = 0; i < list.length; i++) {
      const word = normalizeWord(String(list[i] || ''));
      if (word) words.push(word);
    }
    if (words.length) campaignTargetHistory.set(lv, words);
  });
}

// ── 3-tier progressive difficulty pools (explicit partition in words.js) ──────
// Tiers rank REAL everyday spoken familiarity (fa50k frequency + daily-use intuition
// for the average casual Iranian player), never letter rarity: everyday words with
// ع ح ص ط ق غ (عسل، قاشق، اتاق، صابون، ساعت، طوطی، صبح، عکس، غذا) belong in Tier 1.
// Tier 1 = ultra-everyday core · Tier 2 = familiar everyday · Tier 3 = challenging but
// still 100% familiar modern words. Campaign mix by level (see tierMixForLevel);
// no levelNum (Daily) = legacy uniform pick.
const TARGET_TIER_POOLS = { 3: { 1: [], 2: [], 3: [] }, 4: { 1: [], 2: [], 3: [] }, 5: { 1: [], 2: [], 3: [] } };
const WORD_TIER_MAP = new Map(); // normalized target word -> 1 | 2 | 3

function ingestTierWord(len, tier, raw) {
  const key = normalizeWord(String(raw || ''));
  if (key.length !== len || WORD_TIER_MAP.has(key)) return;
  WORD_TIER_MAP.set(key, tier);
  TARGET_TIER_POOLS[len][tier].push(key);
}

(function ingestWindowTierPools() {
  const src = (typeof window !== 'undefined' && window.TARGET_TIERS) || {};
  [3, 4, 5].forEach(len => [1, 2, 3].forEach(tier => {
    ((src[len] && src[len][tier]) || []).forEach(word => ingestTierWord(len, tier, word));
  }));
})();

let tierFillDone = false;
function fillTierPoolsFromTargets() {
  if (tierFillDone) return;
  try {
    [3, 4, 5].forEach(len => {
      (TARGET_BY_LEN[len] || []).forEach(key => {
        if (WORD_TIER_MAP.has(key)) return;
        // Unlisted targets (legacy safety net only; words.js tiers partition TARGET
        // exactly): neutral Tier 2 — familiarity is curated in words.js, never
        // inferred from letter rarity.
        ingestTierWord(len, 2, key);
      });
    });
    tierFillDone = true;
  } catch (e) { /* board-engine not loaded yet; retry on next call */ }
}

function wordDifficultyTier(word) {
  const key = normalizeWord(String(word || ''));
  if (!key) return 2;
  fillTierPoolsFromTargets();
  if (WORD_TIER_MAP.has(key)) return WORD_TIER_MAP.get(key);
  return 2; // unknown/bonus words: neutral middle tier (never letter-rarity based)
}
const TARGET_WORD_TIER = WORD_TIER_MAP;

// Legacy onboarding aliases unified with Tier 1 (kept for existing callers/tests).
const EASY_TARGET_3 = TARGET_TIER_POOLS[3][1];
const EASY_TARGET_4 = TARGET_TIER_POOLS[4][1];
const EASY_TARGET_5 = TARGET_TIER_POOLS[5][1];

// Ultra-friendly concrete everyday 3-letter onboarding pool for L2–L20 ONLY:
// strict subset of EASY_TARGET_3 / Tier 1 (filtered at build time so membership is
// guaranteed), concrete warm nouns (objects, food, animals, nature, body, clothing)
// with high-connectivity Persian letters. Dry/harsh early words (میش، عمه، زیپ، بند،
// تخم، سقف، سخت، عدس، کلم ...) and L1 tutorial targets (موز، فیل) are excluded.
const EARLY_ONBOARDING_TARGET_3_RAW = [
  'کمد', 'جیب', 'دوش', 'کمر', 'ریش', 'سکه', 'جام', 'کدو', 'برج', 'اتو', 'برس', 'قفل',
  'تاج', 'چرخ', 'عکس', 'ساک', 'چسب', 'کشو', 'بال', 'برق', 'مرغ', 'عسل', 'دوغ', 'سطل',
  'قلب', 'عمو', 'غذا', 'سیب', 'شیر', 'ماه', 'میز', 'مبل', 'نان', 'توپ', 'چتر', 'برگ',
  'شمع', 'ابر', 'برف', 'باغ', 'چای', 'مار', 'دست', 'چشم', 'گوش', 'پتو', 'کیف', 'سبد',
  'کیک', 'موش', 'شال', 'چوب', 'قند', 'اسب', 'شهر', 'فرش', 'تخت', 'طلا', 'باد', 'کوه',
  'رود', 'چمن', 'خاک', 'سنگ', 'نور', 'موج', 'گرگ', 'خرس', 'گاو', 'شتر', 'ببر', 'بره',
  'نمک', 'شکر', 'هلو', 'آلو', 'پلو', 'تشک', 'کفش', 'دیگ',
  // Chapter 1 curated family additions (L3/L6/L8/L9/L13/L16/L17/L18/L19)
  'کاج', 'شاه', 'راه', 'زنگ', 'توت', 'پدر', 'پسر', 'سوپ', 'کوه', 'شهر', 'مزه'
];
const EARLY_ONBOARDING_TARGET_3 = EARLY_ONBOARDING_TARGET_3_RAW
  .map(w => normalizeWord(w))
  .filter((w, i, a) => a.indexOf(w) === i && EASY_TARGET_3.indexOf(w) !== -1);

// ── Chapter 2 (L21–L50): concrete-everyday filter & Amirza cohesion engine ─────
// Runtime-only filtering/scoring inside js/state.js: words.js and tools/wordbank/
// stay byte-identical, so demoted abstract/dry words still count as bonus words.
// Designed so Phase 3 can reuse the same machinery for L51–L200.
const CONCRETE_FILTER_MIN_LEVEL = 21;
const CONCRETE_FILTER_MAX_LEVEL = 50;

const CONCRETE_DEMOTED_WORDS_RAW = [
  // 4-letter abstract / adjective / dry tails (audit list)
  'سفید', 'سیاه', 'بنفش', 'بزرگ', 'کوچک', 'آسان', 'آزاد', 'تازه', 'تمیز', 'خالی',
  'خسته', 'دنیا', 'راحت', 'زیبا', 'سالم', 'قشنگ', 'جدید', 'تشنه', 'گران', 'عالی',
  'درست', 'روشن', 'ساده', 'سریع', 'شروع', 'آرام', 'پیدا', 'بالا', 'باور', 'بهتر',
  'بهره', 'بهشت', 'جالب', 'جرات', 'نجات', 'خدمت', 'شادی', 'نگاه', 'ویژه', 'تلاش',
  'لایه', 'تصور', 'اصلی', 'باقی', 'توان', 'بینش', 'مودب', 'راضی', 'بیمه', 'مربع',
  'مثلث', 'نقطه', 'گوشه', 'ردیف', 'مرکز', 'قطعه', 'فویل', 'گلسر', 'خلال', 'تسمه',
  'اردو', 'دلقک', 'الاغ',
  // extra abstract / event / adjective 4-letter tails
  'کلمه', 'جمله', 'خنده', 'بوسه', 'پیام', 'هفته', 'تولد', 'جواب', 'بازی', 'خواب',
  'ورزش', 'جوان', 'گرما', 'سرما',
  // 3-letter dry / abstract Tier-1/2 tokens (audit list)
  'اشک', 'سخت', 'ترس', 'راز', 'خطر', 'سال', 'سبک', 'ظرف', 'زیپ', 'چیز', 'سود',
  'بند', 'جفت', 'شکل', 'درد', 'رمز', 'خشم', 'روح', 'دکل', 'ذوق', 'شغل', 'سخن',
  'سند', 'سهم', 'شرح', 'شرق', 'شعر', 'جهت', 'جهش', 'حکم', 'درک', 'دما', 'ذهن',
  'رشد', 'رقم', 'روش', 'شوک', 'منچ', 'ژله', 'تیپ', 'جنس', 'بغل', 'هال', 'مطب', 'دکه',
  // extra abstract / adjective 3-letter tails
  'گرم', 'سرد', 'نرم', 'سبز', 'زرد', 'آبی', 'خوب', 'داغ', 'باز', 'پاک', 'شاد',
  'شیک', 'تند', 'تنگ', 'خوش', 'زور', 'نصف', 'وسط', 'صبح', 'روز', 'وقت', 'کار',
  'کمک', 'عدد', 'صدا', 'فصل', 'جشن', 'طعم', 'خبر', 'تکه', 'قدم', 'وزن', 'گره',
  'قصه', 'تپش', 'جوش', 'رقص', 'صبر', 'درس', 'هوا', 'مزه'
];
const CONCRETE_DEMOTED_SET = new Set(CONCRETE_DEMOTED_WORDS_RAW.map(w => normalizeWord(w)));

// Curated concrete everyday Tier-2 subset allowed in L31–L50. Strictly
// intersected with the real Tier-2 pools at init (missing words are ignored).
const CONCRETE_TIER2_RAW = [
  // 3-letter Tier-2 concrete nouns
  'دره', 'تپه', 'آهو', 'کشک', 'اره', 'بام', 'چاه', 'نخل', 'دسر', 'کته', 'چلو', 'تیر',
  'تبر', 'بیل', 'ساز', 'تار', 'میخ', 'پیچ', 'پمپ', 'فلز', 'آهن', 'تور', 'گلو', 'شکم',
  'چکش', 'نفت', 'سیخ', 'کاخ', 'پشم', 'پفک', 'تاب', 'تله', 'بدن', 'خوک', 'چرم', 'دبه',
  'تاس', 'بتن', 'خال', 'وان', 'علف', 'جغد', 'غاز', 'قاب', 'یقه', 'مژه', 'ورق', 'بوق',
  'قفس', 'حوض', 'طبل', 'لیف',
  // 4-letter Tier-2 concrete nouns
  'سبزه', 'چشمه', 'برکه', 'لاله', 'ریشه', 'دانه', 'هسته', 'بلبل', 'سوسک', 'گوزن',
  'لانه', 'کندو', 'پیله', 'زرشک', 'سرکه', 'نبات', 'خمیر', 'رشته', 'کرفس', 'کوکو',
  'کتلت', 'کنجد', 'تمشک', 'پونه', 'کتری', 'سفره', 'تنور', 'شیشه', 'پرده', 'تخته',
  'سوزن', 'کیسه', 'کلبه', 'بندر', 'موزه', 'بازو', 'دهان', 'بینی', 'بوته', 'کرسی',
  'پشمک', 'نرگس', 'ماسه', 'شبنم', 'کویر', 'هلال', 'پلنگ', 'نهنگ', 'کوسه', 'خفاش',
  'وانت', 'شوید', 'زیره', 'شلیل', 'سنگک', 'کوزه', 'دیزی', 'بلور', 'بشکه', 'ترمز',
  'پدال', 'پریز', 'نرده', 'کوله', 'کارد', 'پاکت', 'موکت', 'گلیم', 'تایر', 'ابکش',
  'رنده', 'گیره', 'شربت', 'پنبه', 'نوار', 'پوشه', 'نامه', 'تمبر', 'پازل', 'شلنگ',
  'لوله', 'پشتی', 'کوسن', 'پارچ', 'قایق', 'تونل', 'تراس', 'چانه', 'روده', 'سبیل',
  'برگه', 'مدال', 'ستون', 'بخار', 'چادر', 'دامن', 'گلاب', 'پرچم', 'دنده', 'کاشی',
  'میله', 'هیزم', 'پنکه', 'سینی', 'دکمه', 'سویا', 'ارده', 'پاکن', 'ویلا', 'سالن',
  'شهرک', 'تبلت', 'کابل', 'فیوز', 'مودم', 'بوفه', 'بالن', 'کالا', 'پلاک', 'گنبد',
  'گونی', 'پودر', 'توری', 'پنجه', 'خلیج', 'صحرا', 'غنچه', 'صخره', 'ساقه', 'عقاب',
  'کلاغ', 'عقرب', 'قوطی', 'صافی', 'لحاف', 'ژاکت', 'معده', 'خطکش', 'نقشه', 'معدن',
  'زغال', 'غواص', 'شعله', 'عدسی', 'اژیر', 'قالب', 'مخزن', 'حشره', 'حصار', 'غرفه',
  'مخمل', 'دلار', 'پوند', 'گالن', 'کیلو', 'بوکس', 'عضله', 'راکت', 'وزنه', 'خوشه',
  'لیتر', 'بهمن', 'فیله', 'غزال', 'لکلک', 'کباب', 'همسر', 'خانم'
];

// ── Chapter 3 (L51–L100): length-5 concrete filter & concrete Tier-3 allowlist ──
// Runtime-only (words.js stays untouched). The 5-letter demoted set covers the
// audit's abstract/dry/archaic/rare-letter Tier-1/2 tokens plus a few extra dry
// 5-letter adjectives/event nouns; 3/4-letter demotions reuse CONCRETE_DEMOTED_SET.
const CONCRETE_DEMOTED_5_WORDS_RAW = [
  'آرامش', 'آرایش', 'آزادی', 'آسایش', 'آسوده', 'آشکار', 'آگاهی', 'آینده', 'اسباب', 'استان',
  'اخلاق', 'اداره', 'اراده', 'امنیت', 'آموزش', 'احساس', 'انصاف', 'انسان', 'مرحله', 'فاصله',
  'منطقه', 'مقدار', 'هزینه', 'کنترل', 'کابوس', 'تصویر', 'اتصال', 'اتفاق', 'ارتقا', 'ارسال',
  'اساسی', 'اشاره', 'اصلاح', 'اضافه', 'اطلاع', 'اعلام', 'اقدام', 'امانت', 'انجمن', 'اهمیت',
  'ایمنی', 'استرس', 'افسوس', 'افکار', 'بودجه', 'تعطیل', 'تخفیف', 'شماره', 'دایره', 'اندام',
  'ژنتیک', 'آلرژی', 'رطوبت', 'تراکت', 'اسکلت', 'فینال', 'استیل',
  'خاموش', 'تاریک', 'کوتاه', 'نزدیک', 'ارزان', 'سنگین', 'آماده', 'بیمار', 'گرسنه',
  'پرواز', 'طوفان', 'کنسرت', 'لبخند', 'دقیقه', 'پاییز'
];
const CONCRETE_DEMOTED_5_SET = new Set(CONCRETE_DEMOTED_5_WORDS_RAW.map(w => normalizeWord(w)));

// Curated concrete everyday Tier-3 allow-subset (3/4/5 letters). Harsh/abstract/
// obscure Tier-3 words (خلا، قوس، بخت، جلا، جلد، جوی، لطمه، طعنه، قرعه، تردد، سقوط،
// شتاب، شعار، شعاع، صنعت، ظاهر، عبور، مانع، محور، پناه، رباط، بخیه، واگن، کانو،
// شاسی، توده، روند، نماد، گردش، نگرش، گذار، پوزش، پیشه، مصرف، مدار ...) are
// excluded by omission. Intersected with the real Tier-3 pools at init.
const CONCRETE_TIER3_RAW = [
  // 3-letter concrete Tier-3
  'سیم', 'سوت', 'موم', 'دام', 'کاه', 'شاخ', 'چنگ', 'بوم', 'کله', 'دشت', 'سیل', 'خار',
  'تنه', 'قله', 'غار', 'ملخ', 'صدف', 'لپه', 'ارگ', 'ناف', 'تره', 'پلک', 'لبو', 'سرو',
  'ران', 'جگر', 'عصا', 'حنا', 'ساق', 'قیف', 'لاک', 'سکو', 'ریل',
  // 4-letter concrete Tier-3
  'سوسن', 'شیره', 'بلوک', 'روکش', 'لنگر', 'دیسک', 'تگرگ', 'شهاب', 'فلوت', 'تنبک', 'مهره',
  'فلکه', 'باجه', 'پماد', 'فرنی', 'سمنو', 'خردل', 'سفال', 'پارو', 'جوهر', 'ترشک', 'میخک',
  'پوره', 'شغال', 'قاطر', 'شلغم', 'صیاد', 'بلوط', 'مقوا', 'وصله', 'قیسی', 'مفصل', 'تیغه',
  'قطاب', 'سنجد', 'جرقه', 'دریل', 'واکس', 'مایو', 'انبر', 'فسیل', 'چروک', 'کلوخ', 'پوکه',
  'چرخک', 'اهرم', 'بساط', 'بقچه', 'واشر', 'غلتک', 'ماله', 'کوره', 'کوبه', 'تراز', 'قنات',
  'همزن', 'ترنج', 'غوره', 'سرخس', 'نهال', 'افعی', 'گاری', 'واحه', 'پستو', 'سرمه', 'برفک',
  'شیار', 'مرهم', 'نگین', 'هاله', 'گوهر', 'گودی', 'انگل', 'باله', 'ردپا', 'ریزه', 'زیور',
  'گنجه', 'پوشک',
  // 5-letter concrete Tier-3
  'جوانه', 'دهانه', 'گلزار', 'کفتار', 'سرشیر', 'کابین', 'آبپاش', 'ملوان', 'کاموا', 'گودال',
  'النگو', 'کفپوش', 'دهکده', 'روپوش', 'شومیز', 'کراکر', 'شوربا', 'سربند', 'فواره', 'پولکی',
  'فرفره', 'ریحان', 'شقایق', 'صنوبر', 'قمقمه', 'اطلسی', 'گرداب', 'چغاله', 'چاشنی', 'کپسول',
  'رختکن', 'موچین', 'ایوان', 'بامبو', 'پوسته', 'کاردک', 'پلوپز', 'ملحفه', 'خرطوم', 'جاجیم',
  'چلچله', 'تریلی', 'گردنه', 'کهربا', 'آبرنگ', 'بلیزر', 'قندیل', 'مخروط', 'گدازه', 'پهپاد',
  'گوگرد', 'سوپاپ'
];

let concretePoolsReady = false;
const CONCRETE_TIER1_BY_LEN = { 3: [], 4: [] };
const CONCRETE_TIER2_BY_LEN = { 3: [], 4: [] };
const PHASE3_CONCRETE_TIER1_BY_LEN = { 3: [], 4: [], 5: [] };
const PHASE3_CONCRETE_TIER2_BY_LEN = { 3: [], 4: [], 5: [] };
const PHASE3_CONCRETE_TIER3_BY_LEN = { 3: [], 4: [], 5: [] };
// Convenience alias for the concrete Tier-3 allowlist (same arrays as PHASE3_*).
const CONCRETE_TIER3_BY_LEN = PHASE3_CONCRETE_TIER3_BY_LEN;
function ensureConcretePools() {
  if (concretePoolsReady) return;
  try { fillTierPoolsFromTargets(); } catch (e) { /* board-engine not loaded yet */ }
  const tier2Raw = CONCRETE_TIER2_RAW.map(w => normalizeWord(w));
  [3, 4].forEach(len => {
    const tier1 = TARGET_TIER_POOLS[len][1] || [];
    const tier2 = TARGET_TIER_POOLS[len][2] || [];
    CONCRETE_TIER1_BY_LEN[len] = tier1.filter(w => !CONCRETE_DEMOTED_SET.has(w));
    const curated = [];
    const seen = new Set();
    tier2Raw.forEach(w => {
      if (w.length !== len || seen.has(w)) return;
      if (tier2.indexOf(w) !== -1 && !CONCRETE_DEMOTED_SET.has(w)) { seen.add(w); curated.push(w); }
    });
    CONCRETE_TIER2_BY_LEN[len] = curated;
  });
  // Phase-3 pools: lengths 3/4 reuse the Phase-2 concrete pools; length 5 adds
  // its own concrete filter, and Tier 3 is restricted to the curated allowlist.
  const tier3Raw = CONCRETE_TIER3_RAW.map(w => normalizeWord(w));
  [3, 4, 5].forEach(len => {
    if (len === 5) {
      const t1 = TARGET_TIER_POOLS[5][1] || [];
      const t2 = TARGET_TIER_POOLS[5][2] || [];
      PHASE3_CONCRETE_TIER1_BY_LEN[5] = t1.filter(w => !CONCRETE_DEMOTED_5_SET.has(w) && !CONCRETE_DEMOTED_SET.has(w));
      PHASE3_CONCRETE_TIER2_BY_LEN[5] = t2.filter(w => !CONCRETE_DEMOTED_5_SET.has(w) && !CONCRETE_DEMOTED_SET.has(w));
    } else {
      PHASE3_CONCRETE_TIER1_BY_LEN[len] = CONCRETE_TIER1_BY_LEN[len].slice();
      PHASE3_CONCRETE_TIER2_BY_LEN[len] = CONCRETE_TIER2_BY_LEN[len].slice();
    }
    const t3pool = TARGET_TIER_POOLS[len][3] || [];
    const allowed = [];
    const seen3 = new Set();
    tier3Raw.forEach(w => {
      if (w.length !== len || seen3.has(w)) return;
      if (t3pool.indexOf(w) === -1) return;
      if (len === 5 && (CONCRETE_DEMOTED_5_SET.has(w) || CONCRETE_DEMOTED_SET.has(w))) return;
      if (len < 5 && CONCRETE_DEMOTED_SET.has(w)) return;
      seen3.add(w);
      allowed.push(w);
    });
    PHASE3_CONCRETE_TIER3_BY_LEN[len] = allowed;
  });
  concretePoolsReady = true;
}

// Lightweight everyday theme tags for concrete Tier-1 / curated Tier-2 words.
const AMIRZA_THEME_WORDS_RAW = {
  food: 'نان نمک شکر چای سیب موز توت هلو آلو کیک سیر سوپ پلو قند کره عسل دوغ غذا کدو ' +
    'کباب پنیر ماست برنج خرما گردو پسته خیار کاهو هویج گوجه انار انبه لیمو پیاز فلفل ' +
    'کشمش نخود مربا ترشی خامه املت گندم میگو دلمه کیوی لواش تخمه قاشق کاسه تابه چاقو ' +
    'قیچی قوری دیگ تنور سفره سرکه نبات خمیر کشک چلو کته دسر کتلت کوکو کرفس کنجد تمشک ' +
    'شربت زرشک زیره شوید سنگک دیزی حلوا سماق نعنا فندق قارچ حلیم قیمه کتری کوزه پارچ ' +
    'سینی پفک سویا ارده بوفه',
  nature: 'کوه رود چمن خاک سنگ نور ماه موج ابر برف برگ باغ دره تپه نخل چاه درخت جنگل ' +
    'دریا زمین گیاه شاخه میوه لاله ریشه دانه هسته سبزه بوته صحرا خلیج صخره ساقه غنچه ' +
    'شبنم ماسه کویر هلال بهمن باران ستاره خورشید آسمان ساحل چشمه برکه جوی کاه علف تنه ' +
    'خار قله دشت غار صدف زغال شعله بخار',
  animals: 'گرگ خرس گاو اسب شتر موش مار فیل ببر شیر بره مرغ پشه مگس کرم خوک جغد غاز ' +
    'طوطی گربه اردک خروس جوجه میگو بلبل سوسک گوزن پلنگ نهنگ کوسه خفاش عقاب کلاغ عقرب ' +
    'آهو غزال لکلک شغال قاطر افعی',
  home: 'میز تخت فرش مبل پتو تشک چتر کفش کیف چوب کمد جیب شال سبد توپ سکه جام پله برج ' +
    'اتو برس شمع قفل تاج چرخ ساک چسب کشو سطل قلم قلب طلا عطر قرص کلید تلفن بالش مداد ' +
    'کتاب دفتر جارو لباس بلوز خانه دکان کلاس جاده کوچه شیشه پرده تخته سوزن کیسه کلبه ' +
    'بشکه پدال پریز نرده کوله کارد پاکت موکت گلیم تایر ابکش رنده گیره پنبه نوار پوشه ' +
    'نامه تمبر پازل شلنگ لوله پشتی کوسن پارچ چادر دامن گلاب پرچم ستون هیزم پنکه سینی ' +
    'کاشی دکمه چراغ ساعت طناب جعبه کاغذ قفسه قالی روغن اجاق صندل اتاق حیاط حمام قلعه ' +
    'محله قطار بطری قفس حوض طبل قاب تله میخ تبر بیل اره تیر پیچ پمپ فلز آهن چکش سیخ ' +
    'کاخ تور نفت ساز تار بوق لیف دبه خال وان تاب کوزه بلور دیزی کتری تنور سفره پاکت ' +
    'قالب مخزن قوطی صافی لحاف',
  body: 'دست چشم گوش کمر ریش پشت پدر پسر مرد نوه بچه قلب مغز عمو عمه جیب شال کفش ' +
    'کلاه لباس بلوز شانه گردن ابرو گونه چهره زبان سینه زانو پوست ناخن مژه یقه چکمه ' +
    'عینک چادر دامن ژاکت پنجه دکمه سبیل چانه روده معده عضله بازو دهان بینی',
  city: 'شهر جاده کوچه پارک بانک کشتی مترو قطار بندر موزه هتل دکان کلاس قلعه محله ' +
    'تونل تراس ویلا سالن شهرک کابل پلاک گنبد خلیج ساحل قایق تایر چرخ بازار پل'
};
// Phase 3: length-5-only theme tags (separate table so existing 3/4-letter
// entries in AMIRZA_THEME_WORDS_RAW and all L21–L50 scores stay byte-identical).
const AMIRZA_THEME_WORDS_LEN5_RAW = {
  food: 'شکلات سالاد ناهار خوراک بادام سوسیس بستنی بامیه آدامس نارنج انگور آلوچه شاتوت ' +
    'گلکلم فلافل خورشت نیمرو الویه زیتون لوبیا گلابی انجیر گیلاس خربزه گشنیز ترخون ' +
    'آویشن وانیل لواشک تربچه کلوچه سوهان کوفته دمنوش تهچین بربری موسیر کنسرو سرشیر ' +
    'شوربا پولکی ریحان چغاله چاشنی کراکر قمقمه',
  nature: 'باران آسمان ستاره آفتاب آبشار باغچه گلبرگ شکوفه بنفشه جزیره یاسمن گلزار ' +
    'دهانه گودال فواره گرداب شقایق صنوبر اطلسی پوسته گردنه کهربا قندیل مخروط جوانه ' +
    'خورشید صحرا چشمه برکه لاله ریحان سرخس نهال واحه گدازه تگرگ شهاب غوره ترنج',
  animals: 'پرنده زنبور میمون خرچنگ مورچه تمساح طاووس حلزون قناری کبوتر خرگوش روباه ' +
    'گنجشک سنجاب دلفین پرستو شاهین کرگدن زرافه گوریل پاندا همستر گورخر کفتار ملخ ' +
    'صدف شغال قاطر افعی عقاب کلاغ عقرب غزال لکلک غواص کوسه نهنگ پلنگ خفاش بلبل ' +
    'سوسک گوزن آهو',
  home: 'لیوان چنگال جوراب شلوار دستکش یخچال دیوار فنجان آستین مسواک پنجره سماور ' +
    'چمدان شامپو خودرو کارتن فلاسک کفگیر انبار مجسمه بخاری پارچه پیاله تابلو هدفون ' +
    'باتری صندلی بشقاب صابون جلیقه مقنعه سنجاق ماژیک عروسک ملاقه ساطور صندوق قندان ' +
    'سفینه کنتور پالتو بالکن راهرو کتانی روسری فریزر کبریت زنجیر پوتین ملافه نیمکت ' +
    'فانوس منگنه سرسره لوستر پوشاک پوستر چاپگر تالار سنتور پاشنه عمارت ویلچر درپوش ' +
    'سرپوش روبان اسکاج توالت ابزار گلدان کفپوش روپوش شومیز سربند پلوپز کاردک ملحفه ' +
    'خرطوم جاجیم تریلی بلیزر کابین ایوان کپسول رختکن آبرنگ پماد کوره غلتک واشر ماله ' +
    'کوبه قنات همزن باجه فلکه دیسک بلوک لنگر روکش مقوا بقچه سفال پارو دریل انبر ' +
    'چرخک اهرم بساط تراز پوکه کلوخ شیشه پرده تخته سوزن کیسه کلبه بشکه پدال پریز ' +
    'نرده کوله کارد پاکت موکت گلیم تایر ابکش رنده گیره پنبه نوار پوشه نامه تمبر ' +
    'پازل شلنگ لوله پشتی کوسن پارچ چادر دامن گلاب پرچم ستون هیزم پنکه سینی کاشی ' +
    'دکمه چراغ ساعت طناب جعبه کاغذ قفسه قالی روغن اجاق صندل اتاق حیاط حمام قلعه ' +
    'محله قطار بطری قفس حوض طبل قاب تله میخ تبر بیل اره تیر پیچ پمپ فلز آهن چکش ' +
    'سیخ کاخ تور نفت ساز تار بوق لیف دبه خال وان تاب کوزه بلور دیزی کتری تنور سفره',
  body: 'دندان انگشت بالشت شانه گردن ابرو گونه چهره زبان سینه زانو پوست ناخن مژه ' +
    'یقه چکمه عینک ژاکت پنجه سبیل چانه روده معده عضله بازو دهان بینی قلب مغز کمر ' +
    'ریش پشت دست چشم گوش کلاه لباس بلوز',
  city: 'شهر جاده کوچه پارک بانک کشتی مترو بندر موزه هتل دکان کلاس تونل تراس ویلا ' +
    'سالن شهرک پلاک گنبد خلیج ساحل قایق بازار پاساژ مزرعه بقالی گاراژ مغازه بلوار ' +
    'سفینه اسکله تالار عمارت دهکده گردنه قنات واحه تریلی خودرو ماشین تاکسی موتور ' +
    'قطار قایق کشتی جزیره'
};
const WORD_THEME_TAGS = (function buildThemeTags() {
  const map = new Map();
  Object.keys(AMIRZA_THEME_WORDS_RAW).forEach(theme => {
    AMIRZA_THEME_WORDS_RAW[theme].split(/\s+/).forEach(raw => {
      const w = normalizeWord(raw);
      if (!w) return;
      if (!map.has(w)) map.set(w, []);
      const tags = map.get(w);
      if (tags.indexOf(theme) === -1) tags.push(theme);
    });
  });
  Object.keys(AMIRZA_THEME_WORDS_LEN5_RAW).forEach(theme => {
    AMIRZA_THEME_WORDS_LEN5_RAW[theme].split(/\s+/).forEach(raw => {
      const w = normalizeWord(raw);
      if (!w || w.length !== 5) return;
      if (!map.has(w)) map.set(w, []);
      const tags = map.get(w);
      if (tags.indexOf(theme) === -1) tags.push(theme);
    });
  });
  return map;
})();

// Reusable Amirza Cohesion Scorer (L21–L50 now, L51–L200 in Phase 3).
// Five signals: same-start family, rhyme/shared 2-letter ending, semantic theme,
// tight letter overlap + 3↔4 prefix bridges, and (caller-side) recency penalty.
// Hard cohesion guarantee: ok === true only when the set satisfies at least one
// verifiable rule (all same-start, >=3 same-start, dual same-start pairs, rhyme
// family, or semantic theme) — completely disconnected sets are rejected.
function evaluateAmirzaCohesion(rawWords) {
  const list = [];
  const seen = new Set();
  (Array.isArray(rawWords) ? rawWords : []).forEach(raw => {
    const w = normalizeWord(String(raw || ''));
    if (w && !seen.has(w)) { seen.add(w); list.push(w); }
  });
  const n = list.length;
  const res = {
    ok: false, score: 0, count: n, rule: 'none',
    allSameStart: false, sameStartMax: 0, sameStartFamily: false, dualPairs: false,
    dominantStart: '', startCounts: {},
    rhymeFamily: false, rhymePairs: 0, maxRhyme: 0,
    themeFamily: false, themeMatches: 0, maxTheme: 0, themes: [],
    bridges: 0, sharedLetters: 0, distinctLetters: 0, totalLetters: 0
  };
  if (!n) return res;
  if (n === 1) {
    res.ok = true;
    res.rule = 'single';
    res.dominantStart = list[0][0];
    res.sameStartMax = 1;
    res.startCounts[list[0][0]] = 1;
    res.score = 10;
    return res;
  }

  // 1) Same-start family
  const startCounts = {};
  list.forEach(w => { const ch = w[0]; startCounts[ch] = (startCounts[ch] || 0) + 1; });
  res.startCounts = startCounts;
  let maxStart = 0, dominant = '';
  Object.keys(startCounts).forEach(ch => {
    if (startCounts[ch] > maxStart) { maxStart = startCounts[ch]; dominant = ch; }
  });
  res.sameStartMax = maxStart;
  res.dominantStart = dominant;
  res.allSameStart = n >= 2 && maxStart === n;
  res.sameStartFamily = maxStart >= 3 || res.allSameStart;
  const pairStarts = Object.keys(startCounts).filter(ch => startCounts[ch] >= 2);
  res.dualPairs = n >= 4 && pairStarts.length >= 2;

  // 2) Rhyme / shared 2-letter ending
  const endCounts = {};
  list.forEach(w => {
    if (w.length < 3) return;
    const end = w.slice(-2);
    endCounts[end] = (endCounts[end] || 0) + 1;
  });
  let maxEnd = 0;
  res.rhymePairs = 0;
  Object.keys(endCounts).forEach(end => {
    const c = endCounts[end];
    if (c > maxEnd) maxEnd = c;
    res.rhymePairs += c * (c - 1) / 2;
  });
  res.maxRhyme = maxEnd;
  res.rhymeFamily = maxEnd >= 2;

  // 3) Semantic theme match
  const themeCounts = {};
  list.forEach(w => {
    const tags = WORD_THEME_TAGS.get(w);
    if (!tags) return;
    tags.forEach(tag => { themeCounts[tag] = (themeCounts[tag] || 0) + 1; });
  });
  let maxTheme = 0;
  Object.keys(themeCounts).forEach(tag => { if (themeCounts[tag] > maxTheme) maxTheme = themeCounts[tag]; });
  res.maxTheme = maxTheme;
  res.themes = Object.keys(themeCounts).filter(tag => themeCounts[tag] === maxTheme && maxTheme >= 2);
  res.themeMatches = maxTheme;
  res.themeFamily = maxTheme >= 2;

  // 4) Tight letter overlap & 3↔4 prefix bridges
  const letters = new Set();
  let totalLetters = 0;
  list.forEach(w => { totalLetters += w.length; for (let i = 0; i < w.length; i++) letters.add(w[i]); });
  res.totalLetters = totalLetters;
  res.distinctLetters = letters.size;
  res.sharedLetters = totalLetters - letters.size;
  let bridges = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = list[i], b = list[j];
      let prefix = 0;
      const lim = Math.min(a.length, b.length);
      while (prefix < lim && a[prefix] === b[prefix]) prefix++;
      const shortLen = Math.min(a.length, b.length), longLen = Math.max(a.length, b.length);
      if (shortLen === 3 && longLen === 4 && (prefix >= 3 || (prefix >= 2 && (a.slice(0, 3) === b.slice(0, 3) || a.slice(0, 2) === b.slice(0, 2))))) {
        bridges += 2;
      } else if (shortLen === 4 && longLen === 5 && (prefix >= 4 || (prefix >= 3 && (a.slice(0, 4) === b.slice(0, 4) || a.slice(0, 3) === b.slice(0, 3))))) {
        bridges += 2;
      } else if (shortLen === 3 && longLen === 5 && (prefix >= 3 || (prefix >= 2 && (a.slice(0, 3) === b.slice(0, 3) || a.slice(0, 2) === b.slice(0, 2))))) {
        bridges += 2;
      } else if (prefix >= 2) {
        bridges += 1;
      }
    }
  }
  res.bridges = bridges;

  let score = 0;
  if (res.allSameStart) score += 120;
  else if (res.sameStartMax >= 3) score += 80;
  else if (res.dualPairs) score += 68;
  else if (pairStarts.length >= 1) score += 18;
  score += Math.min(res.rhymePairs, 6) * 16 + (res.rhymeFamily ? 20 : 0);
  score += Math.min(res.maxTheme, 5) * 12 + (res.themeFamily ? 14 : 0);
  score += bridges * 9;
  score += res.sharedLetters * 5 - res.distinctLetters * 2;
  res.score = score;

  if (res.allSameStart) res.rule = 'all-same-start';
  else if (res.sameStartMax >= 3) res.rule = 'three-same-start';
  else if (res.dualPairs) res.rule = 'dual-same-start-pairs';
  else if (res.rhymeFamily) res.rule = 'rhyme-family';
  else if (res.themeFamily) res.rule = 'semantic-theme';
  res.ok = res.allSameStart || res.sameStartMax >= 3 || res.dualPairs || res.rhymeFamily || res.themeFamily;
  return res;
}

function isConcreteCampaignLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  return lv >= CONCRETE_FILTER_MIN_LEVEL && lv <= CONCRETE_FILTER_MAX_LEVEL;
}

// Maximum Tier-2 words allowed on one stage in the Chapter 2 band.
function maxTier2ForLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  if (!isConcreteCampaignLevel(lv)) return Infinity;
  if (lv <= 30) return 0;
  if (lv <= 45) return 1;
  return 2;
}

// ── Chapter 3 (L51–L100): smart tier caps + 4-mode rotating cohesion picker ──
function isPhase3CampaignLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  return lv >= 51 && lv <= 100;
}

// Smart Phase-3 tier caps (strictly L51–L100). Always at least 2 Tier-1 words,
// max 2 Tier-2 words, and a staged Tier-3 cap: 0 (L51–61), 1 (L62–80), 2 (L81–100).
function phase3TierCaps(levelNum) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 51 && lv <= 100)) return null;
  if (lv <= 61) return { maxTier2: 2, maxTier3: 0, minTier1: 2 };
  if (lv <= 80) return { maxTier2: 2, maxTier3: 1, minTier1: 2 };
  return { maxTier2: 2, maxTier3: 2, minTier1: 2 };
}

// Deterministic 4-way preferred cohesion rotation across L51–L100.
function phase3PreferredMode(levelNum) {
  const lv = Math.floor(Number(levelNum));
  const idx = ((lv - 51) % 4 + 4) % 4;
  return ['start', 'dual', 'rhyme', 'theme'][idx];
}

function phase3PreferredRule(levelNum) {
  const lv = Math.floor(Number(levelNum));
  const mode = phase3PreferredMode(lv);
  if (mode === 'start') {
    const cycle = Math.floor((lv - 51) / 4);
    return cycle % 2 === 0 ? 'all-same-start' : 'three-same-start';
  }
  if (mode === 'dual') return 'dual-same-start-pairs';
  if (mode === 'rhyme') return 'rhyme-family';
  return 'semantic-theme';
}

// ── Chapter 4 (L101–L150): concrete pools + rotating cohesion + Band-3 ease ──
function isPhase4CampaignLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  return lv >= 101 && lv <= 150;
}

// Smart Phase-4 tier caps (strictly L101–L150). Always at least 2 Tier-1 words,
// max 2 Tier-2 words, and a two-step Tier-3 cap: 1 (L101–L115), 2 (L116–L150).
// L151+ keeps the legacy tier mix untouched.
function phase4TierCaps(levelNum) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 101 && lv <= 150)) return null;
  if (lv <= 115) return { maxTier2: 2, maxTier3: 1, minTier1: 2 };
  return { maxTier2: 2, maxTier3: 2, minTier1: 2 };
}

// Seamless continuation of the (lv - 51) % 4 rotation across L101–L150 so there
// is no boundary repeat between L100 and L101. Phase-3 helpers stay untouched.
function phase4PreferredMode(levelNum) {
  const lv = Math.floor(Number(levelNum));
  const idx = ((lv - 51) % 4 + 4) % 4;
  return ['start', 'dual', 'rhyme', 'theme'][idx];
}

function phase4PreferredRule(levelNum) {
  const lv = Math.floor(Number(levelNum));
  const mode = phase4PreferredMode(lv);
  if (mode === 'start') {
    const cycle = Math.floor((lv - 51) / 4);
    return cycle % 2 === 0 ? 'all-same-start' : 'three-same-start';
  }
  if (mode === 'dual') return 'dual-same-start-pairs';
  if (mode === 'rhyme') return 'rhyme-family';
  return 'semantic-theme';
}

// ── Chapter 5 (L151–L200) + permanent Endless (L201+) protection ────────────
// Concrete pools, rotating 4-mode cohesion and the Band-3 live ease floor now
// extend permanently to every lv >= 151. L1–L150 stay untouched.
function isPhase5CampaignLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  return lv >= 151;
}

// Smart Phase-5 tier caps (strictly lv >= 151). Always at least 2 Tier-1 words,
// max 2 Tier-2 words, and a two-step Tier-3 cap: 1 (L151–L170), 2 (L171+ &
// Endless L201+).
function phase5TierCaps(levelNum) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 151)) return null;
  if (lv <= 170) return { maxTier2: 2, maxTier3: 1, minTier1: 2 };
  return { maxTier2: 2, maxTier3: 2, minTier1: 2 };
}

// Seamless continuation of the (lv - 51) % 4 rotation forever (zero boundary
// repeat between L150/L151 and L200/L201). Phase-3/4 helpers stay untouched.
function phase5PreferredMode(levelNum) {
  const lv = Math.floor(Number(levelNum));
  const idx = ((lv - 51) % 4 + 4) % 4;
  return ['start', 'dual', 'rhyme', 'theme'][idx];
}

function phase5PreferredRule(levelNum) {
  const lv = Math.floor(Number(levelNum));
  const mode = phase5PreferredMode(lv);
  if (mode === 'start') {
    const cycle = Math.floor((lv - 51) / 4);
    return cycle % 2 === 0 ? 'all-same-start' : 'three-same-start';
  }
  if (mode === 'dual') return 'dual-same-start-pairs';
  if (mode === 'rhyme') return 'rhyme-family';
  return 'semantic-theme';
}

// Seeded cohesive concrete picker for L21–L50 (delegated from pickStaticTargetWords).
// Samples K feasible candidate sets obeying: recency cooldown, tier caps, concrete
// filter, static-board capacity (totalAfter <= rows*cols). Keeps the best-scoring
// set by the Amirza scorer and returns null if no cohesive feasible set was found.
const _cohesiveWordCounts = new Map();
function pickCohesiveConcreteTargets(lengths, rng, excludeWords, levelNum, rows, capacity) {
  const list = Array.isArray(lengths) ? lengths : [];
  const totalSlots = list.length;
  if (!totalSlots) return [];
  ensureConcretePools();
  const lv = Math.floor(Number(levelNum));
  if (lv >= 51 && lv <= 100) {
    return pickPhase3CohesiveTargets(lengths, rng, excludeWords, levelNum, rows, capacity);
  }
  if (lv >= 101 && lv <= 150) {
    return pickPhase4CohesiveTargets(lengths, rng, excludeWords, levelNum, rows, capacity);
  }
  if (lv >= 151) {
    return pickPhase5CohesiveTargets(lengths, rng, excludeWords, levelNum, rows, capacity);
  }
  const plantedCount = Math.max(0, Math.min(totalSlots, Math.floor(Number(rows) || 0)));
  const cap = Math.max(0, Math.floor(Number(capacity) || 0));
  const excluded = new Set(Array.isArray(excludeWords) ? excludeWords : []);
  const mix = tierMixForLevel(lv);
  const tier2Cap = maxTier2ForLevel(lv);
  const usage = campaignTargetUsageCounts(lv);
  const usageOf = w => usage.get(w) || 0;
  const prevWords = campaignTargetHistory.get(lv - 1) || [];
  const prevCohesion = prevWords.length ? evaluateAmirzaCohesion(prevWords) : null;
  const prevDominant = prevCohesion ? prevCohesion.dominantStart : '';

  // Per-length shuffled concrete pools (Tier 1 concrete + curated Tier 2 concrete).
  const poolFor = (len, tier) => {
    if (tier === 1) return CONCRETE_TIER1_BY_LEN[len] || [];
    if (tier === 2) return CONCRETE_TIER2_BY_LEN[len] || [];
    return [];
  };
  const shuffledPools = {};
  [3, 4, 5].forEach(len => {
    [1, 2].forEach(tier => {
      const arr = poolFor(len, tier).slice();
      shuffleInPlace(arr, rng);
      shuffledPools[len + ':' + tier] = arr;
    });
  });

  const rollTier = () => {
    if (!mix) return 1;
    const roll = rng();
    let acc = 0;
    for (let t = 1; t <= 3; t++) {
      acc += mix[t - 1] || 0;
      if (roll < acc) return t;
    }
    return 1;
  };

  const countsOf = word => {
    let c = _cohesiveWordCounts.get(word);
    if (c) return c;
    c = {};
    for (let i = 0; i < word.length; i++) c[word[i]] = (c[word[i]] || 0) + 1;
    _cohesiveWordCounts.set(word, c);
    return c;
  };

  const themeKeys = Object.keys(AMIRZA_THEME_WORDS_RAW);

  function buildCandidate(mode) {
    const chosen = [];
    const used = new Set();
    const maxNeed = {};
    const plantedCounts = {};
    let tier2Used = 0;
    let curTotal = 0; // sum over letters of max(maxNeed, plantedCounts)

    // Pick an anchor for the requested cohesion mode from the longest concrete pool.
    let anchorStart = '';
    let anchorEnd = '';
    let anchorTheme = '';
    const longestLen = list.reduce((m, l) => (l > m ? l : m), 3);
    const anchorTier = tier2Cap > 0 && rng() < (mix ? mix[1] : 0) ? 2 : 1;
    const anchorPool = shuffledPools[longestLen + ':' + anchorTier] && shuffledPools[longestLen + ':' + anchorTier].length
      ? shuffledPools[longestLen + ':' + anchorTier]
      : (shuffledPools[longestLen + ':1'] || []);
    const anchorPoolFree = anchorPool.filter(w => !excluded.has(w));
    const anchorWord = anchorPoolFree.length
      ? anchorPoolFree[rng.int(anchorPoolFree.length)]
      : (anchorPool.length ? anchorPool[rng.int(anchorPool.length)] : '');
    if (mode === 'start') anchorStart = anchorWord ? anchorWord[0] : '';
    else if (mode === 'rhyme') anchorEnd = anchorWord && anchorWord.length >= 3 ? anchorWord.slice(-2) : '';
    else if (mode === 'theme') {
      const tags = anchorWord ? WORD_THEME_TAGS.get(anchorWord) : null;
      anchorTheme = tags && tags.length ? tags[rng.int(tags.length)] : themeKeys[rng.int(themeKeys.length)];
    }

    for (let i = 0; i < totalSlots; i++) {
      const len = list[i];
      const isPlanted = i < plantedCount;
      let desiredTier = rollTier();
      if (desiredTier > 2) desiredTier = 1;
      if (desiredTier === 2 && tier2Used >= tier2Cap) desiredTier = 1;
      const tierOrder = desiredTier === 2 ? [2, 1] : [1, 2];
      let picked = null;
      for (let ti = 0; ti < tierOrder.length && !picked; ti++) {
        const tier = tierOrder[ti];
        if (tier === 2 && tier2Used >= tier2Cap) continue;
        const pool = shuffledPools[len + ':' + tier] || [];
        if (!pool.length) continue;
        // Single-pass selection: keep the 3 best feasible words by
        // (cohesion preference desc, usage asc, seed order).
        const bestByPref = [];
        let topPref = -1;
        for (let k = 0; k < pool.length; k++) {
          const w = pool[k];
          if (used.has(w) || excluded.has(w)) continue;
          const c = countsOf(w);
          // Incremental static-capacity delta (O(word length)).
          let delta = 0;
          for (const ch in c) {
            const add = c[ch];
            const oldM = maxNeed[ch] || 0;
            const oldP = plantedCounts[ch] || 0;
            const oldC = oldM > oldP ? oldM : oldP;
            const newM = add > oldM ? add : oldM;
            const newP = oldP + (isPlanted ? add : 0);
            const newC = newM > newP ? newM : newP;
            delta += newC - oldC;
          }
          if (curTotal + delta > cap) continue;
          let pref = 0;
          if (mode === 'start' && anchorStart && w[0] === anchorStart) pref = 4;
          else if (mode === 'rhyme' && anchorEnd && w.length >= 3 && w.slice(-2) === anchorEnd) pref = 4;
          else if (mode === 'theme' && anchorTheme) {
            const tags = WORD_THEME_TAGS.get(w);
            if (tags && tags.indexOf(anchorTheme) !== -1) pref = 4;
          }
          if (pref < topPref) continue;
          if (pref > topPref) { topPref = pref; bestByPref.length = 0; }
          const use = Math.min(usageOf(w), 4);
          if (bestByPref.length < 3) {
            bestByPref.push({ w: w, c: c, use: use, tie: k });
            bestByPref.sort((a, b) => (a.use - b.use) || (a.tie - b.tie));
          } else {
            const last = bestByPref[2];
            if (use < last.use || (use === last.use && k < last.tie)) {
              bestByPref[2] = { w: w, c: c, use: use, tie: k };
              bestByPref.sort((a, b) => (a.use - b.use) || (a.tie - b.tie));
            }
          }
        }
        if (!bestByPref.length) continue;
        const topN = Math.min(bestByPref.length, topPref > 0 ? 3 : 2);
        picked = bestByPref[rng.int(topN)];
      }
      if (!picked) return null;
      const w = picked.w, c = picked.c;
      used.add(w);
      chosen.push(w);
      if (wordDifficultyTier(w) === 2) tier2Used++;
      for (const ch in c) {
        const add = c[ch];
        const oldM = maxNeed[ch] || 0;
        const oldP = plantedCounts[ch] || 0;
        const oldC = oldM > oldP ? oldM : oldP;
        const newM = add > oldM ? add : oldM;
        const newP = oldP + (isPlanted ? add : 0);
        maxNeed[ch] = newM;
        if (isPlanted) plantedCounts[ch] = newP;
        const newC = newM > newP ? newM : newP;
        curTotal += newC - oldC;
      }
    }
    return chosen;
  }

  function scoreCandidate(words) {
    const cohesion = evaluateAmirzaCohesion(words);
    if (!cohesion.ok) return null;
    let score = cohesion.score;
    for (let i = 0; i < words.length; i++) score -= Math.min(usageOf(words[i]), 4) * 6;
    // Soft anchor-family recency penalty: avoid repeating the exact same dominant
    // starting letter on consecutive levels when another strong family is available.
    if (prevDominant && cohesion.dominantStart === prevDominant && cohesion.sameStartMax >= 2) score -= 70;
    return { words: words, score: score, cohesion: cohesion };
  }

  let best = null;
  const SAMPLE_BUDGET = 24;
  for (let attempt = 0; attempt < SAMPLE_BUDGET; attempt++) {
    const roll = rng();
    const mode = roll < 0.46 ? 'start' : roll < 0.64 ? 'theme' : roll < 0.78 ? 'rhyme' : 'free';
    const cand = buildCandidate(mode);
    if (!cand) continue;
    const scored = scoreCandidate(cand);
    if (!scored) continue;
    if (!best || scored.score > best.score) best = scored;
    if (best.cohesion.allSameStart && best.cohesion.bridges >= 1 &&
        !(prevDominant && best.cohesion.dominantStart === prevDominant)) break;
  }
  // Exhaustive fallback: keep sampling cohesion-forcing modes until one lands.
  for (let attempt = 0; attempt < 240 && !best; attempt++) {
    const roll = rng();
    const mode = roll < 0.5 ? 'start' : roll < 0.8 ? 'theme' : 'rhyme';
    const cand = buildCandidate(mode);
    if (!cand) continue;
    const scored = scoreCandidate(cand);
    if (scored && (!best || scored.score > best.score)) best = scored;
  }
  return best ? best.words.slice() : null;
}

// Phase 3 cohesive concrete picker (L51–L100). Thin wrapper over the shared
// rotating picker core so Phase 3's caps/mode/rule computations stay identical.
function pickPhase3CohesiveTargets(lengths, rng, excludeWords, levelNum, rows, capacity) {
  const lv = Math.floor(Number(levelNum));
  return pickRotatingCohesiveTargets(lengths, rng, excludeWords, lv, rows, capacity,
    phase3TierCaps(lv), phase3PreferredMode(lv), phase3PreferredRule(lv));
}

// Phase 4 cohesive concrete picker (L101–L150). Reuses the same 910-word
// concrete pools and rotating builder with Phase-4 caps and seamless mode/rule.
function pickPhase4CohesiveTargets(lengths, rng, excludeWords, levelNum, rows, capacity) {
  const lv = Math.floor(Number(levelNum));
  return pickRotatingCohesiveTargets(lengths, rng, excludeWords, lv, rows, capacity,
    phase4TierCaps(lv), phase4PreferredMode(lv), phase4PreferredRule(lv));
}

// Phase 5 cohesive concrete picker (L151–L200 + Endless L201+). Reuses the same
// 910-word concrete pools and rotating builder with permanent Phase-5 caps and
// seamless mode/rule continuation.
function pickPhase5CohesiveTargets(lengths, rng, excludeWords, levelNum, rows, capacity) {
  const lv = Math.floor(Number(levelNum));
  return pickRotatingCohesiveTargets(lengths, rng, excludeWords, lv, rows, capacity,
    phase5TierCaps(lv), phase5PreferredMode(lv), phase5PreferredRule(lv));
}

// Shared rotating cohesive concrete picker core (L51–L150). Builds candidates
// directly in the stage's preferred cohesion mode (all-same-start /
// three-same-start, dual-same-start-pairs, rhyme-family, semantic-theme) with
// hard tier caps, min 2 Tier-1 words, concrete pools, cooldown exclusion and
// static capacity.
function pickRotatingCohesiveTargets(lengths, rng, excludeWords, lv, rows, capacity, capsRaw, preferredMode, preferredRule) {
  const list = Array.isArray(lengths) ? lengths : [];
  const totalSlots = list.length;
  if (!totalSlots) return [];
  ensureConcretePools();
  const caps = capsRaw || { maxTier2: 2, maxTier3: 2, minTier1: 2 };
  const plantedCount = Math.max(0, Math.min(totalSlots, Math.floor(Number(rows) || 0)));
  const cap = Math.max(0, Math.floor(Number(capacity) || 0));
  const excluded = new Set(Array.isArray(excludeWords) ? excludeWords : []);
  const mix = tierMixForLevel(lv);
  const usage = campaignTargetUsageCounts(lv);
  const usageOf = w => usage.get(w) || 0;
  const prevWords = campaignTargetHistory.get(lv - 1) || [];
  const prevCohesion = prevWords.length ? evaluateAmirzaCohesion(prevWords) : null;
  const prevDominant = prevCohesion ? prevCohesion.dominantStart : '';
  const prevRule = prevCohesion ? prevCohesion.rule : '';
  const preferredBuildMode = preferredMode === 'start'
    ? (preferredRule === 'three-same-start' ? 'three-start' : 'all-start')
    : preferredMode;

  const tierPool = (len, tier) => {
    if (tier === 1) return PHASE3_CONCRETE_TIER1_BY_LEN[len] || [];
    if (tier === 2) return PHASE3_CONCRETE_TIER2_BY_LEN[len] || [];
    if (tier === 3) return PHASE3_CONCRETE_TIER3_BY_LEN[len] || [];
    return [];
  };
  const shuffledPools = {};
  [3, 4, 5].forEach(len => {
    [1, 2, 3].forEach(tier => {
      const arr = tierPool(len, tier).slice();
      shuffleInPlace(arr, rng);
      shuffledPools[len + ':' + tier] = arr;
    });
  });

  const rollTier = () => {
    if (!mix) return 1;
    const roll = rng();
    let acc = 0;
    for (let t = 1; t <= 3; t++) {
      acc += mix[t - 1] || 0;
      if (roll < acc) return t;
    }
    return 1;
  };

  const countsOf = word => {
    let c = _cohesiveWordCounts.get(word);
    if (c) return c;
    c = {};
    for (let i = 0; i < word.length; i++) c[word[i]] = (c[word[i]] || 0) + 1;
    _cohesiveWordCounts.set(word, c);
    return c;
  };

  // Anchor availability is computed only from allowed concrete tiers (and
  // respects the stage's cooldown exclusions).
  const allowedTiers = [1];
  if (caps.maxTier2 > 0) allowedTiers.push(2);
  if (caps.maxTier3 > 0) allowedTiers.push(3);
  const slotsByLen = {};
  list.forEach((len, i) => { (slotsByLen[len] = slotsByLen[len] || []).push(i); });
  const usedLens = Object.keys(slotsByLen).map(Number).sort((a, b) => a - b);
  const availByLen = {};
  usedLens.forEach(len => {
    const seenW = new Set();
    const arr = [];
    allowedTiers.forEach(t => {
      tierPool(len, t).forEach(w => {
        if (excluded.has(w) || seenW.has(w)) return;
        seenW.add(w);
        arr.push(w);
      });
    });
    availByLen[len] = arr;
  });
  const startStats = {}, endStats = {}, themeStats = {};
  const addStat = (map, key, len) => {
    let e = map[key];
    if (!e) { e = { total: 0, byLen: {} }; map[key] = e; }
    e.total++;
    e.byLen[len] = (e.byLen[len] || 0) + 1;
  };
  usedLens.forEach(len => {
    availByLen[len].forEach(w => {
      addStat(startStats, w[0], len);
      addStat(endStats, w.slice(-2), len);
      const tags = WORD_THEME_TAGS.get(w);
      if (tags) tags.forEach(tag => addStat(themeStats, tag, len));
    });
  });
  const capOfStat = stat => {
    let total = 0;
    usedLens.forEach(len => { total += Math.min(stat.byLen[len] || 0, slotsByLen[len].length); });
    return total;
  };
  const sortKeys = keys => keys.sort((a, b) => {
    const sa = startStats[a] || endStats[a] || themeStats[a];
    const sb = startStats[b] || endStats[b] || themeStats[b];
    return (sb ? sb.total : 0) - (sa ? sa.total : 0);
  });
  const allStartKeys = sortKeys(Object.keys(startStats).filter(ch =>
    usedLens.every(len => (startStats[ch].byLen[len] || 0) >= slotsByLen[len].length)));
  const threeStartKeys = sortKeys(Object.keys(startStats).filter(ch => capOfStat(startStats[ch]) >= 3));
  const dualKeys = sortKeys(Object.keys(startStats).filter(ch => capOfStat(startStats[ch]) >= 2));
  const rhymeKeys = sortKeys(Object.keys(endStats).filter(k => capOfStat(endStats[k]) >= 2));
  const themeKeys = sortKeys(Object.keys(themeStats).filter(k => capOfStat(themeStats[k]) >= 2));
  const pickKey = keys => {
    if (!keys || !keys.length) return '';
    const top = keys.slice(0, Math.min(keys.length, 18));
    return top[rng.int(top.length)];
  };
  const assignSlotsForStat = (stat, need, reserved) => {
    if (!stat) return null;
    const out = [];
    const usedByLen = {};
    for (let li = 0; li < usedLens.length; li++) {
      const len = usedLens[li];
      const idxs = slotsByLen[len];
      for (let k = 0; k < idxs.length; k++) {
        const i = idxs[k];
        if (reserved && reserved.has(i)) continue;
        if (out.length >= need) break;
        if ((usedByLen[len] || 0) < (stat.byLen[len] || 0)) {
          usedByLen[len] = (usedByLen[len] || 0) + 1;
          out.push(i);
        }
      }
    }
    return out.length >= need ? out : null;
  };

  function pickParamsForMode(mode) {
    if (mode === 'all-start') {
      if (!allStartKeys.length) return null;
      const ch = pickKey(allStartKeys);
      const reqStart = {};
      for (let i = 0; i < totalSlots; i++) reqStart[i] = ch;
      return { anchorA: ch, reqStart: reqStart };
    }
    if (mode === 'three-start') {
      if (!threeStartKeys.length) return null;
      for (let a = 0; a < 4; a++) {
        const ch = pickKey(threeStartKeys);
        const slots = assignSlotsForStat(startStats[ch], 3, null);
        if (!slots) continue;
        const reqStart = {};
        slots.forEach(i => { reqStart[i] = ch; });
        return { anchorA: ch, reqStart: reqStart };
      }
      return null;
    }
    if (mode === 'dual') {
      if (dualKeys.length < 2) return null;
      for (let a = 0; a < 10; a++) {
        const chA = pickKey(dualKeys);
        const rest = dualKeys.filter(k => k !== chA);
        if (!rest.length) continue;
        const chB = pickKey(rest);
        if (!chB || chB === chA) continue;
        const slotsA = assignSlotsForStat(startStats[chA], 2, null);
        if (!slotsA) continue;
        const slotsB = assignSlotsForStat(startStats[chB], 2, new Set(slotsA));
        if (!slotsB) continue;
        const reqStart = {};
        slotsA.forEach(i => { reqStart[i] = chA; });
        slotsB.forEach(i => { reqStart[i] = chB; });
        return { anchorA: chA, anchorB: chB, reqStart: reqStart };
      }
      return null;
    }
    if (mode === 'rhyme') {
      if (!rhymeKeys.length) return null;
      for (let a = 0; a < 5; a++) {
        const end = pickKey(rhymeKeys);
        const slots = assignSlotsForStat(endStats[end], 2, null);
        if (!slots) continue;
        return { anchorEnd: end, reqRhymeSlots: new Set(slots) };
      }
      return null;
    }
    if (mode === 'theme') {
      if (!themeKeys.length) return null;
      for (let a = 0; a < 5; a++) {
        const theme = pickKey(themeKeys);
        const slots = assignSlotsForStat(themeStats[theme], 2, null);
        if (!slots) continue;
        return { anchorTheme: theme, reqThemeSlots: new Set(slots) };
      }
      return null;
    }
    return {};
  }

  // Per-pick shuffled-pool indices (end2 / theme tag -> ordered pool positions).
  // Built lazily once per pool so rhyme/theme pref scans touch only matching words
  // while preserving the original pool order (tie index k).
  const poolIndexCache = new Map();
  const poolIndexFor = (poolKey, pool) => {
    let idx = poolIndexCache.get(poolKey);
    if (idx) return idx;
    const byEnd = new Map(), byTag = new Map();
    for (let k = 0; k < pool.length; k++) {
      const w = pool[k];
      const e = w.slice(-2);
      let arr = byEnd.get(e);
      if (!arr) { arr = []; byEnd.set(e, arr); }
      arr.push(k);
      const tags = WORD_THEME_TAGS.get(w);
      if (tags) {
        for (let ti = 0; ti < tags.length; ti++) {
          const tag = tags[ti];
          let ta = byTag.get(tag);
          if (!ta) { ta = []; byTag.set(tag, ta); }
          ta.push(k);
        }
      }
    }
    idx = { byEnd: byEnd, byTag: byTag };
    poolIndexCache.set(poolKey, idx);
    return idx;
  };

  function buildCandidate(mode, params) {
    const reqStart = params.reqStart || null;
    const reqRhymeSlots = params.reqRhymeSlots || null;
    const reqThemeSlots = params.reqThemeSlots || null;
    const anchorA = params.anchorA || '';
    const anchorB = params.anchorB || '';
    const anchorEnd = params.anchorEnd || '';
    const anchorTheme = params.anchorTheme || '';
    const chosen = [];
    const used = new Set();
    const maxNeed = {};
    const plantedCounts = {};
    const tierCounts = [0, 0, 0];
    const startCounts = {};
    const endCounts = {};
    let curTotal = 0;
    for (let i = 0; i < totalSlots; i++) {
      const len = list[i];
      const isPlanted = i < plantedCount;
      const desired = rollTier();
      const t1Now = tierCounts[0], t2Now = tierCounts[1], t3Now = tierCounts[2];
      const remainingAfter = totalSlots - i - 1;
      const canNon1 = remainingAfter >= Math.max(0, caps.minTier1 - t1Now);
      const can1 = remainingAfter >= Math.max(0, caps.minTier1 - (t1Now + 1));
      const tierAllowed = t => t === 1 || (t === 2 && t2Now < caps.maxTier2) || (t === 3 && t3Now < caps.maxTier3);
      const order = [];
      const pushT = t => { if (order.indexOf(t) === -1) order.push(t); };
      if (tierAllowed(desired) && (desired === 1 ? can1 : canNon1)) pushT(desired);
      if (can1) pushT(1);
      if (canNon1) {
        if (tierAllowed(2)) pushT(2);
        if (tierAllowed(3)) pushT(3);
      }
      if (!order.length) return null;
      let picked = null;
      for (let oi = 0; oi < order.length && !picked; oi++) {
        const tier = order[oi];
        const pool = shuffledPools[len + ':' + tier] || [];
        if (!pool.length) continue;
        const bestByPref = [];
        let topPref = -1;
        // pref is capped at 2 and usage at 0, so once three zero-usage candidates at
        // the maximum pref are collected, any later pool entry has a larger tie index
        // and cannot enter bestByPref.
        const prefMax = ((mode === 'rhyme' && anchorEnd) || (mode === 'theme' && anchorTheme)) ? 2 : 0;
        const tryWord = (k, w, pref) => {
          if (used.has(w) || excluded.has(w)) return;
          const start = w[0], end = w.slice(-2);
          let allowed = true;
          if (reqStart && reqStart[i] != null && start !== reqStart[i]) allowed = false;
          if (allowed && mode === 'three-start' && reqStart && reqStart[i] == null && start === anchorA) allowed = false;
          if (allowed && mode === 'dual') {
            if (reqStart && reqStart[i] == null && (start === anchorA || start === anchorB)) allowed = false;
            if ((startCounts[start] || 0) >= 2) allowed = false;
          }
          if (allowed && (mode === 'rhyme' || mode === 'theme')) {
            const sc = startCounts[start] || 0;
            if (sc >= 2) allowed = false;
            else if (totalSlots >= 4 && sc === 1) {
              let pairs = 0;
              for (const ch in startCounts) if (startCounts[ch] >= 2) pairs++;
              if (pairs >= 1) allowed = false;
            }
          }
          if (allowed && mode === 'rhyme' && reqRhymeSlots && reqRhymeSlots.has(i) && end !== anchorEnd) allowed = false;
          if (allowed && mode === 'theme') {
            if ((endCounts[end] || 0) >= 1) allowed = false;
            if (allowed && reqThemeSlots && reqThemeSlots.has(i)) {
              const tags = WORD_THEME_TAGS.get(w);
              if (!(tags && tags.indexOf(anchorTheme) !== -1)) allowed = false;
            }
          }
          if (!allowed) return;
          if (pref < topPref) return;
          const use = Math.min(usageOf(w), 4);
          // Cannot enter bestByPref (same pref, larger tie index): skip capacity math.
          if (pref === topPref && bestByPref.length === 3 && use >= bestByPref[2].use) return;
          const c = countsOf(w);
          let delta = 0;
          for (const ch in c) {
            const add = c[ch];
            const oldM = maxNeed[ch] || 0;
            const oldP = plantedCounts[ch] || 0;
            const oldC = oldM > oldP ? oldM : oldP;
            const newM = add > oldM ? add : oldM;
            const newP = oldP + (isPlanted ? add : 0);
            const newC = newM > newP ? newM : newP;
            delta += newC - oldC;
          }
          if (curTotal + delta > cap) return;
          if (pref > topPref) { topPref = pref; bestByPref.length = 0; }
          if (bestByPref.length < 3) {
            bestByPref.push({ w: w, c: c, use: use, tie: k, tier: tier });
            bestByPref.sort((a, b) => (a.use - b.use) || (a.tie - b.tie));
          } else {
            const last = bestByPref[2];
            if (use < last.use || (use === last.use && k < last.tie)) {
              bestByPref[2] = { w: w, c: c, use: use, tie: k, tier: tier };
              bestByPref.sort((a, b) => (a.use - b.use) || (a.tie - b.tie));
            }
          }
        };
        if (prefMax > 0) {
          // Pref-2 words first (increasing k). If any passes, pref-0 words would be
          // rejected by `pref < topPref` anyway, so the full scan can be skipped.
          const pIdx = poolIndexFor(len + ':' + tier, pool);
          const prefList = (mode === 'rhyme' ? pIdx.byEnd.get(anchorEnd) : pIdx.byTag.get(anchorTheme)) || [];
          for (let pi = 0; pi < prefList.length; pi++) {
            const k = prefList[pi];
            tryWord(k, pool[k], 2);
            if (bestByPref.length === 3 && bestByPref[2].use === 0) break;
          }
        }
        if (!bestByPref.length) {
          for (let k = 0; k < pool.length; k++) {
            tryWord(k, pool[k], 0);
            if (topPref === prefMax && bestByPref.length === 3 && bestByPref[2].use === 0) break;
          }
        }
        if (!bestByPref.length) continue;
        const topN = Math.min(bestByPref.length, topPref > 0 ? 3 : 2);
        picked = bestByPref[rng.int(topN)];
      }
      if (!picked) return null;
      const w = picked.w, c = picked.c;
      used.add(w);
      chosen.push(w);
      tierCounts[picked.tier - 1]++;
      startCounts[w[0]] = (startCounts[w[0]] || 0) + 1;
      const end = w.slice(-2);
      endCounts[end] = (endCounts[end] || 0) + 1;
      for (const ch in c) {
        const add = c[ch];
        const oldM = maxNeed[ch] || 0;
        const oldP = plantedCounts[ch] || 0;
        const oldC = oldM > oldP ? oldM : oldP;
        const newM = add > oldM ? add : oldM;
        const newP = oldP + (isPlanted ? add : 0);
        maxNeed[ch] = newM;
        if (isPlanted) plantedCounts[ch] = newP;
        const newC = newM > newP ? newM : newP;
        curTotal += newC - oldC;
      }
    }
    if (tierCounts[0] < caps.minTier1) return null;
    if (tierCounts[1] > caps.maxTier2 || tierCounts[2] > caps.maxTier3) return null;
    if (mode === 'dual' && ((startCounts[anchorA] || 0) < 2 || (startCounts[anchorB] || 0) < 2)) return null;
    if (mode === 'rhyme' && (endCounts[anchorEnd] || 0) < 2) return null;
    if (mode === 'theme') {
      let themeHits = 0;
      chosen.forEach(w => {
        const tags = WORD_THEME_TAGS.get(w);
        if (tags && tags.indexOf(anchorTheme) !== -1) themeHits++;
      });
      if (themeHits < 2) return null;
    }
    return chosen;
  }

  function scoreCandidate(words) {
    const cohesion = evaluateAmirzaCohesion(words);
    if (!cohesion.ok) return null;
    let score = cohesion.score;
    for (let i = 0; i < words.length; i++) score -= Math.min(usageOf(words[i]), 4) * 6;
    if (prevDominant && cohesion.dominantStart === prevDominant && cohesion.sameStartMax >= 2) score -= 70;
    if (prevRule && cohesion.rule === prevRule) score -= 80;
    if (cohesion.rule === preferredRule) score += 180;
    return { words: words, score: score, cohesion: cohesion };
  }

  const allModes = ['all-start', 'three-start', 'dual', 'rhyme', 'theme'];
  let best = null;
  const SAMPLE_BUDGET = 24;
  for (let attempt = 0; attempt < SAMPLE_BUDGET; attempt++) {
    let mode;
    if (attempt < 14) mode = preferredBuildMode;
    else {
      const roll = rng();
      mode = roll < 0.45 ? preferredBuildMode : allModes[rng.int(allModes.length)];
    }
    const params = pickParamsForMode(mode);
    if (!params) continue;
    const cand = buildCandidate(mode, params);
    if (!cand) continue;
    const scored = scoreCandidate(cand);
    if (!scored) continue;
    if (!best || scored.score > best.score) best = scored;
  }
  // Exhaustive fallback: cycle every cohesion-forcing mode until one lands.
  for (let attempt = 0; attempt < 240 && !best; attempt++) {
    const mode = attempt < 24 ? preferredBuildMode : allModes[(attempt + lv) % allModes.length];
    const params = pickParamsForMode(mode);
    if (!params) continue;
    const cand = buildCandidate(mode, params);
    if (!cand) continue;
    const scored = scoreCandidate(cand);
    if (scored && (!best || scored.score > best.score)) best = scored;
  }
  return best ? best.words.slice() : null;
}

// Smooth casual campaign curve by everyday familiarity:
//   L2–L30  100% Tier 1 ONLY (super smooth Amirza-style hook; first 4-letter word
//           arrives at L28 with zero Tier-2 pressure)
//   L31–L45 Tier 1 + 15% Tier 2 (hard cap: max 1 Tier-2 word per stage)
//   L46–L50 Tier 1 + 25% Tier 2 (hard cap: max 2 Tier-2 words per stage, never all-Tier-2)
//   L51–L55 Tier 1 + Tier 2 mix (Phase 3 territory, left untouched here)
//   L56+    progressive Tier 1 + Tier 2 + Tier 3 mix, endless included.
// Null (Daily/legacy callers) = no tiering.
function tierMixForLevel(levelNum) {
  if (levelNum == null) return null;
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 2)) return [1, 0, 0];
  if (lv <= 30) return [1, 0, 0];
  if (lv <= 45) return [0.85, 0.15, 0];
  if (lv <= 50) return [0.75, 0.25, 0];
  // Chapter 3 (L51–L100): aligned with phase3TierCaps (0 / 1 / 2 Tier-3 cap).
  if (lv <= 61) return [0.65, 0.35, 0];
  if (lv <= 80) return [0.55, 0.35, 0.10];
  if (lv <= 100) return [0.45, 0.35, 0.20];
  // Chapter 4 (L101–L150): aligned with phase4TierCaps (1 / 2 Tier-3 cap).
  if (lv <= 115) return [0.55, 0.35, 0.10];
  if (lv <= 150) return [0.45, 0.35, 0.20];
  // Chapter 5 (L151–L200) + Endless (L201+): aligned with phase5TierCaps.
  if (lv <= 170) return [0.55, 0.35, 0.10];
  return [0.45, 0.35, 0.20];
}

// Full target pool for one length (legacy backup path + Daily when no levelNum).
function targetPoolFor(len, levelNum) {
  return TARGET_BY_LEN[len].length ? TARGET_BY_LEN[len] : BONUS_BY_LEN[len];
}

function pickTargetWords(lengths, rng, excludeWords, levelNum) {
  const chosen = [];
  const used = new Set();
  const excluded = new Set(Array.isArray(excludeWords) ? excludeWords : []);
  const mix = tierMixForLevel(levelNum);

  lengths.forEach(len => {
    let word = '';
    if (!mix) {
      const pool = targetPoolFor(len, levelNum);
      if (!pool.length) return;
      word = pool[rng.int(pool.length)];
      let guard = 0;
      while ((used.has(word) || excluded.has(word)) && guard < 60) {
        word = pool[rng.int(pool.length)];
        guard++;
      }
    } else {
      fillTierPoolsFromTargets();
      const roll = typeof rng === 'function' ? rng() : 0;
      const tier = roll >= mix[0] ? (roll < mix[0] + mix[1] ? 2 : 3) : 1;
      const order = [tier, 1, 2, 3].filter((t, i, a) => a.indexOf(t) === i);
      for (const t of order) {
        const pool = TARGET_TIER_POOLS[len][t].filter(w => !used.has(w) && !excluded.has(w));
        if (pool.length) { word = pool[rng.int(pool.length)]; break; }
      }
      if (!word) {
        const pool = targetPoolFor(len, levelNum).filter(w => !used.has(w) && !excluded.has(w));
        if (pool.length) word = pool[rng.int(pool.length)];
      }
    }
    if (word) { used.add(word); chosen.push(word); }
  });

  return chosen;
}

// نگاشت حرف‌های یک واژه به خانه‌های یک خط.
// ردیف‌ها در فارسی از راست به چپ خوانده می‌شوند، پس حرف اول واژه در
// راست‌ترین خانه‌ی بازه می‌نشیند؛ ستون‌ها از بالا به پایین خوانده می‌شوند.
function wordPositions(axis, index, start, len) {
  const positions = [];
  for (let k = 0; k < len; k++) {
    positions.push(axis === 'ROW'
      ? { r: index, c: start + len - 1 - k }
      : { r: start + k, c: index });
  }
  return positions;
}

// واژه را در یک خط (ترجیحاً بدون تداخل حرفی) می‌نشاند؛ افقی فقط اگر word.length <= cols
// و عمودی فقط اگر word.length <= rows — بدون هیچ خروج از مرز روی تخته‌ی مستطیلی.
function placeWord(cells, N, word, rng, orientation, placements) {
  const nRows = (Array.isArray(cells) && cells.length) || Number(N) || 0;
  const nCols = (nRows && cells[0] && cells[0].length) || Number(N) || 0;
  const lines = [];
  for (let r = 0; r < nRows; r++) lines.push({ axis: 'ROW', index: r });
  if (orientation !== 'ROW') {
    for (let c = 0; c < nCols; c++) lines.push({ axis: 'COL', index: c });
  }
  shuffleInPlace(lines, rng);
  if (orientation === 'PREFER_ROW') lines.sort((a, b) => (a.axis === 'COL') - (b.axis === 'COL'));

  const len = word.length;

  for (const line of lines) {
    const span = line.axis === 'ROW' ? nCols : nRows;
    if (len > span) continue;
    for (let start = 0; start + len <= span; start++) {
      const positions = wordPositions(line.axis, line.index, start, len);

      let fits = true;
      for (let k = 0; k < len; k++) {
        const cell = cells[positions[k].r][positions[k].c];
        if (cell && cell.letter && cell.letter !== word[k]) { fits = false; break; }
      }
      if (!fits) continue;

      for (let k = 0; k < len; k++) {
        const pos = positions[k];
        cells[pos.r][pos.c] = { letter: word[k], isTarget: true };
      }
      if (placements) placements.push({ word, axis: line.axis });
      return true;
    }
  }
  return false;
}

// جابجایی حلقوی روی ماتریس خام: ردیف‌ها modulo cols و ستون‌ها modulo rows
function shiftCells(cells, axis, index, steps) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  if (!nRows) return;
  const nCols = Array.isArray(cells[0]) ? cells[0].length : nRows;
  const span = axis === 'ROW' ? nCols : nRows;
  if (!span) return;
  const k = ((steps % span) + span) % span;
  if (k === 0) return;

  if (axis === 'ROW') {
    if (!Array.isArray(cells[index])) return;
    const old = cells[index].slice();
    for (let c = 0; c < nCols; c++) cells[index][(c + k) % nCols] = old[c];
  } else {
    if (index < 0 || index >= nCols) return;
    const old = [];
    for (let r = 0; r < nRows; r++) old.push(cells[r][index]);
    for (let r = 0; r < nRows; r++) cells[(r + k) % nRows][index] = old[r];
  }
}

function fillEmptyCells(cells, N, rng, goalWords) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : 0;
  const letters = [];
  const placedTargets = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (cells[r][c] && cells[r][c].letter) letters.push(cells[r][c].letter);
      if (cells[r][c] && cells[r][c].isTarget) placedTargets.push(cells[r][c].letter);
    }
  }
  // واژه‌های هدف همین مرحله (از فراخواننده) وگرنه حروف خانه‌های هدفِ چیده‌شده
  const goals = Array.isArray(goalWords) ? goalWords : placedTargets;
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (cells[r][c] && cells[r][c].letter) continue;
      // شمارش `letters` شمارش کل تخته در حین پر کردن است: سقف تکرار پرکننده
      // و حوضچه‌ی تمیز هر دو در pickCleanFillerLetter اعمال می‌شوند
      const ch = pickCleanFillerLetter(rng, letters, goals, { cells, r, c });
      letters.push(ch);
      cells[r][c] = { letter: ch, isTarget: false };
    }
  }
  // سقف تکرار حروف روی تخته‌های ۱۲ خانه‌ای به بالا (حروف هدف محافظت‌شده‌اند)
  enforceBoardLetterCap(cells, nRows, rng, goals, null, null);
}

/********************************************************************
 * ۵.۳ب — قاعده‌ی «تخته‌ی ثابت»: چندمجموعه‌ی حروفِ یک تخته برای همه‌ی هدف‌ها
 * ----------------------------------------------------------------------------
 * چون هیچ کاشی‌ای میان مرحله حذف یا جایگزین نمی‌شود، تخته‌ی اولیه باید از همان
 * ابتدا چندمجموعه‌ای از حروف داشته باشد که ساخت همه‌ی واژه‌های هدف را ممکن کند:
 * برای هر حرف L:  count(L, board) >= max(count(L, word) for word in targets)
 * به‌علاوه‌ی حروفِ واژه‌های کاشته‌شده (پیشوند) که خانه‌هایشان از قبل پر است.
 ********************************************************************/

// طرح حروف موردنیاز تخته‌ی ثابت: maxNeed (بیشینه‌ی نیاز هر حرف در میان همه‌ی
// هدف‌ها)، planted (جمع حروفِ پیشوندِ کاشته‌شده) و need (بیشینه‌ی این دو).
function staticBoardLetterPlan(targets, plantedCount) {
  const list = Array.isArray(targets) ? targets : [];
  const plantedLimit = Math.max(0, Math.min(list.length, Number(plantedCount) || 0));
  const maxNeed = {};
  const planted = {};
  list.forEach((raw, index) => {
    const word = normalizeWord(String(raw || ''));
    const counts = {};
    for (let i = 0; i < word.length; i++) counts[word[i]] = (counts[word[i]] || 0) + 1;
    Object.keys(counts).forEach(ch => {
      maxNeed[ch] = Math.max(maxNeed[ch] || 0, counts[ch]);
      if (index < plantedLimit) planted[ch] = (planted[ch] || 0) + counts[ch];
    });
  });
  const need = {};
  let total = 0;
  let plantedTotal = 0;
  const letters = new Set([...Object.keys(maxNeed), ...Object.keys(planted)]);
  letters.forEach(ch => {
    const n = Math.max(maxNeed[ch] || 0, planted[ch] || 0);
    if (n > 0) { need[ch] = n; total += n; }
    if (planted[ch]) plantedTotal += planted[ch];
  });
  return { need, maxNeed, planted, total, plantedTotal };
}

// انتخاب قطعیِ واژه‌های هدف با تضمین ظرفیت «تخته‌ی ثابت»:
//   sum_L max(maxNeed(L), planted(L)) <= rows × cols
// ترتیب انتخاب همان ترتیب طرح است (طول‌ها یکی‌یکی)؛ پیشوندِ کاشته‌شده
// (P = min(تعداد هدف‌ها، ردیف‌ها)) با کشیدن seeded و سپس پسوند با جست‌وجوی
// پس‌گردِ محدود و بودجه‌ی کمبودِ حروف تکمیل می‌شود. خروجی null ⇒ این تلاش
// ناموفق بود و فراخواننده با seed بعدی دوباره می‌کوشد.
function pickStaticTargetWords(lengths, rng, excludeWords, levelNum, rows, capacity, options) {
  const list = Array.isArray(lengths) ? lengths : [];
  const totalSlots = list.length;
  if (!totalSlots) return [];
  // Chapter 2 (L21–L50): concrete-everyday filter + Amirza cohesion picker.
  // Only for the standard campaign plan of that level; custom layouts/tests
  // (different shape, lengths or 5-letter words) keep the legacy picker path.
  if (isConcreteCampaignLevel(levelNum)) {
    const nRows = Math.max(1, Math.floor(Number(rows) || 0));
    const nCols = nRows > 0 && capacity > 0 && capacity % nRows === 0 ? capacity / nRows : 0;
    // Use the immutable curve table (never the overridable getLevelPlan) so custom
    // test/layout plans can never be mistaken for the standard campaign plan.
    const lvKey = Math.floor(Number(levelNum));
    const chapter2Lengths = CHAPTER2_STAGE_LENGTHS[lvKey];
    const curveRow = LEVEL_CURVE.find(row => lvKey <= row[0]);
    const standardPlan = !!chapter2Lengths && !!curveRow &&
      curveRow[1] === nRows && curveRow[2] === nCols &&
      list.length === chapter2Lengths.length &&
      list.every((len, i) => Number(len) === chapter2Lengths[i]);
    if (standardPlan) {
      const cohesive = pickCohesiveConcreteTargets(list, rng, excludeWords, levelNum, rows, capacity);
      if (cohesive) return cohesive;
    }
  }
  // Chapter 3 (L51–L100): concrete-everyday filter + 4-mode rotating cohesion
  // picker, gated to the immutable CHAPTER3_STAGE_PLANS standard plan only.
  if (isPhase3CampaignLevel(levelNum)) {
    const nRows = Math.max(1, Math.floor(Number(rows) || 0));
    const nCols = nRows > 0 && capacity > 0 && capacity % nRows === 0 ? capacity / nRows : 0;
    const lvKey = Math.floor(Number(levelNum));
    const chapter3Plan = CHAPTER3_STAGE_PLANS[lvKey];
    const standardPlan = !!chapter3Plan && chapter3Plan.rows === nRows && chapter3Plan.cols === nCols &&
      list.length === chapter3Plan.lengths.length &&
      list.every((len, i) => Number(len) === chapter3Plan.lengths[i]);
    if (standardPlan) {
      const cohesive = pickCohesiveConcreteTargets(list, rng, excludeWords, levelNum, rows, capacity);
      if (cohesive) return cohesive;
    }
  }
  // Chapter 4 (L101–L150): same concrete pools + 4-mode rotating cohesion
  // picker, gated to the immutable CHAPTER4_STAGE_PLANS standard plan only.
  if (isPhase4CampaignLevel(levelNum)) {
    const nRows = Math.max(1, Math.floor(Number(rows) || 0));
    const nCols = nRows > 0 && capacity > 0 && capacity % nRows === 0 ? capacity / nRows : 0;
    const lvKey = Math.floor(Number(levelNum));
    const chapter4Plan = CHAPTER4_STAGE_PLANS[lvKey];
    const standardPlan = !!chapter4Plan && chapter4Plan.rows === nRows && chapter4Plan.cols === nCols &&
      list.length === chapter4Plan.lengths.length &&
      list.every((len, i) => Number(len) === chapter4Plan.lengths[i]);
    if (standardPlan) {
      const cohesive = pickCohesiveConcreteTargets(list, rng, excludeWords, levelNum, rows, capacity);
      if (cohesive) return cohesive;
    }
  }
  // Chapter 5 (L151–L200) + Endless (L201+): permanent concrete pools + 4-mode
  // rotating cohesion, gated to the immutable standard plan only (L151–L200 from
  // CHAPTER5_STAGE_PLANS; L201+ computed directly from ENDLESS_CURVE so custom
  // test/layout plans still fall back to the legacy picker).
  if (isPhase5CampaignLevel(levelNum)) {
    const nRows = Math.max(1, Math.floor(Number(rows) || 0));
    const nCols = nRows > 0 && capacity > 0 && capacity % nRows === 0 ? capacity / nRows : 0;
    const lvKey = Math.floor(Number(levelNum));
    let expected = null;
    if (lvKey <= 200) {
      const chapter5Plan = CHAPTER5_STAGE_PLANS[lvKey];
      if (chapter5Plan) {
        expected = { rows: chapter5Plan.rows, cols: chapter5Plan.cols, lengths: chapter5Plan.lengths };
      }
    } else {
      const lastCurveLevel = LEVEL_CURVE[LEVEL_CURVE.length - 1][0];
      const endlessRow = ENDLESS_CURVE[(lvKey - lastCurveLevel - 1) % ENDLESS_CURVE.length];
      const endlessLengths = String(endlessRow[2]);
      const expectedLengths = Array.from({ length: 7 }, (_, i) => Number(endlessLengths[i % endlessLengths.length]));
      expected = { rows: endlessRow[0], cols: endlessRow[1], lengths: expectedLengths };
    }
    const standardPlan = !!expected && expected.rows === nRows && expected.cols === nCols &&
      list.length === expected.lengths.length &&
      list.every((len, i) => Number(len) === expected.lengths[i]);
    if (standardPlan) {
      const cohesive = pickCohesiveConcreteTargets(list, rng, excludeWords, levelNum, rows, capacity);
      if (cohesive) return cohesive;
    }
  }
  const plantedCount = Math.max(0, Math.min(totalSlots, Math.floor(Number(rows) || 0)));
  const cap = Math.max(0, Math.floor(Number(capacity) || 0));
  const excluded = new Set(Array.isArray(excludeWords) ? excludeWords : []);
  const mix = tierMixForLevel(levelNum);
  const used = new Set();
  const chosen = [];
  const maxNeed = {};
  const plantedCounts = {};
  // شمارش استفاده‌ی پیشین هر هدف در کمپین (بدون خود همین مرحله) برای تنوع هدف‌ها.
  // حالت fresh: دقیقاً کم‌استفاده‌ترین‌ها اول (۰ ← ۱ ← ۲ ← ۳+).
  // حالت relax: فقط واژه‌های دو‌بارمصرف به آخر صف می‌روند تا تکرار سوم رخ ندهد،
  // ولی واژه‌های یک‌بارمصرف در دسترس می‌مانند (چیدمان سریع در مراحل سخت).
  const preferUsage = !options || options.preferUsage !== false;
  const freshMode = preferUsage && !!options && options.fresh === true;
  const usage = preferUsage ? campaignTargetUsageCounts(levelNum) : new Map();
  const usageOf = word => usage.get(word) || 0;
  const useOnboardingPool = levelNum >= 2 && levelNum <= 20;
  const usageRank = word => {
    if (!preferUsage) return 0;
    const n = usageOf(word);
    return n >= 3 ? 3 : n;
  };
  const maxUsageRank = preferUsage ? 3 : 0;

  const countCache = new Map();
  const countsOf = word => {
    if (countCache.has(word)) return countCache.get(word);
    const c = {};
    for (let i = 0; i < word.length; i++) c[word[i]] = (c[word[i]] || 0) + 1;
    countCache.set(word, c);
    return c;
  };
  // Only tiers allowed by the stage's familiarity mix are ever drawn:
  // L2-25 100% Tier 1, L26-55 Tier 1+2 (never Tier 3), L56+ progressive 1/2/3.
  const allowedTiers = mix
    ? [1, 2, 3].filter(t => (mix[t - 1] || 0) > 0)
    : [1];
  const rollTier = () => {
    if (!mix) return 1;
    const roll = rng();
    let acc = 0;
    for (let t = 1; t <= 3; t++) {
      acc += mix[t - 1] || 0;
      if (roll < acc) return t;
    }
    return allowedTiers[allowedTiers.length - 1] || 1;
  };
  const tierOrder = tier => [tier].concat(allowedTiers.filter(t => t !== tier));
  // L2–L20 strictly draw 3-letter targets from the curated onboarding subset of Tier 1.
  const poolFor = (len, tier) => {
    if (useOnboardingPool && len === 3 && EARLY_ONBOARDING_TARGET_3.length) return EARLY_ONBOARDING_TARGET_3;
    return (TARGET_TIER_POOLS[len] && TARGET_TIER_POOLS[len][tier]) || [];
  };
  const totalAfter = (counts, planted) => {
    let total = 0;
    for (const ch in maxNeed) {
      const c = counts[ch] || 0;
      const m = c > maxNeed[ch] ? c : maxNeed[ch];
      const p = planted ? (plantedCounts[ch] || 0) + c : (plantedCounts[ch] || 0);
      total += m > p ? m : p;
    }
    for (const ch in counts) {
      if (ch in maxNeed) continue;
      const c = counts[ch];
      const p = planted ? (plantedCounts[ch] || 0) + c : (plantedCounts[ch] || 0);
      total += c > p ? c : p;
    }
    return total;
  };

  // L2–L15 only: penalize required board multisets that stack duplicate letters
  // (e.g. 3× «ش» on a tiny 6-cell board) or lean on rare low-connectivity letters.
  const earlyNeedPenalty = (extraC, isPlanted) => {
    const keys = new Set([...Object.keys(maxNeed), ...Object.keys(plantedCounts), ...Object.keys(extraC)]);
    let pen = 0;
    keys.forEach(ch => {
      const c = extraC[ch] || 0;
      const m = Math.max(maxNeed[ch] || 0, c);
      const p = (plantedCounts[ch] || 0) + (isPlanted ? c : 0);
      const n = Math.max(m, p);
      if (n > 1) pen += (n - 1) * (n >= 3 ? 8 : 2.5);
      if (RARE_FILLER_LETTERS.indexOf(ch) !== -1) pen += n * 0.5;
    });
    return pen;
  };

  // ۱) پیشوندِ کاشته‌شده: کشیدن seeded با رعایت ظرفیت (بدون پس‌گرد)
  for (let i = 0; i < plantedCount; i++) {
    const len = list[i];
    const tier = rollTier();
    let picked = null;
    for (const t of tierOrder(tier)) {
      const pool = poolFor(len, t).filter(w => !used.has(w) && !excluded.has(w));
      shuffleInPlace(pool, rng);
      // اول واژه‌های استفاده‌نشده‌ی همین سطح/طول، بعد کم‌استفاده‌ترها
      for (let rank = 0; rank <= maxUsageRank && !picked; rank++) {
        for (let k = 0; k < pool.length; k++) {
          const w = pool[k];
          if (usageRank(w) !== rank) continue;
          const c = countsOf(w);
          if (totalAfter(c, true) <= cap) { picked = { w, c }; break; }
        }
      }
      if (picked) break;
    }
    // Never relax the recency cooldown to satisfy capacity: fail this attempt and
    // let the caller draw fresh words with the next seed instead.
    if (!picked) return null;
    used.add(picked.w);
    chosen.push(picked.w);
    for (const ch in picked.c) {
      if (picked.c[ch] > (maxNeed[ch] || 0)) maxNeed[ch] = picked.c[ch];
      plantedCounts[ch] = (plantedCounts[ch] || 0) + picked.c[ch];
    }
  }
  if (plantedCount === totalSlots) return chosen.slice();

  // ۲) پسوند (هدف‌های غیرکاشته): جست‌وجوی پس‌گرد با بودجه‌ی کمبودِ حروف
  let budgetLeft = cap - totalAfter({}, false);
  let nodes = 0;
  const NODE_BUDGET = useOnboardingPool ? 320 : 160;
  function chooseSuffix(i) {
    if (i === totalSlots) return true;
    if (++nodes > NODE_BUDGET) return false;
    const len = list[i];
    const tier = rollTier();
    const tOrder = tierOrder(tier);
    const candidates = [];
    const seen = new Set();
    const collect = allowExcluded => {
      for (let ti = 0; ti < tOrder.length; ti++) {
        const t = tOrder[ti];
        const pool = poolFor(len, t);
        for (let j = 0; j < pool.length; j++) {
          const w = pool[j];
          if (used.has(w) || seen.has(w)) continue;
          if (!allowExcluded && excluded.has(w)) continue;
          seen.add(w);
          const c = countsOf(w);
          let cost = 0;
          for (const ch in c) {
            const have = maxNeed[ch] || 0;
            const p = plantedCounts[ch] || 0;
            const avail = have > p ? have : p;
            if (c[ch] > avail) cost += c[ch] - avail;
          }
          if (cost <= budgetLeft) {
            candidates.push({
              w, c, cost, rank: t === tier ? 0 : 1,
              use: useOnboardingPool ? usageRank(w) : (preferUsage ? usageOf(w) : 0), tie: rng(),
              pen: useOnboardingPool ? earlyNeedPenalty(c, false) : 0
            });
          }
        }
      }
    };
    collect(false);
    if (!candidates.length) return false;
    // کم‌استفاده‌ترین‌ها اول (مهار تکرار سراسری)؛ در L2–L15 سپس کمترین تکرار حرف/بهترین
    // اتصال حروف، و در سایر سطوح کمترین هزینه‌ی ظرفیت حروف (cost).
    candidates.sort((a, b) => useOnboardingPool
      ? ((a.use - b.use) || (a.pen - b.pen) || (a.cost - b.cost) || (a.tie - b.tie))
      : ((a.use - b.use) || (a.cost - b.cost) || (a.rank - b.rank) || (a.tie - b.tie)));

    const branchLimit = Math.min(candidates.length, useOnboardingPool ? 40 : 64);
    for (let k = 0; k < branchLimit; k++) {
      const cand = candidates[k];
      const prev = {};
      for (const ch in cand.c) {
        prev[ch] = maxNeed[ch];
        if (cand.c[ch] > (maxNeed[ch] || 0)) maxNeed[ch] = cand.c[ch];
      }
      used.add(cand.w);
      chosen.push(cand.w);
      budgetLeft -= cand.cost;
      if (chooseSuffix(i + 1)) return true;
      budgetLeft += cand.cost;
      chosen.pop();
      used.delete(cand.w);
      for (const ch in prev) {
        if (prev[ch] === undefined) delete maxNeed[ch];
        else maxNeed[ch] = prev[ch];
      }
    }
    return false;
  }

  return chooseSuffix(plantedCount) ? chosen.slice() : null;
}

// جای‌گذاری حروفِ کمبودِ چندمجموعه‌ی هدف روی خانه‌های خالی (بدون ساخت هیچ
// واژه‌ی ناخواسته و بدون همسایگی افقیِ تکراری). حروف کمبود isTarget می‌شوند.
// در صورت شکست، تخته دست‌نخورده برمی‌گردد و false برمی‌گردد.
function placeStaticDeficitLetters(cells, rng, deficit) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : 0;
  const need = Array.isArray(deficit) ? deficit.slice() : [];
  if (!need.length) return true;
  if (!nRows || !nCols) return false;
  const empties = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const cell = cells[r][c];
      if (!cell || !cell.letter) empties.push({ r, c });
    }
  }
  if (need.length > empties.length) return false;
  const random = typeof rng === 'function' ? rng : Math.random;
  shuffleInPlace(empties, random);
  const remaining = {};
  need.forEach(ch => { remaining[ch] = (remaining[ch] || 0) + 1; });
  const letters = Object.keys(remaining).sort();

  const fits = (r, c, ch) => {
    if (c > 0 && cells[r][c - 1] && cells[r][c - 1].letter === ch) return false;
    if (c + 1 < nCols && cells[r][c + 1] && cells[r][c + 1].letter === ch) return false;
    cells[r][c] = { letter: ch, isTarget: true };
    const ok = !refillCellCreatesMatch(cells, r, c);
    cells[r][c] = { letter: '', isTarget: false };
    return ok;
  };

  let steps = 0;
  const STEP_BUDGET = 2600;
  function place(index, left) {
    if (left === 0) return true;
    if (index >= empties.length || empties.length - index < left) return false;
    if (++steps > STEP_BUDGET) return false;
    const pos = empties[index];
    for (let k = 0; k < letters.length; k++) {
      const ch = letters[k];
      if (!remaining[ch]) continue;
      if (!fits(pos.r, pos.c, ch)) continue;
      cells[pos.r][pos.c] = { letter: ch, isTarget: true };
      remaining[ch] -= 1;
      if (place(index + 1, left - 1)) return true;
      remaining[ch] += 1;
      cells[pos.r][pos.c] = { letter: '', isTarget: false };
    }
    return place(index + 1, left);
  }
  return place(0, need.length);
}

// پر کردن خانه‌های خالیِ مسیر عمومی با حروف کمبودِ چندمجموعه‌ی هدف + پرکننده‌ی تمیز
function fillEmptyCellsStatic(cells, N, rng, goalWords, plantedCount) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : 0;
  if (!nRows || !nCols) return cells;
  const plan = staticBoardLetterPlan(goalWords || [], plantedCount);
  const counts = {};
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const cell = cells[r][c];
      if (cell && cell.letter) counts[cell.letter] = (counts[cell.letter] || 0) + 1;
    }
  }
  const deficit = [];
  Object.keys(plan.need).sort().forEach(ch => {
    const missing = Math.max(0, plan.need[ch] - (counts[ch] || 0));
    for (let k = 0; k < missing; k++) deficit.push(ch);
  });
  if (deficit.length) placeStaticDeficitLetters(cells, rng, deficit);
  fillEmptyCells(cells, N, rng, goalWords);
  return cells;
}

function matrixToTileGrid(cells) {
  return cells.map((row, r) => row.map((cell, c) => {
    const tile = createTile(cell.letter, r, c);
    tile.isTarget = !!cell.isTarget;
    return tile;
  }));
}

function cellsToLetterMatrix(cells) {
  return cells.map(row => row.map(cell => (cell ? cell.letter : '')));
}

// آیا واژه‌های این مجموعه از قبل روی تخته ساخته شده‌اند؟
function preformedWords(cells, N, wordSet) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : (Number(N) || 0);
  const lines = [];
  for (let r = 0; r < nRows; r++) {
    let line = '';
    for (let c = nCols - 1; c >= 0; c--) line += (cells[r][c] ? cells[r][c].letter : '') || '';
    lines.push(line);
  }
  for (let c = 0; c < nCols; c++) {
    let line = '';
    for (let r = 0; r < nRows; r++) line += (cells[r][c] ? cells[r][c].letter : '') || '';
    lines.push(line);
  }

  const present = new Set();
  wordSet.forEach(word => {
    if (lines.some(line => line.indexOf(word) !== -1)) present.add(word);
  });
  return present;
}

// واژه‌های ناخواسته‌ای که تصادفاً روی حروف پرکننده ساخته شده‌اند
function incidentalMatches(cells, N, targetSet) {
  const matrix = cellsToLetterMatrix(cells);
  const matches = typeof isDailyRiddleDictionaryActive === 'function' && isDailyRiddleDictionaryActive()
    ? scanDailyCompatMatrix(matrix)
    : scanLetterMatrix(matrix);
  return matches.filter(match => !targetSet.has(match.word));
}

// آیا با حداکثر `maxSlides` لغزش (۱ یا ۲) دست‌کم یک واژه‌ی «هدف» ساخته می‌شود؟
// واژه‌ی خزانه‌ی تصادفی حساب نیست. لغزش نخستِ مسیر دوتایی نباید خودش واژه‌ای
// بسازد، چون در بازی همان‌جا می‌شکند و تخته عوض می‌شود.
function hasProductiveTargetMove(cells, targets, maxSlides) {
  const targetSet = new Set(targets);
  const base = cellsToLetterMatrix(cells);
  const nRows = base.length;
  const nCols = nRows && Array.isArray(base[0]) ? base[0].length : 0;

  const moves = [];
  for (let index = 0; index < nRows; index++) {
    for (let steps = 1; steps < nCols; steps++) moves.push({ axis: 'ROW', index, steps });
  }
  for (let index = 0; index < nCols; index++) {
    for (let steps = 1; steps < nRows; steps++) moves.push({ axis: 'COL', index, steps });
  }

  const slide = (matrix, { axis, index, steps }) => {
    const next = matrix.map(row => row.slice());
    if (axis === 'ROW') {
      for (let c = 0; c < nCols; c++) next[index][(c + steps) % nCols] = matrix[index][c];
    } else {
      for (let r = 0; r < nRows; r++) next[(r + steps) % nRows][index] = matrix[r][index];
    }
    return next;
  };
  const solves = matches => matches.some(match => targetSet.has(match.word));

  const quietAfterOne = [];
  for (const move of moves) {
    const next = slide(base, move);
    const matches = scanLetterMatrix(next);
    if (solves(matches)) return true;
    if (!matches.length) quietAfterOne.push(next);
  }
  if (!(maxSlides > 1)) return false;
  return quietAfterOne.some(matrix => moves.some(move => solves(scanLetterMatrix(slide(matrix, move)))));
}

// ── شمارش چندمجموعه‌ای حروف تخته (تور ایمنی ضد بن‌بست) ──────────────────────
// grid می‌تواند شبکه‌ی کاشی‌های زنده (state.grid) یا ماتریس حروف باشد.
function gridLetterCounts(grid) {
  const counts = {};
  (Array.isArray(grid) ? grid : []).forEach(row => {
    (Array.isArray(row) ? row : []).forEach(cell => {
      const ch = typeof cell === 'string' ? cell : (cell && cell.letter);
      if (ch) counts[ch] = (counts[ch] || 0) + 1;
    });
  });
  return counts;
}

// آیا تخته دست‌کم به‌اندازه‌ی نیازِ واژه از هر حرف دارد؟ (شمارش چندمجموعه‌ای،
// نه فقط وجود تکیِ حرف: «جوجه» دو «ج» می‌خواهد، نه یکی.)
function canFormWordFromGrid(grid, word) {
  const text = String(word || '');
  if (!text) return false;
  const need = {};
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    need[ch] = (need[ch] || 0) + 1;
  }
  const have = gridLetterCounts(grid);
  return Object.keys(need).every(ch => (have[ch] || 0) >= need[ch]);
}

// آیا دست‌کم یک هدفِ حل‌نشده روی این تخته از نظر حروف ساختنی است؟
function hasFormableUnsolvedTarget(grid, targets, foundSet) {
  const found = foundSet instanceof Set ? foundSet : new Set(Array.isArray(foundSet) ? foundSet : []);
  const list = Array.isArray(targets) ? targets : [];
  return list.some(word => word && !found.has(word) && canFormWordFromGrid(grid, word));
}

// Pure, RNG-free audit of the explicitly planted words, never the deferred queue.
// A second slide is legal only when the first slide leaves the whole board quiet.
function evaluateBoardReadability(cells, plantedTargets, maxSlides = 2) {
  const base = cellsToLetterMatrix(cells);
  const rows = base.length, cols = base[0].length;
  const targets = Array.from(new Set(plantedTargets));
  const lines = base.map(row => row.slice().reverse().join(''));
  const fragments = targets.map(word => {
    for (let length = word.length; length > 0; length--) {
      for (let start = 0; start + length <= word.length; start++) {
        if (lines.some(line => line.includes(word.slice(start, start + length)))) return length;
      }
    }
    return 0;
  });
  const moves = [];
  for (let index = 0; index < rows; index++) {
    for (let steps = 1; steps < cols; steps++) moves.push({ axis: 'ROW', index, steps });
  }
  for (let index = 0; index < cols; index++) {
    for (let steps = 1; steps < rows; steps++) moves.push({ axis: 'COL', index, steps });
  }
  const slide = (matrix, move) => {
    const next = matrix.map(row => row.slice());
    if (move.axis === 'ROW') {
      for (let c = 0; c < cols; c++) next[move.index][(c + move.steps) % cols] = matrix[move.index][c];
    } else {
      for (let r = 0; r < rows; r++) next[(r + move.steps) % rows][move.index] = matrix[r][move.index];
    }
    return next;
  };
  const oneSlide = new Set(), withinTwo = new Set(), quiet = [];
  let oneSlideFullClear = false;
  let maxTargetsPerSingleSlide = 0;
  const matches = scanLetterMatrix(base).length;
  if (matches === 0) {
    for (const move of moves) {
      const next = slide(base, move);
      const hits = scanLetterMatrix(next);
      const found = new Set(hits.map(hit => hit.word));
      let solvedCount = 0;
      targets.forEach(word => {
        if (found.has(word)) {
          solvedCount++;
          oneSlide.add(word);
        }
      });
      if (solvedCount > maxTargetsPerSingleSlide) maxTargetsPerSingleSlide = solvedCount;
      if (targets.length && targets.every(word => found.has(word))) oneSlideFullClear = true;
      if (!hits.length) quiet.push(next);
    }
    oneSlide.forEach(word => withinTwo.add(word));
    const unresolved = targets.filter((word, i) => fragments[i] >= word.length - 1 && !oneSlide.has(word));
    if (maxSlides > 1 && unresolved.length && quiet.length) {
      // Direct substring lookup per unresolved target on row (RTL) / column (top-down)
      // lines is equivalent to a scanLetterMatrix hit for that specific word, and
      // avoids allocating match objects across thousands of second-slide probes.
      // Quiet first moves above still come exclusively from scanLetterMatrix.
      const hasUnresolved = matrix => {
        const pending = unresolved.filter(word => !withinTwo.has(word));
        if (!pending.length) return true;
        const rowsText = matrix.map(row => row.slice().reverse().join(''));
        for (let c = 0; c < cols; c++) {
          let colText = '';
          for (let r = 0; r < rows; r++) colText += matrix[r][c];
          rowsText.push(colText);
        }
        for (const word of pending) {
          if (rowsText.some(line => line.includes(word))) withinTwo.add(word);
        }
        return unresolved.every(word => withinTwo.has(word));
      };
      search: for (const matrix of quiet) {
        for (const move of moves) {
          if (hasUnresolved(slide(matrix, move))) break search;
        }
      }
    }
  }
  // Only an exact prefix or suffix counts; an internal/gapped fragment cannot.
  const silhouettes = targets.map(word => lines.flatMap((line, row) => {
    const result = [];
    for (const core of [word.slice(0, -1), word.slice(1)]) {
      for (let start = 0; start + core.length <= cols; start++) {
        if (line.slice(start, start + core.length) === core) result.push({ row, start, core });
      }
    }
    return result;
  }));
  const halfReadyWords = targets.filter((word, i) => silhouettes[i].length && oneSlide.has(word));
  const nearReadyWords = targets.filter((word, i) => silhouettes[i].length && withinTwo.has(word));
  let adjacentDuplicatePairs = 0;
  base.forEach(row => row.forEach((letter, c) => {
    if (letter && c > 0 && letter === row[c - 1]) adjacentDuplicatePairs++;
  }));
  return {
    atAGlanceCount: nearReadyWords.length, atAGlanceWords: nearReadyWords.slice(),
    oneSlideAtAGlanceCount: halfReadyWords.length, adjacentDuplicatePairs,
    silhouettes: targets.map((word, i) => ({ word, fragments: silhouettes[i] })),
    halfReadyCount: halfReadyWords.length, nearReadyCount: nearReadyWords.length,
    halfReadyWords, nearReadyWords, oneSlideFullClear,
    maxTargetsPerSingleSlide, initialMatches: matches,
    intactFragmentRatio: targets.length ? fragments.reduce((sum, length, i) => sum + length / targets[i].length, 0) / targets.length : 0
  };
}

function campaignReadabilityPolicy(levelNum) {
  const breather = levelNum === 60 || levelNum === 61 || levelNum === 81 || levelNum === 93;
  return {
    horizontalOnly: levelNum <= 34 || levelNum === 60 || levelNum === 61,
    horizontalAnchor: levelNum <= 59 || breather,
    requireHalf: levelNum <= 61 || breather,
    requireNear: levelNum >= 62 && levelNum <= 75,
    edgeBias: levelNum <= 20
  };
}

// مراحل ۱ تا ۳۵: یک واژه‌ی هدف باید با یک لغزش حل شود؛ از ۳۶ با یک یا دو لغزش
const ONE_SLIDE_MAX_LEVEL = 35;
// تا این مرحله همه‌ی لغزش‌های برهم‌زدن تک‌گامی (±۱) هستند تا رد حروف دیده شود
const UNIT_SHIFT_MAX_LEVEL = 32;

// برهم‌زدن دو‌محوره‌ی درهم‌تنیده: لغزش‌ها یکی‌درمیان ردیف/ستون‌اند —
// بازه‌ی تعداد لغزش از طرح مرحله می‌آید (minShifts..maxShifts). روی تخته‌ی
// مستطیلی rows/cols اختیاری ابعاد واقعی را می‌دهند: شاخص ردیف < rows و
// گام ردیف ۱..cols-1؛ شاخص ستون < cols و گام ستون ۱..rows-1.
function applyTwoAxisScramble(N, rng, applyMove, minShifts, maxShifts, rows, cols, edgeBias) {
  const nRows = Math.max(1, Math.floor(Number(rows) || N));
  const nCols = Math.max(1, Math.floor(Number(cols) || N));
  if (minShifts == null || maxShifts == null) {
    minShifts = N <= 3 ? 2 : N === 4 ? 3 : 4;
    maxShifts = N <= 3 ? 2 : N === 4 ? 4 : 5;
  }
  const shiftCount = minShifts + rng.int(maxShifts - minShifts + 1);
  let axis = rng() < 0.5 ? 'ROW' : 'COL';
  for (let i = 0; i < shiftCount; i++) {
    const lineCount = axis === 'ROW' ? nRows : nCols;
    const lineLen = axis === 'ROW' ? nCols : nRows;
    const roll = rng.int(lineCount);
    const index = edgeBias && axis === 'COL' && nCols === 3 && roll === 1
      ? (i % 2 ? nCols - 1 : 0) : roll;
    applyMove(axis, index, lineLen > 1 ? 1 + rng.int(lineLen - 1) : 1);
    axis = axis === 'ROW' ? 'COL' : 'ROW';
  }
}

function snapshotCells(cells) {
  return cells.map(row => row.map(cell => ({ letter: cell.letter, isTarget: !!cell.isTarget })));
}

function restoreCells(cells, snapshot) {
  for (let r = 0; r < snapshot.length; r++) {
    for (let c = 0; c < snapshot[r].length; c++) {
      cells[r][c] = { letter: snapshot[r][c].letter, isTarget: snapshot[r][c].isTarget };
    }
  }
}

// چند لغزش تک‌محوره‌ی یک‌گامی (±۱) روی این تخته واژه‌ی هدفی را همان‌جا حل می‌کند؟
function countOneStepTargetSolves(cells, N, targetSet) {
  const base = cellsToLetterMatrix(cells);
  const nRows = base.length;
  const nCols = nRows && Array.isArray(base[0]) ? base[0].length : 0;
  let solves = 0;

  ['ROW', 'COL'].forEach(axis => {
    const span = axis === 'ROW' ? nCols : nRows;
    const lineCount = axis === 'ROW' ? nRows : nCols;
    const amounts = span > 2 ? [1, span - 1] : [1];   // +۱ و −۱ (همان ۱- خانه در جهت مخالف)
    for (let index = 0; index < lineCount; index++) {
      amounts.forEach(amount => {
        const test = base.map(row => row.slice());
        if (axis === 'ROW') {
          for (let c = 0; c < nCols; c++) test[index][(c + amount) % nCols] = base[index][c];
        } else {
          for (let r = 0; r < nRows; r++) test[(r + amount) % nRows][index] = base[r][index];
        }
        if (scanLetterMatrix(test).some(match => targetSet.has(match.word))) solves++;
      });
    }
  });

  return solves;
}

// امتیاز نامزدِ شروع تخته: واژه‌ی هدفِ ازپیش‌آماده و حلِ تک‌گامیِ شانسی (هر دو باید صفر باشند)
function spawnBoardScore(cells, N, targetSet) {
  return {
    preformed: preformedWords(cells, N, targetSet).size,
    oneStepSolves: countOneStepTargetSolves(cells, N, targetSet)
  };
}

function normShiftSteps(steps, span) {
  return ((steps % span) + span) % span;
}

// Distinct-row assignment for L-1 silhouettes (pure backtracking on <=5 targets).
function glanceHasDistinctCoreRows(silhouettes) {
  const assign = (i, used) => i === silhouettes.length || silhouettes[i].fragments.some(f =>
    !used.has(f.row) && assign(i + 1, new Set([...used, f.row])));
  return assign(0, new Set());
}

// Candidate audit for the diversified L-1 campaign generator. Checks ground-truth
// scanLetterMatrix single slides on every line and every offset, exact L-1 cores on
// distinct rows, zero multi-target single slides, tier 1-/2-slide budgets, and quiet
// two-slide paths (so every planted target stays readable and completable).
function evaluateGlanceCandidate(cells, plantedTargets, allTargets, tier, unitOnly, unitSolveNeeded) {
  const rows = cells.length, cols = cells[0].length;
  const base = cellsToLetterMatrix(cells);
  // قاعده‌ی «تخته‌ی ثابت»: هر هدف (کاشته یا در انتظار) باید از چندمجموعه‌ی همین
  // یک تخته ساختنی باشد؛ وگرنه نامزد رد می‌شود.
  const coverage = Array.isArray(allTargets) && allTargets.length ? allTargets : plantedTargets;
  if (!coverage.every(word => canFormWordFromGrid(cells, word))) return null;
  for (let r = 0; r < rows; r++) {
    for (let c = 1; c < cols; c++) {
      if (base[r][c] && base[r][c] === base[r][c - 1]) return null;
    }
  }

  const lines = base.map(row => row.slice().reverse().join(''));
  const silhouettes = plantedTargets.map(word => {
    const fragments = [];
    for (let row = 0; row < rows; row++) {
      for (const core of [word.slice(0, -1), word.slice(1)]) {
        for (let start = 0; start + core.length <= cols; start++) {
          if (lines[row].slice(start, start + core.length) === core) fragments.push({ row, start, core });
        }
      }
    }
    return { word, fragments };
  });
  for (const s of silhouettes) if (!s.fragments.length) return null;
  if (!glanceHasDistinctCoreRows(silhouettes)) return null;

  const moves = [];
  for (let index = 0; index < rows; index++) {
    for (let steps = 1; steps < cols; steps++) moves.push({ axis: 'ROW', index, steps });
  }
  for (let index = 0; index < cols; index++) {
    for (let steps = 1; steps < rows; steps++) moves.push({ axis: 'COL', index, steps });
  }

  const plantedSet = new Set(plantedTargets);
  const allSet = new Set(allTargets && allTargets.length ? allTargets : plantedTargets);
  const oneSlideMoves = new Map(plantedTargets.map(word => [word, []]));
  const quietMoves = [];
  let maxTargetsPerSingleSlide = 0;
  let unitSolveCount = 0;

  for (const move of moves) {
    const next = base.map(row => row.slice());
    if (move.axis === 'ROW') {
      for (let c = 0; c < cols; c++) next[move.index][(c + move.steps) % cols] = base[move.index][c];
    } else {
      for (let r = 0; r < rows; r++) next[(r + move.steps) % rows][move.index] = base[r][move.index];
    }
    const hits = scanLetterMatrix(next);
    if (hits.length) {
      const found = new Set(hits.map(hit => hit.word));
      let solvedPlanted = 0, solvedAll = 0;
      for (const word of plantedTargets) if (found.has(word)) solvedPlanted++;
      for (const word of allSet) if (found.has(word)) solvedAll++;
      if (solvedPlanted > maxTargetsPerSingleSlide) maxTargetsPerSingleSlide = solvedPlanted;
      // Hard anti-multi-solve invariant: no single slide completes >1 target word.
      if (solvedPlanted > 1 || solvedAll > 1) return null;
      const span = move.axis === 'ROW' ? cols : rows;
      const isUnit = move.steps === 1 || move.steps === span - 1;
      for (const word of found) {
        if (plantedSet.has(word)) {
          oneSlideMoves.get(word).push(move);
          if (isUnit) unitSolveCount++;
        }
      }
    } else {
      quietMoves.push({ move, next });
    }
  }
  if (maxTargetsPerSingleSlide !== 1) return null;
  if (unitSolveNeeded && unitSolveCount === 0) return null;

  let oneCount = 0;
  for (const word of plantedTargets) if (oneSlideMoves.get(word).length) oneCount++;
  const twoCount = plantedTargets.length - oneCount;
  if (tier === 'early' && twoCount !== 0) return null;
  if (tier === 'mid' && oneCount < 2) return null;
  if (tier === 'late' && !(oneCount >= 2 && twoCount >= 1)) return null;

  // Every non-one-slide target must complete within 2 slides after a quiet first slide.
  if (twoCount) {
    const remaining = new Set(plantedTargets.filter(word => !oneSlideMoves.get(word).length));
    outer: for (const q of quietMoves) {
      for (const m2 of moves) {
        const next = q.next.map(row => row.slice());
        if (m2.axis === 'ROW') {
          for (let c = 0; c < cols; c++) next[m2.index][(c + m2.steps) % cols] = q.next[m2.index][c];
        } else {
          for (let r = 0; r < rows; r++) next[(r + m2.steps) % rows][m2.index] = q.next[r][m2.index];
        }
        for (const word of Array.from(remaining)) {
          if (letterMatrixHasWord(next, word)) remaining.delete(word);
        }
        if (!remaining.size) break outer;
      }
    }
    if (remaining.size) return null;
  }

  return { oneCount, twoCount, maxTargetsPerSingleSlide, silhouettes };
}

// Pure helper for audits/tests/hints: exact slide sequences that complete `word`
// (up to `limit` distinct paths). A second slide is only used after a fully quiet
// first slide (zero dictionary matches), matching real shatter rules.
function findTargetSlidePaths(cells, word, maxSlides = 2, limit = 12) {
  const base = cellsToLetterMatrix(cells);
  const rows = base.length, cols = rows ? base[0].length : 0;
  const moves = [];
  for (let index = 0; index < rows; index++) {
    for (let steps = 1; steps < cols; steps++) moves.push({ axis: 'ROW', index, steps });
  }
  for (let index = 0; index < cols; index++) {
    for (let steps = 1; steps < rows; steps++) moves.push({ axis: 'COL', index, steps });
  }
  const applyMove = (matrix, move) => {
    const next = matrix.map(row => row.slice());
    if (move.axis === 'ROW') {
      for (let c = 0; c < cols; c++) next[move.index][(c + move.steps) % cols] = matrix[move.index][c];
    } else {
      for (let r = 0; r < rows; r++) next[(r + move.steps) % rows][move.index] = matrix[r][move.index];
    }
    return next;
  };
  const solves = matrix => letterMatrixHasWord(matrix, word);

  const paths = [];
  const quiet = [];
  for (const move of moves) {
    const next = applyMove(base, move);
    if (solves(next)) {
      paths.push([{ ...move }]);
      if (paths.length >= limit) return paths;
    } else if (scanLetterMatrix(next).length === 0) {
      quiet.push({ move, matrix: next });
    }
  }
  if (maxSlides <= 1) return paths;

  for (const q of quiet) {
    for (const m2 of moves) {
      const next = applyMove(q.matrix, m2);
      if (solves(next)) {
        paths.push([{ ...q.move }, { ...m2 }]);
        if (paths.length >= limit) return paths;
      }
    }
  }
  return paths;
}

// Campaign construction with "Spot-at-a-Glance" L-1 readability and per-target moves.
// Every planted target keeps an exact L-1 horizontal prefix/suffix core on its own row,
// while its missing endpoint is displaced diversely:
//   - COL_V: missing letter shifted vertically in its own endpoint column (1-slide COL solve)
//   - ROW_H: horizontal cyclic row wrap (1-slide ROW solve)
//   - TWO:   missing letter shifted by 1 row + 1 column (2-slide solve; L36+ progression tiers)
// Filler is placed afterwards with strict anti-match, letter-cap and no-double rules so
// cores never move. Hard invariant on 100% of boards: maxTargetsPerSingleSlide === 1.
// ── At-a-Glance Stem Readability & «خزانه» Bonus Richness Measurement (pure) ──────
// Shared by L2–L15 best-of-N candidate selection in buildGlanceCampaignBoard and the
// Band 1 spatial-priming layout tie-breaker in arrangeInitialGridWithPriming
// (js/board-engine.js). Pure letter-matrix functions: never mutate state, never
// touch external RNG, deterministic from inputs.

const _glanceMovesCache = new Map();
function glanceMovesFor(rows, cols) {
  const key = rows + 'x' + cols;
  if (_glanceMovesCache.has(key)) return _glanceMovesCache.get(key);
  const moves = [];
  for (let r = 0; r < rows; r++) for (let s = 1; s < cols; s++) moves.push({ axis: 'ROW', index: r, steps: s });
  for (let c = 0; c < cols; c++) for (let s = 1; s < rows; s++) moves.push({ axis: 'COL', index: c, steps: s });
  _glanceMovesCache.set(key, moves);
  return moves;
}

// Same convention as applyCyclicShift: tile at c moves to (c + steps) % cols.
function glanceShiftMatrix(base, axis, index, steps) {
  const rows = Array.isArray(base) ? base.length : 0;
  const cols = rows && Array.isArray(base[0]) ? base[0].length : 0;
  const span = axis === 'ROW' ? cols : rows;
  const k = span ? (((steps % span) + span) % span) : 0;
  const next = base.map(row => row.slice());
  if (!k || !rows || !cols) return next;
  if (axis === 'ROW') {
    for (let c = 0; c < cols; c++) next[index][(c + k) % cols] = base[index][c];
  } else {
    for (let r = 0; r < rows; r++) next[(r + k) % rows][index] = base[r][index];
  }
  return next;
}

// Allocation-light line scanner identical in hits & order to scanLetterMatrix
// (rows RTL then columns top-down, length 5→3, start ascending) that skips
// per-letter coordinate object allocation and returns lightweight match records.
function glanceScanBoardLight(matrix) {
  const rows = Array.isArray(matrix) ? matrix.length : 0;
  const cols = rows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const out = [];
  if (!rows || !cols) return out;
  const detect = typeof currentWordDetector === 'function'
    ? currentWordDetector()
    : (typeof isDetectableWord === 'function'
      ? isDetectableWord
      : (w => (typeof DICT_SET !== 'undefined' && DICT_SET.has(w))));
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = cols - 1; c >= 0; c--) line += matrix[r][c];
    const maxLen = Math.min(5, line.length);
    for (let len = maxLen; len >= 3; len--) {
      for (let start = 0; start + len <= line.length; start++) {
        const w = line.slice(start, start + len);
        if (detect(w)) out.push({ w: w, len: len, axis: 'ROW', idx: r, start: start });
      }
    }
  }
  for (let c = 0; c < cols; c++) {
    let line = '';
    for (let r = 0; r < rows; r++) line += matrix[r][c];
    const maxLen = Math.min(5, line.length);
    for (let len = maxLen; len >= 3; len--) {
      for (let start = 0; start + len <= line.length; start++) {
        const w = line.slice(start, start + len);
        if (detect(w)) out.push({ w: w, len: len, axis: 'COL', idx: c, start: start });
      }
    }
  }
  return out;
}

// Pure mirror of pickSlideBonusMatch over lightweight scan records: non-target,
// touching a cell whose letter changed in this slide, longest first, slid-line first.
function glanceBestBonusFromLight(hits, before, after, axis, index, targetSet) {
  if (!hits.length) return null;
  const cols = before[0].length, rows = before.length;
  let changedLine = null;
  if (axis === 'ROW') {
    changedLine = new Array(cols);
    for (let c = 0; c < cols; c++) changedLine[c] = after[index][c] !== before[index][c];
  } else {
    changedLine = new Array(rows);
    for (let r = 0; r < rows; r++) changedLine[r] = after[r][index] !== before[r][index];
  }
  let best = null, bestOnSlidLine = false;
  for (const h of hits) {
    if (targetSet.has(h.w)) continue;
    let touches = false, onSlidLine = false;
    if (axis === 'ROW') {
      onSlidLine = h.axis === 'ROW' && h.idx === index;
      if (h.axis === 'ROW') {
        if (h.idx === index) {
          for (let k = 0; k < h.len; k++) {
            if (changedLine[cols - 1 - (h.start + k)]) { touches = true; break; }
          }
        }
      } else {
        // Vertical match on column h.idx: touches slid row `index` iff row `index`
        // lies inside [start, start + len - 1] and that column's intersection changed.
        touches = index >= h.start && index < h.start + h.len && changedLine[h.idx];
      }
    } else {
      onSlidLine = h.axis === 'COL' && h.idx === index;
      if (h.axis === 'COL') {
        if (h.idx === index) {
          for (let k = 0; k < h.len; k++) {
            if (changedLine[h.start + k]) { touches = true; break; }
          }
        }
      } else {
        const rightC = cols - 1 - h.start;
        const leftC = rightC - h.len + 1;
        touches = index >= leftC && index <= rightC && changedLine[h.idx];
      }
    }
    if (!touches) continue;
    if (!best || h.len > best.len || (h.len === best.len && onSlidLine && !bestOnSlidLine)) {
      best = h;
      bestOnSlidLine = onSlidLine;
    }
  }
  return best;
}

// Pure mirror of pickSlideBonusMatch over non-target dictionary matches on a
// shifted board: must touch a changed cell (never a preformed/untouched word),
// longest first, slid-line preferred on equal length.
// Geometric clean 1-direct-step stem completions for `word` on `matrix`:
// - Horizontal RTL: first L-1 letters form a contiguous right-to-left stem on row r,
//   and the last letter w[L-1] sits in an immediately adjacent row (r±1) inside the
//   home column of letter L-1 → one non-wrap 1-step COL slide completes w without
//   moving the stem and without any wrap-around jump.
// - Vertical top-to-bottom: first L-1 letters sit top-to-bottom in column c, and the
//   last letter sits 1 column directly left/right of its home cell → one non-wrap
//   1-step ROW slide completes w without moving the stem.
// Each item carries `homeCells` (where w[0..L-1] sit after `mv`).
function findDirectStemCompletions(matrix, word) {
  const rows = Array.isArray(matrix) ? matrix.length : 0;
  const cols = rows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const w = String(word || '');
  const L = w.length;
  const out = [];
  if (L < 3 || L > cols && L > rows) return out;

  if (L - 1 <= cols - 1) {
    const spanRun = L - 1;
    for (let r = 0; r < rows; r++) {
      for (let c0 = L - 2; c0 < cols; c0++) {
        const homeC = c0 - (L - 1);
        if (homeC < 0 || homeC >= cols) continue;
        let stemOk = true;
        for (let k = 0; k < spanRun; k++) {
          if (matrix[r][c0 - k] !== w[k]) { stemOk = false; break; }
        }
        if (!stemOk) continue;
        for (let dr = -1; dr <= 1; dr += 2) {
          const rs = r + dr;
          if (rs < 0 || rs >= rows || Math.abs(r - rs) !== 1) continue;
          if (matrix[rs][homeC] !== w[L - 1]) continue;
          const steps = ((r - rs) % rows + rows) % rows;
          if (!steps || (steps !== 1 && steps !== rows - 1)) continue;
          const homeCells = [];
          for (let k = 0; k < spanRun; k++) homeCells.push({ r: r, c: c0 - k });
          homeCells.push({ r: r, c: homeC });
          out.push({
            kind: 'row-rtl', mv: { axis: 'COL', index: homeC, steps: steps },
            homeCells: homeCells, fromCell: { r: rs, c: homeC }
          });
        }
      }
    }
  }

  if (L - 1 <= rows - 1) {
    const spanRun = L - 1;
    for (let c = 0; c < cols; c++) {
      for (let r0 = 0; r0 + L - 1 < rows; r0++) {
        const homeR = r0 + (L - 1);
        if (homeR < 0 || homeR >= rows) continue;
        let stemOk = true;
        for (let k = 0; k < spanRun; k++) {
          if (matrix[r0 + k][c] !== w[k]) { stemOk = false; break; }
        }
        if (!stemOk) continue;
        for (let dc = -1; dc <= 1; dc += 2) {
          const cs = c + dc;
          if (cs < 0 || cs >= cols || Math.abs(c - cs) !== 1) continue;
          if (matrix[homeR][cs] !== w[L - 1]) continue;
          const steps = ((c - cs) % cols + cols) % cols;
          if (!steps || (steps !== 1 && steps !== cols - 1)) continue;
          const homeCells = [];
          for (let k = 0; k < spanRun; k++) homeCells.push({ r: r0 + k, c: c });
          homeCells.push({ r: homeR, c: c });
          out.push({
            kind: 'col-ttb', mv: { axis: 'ROW', index: homeR, steps: steps },
            homeCells: homeCells, fromCell: { r: homeR, c: cs }
          });
        }
      }
    }
  }
  return out;
}

// Geometry-only list of displaced stem placements (word letter positions k=0..L-1)
// on which a 1-direct-step completion of the prefix stem exists. Used by Band 1
// priming scatter to place remaining target letters as clean 1-step stems.
function buildDirectStemGeometry(wordLength, rows, cols) {
  const L = wordLength;
  const out = [];
  if (L < 3) return out;
  if (L - 1 <= cols - 1) {
    for (let r = 0; r < rows; r++) {
      for (let c0 = L - 1; c0 < cols; c0++) {
        const homeC = c0 - (L - 1);
        if (homeC < 0) continue;
        for (let dr = -1; dr <= 1; dr += 2) {
          const rs = r + dr;
          if (rs < 0 || rs >= rows || Math.abs(r - rs) !== 1) continue;
          const cells = [];
          for (let k = 0; k <= L - 2; k++) cells.push({ r: r, c: c0 - k });
          cells.push({ r: rs, c: homeC });
          // Also forbid the last letter already sitting on homeC's target row straight away
          const mv = { axis: 'COL', index: homeC, steps: ((r - rs) % rows + rows) % rows };
          out.push({ kind: 'row-rtl', cells: cells, solve: mv });
        }
      }
    }
  }
  if (L - 1 <= rows - 1) {
    for (let c = 0; c < cols; c++) {
      for (let r0 = 0; r0 + L - 1 < rows; r0++) {
        const homeR = r0 + (L - 1);
        for (let dc = -1; dc <= 1; dc += 2) {
          const cs = c + dc;
          if (cs < 0 || cs >= cols || Math.abs(c - cs) !== 1) continue;
          const cells = [];
          for (let k = 0; k <= L - 2; k++) cells.push({ r: r0 + k, c: c });
          cells.push({ r: homeR, c: cs });
          const mv = { axis: 'ROW', index: homeR, steps: ((c - cs) % cols + cols) % cols };
          out.push({ kind: 'col-ttb', cells: cells, solve: mv });
        }
      }
    }
  }
  return out;
}

function glanceMatrixHasWordAtHome(next, homeCells, word) {
  for (let k = 0; k < homeCells.length; k++) {
    if (next[homeCells[k].r][homeCells[k].c] !== word[k]) return false;
  }
  return true;
}

function glanceHasRtlPrefixStem(matrix, word) {
  const rows = matrix.length, cols = matrix[0].length;
  for (let r = 0; r < rows; r++) {
    for (let c = 1; c < cols; c++) {
      if (matrix[r][c] === word[0] && matrix[r][c - 1] === word[1]) return true;
    }
  }
  return false;
}

function glanceHasVerticalPrefixStem(matrix, word) {
  const rows = matrix.length, cols = matrix[0].length;
  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (matrix[r][c] === word[0] && matrix[r + 1][c] === word[1]) return true;
    }
  }
  return false;
}

function glanceLongestFragment(matrix, word) {
  const rows = matrix.length, cols = matrix[0].length, L = word.length;
  if (!L) return 0;
  const lines = [];
  for (let r = 0; r < rows; r++) {
    let s = '';
    for (let c = cols - 1; c >= 0; c--) s += matrix[r][c];
    lines.push(s);
  }
  for (let c = 0; c < cols; c++) {
    let s = '';
    for (let r = 0; r < rows; r++) s += matrix[r][c];
    lines.push(s);
  }
  for (let len = L; len >= 1; len--) {
    for (let st = 0; st + len <= L; st++) {
      const sub = word.slice(st, st + len);
      if (lines.some(line => line.indexOf(sub) !== -1)) return len;
    }
  }
  return 0;
}

// Unified composite score: At-a-Glance RTL stem flow + direct non-wrap 1-step stems +
// silhouette separation, balanced with 1-shift and instant-glance creditable bonus
// richness (plus 2-shift creditable bonus when measured in full mode).
function glanceCompositeScore(m) {
  return (m.nonWrapOneSlideTargetCount || 0) * 110 +
    (m.directOneStepTargetCount || 0) * 70 +
    (m.rtlPrefixStemTargetCount || 0) * 50 +
    (m.instantGlanceBonusCount || 0) * 45 +
    (m.oneShiftCreditCount || 0) * 10 +
    (m.twoShiftCreditCount || 0) * 1.5 -
    (m.misleadingFragmentCount || 0) * 30 -
    (m.adjacentDuplicatePairs || 0) * 60 -
    (m.multiSlideTargetCount || 0) * 400 -
    (m.maxTargetsPerSingleSlide > 1 ? (m.maxTargetsPerSingleSlide - 1) * 300 : 0) -
    (m.initialMatches || 0) * 2000;
}

function measureGlanceAndBonus(cellsOrMatrix, plantedTargets, allTargets, options) {
  const opts = options || {};
  const full = opts.full !== false;
  const matrix = (Array.isArray(cellsOrMatrix) ? cellsOrMatrix : []).map(row =>
    (Array.isArray(row) ? row : []).map(cell => typeof cell === 'string' ? cell : ((cell && cell.letter) || '')));
  const rows = matrix.length, cols = rows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const planted = Array.isArray(plantedTargets) && plantedTargets.length
    ? plantedTargets.map(w => normalizeWord(String(w))) : [];
  const rawTargets = Array.isArray(allTargets) && allTargets.length ? allTargets : planted;
  const targets = [];
  const seenT = new Set();
  rawTargets.forEach(raw => {
    const w = normalizeWord(String(raw || ''));
    if (w && !seenT.has(w)) { seenT.add(w); targets.push(w); }
  });
  const targetSet = new Set(targets);

  let adjacentDuplicatePairs = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 1; c < cols; c++) {
      if (matrix[r][c] && matrix[r][c] === matrix[r][c - 1]) adjacentDuplicatePairs++;
    }
  }
  const initialMatches = rows && cols ? glanceScanBoardLight(matrix).length : 0;
  const moves = rows && cols ? glanceMovesFor(rows, cols) : [];
  const oneShiftSet = new Set();
  const nonWrapSet = new Set();
  const quietFirst = [];
  let maxTargetsPerSingleSlide = 0;
  let multiSlideTargetCount = 0;

  for (const mv of moves) {
    const next = glanceShiftMatrix(matrix, mv.axis, mv.index, mv.steps);
    const hits = glanceScanBoardLight(next);
    const span = mv.axis === 'ROW' ? cols : rows;
    if (hits.length) {
      const best = glanceBestBonusFromLight(hits, matrix, next, mv.axis, mv.index, targetSet);
      if (best) oneShiftSet.add(best.w);
    } else if (full) {
      quietFirst.push(next);
    }

    // Target solves on this slide (planted + deferred all checked)
    const foundWords = new Set();
    for (let i = 0; i < hits.length; i++) foundWords.add(hits[i].w);
    let solvedCount = 0;
    for (const w of targetSet) if (foundWords.has(w)) solvedCount++;
    if (solvedCount > maxTargetsPerSingleSlide) maxTargetsPerSingleSlide = solvedCount;
    if (solvedCount > 1) multiSlideTargetCount++;

    // Non-wrap 1-step target solves (1-step slide, matched letters never cross wrap seam)
    if (mv.steps === 1 || mv.steps === span - 1) {
      for (const w of targets) {
        if (nonWrapSet.has(w) || !foundWords.has(w)) continue;
        let clean = false;
        const scanLine = (letters, coords) => {
          const str = letters.join('');
          let from = 0;
          while (!clean) {
            const idx = str.indexOf(w, from);
            if (idx === -1) break;
            let allAdj = true;
            for (let k = 0; k < w.length; k++) {
              const dst = coords[idx + k];
              let sr = dst.r, sc = dst.c;
              if (mv.axis === 'ROW') sc = ((dst.c - mv.steps) % cols + cols) % cols;
              else sr = ((dst.r - mv.steps) % rows + rows) % rows;
              // Stationary (0) or 1 direct adjacent step (1); never a wrap-around jump (>1)
              if (Math.abs(sr - dst.r) + Math.abs(sc - dst.c) > 1) { allAdj = false; break; }
            }
            if (allAdj) { clean = true; break; }
            from = idx + 1;
          }
        };
        for (let r = 0; r < rows && !clean; r++) {
          const letters = [], coords = [];
          for (let c = cols - 1; c >= 0; c--) { letters.push(next[r][c]); coords.push({ r: r, c: c }); }
          scanLine(letters, coords);
        }
        for (let c = 0; c < cols && !clean; c++) {
          const letters = [], coords = [];
          for (let r = 0; r < rows; r++) { letters.push(next[r][c]); coords.push({ r: r, c: c }); }
          scanLine(letters, coords);
        }
        if (clean) nonWrapSet.add(w);
      }
    }
  }

  let rtlPrefixStemTargetCount = 0, verticalPrefixStemTargetCount = 0, directOneStepTargetCount = 0;
  const directTargetWords = [];
  const directTargetSet = new Set();
  for (const w of targets) {
    if (glanceHasRtlPrefixStem(matrix, w)) rtlPrefixStemTargetCount++;
    if (glanceHasVerticalPrefixStem(matrix, w)) verticalPrefixStemTargetCount++;
    const stems = findDirectStemCompletions(matrix, w);
    for (const s of stems) {
      const next = glanceShiftMatrix(matrix, s.mv.axis, s.mv.index, s.mv.steps);
      if (glanceMatrixHasWordAtHome(next, s.homeCells, w)) {
        directOneStepTargetCount++;
        directTargetWords.push(w);
        directTargetSet.add(w);
        break;
      }
    }
  }

  let misleadingFragmentCount = 0;
  for (const w of targets) {
    if (directTargetSet.has(w)) continue;
    if (glanceLongestFragment(matrix, w) >= w.length - 1) misleadingFragmentCount++;
  }

  const instantBonusWords = [];
  if (oneShiftSet.size) {
    const sortedOne = Array.from(oneShiftSet).sort();
    for (const b of sortedOne) {
      const stems = findDirectStemCompletions(matrix, b);
      for (const s of stems) {
        const next = glanceShiftMatrix(matrix, s.mv.axis, s.mv.index, s.mv.steps);
        if (!glanceMatrixHasWordAtHome(next, s.homeCells, b)) continue;
        const hits = glanceScanBoardLight(next);
        const best = glanceBestBonusFromLight(hits, matrix, next, s.mv.axis, s.mv.index, targetSet);
        if (best && best.w === b) { instantBonusWords.push(b); break; }
      }
    }
  }

  const oneShiftCreditWords = Array.from(oneShiftSet).sort();
  const twoShiftSet = new Set();
  if (full) {
    for (const q of quietFirst) {
      for (const mv of moves) {
        const next = glanceShiftMatrix(q, mv.axis, mv.index, mv.steps);
        const hits = glanceScanBoardLight(next);
        if (!hits.length) continue;
        const best = glanceBestBonusFromLight(hits, q, next, mv.axis, mv.index, targetSet);
        if (best) twoShiftSet.add(best.w);
      }
    }
  }
  const twoShiftCreditWords = Array.from(twoShiftSet).sort();

  let multisetBonus3Count = 0;
  if (full && typeof DICT_BY_LEN !== 'undefined' && DICT_BY_LEN[3]) {
    const counts = {};
    matrix.forEach(row => row.forEach(ch => { if (ch) counts[ch] = (counts[ch] || 0) + 1; }));
    for (const w of DICT_BY_LEN[3]) {
      if (targetSet.has(w)) continue;
      if (w[0] === w[1] && w[1] === w[2]) {
        if ((counts[w[0]] || 0) >= 3) multisetBonus3Count++;
      } else if (w[0] === w[1] || w[0] === w[2]) {
        if ((counts[w[0]] || 0) >= 2 && (counts[w[2]] || 0) >= 1) multisetBonus3Count++;
      } else if (w[1] === w[2]) {
        if ((counts[w[1]] || 0) >= 2 && (counts[w[0]] || 0) >= 1) multisetBonus3Count++;
      } else if ((counts[w[0]] || 0) >= 1 && (counts[w[1]] || 0) >= 1 && (counts[w[2]] || 0) >= 1) {
        multisetBonus3Count++;
      }
    }
  }

  return {
    rows, cols, initialMatches, adjacentDuplicatePairs,
    maxTargetsPerSingleSlide, multiSlideTargetCount,
    oneShiftCreditWords, oneShiftCreditCount: oneShiftCreditWords.length,
    instantBonusWords, instantGlanceBonusCount: instantBonusWords.length,
    rtlPrefixStemTargetCount, verticalPrefixStemTargetCount,
    directOneStepTargetCount, directTargetWords,
    nonWrapOneSlideTargetCount: nonWrapSet.size,
    misleadingFragmentCount,
    twoShiftCreditWords, twoShiftCreditCount: twoShiftCreditWords.length,
    withinTwoCreditCount: full ? new Set([...oneShiftCreditWords, ...twoShiftCreditWords]).size : oneShiftCreditWords.length,
    multisetBonus3Count
  };
}

// ── Chapter 1 live-board ease floor (L2–L20) ────────────────────────────────
// Every live initial Chapter-1 board must stay quiet AND immediately playable:
//   • 2-target boards (L2–L8 2×3 and L9/L13 3×3): >= 1 planted target has a
//     verified non-wrap 1-slide solve (prefer 2), and ZERO planted targets
//     need more than 2 slides.
//   • 3–4 word 3×3 boards (L10–L12, L14–L20): >= 2 planted targets solve in
//     1 slide (at least 1 non-wrap), and ZERO planted targets need > 2 slides.
// Shared by best-of-N live finalist rescoring and the Band 1 priming pass.
function glanceWordNonWrapAfterShift(next, mv, word, rows, cols) {
  const span = mv.axis === 'ROW' ? cols : rows;
  const scanLine = (letters, coords) => {
    const str = letters.join('');
    let from = 0;
    while (from <= str.length - word.length) {
      const idx = str.indexOf(word, from);
      if (idx === -1) return false;
      let allAdj = true;
      for (let k = 0; k < word.length; k++) {
        const dst = coords[idx + k];
        let sr = dst.r, sc = dst.c;
        if (mv.axis === 'ROW') sc = ((dst.c - mv.steps) % cols + cols) % cols;
        else sr = ((dst.r - mv.steps) % rows + rows) % rows;
        // Stationary (0) or one direct adjacent step (1); never a wrap jump (>1)
        if (Math.abs(sr - dst.r) + Math.abs(sc - dst.c) > 1) { allAdj = false; break; }
      }
      if (allAdj) return true;
      from = idx + 1;
    }
    return false;
  };
  for (let r = 0; r < rows; r++) {
    const letters = [], coords = [];
    for (let c = cols - 1; c >= 0; c--) { letters.push(next[r][c]); coords.push({ r: r, c: c }); }
    if (scanLine(letters, coords)) return true;
  }
  for (let c = 0; c < cols; c++) {
    const letters = [], coords = [];
    for (let r = 0; r < rows; r++) { letters.push(next[r][c]); coords.push({ r: r, c: c }); }
    if (scanLine(letters, coords)) return true;
  }
  return false;
}

const _earlyEaseFloorCache = new Map();
function evaluateEarlyLiveEaseFloor(cellsOrMatrix, plantedTargets, levelNum) {
  const matrix = (Array.isArray(cellsOrMatrix) ? cellsOrMatrix : []).map(row =>
    (Array.isArray(row) ? row : []).map(cell => typeof cell === 'string' ? cell : ((cell && cell.letter) || '')));
  const rows = matrix.length, cols = rows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const planted = [];
  const seen = new Set();
  (Array.isArray(plantedTargets) ? plantedTargets : []).forEach(raw => {
    const w = normalizeWord(String(raw || ''));
    if (w && !seen.has(w)) { seen.add(w); planted.push(w); }
  });
  const total = planted.length;
  const lv = Math.floor(Number(levelNum));
  const easeBand = lv >= 21;
  const band = lv >= 21 && lv <= 60 ? 2 : (lv >= 61 ? 3 : 1);
  const result = {
    ok: false, total, quiet: false, strict: total >= 3, band: band,
    oneSlide: 0, nonWrapOneSlide: 0, withinTwo: 0, beyondTwo: total,
    preferTwo: false, oneSlideWords: [], nonWrapWords: [], beyondWords: planted.slice()
  };
  if (!rows || !cols || !total) return result;
  const key = rows + 'x' + cols + '|' + (Number.isFinite(lv) ? lv : 0) + '|' + planted.slice().sort().join(',') + '|' +
    matrix.map(row => row.join('')).join('/');
  const cached = _earlyEaseFloorCache.get(key);
  if (cached) return cached;

  const baseHits = glanceScanBoardLight(matrix);
  result.quiet = baseHits.length === 0;
  if (!result.quiet) {
    if (_earlyEaseFloorCache.size > 800) _earlyEaseFloorCache.clear();
    _earlyEaseFloorCache.set(key, result);
    return result;
  }

  const moves = glanceMovesFor(rows, cols);
  const oneSet = new Set();
  const nonWrapSet = new Set();
  const quietFirst = [];
  for (const mv of moves) {
    const next = glanceShiftMatrix(matrix, mv.axis, mv.index, mv.steps);
    const hits = glanceScanBoardLight(next);
    if (!hits.length) quietFirst.push(next);
    if (!hits.length) continue;
    const found = new Set();
    for (let i = 0; i < hits.length; i++) found.add(hits[i].w);
    const span = mv.axis === 'ROW' ? cols : rows;
    const isUnit = mv.steps === 1 || mv.steps === span - 1;
    for (const w of planted) {
      if (!found.has(w)) continue;
      oneSet.add(w);
      if (isUnit && !nonWrapSet.has(w) && glanceWordNonWrapAfterShift(next, mv, w, rows, cols)) {
        nonWrapSet.add(w);
      }
    }
  }

  const withinSet = new Set(oneSet);
  const remaining = planted.filter(w => !oneSet.has(w));
  if (remaining.length) {
    outer: for (const q of quietFirst) {
      for (const mv of moves) {
        const next = glanceShiftMatrix(q, mv.axis, mv.index, mv.steps);
        // Direct per-target match check (same RTL-row / top-down-column geometry
        // as glanceScanBoardLight) instead of rescanning the whole dictionary.
        for (const w of remaining) {
          if (!withinSet.has(w) && letterMatrixHasWord(next, w)) withinSet.add(w);
        }
        if (remaining.every(w => withinSet.has(w))) break outer;
      }
    }
  }

  result.oneSlide = oneSet.size;
  result.nonWrapOneSlide = nonWrapSet.size;
  result.withinTwo = withinSet.size;
  result.beyondTwo = planted.filter(w => !withinSet.has(w)).length;
  result.oneSlideWords = planted.filter(w => oneSet.has(w));
  result.nonWrapWords = planted.filter(w => nonWrapSet.has(w));
  result.beyondWords = planted.filter(w => !withinSet.has(w));
  if (easeBand) {
    // Band 2 (L21–L60) and Band 3 (L61–L150) ease floor: quiet board, >= 1 live
    // 1-slide planted target (prefer non-wrap and >= 2 when available), and ZERO
    // planted targets needing more than 2 slides.
    result.preferTwo = result.oneSlide >= 2 || result.nonWrapOneSlide >= 1;
    result.ok = result.quiet && result.beyondTwo === 0 && result.oneSlide >= 1;
  } else {
    result.preferTwo = !result.strict && nonWrapSet.size >= 2;
    result.ok = result.quiet && result.beyondTwo === 0 && (result.strict
      ? (result.oneSlide >= 2 && result.nonWrapOneSlide >= 1)
      : (result.nonWrapOneSlide >= 1));
  }

  if (_earlyEaseFloorCache.size > 800) _earlyEaseFloorCache.clear();
  _earlyEaseFloorCache.set(key, result);
  return result;
}

// Domino Clue Taper:
//   L2–L20  : starter index-0 clue + chain reveal on each solved target.
//   L21–L35 : starter index-0 clue (preferring the 4-letter target when present)
//             + chain reveal on each solved target.
//   L36–L50 : starter index-0 clue ONLY (longest/4-letter target) — no chain reveal.
//   L51+    : no domino clues at all.
// Chain reveal exposes ONE unrevealed letter (index 0 preferred) on the next
// unsolved target — only if that word still has >= 2 hidden letters, so a word is
// never auto-completed.
function revealDominoClueForUnsolved() {
  const lv = Math.floor(Number(state.level));
  if (!(lv >= 2 && lv <= 35)) return null;
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return null;
  const words = Array.isArray(state.targetWords) ? state.targetWords : [];
  if (!words.length) return null;
  if (!state.revealedClues || typeof state.revealedClues !== 'object' || Array.isArray(state.revealedClues)) {
    state.revealedClues = {};
  }
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!word || state.foundTargets.has(word)) continue;
    const key = normalizeWord(word);
    if (!key) continue;
    const already = revealedClueIndices(word);
    const hidden = key.length - already.length;
    if (hidden < 2) continue;
    const revealed = new Set(already);
    let pick = -1;
    for (let idx = 0; idx < key.length; idx++) {
      if (!revealed.has(idx)) { pick = idx; break; }
    }
    if (pick === -1) continue;
    state.revealedClues[key] = already.concat(pick).sort((a, b) => a - b)
      .slice(0, Math.max(0, key.length - 1));
    return { word: word, key: key, index: pick };
  }
  return null;
}

// Starter clue word for a fresh stage (null = no starter clue):
//   L2–L20  : first target (Chapter 1 order)
//   L21–L50 : longest target (prefers the 4-letter word when present)
//   L51–L100: ONLY the 4 brand-new debut stages (L60 4×4, L75 4×5, L77 first
//             5-letter, L93 5×5) get one index-0 clue on the longest target;
//             every other L51–L100 stage is chain-free with no starter clue.
//   L101+   : none
function starterClueTargetForLevel(levelNum, targets) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 2 && lv <= 100)) return null;
  const list = Array.isArray(targets) ? targets : [];
  if (!list.length) return null;
  if (lv <= 20) return list[0];
  if (lv >= 51 && lv !== 60 && lv !== 75 && lv !== 77 && lv !== 93) return null;
  let best = '';
  for (let i = 0; i < list.length; i++) {
    const w = String(list[i] || '');
    if (w && w.length > best.length) best = w;
  }
  return best || null;
}

const FRESH_TARGET_ATTEMPTS = 16;
const EARLY_FRESH_TARGET_ATTEMPTS = 64;
const EARLY_ONBOARDING_MIN_LEVEL = 2;
const EARLY_ONBOARDING_MAX_LEVEL = 20;
const EARLY_BEST_OF_N_CANDIDATES = 24;
const EARLY_BEST_OF_N_MAX_ATTEMPTS = 256;
const EARLY_LIVE_FINALISTS = 4;
// Chapter 2 (L21–L50) lightweight best-of-N: enough variety to pick a calm live
// primed layout without bloating generation time across 30 stages.
const BAND2_BEST_OF_N_CANDIDATES = 6;
const BAND2_LIVE_FINALISTS = 2;
// Chapter 3 (L51–L100) lightweight best-of-N: same fast deterministic budgets
// as Band 2 while keeping live ease-floor rescoring on every stage.
const BAND3_BEST_OF_N_CANDIDATES = 6;
const BAND3_LIVE_FINALISTS = 2;

function earlyMultisetBonus3Count(matrix, targets) {
  if (typeof DICT_BY_LEN === 'undefined' || !DICT_BY_LEN[3] || !matrix.length) return 0;
  const targetSet = new Set(targets.map(w => normalizeWord(String(w))));
  const counts = {};
  matrix.forEach(row => row.forEach(ch => { if (ch) counts[ch] = (counts[ch] || 0) + 1; }));
  let n = 0;
  for (const w of DICT_BY_LEN[3]) {
    if (targetSet.has(w)) continue;
    if (w[0] === w[1] && w[1] === w[2]) {
      if ((counts[w[0]] || 0) >= 3) n++;
    } else if (w[0] === w[1]) {
      if ((counts[w[0]] || 0) >= 2 && (counts[w[2]] || 0) >= 1) n++;
    } else if (w[0] === w[2]) {
      if ((counts[w[0]] || 0) >= 2 && (counts[w[1]] || 0) >= 1) n++;
    } else if (w[1] === w[2]) {
      if ((counts[w[1]] || 0) >= 2 && (counts[w[0]] || 0) >= 1) n++;
    } else if ((counts[w[0]] || 0) && (counts[w[1]] || 0) && (counts[w[2]] || 0)) {
      n++;
    }
  }
  return n;
}

function isEarlyOnboardingLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  return lv >= EARLY_ONBOARDING_MIN_LEVEL && lv <= EARLY_ONBOARDING_MAX_LEVEL;
}

function buildGlanceCampaignBoard(levelNum, nonce, plan, exclude, forcedTargets, glanceOptions) {
  const { rows, cols, gridSize } = plan;
  const P = Math.min(plan.lengths.length, rows);
  const unitOnly = levelNum <= UNIT_SHIFT_MAX_LEVEL || plan.maxShifts === 1;
  const unitSolveNeeded = plan.maxShifts === 1;
  const gopts = glanceOptions || {};
  const forced = Array.isArray(forcedTargets) && forcedTargets.length === plan.lengths.length
    ? forcedTargets.slice() : null;
  const tier = gopts.tier || (levelNum <= 35 ? 'early' : levelNum <= 60 ? 'mid' : 'late');
  const maxAttempts = Math.max(1, Math.min(640, Math.floor(Number(gopts.maxAttempts) || 640)));
  const earlyBand = isEarlyOnboardingLevel(levelNum);
  const band2Band = levelNum >= 21 && levelNum <= 50;
  const phase3Band = levelNum >= 51 && levelNum <= 100;
  const phase4Band = levelNum >= 101 && levelNum <= 150;
  const phase5Band = levelNum >= 151;
  const easeBand = earlyBand || band2Band || phase3Band || phase4Band || phase5Band;
  const attemptLimit = easeBand ? Math.min(maxAttempts, EARLY_BEST_OF_N_MAX_ATTEMPTS) : maxAttempts;
  const bestOfNTarget = earlyBand ? EARLY_BEST_OF_N_CANDIDATES
    : (phase3Band || phase4Band || phase5Band) ? BAND3_BEST_OF_N_CANDIDATES : BAND2_BEST_OF_N_CANDIDATES;
  const liveFinalistCount = earlyBand ? EARLY_LIVE_FINALISTS
    : (phase3Band || phase4Band || phase5Band) ? BAND3_LIVE_FINALISTS : BAND2_LIVE_FINALISTS;
  const earlyByTargets = new Map();
  let earlyValidCount = 0;

  for (let attempt = 0; attempt < attemptLimit; attempt++) {
    const rng = createRng(`${levelSeed(levelNum, nonce)}:glance:${attempt}`);
    // قاعده‌ی «تخته‌ی ثابت»: واژه‌ها باید چنان انتخاب شوند که چندمجموعه‌ی یک
    // تخته‌ی واحد (همراه با حروف کاشته‌شده) ساخت همه‌ی هدف‌ها را ممکن کند.
    // تلاش‌های نخست هدف‌های استفاده‌نشده را ترجیح می‌دهند؛ اگر چیدمان سخت بود
    // (واژه‌های کم‌حرف/دیرکاشت) پس از سقف تلاش، انتخاب به حالت پایه برمی‌گردد
    // تا ساخت تخته هرگز کند یا ناموفق نشود.
    const fresh = attempt < (earlyBand ? EARLY_FRESH_TARGET_ATTEMPTS : (band2Band || phase3Band || phase4Band || phase5Band) ? 32 : FRESH_TARGET_ATTEMPTS);
    const targets = forced ? forced.slice()
      : pickStaticTargetWords(plan.lengths, rng, exclude, levelNum, rows, rows * cols, { fresh });
    if (!targets || targets.length !== plan.lengths.length) continue;
    const plantedTargets = targets.slice(0, P);
    if (new Set(plantedTargets).size !== P) continue;

    const rowOrder = shuffleInPlace(Array.from({ length: rows }, (_, i) => i), rng);
    let twoWanted = 0;
    if (tier === 'mid') twoWanted = P >= 3 && rng() < 0.35 ? 1 : 0;
    else if (tier === 'late') twoWanted = P >= 4 ? (rng() < 0.5 ? 2 : 1) : 1;
    const idxOrder = shuffleInPlace(Array.from({ length: P }, (_, i) => i), rng);
    const wantTwo = new Set(idxOrder.slice(0, twoWanted));
    const colFirst = rng() < 0.5;
    const axisBag = shuffleInPlace(plantedTargets.map((w, i) => ((i % 2 === 0) === colFirst ? 'COL' : 'ROW')), rng);
    const prefKinds = plantedTargets.map((w, i) => (wantTwo.has(i) ? 'TWO' : axisBag[i]));

    const cells = emptyCellMatrix(rows, cols);
    const occupied = Array.from({ length: rows }, () => Array(cols).fill(false));
    const avoidLetter = Array.from({ length: rows }, () => Array.from({ length: cols }, () => new Set()));
    const s1Constraints = [];
    let planOk = true;

    // Build every planted target's candidate placements up front (seeded). A small
    // backtracking search then assigns them, so a greedy early choice can never
    // starve a later target on tight boards where all target letters are present.
    const candidateLists = [];
    for (let i = 0; i < P; i++) {
      const w = plantedTargets[i], L = w.length, r = rowOrder[i];
      const candidates = [];
      const starts = shuffleInPlace(Array.from({ length: cols - L + 1 }, (_, s) => s), rng);
      const dCols = unitOnly ? Array.from(new Set([1, rows - 1]))
        : shuffleInPlace(Array.from({ length: rows - 1 }, (_, d) => d + 1), rng);
      const dRows = unitOnly ? Array.from(new Set([1, cols - 1]))
        : shuffleInPlace(Array.from({ length: cols - 1 }, (_, d) => d + 1), rng);

      // 1) Column-displaced missing endpoint (solved by a column slide on cHome).
      for (const start of starts) {
        const pos = wordPositions('ROW', r, start, L);
        for (const mIdx of [0, L - 1]) {
          const coreKs = [];
          for (let k = 0; k < L; k++) if (k !== mIdx) coreKs.push(k);
          const cHome = pos[mIdx].c;
          for (const d of dCols) {
            if (d < 1 || d >= rows) continue;
            const solveSteps = normShiftSteps(-d, rows);
            if (!solveSteps) continue;
            candidates.push({
              kind: 'COL_V', mIdx, coreKs, start,
              corePlaced: coreKs.map(k => pos[k]),
              mPos: { r: (r + d) % rows, c: cHome },
              mLetter: w[mIdx],
              solve: [{ axis: 'COL', index: cHome, steps: solveSteps }],
              solveKey: 'COL:' + cHome + ':' + solveSteps,
              pen: (prefKinds[i] === 'COL' ? 0 : 4) + rng() * 4
            });
          }
        }
      }

      // 2) Horizontal cyclic row wrap (solved by a row slide on the core row).
      for (const start of starts) {
        const pos = wordPositions('ROW', r, start, L);
        for (const mIdx of [0, L - 1]) {
          const coreKs = [];
          for (let k = 0; k < L; k++) if (k !== mIdx) coreKs.push(k);
          const coreWord = mIdx === 0 ? w.slice(1) : w.slice(0, L - 1);
          for (const d of dRows) {
            if (d < 1 || d >= cols) continue;
            const scr = pos.map(p => ({ r, c: (p.c + d) % cols }));
            const phys = Array(cols).fill('');
            for (let k = 0; k < L; k++) phys[scr[k].c] = w[k];
            const line = phys.slice().reverse().join('');
            if (!line.includes(coreWord) || line.includes(w)) continue;
            const solveSteps = normShiftSteps(-d, cols);
            if (!solveSteps) continue;
            candidates.push({
              kind: 'ROW_H', mIdx, coreKs, start,
              corePlaced: coreKs.map(k => scr[k]),
              mPos: scr[mIdx],
              mLetter: w[mIdx],
              solve: [{ axis: 'ROW', index: r, steps: solveSteps }],
              solveKey: 'ROW:' + r + ':' + solveSteps,
              pen: (prefKinds[i] === 'ROW' ? 0 : 4) + rng() * 4
            });
          }
        }
      }

      // 3) Two-slide displacement: missing letter offset by 1 row + 1 column.
      if (tier !== 'early') {
        for (const start of starts) {
          const pos = wordPositions('ROW', r, start, L);
          for (const mIdx of [0, L - 1]) {
            const coreKs = [];
            for (let k = 0; k < L; k++) if (k !== mIdx) coreKs.push(k);
            const homeC = pos[mIdx].c;
            const k2s = unitOnly ? Array.from(new Set([1, rows - 1]))
              : shuffleInPlace(Array.from(new Set([1, rows - 1, 2, rows - 2])), rng);
            const k1s = unitOnly ? Array.from(new Set([1, cols - 1]))
              : shuffleInPlace(Array.from(new Set([1, cols - 1, 2, cols - 2])), rng);
            for (const k2 of k2s) {
              for (const k1 of k1s) {
                if (!k2 || !k1 || k2 >= rows || k1 >= cols) continue;
                const rM = normShiftSteps(r - k2, rows);
                const cM = normShiftSteps(homeC - k1, cols);
                if (rM === r || cM === homeC) continue;
                const s1Steps = normShiftSteps(homeC - cM, cols);
                const s2Steps = normShiftSteps(r - rM, rows);
                if (!s1Steps || !s2Steps) continue;
                candidates.push({
                  kind: 'TWO', mIdx, coreKs, start,
                  corePlaced: coreKs.map(k => pos[k]),
                  mPos: { r: rM, c: cM },
                  mLetter: w[mIdx],
                  homeC,
                  solve: [
                    { axis: 'ROW', index: rM, steps: s1Steps },
                    { axis: 'COL', index: homeC, steps: s2Steps }
                  ],
                  solveKey: 'TWO:' + rM + ':' + homeC + ':' + s1Steps,
                  pen: (wantTwo.has(i) ? 0 : 18) + rng() * 4
                });
              }
            }
          }
        }
      }

      candidates.sort((a, b) => a.pen - b.pen);
      candidateLists.push(candidates);
    }

    const opts = new Array(P).fill(null);
    const usedSolveKeys = new Set();
    const usedStartCounts = {};
    let dfsNodes = 0;
    const DFS_NODE_BUDGET = earlyBand ? 900 : 340;
    const DFS_BRANCH_LIMIT = earlyBand ? 28 : 22;

    function placeTargetAt(i, twoAlready) {
      if (i === P) return true;
      if (++dfsNodes > DFS_NODE_BUDGET) return false;
      const w = plantedTargets[i];
      const candidates = candidateLists[i];
      let tried = 0;
      for (let ci = 0; ci < candidates.length && tried < DFS_BRANCH_LIMIT; ci++) {
        const o = candidates[ci];
        // Two targets sharing one solving slide would be a multi-target slide ⇒ banned.
        if (usedSolveKeys.has(o.solveKey)) continue;
        if (o.kind === 'TWO' && !wantTwo.has(i)) {
          if (tier === 'mid') continue;
          if (twoAlready >= twoWanted + 1) continue;
        }
        if (occupied[o.mPos.r][o.mPos.c]) continue;
        let free = true;
        for (const p of o.corePlaced) if (occupied[p.r][p.c]) { free = false; break; }
        if (!free) continue;
        // Phase 4 (L101–L150) + Phase 5 (L151+): prune placements that would put
        // two identical letters side-by-side horizontally — the exact
        // adjacent-duplicate invariant evaluateGlanceCandidate enforces — before
        // mutating the board.
        if (phase4Band || phase5Band) {
          const placed = [];
          for (let idx = 0; idx < o.corePlaced.length; idx++) {
            placed.push({ r: o.corePlaced[idx].r, c: o.corePlaced[idx].c, ch: w[o.coreKs[idx]] });
          }
          placed.push({ r: o.mPos.r, c: o.mPos.c, ch: o.mLetter });
          let adjDup = false;
          for (let pi = 0; pi < placed.length && !adjDup; pi++) {
            const pc = placed[pi];
            for (let side = -1; side <= 1 && !adjDup; side += 2) {
              const cc = pc.c + side;
              if (cc < 0 || cc >= cols) continue;
              let nb = '';
              for (let pj = 0; pj < placed.length; pj++) {
                if (placed[pj].r === pc.r && placed[pj].c === cc) { nb = placed[pj].ch; break; }
              }
              if (!nb) nb = (cells[pc.r][cc] && cells[pc.r][cc].letter) || '';
              if (nb === pc.ch) adjDup = true;
            }
          }
          if (adjDup) continue;
        }
        tried++;

        // Place temporarily on the sparse board; skip if these letters already form
        // any dictionary word (target or incidental) on their row or column.
        for (let idx = 0; idx < o.corePlaced.length; idx++) {
          const p = o.corePlaced[idx];
          cells[p.r][p.c] = { letter: w[o.coreKs[idx]], isTarget: true };
        }
        cells[o.mPos.r][o.mPos.c] = { letter: o.mLetter, isTarget: true };
        let sparseQuiet = true;
        for (const p of o.corePlaced) {
          if (refillCellCreatesMatch(cells, p.r, p.c)) { sparseQuiet = false; break; }
        }
        if (sparseQuiet && refillCellCreatesMatch(cells, o.mPos.r, o.mPos.c)) sparseQuiet = false;

        if (sparseQuiet) {
          for (const p of o.corePlaced) occupied[p.r][p.c] = true;
          occupied[o.mPos.r][o.mPos.c] = true;
          usedSolveKeys.add(o.solveKey);
          usedStartCounts[o.start] = (usedStartCounts[o.start] || 0) + 1;
          opts[i] = o;
          if (placeTargetAt(i + 1, twoAlready + (o.kind === 'TWO' ? 1 : 0))) return true;
          opts[i] = null;
          usedStartCounts[o.start] -= 1;
          usedSolveKeys.delete(o.solveKey);
          for (const p of o.corePlaced) occupied[p.r][p.c] = false;
          occupied[o.mPos.r][o.mPos.c] = false;
        }
        for (const p of o.corePlaced) cells[p.r][p.c] = { letter: '', isTarget: false };
        cells[o.mPos.r][o.mPos.c] = { letter: '', isTarget: false };
      }
      return false;
    }

    planOk = placeTargetAt(0, 0);
    if (!planOk) continue;

    // Soft letter-avoidance guide so filler does not hand out accidental 1-slide
    // solves (especially for intended 2-slide targets) or cross-target shortcuts.
    for (let i = 0; i < P; i++) {
      const chosen = opts[i];
      const r = rowOrder[i];
      if (chosen.kind === 'TWO') {
        s1Constraints.push({ row: chosen.solve[0].index, steps: chosen.solve[0].steps });
        for (let c = 0; c < cols; c++) avoidLetter[r][c].add(chosen.mLetter);
        for (let rr = 0; rr < rows; rr++) avoidLetter[rr][chosen.homeC].add(chosen.mLetter);
      } else {
        for (let c = 0; c < cols; c++) avoidLetter[r][c].add(chosen.mLetter);
        if (chosen.kind === 'COL_V') {
          for (let rr = 0; rr < rows; rr++) avoidLetter[rr][chosen.mPos.c].add(chosen.mLetter);
        }
      }
    }
    if (scanLetterMatrix(cellsToLetterMatrix(cells)).length) continue;
    if (!planOk) continue;
    if (scanLetterMatrix(cellsToLetterMatrix(cells)).length) continue;

    // Quiet filler fill (never overwrites a single core or displaced target letter).
    // قاعده‌ی «تخته‌ی ثابت»: حروفِ کمبودِ همه‌ی هدف‌ها (به‌جز آنچه در کاشته‌ها هست)
    // همین‌جا به‌عنوان کاشیِ هدف روی خانه‌های خالی می‌نشینند تا هیچ حرفی میان
    // مرحله لازم نباشد؛ سپس باقی خانه‌ها با پرکننده‌ی تمیز پر می‌شوند.
    const needs = targetWordLetterNeeds(targets);
    const counts = {};
    cells.forEach(row => row.forEach(cell => { if (cell.letter) counts[cell.letter] = (counts[cell.letter] || 0) + 1; }));
    const staticPlan = staticBoardLetterPlan(targets, P);
    const deficit = [];
    Object.keys(staticPlan.need).sort().forEach(ch => {
      const missing = Math.max(0, staticPlan.need[ch] - (counts[ch] || 0));
      for (let k = 0; k < missing; k++) deficit.push(ch);
    });
    let emptySlots = 0;
    cells.forEach(row => row.forEach(cell => { if (!cell.letter) emptySlots++; }));
    if (deficit.length > emptySlots) continue;
    if (deficit.length && !placeStaticDeficitLetters(cells, rng, deficit)) continue;
    cells.forEach(row => row.forEach(cell => {
      if (cell.letter) counts[cell.letter] = (counts[cell.letter] || 0) + 1;
    }));
    const goalLetters = new Set(targets.join(''));
    const pool = CLEAN_FILLER_POOL.concat(RARE_FILLER_LETTERS.filter(ch => goalLetters.has(ch)));
    const capped = rows * cols >= LETTER_CAP_MIN_CELLS;
    const rowS1 = new Map();
    for (const s of s1Constraints) {
      if (!rowS1.has(s.row)) rowS1.set(s.row, []);
      rowS1.get(s.row).push(s.steps);
    }
    const fillerDetector = typeof currentWordDetector === 'function' ? currentWordDetector() : undefined;
    const s1RowQuiet = (row, steps) => {
      const st = normShiftSteps(steps, cols);
      const rc = [];
      for (let c = cols - 1; c >= 0; c--) {
        rc.push({ r: row, c, letter: cells[row][(c - st + cols) % cols].letter || '' });
      }
      return findWordsInLine(rc, 'ROW', fillerDetector).length === 0;
    };

    let filled = true;
    for (let r = 0; r < rows && filled; r++) {
      for (let c = 0; c < cols; c++) {
        if (cells[r][c].letter) continue;
        const capOf = ch => (capped ? letterRepeatCap(ch, needs) : 3);
        const choices = shuffleInPlace(pool.slice(), rng).filter(ch =>
          (counts[ch] || 0) < capOf(ch) &&
          !(c > 0 && cells[r][c - 1].letter === ch) &&
          !(c + 1 < cols && cells[r][c + 1].letter === ch));
        if (!choices.length) { filled = false; break; }
        // L2–L15: هیچ جریمه/پرهیزِ اضافه‌ای روی پتانسیلِ خزانه‌ی تک‌لغزشی اعمال نمی‌شود
        // (فقط سکوتِ تخته‌ی اولیه با refillCellCreatesMatch الزامی باقی می‌ماند).
        const nonAvoid = earlyBand ? choices : choices.filter(ch => !avoidLetter[r][c].has(ch));
        const ordered = earlyBand ? choices
          : (nonAvoid.length ? nonAvoid.concat(choices.filter(ch => avoidLetter[r][c].has(ch))) : choices);
        let chosenCh = '';
        for (const ch of ordered) {
          cells[r][c] = { letter: ch, isTarget: false };
          if (refillCellCreatesMatch(cells, r, c)) { cells[r][c].letter = ''; continue; }
          if (rowS1.has(r) && !rowS1.get(r).every(st => s1RowQuiet(r, st))) { cells[r][c].letter = ''; continue; }
          chosenCh = ch;
          break;
        }
        if (!chosenCh) { cells[r][c].letter = ''; filled = false; break; }
        cells[r][c] = { letter: chosenCh, isTarget: false };
        counts[chosenCh] = (counts[chosenCh] || 0) + 1;
      }
    }
    if (!filled || scanLetterMatrix(cellsToLetterMatrix(cells)).length) continue;

    const verdict = evaluateGlanceCandidate(cells, plantedTargets, targets, tier, unitOnly, unitSolveNeeded);
    if (!verdict) continue;

    // Recorded displacement sequence (inverse of each target's solving path) for
    // scramble tracking / hint shortcuts. All steps normalized into 1..span-1.
    const moves = [];
    for (let i = P - 1; i >= 0; i--) {
      const sol = opts[i].solve;
      for (let s = sol.length - 1; s >= 0; s--) {
        const m = sol[s], span = m.axis === 'ROW' ? cols : rows;
        moves.push({ axis: m.axis, index: m.index, steps: normShiftSteps(-m.steps, span) });
      }
    }

    const result = {
      cells, targets, plantedTargets,
      plantedOrientations: plantedTargets.map(word => ({ word, axis: 'ROW' })),
      gridSize, rows, cols, moves
    };
    if (!easeBand) return result;

    // L2–L20 (and lightweight L21–L50) best-of-N: raw candidates first filtered by
    // hard glance invariants and a unified score of RTL stem flow + bonus richness
    // (+ multiset 3-letter variety for Chapter 1), then finalists are scored by
    // their LIVE spatially-primed layout (what the player actually sees on entry)
    // under the live ease floor.
    const m = measureGlanceAndBonus(cellsToLetterMatrix(cells), plantedTargets, targets, { full: false });
    if (m.initialMatches !== 0 || m.adjacentDuplicatePairs !== 0 || m.maxTargetsPerSingleSlide !== 1) continue;
    let score;
    if (earlyBand) {
      const ms3 = typeof earlyMultisetBonus3Count === 'function'
        ? earlyMultisetBonus3Count(cellsToLetterMatrix(cells), targets) : 0;
      const msFloorPen = ms3 < 14 ? (14 - ms3) * 40 : 0;
      score = glanceCompositeScore(m) + ms3 * 8 - msFloorPen;
    } else {
      const rawEase = evaluateEarlyLiveEaseFloor(cells, plantedTargets, levelNum);
      if (!rawEase.ok) continue;
      score = glanceCompositeScore(m) + rawEase.oneSlide * 30 + rawEase.nonWrapOneSlide * 20;
    }
    const tKey = targets.slice().sort().join('|');
    const prev = earlyByTargets.get(tKey);
    if (!prev || score > prev.rawScore) earlyByTargets.set(tKey, { rawScore: score, result: result });
    earlyValidCount++;
    if (earlyByTargets.size >= bestOfNTarget) break;
    if ((band2Band || phase3Band || phase4Band || phase5Band) && forced && earlyByTargets.size >= 1) break;
  }
  if (easeBand && earlyByTargets.size) {
    const finalists = Array.from(earlyByTargets.values()).sort((a, b) => b.rawScore - a.rawScore)
      .slice(0, liveFinalistCount);
    if (finalists.length === 1 || typeof arrangeInitialGridWithPriming !== 'function') {
      return finalists[0].result;
    }
    let bestLive = null;
    let bestFallback = null;
    for (let i = 0; i < finalists.length; i++) {
      const f = finalists[i];
      const r = f.result;
      const pLive = arrangeInitialGridWithPriming(r.cells, r.targets, { levelNum: levelNum, nonce: nonce });
      const mLive = measureGlanceAndBonus(pLive.cells, r.plantedTargets, r.targets, { full: true });
      // Hard live-board ease floor (L2–L20 Chapter 1 + L21–L50 Band 2): a primed
      // layout that degrades immediate playability is never allowed to win.
      const livePlanted = r.plantedTargets || r.targets.slice(0, Math.min(r.targets.length, r.rows));
      const ease = evaluateEarlyLiveEaseFloor(pLive.cells, livePlanted, levelNum);
      let liveScore;
      if (earlyBand) {
        const msLive3 = mLive.multisetBonus3Count || 0;
        const liveFloorPen = msLive3 < 14 ? (14 - msLive3) * 40 : 0;
        liveScore = glanceCompositeScore(mLive) + msLive3 * 8 - liveFloorPen + f.rawScore * 0.03 +
          (pLive.applied ? 0 : -10000) + (ease.preferTwo ? 25 : 0);
      } else {
        liveScore = glanceCompositeScore(mLive) + f.rawScore * 0.03 +
          (pLive.applied ? 0 : -10000) + (ease.preferTwo ? 25 : 0) +
          (ease.oneSlide || 0) * 30 + (ease.nonWrapOneSlide || 0) * 20;
      }
      const entry = { liveScore: liveScore, result: r };
      if (!ease.ok) continue;
      if (pLive.applied) {
        if (!bestLive || liveScore > bestLive.liveScore) bestLive = entry;
      } else if (!bestFallback || liveScore > bestFallback.liveScore) {
        bestFallback = entry;
      }
    }
    if (bestLive) return bestLive.result;
    if (bestFallback) return bestFallback.result;
    return finalists[0].result;
  }
  // Exhaustive caller falls back to the legacy quiet scramble builder (never throws).
  return null;
}

function buildLevelBoard(levelNum, nonce, options) {
  const opts = options || {};
  const basePlan = getLevelPlan(levelNum);
  // مرحله‌ی ۱ کمپین همیشه همان تخته‌ی دست‌ساز است (مگر ابعاد/طرح صریحاً بازنویسی شده باشد)
  if (levelNum === 1 && ['rows', 'cols', 'lengths', 'minShifts', 'maxShifts'].every(key => opts[key] == null)) {
    const lessonTargets = LEVEL_ONE_LESSON.targets.slice();
    lastBuiltLevelNum = 1;
    lastBuiltTargetWords = lessonTargets.slice();
    recordCampaignTargets(1, lessonTargets);
    return {
      cells: levelOneCells(LEVEL_ONE_LESSON.start),
      targets: lessonTargets,
      plantedTargets: lessonTargets.slice(),
      plantedOrientations: lessonTargets.map(word => ({ word, axis: 'ROW' })),
      gridSize: basePlan.gridSize,
      rows: basePlan.rows,
      cols: basePlan.cols,
      moves: LEVEL_ONE_LESSON.moves.map(move => ({ ...move })),
      handcrafted: true
    };
  }
  const dims = resolveBoardDimensions({
    rows: opts.rows != null ? opts.rows : basePlan.rows,
    cols: opts.cols != null ? opts.cols : basePlan.cols,
    gridSize: basePlan.gridSize
  });
  const nRows = dims.rows;
  const nCols = dims.cols;
  const N = dims.gridSize;

  // طول هر واژه‌ی هدف باید در ستون‌های تخته بگنجد تا کاشت افقی و بازکاشت پس از شکستن ممکن باشد
  const rawLengths = Array.isArray(opts.lengths) ? opts.lengths : basePlan.lengths;
  const lengthsFit = Array.isArray(rawLengths) &&
    !rawLengths.some(len => len < 3 || len > 5 || len > nCols);
  const fittedLengths = lengthsFit ? rawLengths
    : (rawLengths || []).filter(len => len >= 3 && len <= 5 && len <= nCols);
  const lengths = fittedLengths.length ? fittedLengths : [Math.min(3, nCols)];
  const minShifts = opts.minShifts != null ? opts.minShifts : basePlan.minShifts;
  const maxShifts = opts.maxShifts != null ? opts.maxShifts : basePlan.maxShifts;
  // بدون بازنویسی، شیء طرح و آرایه‌ی lengths دقیقاً همان مرجع قبلی می‌ماند
  const usesBasePlan = lengths === basePlan.lengths && minShifts === basePlan.minShifts &&
    maxShifts === basePlan.maxShifts;
  const plan = usesBasePlan ? basePlan : { lengths, minShifts, maxShifts, gridSize: N };

  // هدف‌های اجباری (ادامه‌ی مرحله از ذخیره‌ای که عکس تخته ندارد): همان واژه‌های
  // ذخیره‌شده دوباره کاشته می‌شوند تا پیشرفت بازیکن با هدف‌های تازه از دست نرود؛
  // سپس تور ایمنی ضد بن‌بست، موجِ واژه‌های باقی‌مانده را روی تخته می‌نشاند.
  const forcedTargets = Array.isArray(opts.targets) && opts.targets.length === lengths.length &&
    opts.targets.every(word => typeof word === 'string' && word.length >= 3 && word.length <= 5 && word.length <= nCols)
    ? opts.targets.slice() : null;

  // Chapter 1 curated L2–L20 map: injected through the same forced-targets path
  // (never overrides a resumed save's explicit targets or custom layouts).
  const curatedEarly = !forcedTargets && levelNum >= 2 && levelNum <= 20 &&
    CURATED_EARLY_STAGE_WORDS_NORMALIZED[levelNum]
    ? CURATED_EARLY_STAGE_WORDS_NORMALIZED[levelNum].slice() : null;
  const curatedForced = curatedEarly && curatedEarly.length === lengths.length &&
    curatedEarly.every(word => word.length >= 3 && word.length <= 5 && word.length <= nCols) &&
    usesBasePlan && nRows === basePlan.rows && nCols === basePlan.cols ? curatedEarly : null;
  const effectiveForced = forcedTargets || curatedForced;

  const seed = levelSeed(levelNum, nonce);
  // واژه‌های هدف مرحله‌ی بلافاصله‌ی قبلی تکرار نمی‌شوند (اگر مرحله‌ای رد شده
  // باشد یا بازسازی همان مرحله باشد، استثنایی اعمال نمی‌شود)
  const adjacentExclude = lastBuiltLevelNum === levelNum - 1 ? lastBuiltTargetWords : [];
  const cooldown = state.recentTargetWords || [];
  const cooldownExclude = cooldown.length
    ? adjacentExclude.concat(cooldown)
    : adjacentExclude;

  if (levelNum >= 2 && usesBasePlan && nRows === basePlan.rows && nCols === basePlan.cols && basePlan.gridSize != null) {
    const built = buildGlanceCampaignBoard(levelNum, nonce, basePlan, cooldownExclude, effectiveForced);
    if (built) {
      lastBuiltLevelNum = levelNum;
      lastBuiltTargetWords = built.targets.slice();
      // هدف‌های اجباری (ادامه‌ی ذخیره) سابقه‌ی کمپین را بازنویسی نمی‌کنند
      if (!forcedTargets) recordCampaignTargets(levelNum, built.targets);
      return built;
    }
  }

  // Explicit custom layouts retain their caller-supplied scramble budget.
  let cells = null;
  let targets = [];
  let plantedOrientations = [];
  const policy = campaignReadabilityPolicy(levelNum);

  // چند تلاش برای چیدن تمیز واژه‌ها؛ اعداد تصادفی هر تلاش مستقل است.
  // وقتی فهرست سرد شدن پر است، نخست با excluded کامل (~۱۵ مرحله) تلاش می‌کنیم
  // و اگر تلاش‌ها تمام شد، به excluded تنها مرحله‌ی قبل برمی‌گردیم تا ساخت
  // تخته هرگز شکست نخورد. وقتی فهرست خالی است، دقیقاً مسیر قطعی پیشین اجرا می‌شود.
  const phases = cooldown.length
    ? [{ exclude: cooldownExclude, attempts: 12 }, { exclude: adjacentExclude, attempts: 12 }]
    : [{ exclude: adjacentExclude, attempts: 24 }];

  for (const phase of phases) {
    for (let attempt = 1; attempt <= phase.attempts && !cells; attempt++) {
      const rng = createRng(`${seed}:layout:${attempt}`);
      const trialCells = emptyCellMatrix(nRows, nCols);
      const trialTargets = effectiveForced ? effectiveForced.slice()
        : pickStaticTargetWords(plan.lengths, rng, phase.exclude, levelNum, nRows, nRows * nCols);
      let ok = !!trialTargets && trialTargets.length === plan.lengths.length;

      // قاعده‌ی «تخته‌ی ثابت»: روی تخته‌ی اولیه حداکثر به اندازه‌ی تعداد ردیف‌ها
      // واژه کاشته می‌شود؛ حروفِ کمبودِ باقی هدف‌ها هنگام پر کردن خانه‌ها به‌عنوان
      // کاشیِ هدف روی همان تخته می‌نشیند (هیچ حرفی میان مرحله اضافه نمی‌شود).
      // بلندترین واژه اول کاشته می‌شود تا واژه‌ی عمودیِ کوتاه جای واژه‌ی بلند را نبندد.
      const plantTargets = ok ? trialTargets.slice(0, Math.min(trialTargets.length, nRows))
        .sort((a, b) => b.length - a.length) : [];
      const placements = [];
      for (let i = 0; i < plantTargets.length && ok; i++) {
        const orientation = policy.horizontalOnly || (policy.horizontalAnchor && i === 0)
          ? 'ROW' : (levelNum <= 59 ? 'PREFER_ROW' : undefined);
        if (!placeWord(trialCells, nCols, plantTargets[i], rng, orientation, placements)) { ok = false; break; }
      }

      if (ok) { cells = trialCells; targets = trialTargets; plantedOrientations = placements; }
    }
    if (cells) break;
  }

  // پشتیبان: هر واژه در یک ردیف مستقل؛ حروف کمبود بعداً روی همان تخته می‌نشینند
  if (!cells) {
    cells = emptyCellMatrix(nRows, nCols);
    let fallbackTargets = null;
    for (let attempt = 0; attempt < 24 && !fallbackTargets; attempt++) {
      const rng = createRng(`${seed}:fallback:${attempt}`);
      const picked = effectiveForced ? effectiveForced.slice()
        : pickStaticTargetWords(plan.lengths, rng, cooldownExclude, levelNum, nRows, nRows * nCols);
      if (picked && picked.length === plan.lengths.length) fallbackTargets = picked;
    }
    if (!fallbackTargets) {
      fallbackTargets = [];
      plan.lengths.forEach((len, i) => {
        const pool = targetPoolFor(len, levelNum);
        if (pool.length) fallbackTargets.push(effectiveForced ? effectiveForced[i] : pool[i % pool.length]);
      });
    }
    targets = fallbackTargets;
    targets.forEach((word, i) => {
      if (i < nRows) {
        plantedOrientations.push({ word, axis: 'ROW' });
        for (let k = 0; k < word.length && k < nCols; k++) {
          // چیدمان راست‌به‌چپ: حرف اول در راست‌ترین خانه
          cells[i][word.length - 1 - k] = { letter: word[k], isTarget: true };
        }
      }
    });
  }

  const rng = createRng(`${seed}:scramble`);
  fillEmptyCellsStatic(cells, nCols, rng, targets, Math.min(targets.length, nRows));

  // مسیر حل: وارونِ این حرکت‌ها (به ترتیب معکوس) تخته را حل می‌کند
  const moves = [];
  const applyMove = (axis, index, steps) => {
    shiftCells(cells, axis, index, steps);
    moves.push({ axis, index, steps });
  };

  let best = null;
  let valid = false;
  // Every attempt starts before any shifts; filler is never edited afterwards.
  for (let layout = 0; layout < 32 && !valid; layout++) {
    if (layout > 0) {
      const layoutRng = createRng(`${seed}:alternate:${layout}`);
      const nextTargets = effectiveForced ? effectiveForced.slice()
        : pickStaticTargetWords(plan.lengths, layoutRng, cooldownExclude, levelNum, nRows, nRows * nCols);
      if (!nextTargets || nextTargets.length !== plan.lengths.length) continue;
      targets = nextTargets;
      cells = emptyCellMatrix(nRows, nCols);
      const rowOrder = shuffleInPlace(Array.from({ length: nRows }, (_, i) => i), layoutRng);
      plantedOrientations = [];
      targets.slice(0, nRows).forEach((word, i) => {
        plantedOrientations.push({ word, axis: 'ROW' });
        const start = layoutRng.int(nCols - word.length + 1);
        wordPositions('ROW', rowOrder[i], start, word.length).forEach((pos, k) => {
          cells[pos.r][pos.c] = { letter: word[k], isTarget: true };
        });
      });
      fillEmptyCellsStatic(cells, nCols, layoutRng, targets, Math.min(targets.length, nRows));
    }
    const cleanSnapshot = snapshotCells(cells);
    const staticFits = staticBoardLetterPlan(targets, Math.min(targets.length, nRows)).total <= nRows * nCols;
    for (let attempt = 0; attempt < 80 && !valid; attempt++) {
      restoreCells(cells, cleanSnapshot);
      moves.length = 0;
      applyTwoAxisScramble(N, rng, (axis, index, steps) => {
        // Early levels and one-shift breathers only use traceable ±1 unit slides.
        const unitSpan = axis === 'ROW' ? nCols : nRows;
        const unitOnly = levelNum <= UNIT_SHIFT_MAX_LEVEL || plan.maxShifts === 1;
        applyMove(axis, index, unitOnly && unitSpan > 2
          ? (steps % 2 ? 1 : unitSpan - 1) : steps);
      }, plan.minShifts, plan.maxShifts, nRows, nCols, policy.edgeBias);
      const plantedTargets = targets.slice(0, nRows);
      const matches = scanLetterMatrix(cellsToLetterMatrix(cells)).length;
      const covered = !staticFits || targets.every(word => canFormWordFromGrid(cells, word));
      const productive = matches === 0 && covered && hasProductiveTargetMove(cells, plantedTargets,
        levelNum <= ONE_SLIDE_MAX_LEVEL ? 1 : 2);
      if (!productive) continue;
      // Ordinary master stages retain the original first-valid candidate and RNG path.
      const needsReadability = policy.requireHalf || policy.requireNear;
      const readability = needsReadability
        ? evaluateBoardReadability(cells, plantedTargets, policy.requireNear ? 2 : 1) : null;
      const tierTargetMet = !needsReadability || (policy.requireHalf
        ? readability.halfReadyCount >= 1 : readability.nearReadyCount >= 1);
      const depthPreferred = !needsReadability || plan.maxShifts < 2 || plantedTargets.length < 2 ||
        !readability.oneSlideFullClear;
      const anchorPreferred = !needsReadability || (levelNum <= 20 && plan.maxShifts === 1
        ? readability.halfReadyCount >= Math.min(2, plantedTargets.length)
        : levelNum >= 21 && levelNum <= 59
          ? readability.halfReadyCount <= (plantedTargets.length >= 3 ? 1 : 2) : true);
      const score = (tierTargetMet ? 1000 : 0) + (depthPreferred ? 100 : 0) +
        (anchorPreferred ? 10 : 0) + (readability ? readability.intactFragmentRatio : 0);
      if (!best || score > best.score) {
        best = { score, cells: snapshotCells(cells), targets: targets.slice(),
          plantedOrientations: plantedOrientations.map(placement => ({ ...placement })),
          moves: moves.map(move => ({ ...move })) };
      }
      valid = tierTargetMet && depthPreferred && anchorPreferred;
    }
  }
  if (!valid) {
    if (!best) throw new Error(`No quiet productive board for level ${levelNum}`);
    cells = snapshotCells(best.cells);
    targets = best.targets.slice();
    plantedOrientations = best.plantedOrientations;
    moves.length = 0;
    moves.push(...best.moves);
  }
  lastBuiltLevelNum = levelNum;
  lastBuiltTargetWords = targets.slice();
  // فقط ساخت استاندارد کمپین در سابقه‌ی هدف‌ها ثبت می‌شود (نه چیدمان سفارشی/ادامه)
  if (!forcedTargets && usesBasePlan && basePlan.gridSize != null &&
      nRows === basePlan.rows && nCols === basePlan.cols) {
    recordCampaignTargets(levelNum, targets);
  }

  return { cells, targets, plantedTargets: targets.slice(0, nRows), plantedOrientations,
    gridSize: N, rows: nRows, cols: nCols, moves };
}

// ۵.۴ب — ادامه‌ی دقیق مرحله از ذخیره: عکس تخته (حروف + هدف‌ها) فقط وقتی معتبر
// است که به همین مرحله تعلق داشته باشد و ابعاد/تعداد هدف‌هایش با طرح مرحله بخواند.
// یک‌بارمصرف است تا loadLevelهای بعدی عکس کهنه را دوباره مصرف نکنند.
// آیا هدف‌های ذخیره‌شده در ظرفیت چندمجموعه‌ای یک تخته‌ی ثابتِ همین طرح جا می‌شوند؟
function staticTargetsFitStage(levelNum, targets) {
  const plan = getLevelPlan(levelNum);
  const list = Array.isArray(targets) ? targets : [];
  if (!list.length || list.length !== plan.lengths.length) return false;
  if (!list.every(word => typeof word === 'string' && word.length <= plan.cols)) return false;
  const planted = Math.min(list.length, plan.rows);
  return staticBoardLetterPlan(list, planted).total <= plan.rows * plan.cols;
}

function resolveRestoredStage(levelNum, explicit) {
  const candidates = [explicit, state.restoredStage];
  state.restoredStage = null;
  const plan = getLevelPlan(levelNum);
  for (let i = 0; i < candidates.length; i++) {
    const stage = normalizeStageBoard(candidates[i]);
    if (!stage || stage.level !== levelNum) continue;
    if (stage.rows !== plan.rows || stage.cols !== plan.cols) continue;
    if (stage.targets.length !== plan.lengths.length) continue;
    return stage;
  }
  return null;
}

// جایگزینی هدف‌ها/تخته‌ی ساخته‌شده با عکس ذخیره‌شده (پیشرفت بازیکن دست‌نخورده می‌ماند)
function applyRestoredStage(built, stage) {
  if (!built || !stage) return;
  built.targets = stage.targets.slice();
  built.plantedTargets = built.targets.slice(0, built.rows);
  built.plantedOrientations = built.plantedTargets.map(word => ({ word, axis: 'ROW' }));
  lastBuiltLevelNum = stage.level;
  lastBuiltTargetWords = built.targets.slice();
  if (stage.grid) {
    built.cells = stage.grid.map(row => row.map(cell => ({
      letter: cell.letter,
      isTarget: !!cell.isTarget
    })));
    // دنباله‌ی برهم‌زدنِ تخته‌ی نو دیگر توصیف‌گر این تخته نیست
    built.moves = [];
    built.resumed = true;
  }
}

// ۵.۵ — بارگذاری یک مرحله روی تخته
function loadLevel(levelNum, nonce, options) {
  const opts = options || {};
  // هر بارگذاری مرحله، زمینه‌ی لغزش بازیکنِ قبلی را پاک می‌کند تا اسکن تازه
  // هرگز به لغزش قدیمی متکی نباشد.
  if (typeof resetSlideContext === 'function') resetSlideContext();
  // بارگذاری تازه‌ی مرحله عکس تخته‌ی ذخیره‌شده را باطل می‌کند؛ فقط ادامه‌ی همان
  // مرحله (keepProgress) آن را مصرف می‌کند.
  if (!opts.keepProgress) state.restoredStage = null;
  // تخته‌ی تازه ⇒ هیچ لایه/قرص/قفلِ آموزشِ قبلی باقی نمی‌ماند (updateHUD دوباره می‌سازد)
  if (typeof resetTutorial === 'function') resetTutorial();
  // ادامه‌ی مرحله (بارگذاری مجدد صفحه / بازگشت از تمرین): تخته‌ی ذخیره‌شده همان‌طور
  // که بود بازگردانی می‌شود. اگر ذخیره عکس تخته نداشته باشد (نسخه‌ی قدیمی)، تخته‌ی
  // ثابت با همان هدف‌های ذخیره‌شده از نو ساخته می‌شود؛ اگر آن هدف‌های قدیمی در ظرفیت
  // یک تخته‌ی ثابت جا نشوند، مرحله با هدف‌های تازه‌ی همین طرح ساخته می‌شود تا هرگز
  // بن‌بستِ حروف رخ ندهد.
  let resume = opts.keepProgress ? resolveRestoredStage(levelNum, opts.stageBoard) : null;
  if (resume && !resume.grid && !staticTargetsFitStage(levelNum, resume.targets)) resume = null;
  const buildOpts = resume && !resume.grid
    ? Object.assign({}, opts, { targets: resume.targets })
    : opts;
  const built = buildLevelBoard(levelNum, nonce || 0, buildOpts);
  if (resume) applyRestoredStage(built, resume);
  // ── چیدمان آغازین با «پرایمینگ فضایی» (فقط شروع تازه‌ی مرحله‌ی کمپین) ──
  // فقط جای حروفِ همان چندمجموعه‌ی تأییدشده عوض می‌شود؛ نه تخته‌ی دست‌ساز مرحله ۱،
  // نه تخته‌ی بازگردانی‌شده از ذخیره، نه چالش شبانه و نه ابعاد/طرح سفارشی.
  const customBoardShape = ['rows', 'cols', 'lengths', 'minShifts', 'maxShifts', 'targets']
    .some(key => opts[key] != null);
  const canPrimeInitialBoard = typeof arrangeInitialGridWithPriming === 'function' &&
    levelNum >= 2 && !built.handcrafted && !built.resumed && !customBoardShape &&
    !(typeof isDailyGoldenActive === 'function' && isDailyGoldenActive());
  if (canPrimeInitialBoard) {
    const arranged = arrangeInitialGridWithPriming(built.cells, built.targets, {
      levelNum: levelNum, nonce: nonce || 0
    });
    if (arranged && arranged.applied) {
      built.cells = arranged.cells;
      built.priming = {
        band: arranged.band, primed: arranged.primed, prefixPair: arranged.prefixPair
      };
    }
  }
  // دنباله‌ی برهم‌زدن مرحله برای وارون‌سازی سریعِ راهنمای عمق ۳ ثبت می‌شود
  if (typeof rememberBoardScramble === 'function') {
    rememberBoardScramble(levelNum, nonce || 0, built.moves);
  }

  // پیشرفت واژه‌های هدف فقط وقتی معتبر است که به همین مرحله تعلق داشته باشد
  const sameStage = state.level === levelNum;

  setBoardDimensions(built.rows, built.cols);
  gridSize = built.gridSize;
  state.level = levelNum;
  state.boardNonce = nonce || 0;
  state.targetWords = built.targets;
  state.stageProvenance = { level: levelNum, targets: built.targets.slice() };
  state.grid = matrixToTileGrid(built.cells);
  state.mode = 'IDLE';
  state.inputLocked = false;
  state.cascadeDepth = 0;
  // شروع/بارگذاری مرحله: راهنمای فعال، بنر و متن آن، و هایلایت‌ها یک‌جا پاک می‌شوند
  if (typeof clearHintUI === 'function') clearHintUI();
  else state.hint = null;
  // قرص کمک ویدیویی مرحله‌ی قبلی هرگز روی مرحله‌ی تازه نمی‌ماند (ui-input.js دیرتر بارگذاری می‌شود)
  if (typeof hideRewardedBoosterPill === 'function') hideRewardedBoosterPill();
  state.drag.active = false;
  state.drag.axis = null;
  state.drag.index = -1;
  state.drag.offsetPx = 0;
  state.particles.length = 0;
  state.floatingTexts.length = 0;
  state.scoredSignatures = new Set();
  seedBag = [];
  resetCombo();
  fxReset();
  slotRevealQueue = 0;

  if (opts.keepProgress) {
    const valid = new Set(state.targetWords);
    state.foundTargets = new Set(
      Array.from(state.foundTargets).filter(word => valid.has(word))
    );
    // اگر پیشرفت ذخیره‌شده به مرحله‌ی دیگری تعلق داشت، امتیاز هم صفر می‌شود
    if (!state.foundTargets.size) state.levelScore = 0;
    // قفل واژه‌ها هم فقط در همان مرحله معتبر است
    if (!sameStage) {
      state.claimedWords = new Set();
      state.stageBonusWords = [];
      state.stageRewardedAds = 0;
    }
    // حروف راهنمای بازشده هم فقط برای واژه‌های هدفِ همین مرحله و کشف‌نشده معتبرند
    const normalizedClues = normalizeRevealedClues(state.revealedClues);
    const keptClues = {};
    if (sameStage) {
      Object.keys(normalizedClues).forEach(word => {
        if (valid.has(word) && !state.foundTargets.has(word)) {
          keptClues[word] = normalizedClues[word];
        }
      });
    }
    state.revealedClues = keptClues;
    // ذخیره‌ی نسخه‌ی پیشین: هدفِ درسِ مرحله‌ی ۱ که هنوز یافته نشده نباید «قبلاً پاداش‌گرفته» بماند
    if (built.handcrafted) {
      LEVEL_ONE_LESSON.targets.forEach(word => {
        if (!state.foundTargets.has(word)) state.claimedWords.delete(word);
      });
    }
    if (!sameStage) state.lastRevealedClueWord = null;
    // ادامه‌ی مرحله‌ی ۱ از میانه‌ی آموزش: اگر عکس تخته‌ی ذخیره‌شده (پس از انفجار و گرانش)
    // وجود دارد همان بازگردانی می‌شود؛ تخته‌ی پیش‌فرض afterFirst فقط برای ذخیره‌های قدیمی است.
    if (built.handcrafted && sameStage && !(resume && resume.grid) &&
        state.foundTargets.size === 1 && state.foundTargets.has(LEVEL_ONE_LESSON.targets[0])) {
      state.grid = matrixToTileGrid(levelOneCells(LEVEL_ONE_LESSON.afterFirst));
    }
  } else {
    state.foundTargets = new Set();
    state.levelScore = 0;
    state.levelWords = 0;
    state.levelLongWords = 0;
    state.stageBonusWords = [];
    state.recentWords = [];
    // مرحله‌ی تازه ⇒ تنها جایی که قفل یکتایی واژه‌ها پاک می‌شود
    state.claimedWords = new Set();
    state.revealedClues = {};
    state.lastRevealedClueWord = null;
    state.stageRewardedAds = 0;   // مرحله/تلاش تازه ⇒ سقف کمک ویدیویی از نو (۲ بار)
    state.freeShuffleAvailable = true;   // فصل ۱: یک «چینش مجدد» رایگان در هر شروع تازه
    // Domino Clue Taper starter: L2–L20 first target; L21–L50 longest (4-letter
    // preferred) target; L51+ none. Never leaves the player with a 100% blind tray.
    if (!(typeof isDailyGoldenActive === 'function' && isDailyGoldenActive())) {
      const starterWord = starterClueTargetForLevel(levelNum, built.targets);
      if (starterWord) {
        const starterKey = normalizeWord(starterWord);
        if (starterKey) state.revealedClues[starterKey] = [0];
      }
    }
  }
  // نشانگر نرمِ بی‌حرکتی: با هر بارگذاری مرحله از نو و پاک
  state.idleNudge = null;
  if (typeof resetIdleNudgeTracking === 'function') resetIdleNudgeTracking(levelNum);

  // مرحله‌ی تازه‌ی کمپین ⇒ واژه‌های هدفش وارد فهرست سرد شدن ۱۵ مرحله‌ای می‌شوند
  if (!opts.keepProgress) rememberTargetWords(built.targets);

  // کارت هدف: خانه‌های خالی واژه‌های همین مرحله
  buildObjectiveSlots();

  resizeCanvas();
  // هندسه‌ی راهروهای بازخورد یک‌بار برای همین مرحله اندازه‌گیری می‌شود،
  // نه وسط مسابقه (ui-input.js دیرتر بارگذاری می‌شود، پس با typeof صدا می‌زنیم)
  if (typeof positionFeedbackZones === 'function') positionFeedbackZones();
  // تور ایمنی ضد بن‌بست: اگر تخته‌ی بازسازی‌شده (ذخیره‌ی قدیمی/خراب) حروفِ هیچ هدفِ
  // حل‌نشده‌ای را نداشته باشد، همین‌جا موج تازه‌ی قطعی روی تخته می‌نشیند.
  if (typeof ensureBoardSolvable === 'function') ensureBoardSolvable({ source: 'load' });
  updateHUD();
  saveProgress();
}
