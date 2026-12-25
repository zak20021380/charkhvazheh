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
const AD_REWARD = 60;
const AD_COOLDOWN_MS = 30000;
const LEVEL_SEED_PREFIX = 'charkhvazheh:v2';

// ۴.۱ — طرح مرحله: شبکه، طول واژه‌های هدف و بازه‌ی لغزش برهم‌زدن
//   منحنی سختی «موج اره‌ای» ۵ مرحله‌ای: قله در %۵==۰، نفس‌گیری در %۵==۱
//   و افزایش تدریجی شمار واژه‌ها از ۲ تا ۶ در هر فصل.
//   فصل ۱ (۱–۲۰)   ماد: ۳×۳ تا ۱۱ (قله‌ی ۴ واژه‌ای در ۱۰)، آغاز ۴×۴ از ۱۲
//   فصل ۲ (۲۱–۴۰)  هخامنشی: ۴×۴، از ۳ واژه تا نخستین ۵ واژه‌ای در ۳۵
//   فصل ۳ (۴۱–۶۰)  ساسانی: آغاز ۵×۵ از ۴۱، نخستین واژه‌ی ۵ حرفی در ۴۳
//   فصل ۴ (۶۱–۸۰)  افشاری: ۵×۵، از ۴ واژه تا نخستین ۶ واژه‌ای در ۷۵
//   فصل ۵ (۸۱–۱۰۰) زند: قله‌های ۶ واژه‌ای و فینال ۱۰۰
//   حلقه‌ی بی‌پایان (۱۰۱+): موج اره‌ای ۴ → ۶ واژه‌ای روی ۵×۵
function getLevelPlan(levelNum) {
  const lv = Math.max(1, Math.floor(levelNum));

  // فصل ۱ — ماد: ۳×۳ تا ۱۱، سپس ۴×۴
  if (lv <= 11) {
    if (lv <= 3) return { gridSize: 3, lengths: [3, 3], minShifts: 2, maxShifts: 2 };
    if (lv === 4) return { gridSize: 3, lengths: [3, 3, 3], minShifts: 2, maxShifts: 2 };
    if (lv === 5) return { gridSize: 3, lengths: [3, 3, 3], minShifts: 2, maxShifts: 3 };
    if (lv === 6) return { gridSize: 3, lengths: [3, 3], minShifts: 2, maxShifts: 2 };
    if (lv <= 9) return { gridSize: 3, lengths: [3, 3, 3], minShifts: 2, maxShifts: 3 };
    if (lv === 10) return { gridSize: 3, lengths: [3, 3, 3, 3], minShifts: 3, maxShifts: 3 };
    return { gridSize: 3, lengths: [3, 3, 3], minShifts: 2, maxShifts: 2 };
  }
  if (lv <= 20) {
    if (lv === 12) return { gridSize: 4, lengths: [3, 4], minShifts: 2, maxShifts: 2 };
    if (lv === 13) return { gridSize: 4, lengths: [3, 3, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 14) return { gridSize: 4, lengths: [3, 4, 3], minShifts: 2, maxShifts: 3 };
    if (lv === 15) return { gridSize: 4, lengths: [3, 3, 4, 3], minShifts: 3, maxShifts: 3 };
    if (lv === 16) return { gridSize: 4, lengths: [3, 4, 3], minShifts: 2, maxShifts: 2 };
    if (lv === 17) return { gridSize: 4, lengths: [3, 4, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 18) return { gridSize: 4, lengths: [4, 3, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 19) return { gridSize: 4, lengths: [3, 4, 3, 4], minShifts: 2, maxShifts: 3 };
    return { gridSize: 4, lengths: [3, 4, 4, 3], minShifts: 3, maxShifts: 3 };
  }

  // فصل ۲ — هخامنشی: ۴×۴ طلایی، از ۳ واژه به ۵ واژه
  if (lv <= 40) {
    if (lv === 21) return { gridSize: 4, lengths: [3, 4, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 22) return { gridSize: 4, lengths: [3, 4, 4, 3], minShifts: 3, maxShifts: 4 };
    if (lv === 23) return { gridSize: 4, lengths: [4, 4, 3, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 24) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 25) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 26) return { gridSize: 4, lengths: [3, 4, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 27) return { gridSize: 4, lengths: [4, 4, 3, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 28) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 29) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 30) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 4, maxShifts: 4 };
    if (lv === 31) return { gridSize: 4, lengths: [4, 3, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 32) return { gridSize: 4, lengths: [4, 4, 3, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 33) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 34) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 35) return { gridSize: 4, lengths: [3, 4, 4, 3, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 36) return { gridSize: 4, lengths: [4, 4, 4], minShifts: 2, maxShifts: 3 };
    if (lv === 37) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 38) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 39) return { gridSize: 4, lengths: [4, 4, 4, 4], minShifts: 3, maxShifts: 4 };
    return { gridSize: 4, lengths: [4, 4, 3, 4, 4], minShifts: 4, maxShifts: 4 };
  }

  // فصل ۳ — ساسانی: آغاز ۵×۵ و پلکان ۵ حرفی‌ها
  if (lv <= 60) {
    if (lv === 41) return { gridSize: 5, lengths: [4, 4, 4], minShifts: 3, maxShifts: 3 };
    if (lv === 42) return { gridSize: 5, lengths: [4, 4, 4], minShifts: 3, maxShifts: 3 };
    if (lv === 43) return { gridSize: 5, lengths: [4, 4, 5], minShifts: 3, maxShifts: 3 };
    if (lv === 44) return { gridSize: 5, lengths: [3, 4, 4, 5], minShifts: 3, maxShifts: 4 };
    if (lv === 45) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 46) return { gridSize: 5, lengths: [4, 5, 4], minShifts: 3, maxShifts: 3 };
    if (lv === 47) return { gridSize: 5, lengths: [4, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 48) return { gridSize: 5, lengths: [4, 5, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 49) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 3, maxShifts: 4 };
    if (lv === 50) return { gridSize: 5, lengths: [3, 4, 5, 4, 4], minShifts: 4, maxShifts: 5 };
    if (lv === 51) return { gridSize: 5, lengths: [5, 4, 5], minShifts: 3, maxShifts: 3 };
    if (lv === 52) return { gridSize: 5, lengths: [4, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 53) return { gridSize: 5, lengths: [4, 5, 4, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 54) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 3, maxShifts: 4 };
    if (lv === 55) return { gridSize: 5, lengths: [4, 4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 56) return { gridSize: 5, lengths: [4, 5, 4], minShifts: 3, maxShifts: 3 };
    if (lv === 57) return { gridSize: 5, lengths: [4, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 58) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 3, maxShifts: 4 };
    if (lv === 59) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 3, maxShifts: 4 };
    return { gridSize: 5, lengths: [4, 5, 4, 5, 4], minShifts: 4, maxShifts: 5 };
  }

  // فصل ۴ — افشاری: تسلط ۴/۵ حرفی و آغاز ۶ واژه‌ای از ۷۵
  if (lv <= 80) {
    if (lv === 61) return { gridSize: 5, lengths: [3, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 62) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 63) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 64) return { gridSize: 5, lengths: [4, 4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 65) return { gridSize: 5, lengths: [4, 5, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 66) return { gridSize: 5, lengths: [4, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 67) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 68) return { gridSize: 5, lengths: [4, 4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 69) return { gridSize: 5, lengths: [4, 5, 4, 5, 4], minShifts: 4, maxShifts: 5 };
    if (lv === 70) return { gridSize: 5, lengths: [5, 4, 5, 4, 5], minShifts: 5, maxShifts: 5 };
    if (lv === 71) return { gridSize: 5, lengths: [3, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 72) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 73) return { gridSize: 5, lengths: [4, 4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 74) return { gridSize: 5, lengths: [4, 5, 4, 5, 4], minShifts: 4, maxShifts: 5 };
    if (lv === 75) return { gridSize: 5, lengths: [3, 4, 5, 4, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 76) return { gridSize: 5, lengths: [4, 4, 5, 4], minShifts: 3, maxShifts: 4 };
    if (lv === 77) return { gridSize: 5, lengths: [4, 4, 5, 4, 5], minShifts: 4, maxShifts: 5 };
    if (lv === 78) return { gridSize: 5, lengths: [4, 5, 4, 5, 4], minShifts: 4, maxShifts: 5 };
    if (lv === 79) return { gridSize: 5, lengths: [4, 5, 4, 5, 4], minShifts: 4, maxShifts: 5 };
    return { gridSize: 5, lengths: [4, 4, 5, 4, 5, 4], minShifts: 5, maxShifts: 5 };
  }

  // فصل ۵ — زند: فینال ۱۰۰، قله‌های ۶ واژه‌ای و نفس‌گیری ۴ واژه‌ای
  if (lv === 100) return { gridSize: 5, lengths: [4, 5, 5, 4, 5, 5], minShifts: 5, maxShifts: 5 };
  if (lv <= 100) {
    if (lv % 5 === 1) return { gridSize: 5, lengths: [4, 5, 5, 4], minShifts: 4, maxShifts: 4 };
    if (lv % 5 === 0) {
      const peak = lv === 90
        ? [4, 5, 5, 4, 5, 4]
        : [4, 5, 4, 5, 4, 5];
      return { gridSize: 5, lengths: peak, minShifts: 5, maxShifts: 5 };
    }
    const standard = lv % 2 === 0
      ? [4, 5, 4, 5, 5]
      : [5, 4, 5, 4, 5];
    return { gridSize: 5, lengths: standard, minShifts: 4, maxShifts: 5 };
  }

  // حلقه‌ی بی‌پایان (۱۰۱+): موج اره‌ای تمیز ۴ → ۶ واژه‌ای
  const mod = lv % 5;
  if (mod === 1) return { gridSize: 5, lengths: [4, 5, 4, 5], minShifts: 3, maxShifts: 4 };
  if (mod === 2) return { gridSize: 5, lengths: [4, 4, 5, 4, 5], minShifts: 4, maxShifts: 4 };
  if (mod === 3) return { gridSize: 5, lengths: [4, 5, 4, 5, 5], minShifts: 4, maxShifts: 5 };
  if (mod === 4) return { gridSize: 5, lengths: [5, 4, 5, 5, 4], minShifts: 4, maxShifts: 5 };
  return { gridSize: 5, lengths: [4, 5, 5, 4, 5, 5], minShifts: 5, maxShifts: 5 };
}

// ۴.۲ — پیکربندی نمایشی مرحله (واژه‌های هدف از تخته‌ی جاری خوانده می‌شوند)
function getLevelConfig(levelNum) {
  const total = state.targetWords.length;
  return {
    gridSize: gridSize,
    targetWords: state.targetWords,
    target: total,
    title: `مرحله ${toPersianNum(levelNum)}: ساخت ${toPersianNum(total)} واژه`,
    reward: 15 + Math.min(Math.floor(levelNum / 4), 15)
  };
}


/********************************************************************
 * ۵. وضعیت بازی، بوم و شبکه‌ی پویا (۳×۳ → ۴×۴ → ۵×۵)
 ********************************************************************/
let gridSize = 3;
const canvas = document.getElementById('boardCanvas');
const ctx = canvas.getContext('2d');

let state = {
  level: 1,
  coins: 150,
  diamonds: 0,
  piggyCount: 0,
  claimedChests: [],
  rewardedAdReadyAt: 0,
  starterPackClaimed: false,
  soundOn: true,
  hapticsEnabled: true,
  boardNonce: 0,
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
  grid: [], // آرایه‌ی gridSize × gridSize از آبجکت‌های کاشی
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
  floatingTexts: []
};

// نام مستعار: state.activeHint همیشه همان شیء راهنمای فعال (state.hint) است؛
// هر دو نام هم‌زمان به‌روز می‌شوند تا کد قدیمی و تست‌های تازه هر دو کار کنند.
Object.defineProperty(state, 'activeHint', {
  get() { return this.hint; },
  set(value) { this.hint = value; },
  enumerable: false,
  configurable: true
});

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
  if (Number.isFinite(parsed.rewardedAdReadyAt) && parsed.rewardedAdReadyAt > 0) {
    state.rewardedAdReadyAt = Math.min(parsed.rewardedAdReadyAt, Date.now() + AD_COOLDOWN_MS);
  }
  if (parsed.starterPackClaimed === true) {
    state.starterPackClaimed = true;
  }
  if (typeof parsed.soundOn === 'boolean') {
    state.soundOn = parsed.soundOn;
    sound.enabled = parsed.soundOn;
  }
  if (typeof parsed.hapticsEnabled === 'boolean') {
    state.hapticsEnabled = parsed.hapticsEnabled;
  }
  if (typeof parsed.boardNonce === 'number' && parsed.boardNonce >= 0) {
    state.boardNonce = Math.floor(parsed.boardNonce);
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
      v: 4,
      level: real ? real.level : state.level,
      coins: real ? real.coins : state.coins,
      diamonds: getDiamonds(),
      piggyCount: real ? real.piggyCount : state.piggyCount,
      claimedChests: real ? real.claimedChests : state.claimedChests,
      rewardedAdReadyAt: state.rewardedAdReadyAt,
      starterPackClaimed: state.starterPackClaimed === true,
      soundOn: state.soundOn,
      hapticsEnabled: state.hapticsEnabled,
      boardNonce: real ? real.boardNonce : state.boardNonce,
      levelScore: real ? real.levelScore : state.levelScore,
      foundTargets: Array.from(real ? real.foundTargets : state.foundTargets),
      revealedClues: normalizeRevealedClues(real ? real.revealedClues : state.revealedClues),
      claimedWords: Array.from(real ? real.claimedWords : state.claimedWords),
      recentTargetWords: real
        ? real.recentTargetWords.slice()
        : state.recentTargetWords.slice(),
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

// انتخاب حرف پرکننده‌ی تمیز و قابل‌حدس برای پر کردن اولیه‌ی تخته:
// فقط از حوضچه‌ی روزمره برمی‌دارد؛ حرف نادر فقط وقتی مجاز است که عین همان حرف
// در یکی از واژه‌های هدف (`goalWords`) مرحله‌ی جاری باشد. حرفی که روی تخته
// از پیش دست‌کم ۲ بار آمده هرگز به‌عنوان پرکننده اضافه نمی‌شود؛ اگر همه‌ی
// حوضچه دست‌کم ۲ بار آمده باشند، کم‌شمارترین حرف حوضچه برمی‌گردد.
function pickCleanFillerLetter(rand, contextLetters, goalWords) {
  const random = typeof rand === 'function' ? rand : Math.random;
  const goals = Array.isArray(goalWords) ? goalWords : state.targetWords;
  const goalLetters = new Set();
  goals.forEach(word => {
    normalizeWord(String(word || '')).split('').forEach(ch => goalLetters.add(ch));
  });

  const pool = CLEAN_FILLER_POOL.slice();
  RARE_FILLER_LETTERS.forEach(ch => {
    if (goalLetters.has(ch)) pool.push(ch);
  });

  const counts = {};
  (contextLetters || []).forEach(ch => {
    if (ch) counts[ch] = (counts[ch] || 0) + 1;
  });

  const eligible = pool.filter(ch => (counts[ch] || 0) < 2);
  if (eligible.length) {
    const index = Math.floor(random() * eligible.length);
    return eligible[Math.max(0, Math.min(eligible.length - 1, index))];
  }

  let best = pool[0];
  let bestCount = Infinity;
  pool.forEach(ch => {
    const count = counts[ch] || 0;
    if (count < bestCount) { bestCount = count; best = ch; }
  });
  return best;
}

// سقف تکرار حروف روی تخته‌ی ۴×۴: هیچ حرفی بیش از ۲ بار هم‌زمان روی ۱۶ خانه
// نمی‌نشیند، مگر آنکه واژه‌های هدفِ همان مرحله خودشان به ۳ نسخه یا بیشتر از
// آن حرف نیاز داشته باشند. خانه‌های محافظت‌شده (حروف کاشته‌شده‌ی واژه‌های هدف)
// هرگز دست نمی‌خورند؛ فقط نسخه‌های اضافیِ غیرمحافظت‌شده با حروف پرکننده‌ی
// زیر سقف جایگزین می‌شوند تا سقف حتی پس از کاشت واژه‌های هدف هم پابرجا بماند.
const BOARD_LETTER_REPEAT_CAP = 2;
const LETTER_CAP_GRID_SIZE = 4;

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

function pickLetterWithinRepeatCap(rand, counts, needs, avoid) {
  const random = typeof rand === 'function' ? rand : Math.random;
  const pool = CLEAN_FILLER_POOL.slice();
  RARE_FILLER_LETTERS.forEach(ch => {
    if (needs && needs[ch]) pool.push(ch);
  });
  const eligible = pool.filter(ch =>
    ch !== avoid && (counts[ch] || 0) < letterRepeatCap(ch, needs)
  );
  if (!eligible.length) return null;
  const index = Math.floor(random() * eligible.length);
  return eligible[Math.max(0, Math.min(eligible.length - 1, index))];
}

function enforceBoardLetterCap(cells, N, rand, goalWords, protectedKeys, preferredKeys) {
  if (N !== LETTER_CAP_GRID_SIZE) return cells;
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
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const cell = cells[r][c];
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
      const next = pickLetterWithinRepeatCap(random, counts, needs, ch);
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
 *   ۳) برهم‌زدن حلقوی: مرحله‌های ۱–۲ بین ۲ تا ۷ جابجایی نزدیک به حل،
 *      مرحله‌های ۳ به بعد لغزش‌های دو‌محوره‌ی درهم‌تنیده‌ی ردیف/ستون
 *   چون هر جابجایی حلقوی وارون‌پذیر است، بازیکن همیشه می‌تواند با
 *   اعمال وارونِ همان حرکت‌ها (به ترتیب معکوس) تخته را حل کند.
 ********************************************************************/
function emptyCellMatrix(N) {
  return Array.from({ length: N }, () =>
    Array.from({ length: N }, () => ({ letter: '', isTarget: false }))
  );
}

// آخرین مرحله‌ی ساخته‌شده و واژه‌های هدفش؛ برای جلوگیری از تکرار واژه‌های
// هدف در دو مرحله‌ی پشت‌سرهم (فقط وقتی مرحله‌ی تازه دقیقاً بعدیِ قبلی است)
let lastBuiltLevelNum = null;
let lastBuiltTargetWords = [];

function pickTargetWords(lengths, rng, excludeWords) {
  const chosen = [];
  const used = new Set();
  const excluded = new Set(Array.isArray(excludeWords) ? excludeWords : []);

  lengths.forEach(len => {
    const pool = TARGET_BY_LEN[len].length ? TARGET_BY_LEN[len] : BONUS_BY_LEN[len];
    if (!pool.length) return;
    let word = pool[rng.int(pool.length)];
    let guard = 0;
    while ((used.has(word) || excluded.has(word)) && guard < 60) {
      word = pool[rng.int(pool.length)];
      guard++;
    }
    used.add(word);
    chosen.push(word);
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

// واژه را در یک خط (ترجیحاً بدون تداخل حرفی) می‌نشاند
function placeWord(cells, N, word, rng) {
  const lines = [];
  for (let r = 0; r < N; r++) lines.push({ axis: 'ROW', index: r });
  for (let c = 0; c < N; c++) lines.push({ axis: 'COL', index: c });
  shuffleInPlace(lines, rng);

  const len = word.length;

  for (const line of lines) {
    for (let start = 0; start + len <= N; start++) {
      const positions = wordPositions(line.axis, line.index, start, len);

      let fits = true;
      for (let k = 0; k < len; k++) {
        const cell = cells[positions[k].r][positions[k].c];
        if (cell.letter && cell.letter !== word[k]) { fits = false; break; }
      }
      if (!fits) continue;

      for (let k = 0; k < len; k++) {
        const pos = positions[k];
        cells[pos.r][pos.c] = { letter: word[k], isTarget: true };
      }
      return true;
    }
  }
  return false;
}

// جابجایی حلقوی روی ماتریس خام (همان عملیات applyCyclicShift)
function shiftCells(cells, axis, index, steps) {
  const N = cells.length;
  const k = ((steps % N) + N) % N;
  if (k === 0) return;

  if (axis === 'ROW') {
    const old = cells[index].slice();
    for (let c = 0; c < N; c++) cells[index][(c + k) % N] = old[c];
  } else {
    const old = [];
    for (let r = 0; r < N; r++) old.push(cells[r][index]);
    for (let r = 0; r < N; r++) cells[(r + k) % N][index] = old[r];
  }
}

function fillEmptyCells(cells, N, rng, goalWords) {
  const letters = [];
  const placedTargets = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (cells[r][c].letter) letters.push(cells[r][c].letter);
      if (cells[r][c].isTarget) placedTargets.push(cells[r][c].letter);
    }
  }
  // واژه‌های هدف همین مرحله (از فراخواننده) وگرنه حروف خانه‌های هدفِ چیده‌شده
  const goals = Array.isArray(goalWords) ? goalWords : placedTargets;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (cells[r][c].letter) continue;
      // شمارش `letters` شمارش کل تخته در حین پر کردن است: سقف تکرار پرکننده
      // و حوضچه‌ی تمیز هر دو در pickCleanFillerLetter اعمال می‌شوند
      const ch = pickCleanFillerLetter(rng, letters, goals);
      letters.push(ch);
      cells[r][c] = { letter: ch, isTarget: false };
    }
  }
  // سقف تکرار حروف روی تخته‌ی ۴×۴ (حروف هدف محافظت‌شده‌اند و دست نمی‌خورند)
  enforceBoardLetterCap(cells, N, rng, goals, null, null);
}

function matrixToTileGrid(cells) {
  return cells.map((row, r) => row.map((cell, c) => {
    const tile = createTile(cell.letter, r, c);
    tile.isTarget = !!cell.isTarget;
    return tile;
  }));
}

function cellsToLetterMatrix(cells) {
  return cells.map(row => row.map(cell => cell.letter));
}

// آیا واژه‌های این مجموعه از قبل روی تخته ساخته شده‌اند؟
function preformedWords(cells, N, wordSet) {
  const lines = [];
  for (let r = 0; r < N; r++) {
    let line = '';
    for (let c = N - 1; c >= 0; c--) line += cells[r][c].letter;
    lines.push(line);
  }
  for (let c = 0; c < N; c++) {
    let line = '';
    for (let r = 0; r < N; r++) line += cells[r][c].letter;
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
  return scanLetterMatrix(cellsToLetterMatrix(cells))
    .filter(match => !targetSet.has(match.word));
}

// آیا دست‌کم یک لغزش تک‌حرکتی روی این تخته واژه می‌سازد؟
function hasProductiveMove(cells, N) {
  const base = cells.map(row => row.map(cell => cell.letter));

  for (let pass = 0; pass < 2; pass++) {
    const axis = pass === 0 ? 'ROW' : 'COL';
    for (let index = 0; index < N; index++) {
      for (let steps = 1; steps < N; steps++) {
        const test = base.map(row => row.slice());
        if (axis === 'ROW') {
          for (let c = 0; c < N; c++) test[index][(c + steps) % N] = base[index][c];
        } else {
          for (let r = 0; r < N; r++) test[(r + steps) % N][index] = base[r][index];
        }
        if (scanLetterMatrix(test).length) return true;
      }
    }
  }
  return false;
}

// برهم‌زدن دو‌محوره‌ی درهم‌تنیده: لغزش‌ها یکی‌درمیان ردیف/ستون‌اند —
// بازه‌ی تعداد لغزش از طرح مرحله می‌آید (minShifts..maxShifts) و فقط اگر
// داده نشود، پیش‌فرض مبتنی بر N اعمال می‌شود: ۲ روی ۳×۳، ۳–۴ روی ۴×۴ و
// ۴–۵ روی ۵×۵ (محور آغاز تصادفی است)
function applyTwoAxisScramble(N, rng, applyMove, minShifts, maxShifts) {
  if (minShifts == null || maxShifts == null) {
    minShifts = N <= 3 ? 2 : N === 4 ? 3 : 4;
    maxShifts = N <= 3 ? 2 : N === 4 ? 4 : 5;
  }
  const shiftCount = minShifts + rng.int(maxShifts - minShifts + 1);
  let axis = rng() < 0.5 ? 'ROW' : 'COL';
  for (let i = 0; i < shiftCount; i++) {
    applyMove(axis, rng.int(N), 1 + rng.int(N - 1));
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
  const amounts = N > 2 ? [1, N - 1] : [1];   // +۱ و −۱ (همان ۱- خانه در جهت مخالف)
  let solves = 0;

  ['ROW', 'COL'].forEach(axis => {
    for (let index = 0; index < N; index++) {
      amounts.forEach(amount => {
        const test = base.map(row => row.slice());
        if (axis === 'ROW') {
          for (let c = 0; c < N; c++) test[index][(c + amount) % N] = base[index][c];
        } else {
          for (let r = 0; r < N; r++) test[(r + amount) % N][index] = base[r][index];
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

function buildLevelBoard(levelNum, nonce) {
  const plan = getLevelPlan(levelNum);
  const N = plan.gridSize;
  const seed = levelSeed(levelNum, nonce);
  // واژه‌های هدف مرحله‌ی بلافاصله‌ی قبلی تکرار نمی‌شوند (اگر مرحله‌ای رد شده
  // باشد یا بازسازی همان مرحله باشد، استثنایی اعمال نمی‌شود)
  const adjacentExclude = lastBuiltLevelNum === levelNum - 1 ? lastBuiltTargetWords : [];
  const cooldown = state.recentTargetWords || [];
  const cooldownExclude = cooldown.length
    ? adjacentExclude.concat(cooldown)
    : adjacentExclude;

  let cells = null;
  let targets = [];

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
      const trialCells = emptyCellMatrix(N);
      const trialTargets = pickTargetWords(plan.lengths, rng, phase.exclude);
      let ok = trialTargets.length > 0;

      // چندموجی: روی تخته‌ی اولیه حداکثر به اندازه‌ی تعداد ردیف‌ها واژه می‌کاریم؛
      // باقی واژه‌های هدف در صف می‌مانند و هنگام پر شدن مجدد وارد تخته می‌شوند.
      const plantTargets = trialTargets.slice(0, Math.min(trialTargets.length, N));
      for (const word of plantTargets) {
        if (!placeWord(trialCells, N, word, rng)) { ok = false; break; }
      }

      if (ok) { cells = trialCells; targets = trialTargets; }
    }
    if (cells) break;
  }

  // پشتیبان: هر واژه در یک ردیف مستقل؛ واژه‌های بیش از ظرفیت در صف می‌مانند
  if (!cells) {
    cells = emptyCellMatrix(N);
    targets = [];
    plan.lengths.forEach((len, i) => {
      const pool = TARGET_BY_LEN[len].length ? TARGET_BY_LEN[len] : BONUS_BY_LEN[len];
      if (!pool.length) return;
      let word = pool[i % pool.length];
      const pickAllowed = exclude => {
        if (exclude.indexOf(word) === -1 && targets.indexOf(word) === -1) return true;
        for (let offset = 1; offset < pool.length; offset++) {
          const candidate = pool[(i + offset) % pool.length];
          if (exclude.indexOf(candidate) === -1 && targets.indexOf(candidate) === -1) {
            word = candidate;
            return true;
          }
        }
        return false;
      };
      if (!pickAllowed(cooldownExclude)) pickAllowed(adjacentExclude);
      if (i < N) {
        for (let k = 0; k < word.length && k < N; k++) {
          // چیدمان راست‌به‌چپ: حرف اول در راست‌ترین خانه
          cells[i][word.length - 1 - k] = { letter: word[k], isTarget: true };
        }
      }
      targets.push(word);
    });
  }

  const rng = createRng(`${seed}:scramble`);
  lastBuiltLevelNum = levelNum;
  lastBuiltTargetWords = targets.slice();
  fillEmptyCells(cells, N, rng, targets);

  // مسیر حل: وارونِ این حرکت‌ها (به ترتیب معکوس) تخته را حل می‌کند
  const moves = [];
  const applyMove = (axis, index, steps) => {
    shiftCells(cells, axis, index, steps);
    moves.push({ axis, index, steps });
  };

  if (levelNum <= 2) {
    // آغازین (مرحله‌های ۱–۲): ۲ تا ۷ جابجایی حلقوی قانونی، خوشامد و نزدیک به حل
    const shiftCount = 2 + rng.int(6);
    for (let i = 0; i < shiftCount; i++) {
      const axis = rng() < 0.5 ? 'ROW' : 'COL';
      applyMove(axis, rng.int(N), 1 + rng.int(N - 1));
    }
  } else {
    // مرحله‌ی ۳ به بعد: برهم‌زدن دو‌محوره‌ی درهم‌تنیده‌ی ردیف/ستون
    applyTwoAxisScramble(N, rng, applyMove, plan.minShifts, plan.maxShifts);
  }

  // هیچ واژه‌ی هدفی نباید از ابتدا آماده باشد
  const targetSet = new Set(targets);

  // واژه‌های ناخواسته روی حروف پرکننده را بشکن (حروف هدف دست‌نخورده می‌مانند)
  let guard = 0;
  while (guard < 32) {
    const incidental = incidentalMatches(cells, N, targetSet);
    if (!incidental.length) break;

    let changed = false;
    for (const match of incidental) {
      const free = match.cells.filter(pos => !cells[pos.r][pos.c].isTarget);
      if (!free.length) continue;
      const spot = free[rng.int(free.length)];
      const boardLetters = [];
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          if (r === spot.r && c === spot.c) continue;
          if (cells[r][c].letter) boardLetters.push(cells[r][c].letter);
        }
      }
      const currentLetter = cells[spot.r][spot.c].letter;
      let freshLetter = pickCleanFillerLetter(rng, boardLetters, targets);
      for (let retry = 0; freshLetter === currentLetter && retry < 6; retry++) {
        freshLetter = pickCleanFillerLetter(rng, boardLetters, targets);
      }
      cells[spot.r][spot.c] = { letter: freshLetter, isTarget: false };
      changed = true;
    }
    if (!changed) break;
    guard++;
  }

  if (levelNum <= 2) {
    // تضمین تجربه‌ی شروع: نه واژه‌ی هدفِ آماده، نه تخته‌ی بی‌حرکت.
    // هر جابجایی اضافه هم به مسیر حل اضافه می‌شود، پس تضمین حل‌پذیری حفظ می‌شود.
    guard = 0;
    while (guard < 60) {
      const preformed = preformedWords(cells, N, targetSet).size > 0;
      if (!preformed && hasProductiveMove(cells, N)) break;
      const axis = rng() < 0.5 ? 'ROW' : 'COL';
      applyMove(axis, rng.int(N), 1 + rng.int(N - 1));
      guard++;
    }
  } else {
    // اعتبارسنجی کران‌دار شروع (حداکثر ۲۰ تلاش): نه واژه‌ی هدفِ ازپیش‌آماده و
    // نه حلِ شانسی با یک لغزش تک‌محوره‌ی ±۱. هر تلاش یک برهم‌زدن دو‌محوره‌ی
    // تازه از همان پایه است؛ اگر هیچ تلاشی کاملاً معتبر نشد (روی ۳×۳ تنگ است)
    // بهترین نامزدِ دیده‌شده — نخست کمترین واژه‌ی آماده، بعد کمترین حل تک‌گامی —
    // نگه داشته می‌شود. همه‌ی تلاش‌ها لغزش حلقوی‌اند و مسیر حل حفظ می‌شود.
    const baseSnapshot = snapshotCells(cells);
    const baseMovesLength = moves.length;
    let bestScore = spawnBoardScore(cells, N, targetSet);
    let bestSnapshot = snapshotCells(cells);
    let bestMovesLength = moves.length;
    let valid = bestScore.preformed === 0 && bestScore.oneStepSolves === 0;

    for (let attempt = 0; attempt < 20 && !valid; attempt++) {
      restoreCells(cells, baseSnapshot);
      moves.length = baseMovesLength;
      applyTwoAxisScramble(N, rng, applyMove, plan.minShifts, plan.maxShifts);
      const score = spawnBoardScore(cells, N, targetSet);

      if (score.preformed < bestScore.preformed ||
          (score.preformed === bestScore.preformed && score.oneStepSolves < bestScore.oneStepSolves)) {
        bestScore = score;
        bestSnapshot = snapshotCells(cells);
        bestMovesLength = moves.length;
      }
      valid = score.preformed === 0 && score.oneStepSolves === 0;
    }

    if (!valid) {
      restoreCells(cells, bestSnapshot);
      moves.length = bestMovesLength;
    }
  }

  return { cells, targets, gridSize: N, moves };
}

// ۵.۵ — بارگذاری یک مرحله روی تخته
function loadLevel(levelNum, nonce, options) {
  const opts = options || {};
  const built = buildLevelBoard(levelNum, nonce || 0);
  // دنباله‌ی برهم‌زدن مرحله برای وارون‌سازی سریعِ راهنما در عمق ۳ ثبت می‌شود
  if (typeof rememberBoardScramble === 'function') {
    rememberBoardScramble(levelNum, nonce || 0, built.moves);
  }

  // پیشرفت واژه‌های هدف فقط وقتی معتبر است که به همین مرحله تعلق داشته باشد
  const sameStage = state.level === levelNum;

  gridSize = built.gridSize;
  state.level = levelNum;
  state.boardNonce = nonce || 0;
  state.targetWords = built.targets;
  state.grid = matrixToTileGrid(built.cells);
  state.mode = 'IDLE';
  state.inputLocked = false;
  state.cascadeDepth = 0;
  state.hint = null;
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
    if (!sameStage) state.claimedWords = new Set();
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
    if (!sameStage) state.lastRevealedClueWord = null;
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
  }

  // مرحله‌ی تازه‌ی کمپین ⇒ واژه‌های هدفش وارد فهرست سرد شدن ۱۵ مرحله‌ای می‌شوند
  if (!opts.keepProgress) rememberTargetWords(built.targets);

  // کارت هدف: خانه‌های خالی واژه‌های همین مرحله
  buildObjectiveSlots();

  resizeCanvas();
  // هندسه‌ی راهروهای بازخورد یک‌بار برای همین مرحله اندازه‌گیری می‌شود،
  // نه وسط مسابقه (ui-input.js دیرتر بارگذاری می‌شود، پس با typeof صدا می‌زنیم)
  if (typeof positionFeedbackZones === 'function') positionFeedbackZones();
  updateHUD();
  saveProgress();
}

// بازکاشت واژه‌های هدف باقی‌مانده پس از انفجار؛ هر واژه یک لغزش تا حل
function replantRemainingTargets() {
  const N = gridSize;
  const remaining = state.targetWords.filter(word => !state.foundTargets.has(word));

  if (!remaining.length) return;

  const plantList = remaining.slice(0, Math.min(remaining.length, N));
  const rows = [];
  for (let r = 0; r < N; r++) rows.push(r);
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = rows[i];
    rows[i] = rows[j];
    rows[j] = tmp;
  }

  const plantedByRow = new Map();   // شماره‌ی ردیف ← ستون‌های حروف کاشته‌شده

  plantList.forEach((word, i) => {
    const row = rows[i % rows.length];
    const maxStart = N - word.length;
    const start = maxStart > 0 ? Math.floor(Math.random() * (maxStart + 1)) : 0;

    const positions = wordPositions('ROW', row, start, word.length);
    positions.forEach((pos, k) => {
      const tile = state.grid[row][pos.c];
      if (tile) { tile.letter = word[k]; tile.isTarget = true; }
    });

    if (!plantedByRow.has(row)) plantedByRow.set(row, []);
    positions.forEach(pos => plantedByRow.get(row).push(pos.c));
  });

  // یک جابه‌جایی تا واژه آماده نباشد؛ برگرداندنش یک حرکت است
  plantedByRow.forEach((cols, row) => {
    const steps = 1 + Math.floor(Math.random() * (N - 1));
    applyCyclicShift('ROW', row, steps);
    cols.forEach((c, i) => { cols[i] = (c + steps) % N; });
  });
}
