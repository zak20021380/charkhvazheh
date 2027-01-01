/* ============================================================================
 *  js/board-engine.js — dictionary, scan, persistent tiles, hints, reveal
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: dictionary buckets + display spelling · RTL/vertical line scan ·
 *  full-board intentional scan (no auto-cascade) ·
 *  match signatures & claimed-word dedup · combo scoring · target explosion
 *  + true column gravity + same-letter scattered refill (exact multiset, zero
 *  new letters) · emerald-glow bonus hold in place · reveal/hint/shuffle.
 *  (Legacy wave refill planners remain as pure, uncalled audit helpers.)
 * ==========================================================================*/

/********************************************************************
 * ۲. بانک واژگان فارسی (از فایل مستقل words.js بارگذاری می‌شود)
 *    TARGET_WORDS → واژه‌های هدف مرحله‌ها
 *    BONUS_WORDS  → واژه‌های معتبر برای پر کردن قلک
 ********************************************************************/
const DICT_SET = new Set();               // همه‌ی واژه‌های معتبر (نرمال‌شده)
const DICT_BY_LEN = { 3: [], 4: [], 5: [] };
const TARGET_BY_LEN = { 3: [], 4: [], 5: [] };
const BONUS_BY_LEN = { 3: [], 4: [], 5: [] };
const DISPLAY_MAP = new Map();            // نرمال‌شده ← املای درست فارسی

function ingestWord(raw, bucket) {
  if (typeof raw !== 'string') return;
  const original = raw.trim();
  if (!original) return;

  const norm = normalizeWord(original);
  if (norm.length < 3 || norm.length > 5) return;

  if (!DICT_SET.has(norm)) {
    DICT_SET.add(norm);
    DICT_BY_LEN[norm.length].push(norm);
    DISPLAY_MAP.set(norm, original);
  }

  const list = bucket[norm.length];
  if (list && list.indexOf(norm) === -1) list.push(norm);
}

(function buildDictionaries() {
  const targetSource = window.TARGET_WORDS || {};
  const bonusSource = window.BONUS_WORDS || {};

  [3, 4, 5].forEach(len => {
    (targetSource[len] || []).forEach(word => ingestWord(word, TARGET_BY_LEN));
    (bonusSource[len] || []).forEach(word => ingestWord(word, BONUS_BY_LEN));
  });

  if (!DICT_SET.size) {
    console.warn('[چرخ‌واژه] words.js بارگذاری نشد؛ بانک واژگان خالی است.');
  }
})();

// ── لایه‌ی جایزه‌ی «خزانه» (فقط لغزش واقعی بازیکن) ──────────────────────────
// KHZANEH_EXTENDED_SET هرگز وارد DICT_SET نمی‌شود تا ساخت تخته، پرایمینگ
// فضایی، راهنما و چالش شبانه ۱۰۰٪ دست‌نخورده بمانند؛ این مجموعه فقط در
// مسیر تشخیص واژه‌ی جایزه‌ی لغزش مستقیم بازیکن به DICT_SET اضافه می‌شود.
const KHZANEH_SET = new Set();
const KHZANEH_BY_LEN = { 3: [], 4: [], 5: [] };
(function buildKhzanehDictionary() {
  const raw = [];
  [3, 4, 5].forEach(len => {
    const list = window['KHZANEH_BONUS_' + len];
    if (Array.isArray(list)) list.forEach(word => raw.push(word));
  });
  if (Array.isArray(window.KHZANEH_EXTENDED_WORDS)) {
    window.KHZANEH_EXTENDED_WORDS.forEach(word => raw.push(word));
  }
  raw.forEach(word => {
    if (typeof word !== 'string') return;
    const original = word.trim();
    if (!original) return;
    const norm = normalizeWord(original);
    if (norm.length < 3 || norm.length > 5) return;
    if (DICT_SET.has(norm) || KHZANEH_SET.has(norm)) return; // فقط افزوده‌ی واقعی
    KHZANEH_SET.add(norm);
    KHZANEH_BY_LEN[norm.length].push(norm);
    if (!DISPLAY_MAP.has(norm)) DISPLAY_MAP.set(norm, original);
  });
  // سازگاری: اگر فقط مجموعه‌ی نرمال‌شده در دسترس باشد، همان را می‌خوانیم.
  if (!KHZANEH_SET.size && window.KHZANEH_EXTENDED_SET &&
      typeof window.KHZANEH_EXTENDED_SET.forEach === 'function') {
    window.KHZANEH_EXTENDED_SET.forEach(norm => {
      if (typeof norm !== 'string' || norm.length < 3 || norm.length > 5) return;
      if (DICT_SET.has(norm) || KHZANEH_SET.has(norm)) return;
      KHZANEH_SET.add(norm);
      KHZANEH_BY_LEN[norm.length].push(norm);
    });
  }
})();

// ── واژه‌های زائد/قدیمیِ هسته (BONUS_DENY_SET) ──────────────────────────────
// این مجموعه فقط در تشخیص «واژه‌ی جایزه» روی لغزش واقعی بازیکن بررسی می‌شود
// (collectNewMatches / pickSlideBonusMatches). هرگز در ساخت تخته، پرایمینگ،
// هدف‌ها، DICT_SET، findAllBoardMatches یا چالش شبانه استفاده نمی‌شود؛ پس
// ۲۰۰/۲۰۰ تخته‌ی کمپین بایت‌به‌بایت دست‌نخورده می‌مانند.
const BONUS_DENY_KEYS = new Set();
(function buildBonusDenyKeys() {
  const source = window.BONUS_DENY_SET;
  if (source && typeof source.forEach === 'function') {
    source.forEach(word => {
      if (typeof word !== 'string') return;
      const key = normalizeWord(word);
      if (key) BONUS_DENY_KEYS.add(key);
    });
  }
})();

function isBonusDeniedWord(word) {
  return BONUS_DENY_KEYS.size > 0 && BONUS_DENY_KEYS.has(normalizeWord(word));
}

// املای نمایشی واژه (با «آ»، «ی» و «ک» اصلی) برای رابط کاربری
function displayWord(word) {
  const mapped = DISPLAY_MAP.get(word);
  if (mapped) return mapped;
  // واژه‌های خاص چیستان‌های شبانه (خارج از واژه‌نامه) با املای نویسنده نمایش داده می‌شوند
  if (typeof dailyRiddleDisplayWord === 'function') {
    const pretty = dailyRiddleDisplayWord(word);
    if (pretty) return pretty;
  }
  return word;
}


/********************************************************************
 * ۶. تشخیص واژه‌ها (افقی راست‌به‌چپ + عمودی بالا‌به‌پایین)
 *    در هر خط، همه‌ی زیررشته‌های معتبر ۳ تا ۵ حرفی جستجو می‌شوند.
 *    هر خط دقیقاً یک ردیف یا یک ستون است، پس هیچ مسیر L یا قطری
 *    هرگز ساخته نمی‌شود؛ ممیزی نهایی `isStraightMatch` هم همین را
 *    به‌صورت سخت تضمین می‌کند.
 ********************************************************************/
// واژه‌های چیستان شبانه فقط در حالت چالش شبانه (یا هنگام ساخت پازل آن) برای
// تشخیص معتبرند و هرگز به DICT_SET اضافه نمی‌شوند؛ کمپین دست‌نخورده می‌ماند.
function isDetectableWord(candidate) {
  if (DICT_SET.has(candidate)) return true;
  if (typeof isDailyRiddleDictionaryActive !== 'function' || !isDailyRiddleDictionaryActive()) return false;
  return typeof dailyRiddleHasWord === 'function' && dailyRiddleHasWord(candidate);
}

// Hot-path detector: resolves the daily-riddle check once per scan/line batch
// instead of per candidate. Output-identical to isDetectableWord: when the
// nightly riddle dictionary is inactive (always during campaign generation)
// detection is exactly DICT_SET.has.
function hasDictWord(candidate) {
  return DICT_SET.has(candidate);
}
let _dailyRuntimeRef = null;
function currentWordDetector() {
  if (!_dailyRuntimeRef && typeof dailyRuntime === 'object' && dailyRuntime) _dailyRuntimeRef = dailyRuntime;
  if (_dailyRuntimeRef) {
    if (_dailyRuntimeRef.active || _dailyRuntimeRef.buildDepth > 0) return isDetectableWord;
    return hasDictWord;
  }
  if (typeof isDailyRiddleDictionaryActive === 'function' && isDailyRiddleDictionaryActive()) {
    return isDetectableWord;
  }
  return hasDictWord;
}

function findWordsInLine(lineCells, axis, detector) {
  const detect = typeof detector === 'function' ? detector : isDetectableWord;
  const maxLen = Math.min(5, lineCells.length);
  const matches = [];

  for (let len = maxLen; len >= 3; len--) {
    for (let start = 0; start + len <= lineCells.length; start++) {
      let candidate = '';
      const subset = [];
      let valid = true;

      for (let k = 0; k < len; k++) {
        const cell = lineCells[start + k];
        if (!cell.letter) { valid = false; break; }
        candidate += cell.letter;
        subset.push({ r: cell.r, c: cell.c });
      }

      if (valid && detect(candidate)) {
        matches.push({ word: candidate, cells: subset, length: len, axis: axis || 'ROW' });
      }
    }
  }
  return matches;
}

// محور یک واژه از روی خانه‌هایش: همه در یک ردیف ⇒ افقی، همه در یک ستون ⇒ عمودی
function matchAxis(match) {
  const cells = (match && match.cells) || [];
  if (!cells.length) return null;
  const row = cells[0].r;
  const col = cells[0].c;
  if (cells.every(cell => cell.r === row)) return 'ROW';
  if (cells.every(cell => cell.c === col)) return 'COL';
  return null;
}

// ممیزی سخت: خط راست و پیوسته، بدون گوشه، بدون پرش و بدون قطر.
// هر واژه‌ای که این آزمون را رد نکند اجازه‌ی ورود به آبشار ندارد.
function isStraightMatch(match) {
  const axis = matchAxis(match);
  if (!axis) return false;
  if (match.axis && match.axis !== axis) return false;

  const ordered = match.cells
    .slice()
    .sort((a, b) => (axis === 'ROW' ? a.c - b.c : a.r - b.r));

  for (let i = 1; i < ordered.length; i++) {
    const step = axis === 'ROW'
      ? ordered[i].c - ordered[i - 1].c
      : ordered[i].r - ordered[i - 1].r;
    if (step !== 1) return false;
  }
  return true;
}

// خانه‌های یک خط از ماتریس حروف، دقیقاً در جهت خوانش فارسی:
// ردیف‌ها راست‌به‌چپ (ستون نزولی) و ستون‌ها بالا‌به‌پایین (سطر صعودی).
function collectMatrixLineCells(letterMatrix, axis, index) {
  const nRows = Array.isArray(letterMatrix) ? letterMatrix.length : 0;
  const lineCells = [];
  if (!nRows) return lineCells;
  if (axis === 'ROW') {
    if (index < 0 || index >= nRows || !Array.isArray(letterMatrix[index])) return lineCells;
    const row = letterMatrix[index];
    const nCols = row.length;
    for (let c = nCols - 1; c >= 0; c--) {
      lineCells.push({ r: index, c, letter: row[c] });
    }
  } else {
    const firstRow = letterMatrix[0] || [];
    const nCols = firstRow.length;
    if (index < 0 || index >= nCols) return lineCells;
    for (let r = 0; r < nRows; r++) {
      const row = letterMatrix[r] || [];
      lineCells.push({ r, c: index, letter: row[index] });
    }
  }
  return lineCells;
}

// اسکن هر ردیف (راست→چپ، طول حداکثر min(5, cols)) و هر ستون (بالا→پایین، طول حداکثر min(5, rows))
function scanLetterMatrix(letterMatrix) {
  const nRows = Array.isArray(letterMatrix) ? letterMatrix.length : 0;
  const nCols = nRows && Array.isArray(letterMatrix[0]) ? letterMatrix[0].length : 0;
  const foundWords = [];
  if (!nRows || !nCols) return foundWords;
  const detector = currentWordDetector();

  // ردیف‌ها: راست‌به‌چپ، فقط خانه‌های پیوسته‌ی همان ردیف
  for (let r = 0; r < nRows; r++) {
    foundWords.push(...findWordsInLine(collectMatrixLineCells(letterMatrix, 'ROW', r), 'ROW', detector));
  }

  // ستون‌ها: بالا‌به‌پایین، فقط خانه‌های پیوسته‌ی همان ستون
  for (let c = 0; c < nCols; c++) {
    foundWords.push(...findWordsInLine(collectMatrixLineCells(letterMatrix, 'COL', c), 'COL', detector));
  }

  return foundWords.filter(isStraightMatch);
}

function findMatchesInGridMatrix(letterMatrix) {
  return scanLetterMatrix(letterMatrix);
}

function findAllBoardMatches() {
  const matrix = [];
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  for (let r = 0; r < nRows; r++) {
    const row = [];
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[r] && state.grid[r][c];
      row.push(tile ? tile.letter : '');
    }
    matrix.push(row);
  }
  return scanLetterMatrix(matrix);
}

// اسکنِ لایه‌ی «خزانه»: فقط واژه‌های KHZANEH_SET (غیر DICT_SET) را روی
// ردیف‌ها (راست‌به‌چپ) و ستون‌ها (بالا‌به‌پایین) پیدا می‌کند. این تابع هیچ
// اثری روی scanLetterMatrix، ساخت تخته، پرایمینگ یا راهنما ندارد و فقط در
// مسیر لغزش واقعی بازیکن صدا زده می‌شود.
function findKhzanehWordsInLine(lineCells, axis) {
  const maxLen = Math.min(5, lineCells.length);
  const matches = [];
  for (let len = maxLen; len >= 3; len--) {
    for (let start = 0; start + len <= lineCells.length; start++) {
      let candidate = '';
      const subset = [];
      let valid = true;
      for (let k = 0; k < len; k++) {
        const cell = lineCells[start + k];
        if (!cell.letter) { valid = false; break; }
        candidate += cell.letter;
        subset.push({ r: cell.r, c: cell.c });
      }
      if (valid && KHZANEH_SET.has(candidate)) {
        matches.push({ word: candidate, cells: subset, length: len, axis: axis || 'ROW' });
      }
    }
  }
  return matches;
}

function scanKhzanehBonusMatrix(letterMatrix) {
  const nRows = Array.isArray(letterMatrix) ? letterMatrix.length : 0;
  const nCols = nRows && Array.isArray(letterMatrix[0]) ? letterMatrix[0].length : 0;
  const foundWords = [];
  if (!nRows || !nCols) return foundWords;
  for (let r = 0; r < nRows; r++) {
    foundWords.push(...findKhzanehWordsInLine(collectMatrixLineCells(letterMatrix, 'ROW', r), 'ROW'));
  }
  for (let c = 0; c < nCols; c++) {
    foundWords.push(...findKhzanehWordsInLine(collectMatrixLineCells(letterMatrix, 'COL', c), 'COL'));
  }
  return foundWords.filter(isStraightMatch);
}

function findAllKhzanehBoardMatches() {
  if (!KHZANEH_SET.size) return [];
  const matrix = [];
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  for (let r = 0; r < nRows; r++) {
    const row = [];
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[r] && state.grid[r][c];
      row.push(tile ? tile.letter : '');
    }
    matrix.push(row);
  }
  return scanKhzanehBonusMatrix(matrix);
}

function isTargetStageWord(word) {
  return state.targetWords.indexOf(word) !== -1;
}

// امضای یکتای «واژه + خانه‌ها» تا یک واژه در همان جایگاه دوبار پاداش نگیرد
function matchSignature(match) {
  const cells = match.cells
    .map(cell => `${cell.r}.${cell.c}`)
    .sort()
    .join('-');
  return `${match.word}|${cells}`;
}


/********************************************************************
 * ۷. پاداش‌دهی: کاشی‌ها روی تخته می‌مانند و فقط ملایم هایلایت می‌شوند
 *    هر واژه‌ی ۳ تا ۵ حرفی یک قدم قلک را پر می‌کند.
 ********************************************************************/

// ۷.۱ — سیستم کمبو: فقط واژه‌ی هدفِ تازه در پنجره‌ی ۸ ثانیه‌ای پله‌ی بعدی
//        زنجیره را می‌سازد؛ واژه‌ی خزانه نه زنجیره می‌سازد و نه آن را می‌شکند.
const COMBO_WINDOW_MS = 8000;
const COMBO_STEP_BONUS = 20;
let currentCombo = 0;
let comboLastAt = 0;
let comboTimer = null;

function registerWordDiscovery() {
  const now = performance.now();
  currentCombo = (comboLastAt && now - comboLastAt <= COMBO_WINDOW_MS) ? currentCombo + 1 : 1;
  comboLastAt = now;

  if (comboTimer) clearTimeout(comboTimer);
  comboTimer = setTimeout(() => {
    currentCombo = 0;
    comboLastAt = 0;
    comboTimer = null;
    updateComboUI();
  }, COMBO_WINDOW_MS);

  updateComboUI();
  return currentCombo;
}

function resetCombo() {
  currentCombo = 0;
  comboLastAt = 0;
  if (comboTimer) {
    clearTimeout(comboTimer);
    comboTimer = null;
  }
  updateComboUI();
}


// ۷.۳ — چرخه‌ی سه‌ضربه‌ای واژه با ضرب‌آهنگ خوانا
//        ضربه ۱ — قفل و نمایش واژه (۷۵۰ms): گرانش متوقف است، کاشی‌های
//                  واژه هاله‌ی طلایی-زمردی می‌گیرند و بوم ۱.۰۶× پالس می‌زند
//                  (بدون هیچ پیل متنی در پایین تخته).
//        ضربه ۲ — متلاشی شدن و پرتاب گوی (۳۲۰ms): ترکش چوب + جرقه‌ی
//                  طلایی، هم‌زمان با پرتاب گوی پاداش به خانه‌های هدف
//                  (#hudGoalSlots) یا قلک (#piggyBtn).
//        ضربه ۳ — سقوط نرم و پر شدن (۴۲۰ms): کاشی‌های بازمانده با
//                  شتاب ملایم پایین می‌آیند، بعد کاشی‌های تازه از بالای
//                  تخته وارد می‌شوند؛ پس از نشستن، هیچ اسکن خودکاری انجام
//                  نمی‌شود و واژه‌ی بعدی به لغزش آگاهانه‌ی بعدی بازیکن نیاز دارد.
//        هر واژه‌ی یک موج جداگانه اجرا می‌شود، پس واژه‌ی افقی و واژه‌ی
//        عمودی هرگز مثل یک خوشه‌ی L به نظر نمی‌رسند.
const MAX_CASCADE_DEPTH = 6;   // سقف ایمنی چرخه‌های آبشار (هرگز حلقه‌ی بی‌پایان نمی‌شود)
const MATCH_LOCK_MS = 750;     // ضربه ۱ — قفل، هاله و نمایش واژه‌ی هدف
const BONUS_MATCH_LOCK_MS = 650; // ضربه ۱ — پالس زمردیِ نرم و روان واژه‌ی خزانه (تخته ۱۰۰٪ ثابت)
const SHATTER_MS = 320;        // ضربه ۲ — بزرگ‌نمایی و متلاشی شدن
const GRAVITY_MS = 420;        // ضربه ۳ — سقوط نرم و پر شدن از بالا
const SHATTER_SCALE = 1.14;    // بیشینه‌ی بزرگ‌نمایی کاشی در لحظه‌ی شکستن
const LOCK_PULSE_SCALE = 1.06; // پالس ظریف کاشی در ضربه‌ی قفل
const BONUS_LOCK_PULSE_SCALE = 1.075; // پالس گرم‌تر و ملایم کاشی واژه‌ی خزانه

// قفل موقت ورودی تخته (فقط در حین شکستن/سقوط) و باز کردن فوری پس از نشستن
function lockBoardInput() {
  state.inputLocked = true;
  state.drag.active = false;
  state.drag.axis = null;
  state.drag.index = -1;
  state.drag.offsetPx = 0;
  if (typeof syncTutorial === 'function') syncTutorial();
}

function unlockBoardInput() {
  state.inputLocked = false;
}

// ── زمینه‌ی آخرین لغزش مستقیم بازیکن ─────────────────────────────────────
// هنگام هر لغزش واقعی (applyCyclicShift غیر passive) محور/شماره‌ی خط و
// مجموعه‌ی خانه‌هایی که حرفشان واقعاً عوض شده ثبت می‌شود. اسکن پس از لغزش
// فقط واژه‌هایی را می‌پذیرد که دست‌کم یک خانه‌شان در همین مجموعه باشد:
// یعنی واژه‌ی ساخته‌شده در خط لغزش‌خورده یا در خط عمودی/افقیِ متقاطع که
// خانه‌ی تقاطعش واقعاً تغییر کرده است. واژه‌ی ازپیش‌آماده روی خطی که
// بازیکن به آن دست نزده هرگز خودکار نمی‌سوزد.
let lastSlideContext = null;
let slideContextSeq = 0;

function resetSlideContext() {
  lastSlideContext = null;
}

function matchTouchesChangedCell(match, changed) {
  if (!changed || !changed.size || !match || !Array.isArray(match.cells)) return false;
  return match.cells.some(cell => changed.has(`${cell.r}.${cell.c}`));
}

// سقف واژه‌ی خزانه در هر مرحله، متناسب با اندازه‌ی تخته:
// ۲×۳ ⇒ ۵ · ۳×۳ ⇒ ۸ · ۳×۴ ⇒ ۱۰ · ۴×۴ ⇒ ۱۲ · ۴×۵ و ۵×۵ ⇒ ۱۵
function maxBonusPerLevel(rows, cols) {
  const cells = rows * cols;
  if (cells <= 6) return 5;
  if (cells <= 9) return 8;
  if (cells <= 12) return 10;
  if (cells <= 16) return 12;
  return 15;
}

// همه‌ی واژه‌های خزانه‌ی ساخته‌شده در همین لغزشِ واقعیِ بازیکن: هر واژه‌ی معتبرِ
// غیرهدفی که حداقل یک خانه‌اش در همین لغزش حرفش واقعاً عوض شده باشد — چه روی
// خودِ خط لغزش‌خورده و چه در خط متقاطعِ افقی/عمودیِ ساخته‌شده با آن لغزش.
// موقعیت و جهتِ واژه هرگز مانع پذیرش نیست: واژه‌ی افقی که با لغزش ستون ساخته
// شود همان‌قدر معتبر است که واژه‌ی عمودی روی همان ستون، و هیچ واژه‌ای به سود
// واژه‌ی دیگر حذف نمی‌شود؛ فقط سقف کل مرحله (بدون اولویت موقعیتی) رعایت می‌شود.
// هر واژه‌ای که یک خانه‌ی تغییرکرده دارد، پیش از لغزش با همین حروف ساخته نبوده
// است؛ پس واژه‌های ازپیش‌آماده هرگز این شرط را پاس نمی‌کنند. بدون لغزش واقعی
// (یا لغزش دور کاملِ net-0 با مجموعه‌ی خانه‌های خالی) یا پس از پر شدن سقف
// مرحله: هیچ. ترتیب انتخاب قطعی است: بلندترین نخست، سپس واژه‌ی روی خط لغزش،
// سپس ترتیب اسکن؛ واژه‌ی تکراری (حتی در جایگاه دوم) فقط یک‌بار برداشته می‌شود.
function pickSlideBonusMatches(matches, slide) {
  if (!slide || !slide.changed || !slide.changed.size) return [];
  const remaining = maxBonusPerLevel(getBoardRows(), getBoardCols()) - state.stageBonusWords.length;
  if (remaining <= 0) return [];
  const candidates = [];
  (Array.isArray(matches) ? matches : []).forEach((match, order) => {
    if (!match || isTargetStageWord(match.word)) return;
    if (!matchTouchesChangedCell(match, slide.changed)) return;
    const onSlidLine = match.cells.every(cell =>
      (slide.axis === 'ROW' ? cell.r : cell.c) === slide.index);
    candidates.push({ match, onSlidLine, order });
  });
  candidates.sort((a, b) =>
    (b.match.length - a.match.length) ||
    ((b.onSlidLine ? 1 : 0) - (a.onSlidLine ? 1 : 0)) ||
    (a.order - b.order));
  const picked = [];
  const seen = new Set();
  for (let i = 0; i < candidates.length && picked.length < remaining; i++) {
    const key = normalizeWord(candidates[i].match.word);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(candidates[i].match);
  }
  return picked;
}

// سازگاری با فراخوان‌های قدیمی: بلندترین/بهترین واژه‌ی خزانه از همان مجموعه‌ی کامل
function pickSlideBonusMatch(matches, slide) {
  const all = pickSlideBonusMatches(matches, slide);
  return all.length ? all[0] : null;
}

// واژه‌های تازه‌ی روی تخته که هنوز پاداش نگرفته‌اند.
// هر لغزش همه‌ی ردیف‌ها و ستون‌ها را اسکن می‌کند، اما:
//   • واژه‌ی هدف روی هر خطی که خانه‌اش واقعاً عوض شده پذیرفته می‌شود
//     (خط لغزش‌خورده یا تقاطع آن با خطوط دیگر)؛
//   • واژه‌ی خزانه هر واژه‌ی معتبرِ غیرهدفی است که حداقل به یک خانه‌ی واقعاً
//     جابه‌جاشده در همین لغزش بخورد (روی خط لغزش یا متقاطع با آن)؛ همه‌ی این
//     واژه‌ها یک‌جا و مستقل از موقعیت/جهت/محورِ لغزش پذیرفته می‌شوند (فقط تا
//     سقف کل مرحله)، همراهِ واژه‌های هدف هم؛
//   • واژه‌های ازپیش‌آماده‌ی بی‌تغییر، لغزش دور کامل (net-0)، اسکن‌های غیرفعال،
//     گام‌های میانی راهنما، چالش شبانه و واژه‌های تکراری هرگز پذیرفته نمی‌شوند.
// قفل یکتایی مرحله‌ای: واژه‌ی تکراری حتی در جایگاه تازه هم نادیده گرفته می‌شود
function collectNewMatches(scanOptions) {
  const opts = scanOptions || {};
  const slide = opts.slide !== undefined ? opts.slide : lastSlideContext;
  const passive = !!opts.passive;
  const protectIntermediate = isHintIntermediateProtectionActive();
  const daily = typeof isDailyGoldenActive === 'function' && isDailyGoldenActive();
  const allMatches = findAllBoardMatches();
  // لغزش واقعی بازیکن: غیرفعال نباشد، گام میانی راهنما نباشد، چالش شبانه نباشد
  // و دست‌کم یک خانه‌ی واقعاً تغییرکرده داشته باشد.
  const realPlayerSlide = !passive && !protectIntermediate && !daily &&
    !!slide && !!slide.changed && slide.changed.size > 0;
  const bonusCapFull = maxBonusPerLevel(getBoardRows(), getBoardCols()) <= state.stageBonusWords.length;
  // لایه‌ی «خزانه» فقط وقتی اسکن می‌شود که یک لغزش واقعیِ بازیکن با خانه‌های
  // واقعاً تغییرکرده در جریان باشد، سقف مرحله پر نشده باشد و هیچ‌یک از
  // محافظ‌های غیرفعال/راهنما/چالش شبانه فعال نباشد.
  const khzanehLayerActive = realPlayerSlide && !bonusCapFull;
  if (khzanehLayerActive) {
    const khzanehMatches = findAllKhzanehBoardMatches();
    if (khzanehMatches.length) allMatches.push(...khzanehMatches);
  }
  const eligible = allMatches.filter(match => {
    const isTarget = isTargetStageWord(match.word);
    // قاعده‌ی «تخته‌ی ثابت»: کاشی‌های واژه‌ی یافته‌شده روی تخته می‌مانند؛ پس واژه‌ی
    // هدفی که قبلاً پیدا شده (حتی اگر هنوز روی شبکه ردیف خورده باشد) هرگز دوباره
    // ثبت نمی‌شود و هیچ پاداش/امتیاز تکراری نمی‌گیرد.
    if (isTarget && state.foundTargets.has(match.word)) return false;
    // واژه‌های زائد/قدیمیِ هسته فقط در تشخیص جایزه رد می‌شوند؛ هدف‌ها هرگز
    // تحت تأثیر BONUS_DENY_SET نیستند.
    if (!isTarget && isBonusDeniedWord(match.word)) return false;
    // گام غیرفعال (پس از گرانش/پر شدن): واژه‌ی خزانه هرگز خودکار نمی‌سوزد
    if (passive && !isTarget) return false;
    // گام میانیِ راهنمای چندمرحله‌ای: واژه‌ی خزانه‌ی غیرهدف جمع‌آوری/شکسته نمی‌شود
    // تا کاشی‌های تخته برای گام(های) بعدی دست‌نخورده باقی بمانند. اگر واژه‌ی هدف
    // زودتر ساخته شود، استثناً همان هدف طبیعی پاداش می‌گیرد.
    if (protectIntermediate && !isTarget) return false;
    // Daily Challenge: only the 3 target words count; bonus words never fire
    // cascades, piggy flights or combo rewards in the fair 12-move race.
    if (daily) {
      if (!isTarget || state.foundTargets.has(match.word)) return false;
    } else {
      if (state.claimedWords.has(normalizeWord(match.word))) return false;
      if (state.scoredSignatures.has(matchSignature(match))) return false;
    }
    // روی لغزش مستقیم بازیکن: فقط خط(های) تحت تأثیر همان لغزش (خانه‌ی واقعاً تغییرکرده)
    if (slide && !matchTouchesChangedCell(match, slide.changed)) return false;
    return true;
  });
  if (daily) return eligible;
  const targets = eligible.filter(match => isTargetStageWord(match.word));
  // همه‌ی هدف‌های تازه و همه‌ی واژه‌های خزانه‌ی واجد شرطِ همین لغزش ثبت می‌شوند؛
  // هیچ واژه‌ای به سود واژه‌ی بلندتر یا واژه‌ی روی خط لغزش حذف نمی‌شود.
  const bonuses = pickSlideBonusMatches(eligible, slide);
  return bonuses.length ? targets.concat(bonuses) : targets;
}

// آیا همه‌ی خانه‌های این واژه هنوز همان حروف را روی تخته دارند؟
// اگر واژه‌ی دیگری در همین موج یکی از خانه‌های مشترک را برده باشد،
// این واژه دیگر وجود ندارد و باید کنار گذاشته شود (تضمین نبود خوشه‌ی L).
function matchStillOnBoard(match) {
  return match.cells.every((cell, k) => {
    const tile = state.grid[cell.r] && state.grid[cell.r][cell.c];
    return !!tile && tile.letter === match.word[k];
  });
}

// امتیاز، قلک، کمبو و تاریخچه‌ی یک واژه‌ی تازه؛ واژه‌ی تکراری ⇒ null
function scoreMatch(match, cascadeDepth) {
  // ── قفل یکتایی مرحله (کلید: رشته‌ی نرمال‌شده، هرگز مختصات خانه) ──
  // واژه‌ی تکراری کاملاً نادیده گرفته می‌شود: نه شکستن، نه امتیاز،
  // نه قلک، نه کمبو و نه پیل تازه.
  const wordKey = normalizeWord(match.word);
  if (state.claimedWords.has(wordKey)) return null;
  // واژه‌ی هدفِ یافته‌شده حتی اگر claimedWords پاک شده باشد (مثلاً چالش/بازیابی)
  // هرگز دوباره پاداش نمی‌گیرد.
  if (isTargetStageWord(match.word) && state.foundTargets.has(match.word)) return null;
  state.claimedWords.add(wordKey);

  state.scoredSignatures.add(matchSignature(match));

  const isTargetWord = state.targetWords.indexOf(match.word) !== -1;
  const isNewTarget = isTargetWord && !state.foundTargets.has(match.word);
  let dominoClue = null;
  if (isNewTarget) {
    state.foundTargets.add(match.word);
    // واژه با لغزش واقعی پیدا شد ⇒ حروف راهنمای آن دیگر لازم نیستند
    if (state.revealedClues && typeof state.revealedClues === 'object') {
      delete state.revealedClues[wordKey];
    }
    // Domino Clue Taper (L2–L35): پس از هر هدفِ حل‌شده، یک حرف تازه (ترجیحاً اندیس ۰)
    // روی واژه‌ی حل‌نشده‌ی بعدی رایگان روشن می‌شود؛ هرگز واژه‌ای را خودکار کامل نمی‌کند.
    // L36–L50 و L51+ زنجیره ندارند (revealDominoClueForUnsolved خودش null می‌دهد).
    if (typeof revealDominoClueForUnsolved === 'function') {
      dominoClue = revealDominoClueForUnsolved();
    }
  }

  // کمبو و امتیاز اضافه‌ی زنجیره (ضریب آبشار روی کمبو سوار می‌شود)؛
  // واژه‌ی خزانه امتیاز پایه می‌گیرد تا لغزش‌های شانسی زنجیره نسازند
  const combo = isTargetWord ? registerWordDiscovery() : 1;
  const comboBonus = combo >= 2 ? COMBO_STEP_BONUS * (combo - 1) : 0;

  const base = match.length >= 5 ? 260 : match.length === 4 ? 160 : 90;
  const cascadeMult = Math.max(1, cascadeDepth);   // ضریب پله‌ای آبشار
  const gained = Math.round(base * (isNewTarget ? 1.6 : 1) * Math.max(1, combo) * cascadeMult) + comboBonus;

  state.levelScore += gained;
  state.levelWords += 1;
  if (match.length >= 4) state.levelLongWords += 1;

  // Only bonus words fill the bank; a full bank waits for a manual claim.
  // The stage summary counts every bonus word found, even once the bank is full.
  const piggyBefore = state.piggyCount;
  if (!isTargetWord) {
    state.stageBonusWords.push(wordKey);
    storePiggyBonusWord();
    // واژه‌ی جایزه → لیگ هفتگی (js/weekly-league.js)
    if (typeof onLeagueBonusWord === 'function') onLeagueBonusWord(wordKey);
  }

  addDiscoveredWordPill(displayWord(match.word), gained);
  if (typeof notePlayerInteraction === 'function') notePlayerInteraction('match');

  return {
    gained,
    combo,
    isNewTarget,
    isTargetWord,
    dominoClue,
    piggyGain: state.piggyCount > piggyBefore,
    piggyCount: state.piggyCount
  };
}

// قفل کردن کاشی‌های واژه برای ضربه‌ی ۱ (هاله + پالس ملایم)
// واژه‌ی خزانه پرچم bonusMatch می‌گیرد تا هاله و درخشش زمردی-طلاییِ متمایز بگیرد.
function lockMatchCells(cells, isBonus) {
  const items = [];
  const seen = new Set();

  cells.forEach(cell => {
    const key = `${cell.r}.${cell.c}`;
    if (seen.has(key)) return;
    seen.add(key);

    const tile = state.grid[cell.r] && state.grid[cell.r][cell.c];
    if (!tile) return;
    tile.matched = true;
    tile.locked = true;   // رویه‌ی مرمرِ عاجی به رویه‌ی زرینِ درخشان گذار می‌کند
    tile.bonusMatch = !!isBonus;
    tile.bonusShimmer = 0;
    tile.flash = isBonus ? 0 : 0.18;
    tile.scale = 1;
    items.push({ cell, tile });
  });

  return items;
}

// ضربه ۱ — قفل و نمایش واژه: هاله‌ی طلایی-زمردی + نفس ۱.۰۶×
// واژه‌ی خزانه پالس زمردیِ نرم و روان (۶۵۰ms) با منحنی ease-out می‌گیرد تا
// بازیکن واژه را بخواند و لذت ببرد؛ تخته ۱۰۰٪ ثابت می‌ماند.
// (ساعت لنگرشده روی نخستین تیک rAF با گام سقف‌دار ۳۳٫۳ms: فریم ۱ هرگز
//  پس از امتیازدهی جلو نمی‌افتد و ضرب‌آهنگ پنجره‌ی آزمون‌شده حفظ می‌شود.)
function playMatchLock(cells, onDone, options) {
  const opts = options || {};
  const isBonus = !!opts.isBonus;
  const duration = isBonus ? BONUS_MATCH_LOCK_MS : MATCH_LOCK_MS;
  const items = lockMatchCells(cells, isBonus);
  pulseBoardCanvas(duration);
  wakeBoardLoop();

  const clock = createAnchoredClock();
  const paint = elapsed => {
    const p = Math.min(1, elapsed / duration);
    if (isBonus) {
      // پالس نرم ease-out: اوج سریع در ۳۲٪ سپس رهاسازی ملایم تا پایان مکث
      const attack = Math.min(1, p / 0.32);
      const release = Math.max(0, (p - 0.32) / 0.68);
      const pulse = (1 - Math.pow(1 - attack, 3)) * (1 - Math.pow(release, 2));
      const shimmer = 0.3 + 0.7 * pulse;
      items.forEach(item => {
        item.tile.scale = 1 + (BONUS_LOCK_PULSE_SCALE - 1) * pulse;
        item.tile.flash = 0;
        item.tile.bonusMatch = true;
        item.tile.bonusShimmer = shimmer;
      });
    } else {
      const breath = Math.sin(Math.PI * Math.min(1, p / 0.7));
      items.forEach(item => {
        item.tile.scale = 1 + (LOCK_PULSE_SCALE - 1) * breath;
        item.tile.flash = 0.18 + 0.3 * breath;
      });
    }
    wakeBoardLoop();
  };

  function step(now) {
    try {
      const elapsed = clock(now);
      paint(elapsed);
      if (elapsed < duration) {
        requestAnimationFrame(step);
        return;
      }
      if (isBonus) {
        items.forEach(item => {
          item.tile.scale = 1;
          item.tile.bonusShimmer = 0.3;
        });
      }
      onDone();
    } catch (err) {
      console.error('[چرخ‌واژه] خطای قفل واژه؛ بازگردانی جریان:', err);
      ensureBoardFilled();
      finishCascade();
    }
  }

  paint(0);
  requestAnimationFrame(step);
}

// ضربه ۲ — پالس/درخشش روی کاشی‌های واژه‌ی خزانه بدون حذف یا جابه‌جایی
// (قاعده‌ی «خزانه‌ی ایزوله»: واژه‌ی خزانه کاشی‌ها را حذف نمی‌کند و باعث گرانش نمی‌شود)
const SPARK_EMERALD_BONUS = ['52, 211, 153', '167, 243, 208'];
function pulseMatchedCells(cells, onDone) {
  const items = [];
  cells.forEach(cell => {
    const tile = state.grid[cell.r] && state.grid[cell.r][cell.c];
    if (!tile || items.some(item => item.tile === tile)) return;
    tile.matched = true;
    tile.locked = false;   // از این لحظه درخشش طلاییِ پالس نمایان می‌شود
    items.push({ cell, tile });
  });

  state.mode = 'POPPING';
  // پالس کاشی‌ها به‌تنهایی راهنمای پولی را لغو نمی‌کند؛ تصمیم نگه‌داری/پاک‌سازی
  // بر اساس هدف/خزانه در playMatchSequence و بازمحاسبه‌ی رایگان در finishCascade است.
  lockBoardInput();
  wakeBoardLoop();

  if (!items.length) {
    if (onDone) onDone();
    return;
  }

  const clock = createAnchoredClock();
  const paint = elapsed => {
    const p = Math.min(1, elapsed / SHATTER_MS);
    const swell = Math.sin(Math.PI * p);
    items.forEach(item => {
      item.tile.flash = 0.45 + 0.55 * swell;
      if (item.tile.bonusMatch) item.tile.bonusShimmer = 0.3 + 0.7 * swell;
    });
    wakeBoardLoop();
  };

  function step(now) {
    try {
      const elapsed = clock(now);
      paint(elapsed);
      if (elapsed < SHATTER_MS) {
        requestAnimationFrame(step);
        return;
      }

      const L = getBoardLayout();
      items.forEach(item => {
        const center = boardToViewport(
          L.x + item.cell.c * L.pitch + L.tile / 2,
          L.y + item.cell.r * L.pitch + L.tile / 2
        );
        if (item.tile.bonusMatch) {
          // واژه‌ی خزانه: جرقه‌ی زمردی روی همان کاشی (کاشی حذف نمی‌شود)
          fxSparks(center.x, center.y, 7, 0.58, SPARK_EMERALD_BONUS);
        } else {
          fxSparks(center.x, center.y, 7, 0.62);           // جرقه‌ی طلایی
        }
        item.tile.matched = false;
        item.tile.locked = false;
        item.tile.bonusMatch = false;
        item.tile.bonusShimmer = 0;
        item.tile.flash = 0;
        item.tile.scale = 1;
        item.tile.foundPulse = 1;   // درخشش طلاییِ نرم که آرام محو می‌شود؛ کاشی سرِ جایش می‌ماند
      });

      if (onDone) onDone();
    } catch (err) {
      console.error('[چرخ‌واژه] خطای پالس کاشی‌ها؛ بازگردانی جریان:', err);
      items.forEach(item => {
        item.tile.matched = false;
        item.tile.locked = false;
        item.tile.flash = 0;
        item.tile.scale = 1;
      });
      finishCascade();
    }
  }

  paint(0);
  requestAnimationFrame(step);
}

// اعلان واکنش زنجیره‌ای خودکار پس از سقوط کاشی‌ها
// (تک‌اسلات: اعلان آبشار در شکافِ بازِ میان لوح هدف و لبه‌ی بالای تخته می‌نشیند؛
//  هرگز روی کاشی‌های سنگی نمی‌افتد و روبان ستایش هدف جای دیگری است)
function announceCascade(depth) {
  const text = depth > 1 ? `آبشار! ×${toPersianNum(depth)}` : 'آبشار کلمات!';
  if (typeof showPraiseCallout === 'function') showPraiseCallout(text);
  SFX.chainChime(depth);
  fxBoardShake(2 + Math.min(depth, 3), 170);
}

/********************************************************************
 * ۷.۲ب — ستایش واژه‌های هدف (فقط واژه‌های معمای مرحله)
 *  این سامانه فقط با goalWords کار می‌کند: واژه‌ی خزانه هرگز به آن
 *  نمی‌رسد و هیچ روبان یا متنی نمی‌گیرد.
 *
 *  دو طبقه‌ی لحن، هر کدام با کیسه‌ی درهم‌شده‌ی خودش:
 *    · quick  (۳–۴ حرفی): تیزبینی و هوش سریع
 *    · genius (۵+ حرفی یا زنجیره‌ی پیاپی واژه‌های هدف): هیجان مغز متفکر
 *  کیسه تا خالی نشود هیچ عبارتی تکرار نمی‌شود و آغاز کیسه‌ی تازه هم
 *  هرگز همان عبارتِ قبلی نیست ⇒ هیچ ستایشی دو بار پشت‌سرهم نمی‌آید.
 ********************************************************************/
const TARGET_PRAISE_POOLS = {
  quick: [
    'ایول بهت!',
    'حلالت!',
    'دمت گرم!',
    'چه تیزبینی!',
    'عجب چشمی داری!',
    'باریکلا!',
    'خوشم اومد!'
  ],
  genius: [
    'بنازم به این هوش!',
    'مغزِ متفکر!',
    'هیچ‌چی از چشمت درنمیره!',
    'ترکوندی که!',
    'کارِت درسته!',
    'رو دست نداری!',
    'محشری!'
  ]
};

const targetPraiseBag = { quick: [], genius: [] };
const targetPraiseLast = { quick: '', genius: '' };
let targetWordStreak = 0;

// درهم‌کردن فیشر–یزس یک طبقه؛ نخستین عبارتِ کیسه‌ی تازه با عبارت قبلی عوض می‌شود
function refillTargetPraiseBag(tier) {
  const pool = TARGET_PRAISE_POOLS[tier].slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  const last = pool.length - 1;
  if (last > 0 && pool[last] === targetPraiseLast[tier]) {
    pool[last] = pool[0];
    pool[0] = targetPraiseLast[tier];
  }
  targetPraiseBag[tier] = pool;
}

function drawTargetPraise(tier) {
  if (!targetPraiseBag[tier].length) refillTargetPraiseBag(tier);
  let phrase = targetPraiseBag[tier].pop();
  if (phrase === targetPraiseLast[tier] && targetPraiseBag[tier].length) {
    phrase = targetPraiseBag[tier].pop();
  }
  targetPraiseLast[tier] = phrase;
  return phrase;
}

// یک واژه‌ی هدف حل شد: زنجیره بالا می‌رود و عبارت مناسب همان لحظه انتخاب می‌شود
function registerTargetWordSolved(word) {
  targetWordStreak += 1;
  const length = normalizeWord(String(word || '')).length;
  const tier = (length >= 5 || targetWordStreak >= 2) ? 'genius' : 'quick';
  return drawTargetPraise(tier);
}

// واژه‌ی غیرهدف (خزانه): زنجیره‌ی پیاپی می‌شکند، اما هیچ ستایشی ساخته نمی‌شود
function registerNonTargetWord() {
  targetWordStreak = 0;
}

// بارگذاری مرحله‌ی تازه: زنجیره و کیسه‌ها کاملاً از نو
function resetTargetPraiseState() {
  targetWordStreak = 0;
  targetPraiseBag.quick.length = 0;
  targetPraiseBag.genius.length = 0;
  targetPraiseLast.quick = '';
  targetPraiseLast.genius = '';
}

// صدای لایه‌ی انفجار هدف: «پاپ» تیز + «شایمر» طلایی روی بافت صوتی موجود SFX.
// js/audio.js دست‌نخورده می‌ماند؛ بافت صوتی فقط از SFX.context() خوانده می‌شود
// (هرگز AudioContext تازه ساخته نمی‌شود) و به state.soundOn و sound.enabled احترام کامل دارد.
function playTargetBurstAudio(combo) {
  try {
    if (!state || state.soundOn !== true) return;
    if (typeof sound !== 'undefined' && sound && sound.enabled === false) return;
    if (typeof SFX === 'undefined' || !SFX || typeof SFX.context !== 'function') return;
    const c = SFX.context();
    if (!c || c.state === 'closed' || typeof c.createOscillator !== 'function' ||
        typeof c.createGain !== 'function') return;
    const now = c.currentTime;
    if (!Number.isFinite(now)) return;

    // ضربه‌ی پاپ کوتاه و گرم
    const popOsc = c.createOscillator();
    const popGain = c.createGain();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(680, now);
    popOsc.frequency.exponentialRampToValueAtTime(165, now + 0.07);
    popGain.gain.setValueAtTime(0.001, now);
    popGain.gain.exponentialRampToValueAtTime(0.22, now + 0.005);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    popOsc.connect(popGain);
    popGain.connect(c.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.095);

    // شایمر بلورین صعودی (با ارتفاع کمی وابسته به کمبو)
    const semis = Math.min(Math.max(Number(combo) || 1, 1) - 1, 7);
    const mult = Math.pow(2, semis / 12);
    [1318.51, 1975.53, 2637.02].forEach((freq, i) => {
      const t0 = now + 0.018 + i * 0.024;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * mult, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.075 - i * 0.018, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  } catch (err) {
    // هر محدودیت Web Audio در WebView هرگز جریان بازی را متوقف نمی‌کند
  }
}

function safeRaf(callback) {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(callback);
    return true;
  }
  return false;
}

function safeWakeBoard() {
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();
}

function prefersCalmMotion() {
  return typeof prefersReducedMotion === 'function' && prefersReducedMotion();
}

/* ── ساعت لنگرشده روی نخستین تیک rAF ──────────────────────────────────────
 * تایمر انیمیشن‌های POPPING/FALLING با performance.now() پیش از نخستین فریم
 * شروع نمی‌شود؛ اولین تیک rAF لحظه‌ی صفر را می‌نشاند (پس از امتیازدهی/چیدمان
 * فریم ۱ هرگز جلو نمی‌افتد) و هر گام به ۳۳٫۳ms سقف می‌خورد تا hiccup سیستم‌عامل
 * پرش ناگهانی نسازد. */
function createAnchoredClock() {
  let started = false;
  let last = 0;
  let elapsed = 0;
  return function tick(now) {
    const stamp = Number.isFinite(now) ? now : performance.now();
    if (!started) {
      started = true;
      last = stamp;
      elapsed = 0;
      return 0;
    }
    const dt = Math.min(33.3, Math.max(0, stamp - last));
    elapsed += dt;
    last = stamp;
    return elapsed;
  };
}

// بخش واژه‌های خزانه (فقط وقتی هیچ واژه‌ی هدفی در این لغزش پیدا نشده باشد):
// هاله‌ی زمردی، پالس درجا و پرواز ذرات به صندوقچه — صفر حذف، صفر گرانش.
function playBonusOnlySequence(entries, depth) {
  let index = 0;
  function playNext() {
    if (index >= entries.length) {
      finishCascade();
      return;
    }
    const entry = entries[index];
    const stack = index;
    index += 1;
    const { match, info } = entry;
    if (!matchStillOnBoard(match)) {
      playNext();
      return;
    }

    state.mode = 'POPPING';
    lockBoardInput();
    if (typeof showWordShowcase === 'function') {
      showWordShowcase(displayWord(match.word), info, match);
    }

    playMatchLock(match.cells, () => {
      celebrateWord(match, {
        gained: info.gained,
        combo: info.combo,
        isNewTarget: false,
        isTargetWord: false,
        piggyGain: info.piggyGain,
        piggyTicket: info.piggyTicket,
        bonusPillActive: info.bonusPillActive,
        stack,
        shatter: false,
        cascade: depth,
        multiplier: Math.max(1, depth)
      });
      triggerHaptic('light');
      registerNonTargetWord();
      pulseMatchedCells(match.cells, playNext);
    }, { isBonus: true });
  }
  playNext();
}

// نمایش انفجار باشکوه واژه‌ی هدفِ پایانی: پاپ زرین + گوی‌ها به خانه‌های هدف،
// سپس مستقیم به جریان پیروزی (بدون گرانش و بدون پر کردن تخته‌ی تمام‌شده).
function playFinalTargetCelebration(entries, depth, done) {
  const reduced = prefersCalmMotion();
  const items = [];
  const seenTiles = new Set();
  entries.forEach(entry => {
    lockMatchCells(entry.match.cells, false).forEach(locked => {
      if (!seenTiles.has(locked.tile)) {
        seenTiles.add(locked.tile);
        items.push(locked);
      }
    });
  });

  // جلوه‌های جشن (حلقه/جرقه/گوی/چایم) در ضربه ۱ب پرتاب می‌شوند تا واژه‌ی پایانی
  // نخست با هاله‌ی زرین و موج RTL خوانده شود، بعد بشکفد و به پیروزی برود.
  let fxLaunched = false;
  const launchBurstFx = () => {
    if (fxLaunched) return;
    fxLaunched = true;
    entries.forEach((entry, stack) => {
      const { match, info } = entry;
      celebrateWord(match, {
        gained: info.gained,
        combo: info.combo,
        isNewTarget: info.isNewTarget,
        isTargetWord: true,
        piggyGain: false,
        piggyTicket: null,
        stack,
        shatter: false,
        explode: true,
        finalBurst: true,
        cascade: depth,
        multiplier: Math.max(1, depth)
      });
      match.cells.forEach(cell => {
        const tile = state.grid[cell.r] && state.grid[cell.r][cell.c];
        if (tile) { tile.locked = false; tile.matched = true; }
      });
      if (info.isNewTarget && typeof SFX !== 'undefined' && SFX && typeof SFX.targetChime === 'function') {
        SFX.targetChime(info.combo, stack * 0.05);
      }
    });
    playTargetBurstAudio(1);
    triggerHaptic('success');
  };

  state.mode = 'POPPING';
  lockBoardInput();

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    items.forEach(item => {
      item.tile.matched = false;
      item.tile.locked = false;
      item.tile.flash = 0;
      item.tile.scale = 1;
      item.tile.scaleY = 1;
      item.tile.alpha = 1;
      item.tile.yOffset = 0;
      item.tile.foundPulse = 0;
    });
    done();
  };
  if (typeof requestAnimationFrame !== 'function') {
    launchBurstFx();
    finish();
    return;
  }

  // ترتیب خوانش راست‌به‌چپ (ردیف بالا→پایین، ستون راست→چپ) برای موج ۱الف
  const waveOrder = items.slice().sort((a, b) => (a.cell.r - b.cell.r) || (b.cell.c - a.cell.c));
  const waveStep = waveOrder.length > 1
    ? Math.min(TARGET_ANTICIPATION_STEP_MS,
        Math.floor((TARGET_ANTICIPATION_MS - TARGET_ANTICIPATION_LIFT_MS) / (waveOrder.length - 1)))
    : TARGET_ANTICIPATION_STEP_MS;
  const burstTiles = waveOrder.map((item, k) => ({ tile: item.tile, delayMs: k * waveStep }));
  const burstMs = reduced ? TARGET_CALM_BURST_MS : TARGET_BURST_MS;
  const clock = createAnchoredClock();

  const paintBurst = elapsed => {
    const p = Math.min(1, elapsed / burstMs);
    if (reduced) {
      // کاهش حرکت: پاپ کوتاه و ترد بدون موج/لرزش (~۱۴۰ms)
      launchBurstFx();
      const scale = p < 0.4 ? 1 + 0.12 * (p / 0.4) : Math.max(0, 1.12 * (1 - (p - 0.4) / 0.6));
      const alpha = p < 0.4 ? 1 : 1 - (p - 0.4) / 0.6;
      items.forEach(item => {
        item.tile.scale = scale;
        item.tile.scaleY = scale;
        item.tile.alpha = alpha;
        item.tile.flash = 0.4 * Math.sin(Math.PI * p);
      });
    } else if (elapsed < TARGET_ANTICIPATION_MS) {
      // ضربه ۱الف — نمایش زرین با موج راست‌به‌چپ (۱.۰ → ۱.۱۶ در ۱۸۰ms، سپس مکث اوج)
      burstTiles.forEach(({ tile, delayMs }) => {
        const local = (elapsed - delayMs) / TARGET_ANTICIPATION_LIFT_MS;
        const lift = local <= 0 ? 0 : targetEaseOutCubic(Math.min(1, local));
        tile.scale = 1 + (TARGET_ANTICIPATION_SCALE - 1) * lift;
        tile.scaleY = tile.scale;
        tile.flash = 0.18 + 0.34 * lift;
      });
    } else {
      // ضربه ۱ب — swell تا ۱.۲۶ و pop-dissolve روان، سپس گذار تمیز به پیروزی
      launchBurstFx();
      const q = Math.min(1, (elapsed - TARGET_ANTICIPATION_MS) / (TARGET_BURST_MS - TARGET_ANTICIPATION_MS));
      let scale;
      let alpha;
      if (q < 0.32) {
        scale = TARGET_ANTICIPATION_SCALE + (TARGET_POP_MAX_SCALE - TARGET_ANTICIPATION_SCALE) * targetEaseOutCubic(q / 0.32);
        alpha = 1;
      } else {
        const dissolve = (q - 0.32) / 0.68;
        scale = Math.max(0, TARGET_POP_MAX_SCALE * (1 - dissolve * dissolve));
        alpha = 1 - dissolve * dissolve;
      }
      items.forEach(item => {
        item.tile.scale = scale;
        item.tile.scaleY = scale;
        item.tile.alpha = alpha;
        item.tile.flash = 0.52 + 0.4 * Math.sin(Math.PI * Math.min(1, q * 1.15));
      });
    }
    safeWakeBoard();
  };

  function step(now) {
    try {
      const elapsed = clock(now);
      paintBurst(elapsed);
      if (elapsed < burstMs) {
        requestAnimationFrame(step);
      } else {
        finish();
      }
    } catch (err) {
      console.error('[چرخ‌واژه] خطای جشن هدف پایانی؛ ادامه به پیروزی:', err);
      finish();
    }
  }
  paintBurst(0);
  requestAnimationFrame(step);
}

// چرخه‌ی اصلی تشخیص واژه‌ها پس از لغزش:
//  • فقط واژه‌ی خزانه ⇒ درجا زمردی بدرخشد و به خزانه برسد، تخته ۱۰۰٪ ثابت بماند.
//  • واژه‌ی هدف ⇒ انفجار کاشی‌های هدف + گرانش واقعی ستونی + بازگشت همان حروف به بالا
//    (چندمجموعه‌ی حروف ۱۰۰٪ حفظ می‌شود و هیچ حرف جدیدی وارد تخته نمی‌شود)؛
//    واژه‌های خزانه‌ی هم‌موج هم پاداش و پرواز به صندوقچه می‌گیرند.
//  • واژه‌ی هدفِ آخرین مرحله ⇒ جشن انفجاری و مستقیم به جریان پیروزی (بدون refill).
function playMatchSequence(matches, depth) {
  const list = (Array.isArray(matches) ? matches : []).slice();
  const entries = [];
  let hasTarget = false;

  // پاداش‌دهی همگام و قطعی پیش از شروع انیمیشن‌ها (foundTargets فوراً معتبر است)
  for (let i = 0; i < list.length; i++) {
    const match = list[i];
    if (!match || !matchStillOnBoard(match)) continue;
    const info = scoreMatch(match, depth);
    if (!info) continue;
    const entry = { match, info };
    if (info.isTargetWord) {
      hasTarget = true;
    } else {
      if (typeof reservePiggyFlight === 'function') info.piggyTicket = reservePiggyFlight(info);
    }
    entries.push(entry);
  }

  if (!entries.length) {
    finishCascade();
    return;
  }

  state.mode = 'POPPING';
  if (hasTarget) {
    clearActiveHint();
  } else if (state.hint) {
    state.hint.needsRecompute = true;
  }
  lockBoardInput();

  const targetEntries = entries.filter(entry => entry.info.isTargetWord);
  const bonusEntries = entries.filter(entry => !entry.info.isTargetWord);

  if (!hasTarget) {
    try { updateHUD(); } catch (err) {}
    try { saveProgress(); } catch (err) {}
    playBonusOnlySequence(bonusEntries, depth);
    return;
  }

  try { updateHUD(); } catch (err) {}
  try { saveProgress(); } catch (err) {}

  const isFinal = (typeof allTargetsFound === 'function')
    ? allTargetsFound()
    : (state.targetWords.length > 0 && state.foundTargets.size >= state.targetWords.length);

  if (isFinal) {
    playFinalTargetCelebration(targetEntries, depth, () => finishCascade());
    return;
  }

  // ── واژه‌ی هدفِ غیرنهایی: ضربه ۱الف (anticipation زرین ۲۵۰ms) → ضربه ۱ب (پاپ نرم ۲۱۰ms)
  //    → ضربه ۲ (گرانش وزنی + پر شدن موجی ۵۸۰ms) ──
  const clearedCoordMap = new Map();
  targetEntries.forEach(entry => {
    entry.match.cells.forEach(cell => {
      clearedCoordMap.set(`${cell.r}.${cell.c}`, { r: cell.r, c: cell.c });
    });
  });
  const clearedCoords = Array.from(clearedCoordMap.values()).sort((a, b) => (a.r - b.r) || (a.c - b.c));
  const justFoundWords = Array.from(new Set(targetEntries.map(entry => entry.match.word)));
  const reduced = prefersCalmMotion();

  // جشن انفجاری واژه‌های هدف در «ضربه ۱ب» پرتاب می‌شود تا بازیکن نخست واژه‌ی
  // درخشان را بخواند و لذت ببرد؛ مسیر همگام/بدون rAF همان لحظه اجرا می‌کند.
  let burstFxLaunched = false;
  const launchBurstFx = () => {
    if (burstFxLaunched) return;
    burstFxLaunched = true;
    try {
      targetEntries.forEach((entry, stack) => {
        celebrateWord(entry.match, {
          gained: entry.info.gained,
          combo: entry.info.combo,
          isNewTarget: entry.info.isNewTarget,
          isTargetWord: true,
          piggyGain: false,
          piggyTicket: null,
          stack,
          shatter: false,
          explode: true,
          cascade: depth,
          multiplier: Math.max(1, depth)
        });
        if (entry.info.isNewTarget && typeof SFX !== 'undefined' && SFX && typeof SFX.targetChime === 'function') {
          SFX.targetChime(entry.info.combo, stack * 0.04);
        }
      });
      // جشن واژه‌های خزانه‌ی هم‌موج: پرواز ذرات به سمت خزانه (کاشی‌هایشان حذف نشده‌اند)
      bonusEntries.forEach((entry, stack) => {
        if (typeof showWordShowcase === 'function') showWordShowcase(displayWord(entry.match.word), entry.info, entry.match);
        celebrateWord(entry.match, {
          gained: entry.info.gained,
          combo: entry.info.combo,
          isNewTarget: false,
          isTargetWord: false,
          piggyGain: entry.info.piggyGain,
          piggyTicket: entry.info.piggyTicket,
          stack: targetEntries.length + stack,
          shatter: false,
          popWave: false,
          cascade: depth,
          multiplier: Math.max(1, depth)
        });
      });
    } catch (err) {
      console.error('[چرخ‌واژه] خطای افکت انفجار هدف (ادامه منطق):', err);
    }

    playTargetBurstAudio(targetEntries[0] ? targetEntries[0].info.combo : 1);
    triggerHaptic('success');
  };

  // ترتیب خوانش راست‌به‌چپ برای موج درخشش ضربه ۱الف (ردیف‌ها بالا→پایین،
  // ستون‌ها راست→چپ). ترتیب clearedCoords برای منطق گرانش دست‌نخورده می‌ماند.
  const waveOrder = clearedCoords.slice().sort((a, b) => (a.r - b.r) || (b.c - a.c));
  const waveStep = waveOrder.length > 1
    ? Math.min(TARGET_ANTICIPATION_STEP_MS,
        Math.floor((TARGET_ANTICIPATION_MS - TARGET_ANTICIPATION_LIFT_MS) / (waveOrder.length - 1)))
    : TARGET_ANTICIPATION_STEP_MS;

  // کاشی‌های هدف از همان ابتدا هاله‌ی زرین می‌گیرند و با موج RTL بالا می‌کشند
  const burstTiles = [];
  waveOrder.forEach((coord, waveIndex) => {
    const tile = state.grid[coord.r] && state.grid[coord.r][coord.c];
    if (!tile) return;
    tile.matched = true;
    tile.locked = true;
    tile.bonusMatch = false;
    tile.bonusShimmer = 0;
    tile.flash = 0.18;
    tile.scale = 1;
    tile.scaleY = 1;
    tile.alpha = 1;
    burstTiles.push({ tile, delayMs: waveIndex * waveStep });
  });

  let burstEnded = false;
  const beginDrop = () => {
    if (burstEnded) return;
    burstEnded = true;
    launchBurstFx();
    burstTiles.forEach(({ tile }) => {
      tile.matched = false;
      tile.locked = false;
      tile.flash = 0;
      tile.scale = 1;
      tile.scaleY = 1;
      tile.alpha = 1;
    });
    runTargetGravityPhase(clearedCoords, justFoundWords);
  };

  if (typeof requestAnimationFrame !== 'function') {
    beginDrop();
    return;
  }

  const burstMs = reduced ? TARGET_CALM_BURST_MS : TARGET_BURST_MS;
  const clock = createAnchoredClock();
  const paintBurst = elapsed => {
    const p = Math.min(1, elapsed / burstMs);
    if (reduced) {
      // کاهش حرکت: پاپ کوتاه و ترد بدون موج/لرزش (~۱۴۰ms)
      launchBurstFx();
      const scale = p < 0.4 ? 1 + 0.12 * (p / 0.4) : Math.max(0, 1.12 * (1 - (p - 0.4) / 0.6));
      const alpha = p < 0.4 ? 1 : 1 - (p - 0.4) / 0.6;
      burstTiles.forEach(({ tile }) => {
        tile.scale = scale;
        tile.scaleY = scale;
        tile.alpha = alpha;
        tile.flash = 0.4 * Math.sin(Math.PI * p);
      });
    } else if (elapsed < TARGET_ANTICIPATION_MS) {
      // ضربه ۱الف — نمایش زرین: هاله‌ی گرم + lift/swell نرم (۱.۰ → ۱.۱۶ در ۱۸۰ms،
      // easeOutCubic) با موج ترتیبی راست‌به‌چپ (۴۵–۵۰ms هر حرف) و مکث کوتاه اوج
      // پیش از پاپ تا چشم واژه را بخواند.
      burstTiles.forEach(({ tile, delayMs }) => {
        const local = (elapsed - delayMs) / TARGET_ANTICIPATION_LIFT_MS;
        const lift = local <= 0 ? 0 : targetEaseOutCubic(Math.min(1, local));
        tile.scale = 1 + (TARGET_ANTICIPATION_SCALE - 1) * lift;
        tile.scaleY = tile.scale;
        tile.flash = 0.18 + 0.34 * lift;
      });
    } else {
      // ضربه ۱ب — swell نرم تا ۱.۲۶ سپس pop-dissolve روان (scale → 0، محو آلفا)
      launchBurstFx();
      const q = Math.min(1, (elapsed - TARGET_ANTICIPATION_MS) / (TARGET_BURST_MS - TARGET_ANTICIPATION_MS));
      let scale;
      let alpha;
      if (q < 0.32) {
        scale = TARGET_ANTICIPATION_SCALE + (TARGET_POP_MAX_SCALE - TARGET_ANTICIPATION_SCALE) * targetEaseOutCubic(q / 0.32);
        alpha = 1;
      } else {
        const dissolve = (q - 0.32) / 0.68;
        scale = Math.max(0, TARGET_POP_MAX_SCALE * (1 - dissolve * dissolve));
        alpha = 1 - dissolve * dissolve;
      }
      burstTiles.forEach(({ tile }) => {
        tile.scale = scale;
        tile.scaleY = scale;
        tile.alpha = alpha;
        tile.flash = 0.52 + 0.4 * Math.sin(Math.PI * Math.min(1, q * 1.15));
      });
    }
    safeWakeBoard();
  };

  function stepBurst(now) {
    try {
      const elapsed = clock(now);
      paintBurst(elapsed);
      if (elapsed < burstMs) {
        requestAnimationFrame(stepBurst);
      } else {
        beginDrop();
      }
    } catch (err) {
      console.error('[چرخ‌واژه] خطای انیمیشن انفجار هدف؛ اجرای مستقیم گرانش:', err);
      beginDrop();
    }
  }
  paintBurst(0);
  requestAnimationFrame(stepBurst);
}

// فاز ۲ — گرانش ستونی و بازگشت همان حروف به خانه‌های بالایی + انیمیشن فرود
function runTargetGravityPhase(clearedCoords, justFoundWords) {
  let result = null;
  try {
    result = applyGravityAndRefill(null, {
      clearedCoords,
      foundWords: justFoundWords,
      checkHints: true
    });
  } catch (err) {
    console.error('[چرخ‌واژه] خطای منطق گرانش/پر کردن هم‌حرفی:', err);
    result = null;
  }

  if (!result || !Array.isArray(result.dropItems) || !result.dropItems.length ||
      typeof requestAnimationFrame !== 'function') {
    // منطق قبلاً همگام اعمال شده است؛ پرچم‌ها را پاک و جریان را می‌بندیم
    try { ensureBoardFilled(); } catch (err) {}
    finishCascade();
    return;
  }

  state.mode = 'FALLING';
  lockBoardInput();
  const items = result.dropItems;
  const tickMarks = result.landingTicks || [];
  const tickDone = tickMarks.map(() => false);
  // کاهش حرکت: سقوط کوتاه و ترد (۳۶۰ms) بدون stagger/squash/لرزش
  const calm = prefersCalmMotion();
  const envelopeMs = calm ? TARGET_CALM_DROP_MS : TARGET_GRAVITY_MS;
  const flightMs = calm ? TARGET_CALM_DROP_MS : TARGET_DROP_FLIGHT_MS;
  // سقف تأخیر موجی ستون‌ها تا آخرین کاشی هم داخل پوشش ۸۱۰ms بنشیند
  // (ستون‌های انتهایی به‌جای سرریز از پوشش، روی همین سقف می‌نشینند).
  const maxDropDelay = Math.max(0, envelopeMs - flightMs);
  // computeGravityAndRefill مهر زمانیِ فرود را با ۰٫۶۰ پرواز ساخته است؛ تأخیر خام
  // همان ستون را از آن بازمی‌گیریم و تیک چوبی را روی برخورد واقعی (نسبت
  // TARGET_DROP_LAND_RATIO = ۳۳۰/۵۲۰ms) می‌نشانیم تا با فرود هم‌زمان باشد.
  const rawTickDelay = mark => Math.max(0, mark.atMs - TARGET_DROP_FLIGHT_MS * 0.60);
  const clock = createAnchoredClock();
  let settled = false;

  const finalize = () => {
    if (settled) return;
    settled = true;
    finishCascade();
  };

  const paintDrop = elapsed => {
    const L = getBoardLayout();
    const pitch = (L && L.pitch) || 60;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const delay = calm ? 0 : Math.min(it.delayMs, maxDropDelay);
      const duration = calm ? TARGET_CALM_DROP_MS : it.durationMs;
      const local = (elapsed - delay) / duration;
      const tile = it.tile;
      if (local <= 0) {
        tile.yOffset = -it.startOffsetRows * pitch;
        tile.scale = 1;
        tile.scaleY = 1;
        // کاشی‌های بازگشتی تا پیش از شروع سقوطشان نامرئی می‌مانند (ورود از بالای تخته)
        tile.alpha = it.isReturning && !calm ? 0 : 1;
        continue;
      }
      if (local >= 1) {
        tile.yOffset = 0;
        tile.scale = 1;
        tile.scaleY = 1;
        tile.alpha = 1;
        continue;
      }
      if (calm) {
        const e = targetEaseOutCubic(local);
        tile.yOffset = -(1 - e) * it.startOffsetRows * pitch;
        tile.scale = 1;
        tile.scaleY = 1;
        tile.alpha = 1;
        continue;
      }
      const progress = gravitySettleCurve(local);
      tile.yOffset = -(1 - progress) * it.startOffsetRows * pitch;
      const squash = gravityLandingSquash(local);
      tile.scale = squash.scaleX;
      tile.scaleY = squash.scaleY;
      // محو ورودی کاشی‌های بازگشتی در ۴۰٪ نخست سقوطشان (alpha 0 → 1)
      tile.alpha = it.isReturning ? Math.min(1, local / 0.40) : 1;
    }

    // تیک‌های چوبیِ نشستن ستون‌ها دقیقاً هم‌زمان با برخورد واقعی هر ستون به کف
    for (let t = 0; t < tickMarks.length; t++) {
      const tickAt = calm
        ? TARGET_CALM_DROP_MS * TARGET_DROP_LAND_RATIO
        : Math.min(rawTickDelay(tickMarks[t]), maxDropDelay) + TARGET_DROP_FLIGHT_MS * TARGET_DROP_LAND_RATIO;
      if (!tickDone[t] && elapsed >= tickAt) {
        tickDone[t] = true;
        if (typeof SFX !== 'undefined' && SFX && typeof SFX.landTick === 'function') {
          SFX.landTick(tickMarks[t].step);
        }
      }
    }

    safeWakeBoard();
  };

  function stepDrop(now) {
    try {
      const elapsed = clock(now);
      paintDrop(elapsed);
      if (elapsed < envelopeMs) {
        requestAnimationFrame(stepDrop);
      } else {
        finalize();
      }
    } catch (err) {
      console.error('[چرخ‌واژه] خطای انیمیشن فرود کاشی‌ها؛ تسویه فوری:', err);
      finalize();
    }
  }

  // حالت آغازین پیش از نخستین فریم رندر (بدون شروع ساعت) تا هیچ کاشی‌ای پیش
  // از اولین تیک rAF در جای نهایی دیده نشود.
  paintDrop(0);
  requestAnimationFrame(stepDrop);
}

// یک چرخه‌ی اسکن: اسکن کامل تخته (همه‌ی ردیف‌ها و ستون‌ها)، و در صورت
// وجود واژه‌ی تازه، ضربه‌های ۱ تا ۳. پس از پر شدن کاشی‌های تازه، اسکن
// خودکار بعدی انجام نمی‌شود؛ لغزش آگاهانه‌ی بعدی بازیکن لازم است.
// depth >= 1 فقط برای گام‌های غیرفعال (آبشار پس از گرانش/پر شدن) است و در آن
// هیچ واژه‌ی خزانه‌ای پذیرفته نمی‌شود.
function runCascadeCycle(depth, slideContext) {
  state.cascadeDepth = depth;

  // همه‌ی خانه‌های واژه‌های هدف پر شد ⇒ مرحله همان لحظه بسته می‌شود
  if (allTargetsFound()) {
    finishCascade();
    return;
  }

  const passive = depth >= 1;
  const matches = collectNewMatches({
    passive,
    slide: passive ? null : (slideContext || null)
  });
  if (!matches.length) {
    finishCascade();
    return;
  }

  // سقف ایمنی سخت: زنجیره هرگز از این پله جلوتر نمی‌رود (بدون حلقه‌ی بی‌پایان).
  // واژه‌ی آماده روی تخته می‌ماند و با حرکت بعدی بازیکن دوباره اسکن می‌شود.
  if (depth > MAX_CASCADE_DEPTH + 2) {
    finishCascade();
    return;
  }

  // واژه‌ی تازه پس از سقوط کاشی‌ها شکل گرفته است ⇒ واکنش زنجیره‌ای خودکار
  if (depth >= 1) announceCascade(depth);

  playMatchSequence(matches, depth);
}

// اطمینان قطعی: هیچ خانه‌ی خالی (null) روی تخته‌ی نشسته باقی نمی‌ماند
function ensureBoardFilled() {
  if (!Array.isArray(state.grid) || !state.grid.length) return;
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  for (let r = 0; r < nRows; r++) {
    if (!Array.isArray(state.grid[r])) state.grid[r] = [];
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[r][c];
      if (tile && tile.letter) continue;
      const fresh = createTile(pickCleanFillerLetter(Math.random, [], []), r, c);
      fresh.yOffset = 0;
      fresh.dropFrom = 0;
      fresh.bounceAt = -1;
      fresh.scale = 1;
      fresh.matched = false;
      fresh.locked = false;
      fresh.flash = 0;
      state.grid[r][c] = fresh;
    }
  }
}

// پاک‌سازی قطعی پرچم‌های درخشش واژه‌ی خزانه روی همه‌ی کاشی‌ها
function clearBonusTileFlags() {
  if (!Array.isArray(state.grid)) return;
  for (let r = 0; r < state.grid.length; r++) {
    const row = state.grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const tile = row[c];
      if (!tile) continue;
      if (tile.bonusMatch) tile.bonusMatch = false;
      if (tile.bonusShimmer) tile.bonusShimmer = 0;
    }
  }
}

// پاک‌سازی قطعی پرچم‌های قفل/هاله/فلاش پس از پایان پالس واژه (کاشی‌ها می‌مانند)
function clearMatchedTileFlags() {
  if (!Array.isArray(state.grid)) return;
  for (let r = 0; r < state.grid.length; r++) {
    const row = state.grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const tile = row[c];
      if (!tile) continue;
      if (tile.matched) tile.matched = false;
      if (tile.locked) tile.locked = false;
      if (tile.flash) tile.flash = 0;
      if (tile.morph) tile.morph = 0;
      if (tile.yOffset) tile.yOffset = 0;
      if (tile.scale !== undefined && tile.scale !== 1) tile.scale = 1;
      if (tile.scaleY !== undefined && tile.scaleY !== 1) tile.scaleY = 1;
      if (tile.alpha !== undefined && tile.alpha !== 1) tile.alpha = 1;
    }
  }
}

// تخته به حالت پایدار رسید: ورودی فوراً آزاد می‌شود
function finishCascade() {
  ensureBoardFilled();
  clearMatchedTileFlags();
  clearBonusTileFlags();
  state.cascadeDepth = 0;
  state.mode = 'IDLE';
  unlockBoardInput();
  if (typeof syncTutorial === 'function') {
    try { syncTutorial(); } catch (err) {}
  }
  // تور ایمنی ضد بن‌بست: پس از هر نشستن (لغزش، آبشار، پر شدن)، اگر هیچ هدفِ
  // حل‌نشده‌ای از نظر حروف ساختنی نباشد، موج تازه همین‌جا کاشته می‌شود.
  try {
    ensureBoardSolvable({ source: 'settle' });
  } catch (err) {
    console.error('[چرخ‌واژه] تور ایمنی ضد بن‌بست ناموفق بود:', err);
  }
  try {
    updateHUD();
  } catch (err) {
    console.error('[چرخ‌واژه] به‌روزرسانی HUD ناموفق بود:', err);
  }
  try {
    saveProgress();
    if (lastRefillMode === 'gravity-scatter' && typeof flushProgress === 'function') flushProgress();
  } catch (err) {
    console.error('[چرخ‌واژه] ذخیره‌ی پیشرفت ناموفق بود:', err);
  }
  // Daily Challenge: sync the exact settled board / found words / move log
  // after every slide's cascade (refills included) before victory checks.
  if (typeof onDailyCascadeSettled === 'function') {
    try {
      onDailyCascadeSettled();
    } catch (err) {
      console.error('[چرخ‌واژه] همگام‌سازی چالش روزانه ناموفق بود:', err);
    }
  }
  try {
    recomputeActiveHintAfterSettle();
  } catch (err) {
    console.error('[چرخ‌واژه] بازمحاسبه‌ی رایگان راهنما ناموفق بود:', err);
  }
  try {
    checkLevelCompletion();
  } catch (err) {
    console.error('[چرخ‌واژه] بررسی پایان مرحله ناموفق بود:', err);
  }
  // اگر گوی طلاییِ واژه‌ی هدف به هر دلیلی نرسید، پیروزی مرحله هرگز
  // پشت صف انتظار گوی‌ها گیر نکند.
  if (typeof slotRevealQueue !== 'undefined' && slotRevealQueue > 0 &&
      typeof allTargetsFound === 'function' && allTargetsFound() &&
      state.mode === 'IDLE') {
    setTimeout(() => {
      if (state.mode === 'IDLE' && allTargetsFound()) {
        slotRevealQueue = 0;
        checkLevelCompletion();
      }
    }, 1500);
  }
}

function resolveBoardScan(isChain = false) {
  // Daily Challenge reuses the exact same Rubik word-finding scan, shatter,
  // gravity and solvable refill loop as the normal campaign.
  // هر لغزش کل تخته (همه‌ی ردیف‌ها و ستون‌ها) اسکن می‌شود، اما فقط روی
  // خانه‌هایی که همان لغزش واقعاً عوض کرده است.
  try {
    if (isChain) {
      lastSlideContext = null;
      runCascadeCycle(1, null);
    } else {
      const slide = lastSlideContext;
      lastSlideContext = null;
      runCascadeCycle(0, slide);
    }
  } catch (err) {
    console.error('[چرخ‌واژه] خطای اسکن تخته؛ بازگردانی جریان:', err);
    ensureBoardFilled();
    finishCascade();
  }
}


// ۷.۴ — سقوط گرانشی، پر شدن از بالا و تضمین حل‌پذیری پس از هر شکستن
//        کل ضربه‌ی ۳ در GRAVITY_MS جمع می‌شود: نخست کاشی‌های بازمانده با
//        شتاب ملایم می‌نشینند، سپس کاشی‌های تازه از بالای تخته می‌آیند.
const REFILL_STAGGER_MS = 6;                              // تأخیر هر ستون (راست‌به‌چپ)
const DROP_SURVIVOR_MS = Math.round(GRAVITY_MS * 0.45);    // سقوط کاشی‌های بازمانده
const DROP_NEW_DELAY_MS = Math.round(GRAVITY_MS * 0.39);   // شروع ورود کاشی‌های تازه
const DROP_NEW_MS = Math.round(GRAVITY_MS * 0.39);         // سقوط کاشی‌های تازه
const DROP_BOUNCE_MS = Math.round(GRAVITY_MS * 0.14);      // جهش میرای فرود
const DROP_BOUNCE_PX = 3;                                  // بیشینه‌ی جهش فرود (~۳ پیکسل)

// منحنی جهش میرا: یک جهش اصلی و یک جهش کوچک‌تر (فنر خاموش‌شونده)
function bounceCurve(p) {
  if (p < 0.62) return Math.sin(Math.PI * (p / 0.62));
  return 0.34 * Math.sin(Math.PI * ((p - 0.62) / 0.38));
}

function campaignRefillRng(baseCells, newSlots, attempt = 0) {
  return createRng(`${levelSeed(state.level, state.boardNonce)}:refill:${attempt}:${state.targetWords.join('|')}:${
    Array.from(state.foundTargets).sort().join('|')}:${cellsToLetterMatrix(baseCells).map(row => row.join('')).join('|')}:${
    newSlots.map(slot => `${slot.r}.${slot.c}`).sort().join('|')}`);
}

function cloneCells(cells) {
  return cells.map(row => row.map(cell => ({
    letter: cell.letter,
    isTarget: cell.isTarget
  })));
}

// پر کردن قطعی هر خانه‌ی خالیِ ماتریس برنامه با حرف پرکننده‌ی تمیز
function fillEmptyPlannedCells(cells, N, rand, goalWords) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : (Number(N) || 0);
  const context = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (cells[r] && cells[r][c] && cells[r][c].letter) context.push(cells[r][c].letter);
    }
  }
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (cells[r][c] && cells[r][c].letter) continue;
      const ch = pickCleanFillerLetter(rand, context, goalWords, { cells, r, c });
      context.push(ch);
      cells[r][c] = { letter: ch, isTarget: false };
    }
  }
  return cells;
}

// آیا واژه با همان منطق تشخیص بازی (همه‌ی زیررشته‌های معتبر، راست‌به‌چپ)
// در این ردیف دیده می‌شود؟
function rowHasDetectableWord(rowCells, word) {
  const lineCells = [];
  for (let c = rowCells.length - 1; c >= 0; c--) {
    lineCells.push({ r: 0, c, letter: rowCells[c].letter });
  }
  return findWordsInLine(lineCells).some(match => match.word === word);
}

// تعداد لغزش‌های برهم‌زدنِ وارون‌پذیر هنگام بازکاشت واژه‌های هدف (فقط کمپین):
// Daily always keeps its deterministic 1-shift path.
// Campaign: 1 through L35 (all 3×3, all 3×4, early 4×4), 1 on the velvet
// shape intros (L51–52, L76–77), and 2 everywhere else — never 3.
function refillScrambleShiftCount(levelNum, isDaily) {
  const daily = isDaily != null
    ? !!isDaily
    : (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive());
  if (daily) return 1;
  const raw = levelNum != null ? Number(levelNum) : Number(state.level);
  const lv = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1;
  if (lv <= 35) return 1;
  if (lv === 51 || lv === 52 || lv === 76 || lv === 77) return 1;
  return 2;
}

let lastRefillScrambleMoves = [];

// ساخت دنباله‌ای از لغزش‌های حلقوی متناوب (COL ← ROW ← COL ...) برای پنهان‌سازی
// واژه‌های کاشته‌شده روی تخته‌ی rows×cols:
//   · لغزش ردیف (ROW): شاخص در 0..rows-1 و گام در 1..cols-1 (پیچش modulo cols)
//   · لغزش ستون (COL): شاخص در 0..cols-1 و گام در 1..rows-1 (پیچش modulo rows)
// context اختیاری: { rowWords, plantedKeys, mapCoordThrough, rows, cols }.
function buildScrambleMoves(count, rng, context) {
  const ctx = context || {};
  const nRows = Math.max(1, Math.floor(ctx.rows || ctx.nRows || getBoardRows()));
  const nCols = Math.max(1, Math.floor(ctx.cols || ctx.nCols || getBoardCols()));
  const random = typeof rng === 'function' ? rng : Math.random;
  const plantedKeys = ctx.plantedKeys instanceof Set
    ? ctx.plantedKeys
    : new Set(Array.isArray(ctx.plantedKeys) ? ctx.plantedKeys : []);
  const rowWords = ctx.rowWords instanceof Map ? ctx.rowWords : null;
  const mapCoordThrough = typeof ctx.mapCoordThrough === 'function'
    ? ctx.mapCoordThrough
    : (r, c, moves) => {
        for (const move of moves) {
          if (move.axis === 'ROW' && r === move.index) c = (c + move.steps) % nCols;
          else if (move.axis === 'COL' && c === move.index) r = (r + move.steps) % nRows;
        }
        return { r, c };
      };

  const moves = [];
  const plantedRows = rowWords
    ? Array.from(rowWords.keys())
    : Array.from(new Set(Array.from(plantedKeys, key => Number(String(key).split('.')[0]))));
  if (!plantedRows.length) return moves;

  for (let i = 0; i < count; i++) {
    const axis = i % 2 === 0 ? 'COL' : 'ROW';
    let index;
    if (axis === 'ROW') {
      index = plantedRows[Math.floor(random() * plantedRows.length)];
    } else {
      const coverage = Array.from({ length: nCols }, () => new Set());
      plantedKeys.forEach(key => {
        const parts = String(key).split('.');
        const r = Number(parts[0]);
        const c = Number(parts[1]);
        const pos = mapCoordThrough(r, c, moves);
        if (pos.c >= 0 && pos.c < nCols) coverage[pos.c].add(r);
      });
      const best = Math.max(...coverage.map(rows => rows.size));
      const columns = coverage.map((rows, c) => rows.size === best ? c : -1)
        .filter(c => c >= 0);
      index = columns[Math.floor(random() * columns.length)];
    }
    const lineLen = axis === 'ROW' ? nCols : nRows;
    if (lineLen <= 1) continue;
    const net = moves.reduce((sum, m) =>
      m.axis === axis && m.index === index ? sum + m.steps : sum, 0) % lineLen;
    const steps = Array.from({ length: lineLen - 1 }, (_, k) => k + 1)
      .filter(k => (net + k) % lineLen !== 0);
    if (!steps.length) continue;
    moves.push({ axis, index, steps: steps[Math.floor(random() * steps.length)] });
  }
  return moves;
}

// کاشت واژه‌های هدفِ باقی‌مانده روی خانه‌های تازه + وارون‌سازی لغزش‌های حل‌پذیر.
// نتیجه: هر واژه‌ی حل‌نشده با دنباله‌ی وارونِ همان لغزش‌ها ساخته می‌شود،
// روی تخته‌ی نشست‌شده هیچ واژه‌ی هدفی از پیش آماده نیست و بازیکن هرگز به بن‌بست
// نمی‌رسد.
function planSolvableRefill(baseCells, newSlots, quiet, layoutAttempt = 0) {
  // Daily Challenge: deterministic refill stream seeded by date + move count,
  // so every player gets the exact same board after the same slides.
  const refillRand = typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()
    ? dailyRefillRand : createRng(`${levelSeed(state.level, state.boardNonce)}:layout:${layoutAttempt}:${
      state.targetWords.join('|')}:${Array.from(state.foundTargets).sort().join('|')}:${
      cellsToLetterMatrix(baseCells).map(row => row.join('')).join('|')}:${newSlots.map(slot => `${slot.r}.${slot.c}`).sort().join('|')}`);
  const nRows = (Array.isArray(baseCells) && baseCells.length) || getBoardRows();
  const nCols = (nRows && baseCells[0] && baseCells[0].length) || getBoardCols();
  const daily = typeof isDailyGoldenActive === 'function' && isDailyGoldenActive();
  const capped = nRows * nCols >= LETTER_CAP_MIN_CELLS;
  const cells = cloneCells(baseCells);
  const newKeys = new Set(newSlots.map(slot => `${slot.r}.${slot.c}`));
  const remaining = state.targetWords.filter(word => !state.foundTargets.has(word));
  const plantedKeys = new Set();
  const rowWords = new Map();      // شماره‌ی ردیف ← واژه‌های کاشته‌شده در آن
  const plantedByRow = new Map();  // شماره‌ی ردیف ← ستون‌های حروف کاشته‌شده (پیش از لغزش)

  // حروف کل تخته به‌جز یک خانه — زمینه‌ی شمارش برای سقف تکرار پرکننده‌ی تمیز
  const boardContextExcept = (excludeR, excludeC) => {
    const context = [];
    for (let r = 0; r < nRows; r++) {
      for (let c = 0; c < nCols; c++) {
        if (r === excludeR && c === excludeC) continue;
        if (cells[r] && cells[r][c] && cells[r][c].letter) context.push(cells[r][c].letter);
      }
    }
    return context;
  };

  // ۰) همه‌ی واژه‌های هدف پیش از این پر شدن پیدا شده‌اند (واژه‌ی پایانی همین
  //    موج): دیگر واژه‌ای برای کاشت یا برهم‌زدن نیست. فقط خانه‌های تازه را با
  //    پرکننده‌ی تمیز پر می‌کنیم و تخته را بدون واژه‌ی ازپیش‌آماده تحویل
  //    می‌دهیم تا جریان پیروزی مرحله هرگز معلق نماند.
  if (!remaining.length) {
    const contextLetters = [];
    for (let r = 0; r < nRows; r++) {
      for (let c = 0; c < nCols; c++) {
        if (cells[r][c].letter) contextLetters.push(cells[r][c].letter);
      }
    }
    newSlots.forEach(slot => {
      if (cells[slot.r][slot.c].letter) return;
      const ch = pickCleanFillerLetter(refillRand, contextLetters, remaining, { cells, r: slot.r, c: slot.c });
      contextLetters.push(ch);
      cells[slot.r][slot.c] = { letter: ch, isTarget: false };
    });
    fillEmptyPlannedCells(cells, nCols, refillRand, remaining);
    if (capped) {
      enforceBoardLetterCap(cells, nRows, refillRand, state.targetWords, new Set(), newKeys);
    }

    // هیچ واژه‌ی تازه‌ای (هدف یا خزانه) روی تخته‌ی پر شده از پیش آماده نماند.
    // جست‌وجوی کوچک روی حروف پرکننده: برای هر خانه‌ی دخیل در واژه‌ی
    // ازپیش‌آماده، حرفی انتخاب می‌شود که شمار واژه‌های خودکار را کم کند و
    // سقف تکرار حروف را نشکند؛ این کار از باقی ماندن تصادفی واژه‌ی خزانه
    // (مثل «لبه»/«کار») پس از پر شدن جلوگیری می‌کند.
    const fillerPool = CLEAN_FILLER_POOL.slice();
    const capNeeds = capped ? targetWordLetterNeeds(state.targetWords) : null;
    const withinLetterCap = (r, c, letter) => {
      if (!capped) return true;
      const cap = letterRepeatCap(letter, capNeeds);
      let count = 0;
      for (let rr = 0; rr < nRows; rr++) {
        for (let cc = 0; cc < nCols; cc++) {
          if (rr === r && cc === c) continue;
          if (cells[rr][cc] && cells[rr][cc].letter === letter) count += 1;
        }
      }
      return count < cap;
    };
    const countUnclaimedMatches = () => scanLetterMatrix(cellsToLetterMatrix(cells))
      .filter(match => !(daily && state.claimedWords && state.claimedWords.has(normalizeWord(match.word))))
      .length;

    for (let attempt = 0; attempt < 32; attempt++) {
      const spots = new Map();
      scanLetterMatrix(cellsToLetterMatrix(cells)).forEach(match => {
        if (daily && state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return;
        match.cells.forEach(pos => spots.set(`${pos.r}.${pos.c}`, pos));
      });
      if (!spots.size) break;

      const ordered = Array.from(spots.values()).sort((a, b) =>
        (newKeys.has(`${b.r}.${b.c}`) ? 1 : 0) - (newKeys.has(`${a.r}.${a.c}`) ? 1 : 0));
      let changed = false;
      for (const pos of ordered) {
        const previous = cells[pos.r][pos.c];
        const before = countUnclaimedMatches();
        if (before === 0) break;
        let bestLetter = null;
        let bestCount = before;
        const start = Math.floor(refillRand() * fillerPool.length);
        for (let k = 0; k < fillerPool.length; k++) {
          const candidate = fillerPool[(start + k) % fillerPool.length];
          if (candidate === previous.letter) continue;
          if (!withinLetterCap(pos.r, pos.c, candidate)) continue;
          cells[pos.r][pos.c] = { letter: candidate, isTarget: false };
          const after = countUnclaimedMatches();
          if (after < bestCount) {
            bestCount = after;
            bestLetter = candidate;
            if (after === 0) break;
          }
        }
        if (bestLetter) {
          cells[pos.r][pos.c] = { letter: bestLetter, isTarget: false };
          changed = true;
        } else {
          cells[pos.r][pos.c] = previous;
        }
      }
      if (!changed) break;
    }
    lastRefillScrambleMoves = [];
    return cells;
  }

  // ۱) کاشت: ترجیحاً در ردیفِ آزاد و روی خانه‌های تازه (کمترین دستکاری کاشی‌های بازمانده)
  // چندموجی: هر بار حداکثر به تعداد ردیف‌های تخته (nRows) واژه که در cols بگنجند می‌کاریم؛
  // باقی واژه‌ها در پر شدن‌های بعدی می‌آیند.
  // A full board of target letters can have no quiet one-shift permutation.
  // After layout retries, reserve a filler row and defer targets to later waves.
  const waveCapacity = daily ? nRows : Math.max(1, nRows - Math.floor(layoutAttempt / 25));
  const plantList = remaining.filter(word => word.length <= nCols)
    .slice(0, Math.min(remaining.length, waveCapacity));
  plantList.forEach(word => {
    let best = null;

    for (let r = 0; r < nRows; r++) {
      const rowFree = !rowWords.has(r);
      for (let start = 0; start + word.length <= nCols; start++) {
        const positions = wordPositions('ROW', r, start, word.length);
        let score = (rowFree ? 1000 : 0) + (layoutAttempt ? refillRand() * 100 : 0);
        let conflict = false;

        positions.forEach((pos, k) => {
          const key = `${pos.r}.${pos.c}`;
          const current = cells[pos.r][pos.c];
          if (plantedKeys.has(key) && current.letter !== word[k]) { conflict = true; return; }
          if (newKeys.has(key)) score += 10;
          else if (current.letter === word[k]) score += 3;
        });

        if (conflict) continue;
        if (!best || score > best.score) best = { r, score, positions };
      }
    }

    if (!best) return;

    best.positions.forEach((pos, k) => {
      // کاشی جابه‌جا نمی‌شود؛ فقط حرفش برای کاشت واژه عوض می‌شود
      cells[pos.r][pos.c] = {
        letter: word[k],
        isTarget: true
      };
      plantedKeys.add(`${pos.r}.${pos.c}`);
    });
    if (!rowWords.has(best.r)) rowWords.set(best.r, []);
    rowWords.get(best.r).push(word);
    if (!plantedByRow.has(best.r)) plantedByRow.set(best.r, []);
    best.positions.forEach(pos => plantedByRow.get(best.r).push(pos.c));
  });

  // ۲) پر کردن خانه‌های تازه‌ی باقی‌مانده با پرکننده‌ی تمیز (همان پالایش
  //    حرف‌های نادر و سقف تکرار ≥۲ مرحله‌ی ۱، با واژه‌های هدف باقی‌مانده)
  const contextLetters = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (cells[r][c].letter) contextLetters.push(cells[r][c].letter);
    }
  }
  newSlots.forEach(slot => {
    if (cells[slot.r][slot.c].letter) return;
    const ch = pickCleanFillerLetter(refillRand, contextLetters, remaining, { cells, r: slot.r, c: slot.c });
    contextLetters.push(ch);
    cells[slot.r][slot.c] = {
      letter: ch,
      isTarget: false
    };
  });

  // ۲.۵) سقف تکرار حروف روی تخته‌های ۱۲ خانه‌ای به بالا: حتی پس از کاشت واژه‌های
  //      هدف، هیچ حرفی بیش از ۲ بار (مگر نیاز صریح واژه‌های هدف مرحله) روی خانه‌ها
  //      نمی‌نشیند. حروف کاشته‌شده‌ی همین برنامه محافظت می‌شوند و اولویت
  //      جایگزینی با خانه‌های تازه‌ی همین پرکردن است.
  if (capped) {
    enforceBoardLetterCap(cells, nRows, refillRand, state.targetWords, plantedKeys, newKeys);
  }

  // ۳) واژه‌ی کاشته‌شده باید با همان تشخیص‌دهنده‌ی بازی در ردیف خودش دیده شود
  //    (واژه‌ی بلندتر نباید آن را بپوشاند)؛ در صورت نیاز حروف پرکننده‌ی همان ردیف
  //    دوباره انداخته می‌شوند
  rowWords.forEach((words, r) => {
    for (let guard = 0; guard < 12; guard++) {
      if (words.every(word => rowHasDetectableWord(cells[r], word))) break;

      const fresh = [];
      const spare = [];
      for (let c = 0; c < nCols; c++) {
        if (plantedKeys.has(`${r}.${c}`)) continue;
        if (newKeys.has(`${r}.${c}`)) fresh.push(c);
        else spare.push(c);
      }
      const pool = fresh.length ? fresh : spare;
      if (!pool.length) break;

      const c = pool[Math.floor(refillRand() * pool.length)];
      cells[r][c] = {
        letter: pickCleanFillerLetter(refillRand, boardContextExcept(r, c), remaining, { cells, r, c }),
        isTarget: false
      };
    }
  });

  // ۴) وارون‌سازی: واژه‌های کاشته‌شده با دنباله‌ای از لغزش‌های حلقوی متناوب
  //    (ردیف/ستون) پنهان می‌شوند و واژه‌ی هدفی از پیش آماده روی تخته نمی‌ماند.
  //    چون هر لغزش وارون‌پذیر است، بازیکن با اعمال وارون آن‌ها به ترتیب معکوس
  //    همیشه می‌تواند تخته را حل کند.
  const solvedSnapshot = snapshotCells(cells);
  const plantSet = new Set(plantList);
  const scrambleCount = refillScrambleShiftCount();

  // نگاشت مختصات یک خانه پس از اعمال دنباله‌ی لغزش‌ها (ردیف modulo cols، ستون modulo rows)
  const mapCoordThrough = (r, c, moves) => {
    for (const move of moves) {
      if (move.axis === 'ROW' && r === move.index) c = (c + move.steps) % nCols;
      else if (move.axis === 'COL' && c === move.index) r = (r + move.steps) % nRows;
    }
    return { r, c };
  };
  const mapKeysThrough = (keys, moves) => {
    const out = new Set();
    keys.forEach(key => {
      const parts = key.split('.');
      const pos = mapCoordThrough(Number(parts[0]), Number(parts[1]), moves);
      out.add(`${pos.r}.${pos.c}`);
    });
    return out;
  };
  // وارون دنباله ⇒ تخته‌ی حل‌شده (همه‌ی واژه‌های کاشته‌شده خوانا)
  const unscrambleCells = (src, moves) => {
    const out = cloneCells(src);
    for (let i = moves.length - 1; i >= 0; i--) {
      const m = moves[i];
      const mod = m.axis === 'ROW' ? nCols : nRows;
      shiftCells(out, m.axis, m.index, (mod - (m.steps % mod)) % mod);
    }
    return out;
  };
  const keepsAllPlantedWords = moves => {
    const solved = unscrambleCells(cells, moves);
    return Array.from(rowWords.keys()).every(r =>
      rowWords.get(r).every(word => rowHasDetectableWord(solved[r], word))
    );
  };
  const remainingLettersPresent = () => plantList.every(word => {
    const needed = {};
    word.split('').forEach(ch => { needed[ch] = (needed[ch] || 0) + 1; });
    const present = {};
    cells.forEach(row => row.forEach(cell => {
      if (cell.letter) present[cell.letter] = (present[cell.letter] || 0) + 1;
    }));
    return Object.keys(needed).every(ch => (present[ch] || 0) >= needed[ch]);
  });

  // ۵ و ۶) حالت آرام (سقف ایمنی آبشار): شکستن واژه‌های تصادفی و ازپیش‌آماده
  //    روی خانه‌های تازه، با حفظ حروف کاشته‌شده و سقف تکرار حروف ۴×۴.
  const settleQuietBoard = (plantedKeysNow, newKeysNow, keepPlanted) => {
    if (quiet) {
      for (let guard = 0; guard < 16; guard++) {
        const matches = scanLetterMatrix(cellsToLetterMatrix(cells));
        if (!matches.length) break;

        let changed = false;
        for (const match of matches) {
          const candidates = match.cells.filter(pos => !plantedKeysNow.has(`${pos.r}.${pos.c}`));
          candidates.sort((a, b) => (newKeysNow.has(`${b.r}.${b.c}`) ? 1 : 0) - (newKeysNow.has(`${a.r}.${a.c}`) ? 1 : 0));

          for (const pos of candidates) {
            const previous = cells[pos.r][pos.c];
            cells[pos.r][pos.c] = {
              letter: pickCleanFillerLetter(refillRand, boardContextExcept(pos.r, pos.c), remaining, { cells, r: pos.r, c: pos.c }),
              isTarget: false
            };
            if (!keepPlanted()) {
              cells[pos.r][pos.c] = previous;
              continue;
            }
            changed = true;
            break;
          }
        }
        if (!changed) break;
      }
    }

    if (capped) {
      enforceBoardLetterCap(cells, nRows, refillRand, state.targetWords, plantedKeysNow, newKeysNow);
    }

    const autoSolvedNewCells = () => {
      const spots = new Map();
      scanLetterMatrix(cellsToLetterMatrix(cells)).forEach(match => {
        // هر واژه‌ی معتبر (هدف یا خزانه، ۳ تا ۵ حرفی) که با دخالت خانه‌های
        // تازه از پیش آماده شده باشد، نباید بدون حرکت بازیکن روی تخته بماند.
        if (daily && state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return;
        if (daily && !match.cells.some(pos => newKeysNow.has(`${pos.r}.${pos.c}`))) return;
        match.cells.forEach(pos => {
          const key = `${pos.r}.${pos.c}`;
          if ((!daily || newKeysNow.has(key)) && !plantedKeysNow.has(key)) spots.set(key, pos);
        });
      });
      return Array.from(spots.values());
    };

    const countAutoSolved = () => {
      let count = 0;
      scanLetterMatrix(cellsToLetterMatrix(cells)).forEach(match => {
        if (daily && state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return;
        if (match.cells.some(pos => {
          const key = `${pos.r}.${pos.c}`;
          return (!daily || newKeysNow.has(key)) && !plantedKeysNow.has(key);
        })) count += 1;
      });
      return count;
    };

    const fillerPool = CLEAN_FILLER_POOL.slice();
    const remainingLetters = new Set();
    remaining.forEach(word => String(word || '').split('').forEach(ch => remainingLetters.add(ch)));
    RARE_FILLER_LETTERS.forEach(ch => {
      if (remainingLetters.has(ch)) fillerPool.push(ch);
    });
    const capNeeds = capped ? targetWordLetterNeeds(state.targetWords) : null;
    const withinLetterCap = (r, c, letter) => {
      if (!capped) return true;
      const cap = letterRepeatCap(letter, capNeeds);
      let count = 0;
      for (let rr = 0; rr < nRows; rr++) {
        for (let cc = 0; cc < nCols; cc++) {
          if (rr === r && cc === c) continue;
          if (cells[rr][cc] && cells[rr][cc].letter === letter) count += 1;
        }
      }
      return count < cap;
    };

    // جست‌وجوی کوچک روی حروف پرکننده: برای هر خانه‌ی تازه‌ی دخیل در واژه‌ی
    // ازپیش‌آماده، حرفی انتخاب می‌شود که شمار واژه‌های خودکار را کم کند،
    // حروف کاشته‌شده را حفظ کند و سقف تکرار ۴×۴ را نشکند. این کار از باقی
    // ماندن تصادفی واژه‌ی خزانه (مثل «لبه»/«کار») پس از پر شدن جلوگیری می‌کند.
    for (let attempt = 0; attempt < 24; attempt++) {
      const spots = autoSolvedNewCells();
      if (!spots.length) break;

      let changed = false;
      for (const pos of spots) {
        const previous = cells[pos.r][pos.c];
        const before = countAutoSolved();
        if (before === 0) break;
        let bestLetter = null;
        let bestCount = before;
        const start = Math.floor(refillRand() * fillerPool.length);
        for (let k = 0; k < fillerPool.length; k++) {
          const candidate = fillerPool[(start + k) % fillerPool.length];
          if (candidate === previous.letter) continue;
          if (!withinLetterCap(pos.r, pos.c, candidate)) continue;
          cells[pos.r][pos.c] = { letter: candidate, isTarget: false };
          const after = countAutoSolved();
          if (after < bestCount && keepPlanted() && remainingLettersPresent()) {
            bestCount = after;
            bestLetter = candidate;
            if (after === 0) break;
          }
        }
        if (bestLetter) {
          cells[pos.r][pos.c] = { letter: bestLetter, isTarget: false };
          changed = true;
        } else {
          cells[pos.r][pos.c] = previous;
        }
      }
      if (!changed) break;
    }
  };

  let scrambleMoves = [];
  let settled = false;

  // Retry each campaign candidate from the solved board, never adding row moves
  // beyond the total budget. Exhaustive candidates follow the shared-column trials.
  if (!daily && plantedKeys.size > 0) {
    const maxSpan = Math.max(nRows, nCols);
    const choices = maxSpan * (maxSpan - 1);
    const exhaustiveCount = Math.pow(choices, scrambleCount);
    for (let attempt = 0; attempt < 64 + exhaustiveCount; attempt++) {
      restoreCells(cells, solvedSnapshot);
      let moves;
      if (attempt < 64) {
        moves = buildScrambleMoves(scrambleCount, refillRand, {
          rowWords, plantedKeys, mapCoordThrough, rows: nRows, cols: nCols
        });
      } else {
        let code = attempt - 64;
        moves = [];
        let badMove = false;
        for (let i = 0; i < scrambleCount; i++) {
          const choice = code % choices;
          code = Math.floor(code / choices);
          const axis = i % 2 === 0 ? 'COL' : 'ROW';
          const lineCount = axis === 'ROW' ? nRows : nCols;
          const lineLen = axis === 'ROW' ? nCols : nRows;
          const stepSpan = lineLen - 1;
          const index = Math.floor(choice / stepSpan);
          const steps = 1 + choice % stepSpan;
          if (index < 0 || index >= lineCount) { badMove = true; break; }
          moves.push({ axis, index, steps });
        }
        if (badMove) continue;
        if (moves.some((m, i) => moves.slice(0, i).some(previous =>
          previous.axis === m.axis && previous.index === m.index &&
          (previous.steps + m.steps) % (m.axis === 'ROW' ? nCols : nRows) === 0))) continue;
      }
      moves.forEach(m => shiftCells(cells, m.axis, m.index, m.steps));
      const plantedKeysNow = mapKeysThrough(plantedKeys, moves);
      const newKeysNow = mapKeysThrough(newKeys, moves);
      settleQuietBoard(plantedKeysNow, newKeysNow, () => keepsAllPlantedWords(moves));

      const valid = scanLetterMatrix(cellsToLetterMatrix(cells)).length === 0 &&
        keepsAllPlantedWords(moves) && remainingLettersPresent();
      if (valid) {
        scrambleMoves = moves;
        settled = true;
        break;
      }
    }
  }

  if (!daily && !settled) {
    if (layoutAttempt < nRows * 25 - 1) return planSolvableRefill(baseCells, newSlots, quiet, layoutAttempt + 1);
    throw new Error('No quiet refill within campaign scramble budget');
  }

  // Daily retains its original deterministic per-row shifts only.
  if (daily) {
    restoreCells(cells, solvedSnapshot);
    const rowShift = new Map();
    const legacyMoves = [];
    rowWords.forEach((words, r) => {
      let chosen = 0;

      for (let k = 1; k < nCols && !chosen; k++) {
        const test = cloneCells(cells);
        shiftCells(test, 'ROW', r, k);
        if (preformedWords(test, nCols, plantSet).size) continue;
        chosen = k;
      }
      if (!chosen) {
        for (let k = 1; k < nCols && !chosen; k++) {
          const test = cloneCells(cells);
          shiftCells(test, 'ROW', r, k);
          if (!preformedWords(test, nCols, new Set(words)).size) chosen = k;
        }
      }
      if (!chosen) chosen = 1;

      shiftCells(cells, 'ROW', r, chosen);
      rowShift.set(r, chosen);
      legacyMoves.push({ axis: 'ROW', index: r, steps: chosen });
    });

    const plantedKeysNow = new Set();
    plantedByRow.forEach((cols, r) => {
      const k = rowShift.get(r) || 0;
      cols.forEach(c => plantedKeysNow.add(`${r}.${(c + k) % nCols}`));
    });
    const newKeysNow = mapKeysThrough(newKeys, legacyMoves);
    settleQuietBoard(plantedKeysNow, newKeysNow, () => keepsAllPlantedWords(legacyMoves));
    scrambleMoves = legacyMoves;
  }

  fillEmptyPlannedCells(cells, nCols, refillRand, remaining);
  lastRefillScrambleMoves = scrambleMoves;
  return cells;
}

// ── Zero-Silent-Mutation refill state (for tests/audit) ────────────────────
let lastRefillAutoReshuffled = false;
let lastRefillMode = 'static';
let lastRefillPlanMs = 0;
let lastRefillSilentMutations = 0;
let lastNewSlotsRefillMoves = [];
let lastNewSlotsRefillWord = '';
let lastNewSlotsFillNodes = 0;
let lastNewSlotsFillCalls = 0;

function refillNewSlotKeySet(newSlots) {
  const keys = new Set();
  (newSlots || []).forEach(slot => keys.add(`${slot.r}.${slot.c}`));
  return keys;
}

// واژه‌های ازپیش‌آماده‌ای که فقط از کاشی‌های بازمانده ساخته شده‌اند و با
// پر کردن خانه‌های تازه از بین نمی‌روند.
function refillSurvivorOnlyMatches(baseCells, newKeys) {
  const probe = cloneCells(baseCells);
  newKeys.forEach(key => {
    const parts = key.split('.');
    const r = Number(parts[0]);
    const c = Number(parts[1]);
    if (probe[r] && probe[r][c]) probe[r][c] = { letter: '', isTarget: false };
  });
  return scanLetterMatrix(cellsToLetterMatrix(probe));
}

// حروف لازم برای همه‌ی هدف‌های حل‌نشده (شامل هدف‌های به‌تعویق‌افتاده) و
// کمبود آن‌ها نسبت به حروف ثابتِ بازمانده.
function refillMissingLetterCounts(baseCells, newKeys, remaining) {
  const needed = {};
  (remaining || []).forEach(word => {
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      needed[ch] = (needed[ch] || 0) + 1;
    }
  });
  const have = {};
  for (let r = 0; r < baseCells.length; r++) {
    for (let c = 0; c < baseCells[r].length; c++) {
      if (newKeys.has(`${r}.${c}`)) continue;
      const cell = baseCells[r][c];
      if (cell && cell.letter) have[cell.letter] = (have[cell.letter] || 0) + 1;
    }
  }
  const missing = {};
  let missingTotal = 0;
  Object.keys(needed).forEach(ch => {
    const gap = needed[ch] - (have[ch] || 0);
    if (gap > 0) {
      missing[ch] = gap;
      missingTotal += gap;
    }
  });
  return { needed, have, missing, missingTotal };
}

function refillCellCreatesMatch(cells, r, c) {
  const nRows = cells.length;
  const nCols = cells[0] ? cells[0].length : 0;
  if (!nRows || !nCols) return false;
  // Hot path of board generation: check the candidate row (RTL) and column
  // (top→bottom) for any 3–5 letter dictionary word without allocating line or
  // match objects. Semantics match findWordsInLine exactly.
  const detect = currentWordDetector();
  const row = cells[r];
  if (row) {
    const rowMax = nCols < 5 ? nCols : 5;
    for (let len = rowMax; len >= 3; len--) {
      for (let start = 0; start + len <= nCols; start++) {
        let candidate = '';
        let valid = true;
        for (let k = 0; k < len; k++) {
          const cell = row[nCols - 1 - (start + k)];
          if (!cell || !cell.letter) { valid = false; break; }
          candidate += cell.letter;
        }
        if (valid && detect(candidate)) return true;
      }
    }
  }
  const colMax = nRows < 5 ? nRows : 5;
  for (let len = colMax; len >= 3; len--) {
    for (let start = 0; start + len <= nRows; start++) {
      let candidate = '';
      let valid = true;
      for (let k = 0; k < len; k++) {
        const line = cells[start + k];
        const cell = line && line[c];
        if (!cell || !cell.letter) { valid = false; break; }
        candidate += cell.letter;
      }
      if (valid && detect(candidate)) return true;
    }
  }
  return false;
}

function refillShuffleList(list, rand) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

// پر کردن فقط خانه‌های تازه با حروف کمبودِ هدف‌ها + پرکننده‌ی تمیز، بدون
// ساختن هیچ واژه‌ی ازپیش‌آماده. خانه‌های ثابت (بازمانده‌ها) هرگز تغییر نمی‌کنند.
function tryFillNewSlotsQuietly(baseCells, newSlots, req, missingCounts, refillRand, options) {
  const opts = options || {};
  const nRows = baseCells.length;
  const nCols = baseCells[0] ? baseCells[0].length : 0;
  if (!nRows || !nCols) return null;
  const slots = (newSlots || []).map(slot => ({ r: slot.r, c: slot.c }));
  const slotKeys = refillNewSlotKeySet(slots);
  const reqMap = req instanceof Map ? req : new Map();
  const needs = opts.needs || targetWordLetterNeeds(state.targetWords);
  const enforceCap = opts.enforceCap !== false;
  const maxAttempts = Math.max(1, opts.maxAttempts || 3);
  const nodeBudget = Math.max(50, opts.nodeBudget || 600);
  const globalBudget = opts.globalBudget || null;
  lastNewSlotsFillCalls += 1;

  const base = cloneCells(baseCells);
  slots.forEach(slot => { base[slot.r][slot.c] = { letter: '', isTarget: false }; });
  const reqCounts = {};
  let reqOk = true;
  reqMap.forEach((ch, key) => {
    const parts = key.split('.');
    const r = Number(parts[0]);
    const c = Number(parts[1]);
    base[r][c] = { letter: ch, isTarget: false };
    reqCounts[ch] = (reqCounts[ch] || 0) + 1;
    if (reqOk && refillCellCreatesMatch(base, r, c)) reqOk = false;
  });
  if (!reqOk) return null;

  const need = {};
  let needTotal = 0;
  Object.keys(missingCounts || {}).forEach(ch => {
    const gap = missingCounts[ch] - (reqCounts[ch] || 0);
    if (gap > 0) { need[ch] = gap; needTotal += gap; }
  });
  const freeSlots = slots.filter(slot => !reqMap.has(`${slot.r}.${slot.c}`));
  if (needTotal > freeSlots.length) return null;

  const startCounts = {};
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const key = `${r}.${c}`;
      if (slotKeys.has(key)) continue;
      const cell = baseCells[r][c];
      if (cell && cell.letter) startCounts[cell.letter] = (startCounts[cell.letter] || 0) + 1;
    }
  }
  Object.keys(reqCounts).forEach(ch => {
    startCounts[ch] = (startCounts[ch] || 0) + reqCounts[ch];
  });

  const pool = [];
  const seenPool = new Set();
  Object.keys(need).forEach(ch => { if (!seenPool.has(ch)) { seenPool.add(ch); pool.push(ch); } });
  CLEAN_FILLER_POOL.forEach(ch => { if (!seenPool.has(ch)) { seenPool.add(ch); pool.push(ch); } });
  RARE_FILLER_LETTERS.forEach(ch => { if (!seenPool.has(ch)) { seenPool.add(ch); pool.push(ch); } });

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const order = freeSlots.slice();
    if (attempt > 0) refillShuffleList(order, refillRand);
    const cells = cloneCells(base);
    const counts = {};
    Object.keys(startCounts).forEach(ch => { counts[ch] = startCounts[ch]; });
    const needRemaining = {};
    Object.keys(need).forEach(ch => { needRemaining[ch] = need[ch]; });
    let needLeft = needTotal;
    const budget = { nodes: nodeBudget };

    const assign = index => {
      if (budget.nodes <= 0 || (globalBudget && globalBudget.nodes <= 0)) return false;
      if (index >= order.length) {
        if (needLeft !== 0) return false;
        if (typeof opts.intermediateCheck === 'function' && !opts.intermediateCheck(cells)) return false;
        return true;
      }
      const slot = order[index];
      const neededNow = Object.keys(needRemaining).filter(ch => needRemaining[ch] > 0);
      const candidates = neededNow.slice();
      for (let i = 0; i < pool.length; i++) {
        const ch = pool[i];
        if (candidates.indexOf(ch) === -1) candidates.push(ch);
      }
      if (attempt > 0) refillShuffleList(candidates, refillRand);
      const slotsAfter = order.length - index - 1;
      for (let i = 0; i < candidates.length; i++) {
        const ch = candidates[i];
        const consumesNeed = (needRemaining[ch] || 0) > 0;
        const nextNeedLeft = needLeft - (consumesNeed ? 1 : 0);
        if (nextNeedLeft > slotsAfter) continue;
        if (enforceCap) {
          const cap = letterRepeatCap(ch, needs);
          if ((counts[ch] || 0) + 1 > cap) continue;
        }
        budget.nodes -= 1;
        lastNewSlotsFillNodes += 1;
        if (globalBudget) globalBudget.nodes -= 1;
        if (budget.nodes <= 0 || (globalBudget && globalBudget.nodes <= 0)) return false;
        cells[slot.r][slot.c] = { letter: ch, isTarget: false };
        counts[ch] = (counts[ch] || 0) + 1;
        if (consumesNeed) {
          needRemaining[ch] -= 1;
          needLeft -= 1;
        }
        if (!refillCellCreatesMatch(cells, slot.r, slot.c) && assign(index + 1)) return true;
        if (consumesNeed) {
          needRemaining[ch] += 1;
          needLeft += 1;
        }
        counts[ch] -= 1;
        cells[slot.r][slot.c] = { letter: '', isTarget: false };
      }
      return false;
    };

    if (assign(0)) return cells;
  }
  return null;
}

function refillMovesForBoard(nRows, nCols) {
  const moves = [];
  for (let r = 0; r < nRows; r++) {
    for (let steps = 1; steps < nCols; steps++) moves.push({ axis: 'ROW', index: r, steps });
  }
  for (let c = 0; c < nCols; c++) {
    for (let steps = 1; steps < nRows; steps++) moves.push({ axis: 'COL', index: c, steps });
  }
  return moves;
}

function refillInverseSourceCell(r, c, moves, nRows, nCols) {
  let rr = r;
  let cc = c;
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    if (m.axis === 'ROW' && rr === m.index) {
      cc = ((cc - m.steps) % nCols + nCols) % nCols;
    } else if (m.axis === 'COL' && cc === m.index) {
      rr = ((rr - m.steps) % nRows + nRows) % nRows;
    }
  }
  return { r: rr, c: cc };
}

function refillWordPlacements(word, nRows, nCols) {
  const placements = [];
  const L = word.length;
  if (L > nCols && L > nRows) return placements;
  if (L <= nCols) {
    for (let r = 0; r < nRows; r++) {
      for (let start = 0; start + L <= nCols; start++) {
        placements.push({ axis: 'ROW', line: r, start, positions: wordPositions('ROW', r, start, L) });
      }
    }
  }
  if (L <= nRows) {
    for (let c = 0; c < nCols; c++) {
      for (let start = 0; start + L <= nRows; start++) {
        placements.push({ axis: 'COL', line: c, start, positions: wordPositions('COL', c, start, L) });
      }
    }
  }
  return placements;
}

// برنامه‌ریز «فقط خانه‌های تازه»: بازمانده‌ها قفل‌اند؛ همه‌ی حروف کمبودِ
// هدف‌های باقی‌مانده (حتی هدف‌های به‌تعویق‌افتاده) داخل newSlots می‌نشینند،
// تخته صفر واژه‌ی ازپیش‌آماده می‌شود و دست‌کم یک هدف با ۱ یا ۲ لغزش تمیز
// قابل حل است. اگر ممکن نباشد null برمی‌گرداند تا چینش خودکار اجرا شود.
function planNewSlotsRefill(baseCells, newSlots, options) {
  const opts = options || {};
  const nRows = Array.isArray(baseCells) ? baseCells.length : 0;
  const nCols = nRows && Array.isArray(baseCells[0]) ? baseCells[0].length : 0;
  lastNewSlotsRefillMoves = [];
  lastNewSlotsRefillWord = '';
  lastNewSlotsFillNodes = 0;
  lastNewSlotsFillCalls = 0;
  lastRefillScrambleMoves = [];
  if (!nRows || !nCols) return null;

  const newKeys = refillNewSlotKeySet(newSlots);
  const remaining = opts.waveTargets || state.targetWords.filter(word => !state.foundTargets.has(word));
  const daily = typeof isDailyGoldenActive === 'function' && isDailyGoldenActive();
  const refillRand = (daily && typeof dailyRefillRand === 'function') ? dailyRefillRand : campaignRefillRng(baseCells, newSlots, opts.seedAttempt);

  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (newKeys.has(`${r}.${c}`)) continue;
      if (!baseCells[r][c] || !baseCells[r][c].letter) return null;
    }
  }
  if (refillSurvivorOnlyMatches(baseCells, newKeys).length) return null;

  const { missing, missingTotal } = refillMissingLetterCounts(baseCells, newKeys, remaining);
  if (missingTotal > newKeys.size) return null;
  const needs = targetWordLetterNeeds(state.targetWords);
  const globalBudget = { nodes: Math.max(500, opts.maxNodes || 800) };

  if (!remaining.length) {
    const filled = tryFillNewSlotsQuietly(baseCells, newSlots, new Map(), missing, refillRand, {
      enforceCap: true, needs, maxAttempts: 4, nodeBudget: 900, globalBudget
    }) || tryFillNewSlotsQuietly(baseCells, newSlots, new Map(), missing, refillRand, {
      enforceCap: false, needs, maxAttempts: 4, nodeBudget: 900, globalBudget
    });
    if (!filled) return null;
    if (scanLetterMatrix(cellsToLetterMatrix(filled)).length) return null;
    return filled;
  }

  if (!newKeys.size) {
    if (scanLetterMatrix(cellsToLetterMatrix(baseCells)).length) return null;
    if (hasProductiveTargetMove(baseCells, remaining, 2)) return cloneCells(baseCells);
    return null;
  }

  const moves = refillMovesForBoard(nRows, nCols);
  const words = remaining
    .filter(word => word.length <= Math.max(nRows, nCols))
    .slice()
    .sort((a, b) => a.length - b.length);
  const placementCache = new Map();
  const getPlacements = word => {
    if (!placementCache.has(word)) placementCache.set(word, refillWordPlacements(word, nRows, nCols));
    return placementCache.get(word);
  };
  const newSlotFlags = new Array(nRows * nCols).fill(false);
  newKeys.forEach(key => {
    const parts = key.split('.');
    newSlotFlags[Number(parts[0]) * nCols + Number(parts[1])] = true;
  });
  const budget = { fills: 0, maxFills: Math.max(20, opts.maxFills || 80) };

  const tryCandidate = (word, moveList, preferCore) => {
    if (budget.fills >= budget.maxFills) return null;
    const srcMap = new Array(nRows * nCols);
    for (let r = 0; r < nRows; r++) {
      for (let c = 0; c < nCols; c++) {
        const src = refillInverseSourceCell(r, c, moveList, nRows, nCols);
        srcMap[r * nCols + c] = src.r * nCols + src.c;
      }
    }
    const placements = getPlacements(word);
    const intermediateCheck = moveList.length > 1
      ? cells => {
          const matrix = cellsToLetterMatrix(cells);
          const mid = shiftLetterMatrix(matrix, moveList[0].axis, moveList[0].index, 1, moveList[0].steps);
          const midMatches = scanLetterMatrix(mid);
          if (!midMatches.length) return true;
          return midMatches.every(match => remaining.indexOf(match.word) !== -1);
        }
      : null;

    for (let p = 0; p < placements.length; p++) {
      if (budget.fills >= budget.maxFills) return null;
      const positions = placements[p].positions;
      if (preferCore) {
        // Only a non-wrapping RTL prefix/suffix counts, never a gapped fragment.
        const sources = positions.map(pos => srcMap[pos.r * nCols + pos.c]);
        const contiguousCore = start => {
          for (let k = start + 1; k < start + word.length - 1; k++) {
            if (Math.floor(sources[k] / nCols) !== Math.floor(sources[k - 1] / nCols) ||
                sources[k] % nCols !== sources[k - 1] % nCols - 1) return false;
          }
          return true;
        };
        if (!contiguousCore(0) && !contiguousCore(1)) continue;
      }
      const req = new Map();
      let ok = true;
      for (let k = 0; k < word.length; k++) {
        const finalPos = positions[k];
        const srcIdx = srcMap[finalPos.r * nCols + finalPos.c];
        const key = `${Math.floor(srcIdx / nCols)}.${srcIdx % nCols}`;
        if (newSlotFlags[srcIdx]) {
          const existing = req.get(key);
          if (existing && existing !== word[k]) { ok = false; break; }
          req.set(key, word[k]);
        } else {
          const sr = Math.floor(srcIdx / nCols);
          const sc = srcIdx % nCols;
          const cell = baseCells[sr] && baseCells[sr][sc];
          if (!cell || cell.letter !== word[k]) { ok = false; break; }
        }
      }
      if (!ok) continue;

      const reqCounts = {};
      req.forEach(ch => { reqCounts[ch] = (reqCounts[ch] || 0) + 1; });
      const slotsLeft = newKeys.size - req.size;
      let missingRemaining = 0;
      Object.keys(missing).forEach(ch => {
        const gap = missing[ch] - (reqCounts[ch] || 0);
        if (gap > 0) missingRemaining += gap;
      });
      if (missingRemaining > slotsLeft) continue;

      const capPasses = moveList.length > 1 ? 1 : 2;
      for (let capPass = 0; capPass < capPasses; capPass++) {
        if (budget.fills >= budget.maxFills) return null;
        budget.fills += 1;
        const filled = tryFillNewSlotsQuietly(baseCells, newSlots, req, missing, refillRand, {
          enforceCap: capPass === 0,
          needs,
          maxAttempts: moveList.length > 1 ? 1 : 2,
          nodeBudget: moveList.length > 1 ? 160 : 700,
          globalBudget,
          intermediateCheck
        });
        if (!filled) continue;
        if (scanLetterMatrix(cellsToLetterMatrix(filled)).length) continue;
        if (!lettersCoverWords(filled, remaining)) continue;
        let after = cellsToLetterMatrix(filled);
        for (let i = 0; i < moveList.length; i++) {
          const m = moveList[i];
          after = shiftLetterMatrix(after, m.axis, m.index, 1, m.steps);
        }
        if (!letterMatrixHasWord(after, word)) continue;
        if (intermediateCheck && !intermediateCheck(filled)) continue;
        lastNewSlotsRefillMoves = moveList.map(m => ({ axis: m.axis, index: m.index, steps: m.steps }));
        lastNewSlotsRefillWord = word;
        lastRefillScrambleMoves = [];
        return filled;
      }
    }
    return null;
  };

  const preferCore = !daily && state.level > 1;
  const fallbackNodes = globalBudget.nodes;
  for (let pass = preferCore ? 0 : 1; pass < 2; pass++) {
    // Keep the original solvability budget available if a visible core cannot fit.
    budget.fills = 0;
    globalBudget.nodes = fallbackNodes;
    for (let w = 0; w < words.length; w++) {
      for (let m = 0; m < moves.length; m++) {
        const result = tryCandidate(words[w], [moves[m]], pass === 0);
        if (result) return result;
      }
    }
    for (let w = 0; w < words.length; w++) {
      for (let i = 0; i < moves.length; i++) {
        for (let j = 0; j < moves.length; j++) {
          if (moves[i].axis === moves[j].axis && moves[i].index === moves[j].index) continue;
          const result = tryCandidate(words[w], [moves[i], moves[j]], pass === 0);
          if (result) return result;
        }
      }
    }
  }
  return null;
}

function isNewSlotsRefillPlanValid(planned, baseCells, newSlots, remaining) {
  const nRows = baseCells.length;
  const nCols = baseCells[0] ? baseCells[0].length : 0;
  if (!Array.isArray(planned) || planned.length !== nRows) return false;
  const newKeys = refillNewSlotKeySet(newSlots);
  for (let r = 0; r < nRows; r++) {
    if (!Array.isArray(planned[r]) || planned[r].length !== nCols) return false;
    for (let c = 0; c < nCols; c++) {
      const cell = planned[r][c];
      if (!cell || !cell.letter) return false;
      if (!newKeys.has(`${r}.${c}`)) {
        const base = baseCells[r][c];
        if (!base || base.letter !== cell.letter) return false;
      }
    }
  }
  if (scanLetterMatrix(cellsToLetterMatrix(planned)).length) return false;
  if (!lettersCoverWords(planned, remaining)) return false;
  if (!remaining.length) return true;
  if (Array.isArray(lastNewSlotsRefillMoves) && lastNewSlotsRefillMoves.length && lastNewSlotsRefillWord) {
    let matrix = cellsToLetterMatrix(planned);
    for (let i = 0; i < lastNewSlotsRefillMoves.length; i++) {
      const m = lastNewSlotsRefillMoves[i];
      matrix = shiftLetterMatrix(matrix, m.axis, m.index, 1, m.steps);
    }
    if (letterMatrixHasWord(matrix, lastNewSlotsRefillWord)) return true;
  }
  return hasProductiveTargetMove(planned, remaining, 2);
}

function refillPlanSolvableByMoves(planned, remaining, moves, nRows, nCols) {
  if (!remaining.length) return true;
  if (Array.isArray(moves) && moves.length) {
    let matrix = cellsToLetterMatrix(planned);
    for (let i = moves.length - 1; i >= 0; i--) {
      const m = moves[i];
      matrix = shiftLetterMatrix(matrix, m.axis, m.index, -1, m.steps);
    }
    if (remaining.some(word => letterMatrixHasWord(matrix, word))) return true;
  }
  return hasProductiveTargetMove(planned, remaining, 2);
}

function repairAutoReshuffleCoverage(planned, remaining, refillRand, needs) {
  const nRows = planned.length;
  const nCols = planned[0] ? planned[0].length : 0;
  const fixed = cloneCells(planned);
  const adjustableSlots = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (fixed[r][c] && fixed[r][c].isTarget) continue;
      fixed[r][c] = { letter: '', isTarget: false };
      adjustableSlots.push({ r, c });
    }
  }
  if (!adjustableSlots.length) return null;
  const adjustableKeys = refillNewSlotKeySet(adjustableSlots);
  const { missing } = refillMissingLetterCounts(fixed, adjustableKeys, remaining);
  const globalBudget = { nodes: 4000 };
  const filled = tryFillNewSlotsQuietly(fixed, adjustableSlots, new Map(), missing, refillRand, {
    enforceCap: true, needs, maxAttempts: 4, nodeBudget: 1200, globalBudget
  }) || tryFillNewSlotsQuietly(fixed, adjustableSlots, new Map(), missing, refillRand, {
    enforceCap: false, needs, maxAttempts: 4, nodeBudget: 1200, globalBudget
  });
  if (!filled) return null;
  if (scanLetterMatrix(cellsToLetterMatrix(filled)).length) return null;
  if (!lettersCoverWords(filled, remaining)) return null;
  return filled;
}

// چینش خودکارِ کامل برای حالت‌های ناممکن: تخته‌ی آرام، پوشش‌دهنده‌ی حروف
// هدف‌های باقی‌مانده (وقتی ظرفیت اجازه دهد) و حل‌پذیر.
function planAutoReshuffleBoard(baseCells, newSlots, quiet) {
  const nRows = Array.isArray(baseCells) ? baseCells.length : 0;
  const nCols = nRows && Array.isArray(baseCells[0]) ? baseCells[0].length : 0;
  if (!nRows || !nCols) return null;
  lastRefillScrambleMoves = [];
  const remaining = state.targetWords.filter(word => !state.foundTargets.has(word));
  const daily = typeof isDailyGoldenActive === 'function' && isDailyGoldenActive();
  const refillRand = (daily && typeof dailyRefillRand === 'function') ? dailyRefillRand : campaignRefillRng(baseCells, newSlots);
  const allSlots = [];
  for (let r = 0; r < nRows; r++) for (let c = 0; c < nCols; c++) allSlots.push({ r, c });
  const emptyBase = emptyCellMatrix(nRows, nCols);
  const needs = targetWordLetterNeeds(state.targetWords);
  const totalNeeded = remaining.reduce((sum, word) => sum + word.length, 0);
  const requireFullCoverage = totalNeeded <= nRows * nCols && (daily || state.targetWords.length <= nRows);

  const validate = planned => {
    if (!planned) return false;
    if (scanLetterMatrix(cellsToLetterMatrix(planned)).length) return false;
    if (requireFullCoverage && remaining.length && !lettersCoverWords(planned, remaining)) return false;
    if (remaining.length && !(daily
      ? refillPlanSolvableByMoves(planned, remaining, lastRefillScrambleMoves, nRows, nCols)
      : hasProductiveTargetMove(planned, remaining, 2))) return false;
    return true;
  };

  for (let attempt = 0; attempt < 8; attempt++) {
    let planned = null;
    try {
      planned = planSolvableRefill(emptyBase, allSlots, true);
    } catch (err) {
      planned = null;
    }
    if (!planned) continue;
    fillEmptyPlannedCells(planned, nCols, refillRand, remaining);
    if (requireFullCoverage && remaining.length && !lettersCoverWords(planned, remaining)) {
      const repaired = repairAutoReshuffleCoverage(planned, remaining, refillRand, needs);
      if (repaired) planned = repaired;
    }
    planned = enforceQuietRefillBoard(planned, allSlots);
    if (validate(planned)) return planned;
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    let planned = null;
    try {
      planned = planSolvableRefill(baseCells, allSlots, true);
    } catch (err) {
      planned = null;
    }
    if (!planned) continue;
    fillEmptyPlannedCells(planned, nCols, refillRand, remaining);
    if (requireFullCoverage && remaining.length && !lettersCoverWords(planned, remaining)) {
      const repaired = repairAutoReshuffleCoverage(planned, remaining, refillRand, needs);
      if (repaired) planned = repaired;
    }
    planned = enforceQuietRefillBoard(planned, allSlots);
    if (validate(planned)) return planned;
  }

  if (!daily) {
    // Deferred targets need only one productive wave, not simultaneous coverage.
    for (let attempt = 0; attempt < 12; attempt++) {
      for (const word of remaining) {
        const planned = planNewSlotsRefill(emptyBase, allSlots, {
          waveTargets: [word], seedAttempt: attempt, maxNodes: 12000, maxFills: 320
        });
        if (planned && scanLetterMatrix(cellsToLetterMatrix(planned)).length === 0 &&
            hasProductiveTargetMove(planned, remaining, 2)) return planned;
      }
    }
  }

  lastRefillScrambleMoves = [];
  const fallback = emptyCellMatrix(nRows, nCols);
  fillEmptyPlannedCells(fallback, nCols, refillRand, remaining);
  enforceQuietRefillBoard(fallback, allSlots);
  return fallback;
}

// تضمین قطعی «تخته‌ی آرام» پس از پر شدن: هیچ واژه‌ی فعالِ ازپیش‌آماده‌ای
// نباید روی تخته‌ی نشست‌شده باقی بماند. این تور ایمنی فقط اجازه‌ی تغییر
// حروف خانه‌های تازه (newSlots) را دارد و هرگز کاشی بازمانده را دست نمی‌زند؛
// اگر واژه‌ای فقط از بازمانده‌ها ساخته شده باشد، دست‌نخورده می‌ماند تا
// applyGravityAndRefill چینش خودکار را اجرا کند.
function enforceQuietRefillBoard(cells, newSlots) {
  const nRows = Array.isArray(cells) ? cells.length : 0;
  const nCols = nRows && Array.isArray(cells[0]) ? cells[0].length : 0;
  if (!nRows || !nCols) return cells;
  const newKeys = new Set((newSlots || []).map(slot => `${slot.r}.${slot.c}`));
  if (!newKeys.size) return cells;
  const daily = typeof isDailyGoldenActive === 'function' && isDailyGoldenActive();
  const activeMatches = () => scanLetterMatrix(cellsToLetterMatrix(cells)).filter(match => {
    // در چالش شبانه واژه‌های خزانه هرگز فعال نمی‌شوند و هدف‌های یافته‌شده هم
    // دوباره ثبت نمی‌شوند؛ پس تخته‌ی آن دست‌نخورده می‌ماند. در کمپین اما
    // تخته‌ی نشست‌شده باید واقعاً صفر واژه‌ی ازپیش‌آماده داشته باشد.
    if (!daily) return true;
    if (state.targetWords.indexOf(match.word) === -1) return false;
    return !state.foundTargets.has(match.word);
  });
  const fillerPool = CLEAN_FILLER_POOL.slice();
  for (let pass = 0; pass < 48; pass++) {
    const matches = activeMatches();
    if (!matches.length) break;
    let fixedAny = false;
    for (const match of matches) {
      const onBoard = match.cells.every((pos, k) =>
        cells[pos.r] && cells[pos.r][pos.c] && cells[pos.r][pos.c].letter === match.word[k]);
      if (!onBoard) continue;
      const candidates = match.cells.filter(pos => newKeys.has(`${pos.r}.${pos.c}`));
      let fixed = false;
      for (const pos of candidates) {
        const cell = cells[pos.r][pos.c];
        if (!cell || cell.isTarget) continue;
        const previous = cell.letter;
        const beforeCount = activeMatches().length;
        let bestLetter = null;
        let bestCount = beforeCount;
        for (let k = 0; k < fillerPool.length; k++) {
          const candidate = fillerPool[k];
          if (candidate === previous) continue;
          cells[pos.r][pos.c] = { letter: candidate, isTarget: false };
          const afterCount = activeMatches().length;
          if (afterCount < bestCount) {
            bestCount = afterCount;
            bestLetter = candidate;
            if (afterCount === 0) break;
          }
        }
        if (bestLetter) {
          cells[pos.r][pos.c] = { letter: bestLetter, isTarget: false };
          fixed = true;
          fixedAny = true;
          break;
        }
        cells[pos.r][pos.c] = cell;
      }
      if (fixed) break;
    }
    if (!fixedAny) break;
  }
  return cells;
}

// پر شدنِ «دست‌نزن» (فقط کمپین): وقتی همه‌ی واژه‌های هدفِ مانده روی کاشی‌های
// بازمانده حاضرند، هیچ حرف بازمانده‌ای عوض نمی‌شود تا نقشه‌ی حرکت بعدی بازیکن
// به هم نریزد؛ فقط خانه‌های تازه با پرکننده‌ی آرام پر می‌شوند.
const PRESERVE_FILL_ATTEMPTS = 12;
const PRESERVE_REACH_CHECKS = 1;   // جست‌وجوی دولغزشی گران است
const PRESERVE_REACH_SLIDES = 2;

// هر واژه کاشی‌های جدای خودش را می‌خواهد (حرف مشترک دو بار شمرده می‌شود)
function lettersCoverWords(cells, words) {
  const have = {};
  cells.forEach(row => row.forEach(cell => {
    if (cell.letter) have[cell.letter] = (have[cell.letter] || 0) + 1;
  }));
  return words.every(word => word.split('').every(ch => {
    if (!have[ch]) return false;
    have[ch] -= 1;
    return true;
  }));
}

// null ⇒ واژه‌ای باید کاشته شود یا تخته آرام/حل‌پذیر نمی‌ماند: برنامه‌ریز کامل
function planPreservedRefill(baseCells) {
  const remaining = state.targetWords.filter(word => !state.foundTargets.has(word));
  if (!lettersCoverWords(baseCells, remaining)) return null;
  // واژه‌ای که خودِ سقوط ساخته است با هیچ پرکننده‌ای از بین نمی‌رود
  if (scanLetterMatrix(cellsToLetterMatrix(baseCells)).length) return null;

  let reachChecks = 0;
  for (let attempt = 0; attempt < PRESERVE_FILL_ATTEMPTS && reachChecks < PRESERVE_REACH_CHECKS; attempt++) {
    const cells = cloneCells(baseCells);
    fillEmptyPlannedCells(cells, cells[0].length, Math.random, remaining);
    if (scanLetterMatrix(cellsToLetterMatrix(cells)).length) continue;
    reachChecks += 1;
    if (remaining.length && !hasProductiveTargetMove(cells, remaining, PRESERVE_REACH_SLIDES)) continue;
    lastRefillScrambleMoves = [];
    return cells;
  }
  return null;
}

/* ── ۷.۴الف — انفجار واژه‌ی هدف + گرانش ستونی + بازگشت همان حروف (Candy-Crush) ──
 * قرارداد سخت (IRONCLAD):
 *   ۱) فقط کاشی‌های واژه‌های «هدف»ِ یافته‌شده در همین حرکت منفجر می‌شوند (خانه‌ی
 *      مشترکِ دو هدف هم‌پوشان فقط یک‌بار شمرده می‌شود). واژه‌ی «خزانه» هرگز
 *      گرانش یا پر شدن ایجاد نمی‌کند و کاشی‌هایش سر جایشان می‌مانند.
 *   ۲) چندمجموعه‌ی حروف تخته ۱۰۰٪ حفظ می‌شود: removedLetters دقیقاً حروفِ خانه‌های
 *      منفجرشده است و دقیقاً همان حروف در خانه‌های خالیِ بالای ستون‌ها قرار می‌گیرند.
 *      هیچ حرف تازه/تصادفی هرگز ساخته یا تزریق نمی‌شود؛ هر آبجکت کاشی هم روی تخته
 *      باقی می‌ماند (فقط مختصات (r, c) کاشی‌ها به‌روز می‌شود، حرفشان هرگز عوض نمی‌شود).
 *   ۳) در هر ستون بازمانده‌ها به پایین ستون می‌افتند و ترتیب نسبیِ بالا→پایین‌شان
 *      دست‌نخورده حفظ می‌شود؛ خانه‌های خالی فقط در «بالای» هر ستون قرار می‌گیرند.
 *   ۴) پراکندگی حروفِ بازگشتی قطعی (seeded از level + تعداد واژه‌های یافته‌شده) است و:
 *      الف) هرگز واژه‌ی تازه‌یافته را در هیچ جای تخته به شکل آماده باقی نمی‌گذارد؛
 *      ب) از شکل‌گیریِ خودکار واژه‌های هدفِ باقی‌مانده (و واژه‌های خزانه) اجتناب می‌کند؛
 *      ج) همسایه‌های تکراریِ یکسان و ماندن حرف در همان جای قبلی را می‌شکند و پراکنده می‌چیند؛
 *      د) روی تخته‌ی منتخب راهنمای واقعیِ حل‌کننده (`findBestHintMove`) معتبر وجود دارد.
 *   ۵) منطق کاملاً همگام و قطعی است؛ پس از نشستن هیچ اسکن خودکاری (`collectNewMatches`
 *      یا `scoreMatch` غیرفعال) اجرا نمی‌شود، پس هیچ خزانه‌ای پاسیو جایزه نمی‌گیرد.
 * ==========================================================================*/
// ضرب‌آهنگ نرم و کشیده‌ی ~۱٬۵۵۰ms: ضربه ۱الف نمایش زرین با موج RTL (۴۲۰ms) →
// ضربه ۱ب پاپ مخملی و پرتاب گوی (۳۲۰ms؛ مجموع فاز ۱: ۷۴۰ms) → ضربه ۲ سقوط
// ابریشمی ستون‌ها با نشستن بالشتکی (پوشش ۸۱۰ms). منطق/چندمجموعه دست‌نخورده است.
const TARGET_BURST_MS = 740;             // فاز ۱ — نمایش زرین (۴۲۰ms) + پاپ مخملی (۳۲۰ms)
const TARGET_ANTICIPATION_MS = 420;      // ضربه ۱الف — هاله‌ی زرین + موج درخشش راست‌به‌چپ
const TARGET_ANTICIPATION_SCALE = 1.16;  // اوج lift/swell ضربه ۱الف (easeOutCubic)
const TARGET_ANTICIPATION_LIFT_MS = 180; // مدت بالاکشیدن هر کاشی در موج anticipation
const TARGET_ANTICIPATION_STEP_MS = 48;  // گام موج RTL هر حرف (۴۵–۵۰ms با سقف تمیز برای واژه‌های بلند)
const TARGET_POP_MAX_SCALE = 1.26;       // اوج بزرگ‌نمایی کاشی پیش از pop-dissolve
const TARGET_GRAVITY_MS = 810;           // پوشش فاز ۲ — سقوط وزنی + پر شدن موجی + نشستن بالشتکی
const TARGET_REFILL_STAGGER_MS = 85;     // گام تأخیر موجی بین ستون‌ها (با سقفِ جا شدن در ۸۱۰ms)
const TARGET_DROP_FLIGHT_MS = 520;       // پرواز سقوط هر کاشی: ~۳۳۰ms سرش وزنی + ~۱۹۰ms بالشتک
const TARGET_DROP_LAND_RATIO = 330 / 520; // نسبت برخورد به کف در پرواز (۳۳۰ از ۵۲۰ms)
const TARGET_CALM_BURST_MS = 140;        // کاهش حرکت: پاپ کوتاه و ترد (بدون موج/لرزش)
const TARGET_CALM_DROP_MS = 360;         // کاهش حرکت: سقوط کوتاه و ترد (بدون stagger/squash/لرزش)
const TARGET_MAX_EXHAUSTIVE_PERMS = 360; // سقف شمارش کامل جایگشت‌های یکتا برای k کوچک

// easeOutCubic محلی (مستقل از renderer) برای منحنی‌های انفجار/سقوط
function targetEaseOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

// RNG قطعی مستقل (FNV-1a + mulberry32) تا برنامه‌ریز هم‌حرفی کاملاً خالص و تکرارپذیر بماند
function targetScatterRng(seedStr) {
  const text = String(seedStr == null ? '' : seedStr);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = n => (n > 0 ? Math.floor(next() * n) : 0);
  return next;
}

// منحنی فرود ابریشمی: سرش وزنی easeInQuad تا برخورد با کف (۳۳۰ از ۵۲۰ms ≈ ۶۳٫۵٪
// پرواز)، سپس یک بالشتک میرای نرم که هرگز از کف عبور نمی‌کند.
function gravitySettleCurve(p) {
  const t = Number(p);
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  const floorT = TARGET_DROP_LAND_RATIO;
  if (t < floorT) {
    const u = t / floorT;
    return u * u;
  }
  const u = (t - floorT) / (1 - floorT);
  return 1 - 0.06 * Math.sin(Math.PI * u) * (1 - u);
}

// فشردگی بالشتکیِ حافظِ حجم در لحظه‌ی فرود (۱٫۰۹ × ۰٫۹۱) که در دنباله‌ی ~۱۹۰ms
// به‌نرمی به (۱,۱) برمی‌گردد؛ خارج از پنجره‌ی فرود دقیقاً (1,1).
function gravityLandingSquash(p) {
  const t = Number(p);
  const floorT = TARGET_DROP_LAND_RATIO;
  if (!(t >= floorT && t < 1)) return { scaleX: 1, scaleY: 1 };
  const u = (t - floorT) / (1 - floorT);
  const dip = Math.pow(Math.sin(Math.PI * u), 0.85);
  return { scaleX: 1 + 0.09 * dip, scaleY: 1 - 0.09 * dip };
}

function normalizeClearedCoordSet(clearedCells) {
  const set = new Set();
  if (!clearedCells) return set;
  const addOne = item => {
    if (item == null) return;
    if (typeof item === 'string') {
      const parts = item.split('.');
      const r = Number(parts[0]), c = Number(parts[1]);
      if (Number.isInteger(r) && Number.isInteger(c)) set.add(`${r}.${c}`);
    } else if (typeof item === 'object') {
      const r = Number(item.r), c = Number(item.c);
      if (Number.isInteger(r) && Number.isInteger(c)) set.add(`${r}.${c}`);
    }
  };
  if (typeof clearedCells.forEach === 'function') clearedCells.forEach(addOne);
  else if (Array.isArray(clearedCells)) clearedCells.forEach(addOne);
  return set;
}

// جست‌وجوی سریع و خالصِ راهنمای تک‌لغزشی / دولغزشی روی ماتریس نامزد — دقیقاً همان
// هسته‌ی عمق ۱ و عمق ۲ «findBestHintMove» (با همان collectHintTargetMoves و خطوط
// رشته‌ای)، بدون هزینه‌ی سنگین جست‌وجوی عمق ۳ هنگام عدم وجود مسیر.
function gravityHint12(matrix, unsolved, maxDepth) {
  if (!Array.isArray(unsolved) || !unsolved.length) return null;
  const nRows = matrix.length, nCols = matrix[0].length;
  if (!nRows || !nCols) return null;

  const baseLines = buildHintLines(matrix);
  const d1Map = collectHintTargetMoves(baseLines, nRows, unsolved);
  if (d1Map.size) {
    let best = null;
    for (const mv of d1Map.values()) {
      const finalMatrix = applyHintMoveToMatrix(matrix, mv);
      const words = mv.words.filter(word => letterMatrixHasWord(finalMatrix, word));
      if (!words.length) continue;
      const steps = Math.abs(mv.delta);
      if (!best || steps < best.steps) {
        best = {
          plan: [{ axis: mv.axis, index: mv.index, delta: mv.delta }],
          targetWord: words[0],
          word: words[0],
          depth: 1,
          steps
        };
      }
    }
    if (best) return best;
  }
  if (maxDepth < 2) return null;

  const moves = hintCanonicalMoves(nRows, nCols);
  const lines1 = cloneHintLines(baseLines);
  for (let i1 = 0; i1 < moves.length; i1++) {
    const m1 = moves[i1];
    applyHintMoveToLines(lines1, nRows, m1);
    const candMap = collectHintTargetMoves(lines1, nRows, unsolved);
    for (const m2 of candMap.values()) {
      if (m2.axis === m1.axis && m2.index === m1.index) continue;
      const mid1 = applyHintMoveToMatrix(matrix, { axis: m1.axis, index: m1.index, delta: m1.delta });
      const finalMatrix = applyHintMoveToMatrix(mid1, m2);
      const words = m2.words.filter(word => letterMatrixHasWord(finalMatrix, word));
      if (!words.length) continue;
      applyHintMoveToLines(lines1, nRows, { axis: m1.axis, index: m1.index, delta: -m1.delta });
      return {
        plan: [
          { axis: m1.axis, index: m1.index, delta: m1.delta },
          { axis: m2.axis, index: m2.index, delta: m2.delta }
        ],
        targetWord: words[0],
        word: words[0],
        depth: 2,
        steps: Math.abs(m1.delta) + Math.abs(m2.delta)
      };
    }
    applyHintMoveToLines(lines1, nRows, { axis: m1.axis, index: m1.index, delta: -m1.delta });
  }
  return null;
}

// اسکلت گرانش خالص روی ماتریس حروف: بازمانده‌ها در هر ستون به کف می‌افتند و خانه‌های
// خالی فقط در بالای ستون‌ها قرار می‌گیرند. removedLetters دقیقاً حروف خانه‌های حذف‌شده است.
function computeGravitySkeleton(baseMatrix, clearedCells) {
  const rows = Array.isArray(baseMatrix) ? baseMatrix.length : 0;
  const cols = rows && Array.isArray(baseMatrix[0]) ? baseMatrix[0].length : 0;
  const clearedSet = normalizeClearedCoordSet(clearedCells);
  const clearedCoords = [];
  clearedSet.forEach(key => {
    const parts = key.split('.');
    const r = Number(parts[0]), c = Number(parts[1]);
    if (r >= 0 && r < rows && c >= 0 && c < cols) clearedCoords.push({ r, c });
  });
  clearedCoords.sort((a, b) => (a.r - b.r) || (a.c - b.c));
  const removedLetters = clearedCoords.map(pos => String(baseMatrix[pos.r][pos.c] || ''));

  const gravityMatrix = Array.from({ length: rows }, () => new Array(cols).fill(''));
  const emptyTopSlots = [];
  const survivorMoves = [];
  const columnHoles = new Array(cols).fill(0);

  for (let c = 0; c < cols; c++) {
    const survivors = [];
    for (let r = 0; r < rows; r++) {
      if (!clearedSet.has(`${r}.${c}`)) {
        survivors.push({ letter: String(baseMatrix[r][c] || ''), fromR: r });
      }
    }
    const holes = rows - survivors.length;
    columnHoles[c] = holes;
    for (let r = 0; r < holes; r++) emptyTopSlots.push({ r, c, holesInColumn: holes });
    for (let i = 0; i < survivors.length; i++) {
      const toR = holes + i;
      gravityMatrix[toR][c] = survivors[i].letter;
      survivorMoves.push({ fromR: survivors[i].fromR, toR, c });
    }
  }
  emptyTopSlots.sort((a, b) => (a.r - b.r) || (a.c - b.c));
  return { rows, cols, clearedCoords, removedLetters, gravityMatrix, emptyTopSlots, survivorMoves, columnHoles };
}


// برنامه‌ریز خالص و قطعی جایگشت حروف بازگشتی روی خانه‌های خالی بالای ستون‌ها.
// خروجی ۱۰۰٪ JSON-safe و بدون هیچ تغییری در state یا آرایه‌های ورودی است.
function planTargetGravityDrop(baseMatrix, clearedCells, options) {
  const opts = options || {};
  const skel = computeGravitySkeleton(baseMatrix, clearedCells);
  const rows = skel.rows, cols = skel.cols;
  const gravityMatrix = skel.gravityMatrix;
  const emptyTopSlots = skel.emptyTopSlots;
  const survivorMoves = skel.survivorMoves;
  const columnHoles = skel.columnHoles;
  const removedLetters = Array.isArray(opts.removedLetters)
    ? opts.removedLetters.slice()
    : skel.removedLetters;

  const foundList = Array.from(new Set(
    (Array.isArray(opts.foundWords) ? opts.foundWords : []).filter(w => typeof w === 'string' && w)
  ));
  const foundSet = new Set(foundList);
  const remainingList = Array.from(new Set(
    (Array.isArray(opts.remainingWords) ? opts.remainingWords : []).filter(w =>
      typeof w === 'string' && w && !foundSet.has(w))
  ));
  const remainingSet = new Set(remainingList);
  const targetSet = new Set(
    (Array.isArray(opts.targetWords) && opts.targetWords.length ? opts.targetWords : foundList.concat(remainingList))
      .filter(w => typeof w === 'string' && w)
  );

  const k = Math.min(emptyTopSlots.length, removedLetters.length);
  const slots = emptyTopSlots.slice(0, k);
  const lettersPool = removedLetters.slice(0, k);

  const finalizeResult = (chosenMatrix, chosenLetters, extra) => {
    const assignments = [];
    const used = new Array(lettersPool.length).fill(false);
    for (let i = 0; i < slots.length; i++) {
      const letter = chosenLetters[i];
      let foundIndex = -1;
      for (let j = 0; j < lettersPool.length; j++) {
        if (!used[j] && lettersPool[j] === letter) { foundIndex = j; break; }
      }
      if (foundIndex === -1) foundIndex = i; // دفاعی؛ هرگز در جایگشت معتبر رخ نمی‌دهد
      used[foundIndex] = true;
      assignments.push(foundIndex);
    }
    return Object.assign({
      matrix: chosenMatrix,
      removedLetters: lettersPool.slice(),
      emptyTopSlots: slots.map(s => ({ r: s.r, c: s.c, holesInColumn: s.holesInColumn })),
      columnHoles: columnHoles.slice(),
      assignments,               // assignments[i] = اندیس حرف در removedLetters برای اسلات i
      survivorMoves,
      rows,
      cols
    }, extra || {});
  };

  if (!k || !rows || !cols) {
    return finalizeResult(gravityMatrix.map(row => row.slice()), [], {
      foundViolations: 0, remainingViolations: 0, bonusCount: 0, hintMove: null
    });
  }

  const slotBefore = slots.map(s => String(baseMatrix[s.r][s.c] || ''));

  // امتیاز ایستا: اولویت اول شکست واژه‌ی تازه‌یافته، دوم عدم ساخت هدف باقی‌مانده،
  // سپس شکستن همسایه‌های تکراری، پرهیز از خوشه‌ی تک‌حرفی در یک ستون و تغییر حرف اسلات‌ها
  const slotFlag = Array.from({ length: rows }, () => new Array(cols).fill(false));
  slots.forEach(s => { slotFlag[s.r][s.c] = true; });

  function evaluateStatic(letters) {
    const matrix = gravityMatrix.map(row => row.slice());
    for (let i = 0; i < slots.length; i++) matrix[slots[i].r][slots[i].c] = letters[i];

    let foundV = 0;
    for (let f = 0; f < foundList.length; f++) {
      if (letterMatrixHasWord(matrix, foundList[f])) foundV++;
    }
    let remV = 0;
    for (let m = 0; m < remainingList.length; m++) {
      if (letterMatrixHasWord(matrix, remainingList[m])) remV++;
    }

    let scatter = 0;
    for (let r = 0; r < rows; r++) {
      const flagRow = slotFlag[r];
      for (let c = 0; c < cols; c++) {
        const ch = matrix[r][c];
        if (!ch) continue;
        if (c + 1 < cols && matrix[r][c + 1] === ch) {
          scatter += (flagRow[c] || flagRow[c + 1]) ? 10 : 2;
        }
        if (r + 1 < rows && matrix[r + 1][c] === ch) {
          scatter += (flagRow[c] || slotFlag[r + 1][c]) ? 10 : 2;
        }
      }
    }

    for (let i = 0; i < slots.length; i++) {
      if (letters[i] === slotBefore[i]) scatter += 6;
      let priorSame = 0;
      for (let j = 0; j < i; j++) {
        if (slots[j].c === slots[i].c && letters[j] === letters[i]) priorSame++;
      }
      if (priorSame) scatter += 5 * priorSame;
    }

    const staticScore = foundV * 1e12 + remV * 1e9 + scatter;
    return { foundV, remV, scatter, staticScore, letters: letters.slice(), matrix, key: letters.join('|') };
  }

  const candidates = [];
  const seenKeys = new Set();
  const pushCandidate = letters => {
    const key = letters.join('|');
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    candidates.push(evaluateStatic(letters));
    return true;
  };

  // الف) شمارش کامل جایگشت‌های یکتا چندمجموعه تا سقف (برای هر کلمه‌ی ۳/۴/۵ حرفی تک‌هدف ⇒ ۱۰۰٪ کامل)
  const maxEx = Number.isFinite(opts.maxExhaustive) ? opts.maxExhaustive : TARGET_MAX_EXHAUSTIVE_PERMS;
  const countsMap = new Map();
  lettersPool.forEach(ch => countsMap.set(ch, (countsMap.get(ch) || 0) + 1));
  const uniqLetters = Array.from(countsMap.keys()).sort();
  const uniqCounts = uniqLetters.map(ch => countsMap.get(ch));
  const partial = new Array(k);
  let exhaustiveStopped = false;

  function enumerate(filledDepth) {
    if (exhaustiveStopped) return;
    if (filledDepth === k) {
      pushCandidate(partial);
      if (candidates.length >= maxEx) exhaustiveStopped = true;
      return;
    }
    for (let u = 0; u < uniqLetters.length; u++) {
      if (uniqCounts[u] <= 0) continue;
      uniqCounts[u]--;
      partial[filledDepth] = uniqLetters[u];
      enumerate(filledDepth + 1);
      uniqCounts[u]++;
      if (exhaustiveStopped) return;
    }
  }
  if (k <= 9) enumerate(0); else exhaustiveStopped = true;

  // ب) اگر فضای جایگشت بزرگ بود، نمونه‌های درهم ریخته‌شده با بذر قطعی + بهینه‌سازی محلی
  const rng = targetScatterRng(opts.seed || 'target-gravity-scatter');
  const shuffleCopy = arr => {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  };
  if (exhaustiveStopped) {
    for (let n = 0; n < 224; n++) pushCandidate(shuffleCopy(lettersPool));
    candidates.sort((a, b) => (a.staticScore - b.staticScore) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const seeds = candidates.slice(0, 6);
    for (const seed of seeds) {
      let cur = seed.letters.slice();
      let curScore = seed.staticScore;
      for (let it = 0; it < 120; it++) {
        const a = rng.int(k), b = rng.int(k);
        if (a === b || cur[a] === cur[b]) continue;
        const next = cur.slice();
        const tmp = next[a]; next[a] = next[b]; next[b] = tmp;
        const scored = evaluateStatic(next);
        if (scored.staticScore < curScore) {
          cur = next;
          curScore = scored.staticScore;
          pushCandidate(cur);
        }
      }
    }
  }

  candidates.sort((a, b) => (a.staticScore - b.staticScore) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const zeroViolation = candidates.filter(c => c.foundV === 0 && c.remV === 0);
  const hintPool = (zeroViolation.length ? zeroViolation : candidates).slice(0, 160);
  hintPool.sort((a, b) => (a.scatter - b.scatter) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  let chosen = hintPool[0];
  let chosenHint = null;
  const wantHints = opts.checkHints !== false && remainingList.length > 0;
  if (wantHints) {
    // سقف‌های شمارشیِ سخت برای اینکه کل منطق حتی در بدترین حالت کمتر از یک فریمِ طولانی بماند
    const d1Limit = Math.min(hintPool.length, 48);
    for (let i = 0; i < d1Limit && !chosenHint; i++) {
      const h = gravityHint12(hintPool[i].matrix, remainingList, 1);
      if (h) { chosen = hintPool[i]; chosenHint = h; }
    }
    if (!chosenHint) {
      const d2Limit = Math.min(hintPool.length, 24);
      for (let i = 0; i < d2Limit && !chosenHint; i++) {
        const h = gravityHint12(hintPool[i].matrix, remainingList, 2);
        if (h) { chosen = hintPool[i]; chosenHint = h; }
      }
    }
    if (!chosenHint) {
      const d3Limit = Math.min(hintPool.length, Number.isFinite(opts.maxD3Scan) ? opts.maxD3Scan : 4);
      for (let i = 0; i < d3Limit && !chosenHint; i++) {
        const h = gravityHint3Pure(hintPool[i].matrix, remainingList);
        if (h) { chosen = hintPool[i]; chosenHint = h; }
      }
    }
  }

  let chosenBonusCount = 0;
  const chosenFoundMatches = scanLetterMatrix(chosen.matrix);
  for (let m = 0; m < chosenFoundMatches.length; m++) {
    if (!targetSet.has(chosenFoundMatches[m].word)) chosenBonusCount++;
  }


  return finalizeResult(chosen.matrix, chosen.letters, {
    foundViolations: chosen.foundV,
    remainingViolations: chosen.remV,
    bonusCount: chosenBonusCount,
    hintMove: chosenHint ? { plan: chosenHint.plan.map(s => ({ axis: s.axis, index: s.index, delta: s.delta })), targetWord: chosenHint.targetWord || chosenHint.word || '' } : null,
    hintChecked: !!chosenHint,
    remainingTargets: remainingList.slice()
  });
}

// بررسی خالصِ وجود مسیر عمق ۳ با همان هسته‌ی دقیق findBoundedDepth3HintPlan (بدون
// دست‌زدن به state.grid و بدون اسکن عمق ۴)؛ هر نتیجه‌ی غیر null تضمین می‌کند
// findBestHintMove روی همین ماتریس هم حتماً یک نقشه‌ی معتبر برمی‌گرداند.
function gravityHint3Pure(matrix, remainingList) {
  if (!Array.isArray(remainingList) || !remainingList.length) return null;
  const nRows = matrix.length, nCols = matrix[0].length;
  if (!nRows || !nCols) return null;
  const unsolved = filterReachableHintTargets(matrix, remainingList)
    .filter(word => !letterMatrixHasWord(matrix, word));
  if (!unsolved.length) return null;
  const moves = hintCanonicalMoves(nRows, nCols);
  const moveOrder = new Map();
  moves.forEach((move, i) => moveOrder.set(`${move.axis}|${move.index}|${move.delta}`, i));
  const baseLines = buildHintLines(matrix);
  const baseWords = new Set(scanLetterMatrix(matrix).map(match => normalizeWord(match.word)));
  const bonusFor = hintBonusCounter(baseWords);
  const cand = findBoundedDepth3HintPlan(matrix, baseLines, unsolved, moves, moveOrder, bonusFor);
  if (!cand) return null;
  const finalized = finalizeHintCandidate(cand, matrix);
  return {
    plan: finalized.plan.map(s => ({ axis: s.axis, index: s.index, delta: s.delta })),
    targetWord: finalized.targetWord,
    word: finalized.word || finalized.targetWord,
    depth: finalized.plan.length
  };
}

// اعمال همگام و قطعی گرانش + بازگشت همان حروف روی state.grid با همان آبجکت‌های کاشی.
// تغییر حرف هر کاشی هرگز اتفاق نمی‌افتد؛ فقط مختصات (r, c) کاشی‌ها عوض می‌شود و
// خروجی شامل توصیف حرکت‌ها برای انیمیشن فرود است. onSettled بلافاصله و همگام صدا زده می‌شود.
function applyGravityAndRefill(onSettled, options) {
  const opts = options || {};
  const startedAt = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const nRows = getBoardRows();
  const nCols = getBoardCols();

  const clearedSet = normalizeClearedCoordSet(opts.clearedCoords || opts.clearedKeys);
  const clearedCoords = [];
  clearedSet.forEach(key => {
    const parts = key.split('.');
    const r = Number(parts[0]), c = Number(parts[1]);
    if (r >= 0 && r < nRows && c >= 0 && c < nCols) clearedCoords.push({ r, c });
  });
  clearedCoords.sort((a, b) => (a.r - b.r) || (a.c - b.c));

  if (!clearedCoords.length) {
    lastRefillAutoReshuffled = false;
    lastRefillMode = 'static';
    lastRefillSilentMutations = 0;
    lastRefillPlanMs = 0;
    lastRefillScrambleMoves = [];
    if (onSettled) onSettled();
    else finishCascade();
    return { matrix: boardLetterMatrix(), dropItems: [], landingTicks: [], removedLetters: [] };
  }

  const oldGrid = state.grid.map(row => row.slice());
  const beforeMatrix = boardLetterMatrix();
  const oldRowByTile = new Map();
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (oldGrid[r][c]) oldRowByTile.set(oldGrid[r][c], r);
    }
  }

  // کاشی‌های حذف‌شده به همان ترتیب (r,c) که برنامه‌ریز حروف را چیده است:
  // k = ۰ بازمانده‌ها، اسلات i به کاشی clearedTiles[assignments[i]] واگذار می‌شود
  const sortedClearedTiles = clearedCoords.map(pos => oldGrid[pos.r][pos.c]);
  const clearedTileSet = new Set(sortedClearedTiles);
  const removedLetters = sortedClearedTiles.map(t => (t && t.letter) || '');

  const defaultRemaining = (Array.isArray(state.targetWords) ? state.targetWords : [])
    .filter(w => !state.foundTargets.has(w));
  const remainingWords = Array.isArray(opts.remainingWords) ? opts.remainingWords : defaultRemaining;
  const foundWords = Array.isArray(opts.foundWords) ? opts.foundWords : [];

  const boardKey = beforeMatrix.map(row => row.join('')).join('|');
  const seed = opts.seed || `gravity:${state.level}:${state.foundTargets.size}:${state.boardNonce}:${boardKey}`;

  const plan = planTargetGravityDrop(beforeMatrix, clearedCoords, {
    foundWords,
    remainingWords,
    targetWords: state.targetWords,
    removedLetters,
    seed,
    checkHints: opts.checkHints,
    maxD3Scan: opts.maxD3Scan
  });

  // چیدمان نهایی آبجکت‌های کاشی در nextGrid — هیچ آبجکت تازه یا حرف تازه‌ای ساخته نمی‌شود
  const nextGrid = Array.from({ length: nRows }, () => new Array(nCols).fill(null));
  for (const move of plan.survivorMoves) {
    const tile = oldGrid[move.fromR] && oldGrid[move.fromR][move.c];
    if (!tile) continue;
    tile.r = move.toR;
    tile.c = move.c;
    nextGrid[move.toR][move.c] = tile;
  }
  for (let i = 0; i < plan.emptyTopSlots.length; i++) {
    const slot = plan.emptyTopSlots[i];
    const tileIndex = plan.assignments[i];
    const tile = sortedClearedTiles[tileIndex];
    if (!tile) continue;
    tile.r = slot.r;
    tile.c = slot.c;
    nextGrid[slot.r][slot.c] = tile;
  }
  // تور دفاعی: در هر صورت تمام آبجکت‌های کاشی دقیقاً یک‌بار روی تخته می‌نشینند
  const placedTiles = new Set();
  nextGrid.forEach(row => row.forEach(t => { if (t) placedTiles.add(t); }));
  const unplaced = sortedClearedTiles.filter(t => t && !placedTiles.has(t));
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (nextGrid[r][c]) continue;
      const spare = unplaced.pop();
      if (spare) {
        spare.r = r;
        spare.c = c;
        nextGrid[r][c] = spare;
      }
    }
  }

  // رتبه‌ی ستون‌های دارای بازگشت برای stagger موجی قطعی (۰ تا ۲۴۰ms)
  const refillCols = [];
  for (let c = 0; c < nCols; c++) if (plan.columnHoles[c] > 0) refillCols.push(c);
  const colRank = new Array(nCols).fill(0);
  refillCols.forEach((c, rank) => { colRank[c] = rank; });

  const dropItems = [];
  const tickByColumn = new Map();
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const tile = nextGrid[r][c];
      if (!tile) continue;
      tile.matched = false;
      tile.locked = false;
      tile.flash = 0;
      tile.morph = 0;
      tile.bonusMatch = false;
      tile.bonusShimmer = 0;
      tile.scale = 1;
      tile.scaleY = 1;
      tile.yOffset = 0;
      tile.alpha = 1;

      const isReturning = clearedTileSet.has(tile);
      const startOffsetRows = isReturning
        ? plan.columnHoles[c]
        : Math.max(0, r - (oldRowByTile.has(tile) ? oldRowByTile.get(tile) : r));
      if (!isReturning && startOffsetRows <= 0) continue;

      const delayMs = isReturning ? Math.min(colRank[c], 4) * TARGET_REFILL_STAGGER_MS : 0;
      dropItems.push({
        tile,
        toR: r,
        c,
        isReturning,
        startOffsetRows,
        delayMs,
        durationMs: TARGET_DROP_FLIGHT_MS
      });
      const landAt = delayMs + TARGET_DROP_FLIGHT_MS * 0.60;
      if (!tickByColumn.has(c) || landAt < tickByColumn.get(c)) tickByColumn.set(c, landAt);
    }
  }

  state.grid = nextGrid;
  lastRefillAutoReshuffled = false;
  lastRefillMode = 'gravity-scatter';
  lastRefillSilentMutations = 0;
  lastRefillScrambleMoves = [];
  const endedAt = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  lastRefillPlanMs = Math.max(0, Math.round((endedAt - startedAt) * 100) / 100);

  const landingTicks = Array.from(tickByColumn.keys()).map(c => ({
    atMs: Math.round(tickByColumn.get(c) * 10) / 10,
    step: colRank[c] % 8
  })).sort((a, b) => (a.atMs - b.atMs) || (a.step - b.step));

  if (typeof onSettled === 'function') onSettled();
  return {
    matrix: boardLetterMatrix(),
    removedLetters: plan.removedLetters,
    emptyTopSlots: plan.emptyTopSlots,
    columnHoles: plan.columnHoles,
    foundViolations: plan.foundViolations,
    remainingViolations: plan.remainingViolations,
    bonusCount: plan.bonusCount,
    hintMove: plan.hintMove,
    dropItems,
    landingTicks
  };
}


/********************************************************************
 * ۷.۴ب — تور ایمنی ضد بن‌بست در قاعده‌ی «تخته‌ی ثابت»
 *  ----------------------------------------------------------------------------
 *  چون هیچ کاشی‌ای حذف یا جایگزین نمی‌شود، هیچ «موج تازه‌ای» وسط مرحله کاشته
 *  نمی‌شود. مولد تخته (js/state.js) از ابتدا چندمجموعه‌ای از حروف را تضمین
 *  می‌کند که ساخت همه‌ی هدف‌های مرحله را ممکن می‌کند؛ پس این تور فقط ممیزی
 *  می‌کند و هرگز حرفی به تخته اضافه یا از آن کم نمی‌کند.
 ********************************************************************/
let lastWaveRefillInfo = null;

// تبار تخته: آیا هدف‌های فعلی همان هدف‌هایی هستند که loadLevel روی این تخته نشانده؟
// (تخته‌های ساختگیِ تست‌ها یا چالش شبانه که هدف‌هایشان بیرون از loadLevel عوض شده
// هرگز بازنویسی نمی‌شوند.)
function stageProvenanceMatches() {
  const provenance = state.stageProvenance;
  if (!provenance || !Array.isArray(provenance.targets)) return false;
  if (provenance.level !== state.level) return false;
  const targets = state.targetWords || [];
  if (provenance.targets.length !== targets.length) return false;
  for (let i = 0; i < targets.length; i++) {
    if (provenance.targets[i] !== targets[i]) return false;
  }
  return true;
}

// تور ایمنی (قاعده‌ی «تخته‌ی ثابت»): فقط ممیزیِ چندمجموعه‌ی ثابت تخته.
// اگر همه‌ی هدف‌های حل‌نشده از همین کاشی‌ها ساختنی باشند (قرارداد تخته‌های
// تولیدشده) ⇒ false. اگر تخته‌ی زنده‌ی ناتمامی حرفِ هدفی را کم داشته باشد،
// این تور به‌هیچ‌وجه کاشی/حرف تازه تزریق نمی‌کند و فقط false برمی‌گرداند؛
// خروجی true فقط وقتی است که واقعاً چیزی روی تخته عوض شود (هرگز).
function ensureBoardSolvable(options) {
  const opts = options || {};
  try {
    if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return false;
    if (state.level === 1) return false;   // درس دست‌ساز مرحله‌ی ۱ دست‌نخورده می‌ماند
    if (!stageProvenanceMatches()) return false;
    const targets = Array.isArray(state.targetWords) ? state.targetWords : [];
    if (!targets.length) return false;
    const found = state.foundTargets instanceof Set ? state.foundTargets : new Set(state.foundTargets || []);
    const unsolved = targets.filter(word => !found.has(word));
    if (!unsolved.length) return false;
    if (!Array.isArray(state.grid) || !state.grid.length) return false;
    const grid = boardLetterMatrix();
    if (hasFormableUnsolvedTarget(grid, targets, found)) return false;
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[چرخ‌واژه] تخته‌ی ثابت حرف لازم برای هدف‌های باقی‌مانده را ندارد:', unsolved.join('، '), opts.source || '');
    }
    return false;
  } catch (err) {
    console.error('[چرخ‌واژه] ممیزی تخته‌ی ثابت ناموفق بود:', err);
    return false;
  }
}

// اعمال جابجایی حلقوی (Wrap-around) روی ردیف یا ستون
let hintSlideCommitSeq = 0;
let lastHintSlideCommit = null;

function applyCyclicShift(axis, index, steps, options) {
  const opts = options || {};
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  const span = axis === 'ROW' ? nCols : nRows;
  if (!span) return;
  const modSteps = ((steps % span) + span) % span;
  if (!opts.passive) lastSlideContext = null;
  if (modSteps === 0) return;

  const beforeLetters = [];
  if (axis === 'ROW') {
    if (index < 0 || index >= nRows || !Array.isArray(state.grid[index])) return;
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[index][c];
      beforeLetters.push(tile && tile.letter ? tile.letter : '');
    }
    const oldRow = state.grid[index].slice();
    for (let c = 0; c < nCols; c++) {
      const newCol = (c + modSteps) % nCols;
      state.grid[index][newCol] = oldRow[c];
      if (state.grid[index][newCol]) {
        state.grid[index][newCol].r = index;
        state.grid[index][newCol].c = newCol;
      }
    }
  } else {
    if (index < 0 || index >= nCols) return;
    for (let r = 0; r < nRows; r++) {
      const tile = state.grid[r] && state.grid[r][index];
      beforeLetters.push(tile && tile.letter ? tile.letter : '');
    }
    const oldCol = [];
    for (let r = 0; r < nRows; r++) oldCol.push(state.grid[r][index]);
    for (let r = 0; r < nRows; r++) {
      const newRow = (r + modSteps) % nRows;
      state.grid[newRow][index] = oldCol[r];
      if (state.grid[newRow][index]) {
        state.grid[newRow][index].r = newRow;
        state.grid[newRow][index].c = index;
      }
    }
  }

  // خانه‌هایی که حرفشان در همین لغزش واقعاً عوض شد: کل خط لغزش‌خورده به‌علاوه‌ی
  // هر خانه‌ی تقاطع که حرفش با قبل فرق کرده است. اسکن بعدی فقط همین‌ها را
  // «تحت تأثیر بازیکن» می‌داند.
  const changed = new Set();
  if (axis === 'ROW') {
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[index] && state.grid[index][c];
      const after = tile && tile.letter ? tile.letter : '';
      if (after !== beforeLetters[c]) changed.add(`${index}.${c}`);
    }
  } else {
    for (let r = 0; r < nRows; r++) {
      const tile = state.grid[r] && state.grid[r][index];
      const after = tile && tile.letter ? tile.letter : '';
      if (after !== beforeLetters[r]) changed.add(`${r}.${index}`);
    }
  }
  if (!opts.passive) {
    slideContextSeq += 1;
    lastSlideContext = {
      seq: slideContextSeq,
      axis,
      index,
      steps: modSteps,
      changed
    };
    if (typeof notePlayerInteraction === 'function') notePlayerInteraction('slide');
    if (typeof dismissLevelTwoMicroTip === 'function') dismissLevelTwoMicroTip();
  }

  // هر لغزش واقعی روی state.grid یک‌بار وارد منطق راهنما می‌شود؛ consumeHintSwipe
  // هم در مسیر UI صدا زده می‌شود و شماره‌ی commit مشترک از کم‌شدن دوباره جلو می‌گیرد.
  hintSlideCommitSeq += 1;
  lastHintSlideCommit = { seq: hintSlideCommitSeq, axis, index, steps };
  noteHintSlideCommitted(axis, index, steps, hintSlideCommitSeq);
}


/********************************************************************
 * ۹. قدرت‌های کمکی (کشف حرف، راهنمای هوشمند، چینش مجدد)
 ********************************************************************/
/* ── ۱. کشف حرف (۴۰ سکه): آشکارسازی ۱ تا ۲ حرف راهنما در سینی هدف ─────
 * بدون حل خودکار واژه: هر تپ فقط ۱ حرف (واژه‌ی ۳ حرفی) یا حداکثر ۲ حرف
 * (واژه‌ی ۴/۵ حرفی) را در کارت هدف روشن می‌کند و همیشه دست‌کم یک حرف
 * پنهان می‌ماند تا بازیکن خودش واژه را روی تخته بسازد. نه امتیازی ثبت
 * می‌شود، نه کاشی‌ای می‌شکند/پر می‌شود و نه پیروزی مرحله اجرا می‌شود.
 * ────────────────────────────────────────────────────────────────────── */
function revealWordCost() {
  // economy.js دیرتر از این فایل بارگذاری می‌شود؛ مقدار در زمان کلیک خوانده می‌شود
  return typeof POWER_UP_COSTS === 'object' && POWER_UP_COSTS ? POWER_UP_COSTS.reveal : 40;
}

// انتخاب نوبتی (Round-Robin / Breadth-First) واژه‌ی هدف بعدی برای «کشف حرف»:
//   ۱) دور اول: نخستین واژه‌ی واجد شرایط که هنوز هیچ حرف راهنمایی ندارد.
//   ۲) دورهای بعد: واژه‌ی واجد شرایط با کمترین تعداد دور آشکارسازی، به ترتیب
//      سینی هدف؛ و هرگز همان واژه‌ی تپ قبلی تا وقتی گزینه‌ی دیگری وجود دارد.
function nextClueTargetWord() {
  const words = state.targetWords || [];
  const eligible = [];
  const seen = new Set();

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const key = normalizeWord(String(word || ''));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (state.foundTargets && (state.foundTargets.has(word) || state.foundTargets.has(key))) continue;
    if (state.claimedWords && state.claimedWords.has(key)) continue;
    const revealed = revealedClueIndices(word);
    const maxReveal = Math.max(0, key.length - 1);
    if (revealed.length >= maxReveal) continue;
    eligible.push({
      word,
      key,
      index: i,
      clues: revealed.length,
      passes: revealedCluePassCount(word)
    });
  }

  if (!eligible.length) return null;

  // دور اول: واژه‌های بدون هیچ حرف راهنما، به ترتیب سینی هدف
  const unrevealed = eligible.find(item => item.clues === 0);
  if (unrevealed) return unrevealed.word;

  // دورهای بعد: کمترین تعداد دور آشکارسازی، سپس ترتیب سینی هدف
  eligible.sort((a, b) => a.passes - b.passes || a.index - b.index);

  // هرگز همان واژه‌ی تپ قبلی را پشت‌سرهم انتخاب نکن (اگر گزینه‌ی دیگری هست)
  const lastKey = state.lastRevealedClueWord || null;
  if (lastKey && eligible.length > 1 && eligible[0].key === lastKey) {
    return eligible[1].word;
  }
  return eligible[0].word;
}

// انتخاب متوازنِ اندیس‌های تازه: ۳ حرفی ⇒ ۱ حرف، ۴/۵ حرفی ⇒ تا ۲ حرف
function pickClueIndices(word, alreadyRevealed, count) {
  const len = word.length;
  const revealedSet = new Set(alreadyRevealed);
  const unrevealed = [];
  for (let i = 0; i < len; i++) {
    if (!revealedSet.has(i)) unrevealed.push(i);
  }
  const picks = [];
  if (count <= 1) {
    if (unrevealed.length) picks.push(unrevealed[Math.floor((unrevealed.length - 1) / 2)]);
  } else {
    for (let k = 0; k < unrevealed.length && picks.length < count; k += 2) picks.push(unrevealed[k]);
    for (let k = 1; k < unrevealed.length && picks.length < count; k += 2) picks.push(unrevealed[k]);
  }
  return picks.sort((a, b) => a - b);
}

function triggerRevealWord(options) {
  // اجرای رایگان پس از ویدیوی جایزه‌دار: هیچ سکه/موجودی‌ای کسر نمی‌شود ({free:true})
  const freeAd = !!(options && options.free === true);
  // چالش شبانه: هیچ قدرت کمکی مجاز نیست (رقابت ۱۰۰٪ عادلانه)
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  // تخته در حال انیمیشن/قفل است ⇒ ضربه نادیده گرفته می‌شود
  if (state.mode !== 'IDLE' || state.inputLocked) return;

  // واژه‌ی هدفِ بعدی طبق چرخش نوبتی (Round-Robin) روی واژه‌های واجد شرایط
  const word = nextClueTargetWord();
  if (!word) {
    showToast('همه‌ی حروف راهنمای این مرحله باز شده‌اند', 'info');
    return;
  }

  // نخست قابلیت اجرا سنجیده می‌شود تا برای اقدام بی‌اثر، تبلیغ پیشنهاد نشود
  const key = normalizeWord(word);
  const already = revealedClueIndices(word);
  const maxTotal = Math.max(0, word.length - 1);
  const perTap = word.length <= 3 ? 1 : 2;
  const count = Math.min(perTap, maxTotal - already.length);
  const picks = count > 0 ? pickClueIndices(word, already, count) : [];
  if (!picks.length) {
    showToast('همه‌ی حروف راهنمای این مرحله باز شده‌اند', 'info');
    return;
  }

  // «کشف حرف» رایگان (گنجینه‌ی آغازین / جیره‌ی روزانه‌ی اشتراک) پیش از ۴۰ سکه مصرف می‌شود
  const freeLeft = typeof getFreeReveals === 'function' ? getFreeReveals() : 0;
  const cost = revealWordCost();
  if (!freeAd && freeLeft <= 0 && state.coins < cost) {
    // سکه ناکافی: قرص شناور «تماشا» (یا پیام سقف مرحله) — هرگز مودال تمام‌صفحه؛
    // خط «سکه کافی نیست» داخل همان قرص می‌نشیند، پس توست مرکزی فقط وقتی قرص باز نشد می‌آید
    const offer = typeof offerRewardedBooster === 'function' ? offerRewardedBooster('reveal') : false;
    if (offer === 'pill' || offer === 'cap') return;
    showToast(`سکه کافی نیست! (${toPersianNum(cost)} سکه نیاز است)`, 'warn');
    return;
  }

  // یک «کشف حرف» رایگان از موجودی کم می‌شود؛ اگر موجودی نبود، ۴۰ سکه از مسیر
  // اقتصاد کسر می‌شود (موجودی + ذخیره‌ی بی‌درنگ). اجرای ویدیویی هیچ‌کدام را لمس نمی‌کند.
  const usedFree = !freeAd && freeLeft > 0 && typeof consumeFreeReveal === 'function' && consumeFreeReveal();
  if (!freeAd && !usedFree && !spendEconomyCoins(cost)) {
    triggerHaptic('warning');
    showToast(`سکه کافی نیست! (${toPersianNum(cost)} سکه نیاز است)`, 'warn');
    return;
  }

  if (!state.revealedClues || typeof state.revealedClues !== 'object' || Array.isArray(state.revealedClues)) {
    state.revealedClues = {};
  }
  state.revealedClues[key] = already.concat(picks).sort((a, b) => a - b).slice(0, maxTotal);
  state.lastRevealedClueWord = key;
  if (typeof noteVictoryAssistance === 'function') noteVictoryAssistance();
  flushProgress();   // حروف راهنمای تازه و سکه‌ی کسرشده بی‌درنگ روی دیسک می‌نشینند
  // «کشف حرف» وضعیت راهنمای فعال را عوض می‌کند: بنر/هایلایت کهنه باید فوراً پاک شود
  clearActiveHint();

  // فقط خانه‌های تازه‌روشده‌ی همان واژه در سینی هدف روشن و جشن می‌شوند؛
  // تخته، امتیاز، foundTargets و جریان پیروزی دست‌نخورده می‌مانند.
  updateHUD();
  if (typeof playClueRevealVfx === 'function') {
    playClueRevealVfx(word, picks);
  } else {
    SFX.piggySparkle();
    triggerHaptic('medium');
  }
  // تور ایمنی ضد بن‌بست: «کشف حرف» تخته را عوض نمی‌کند، اما اگر تخته حروفِ هیچ
  // هدفِ حل‌نشده‌ای را نداشته باشد، همین‌جا موج تازه می‌نشیند تا راهنما بی‌اثر نماند.
  if (typeof notePlayerInteraction === 'function') notePlayerInteraction('reveal');
  ensureBoardSolvable({ source: 'reveal' });
}

/* ── ۲. راهنمای هوشمند (۲۰ سکه) ────────────────────────────────────────
 *  جست‌وجوی چندحرکتیِ هدف‌محور (نه تک‌خطیِ صرف):
 *    ۱) عمق ۱ — یک لغزش تک‌خطی که مستقیماً یک واژه‌ی هدفِ حل‌نشده را کامل کند.
 *    ۲) عمق ۲ — دنباله‌ی «حرکت روی خط A ← حرکت روی خط B متمایز» که در حرکت
 *       دوم هدف را کامل کند؛ حالت میانیِ بدون واژه‌ی جایزه و کوتاه‌ترین گام‌ها
 *       ترجیح شدید دارند.
 *    ۳) عمق ۳ / وارونِ دنباله‌ی برهم‌زدن — برای تخته‌های ۳لغزشی (قله‌های ۴۱+).
 *  اگر هیچ مسیر هدف‌محوری در عمق مجاز نباشد، null برمی‌گردد؛ هرگز واژه‌ی
 *  جایزه یا حرکتِ بی‌هدف به‌عنوان راهنما پیشنهاد نمی‌شود (حلقه‌ی بی‌پایان
 *  خزانه از ریشه غیرممکن است). جست‌وجو قطعی و کران‌دار است تا UI قفل نکند.
 * ────────────────────────────────────────────────────────────────────── */
const HINT_COST = 20;
const HINT_MAX_FREE_RECOMPUTES = 2;       // سقف بازمحاسبه‌ی رایگان به‌ازای هر راهنمای پولی
const HINT_DEPTH3_NODE_BUDGET = 4000;     // سقف ارزیابی نامزدها در عمق ۳ (قطعی)
const HINT_DEPTH3_STATE_BUDGET = 1600;    // سقف وضعیت‌های دوحرکتیِ بررسی‌شده در عمق ۳

// آخرین حرکتِ راهنما: تکرارِ عین همان حرکت پشت‌سرهم کم‌ارزش می‌شود
// (level/nonce هم ثبت می‌شوند تا حافظه به مرحله‌ی بعد سرایت نکند)
let lastHintMove = null;
// تازه‌ترین دنباله‌ی برهم‌زدنِ تخته‌ی مرحله (برای وارون‌سازی سریع در عمق ۳)
let lastBoardScramble = null;

function rememberBoardScramble(levelNum, nonce, moves) {
  lastBoardScramble = {
    level: levelNum,
    nonce: nonce || 0,
    moves: Array.isArray(moves)
      ? moves.map(m => ({ axis: m.axis, index: m.index, steps: m.steps }))
      : []
  };
}

// حروف تخته به‌صورت ماتریس خام (همان چیزی که اسکنر بازی می‌خواند)
function boardLetterMatrix() {
  const matrix = [];
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  for (let r = 0; r < nRows; r++) {
    const row = [];
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[r] && state.grid[r][c];
      row.push(tile ? tile.letter : '');
    }
    matrix.push(row);
  }
  return matrix;
}

// لغزش حلقویِ یک ردیف/ستون روی یک ماتریس موقت (بدون دست‌زدن به state.grid):
// ردیف‌ها modulo cols و ستون‌ها modulo rows.
function shiftLetterMatrix(base, axis, index, dir, steps) {
  const nRows = Array.isArray(base) ? base.length : 0;
  const nCols = nRows && Array.isArray(base[0]) ? base[0].length : nRows;
  const out = base.map(row => row.slice());
  const span = axis === 'ROW' ? nCols : nRows;
  if (!span) return out;
  const k = (((dir * steps) % span) + span) % span;
  if (!k) return out;

  if (axis === 'ROW') {
    if (!base[index]) return out;
    const old = base[index].slice();
    for (let c = 0; c < nCols; c++) out[index][(c + k) % nCols] = old[c];
  } else {
    if (index < 0 || index >= nCols) return out;
    for (let r = 0; r < nRows; r++) out[(r + k) % nRows][index] = base[r][index];
  }
  return out;
}

// ── کمکی‌های جست‌وجوی چندحرکتیِ راهنما ──────────────────────────────────
// ماتریس حروف را به رشته‌های خطی (ردیف راست‌به‌چپ، ستون بالا‌به‌پایین) تبدیل
// می‌کند؛ همان جهتی که اسکنر بازی می‌خواند.
function hintMatrixKey(matrix) {
  let key = '';
  for (let r = 0; r < matrix.length; r++) key += matrix[r].join('') + '|';
  return key;
}

// آیا واژه دقیقاً به‌صورت پیوسته در یکی از ردیف‌ها/ستون‌ها دیده می‌شود؟
function letterMatrixHasWord(matrix, word) {
  const nRows = Array.isArray(matrix) ? matrix.length : 0;
  const nCols = nRows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const L = word.length;
  if (!nRows || !nCols || !L) return false;

  for (let r = 0; r < nRows; r++) {
    const row = matrix[r];
    for (let s = 0; s + L <= nCols; s++) {
      let ok = true;
      for (let k = 0; k < L; k++) {
        if (row[nCols - 1 - s - k] !== word[k]) { ok = false; break; }
      }
      if (ok) return true;
    }
  }
  for (let c = 0; c < nCols; c++) {
    for (let s = 0; s + L <= nRows; s++) {
      let ok = true;
      for (let k = 0; k < L; k++) {
        if (matrix[s + k][c] !== word[k]) { ok = false; break; }
      }
      if (ok) return true;
    }
  }
  return false;
}

// همه‌ی حرکت‌های تک‌خطیِ کانونیک (کوتاه‌ترین گام علامت‌دار) روی تخته‌ی nRows×nCols:
// ردیف‌ها حلقه‌ی nColsتایی دارند (شاخص 0..nRows-1) و ستون‌ها حلقه‌ی nRowsتایی (شاخص 0..nCols-1).
// فراخوانی تک‌آرگومانی hintCanonicalMoves(N) مثل قبل تخته‌ی N×N می‌سازد.
function hintCanonicalMoves(nRows, nCols) {
  const rCount = Math.max(1, Math.floor(nRows || gridSize || 3));
  const cCount = Math.max(1, Math.floor(nCols || rCount));
  const moves = [];
  ['ROW', 'COL'].forEach(axis => {
    const lineCount = axis === 'ROW' ? rCount : cCount;
    const ringLen = axis === 'ROW' ? cCount : rCount;
    const maxSteps = Math.max(1, Math.floor(ringLen / 2));
    for (let index = 0; index < lineCount; index++) {
      for (const dir of [1, -1]) {
        for (let steps = 1; steps <= maxSteps; steps++) {
          moves.push({ axis, index, dir, steps, delta: dir * steps });
        }
      }
    }
  });
  return moves;
}

// کوتاه‌ترین دلتای علامت‌دار معادل یک جابجایی خام روی حلقه‌ی Nتایی
function canonicalHintDelta(rawDelta, N) {
  const d = ((rawDelta % N) + N) % N;
  if (!d) return 0;
  const neg = d - N;
  if (Math.abs(neg) < d) return neg;
  if (Math.abs(neg) > d) return d;
  return rawDelta < 0 ? neg : d;   // نیم‌دور روی N زوج: علامت خام حفظ می‌شود
}

// وضعیت رشته‌ای تخته برای پیمایش سریعِ عمق ۲ و ۳ (بدون کپی ماتریس در هر گره)
function buildHintLines(matrix) {
  const nRows = Array.isArray(matrix) ? matrix.length : 0;
  const nCols = nRows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const rows = new Array(nRows);
  const cols = new Array(nCols);
  const rowDbl = new Array(nRows);
  const colDbl = new Array(nCols);
  for (let r = 0; r < nRows; r++) {
    let s = '';
    for (let c = nCols - 1; c >= 0; c--) s += matrix[r][c];
    rows[r] = s;
    rowDbl[r] = s + s;
  }
  for (let c = 0; c < nCols; c++) {
    let s = '';
    for (let r = 0; r < nRows; r++) s += matrix[r][c];
    cols[c] = s;
    colDbl[c] = s + s;
  }
  return { rows, cols, rowDbl, colDbl };
}

function cloneHintLines(lines) {
  return {
    rows: lines.rows.slice(),
    cols: lines.cols.slice(),
    rowDbl: lines.rowDbl.slice(),
    colDbl: lines.colDbl.slice()
  };
}

// اعمال یک حرکت روی وضعیت رشته‌ای (ردیف‌ها راست‌به‌چپ با طول nCols، ستون‌ها بالا‌به‌پایین با طول nRows)
function applyHintMoveToLines(lines, N, move) {
  const nRows = lines.rows.length;
  const nCols = lines.cols.length;
  if (move.axis === 'ROW') {
    const r = move.index;
    if (r < 0 || r >= nRows || !nCols) return;
    const k = ((move.delta % nCols) + nCols) % nCols;
    if (!k) return;
    const S = lines.rows[r];
    const S2 = S.slice(k) + S.slice(0, k);
    lines.rows[r] = S2;
    lines.rowDbl[r] = S2 + S2;
    for (let c = 0; c < nCols; c++) {
      const ch = S2[nCols - 1 - c];
      const C = lines.cols[c];
      const C2 = C.slice(0, r) + ch + C.slice(r + 1);
      lines.cols[c] = C2;
      lines.colDbl[c] = C2 + C2;
    }
  } else {
    const c = move.index;
    if (c < 0 || c >= nCols || !nRows) return;
    const k = ((move.delta % nRows) + nRows) % nRows;
    if (!k) return;
    const S = lines.cols[c];
    const S2 = S.slice(nRows - k) + S.slice(0, nRows - k);
    lines.cols[c] = S2;
    lines.colDbl[c] = S2 + S2;
    const idx = nCols - 1 - c;
    for (let r = 0; r < nRows; r++) {
      const ch = S2[r];
      const R = lines.rows[r];
      const R2 = R.slice(0, idx) + ch + R.slice(idx + 1);
      lines.rows[r] = R2;
      lines.rowDbl[r] = R2 + R2;
    }
  }
}

function hintLinesContainWord(lines, N, word) {
  for (let r = 0; r < lines.rows.length; r++) if (lines.rows[r].indexOf(word) !== -1) return true;
  for (let c = 0; c < lines.cols.length; c++) if (lines.cols[c].indexOf(word) !== -1) return true;
  return false;
}

// آیا با یک حرکت تک‌خطی از این وضعیت می‌توان واژه را ساخت؟ (بررسی سریع و
// بدون ساخت حرکت‌ها؛ برای هرس گره‌های بی‌فایده‌ی عمق ۲/۳)
function hintLinesCanCompleteWord(lines, N, word) {
  const nRows = lines.rows.length;
  const nCols = lines.cols.length;
  const L = word.length;
  if (!nRows || !nCols || !L || (L > nCols && L > nRows)) return false;

  // ۱) همان خط: واژه در رشته‌ی حلقوی خط وجود دارد ⇒ چرخشی آن را می‌سازد
  if (L <= nCols) {
    for (let r = 0; r < nRows; r++) {
      if (lines.rowDbl[r].indexOf(word) !== -1) return true;
    }
  }
  if (L <= nRows) {
    for (let c = 0; c < nCols; c++) {
      if (lines.colDbl[c].indexOf(word) !== -1) return true;
    }
  }

  // ۲) خط عمود: فقط یک خانه (تقاطع) عوض می‌شود؛ پس همه‌ی حروف جز یکی
  // باید همین حالا منطبق باشند و حرف لازم در خط عمود موجود باشد.
  for (let r = 0; r < nRows; r++) {
    const S = lines.rows[r];
    for (let s = 0; s + L <= nCols; s++) {
      let mismatch = -1;
      let bad = false;
      for (let k = 0; k < L; k++) {
        if (S[s + k] !== word[k]) {
          if (mismatch !== -1) { bad = true; break; }
          mismatch = k;
        }
      }
      if (bad || mismatch === -1) continue;
      const c = nCols - 1 - (s + mismatch);
      const need = word[mismatch];
      const C = lines.cols[c];
      for (let r2 = 0; r2 < nRows; r2++) {
        if (r2 !== r && C[r2] === need) return true;
      }
    }
  }
  for (let c = 0; c < nCols; c++) {
    const S = lines.cols[c];
    for (let s = 0; s + L <= nRows; s++) {
      let mismatch = -1;
      let bad = false;
      for (let k = 0; k < L; k++) {
        if (S[s + k] !== word[k]) {
          if (mismatch !== -1) { bad = true; break; }
          mismatch = k;
        }
      }
      if (bad || mismatch === -1) continue;
      const r = s + mismatch;
      const need = word[mismatch];
      const R = lines.rows[r];
      for (let c2 = 0; c2 < nCols; c2++) {
        if (c2 !== c && R[nCols - 1 - c2] === need) return true;
      }
    }
  }
  return false;
}

function hintLinesToMatrix(lines, N) {
  const nRows = lines.rows.length;
  const nCols = lines.cols.length;
  const matrix = new Array(nRows);
  for (let r = 0; r < nRows; r++) {
    const S = lines.rows[r];
    const row = new Array(nCols);
    for (let k = 0; k < nCols; k++) row[nCols - 1 - k] = S[k];
    matrix[r] = row;
  }
  return matrix;
}

// همه‌ی حرکت‌های تک‌خطی که واژه را روی ماتریس می‌سازند (روی هر خط، هر دو
// حالت «همان خط» و «تقاطع با خط عمود»). خروجی کانونیک و یکتاست.
function findTargetCompletingMoves(matrix, word) {
  const nRows = Array.isArray(matrix) ? matrix.length : 0;
  const nCols = nRows && Array.isArray(matrix[0]) ? matrix[0].length : 0;
  const L = word.length;
  const moves = [];
  if (!nRows || !nCols || !L || (L > nCols && L > nRows)) return moves;
  const seen = new Set();

  const addMove = (axis, index, rawDelta) => {
    const ringLen = axis === 'ROW' ? nCols : nRows;
    const d = ((rawDelta % ringLen) + ringLen) % ringLen;
    if (!d) return;
    const neg = d - ringLen;
    const reps = Math.abs(neg) < d ? [neg] : (Math.abs(neg) > d ? [d] : [d, neg]);
    for (const delta of reps) {
      const key = `${axis}|${index}|${delta}`;
      if (seen.has(key)) continue;
      seen.add(key);
      moves.push({ axis, index, delta, dir: delta > 0 ? 1 : -1, steps: Math.abs(delta) });
    }
  };

  // حالت الف — واژه روی همان خطِ لغزش ساخته می‌شود
  ['ROW', 'COL'].forEach(axis => {
    const lineCount = axis === 'ROW' ? nRows : nCols;
    const ringLen = axis === 'ROW' ? nCols : nRows;
    if (L > ringLen) return;
    for (let index = 0; index < lineCount; index++) {
      const S = new Array(ringLen);
      if (axis === 'ROW') for (let k = 0; k < ringLen; k++) S[k] = matrix[index][nCols - 1 - k];
      else for (let k = 0; k < ringLen; k++) S[k] = matrix[k][index];
      for (let p = 0; p < ringLen; p++) {
        let ok = true;
        for (let k = 0; k < L; k++) {
          if (S[(p + k) % ringLen] !== word[k]) { ok = false; break; }
        }
        if (!ok) continue;
        for (let s = 0; s + L <= ringLen; s++) {
          addMove(axis, index, axis === 'ROW' ? p - s : s - p);
        }
      }
    }
  });

  // حالت ب — واژه روی خط عمود است و لغزش فقط خانه‌ی تقاطع را عوض می‌کند
  for (let r = 0; r < nRows; r++) {
    for (let s = 0; s + L <= nCols; s++) {
      for (let k = 0; k < L; k++) {
        const c = nCols - 1 - s - k;
        let ok = true;
        for (let j = 0; j < L; j++) {
          if (j === k) continue;
          if (matrix[r][nCols - 1 - s - j] !== word[j]) { ok = false; break; }
        }
        if (!ok) continue;
        const need = word[k];
        if (matrix[r][c] === need) continue;
        for (let rOld = 0; rOld < nRows; rOld++) {
          if (rOld !== r && matrix[rOld][c] === need) addMove('COL', c, r - rOld);
        }
      }
    }
  }
  for (let c = 0; c < nCols; c++) {
    for (let s = 0; s + L <= nRows; s++) {
      for (let k = 0; k < L; k++) {
        const r = s + k;
        let ok = true;
        for (let j = 0; j < L; j++) {
          if (j === k) continue;
          if (matrix[s + j][c] !== word[j]) { ok = false; break; }
        }
        if (!ok) continue;
        const need = word[k];
        if (matrix[r][c] === need) continue;
        for (let cOld = 0; cOld < nCols; cOld++) {
          if (cOld !== c && matrix[r][cOld] === need) addMove('ROW', r, c - cOld);
        }
      }
    }
  }

  return moves;
}

// حرکت‌های کامل‌کننده‌ی همه‌ی هدف‌های حل‌نشده از یک وضعیت رشته‌ای
function collectHintTargetMoves(lines, N, unsolved) {
  const out = new Map();
  for (let i = 0; i < unsolved.length; i++) {
    const word = unsolved[i];
    if (hintLinesContainWord(lines, N, word)) continue;
    if (!hintLinesCanCompleteWord(lines, N, word)) continue;
    const matrix = hintLinesToMatrix(lines, N);
    const moves = findTargetCompletingMoves(matrix, word);
    for (let j = 0; j < moves.length; j++) {
      const mv = moves[j];
      const key = `${mv.axis}|${mv.index}|${mv.delta}`;
      let entry = out.get(key);
      if (!entry) {
        entry = { axis: mv.axis, index: mv.index, delta: mv.delta, dir: mv.dir, steps: mv.steps, words: [] };
        out.set(key, entry);
      }
      if (entry.words.indexOf(word) === -1) entry.words.push(word);
    }
  }
  return out;
}

// اعمال یک حرکت/یک نقشه‌ی کامل روی ماتریس خام
function applyHintMoveToMatrix(matrix, move) {
  return shiftLetterMatrix(matrix, move.axis, move.index, move.delta > 0 ? 1 : -1, Math.abs(move.delta));
}

function applyHintPlan(base, plan) {
  let matrix = base;
  for (let i = 0; i < plan.length; i++) matrix = applyHintMoveToMatrix(matrix, plan[i]);
  return matrix;
}

function hintPlanKey(plan) {
  return plan.map(step => `${step.axis}${step.index}:${step.delta}`).join('>');
}

// حافظه‌ی ضدتکرار فقط تا وقتی همان مرحله/همان چیدمان روی تخته است معتبر می‌ماند
function hintMemoryIsLive() {
  return !!lastHintMove &&
    lastHintMove.level === state.level &&
    lastHintMove.nonce === state.boardNonce;
}

function hintPlanRepeatsLast(plan) {
  if (!hintMemoryIsLive() || !lastHintMove) return false;
  if (lastHintMove.planKey) return lastHintMove.planKey === hintPlanKey(plan);
  const first = plan[0];
  return lastHintMove.axis === first.axis &&
    lastHintMove.index === first.index &&
    lastHintMove.dir === (first.delta > 0 ? 1 : -1);
}

// فقط هدف‌هایی که حروفشان (با شمارش) روی تخته موجود است؛ جابجایی حلقوی
// مجموعه‌ی حروف را عوض نمی‌کند، پس هدفِ ناموجود در هیچ عمقی ساختنی نیست.
function filterReachableHintTargets(base, unsolved) {
  const have = {};
  for (let r = 0; r < base.length; r++) {
    for (let c = 0; c < base[r].length; c++) {
      const ch = base[r][c];
      have[ch] = (have[ch] || 0) + 1;
    }
  }
  return unsolved.filter(word => {
    const need = {};
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      need[ch] = (need[ch] || 0) + 1;
    }
    return Object.keys(need).every(ch => (have[ch] || 0) >= need[ch]);
  });
}

function makeHintPlanCandidate(plan, words, opts) {
  let bestWord = words[0] || '';
  for (let i = 1; i < words.length; i++) {
    if (words[i].length > bestWord.length) bestWord = words[i];
  }
  const first = plan[0];
  const totalSteps = plan.reduce((sum, step) => sum + Math.abs(step.delta), 0);
  return {
    plan: plan.map(step => ({ axis: step.axis, index: step.index, delta: step.delta })),
    axis: first.axis,
    index: first.index,
    dir: first.delta > 0 ? 1 : -1,
    steps: Math.abs(first.delta),
    shift: first.delta,
    word: bestWord,
    targetWord: bestWord,
    cells: [],
    words: words.slice(),
    solvedCount: words.length,
    targetLength: bestWord.length,
    totalSteps,
    intermediateBonus: opts.intermediateBonus || 0,
    dirty: opts.dirty != null ? opts.dirty : ((opts.intermediateBonus || 0) > 0 ? 1 : 0),
    repeated: hintPlanRepeatsLast(plan) ? 1 : 0,
    depth: opts.depth,
    order: opts.order || 0,
    tier: 3
  };
}

// خانه‌های واژه‌ی هدفِ برنده را روی تخته‌ی نهاییِ نقشه پر می‌کند
function finalizeHintCandidate(candidate, base) {
  const finalMatrix = applyHintPlan(base, candidate.plan);
  const matches = scanLetterMatrix(finalMatrix);
  let match = matches.find(m => m.word === candidate.targetWord);
  if (!match) {
    for (const word of candidate.words || []) {
      match = matches.find(m => m.word === word);
      if (match) {
        candidate.targetWord = word;
        candidate.word = word;
        break;
      }
    }
  }
  candidate.cells = match ? match.cells : [];
  return candidate;
}

// شمارش واژه‌های خزانه‌ی تازه‌ی قابل پاداش در یک ماتریس (بدون واژه‌های هدف/Claim‌شده
// و بدون واژه‌هایی که از قبل روی تخته‌ی مبنا بوده‌اند)
function countHintIntermediateBonuses(matrix, baseWords) {
  return scanLetterMatrix(matrix).reduce((count, match) => {
    const norm = normalizeWord(match.word);
    if (baseWords && baseWords.has(norm)) return count;
    if (isTargetStageWord(match.word)) return count;
    if (state.claimedWords && state.claimedWords.has(norm)) return count;
    if (state.scoredSignatures && state.scoredSignatures.has(matchSignature(match))) return count;
    return count + 1;
  }, 0);
}

function hintBonusCounter(baseWords) {
  const cache = new Map();
  return matrix => {
    const key = hintMatrixKey(matrix);
    if (cache.has(key)) return cache.get(key);
    const count = countHintIntermediateBonuses(matrix, baseWords);
    cache.set(key, count);
    return count;
  };
}

// وارونِ تازه‌ترین دنباله‌ی برهم‌زدن (مرحله/پرشدن مجدد) اگر با ≤۳ حرکت به
// یک واژه‌ی هدف برسد؛ سریع و بدون جست‌وجوی سنگین برای تخته‌های ۳لغزشی.
function findTrackedInverseHintPlan(base, unsolved, bonusFor) {
  const nRows = Array.isArray(base) && base.length ? base.length : getBoardRows();
  const nCols = nRows && base[0] && base[0].length ? base[0].length : getBoardCols();
  const sequences = [];
  if (Array.isArray(lastRefillScrambleMoves) && lastRefillScrambleMoves.length) {
    sequences.push(lastRefillScrambleMoves);
  }
  if (lastBoardScramble && Array.isArray(lastBoardScramble.moves) && lastBoardScramble.moves.length) {
    sequences.push(lastBoardScramble.moves);
  }
  if (!sequences.length) return null;

  let best = null;
  for (const seq of sequences) {
    const maxK = Math.min(3, seq.length);
    for (let k = 1; k <= maxK; k++) {
      const plan = [];
      for (let i = seq.length - 1; i >= seq.length - k; i--) {
        const m = seq[i];
        const delta = canonicalHintDelta(-m.steps, m.axis === 'ROW' ? nCols : nRows);
        if (!delta) continue;
        plan.push({ axis: m.axis, index: m.index, delta });
      }
      if (!plan.length) continue;

      let prefix = base;
      let intermediateBonus = 0;
      for (let s = 0; s < plan.length; s++) {
        prefix = applyHintMoveToMatrix(prefix, plan[s]);
        if (s < plan.length - 1) intermediateBonus += bonusFor(prefix);
      }
      const words = unsolved.filter(word => letterMatrixHasWord(prefix, word));
      if (!words.length) continue;

      const candidate = makeHintPlanCandidate(plan, words, {
        depth: plan.length,
        intermediateBonus,
        dirty: intermediateBonus > 0 ? 1 : 0,
        order: k
      });
      if (!best ||
          candidate.dirty < best.dirty ||
          (candidate.dirty === best.dirty && candidate.totalSteps < best.totalSteps) ||
          (candidate.dirty === best.dirty && candidate.totalSteps === best.totalSteps && candidate.order < best.order)) {
        best = candidate;
      }
    }
  }
  return best;
}

// جست‌وجوی کران‌دار عمق ۳: برای هر جفت حرکت روی خطوط متمایز، فقط وضعیت‌هایی
// بررسی می‌شوند که «یک حرکت» تا ساخت یک هدف فاصله دارند (تولید نامزد مستقیم).
// بودجه‌ی گره قطعی است تا روی گوشی میان‌رده هرگز UI را قفل نکند.
function findBoundedDepth3HintPlan(base, baseLines, unsolved, moves, moveOrder, bonusFor) {
  const nRows = Array.isArray(base) && base.length ? base.length : getBoardRows();
  const results = [];
  let evaluations = 0;
  let statesChecked = 0;

  outer:
  for (let i1 = 0; i1 < moves.length; i1++) {
    const m1 = moves[i1];
    const lines1 = cloneHintLines(baseLines);
    applyHintMoveToLines(lines1, nRows, m1);
    let mid1 = null;
    let bonus1 = 0;

    for (let i2 = 0; i2 < moves.length; i2++) {
      const m2 = moves[i2];
      if (m2.axis === m1.axis && m2.index === m1.index) continue;

      statesChecked++;
      if (statesChecked > HINT_DEPTH3_STATE_BUDGET) break outer;

      const lines2 = cloneHintLines(lines1);
      applyHintMoveToLines(lines2, nRows, m2);

      let feasible = false;
      for (let w = 0; w < unsolved.length; w++) {
        if (hintLinesCanCompleteWord(lines2, nRows, unsolved[w])) { feasible = true; break; }
      }
      if (!feasible) continue;

      const candMap = collectHintTargetMoves(lines2, nRows, unsolved);
      if (!candMap.size) continue;

      if (mid1 === null) {
        mid1 = hintLinesToMatrix(lines1, nRows);
        bonus1 = bonusFor(mid1);
      }
      const mid2 = hintLinesToMatrix(lines2, nRows);
      const bonus2 = bonusFor(mid2);
      const dirty = (bonus1 > 0 || bonus2 > 0) ? 1 : 0;

      for (const m3 of candMap.values()) {
        if (m3.axis === m2.axis && m3.index === m2.index) continue;
        evaluations++;
        if (evaluations > HINT_DEPTH3_NODE_BUDGET) break outer;

        const finalMatrix = applyHintMoveToMatrix(mid2, m3);
        const words = m3.words.filter(word => letterMatrixHasWord(finalMatrix, word));
        if (!words.length) continue;

        results.push(makeHintPlanCandidate(
          [
            { axis: m1.axis, index: m1.index, delta: m1.delta },
            { axis: m2.axis, index: m2.index, delta: m2.delta },
            { axis: m3.axis, index: m3.index, delta: m3.delta }
          ],
          words,
          {
            depth: 3,
            intermediateBonus: bonus1 + bonus2,
            dirty,
            order: i1 * moves.length * moves.length +
              i2 * moves.length +
              (moveOrder.get(`${m3.axis}|${m3.index}|${m3.delta}`) || 0)
          }
        ));
      }
    }
  }

  if (!results.length) return null;
  results.sort((a, b) =>
    a.dirty - b.dirty ||
    b.solvedCount - a.solvedCount ||
    b.targetLength - a.targetLength ||
    a.totalSteps - b.totalSteps ||
    a.intermediateBonus - b.intermediateBonus ||
    a.repeated - b.repeated ||
    a.order - b.order
  );
  return results[0];
}

// بهترین نقشه‌ی راهنما روی تخته‌ی فعلی:
//   ۱) تک‌حرکتی که یک هدفِ حل‌نشده را کامل می‌کند
//   ۲) دوحرکتی (خط A ← خط B متمایز) که در حرکت دوم هدف را کامل می‌کند؛
//      ترجیح شدید برای حالت میانیِ بدون واژه‌ی جایزه و کوتاه‌ترین گام‌ها
//   ۳) وارونِ دنباله‌ی برهم‌زدن یا جست‌وجوی کران‌دار سه‌حرکتی برای تخته‌های ۳لغزشی
// اگر هیچ مسیر هدف‌محوری در عمق مجاز نباشد null برمی‌گردد (هرگز واژه‌ی جایزه
// به‌عنوان راهنما پیشنهاد نمی‌شود).
function findBestHintMove() {
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  if (!nRows || !nCols || !state.grid || !state.grid.length) return null;

  // تور ایمنی پیش از جست‌وجوی راهنما: تخته‌ای که حروفِ هیچ هدفِ حل‌نشده‌ای را ندارد
  // ابتدا موج تازه‌ی قطعی می‌گیرد و بعد روی همان تخته‌ی تازه راهنما جست‌وجو می‌شود.
  ensureBoardSolvable({ source: 'hint' });

  const base = boardLetterMatrix();
  const unsolvedAll = (state.targetWords || []).filter(word => !state.foundTargets.has(word));
  if (!unsolvedAll.length) return null;

  // هدف‌های ازپیش‌آماده روی تخته «کامل‌شده با حرکت» نیستند و هدف‌های با حروف
  // ناموجود روی تخته در هیچ عمقی ساختنی نیستند.
  const unsolved = filterReachableHintTargets(base, unsolvedAll)
    .filter(word => !letterMatrixHasWord(base, word));
  if (!unsolved.length) return null;

  const baseWords = new Set(scanLetterMatrix(base).map(match => normalizeWord(match.word)));
  const bonusFor = hintBonusCounter(baseWords);
  const moves = hintCanonicalMoves(nRows, nCols);
  const moveOrder = new Map();
  moves.forEach((move, i) => moveOrder.set(`${move.axis}|${move.index}|${move.delta}`, i));
  const baseLines = buildHintLines(base);

  // ── عمق ۱: یک لغزش تک‌خطی که مستقیماً یک هدف را کامل می‌کند ──
  const d1Map = collectHintTargetMoves(baseLines, nRows, unsolved);
  if (d1Map.size) {
    const d1 = [];
    for (const mv of d1Map.values()) {
      const finalMatrix = applyHintMoveToMatrix(base, mv);
      const words = mv.words.filter(word => letterMatrixHasWord(finalMatrix, word));
      if (!words.length) continue;
      let intermediateBonus = 0;
      if (mv.steps > 1) {
        const unit = shiftLetterMatrix(base, mv.axis, mv.index, mv.dir, 1);
        intermediateBonus = bonusFor(unit);
      }
      d1.push(makeHintPlanCandidate(
        [{ axis: mv.axis, index: mv.index, delta: mv.delta }],
        words,
        {
          depth: 1,
          intermediateBonus,
          dirty: intermediateBonus > 0 ? 1 : 0,
          order: moveOrder.get(`${mv.axis}|${mv.index}|${mv.delta}`) || 0
        }
      ));
    }
    if (d1.length) {
      d1.sort((a, b) =>
        b.solvedCount - a.solvedCount ||
        b.targetLength - a.targetLength ||
        a.repeated - b.repeated ||
        a.intermediateBonus - b.intermediateBonus ||
        a.totalSteps - b.totalSteps ||
        a.order - b.order
      );
      return finalizeHintCandidate(d1[0], base);
    }
  }

  // ── عمق ۲: حرکت اول روی خط A، حرکت دوم روی خط B متمایز ──
  {
    const d2 = [];
    const lines1 = cloneHintLines(baseLines);
    for (let i1 = 0; i1 < moves.length; i1++) {
      const m1 = moves[i1];
      applyHintMoveToLines(lines1, nRows, m1);
      const candMap = collectHintTargetMoves(lines1, nRows, unsolved);
      if (candMap.size) {
        const mid1 = hintLinesToMatrix(lines1, nRows);
        let bonus1 = null;
        for (const m2 of candMap.values()) {
          if (m2.axis === m1.axis && m2.index === m1.index) continue;
          const finalMatrix = applyHintMoveToMatrix(mid1, m2);
          const words = m2.words.filter(word => letterMatrixHasWord(finalMatrix, word));
          if (!words.length) continue;
          if (bonus1 === null) bonus1 = bonusFor(mid1);
          d2.push(makeHintPlanCandidate(
            [
              { axis: m1.axis, index: m1.index, delta: m1.delta },
              { axis: m2.axis, index: m2.index, delta: m2.delta }
            ],
            words,
            {
              depth: 2,
              intermediateBonus: bonus1,
              dirty: bonus1 > 0 ? 1 : 0,
              order: i1 * moves.length + (moveOrder.get(`${m2.axis}|${m2.index}|${m2.delta}`) || 0)
            }
          ));
        }
      }
      applyHintMoveToLines(lines1, nRows, { axis: m1.axis, index: m1.index, delta: -m1.delta });
    }
    if (d2.length) {
      d2.sort((a, b) =>
        a.dirty - b.dirty ||
        b.solvedCount - a.solvedCount ||
        b.targetLength - a.targetLength ||
        a.totalSteps - b.totalSteps ||
        a.intermediateBonus - b.intermediateBonus ||
        a.repeated - b.repeated ||
        a.order - b.order
      );
      return finalizeHintCandidate(d2[0], base);
    }
  }

  // ── عمق ۳ / وارونِ برهم‌زدن ردیابی‌شده ──
  const tracked = findTrackedInverseHintPlan(base, unsolved, bonusFor);
  if (tracked) return finalizeHintCandidate(tracked, base);

  const depth3 = findBoundedDepth3HintPlan(base, baseLines, unsolved, moves, moveOrder, bonusFor);
  if (depth3) return finalizeHintCandidate(depth3, base);

  // ── عمق ۴ (فقط روی مراحل واقعی کمپینِ ساخته‌شده با loadLevel و خارج از چالش شبانه) ──
  // پس از انفجار و گرانش کاشی‌های هدف ممکن است برخی چیدمان‌ها به ۴ لغزش نیاز داشته باشند؛
  // به‌جای بازگرداندن null و معطوف شدن بازیکن به چینش مجدد، با بودجه‌ی محدود و قطعی
  // یک مسیر معتبر ۴حرکتی برمی‌گردانیم. تخته‌های ساختگی/آزمون‌های عمق ۳ بدون تبار loadLevel
  // در محدوده‌ی عمق ≤۳ باقی می‌مانند.
  if (depth4HintAllowedHere()) {
    const depth4 = findBudgetedDepth4HintPlan(base, baseLines, unsolved, moves, moveOrder, bonusFor);
    return depth4 ? finalizeHintCandidate(depth4, base) : null;
  }
  return null;
}

const HINT_DEPTH4_BEAM_CHECK_BUDGET = 180; // سقف وضعیت‌های دوحرکتیِ بررسی‌شده با هسته‌ی دقیق در عمق ۴

function depth4HintAllowedHere() {
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return false;
  return typeof stageProvenanceMatches === 'function' && stageProvenanceMatches();
}

// جست‌وجوی هدایت‌شده (beam) برای نقشه‌ی حداکثر ۴حرکتی روی مراحل واقعی کمپین:
// همه‌ی وضعیت‌های دولغزشی (m1,m2) یکتاسازی می‌شوند، با نزدیکیِ حروف به اهداف رتبه‌بندی
// می‌شوند و هسته‌ی دقیق دولغزشی (gravityHint12) روی برترین‌ها اجرا می‌شود؛ بنابراین
// حاصل همیشه نقشه‌ای معتبر با طول ≤۴ حرکت و ساختار makeHintPlanCandidate است.
function findBudgetedDepth4HintPlan(base, baseLines, unsolved, moves, moveOrder, bonusFor) {
  const nRows = Array.isArray(base) && base.length ? base.length : getBoardRows();
  const nCols = Array.isArray(base[0]) ? base[0].length : 0;
  const mLen = moves.length;
  if (!mLen || !unsolved.length || !nCols) return null;

  const seenKeys = new Set();
  const states = [];
  for (let i1 = 0; i1 < mLen; i1++) {
    const m1 = moves[i1];
    const lines1 = cloneHintLines(baseLines);
    applyHintMoveToLines(lines1, nRows, m1);
    for (let i2 = 0; i2 < mLen; i2++) {
      const m2 = moves[i2];
      if (m2.axis === m1.axis && m2.index === m1.index) continue;
      const lines2 = cloneHintLines(lines1);
      applyHintMoveToLines(lines2, nRows, m2);
      const key = lines2.rows.join('|') + '#' + lines2.cols.join('|');
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      let bestFrag = 0;
      let nearCount = 0;
      for (let w = 0; w < unsolved.length; w++) {
        const word = unsolved[w];
        const L = word.length;
        let wordBest = 0;
        for (let r = 0; r < nRows; r++) {
          if (L <= nCols) {
            const rd = lines2.rowDbl[r];
            for (let s = 0; s < nCols && s + L <= rd.length; s++) {
              let hits = 0;
              for (let k = 0; k < L; k++) if (rd[s + k] === word[k]) hits++;
              if (hits > wordBest) wordBest = hits;
            }
          }
        }
        for (let c = 0; c < nCols; c++) {
          if (L <= nRows) {
            const cd = lines2.colDbl[c];
            for (let s = 0; s < nRows && s + L <= cd.length; s++) {
              let hits = 0;
              for (let k = 0; k < L; k++) if (cd[s + k] === word[k]) hits++;
              if (hits > wordBest) wordBest = hits;
            }
          }
        }
        if (wordBest >= L - 1) nearCount++;
        if (wordBest > bestFrag) bestFrag = wordBest;
      }
      states.push({
        m1: { axis: m1.axis, index: m1.index, delta: m1.delta },
        m2: { axis: m2.axis, index: m2.index, delta: m2.delta },
        lines: lines2,
        i1, i2,
        heuristic: nearCount * 100 + bestFrag * 10
      });
    }
  }

  states.sort((a, b) => (b.heuristic - a.heuristic) || (a.i1 - b.i1) || (a.i2 - b.i2));

  const results = [];
  const limit = Math.min(states.length, HINT_DEPTH4_BEAM_CHECK_BUDGET);
  for (let s = 0; s < limit; s++) {
    const st = states[s];
    const mat2 = hintLinesToMatrix(st.lines, nRows);
    const sub = gravityHint12(mat2, unsolved, 2);
    if (!sub || !Array.isArray(sub.plan) || !sub.plan.length) continue;
    const plan = [st.m1, st.m2].concat(sub.plan.map(step => ({ axis: step.axis, index: step.index, delta: step.delta })));
    let finalMatrix = base;
    try { finalMatrix = applyHintPlan(base, plan); } catch (err) { continue; }
    const words = unsolved.filter(word => letterMatrixHasWord(finalMatrix, word));
    if (!words.length) continue;

    const mid1 = applyHintMoveToMatrix(base, st.m1);
    const bonus1 = bonusFor(mid1);
    const bonus2 = bonusFor(mat2);
    results.push(makeHintPlanCandidate(plan, words, {
      depth: plan.length,
      intermediateBonus: bonus1 + bonus2,
      dirty: (bonus1 + bonus2) > 0 ? 1 : 0,
      order: s
    }));
    if (results.length >= 8) break;
  }

  if (!results.length) return null;
  results.sort((a, b) =>
    a.dirty - b.dirty ||
    b.solvedCount - a.solvedCount ||
    b.targetLength - a.targetLength ||
    a.totalSteps - b.totalSteps ||
    a.intermediateBonus - b.intermediateBonus ||
    a.repeated - b.repeated ||
    a.order - b.order
  );
  return results[0];
}

function activeHintDirection(hint) {
  if (hint.dir) return hint.dir > 0 ? 1 : -1;
  return (hint.shift || 1) < 0 ? -1 : 1;
}

function activeHintRemainingSteps(hint) {
  if (!hint) return 0;
  const raw = hint.remainingSteps != null ? hint.remainingSteps : hint.remaining;
  const n = Number(raw != null ? raw : hint.steps);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 1;
}

function setActiveHintRemaining(hint, left) {
  const safeLeft = Math.max(0, Math.round(left));
  hint.remaining = safeLeft;
  hint.remainingSteps = safeLeft;
}

// گام فعلیِ نقشه (برای سازگاری با شکل قدیمیِ بدون plan هم کار می‌کند)
function activeHintCurrentStep(hint) {
  if (!hint) return null;
  if (Array.isArray(hint.plan) && hint.plan.length) {
    const idx = Math.max(0, Math.min(hint.plan.length - 1, Math.round(hint.currentStepIndex || 0)));
    return hint.plan[idx];
  }
  return {
    axis: hint.axis,
    index: hint.index,
    delta: activeHintDirection(hint) * Math.max(1, activeHintRemainingSteps(hint))
  };
}

// فیلدهای «حرکت فعلی» راهنما را روی گام تازه می‌نشاند (بنر، هایلایت، فلش)
function setHintCurrentStep(hint, step) {
  const delta = step.delta;
  const steps = Math.max(1, Math.abs(Math.round(delta)));
  hint.axis = step.axis;
  hint.index = step.index;
  hint.dir = delta > 0 ? 1 : -1;
  hint.steps = steps;
  hint.shift = delta;
  hint.remaining = steps;
  hint.remainingSteps = steps;
}

// آیا الان در حالت محافظت‌شده‌ی بین دو گامِ راهنما هستیم؟
function isHintIntermediateProtectionActive() {
  const hint = state.hint;
  return !!(hint && hint.protectIntermediate && activeHintRemainingSteps(hint) > 0);
}

// شناسه‌ی آخرین لغزش اعمال‌شده روی state.grid را یک‌بار مصرف می‌کند تا فراخوانی
// consumeHintSwipe بلافاصله بعد از applyCyclicShift گام را دوباره کم نکند.
function consumeLastHintSlideCommitId(axis, index, steps) {
  const last = lastHintSlideCommit;
  lastHintSlideCommit = null;
  if (last && last.axis === axis && last.index === index && last.steps === steps) {
    return last.seq;
  }
  return null;
}

// ثبت لغزش نهایی بازیکن و اثرش روی راهنمای فعال.
// خروجی: 'intermediate' | 'final' | 'off-hint' | 'none'
function noteHintSlideCommitted(axis, index, signedSteps, commitId) {
  const hint = state.hint;
  if (!hint || !signedSteps) return 'none';

  if (commitId != null && hint._consumedCommitId === commitId) {
    if (hint._consumedResult) return hint._consumedResult;
    if (hint.protectIntermediate && activeHintRemainingSteps(hint) > 0) return 'intermediate';
    return activeHintRemainingSteps(hint) === 0 && hint.finalStepPending ? 'final' : 'off-hint';
  }

  const finish = result => {
    if (commitId != null) {
      hint._consumedCommitId = commitId;
      hint._consumedResult = result;
    }
    // لغزشِ ثبت‌شده روی همان راهنمای پولی انجام شده؛ اثر تخته‌ی تازه را روی
    // امضای راهنما می‌نشانیم تا تپ دوباره‌ی «راهنما» همین راهنمای پرداخت‌شده را
    // معتبر بداند (و حرکت خارج از مسیر هم پیش از بازمحاسبه بی‌جهت هزینه نشود).
    hint.boardKey = hintBoardStateKey();
    if (typeof refreshHintBanner === 'function') refreshHintBanner();
    wakeBoardLoop();
    return result;
  };

  const step = activeHintCurrentStep(hint);
  const leftBefore = activeHintRemainingSteps(hint);
  const sameLine = !!step && step.axis === axis && step.index === index;
  const stepDir = step ? (step.delta > 0 ? 1 : -1) : activeHintDirection(hint);
  const sameDir = Math.sign(signedSteps) === stepDir;

  if (sameLine && sameDir) {
    const consumed = Math.min(Math.max(1, leftBefore), Math.max(1, Math.abs(Math.round(signedSteps))));
    const left = Math.max(0, leftBefore - consumed);

    if (left > 0) {
      // گام دقیق میانی: بنر («۱ بار»)، هایلایت و فلش فعال می‌مانند و خزانه سکوت می‌کند
      setActiveHintRemaining(hint, left);
      hint.protectIntermediate = true;
      hint.finalStepPending = false;
      hint.needsRecompute = false;
      return finish('intermediate');
    }

    const plan = Array.isArray(hint.plan) ? hint.plan : null;
    const currentIndex = plan ? Math.max(0, Math.round(hint.currentStepIndex || 0)) : 0;
    if (plan && currentIndex + 1 < plan.length) {
      // حرکت این خط کامل شد: همین حالا به حرکت بعدی (خط بعدی) برو تا هایلایت
      // و بنر «قدم ۲ از ۲ • ...» پیش از اسکن روی تخته دیده شوند.
      const nextIndex = currentIndex + 1;
      hint.currentStepIndex = nextIndex;
      setHintCurrentStep(hint, plan[nextIndex]);
      hint.protectIntermediate = true;
      hint.finalStepPending = false;
      hint.needsRecompute = false;
      return finish('intermediate');
    }

    // گام نهایی: اسکن عادی کامل اجرا می‌شود (collectNewMatches دیگر محدود نیست)
    setActiveHintRemaining(hint, 0);
    hint.protectIntermediate = false;
    hint.finalStepPending = true;
    hint.needsRecompute = false;
    return finish('final');
  }

  // حرکت خارج از راهنما: هرگز لغوش نکن؛ در finishCascade رایگان بازمحاسبه می‌شود
  hint.protectIntermediate = false;
  hint.finalStepPending = false;
  hint.needsRecompute = true;
  return finish('off-hint');
}

// پس از آرام‌شدن کامل تخته (پس از شکستن/پر شدن یا بدون آبشار): اگر راهنما هنوز
// فعال است اما مسیرش توسط حرکت خارج از مسیر/خزانه یا گام آخرِ بدون هدف کهنه شده
// باشد، رایگان و بدون کسر سکه از روی تخته‌ی جدید محاسبه می‌شود.
// سقف سختِ HINT_MAX_FREE_RECOMPUTES تضمین می‌کند حلقه‌ی بی‌پایان ممکن نباشد؛
// اگر مسیر هدفی در عمق مجاز نباشد، راهنما پاک می‌شود (هرگز واژه‌ی جایزه پیشنهاد نمی‌شود).
function recomputeActiveHintAfterSettle() {
  const hint = state.hint;
  if (!hint) return;
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  if (state.mode !== 'IDLE' || state.inputLocked) return;

  if (typeof allTargetsFound === 'function' && allTargetsFound()) {
    clearActiveHint();
    return;
  }

  // هنوز وسط گام‌های درستِ راهنمای چندمرحله‌ای هستیم: دستور فعلی دست نمی‌خورد
  if (hint.protectIntermediate && activeHintRemainingSteps(hint) > 0 && !hint.needsRecompute) {
    return;
  }

  if (!hint.needsRecompute && !hint.finalStepPending) return;

  const freeUsed = Number.isFinite(hint.freeRecomputes) ? hint.freeRecomputes : 0;
  if (freeUsed >= HINT_MAX_FREE_RECOMPUTES) {
    clearActiveHint();
    return;
  }

  const move = findBestHintMove();
  if (!move) {
    clearActiveHint();
    return;
  }

  // رایگان — هیچ سکه‌ای کم نمی‌شود؛ شمارنده‌ی سقف منتقل می‌شود
  setActiveHint(move, { freeRecomputes: freeUsed + 1 });
}

function normalizeHintPlan(move) {
  if (Array.isArray(move.plan) && move.plan.length) {
    return move.plan.map(step => {
      const rawDelta = step.delta != null
        ? Number(step.delta)
        : (step.dir || 1) * Math.max(1, Math.abs(Number(step.steps) || 1));
      const delta = rawDelta < 0 ? -Math.max(1, Math.abs(Math.round(rawDelta))) : Math.max(1, Math.abs(Math.round(rawDelta)));
      return { axis: step.axis, index: step.index, delta };
    });
  }
  const dir = move.dir ? (move.dir > 0 ? 1 : -1) : ((move.shift || 1) < 0 ? -1 : 1);
  const steps = Math.max(1, Math.abs(Math.round(move.steps != null ? move.steps : (move.shift || 1))));
  return [{ axis: move.axis, index: move.index, delta: dir * steps }];
}

// امضای وضعیت فعلی تخته برای راهنمای پولی: مرحله + غیره + حروف شبکه.
// اگر تخته بدون عبور از مسیرهای پاک‌سازی/بازمحاسبه‌ی راهنما عوض شود، این امضا
// تغییر می‌کند و راهنمای کهنه هرگز به‌عنوان «از قبل پرداخت‌شده» پذیرفته نمی‌شود.
function hintBoardStateKey() {
  const grid = Array.isArray(state.grid) ? state.grid : [];
  let key = `${state.level}:${state.boardNonce}:${grid.length}`;
  for (let r = 0; r < grid.length; r++) {
    const row = Array.isArray(grid[r]) ? grid[r] : [];
    key += `|${row.length}:`;
    for (let c = 0; c < row.length; c++) {
      const tile = row[c];
      key += tile && tile.letter ? tile.letter : '_';
    }
  }
  return key;
}

function hintBelongsToCurrentBoard(hint) {
  if (!hint) return false;
  // راهنمای دست‌سازِ تست‌ها/مسیرهای قدیمی بدون امضا هم معتبر تلقی می‌شود؛
  // همه‌ی راهنماهای واقعی از setActiveHint امضای دقیق تخته را دارند.
  if (typeof hint.boardKey !== 'string' || !hint.boardKey) return true;
  return hint.boardKey === hintBoardStateKey();
}

// راهنمای فعال را روی تخته می‌نشاند و حافظه‌ی ضدتکرار را تازه می‌کند
function setActiveHint(move, meta) {
  if (!move) return;
  const plan = normalizeHintPlan(move);
  const first = plan[0];
  const firstSteps = Math.abs(first.delta);
  const targetWord = move.targetWord || move.word || '';
  const freeRecomputes = meta && Number.isFinite(meta.freeRecomputes) ? meta.freeRecomputes : 0;

  state.hint = {
    axis: first.axis,
    index: first.index,
    dir: first.delta > 0 ? 1 : -1,
    steps: firstSteps,
    remaining: firstSteps,
    remainingSteps: firstSteps,
    shift: first.delta,
    word: targetWord,
    targetWord,
    cells: move.cells || [],
    plan,
    totalSteps: plan.length,
    currentStepIndex: 0,
    depth: move.depth || plan.length,
    freeRecomputes,
    protectIntermediate: false,
    finalStepPending: false,
    needsRecompute: false,
    pulseAt: 0,
    createdAt: performance.now(),
    boardKey: hintBoardStateKey()
  };
  lastHintMove = {
    axis: first.axis,
    index: first.index,
    dir: first.delta > 0 ? 1 : -1,
    steps: firstSteps,
    planKey: hintPlanKey(plan),
    level: state.level,
    nonce: state.boardNonce
  };
  if (typeof refreshHintBanner === 'function') refreshHintBanner();
  wakeBoardLoop();   // قاب رونیک و شِوِرون‌های لغزان باید از همین فریم دیده شوند
}

// پاک‌کردن یک‌جای راهنما: حالت فعال + بنر/متن + هایلایت‌ها + صف انیمیشن فریم بعد.
// هرگز به‌خاطر خالی‌بودن state.hint زود برنمی‌گردد؛ اگر UI بنر کهنه‌ای جا مانده
// باشد همین فراخوانی آن را قطعی پاک می‌کند.
function clearActiveHint() {
  if (typeof clearHintUI === 'function') {
    clearHintUI();
    return;
  }
  state.hint = null;
  if (typeof refreshHintBanner === 'function') refreshHintBanner();
  wakeBoardLoop();
}

// تپ دوباره روی دکمه‌ی «راهنما» وقتی راهنما از قبل فعال است: بدون کسر مجدد سکه،
// فقط بنر، هایلایت و فلش جهت ملایم پالس/تأکید می‌شوند.
function emphasizeActiveHint() {
  if (!state.hint) return;
  state.hint.pulseAt = performance.now();
  if (typeof refreshHintBanner === 'function') refreshHintBanner();
  if (typeof triggerHaptic === 'function') triggerHaptic('light');
  wakeBoardLoop();
}

// سنجش ارزان قابلیت راهنما برای پیشنهاد تبلیغ: واژه‌ی هدف حل‌نشده‌ای هست که
// حروفش روی تخته باشند — بدون هیچ فراخوان حِلّال (دروازه‌ی سخت سکه دست‌نخورده می‌ماند)
function hasActionableHintTarget() {
  const words = Array.isArray(state.targetWords) ? state.targetWords : [];
  const have = Object.create(null);
  const grid = Array.isArray(state.grid) ? state.grid : [];
  for (let r = 0; r < grid.length; r++) {
    const row = Array.isArray(grid[r]) ? grid[r] : [];
    for (let c = 0; c < row.length; c++) {
      const ch = row[c] && row[c].letter ? normalizeWord(String(row[c].letter)) : '';
      if (ch) have[ch] = (have[ch] || 0) + 1;
    }
  }
  for (let i = 0; i < words.length; i++) {
    const key = normalizeWord(String(words[i] || ''));
    if (!key) continue;
    if (state.foundTargets && (state.foundTargets.has(words[i]) || state.foundTargets.has(key))) continue;
    if (state.claimedWords && state.claimedWords.has(key)) continue;
    const need = Object.create(null);
    for (const ch of key) need[ch] = (need[ch] || 0) + 1;
    if (Object.keys(need).every(ch => (have[ch] || 0) >= need[ch])) return true;
  }
  return false;
}

function triggerHint(options) {
  const freeAd = !!(options && options.free === true);
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  if (state.mode !== 'IDLE') return;

  // راهنمای فعال فقط وقتی «از قبل پرداخت‌شده» است که برای همین وضعیت دقیق تخته
  // باشد. تپ دوباره بدون کسر مجدد سکه همان راهنما را ملایم پالس می‌کند — حتی
  // اگر موجودی سکه زیر ۲۰ رفته باشد. راهنمای کهنه/نامعتبر اول پاک می‌شود.
  if (state.hint && hintBelongsToCurrentBoard(state.hint)) {
    emphasizeActiveHint();
    return;
  }

  // دروازه‌ی سختِ سکه پیش از هر محاسبه یا نمایش: راهنمای نامعتبر و هر بنر
  // کهنه‌ی باقی‌مانده همین‌جا پاک می‌شود؛ findBestHintMove هرگز صدا زده نمی‌شود.
  if (typeof clearHintUI === 'function') clearHintUI();
  else state.hint = null;

  if (!freeAd && state.coins < HINT_COST) {
    // سکه ناکافی: نخست قابلیت اجرا با سنجش ارزان (بدون فراخوان حلّال) بررسی می‌شود
    // تا تبلیغ بی‌اثر پیشنهاد نشود؛ قرص باز شود توست مرکزیِ تکراری پخش نمی‌شود
    triggerHaptic('warning');
    const offer = hasActionableHintTarget() && typeof offerRewardedBooster === 'function'
      ? offerRewardedBooster('hint')
      : false;
    if (offer === 'pill' || offer === 'cap') return;
    showToast('سکه کافی نیست! (۲۰ سکه نیاز است)', 'warn');
    return;
  }

  const move = findBestHintMove();
  if (!move) {
    // هیچ مسیر هدف‌محوری در عمق مجاز نیست: نه سکه‌ای کم می‌شود، نه واژه‌ی
    // جایزه پیشنهاد می‌شود و نه تخته دست‌کاری می‌شود.
    if (typeof clearHintUI === 'function') clearHintUI();
    triggerHaptic('warning');
    showToast('مسیر مستقیم پیدا نشد؛ از چینش مجدد استفاده کنید', 'info');
    return;
  }

  if (!freeAd) state.coins -= HINT_COST;
  if (!freeAd) sound.playCoin();
  triggerHaptic('medium');   // استفاده از قدرت کمکی
  updateHUD();
  flushProgress();

  setActiveHint(move);
  if (typeof notePlayerInteraction === 'function') notePlayerInteraction('hint');
  if (typeof noteVictoryAssistance === 'function') noteVictoryAssistance();
}

// سازگاری: نام قدیمی همان جست‌وجوی کاملِ چندگامی را برمی‌گرداند
function findSingleSwipeMove() {
  return findBestHintMove();
}

// ۳. چینش مجدد هوشمند (۱۵ سکه): فقط همان حروف موجود تخته جابه‌جا می‌شوند
//    (هیچ حرف تازه‌ای از words.js تزریق و هیچ حرفی حذف نمی‌شود). اگر واژه‌ی
//    هدفِ حل‌نشده‌ای با همین حروف قابل ساخت باشد، L−۱ حرف آن پشت‌سرهم در
//    جهت خواندن موتور (ردیف راست‌به‌چپ / ستون بالا‌به‌پایین) چیده می‌شود و
//    حرف آخر ۱ یا ۲ خانه دورتر در ستون/ردیف عمود می‌نشیند تا با یک لغزش
//    حل شود؛ باقی خانه‌ها با همان حروف باقی‌مانده بُر می‌خورند.
const SHUFFLE_COST = 15;
const SHUFFLE_SMART_ATTEMPTS = 20;
const SHUFFLE_FALLBACK_ATTEMPTS = 80;
const shuffleRandomRng = { int: n => Math.floor(Math.random() * n) };

function isMovableShuffleTile(tile) {
  return !!tile && !tile.locked && !tile.fixed && !tile.isFixed &&
    !tile.pinned && !tile.immovable;
}

function canFormWordFromLetters(word, letterCounts) {
  const need = {};
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    need[ch] = (need[ch] || 0) + 1;
  }
  return Object.keys(need).every(ch => (letterCounts[ch] || 0) >= need[ch]);
}

function shuffleMatricesDiffer(a, b) {
  for (let r = 0; r < a.length; r++) {
    for (let c = 0; c < a[r].length; c++) {
      if (a[r][c] !== b[r][c]) return true;
    }
  }
  return false;
}

// همان معیار collectNewMatches، ولی فقط روی ماتریس خواندنی (بدون دست‌زدن به state)
function shuffleMatrixHasFreshMatch(matrix) {
  const matches = scanLetterMatrix(matrix);
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const wordKey = normalizeWord(match.word);
    if (state.claimedWords && state.claimedWords.has(wordKey)) continue;
    if (state.scoredSignatures && state.scoredSignatures.has(matchSignature(match))) continue;
    // واژه‌ی هدفِ یافته‌شده روی تخته می‌ماند و هرگز «تازه» حساب نمی‌شود
    if (state.foundTargets && state.targetWords.indexOf(match.word) !== -1 &&
        state.foundTargets.has(match.word)) continue;
    return true;
  }
  return false;
}

function shuffleMatrixSignature(matrix) {
  return matrix.map(row => row.join('')).join('|');
}

function buildSmartShufflePlacements(word, N, movableSet, rows, cols) {
  const L = word.length;
  const nRows = Math.max(1, Math.floor(rows || N));
  const nCols = Math.max(1, Math.floor(cols || N));
  const placements = [];
  const axes = ['ROW', 'COL'];
  const shifts = [1, -1, 2, -2];

  for (let a = 0; a < axes.length; a++) {
    const axis = axes[a];
    const lineCount = axis === 'ROW' ? nRows : nCols;
    const span = axis === 'ROW' ? nCols : nRows;
    const perpSpan = axis === 'ROW' ? nRows : nCols;
    if (L > span) continue;
    for (let line = 0; line < lineCount; line++) {
      for (let start = 0; start + L <= span; start++) {
        const positions = wordPositions(axis, line, start, L);
        let open = true;
        for (let k = 0; k < positions.length; k++) {
          const pos = positions[k];
          if (!movableSet.has(`${pos.r}.${pos.c}`)) { open = false; break; }
        }
        if (!open) continue;

        const last = positions[L - 1];
        for (let s = 0; s < shifts.length; s++) {
          const shift = shifts[s];
          if (shift % perpSpan === 0) continue;
          const finalCell = axis === 'ROW'
            ? { r: last.r + shift, c: last.c }
            : { r: last.r, c: last.c + shift };
          if (finalCell.r < 0 || finalCell.r >= nRows || finalCell.c < 0 || finalCell.c >= nCols) continue;
          if (!movableSet.has(`${finalCell.r}.${finalCell.c}`)) continue;
          if (positions.some(pos => pos.r === finalCell.r && pos.c === finalCell.c)) continue;
          placements.push({ word, axis, line, start, positions, finalCell });
        }
      }
    }
  }
  return placements;
}

function buildSmartShuffleMatrix(candidate, movableCells, movableLetters, beforeMatrix) {
  const matrix = beforeMatrix.map(row => row.slice());
  const pool = movableLetters.slice();
  const usedKeys = new Set();

  const takeLetter = ch => {
    const idx = pool.indexOf(ch);
    if (idx === -1) return false;
    pool.splice(idx, 1);
    return true;
  };

  const word = candidate.word;
  const L = word.length;
  for (let k = 0; k < L - 1; k++) {
    const pos = candidate.positions[k];
    if (!takeLetter(word[k])) return null;
    matrix[pos.r][pos.c] = word[k];
    usedKeys.add(`${pos.r}.${pos.c}`);
  }
  if (!takeLetter(word[L - 1])) return null;
  matrix[candidate.finalCell.r][candidate.finalCell.c] = word[L - 1];
  usedKeys.add(`${candidate.finalCell.r}.${candidate.finalCell.c}`);

  shuffleInPlace(pool, shuffleRandomRng);
  let poolIndex = 0;
  for (let i = 0; i < movableCells.length; i++) {
    const cell = movableCells[i];
    const key = `${cell.r}.${cell.c}`;
    if (usedKeys.has(key)) continue;
    if (poolIndex >= pool.length) return null;
    matrix[cell.r][cell.c] = pool[poolIndex++];
  }
  if (poolIndex !== pool.length) return null;
  return matrix;
}

function buildFallbackShuffleMatrix(movableCells, movableLetters, beforeMatrix) {
  const matrix = beforeMatrix.map(row => row.slice());
  const pool = movableLetters.slice();
  shuffleInPlace(pool, shuffleRandomRng);
  for (let i = 0; i < movableCells.length; i++) {
    const cell = movableCells[i];
    matrix[cell.r][cell.c] = pool[i];
  }
  return matrix;
}

function findSwapShuffleMatrix(movableCells, beforeMatrix) {
  const matrix = beforeMatrix.map(row => row.slice());
  for (let i = 0; i < movableCells.length; i++) {
    for (let j = i + 1; j < movableCells.length; j++) {
      const a = movableCells[i];
      const b = movableCells[j];
      if (matrix[a.r][a.c] === matrix[b.r][b.c]) continue;
      const tmp = matrix[a.r][a.c];
      matrix[a.r][a.c] = matrix[b.r][b.c];
      matrix[b.r][b.c] = tmp;
      if (!shuffleMatrixHasFreshMatch(matrix)) return matrix.map(row => row.slice());
      const back = matrix[a.r][a.c];
      matrix[a.r][a.c] = matrix[b.r][b.c];
      matrix[b.r][b.c] = back;
    }
  }
  return null;
}

function planSmartShuffle() {
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  const maxSpan = Math.max(nRows, nCols);
  const beforeMatrix = boardLetterMatrix();
  const movableCells = [];
  const movableLetters = [];

  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const tile = state.grid[r] && state.grid[r][c];
      if (!isMovableShuffleTile(tile)) continue;
      movableCells.push({ r, c });
      movableLetters.push(tile.letter);
    }
  }
  if (movableCells.length < 2) return null;
  if (new Set(movableLetters).size < 2) return null;

  const movableSet = new Set(movableCells.map(cell => `${cell.r}.${cell.c}`));
  const letterCounts = {};
  movableLetters.forEach(ch => { letterCounts[ch] = (letterCounts[ch] || 0) + 1; });

  const unsolvedWords = [];
  const seenWords = new Set();
  (state.targetWords || []).forEach(raw => {
    const word = normalizeWord(String(raw || ''));
    if (!word || seenWords.has(word)) return;
    seenWords.add(word);
    if (state.foundTargets && state.foundTargets.has(word)) return;
    if (state.claimedWords && state.claimedWords.has(word)) return;
    if (word.length < 3 || word.length > maxSpan) return;
    if (!canFormWordFromLetters(word, letterCounts)) return;
    unsolvedWords.push(word);
  });
  shuffleInPlace(unsolvedWords, shuffleRandomRng);

  const candidateLists = [];
  unsolvedWords.forEach(word => {
    const placements = buildSmartShufflePlacements(word, maxSpan, movableSet, nRows, nCols);
    if (!placements.length) return;
    shuffleInPlace(placements, shuffleRandomRng);
    candidateLists.push(placements);
  });

  const candidates = [];
  let maxPlacements = 0;
  candidateLists.forEach(list => { if (list.length > maxPlacements) maxPlacements = list.length; });
  for (let i = 0; i < maxPlacements; i++) {
    for (let w = 0; w < candidateLists.length; w++) {
      if (i < candidateLists[w].length) candidates.push(candidateLists[w][i]);
    }
  }

  const seenLayouts = new Set();
  for (let attempt = 0; attempt < SHUFFLE_SMART_ATTEMPTS && candidates.length; attempt++) {
    const candidate = candidates[attempt % candidates.length];
    const matrix = buildSmartShuffleMatrix(candidate, movableCells, movableLetters, beforeMatrix);
    if (!matrix) continue;
    const sig = shuffleMatrixSignature(matrix);
    if (seenLayouts.has(sig)) continue;
    seenLayouts.add(sig);
    if (!shuffleMatricesDiffer(matrix, beforeMatrix)) continue;
    if (shuffleMatrixHasFreshMatch(matrix)) continue;
    return { matrix, smart: true, word: candidate.word };
  }

  // پاسخ میانیِ تضمین‌دار برای تخته‌های شلوغ پس از چندین انفجار: اگر چیدمان کاملاً بی‌واژه
  // ساخته نشد، یک چیدمان L−۱ هوشمند بگزین که حداقل یک راهنمای واقعیِ تک‌لغزشی برای هدف
  // بسازد (بدون هیچ هدف حل‌نشده‌ی ازپیش‌آماده روی تخته). هیچ حرف تازه‌ای وارد نمی‌شود.
  if (candidates.length) {
    const unsolvedNow = (state.targetWords || []).filter(w => !state.foundTargets.has(w));
    for (let attempt = 0; attempt < 40; attempt++) {
      const candidate = candidates[(SHUFFLE_SMART_ATTEMPTS + attempt) % candidates.length];
      const matrix = buildSmartShuffleMatrix(candidate, movableCells, movableLetters, beforeMatrix);
      if (!matrix || !shuffleMatricesDiffer(matrix, beforeMatrix)) continue;
      if (unsolvedNow.some(w => letterMatrixHasWord(matrix, w))) continue;
      if (gravityHint12(matrix, unsolvedNow.length ? unsolvedNow : [candidate.word], 1)) {
        return { matrix, smart: true, word: candidate.word };
      }
    }
  }

  for (let attempt = 0; attempt < SHUFFLE_FALLBACK_ATTEMPTS; attempt++) {
    const matrix = buildFallbackShuffleMatrix(movableCells, movableLetters, beforeMatrix);
    const sig = shuffleMatrixSignature(matrix);
    if (seenLayouts.has(sig)) continue;
    seenLayouts.add(sig);
    if (!shuffleMatricesDiffer(matrix, beforeMatrix)) continue;
    if (shuffleMatrixHasFreshMatch(matrix)) continue;
    return { matrix, smart: false };
  }

  const swapMatrix = findSwapShuffleMatrix(movableCells, beforeMatrix);
  if (swapMatrix && shuffleMatricesDiffer(swapMatrix, beforeMatrix) &&
      !shuffleMatrixHasFreshMatch(swapMatrix)) {
    return { matrix: swapMatrix, smart: false };
  }
  return null;
}

function applyShuffleMatrix(matrix) {
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  const beforeGrid = state.grid;
  const movableCells = [];
  const tilesByLetter = new Map();

  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const tile = beforeGrid[r] && beforeGrid[r][c];
      if (!isMovableShuffleTile(tile)) continue;
      movableCells.push({ r, c });
      if (!tilesByLetter.has(tile.letter)) tilesByLetter.set(tile.letter, []);
      tilesByLetter.get(tile.letter).push(tile);
    }
  }

  const assignments = [];
  for (let i = 0; i < movableCells.length; i++) {
    const cell = movableCells[i];
    const letter = matrix[cell.r][cell.c];
    const bucket = tilesByLetter.get(letter);
    if (!bucket || !bucket.length) return false;
    assignments.push({ cell, tile: bucket.pop() });
  }
  for (const bucket of tilesByLetter.values()) {
    if (bucket.length) return false;
  }

  const nextGrid = beforeGrid.map(row => row.slice());
  for (let i = 0; i < assignments.length; i++) {
    const { cell, tile } = assignments[i];
    tile.r = cell.r;
    tile.c = cell.c;
    tile.matched = false;
    tile.locked = false;
    tile.bonusMatch = false;
    tile.bonusShimmer = 0;
    tile.flash = 0;
    tile.scale = 1;
    tile.yOffset = 0;
    tile.vy = 0;
    tile.fallDelay = 0;
    tile.bounceT = -1;
    tile.bounceAmp = 0;
    tile.dropFrom = 0;
    tile.dropDelay = 0;
    tile.dropDur = 0;
    tile.bounceAt = -1;
    tile.foundPulse = 0;
    tile.morph = 1;   // درخشش کوتاهِ نشستن حروف تازه در چیدمان
    nextGrid[cell.r][cell.c] = tile;
  }

  state.grid = nextGrid;
  return true;
}

// ۳. چینش مجدد هوشمند (۱۵ سکه؛ فصل ۱: اولین چینش هر مرحله رایگان است):
//    فقط همان حروف موجود تخته جابه‌جا می‌شوند
function triggerShuffle(options) {
  const freeAd = !!(options && options.free === true);
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  if (state.mode !== 'IDLE') return;
  // تور ایمنی ضد بن‌بست: اگر حروفِ تخته برای هیچ هدفِ حل‌نشده‌ای کافی نباشند،
  // جابه‌جایی همان حروف هم بی‌فایده است؛ پیش از هر کسر سکه، موج تازه می‌نشیند.
  if (ensureBoardSolvable({ source: 'shuffle' })) return;
  const freeStage = !freeAd && state.freeShuffleAvailable === true;
  if (!freeAd && !freeStage && state.coins < SHUFFLE_COST) {
    // سکه ناکافی: نخست امکان چینش تازه سنجیده می‌شود تا تبلیغ بی‌اثر پیشنهاد نشود
    if (!planSmartShuffle()) {
      showToast('چینش تازه‌ای ممکن نیست', 'info');
      return;
    }
    triggerHaptic('warning');
    const offer = typeof offerRewardedBooster === 'function' ? offerRewardedBooster('shuffle') : false;
    if (offer === 'pill' || offer === 'cap') return;
    showToast('سکه کافی نیست! (۱۵ سکه نیاز است)', 'warn');
    return;
  }

  const plan = planSmartShuffle();
  if (!plan || !applyShuffleMatrix(plan.matrix)) {
    showToast('چینش تازه‌ای ممکن نیست', 'info');
    return;
  }

  let usedFreeStage = false;
  if (!freeAd) {
    if (freeStage) {
      usedFreeStage = true;
      state.freeShuffleAvailable = false;
    } else {
      state.coins -= SHUFFLE_COST;
    }
  }
  if (typeof noteVictoryAssistance === 'function') noteVictoryAssistance();
  clearActiveHint();
  if (typeof notePlayerInteraction === 'function') notePlayerInteraction('shuffle');
  sound.playSnap();
  triggerHaptic('medium');   // استفاده از قدرت کمکی
  if (state.drag) {
    state.drag.active = false;
    state.drag.axis = null;
    state.drag.index = -1;
    state.drag.offsetPx = 0;
  }
  updateHUD();
  flushProgress();
  if (typeof pulseBoardShuffle === 'function') pulseBoardShuffle();
  wakeBoardLoop();
  return { usedFreeStage: usedFreeStage };
}


/********************************************************************
 * ۷.۴ب — نشانگر نرمِ بی‌حرکتی (Automatic FREE Idle Nudge)
 * ----------------------------------------------------------------------------
 *  اگر بازیکن در L2–L20 برای ۱۶ ثانیه، در L21–L50 برای ۲۰ ثانیه و در L51+ برای
 *  ۲۴ ثانیه هیچ تعاملی نداشته باشد، کوتاه‌ترین حرکت معتبر ۱ تا ۲ لغزشی به‌صورت
 *  یک درخشش طلاییِ ملایم و نشانه‌ی جهت‌دار روی همان ردیف/ستون نشان داده می‌شود؛
 *  کاملاً رایگان (۰ سکه)، در حالت کاهش حرکت ساکن، و با اولین لمس/لغزش/واژه پاک می‌شود.
 *  در آموزش مرحله‌ی ۱، مودال‌ها، تبلیغ، پیروزی، #screenReels و تب پنهان متوقف است.
 ********************************************************************/
const IDLE_NUDGE_EARLY_MS = 16000;
const IDLE_NUDGE_MID_MS = 20000;
const IDLE_NUDGE_LATE_MS = 24000;
let idleNudgeTimer = null;
let idleNudgeLastActivityAt = 0;
let idleNudgeTrackingLevel = 1;

function idleNudgeNow() {
  return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
    ? performance.now() : Date.now();
}

function idleNudgeDelayForLevel(levelNum) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 2)) return 0;          // مرحله‌ی ۱ آموزشی است
  if (lv <= 20) return IDLE_NUDGE_EARLY_MS;
  if (lv <= 50) return IDLE_NUDGE_MID_MS;   // پل نرم فصل ۲ (L21–L50)
  return IDLE_NUDGE_LATE_MS;
}

function idleNudgePaused() {
  if (typeof activeScreen !== 'undefined' && activeScreen !== 'game') return true;
  if (typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden')) return true;
  if (state.mode !== 'IDLE' || state.inputLocked) return true;
  if (typeof boardIsObscured === 'function' && boardIsObscured()) return true;
  if (typeof adPending !== 'undefined' && adPending) return true;
  return false;
}

function clearIdleNudge() {
  const had = !!state.idleNudge;
  state.idleNudge = null;
  if (had && typeof wakeBoardLoop === 'function') wakeBoardLoop();
  return had;
}

// کوتاه‌ترین حرکت معتبر ۱ یا ۲ لغزشی (لغزش میانی باید تخته را آرام نگه دارد).
function findIdleNudgeMove() {
  const base = boardLetterMatrix();
  const rows = base.length, cols = rows && Array.isArray(base[0]) ? base[0].length : 0;
  if (!rows || !cols) return null;
  const unsolved = (state.targetWords || []).filter(word => word && !state.foundTargets.has(word));
  if (!unsolved.length) return null;
  const targetSet = new Set(unsolved);
  const solvedBy = matrix => {
    const hits = scanLetterMatrix(matrix);
    for (let i = 0; i < hits.length; i++) if (targetSet.has(hits[i].word)) return hits[i].word;
    return null;
  };
  const moves = hintCanonicalMoves(rows, cols).slice().sort((a, b) =>
    a.steps - b.steps || (a.axis === b.axis ? 0 : a.axis === 'ROW' ? -1 : 1) ||
    a.index - b.index || a.delta - b.delta);
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    const next = applyHintMoveToMatrix(base, mv);
    const word = solvedBy(next);
    if (word) {
      return {
        depth: 1, axis: mv.axis, index: mv.index, delta: mv.delta,
        dir: mv.delta > 0 ? 1 : -1, steps: Math.abs(mv.delta), word: word,
        plan: [{ axis: mv.axis, index: mv.index, delta: mv.delta }]
      };
    }
  }
  for (let i = 0; i < moves.length; i++) {
    const m1 = moves[i];
    const mid = applyHintMoveToMatrix(base, m1);
    if (scanLetterMatrix(mid).length) continue;   // لغزش میانی باید آرام باشد
    for (let j = 0; j < moves.length; j++) {
      const m2 = moves[j];
      if (m2.axis === m1.axis && m2.index === m1.index) continue;
      const next = applyHintMoveToMatrix(mid, m2);
      const word = solvedBy(next);
      if (word) {
        return {
          depth: 2, axis: m1.axis, index: m1.index, delta: m1.delta,
          dir: m1.delta > 0 ? 1 : -1, steps: Math.abs(m1.delta), word: word,
          plan: [
            { axis: m1.axis, index: m1.index, delta: m1.delta },
            { axis: m2.axis, index: m2.index, delta: m2.delta }
          ]
        };
      }
    }
  }
  return null;
}

function idleNudgeTick() {
  idleNudgeTimer = null;
  if (maybeShowIdleNudge()) return;
  const lv = Math.floor(Number(state.level));
  if (!idleNudgeDelayForLevel(lv)) return;
  if (typeof activeScreen !== 'undefined' && activeScreen !== 'game') return;
  idleNudgeTimer = setTimeout(idleNudgeTick, 1000);
}

function scheduleIdleNudgeCheck() {
  if (idleNudgeTimer) {
    clearTimeout(idleNudgeTimer);
    idleNudgeTimer = null;
  }
  const lv = Math.floor(Number(state.level));
  const delay = idleNudgeDelayForLevel(lv);
  if (!delay) return;
  const elapsed = Math.max(0, idleNudgeNow() - idleNudgeLastActivityAt);
  const wait = Math.max(50, delay - elapsed);
  idleNudgeTimer = setTimeout(idleNudgeTick, wait);
}

function resetIdleNudgeTracking(levelNum) {
  idleNudgeTrackingLevel = Math.floor(Number(levelNum)) || 1;
  idleNudgeLastActivityAt = idleNudgeNow();
  clearIdleNudge();
  scheduleIdleNudgeCheck();
}

function notePlayerInteraction(kind) {
  idleNudgeLastActivityAt = idleNudgeNow();
  if (state.idleNudge) clearIdleNudge();
  scheduleIdleNudgeCheck();
}

function maybeShowIdleNudge(now) {
  const lv = Math.floor(Number(state.level));
  const delay = idleNudgeDelayForLevel(lv);
  if (!delay) return false;
  if (idleNudgePaused()) return false;
  const t = Number.isFinite(now) ? now : idleNudgeNow();
  if (t - idleNudgeLastActivityAt < delay) return false;
  if (state.idleNudge) return true;
  const move = findIdleNudgeMove();
  if (!move) return false;
  state.idleNudge = {
    axis: move.axis,
    index: move.index,
    dir: move.dir,
    delta: move.delta,
    steps: move.steps,
    depth: move.depth,
    word: move.word,
    plan: move.plan.map(step => ({ axis: step.axis, index: step.index, delta: step.delta })),
    shownAt: t
  };
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();
  return true;
}


/********************************************************************
 * ۷.۵ — جشن پایانی چهارحالته‌ی پایان مرحله (End-of-Level Word Burst Finale)
 *      در لحظه‌ی نشستن آخرین واژه‌ی هدف در لوح هدف و پیش از باز شدن مودال
 *      پیروزی اجرا می‌شود. کاشی‌های لوح روی #fx-canvas و کاشی‌های تخته روی
 *      بوم تخته رسم می‌شوند: هیچ گره‌ی DOM تازه‌ای ساخته نمی‌شود و هندسه‌ی
 *      خانه‌ها و تخته دست‌نخورده می‌ماند.
 *
 *      ریتم سینماییِ سه‌پرده‌ای در پنجره‌ی ۲۶۵۰ تا ۲۹۰۰ میلی‌ثانیه:
 *        · ۰ تا ۴۵۰ms      پیش‌درآمد: تورم، لرزش ریز و رگه‌های شکست زر-فیروزه
 *        · ۴۵۰ تا ۱۸۵۰ms   موج‌های انفجار با گام‌های آرام و خوانا
 *        · ۱۸۵۰ تا ۲۶۵۰ms  سقوط اسلوموشن، چرخش سه‌بعدی و محوشدنِ نرم
 *      هیچ ذره‌ای با «برش» ناگهانی حذف نمی‌شود؛ شیبِ BOARD_SETTLE_MS در
 *      آخرین ۳۴۰ms پنجره همه را هم‌زمان با باز شدن مودال به صفر می‌رساند.
 ********************************************************************/
const FINALE_STYLES = ['domino', 'supernova', 'word-salvo', 'vortex'];
// پنجره‌ی سینماییِ آرام: ۲۶۵۰ تا ۲۹۰۰ میلی‌ثانیه (پیش‌تر ۱۵۵۰ تا ۱۷۵۰ بود)
const FINALE_MIN_MS = 2650;
const FINALE_MAX_MS = 2900;

/* ── ریتم سه‌پرده‌ایِ جشن ────────────────────────────────────────────────
 * پرده ۱ — ۰ تا ۴۵۰ms       پیش‌درآمد: تورم کاشی، لرزش ریز و رگه‌های شکست
 * پرده ۲ — ۴۵۰ تا ۱۸۵۰ms    موج‌های انفجار (گام‌ها به حالت بستگی دارد)
 * پرده ۳ — ۱۸۵۰ تا ۲۶۵۰ms   سقوط آرام، چرخش سه‌بعدی و محوشدنِ نرم ترکش‌ها
 * هیچ ذره‌ای با «برش» ناگهانی حذف نمی‌شود؛ فقط شیبِ settle در انتها.
 * ────────────────────────────────────────────────────────────────────── */
const FINALE_ANTICIPATION_MS = 450;      // بیتِ شارژ انرژی و شکست زرین
const BOARD_WAVE_START_MS = 450;         // نخستین انفجار تخته
const BOARD_WAVE_END_MS = 1850;          // آخرین انفجار تخته
const BOARD_SHARD_LIFE_MIN_MS = 1200;    // اسلوموشن: ۱۲۰۰ تا ۱۴۵۰ms
const BOARD_SHARD_LIFE_MS = 1450;
const BOARD_SHARD_GRAVITY = 258;         // جاذبه‌ی کم (۲۴۰ تا ۲۸۰)
const BOARD_SHARD_DRAG = 2.14;           // ≈۰.۹۶۵ در هر فریم ۶۰fps
const BOARD_SETTLE_MS = 340;             // شیبِ محوشدن هم‌زمان با مودال
const BOARD_DIAG_STEP_MIN_MS = 165;      // فاصله‌ی موج‌های قطری
const BOARD_DIAG_STEP_MAX_MS = 195;
const BOARD_CELL_LEAD_MS = 120;          // تورم سفید-طلایی پیش از ترکیدن
const BOARD_ROW_STEP_MIN_MS = 380;       // فاصله‌ی سطرها / گروه‌های واژه
const BOARD_ROW_STEP_MAX_MS = 440;
const BOARD_ROW_STEP_MS = 410;
const BOARD_ROW_LEAD_MS = 160;           // فلاش گداخته‌ی هر سطر پیش از انفجار
const BOARD_SHOCK_SPREAD_MS = 750;       // پخش شعاعی کاشی‌ها پس از پیش‌درآمد
const BOARD_SHOCK_RING_MS = 1150;        // باز شدن دو حلقه‌ی هم‌مرکز
const BOARD_SHOCK_SPEED_SCALE = 0.55;    // ۴۵٪ کندتر از انفجار معمولی
const BOARD_SWIRL_MS = 750;              // گرداب صعودیِ درجا
const BOARD_FLIGHT_MS = 1050;            // پرواز بزیه به‌سوی لوح و مدالیون
const BOARD_SWIRL_STAGGER_MS = 400;      // پخش شروع گرداب (جریان دیده شود)
const BOARD_DUST_MAX = 420;              // سقف غبار و ردِّ ستاره‌ای

// هر حالتِ جشن با حالتِ هم‌خوانِ خودش روی تخته جفت می‌شود تا هر دو نیمه‌ی
// صحنه (لوح هدف بالا + تخته‌ی پایین) هم‌زمان و با یک ریتم بزنند.
const FINALE_BOARD_MODE = {
  domino: 'diagonal-cascade',
  supernova: 'center-shockwave',
  'word-salvo': 'row-salvo',
  vortex: 'spiral-ascension'
};

// بودجه‌ی موج تخته اکنون در ثابت‌های بالا تعریف شده است (BOARD_WAVE_START_MS
// تا BOARD_WAVE_END_MS). عمر ترکش‌ها به‌جای «برش» با شیبِ BOARD_SETTLE_MS
// هم‌زمان با باز شدن مودال به صفر می‌رسد.

let lastFinaleStyle = null;      // حالت قبلی؛ هرگز پشت‌سرهم تکرار نمی‌شود
let finaleTimers = [];           // تایمرهای درون جشن (در endFinale پاک می‌شوند)

const BOARD_FINALE_STYLES = ['diagonal-cascade', 'center-shockwave', 'row-salvo', 'spiral-ascension'];
let lastBoardFinaleStyle = null;
let boardFinaleCycle = [];
const finaleHiddenCells = new Set();
const boardFinale = {
  active: false,
  cells: [],
  shards: [],
  sparks: [],
  rings: [],
  dust: [],
  slotTiles: [],
  slotCracks: [],
  anticipationMs: FINALE_ANTICIPATION_MS,
  settleAt: 0,
  lastDustAt: 0,
  tablet: null,
  medal: null,
  t0: 0,
  style: null
};

/* ── هندسه‌ی رگه‌های شکست (یک‌بار ساخته و هر فریم فقط «باز» می‌شود) ─────
 * هر رگه یک چندضلعیِ باز است با مختصات نرمال‌شده در بازه‌ی ±۰.۵ اندازه‌ی
 * کاشی؛ ریشه در مرکز کاشی و شاخه‌ها به‌سمت لبه‌ها می‌دوند.
 * ======================================================================*/
function finaleCrackRand(r, c) {
  let s = ((r + 1) * 73856093) ^ ((c + 1) * 19349663) ^ 0x9e3779b9;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) % 1000) / 1000;
  };
}

function buildFinaleCracks(r, c) {
  const rand = finaleCrackRand(r, c);
  const veins = [];
  const main = 3 + Math.floor(rand() * 2);        // ۳ یا ۴ رگه‌ی اصلی
  for (let i = 0; i < main; i++) {
    const baseAngle = (Math.PI * 2 * i) / main + (rand() - 0.5) * 0.8;
    const path = [{ x: 0, y: 0 }];
    const steps = 3 + Math.floor(rand() * 2);
    let px = 0, py = 0;
    for (let k = 1; k <= steps; k++) {
      const reach = (k / steps) * (0.30 + rand() * 0.20);
      const angle = baseAngle + (rand() - 0.5) * 0.6;
      px = Math.cos(angle) * reach;
      py = Math.sin(angle) * reach;
      path.push({ x: px, y: py });
      if (k > 1 && rand() > 0.5) {
        const branch = baseAngle + (rand() > 0.5 ? 0.95 : -0.95);
        veins.push([
          { x: px, y: py },
          { x: px + Math.cos(branch) * 0.11, y: py + Math.sin(branch) * 0.11 },
          { x: px + Math.cos(branch + 0.35) * 0.17, y: py + Math.sin(branch + 0.35) * 0.17 }
        ]);
      }
    }
    veins.push(path);
  }
  return veins;
}

// رگه‌ها را تا «پیشرفت» مشخص می‌کشد: رشد تدریجی از مرکز به لبه.
// همه‌ی رگه‌ها در یک مسیر جمع می‌شوند تا هر لایه فقط یک stroke بزند
// (روی تخته‌ی ۵×۵ این کار ده‌ها فراخوانی را در هر فریم حذف می‌کند).
function strokeFinaleCracks(g, veins, cx, cy, size, progress) {
  g.beginPath();
  for (const path of veins) {
    const total = path.length - 1;
    const shown = Math.max(1, Math.ceil(total * progress));
    g.moveTo(cx + path[0].x * size, cy + path[0].y * size);
    for (let i = 1; i <= shown && i < path.length; i++) {
      g.lineTo(cx + path[i].x * size, cy + path[i].y * size);
    }
  }
  g.stroke();
}

// یک قطعه‌ی چندضلعیِ نامنظم برای ترکشِ سه‌بعدی (۴ تا ۶ ضلع)
function buildShardPoly(seed) {
  const sides = 4 + (seed % 3);
  const pts = [];
  for (let k = 0; k < sides; k++) {
    const a = (Math.PI * 2 * k) / sides + (Math.random() - 0.5) * 0.5;
    const r = 0.6 + Math.random() * 0.4;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

function pickBoardFinaleStyle() {
  if (!boardFinaleCycle.length) {
    boardFinaleCycle = BOARD_FINALE_STYLES.slice();
    for (let i = boardFinaleCycle.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [boardFinaleCycle[i], boardFinaleCycle[j]] = [boardFinaleCycle[j], boardFinaleCycle[i]];
    }
    if (boardFinaleCycle[0] === lastBoardFinaleStyle) {
      [boardFinaleCycle[0], boardFinaleCycle[1]] = [boardFinaleCycle[1], boardFinaleCycle[0]];
    }
  }
  lastBoardFinaleStyle = boardFinaleCycle.shift();
  return lastBoardFinaleStyle;
}

function startBoardFinale(requestedStyle, slotTiles) {
  const L = getBoardLayout();
  const style = BOARD_FINALE_STYLES.includes(requestedStyle) ? requestedStyle : pickBoardFinaleStyle();
  boardFinale.shards.length = 0;
  boardFinale.sparks.length = 0;
  boardFinale.rings.length = 0;
  boardFinale.dust.length = 0;
  boardFinale.lastDustAt = 0;
  boardFinale.settleAt = 0;
  boardFinale.anticipationMs = FINALE_ANTICIPATION_MS;
  boardFinale.medal = finaleMedallionCenter();
  boardFinale.tablet = finaleTabletCenter();
  boardFinale.slotTiles = (slotTiles || []).slice();
  boardFinale.slotCracks = boardFinale.slotTiles.map((tile, i) =>
    buildFinaleCracks(tile.groupIndex || 0, i + 1));
  const cx = L.W / 2, cy = L.H / 2;
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  const cells = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      if (!state.grid[r] || !state.grid[r][c]) continue;
      const x = L.x + c * L.pitch + L.tile / 2;
      const y = L.y + r * L.pitch + L.tile / 2;
      cells.push({ r, c, x, y, size: L.tile, distance: Math.hypot(x - cx, y - cy), triggered: false });
    }
  }
  cells.sort((a, b) => a.r + a.c - b.r - b.c || b.c - a.c);
  const reach = Math.max(1, ...cells.map(cell => cell.distance));

  // گام دومینوی قطری: هر قطر یک «گام» است، نه هر کاشی. روی rows×cols تعداد
  // قطرهای r+c برابر nRows + nCols − ۱ است (روی N×N همان 2N−1 قبلی).
  const diagonals = Math.max(1, nRows + nCols - 1);
  const intraStep = 12;
  const intraBudget = (Math.max(nRows, nCols) - 1) * intraStep;
  const diagStep = Math.min(
    BOARD_DIAG_STEP_MAX_MS,
    Math.max(BOARD_DIAG_STEP_MIN_MS,
      Math.floor((BOARD_WAVE_END_MS - BOARD_WAVE_START_MS - intraBudget) / Math.max(1, diagonals - 1)))
  );

  // گام شلیک سطری: ۳۸۰ تا ۴۴۰ms بین سطرها
  const rowStep = Math.min(
    BOARD_ROW_STEP_MAX_MS,
    Math.max(BOARD_ROW_STEP_MIN_MS,
      Math.floor((BOARD_WAVE_END_MS - BOARD_WAVE_START_MS) / Math.max(1, nRows - 1)))
  );

  const diagSeen = new Map();
  cells.forEach((cell, i) => {
    const d = cell.r + cell.c;
    const within = diagSeen.get(d) || 0;
    diagSeen.set(d, within + 1);
    cell.lead = 0;
    if (style === 'diagonal-cascade') {
      // موج قطری با توالیِ ریزِ درون‌قطری تا زنجیره «نفس بکشد»
      cell.delay = BOARD_WAVE_START_MS + d * diagStep + within * intraStep;
      cell.lead = BOARD_CELL_LEAD_MS;
    } else if (style === 'center-shockwave') {
      // از مرکز تا گوشه‌ها در ۰ تا ۷۵۰ms پس از پیش‌درآمد
      cell.delay = BOARD_WAVE_START_MS + (cell.distance / reach) * BOARD_SHOCK_SPREAD_MS;
    } else if (style === 'row-salvo') {
      cell.delay = BOARD_WAVE_START_MS + cell.r * rowStep;
      cell.lead = BOARD_ROW_LEAD_MS;
    } else {
      // گرداب: هر کاشی با گامِ قطریِ خودش کنده می‌شود (پس از پیش‌درآمد)
      cell.delay = FINALE_ANTICIPATION_MS +
        (cell.r + cell.c) / Math.max(1, nRows + nCols - 2) * BOARD_SWIRL_STAGGER_MS;
    }
    cell.angle = cell.distance > 1 ? Math.atan2(cell.y - cy, cell.x - cx) : i * 2.4;
    cell.cracks = buildFinaleCracks(cell.r, cell.c);
    if (style === 'diagonal-cascade') {
      finaleTimers.push(setTimeout(() => SFX.boardFinaleTick(i), cell.delay + cell.lead));
    }
  });
  finaleHiddenCells.clear();
  boardFinale.active = true;
  boardFinale.cells = cells;
  boardFinale.t0 = performance.now();
  boardFinale.style = style;
  if (style === 'center-shockwave') {
    // دو حلقه‌ی هم‌مرکزِ زر چکش‌خورده و فیروزه‌ی شوش که در ۱۱۵۰ms باز می‌شوند
    const span = Math.hypot(L.W, L.H) / 2;
    const ringT0 = boardFinale.t0 + BOARD_WAVE_START_MS;
    boardFinale.rings.push({ x: cx, y: cy, r0: 6, r1: span * 1.02, born: ringT0, dur: BOARD_SHOCK_RING_MS, width: 5.5, turq: false });
    boardFinale.rings.push({ x: cx, y: cy, r0: 4, r1: span * 0.88, born: ringT0 + 70, dur: BOARD_SHOCK_RING_MS - 70, width: 3.6, turq: true });
    boardFinale.rings.push({ x: cx, y: cy, r0: 10, r1: span * 0.58, born: ringT0 + 150, dur: 820, width: 2.6, turq: false });
    finaleTimers.push(setTimeout(() => SFX.boardFinaleImpact(), BOARD_WAVE_START_MS - 40));
  } else if (style === 'row-salvo') {
    for (let r = 0; r < nRows; r++) {
      finaleTimers.push(setTimeout(() => SFX.boardFinaleImpact(r), BOARD_WAVE_START_MS + r * rowStep + BOARD_ROW_LEAD_MS));
    }
  } else if (style === 'spiral-ascension') {
    finaleTimers.push(setTimeout(() => SFX.boardFinaleRise(), FINALE_ANTICIPATION_MS));
  }
  fxKick();
  wakeBoardLoop();

  // طول واقعیِ همین موج: آخرین انفجار + دنباله‌ی اسلوموشن
  if (style === 'spiral-ascension') {
    return FINALE_ANTICIPATION_MS + BOARD_SWIRL_STAGGER_MS + BOARD_SWIRL_MS + BOARD_FLIGHT_MS + 220;
  }
  const lastBoom = cells.reduce((max, cell) => Math.max(max, cell.delay + cell.lead), 0);
  const tail = style === 'center-shockwave' ? 980 : 960;
  return Math.max(FINALE_ANTICIPATION_MS, lastBoom + tail);
}

// انتخاب حالت بعدی با حذف قطعیِ حالت قبلی
function pickFinaleStyle() {
  const pool = FINALE_STYLES.filter(style => style !== lastFinaleStyle);
  const style = pool[Math.floor(Math.random() * pool.length)];
  lastFinaleStyle = style;
  return style;
}

// پاک‌سازی قطعی: هیچ تایمر، کاشی، ذره، هاله یا کلاس گذرایی باقی نمی‌ماند
function endFinale() {
  boardFinale.active = false;
  boardFinale.cells.length = 0;
  boardFinale.shards.length = 0;
  boardFinale.sparks.length = 0;
  boardFinale.rings.length = 0;
  finaleHiddenCells.clear();
  finaleTimers.forEach(id => clearTimeout(id));
  finaleTimers = [];
  boardFinale.dust.length = 0;
  boardFinale.slotTiles.length = 0;
  boardFinale.slotCracks.length = 0;
  boardFinale.settleAt = 0;
  boardFinale.lastDustAt = 0;
  FX.tiles.length = 0;
  FX.stars.length = 0;
  FX.glows.length = 0;
  FX.screenShake = null;
  const screen = document.getElementById('game-screen');
  if (screen && screen.style) screen.style.transform = '';
  const badge = document.querySelector('.stage-badge');
  if (badge && badge.classList) badge.classList.remove('fx-medallion-corona');
  wakeBoardLoop();   // یک فریم تمیزِ نشسته پس از پاک شدنِ ماسک جشن
}

/* همه‌ی کاشی‌های زرینِ حل‌شده‌ی لوح هدف، با مختصات دید و اندازه‌ی واقعی.
 * همه‌ی getBoundingClientRectها در یک گذر و پیش از هر نوشتنِ DOM/بوم خوانده
 * می‌شوند تا شروع جشن پایانی هرگز با یک چیدمانِ اجباریِ میانِ کار گره نخورد. */
function collectFinaleTiles() {
  const host = document.getElementById('hudGoalSlots');
  if (!host || !host.querySelectorAll) return [];

  // گذر ۱ — فقط گردآوریِ گره‌ها (هیچ خواندنِ چیدمانی)
  const slots = [];
  host.querySelectorAll('.obj-word').forEach((group, groupIndex) => {
    group.querySelectorAll('.obj-slot.is-filled').forEach(slot => {
      slots.push({ groupIndex, slot });
    });
  });

  // گذر ۲ — همه‌ی خواندن‌ها پشت سر هم، بدون هیچ نوشتنی میانشان
  const rects = new Array(slots.length);
  for (let i = 0; i < slots.length; i++) rects[i] = slots[i].slot.getBoundingClientRect();

  // گذر ۳ — ساخت آبجکت‌های نمایشی
  const tiles = [];
  for (let i = 0; i < slots.length; i++) {
    const rect = rects[i];
    if (!rect || !rect.width || !rect.height) continue;
    tiles.push({
      groupIndex: slots[i].groupIndex,
      letter: slots[i].slot.textContent || '',
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      w: rect.width,
      h: rect.height,
      row: Math.round(rect.top)
    });
  }
  return tiles;
}

// گروه‌بندی کاشی‌ها به تفکیک واژه، به ترتیب نمایش در لوح (واژه ۱ ← واژه ۳)
function groupFinaleWords(tiles) {
  const groups = [];
  tiles.forEach(tile => {
    let group = groups[tile.groupIndex];
    if (!group) {
      group = groups[tile.groupIndex] = { tiles: [], cx: 0, cy: 0, w: 0 };
    }
    group.tiles.push(tile);
  });
  return groups.filter(Boolean).map(group => {
    const xs = group.tiles.map(tile => tile.x);
    const ys = group.tiles.map(tile => tile.y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    group.cx = (left + right) / 2;
    group.cy = (ys[0] + ys[ys.length - 1]) / 2;
    group.w = right - left + group.tiles[0].w;
    return group;
  });
}

// مرکز هندسی لوح هدف
function finaleTabletCenter() {
  const card = document.querySelector('.objective-card');
  if (card && card.getBoundingClientRect) {
    const r = card.getBoundingClientRect();
    if (r.width || r.height) {
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    }
  }
  return { x: window.innerWidth / 2, y: 80, w: window.innerWidth, h: 60 };
}

// مرکز مدالیون مرحله (بالا-وسط)
function finaleMedallionCenter() {
  const badge = document.querySelector('.stage-badge');
  if (badge && badge.getBoundingClientRect) {
    const r = badge.getBoundingClientRect();
    if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return { x: window.innerWidth / 2, y: 32 };
}

// گروه‌بندی کاشی‌های لوح به «موج سطری»: هر سطر یک گام، درون سطر از راست به چپ
function groupFinaleRows(tiles) {
  const buckets = new Map();
  tiles.forEach(tile => {
    const key = Math.round(tile.row / 10);
    let row = buckets.get(key);
    if (!row) {
      row = { tiles: [], y: tile.row };
      buckets.set(key, row);
    }
    row.tiles.push(tile);
  });
  const rows = [...buckets.values()];
  rows.forEach(row => {
    row.tiles.sort((a, b) => b.x - a.x);   // راست به چپ
    row.y = row.tiles.reduce((sum, tile) => sum + tile.y, 0) / row.tiles.length;
  });
  rows.sort((a, b) => a.y - b.y);
  return rows;
}

// حالت A — دومینوی سطری روی لوح هدف: هر ۱۶۵ تا ۱۹۵ms یک سطر کامل با توالیِ
// ۴۵ms درون‌سطری پاپ می‌خورد، سفید-طلایی می‌درخشد، به ذرات زر چکش‌خورده و
// فیروزه‌ی شوش متلاشی می‌شود و یک پله‌ی موسیقایی صعودی می‌نوازد.
function finaleDomino(tiles) {
  const rows = groupFinaleRows(tiles);
  const inner = 45;
  const popMs = 240;
  const step = rows.length > 1
    ? Math.min(BOARD_DIAG_STEP_MAX_MS, Math.max(BOARD_DIAG_STEP_MIN_MS,
        Math.floor(1150 / (rows.length - 1))))
    : 0;
  let chime = 0;
  let last = FINALE_ANTICIPATION_MS;
  rows.forEach((row, ri) => {
    row.tiles.forEach((tile, ti) => {
      const delay = FINALE_ANTICIPATION_MS + ri * step + ti * inner;
      last = Math.max(last, delay);
      fxFinaleTile(tile, {
        kind: 'pop',
        delay,
        dur: popMs,
        scale: 1.34,
        lift: 14,
        letter: tile.letter,
        burst: 'shards',
        burstCount: 14
      });
      SFX.finaleChime(chime++, delay / 1000);
    });
  });
  return last + popMs;
}

// حالت B — ابرنواختر شعاعی از مرکز لوح هدف: دو حلقه‌ی هم‌مرکزِ زر و فیروزه در
// ۱۱۵۰ms باز می‌شوند، پالس طلایی هم‌زمان روی تخته‌ی سنگی می‌نشیند، کاشی‌ها با
// فاصله‌ی ۰ تا ۷۵۰ms از مرکز تا گوشه‌ها پرتاب می‌شوند (سرعت شعاعی ۴۵٪ کم‌تر
// تا انفجار خوانا باشد) و آکورد رزونانسی همراه‌اش است.
function finaleSupernova(tiles) {
  const c = finaleTabletCenter();
  const reach = Math.max(c.w, c.h) * 1.02 + 150;
  const base = FINALE_ANTICIPATION_MS;

  fxRing(c.x, c.y, 8, reach, FINALE_GOLD_RGB, BOARD_SHOCK_RING_MS);
  fxRing(c.x, c.y, 4, reach * 0.88, FINALE_TURQ_RGB, BOARD_SHOCK_RING_MS - 80);
  fxRing(c.x, c.y, 12, reach * 0.58, FINALE_GOLD_RGB, 860);
  fxGlow(c.x, c.y, c.h * 0.6, FINALE_GOLD_RGB, 940, {
    r1: reach * 0.74,
    peak: 0.72,
    delay: base - 110
  });

  // پالس طلایی هم‌زمان روی تخته‌ی سنگی زیر لوح (کم‌رنگ: حلقه‌های موج ضربه‌ای
  // باید روی همین زمینه خوانا بمانند)
  const L = getBoardLayout();
  const board = boardToViewport(L.W / 2, L.H / 2);
  const size = L.S * board.s;
  fxGlow(board.x, board.y, size * 0.3, FINALE_GOLD_RGB, 900, { r1: size * 0.6, peak: 0.28, delay: base - 70 });
  fxRing(board.x, board.y, size * 0.18, size * 0.64, FINALE_GOLD_RGB, 900);

  const far = Math.max(1, ...tiles.map(tile => Math.hypot(tile.x - c.x, tile.y - c.y)));
  tiles.forEach((tile, i) => {
    const dx = tile.x - c.x;
    const dy = tile.y - c.y;
    const len = Math.hypot(dx, dy);
    const angle = len > 4
      ? Math.atan2(dy, dx)
      : (Math.PI * 2 * i) / Math.max(1, tiles.length);
    fxFinaleTile(tile, {
      kind: 'blast',
      delay: base + len / far * BOARD_SHOCK_SPREAD_MS,
      dur: 900,
      scale: 1.26,
      angle,
      dist: (58 + (i % 3) * 22) * BOARD_SHOCK_SPEED_SCALE,
      spin: (i % 2 ? 1 : -1) * 5.5,
      letter: tile.letter,
      burst: 'embers',
      burstCount: 11,
      burstSpread: 0.6
    });
  });

  fxScreenShake(3, 320);
  SFX.finaleBurstChord(base / 1000);
  return base + BOARD_SHOCK_SPREAD_MS + 900 + 140;
}

// حالت C — شلیک واژه‌به‌واژه: هر ۴۱۰ms یک گروه واژه با یک تورم گداخته‌ی
// ۱۶۰ms روشن می‌شود، به طلای گداخته می‌درخشد، کمی بالا می‌پرد و باران
// جرقه‌های ستاره‌ای با ضربه‌ی کوبه‌ای-زنگوله‌ای می‌بارد.
function finaleWordSalvo(tiles) {
  const groups = groupFinaleWords(tiles);
  const base = FINALE_ANTICIPATION_MS;
  const step = BOARD_ROW_STEP_MS;        // ۴۱۰ms در بازه‌ی ۳۸۰ تا ۴۴۰
  const preFlash = BOARD_ROW_LEAD_MS;    // ۱۶۰ms تورم گداخته
  const hold = 820;
  groups.forEach((group, i) => {
    const delay = base + i * step;
    // تورم گداخته: هاله‌ی زرینِ کوتاه که واژه را «پیش از» ترکیدن روشن می‌کند
    fxGlow(group.cx, group.cy, group.w * 0.34, FINALE_GOLD_RGB, preFlash, {
      r1: group.w * 0.64,
      peak: 0.62,
      delay: delay - preFlash
    });
    group.tiles.forEach(tile => {
      fxFinaleTile(tile, {
        kind: 'pop',
        delay,
        dur: 300,
        scale: 1.26,
        lift: 11,
        letter: tile.letter,
        burst: 'none'
      });
    });
    fxGlow(group.cx, group.cy, group.w * 0.5, FINALE_GOLD_RGB, 520, {
      r1: group.w * 0.95,
      peak: 0.88,
      delay
    });
    fxFinaleStars(group.cx, group.cy, 32, delay + 40, 1);
    SFX.finaleSalvo(i, delay / 1000);
  });
  return base + Math.max(0, groups.length - 1) * step + hold;
}

// حالت D — گرداب صعودی: همه‌ی کاشی‌ها ۷۵۰ms در مارپیچی صعودی بالای تخته
// می‌چرخند، سپس ۱۰۵۰ms در مسیر بزیه‌ی منحنی به لوح هدف و مدالیون مرحله
// پرواز می‌کنند و ردِّ ستاره‌ایِ زر-فیروزه از خود جا می‌گذارند.
function finaleVortex(tiles) {
  const medal = finaleMedallionCenter();
  const tablet = finaleTabletCenter();
  const swirlMs = BOARD_SWIRL_MS;
  const flightMs = BOARD_FLIGHT_MS;
  const stagger = 12;
  tiles.forEach((tile, i) => {
    fxFinaleTile(tile, {
      kind: 'vortex',
      delay: FINALE_ANTICIPATION_MS + i * stagger,
      dur: swirlMs + flightMs,
      swirlMs,
      to: i % 2 ? medal : tablet,
      swirl: 20 + (i % 3) * 7,
      letter: tile.letter,
      burst: 'embers',
      burstCount: 8,
      burstSpread: 0.7
    });
  });
  const land = FINALE_ANTICIPATION_MS + Math.max(0, tiles.length - 1) * stagger + swirlMs + flightMs;
  finaleTimers.push(setTimeout(() => {
    pulseMedallionCorona(520);
    fxGlow(medal.x, medal.y, 34, FINALE_GOLD_RGB, 520, { r1: 104, peak: 0.95 });
    fxRing(medal.x, medal.y, 12, 92, FINALE_GOLD_RGB, 520);
    fxRing(medal.x, medal.y, 8, 70, FINALE_TURQ_RGB, 470);
  }, Math.max(0, land - 160)));
  SFX.finaleVortex(FINALE_ANTICIPATION_MS / 1000, land / 1000);
  return land + 320;
}

// «نفس زرین» پایانی: هاله‌ی آرام روی لوح هدف و تخته، درست پیش از مودال.
// فقط زمانی می‌نشیند که جلوه‌های حالت پیش از پایان پنجره تمام شده باشند،
// تا هیچ‌جا سکوت تصویری نماند.
function finaleClosingBreath(wait) {
  finaleTimers.push(setTimeout(() => {
    const c = finaleTabletCenter();
    fxGlow(c.x, c.y, c.h * 0.5, FINALE_GOLD_RGB, 460, {
      r1: Math.max(c.w, c.h) * 0.9,
      peak: 0.55
    });
    fxRing(c.x, c.y, 10, Math.max(c.w, c.h) * 0.74, FINALE_TURQ_RGB, 460);
    const L = getBoardLayout();
    const board = boardToViewport(L.W / 2, L.H / 2);
    fxGlow(board.x, board.y, L.S * 0.3, FINALE_GOLD_RGB, 420, { r1: L.S * 0.74, peak: 0.38 });
  }, Math.max(0, wait - 460)));
}

// اجرای یک حالت مشخص و زمان‌بندی قطعیِ پایان آن (۲۶۵۰ تا ۲۹۰۰ میلی‌ثانیه)
function runFinale(style, onDone) {
  // مبدأ پنجره: همین لحظه. چیدمان و ساخت ذرات (که چند ده میلی‌ثانیه طول
  // می‌کشد) نباید از بودجه‌ی پنجره کم شود، وگرنه مودال دیرتر از ۲۹۰۰ باز می‌شود.
  const startedAt = performance.now();
  const tiles = collectFinaleTiles();
  const mode = FINALE_STYLES.indexOf(style) === -1 ? pickFinaleStyle() : style;
  let total = FINALE_MIN_MS;
  try {
    if (mode === 'supernova') total = finaleSupernova(tiles);
    else if (mode === 'word-salvo') total = finaleWordSalvo(tiles);
    else if (mode === 'vortex') total = finaleVortex(tiles);
    else total = finaleDomino(tiles);
  } catch (err) {
    total = 0;   // هر خطایی در جلوه‌ها نباید مودال پیروزی را متوقف کند
  }
  try {
    total = Math.max(total, startBoardFinale(FINALE_BOARD_MODE[mode], tiles));
  } catch (err) {
    boardFinale.active = false;
    finaleHiddenCells.clear();
  }
  const wait = Math.min(Math.max(total, FINALE_MIN_MS), FINALE_MAX_MS);
  // شیبِ محوشدنِ هم‌زمان با مودال: هیچ ترکشی «بریده» نمی‌شود، فقط در
  // آخرین ۳۴۰ms پنجره با یک منحنی نرم به صفر می‌رسد.
  if (boardFinale.active) boardFinale.settleAt = boardFinale.t0 + wait;
  if (wait - total > 200) finaleClosingBreath(wait);
  const spent = performance.now() - startedAt;
  finaleTimers.push(setTimeout(() => { endFinale(); if (onDone) onDone(); }, Math.max(0, wait - spent)));
  return { style: mode, duration: wait, tiles: tiles.length };
}


/********************************************************************
 * ۸. چیدمان آغازین با «پرایمینگ فضایی» (Spatial Priming Layout)
 * ----------------------------------------------------------------------------
 *  این پاس فقط برای تخته‌ی آغازینِ تازه‌ی مرحله (موج ۱) اجرا می‌شود و صرفاً
 *  جای خانه‌ی همان حروفِ تأییدشده را عوض می‌کند: هیچ حرفی کم یا زیاد نمی‌شود،
 *  هیچ واژه‌ی هدفی عوض نمی‌شود و خروجی از seed مرحله کاملاً قطعی است.
 *  (buildLevelBoard دست‌نخورده می‌ماند؛ loadLevel و پنل مدیریت همین پاس را
 *   روی تخته‌ی خامِ تأییدشده اجرا می‌کنند تا خروجی هر دو یکی باشد.)
 *
 *  مختصات دیداری (بر پایه‌ی renderer.js: x = layout.x + c * pitch):
 *    c = 0        ⇒ ستونِ چپِ دیداری
 *    c = cols - 1 ⇒ ستونِ راستِ دیداری
 *    r = 0        ⇒ ردیفِ بالا
 *  پس گامِ خوانشِ فارسی (راست‌به‌چپ) یعنی visualStepLeft(r, c) = (r, c - 1).
 *
 *  باندها:
 *    ۱ (مراحل ۲–۲۰): ۲ واژه‌ی آغازگر (یا ۱ اگر موج ۱ حداکثر ۲ هدف باشد):
 *        قلاب = خمِ L راست‌به‌چپ، پژواک = خوشه‌ی فشرده‌ی ۲×۲
 *    ۲ (۲۱–۶۰): قلابِ خمِ L یا پله‌ی Z؛ و اگر موج ۱ ≥ ۴ هدف باشد، خوشه‌ی نرم ۲×۲/۲×۳.
 *        برای L21–L50 کفِ آسانیِ زنده (evaluateEarlyLiveEaseFloor) روی هر نامزد
 *        اجباری است: چند جای‌گذاری/جهتِ قلاب جست‌وجو می‌شود و اگر هیچ چیدمان
 *        پرایم‌شده‌ای کف را پاس نکند، تمیز به تخته‌ی آرام glance برمی‌گردد.
 *    ۳ (۶۱+): یک قلابِ ظریف (خمِ L، پله‌ی Z، جریان مورب یا نفس‌گیر یک‌خانه‌ای)
 *        + جفتِ پیشوندی دوحرفی از واژه‌ی دوم اگر موج ۱ ≥ ۵ هدف باشد
 *  هر الگوی آغازگر یک مسیر حلِ واقعیِ ۲ تا ۳ لغزشی دارد که پیش از پذیرش بررسی می‌شود.
 ********************************************************************/

// گام‌های دیداریِ صریح: ستون ۰ چپِ دیداری است، پس «بعدی» در خوانش فارسی = c - 1.
function visualStepLeft(r, c) { return { r: r, c: c - 1 }; }
function visualStepRight(r, c) { return { r: r, c: c + 1 }; }
function visualStepDown(r, c) { return { r: r + 1, c: c }; }
function visualStepUp(r, c) { return { r: r - 1, c: c }; }

// باند پرایمینگ: ۰ = مرحله‌ی دست‌ساز/خارج از کمپین (هرگز پرایم نمی‌شود)
function initialPrimingBand(levelNum) {
  const lv = Math.floor(Number(levelNum));
  if (!(lv >= 2)) return 0;   // مرحله‌ی ۱ تخته‌ی دست‌ساز آموزشی است
  if (lv <= 20) return 1;     // آغازین: فصل ۱ (L2–L20)
  if (lv <= 60) return 2;     // میانی
  return 3;                   // پیشرفته / بی‌پایان
}

function primingInBounds(pos, rows, cols) {
  return !!pos && Number.isInteger(pos.r) && Number.isInteger(pos.c) &&
    pos.r >= 0 && pos.r < rows && pos.c >= 0 && pos.c < cols;
}

// آیا خانه‌ها یک رانِ افقیِ پیوسته‌ی راست‌به‌چپ‌اند؟ (هر حرف یک ستون به چپ)
function primingIsRtlRun(cells) {
  if (!Array.isArray(cells) || !cells.length) return false;
  const row = cells[0].r;
  for (let k = 0; k < cells.length; k++) {
    if (cells[k].r !== row) return false;
    if (k > 0 && cells[k].c !== cells[k - 1].c - 1) return false;
  }
  return true;
}

function primingManhattan(a, b) {
  return Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
}

// طبقه‌بندی هندسیِ یک الگو: ورودی خانه‌های مرتبِ حروفِ واژه (حرف ۰ = راست‌ترین/اولین حرف).
// خروجی { kind, variant, ... } یا null. این تابع هم مولد و هم آزمون‌ها را هم‌مرجع می‌کند.
function classifyPrimingPattern(positions, rows, cols) {
  if (!Array.isArray(positions) || positions.length < 2) return null;
  const L = positions.length;
  const seen = new Set();
  for (let i = 0; i < L; i++) {
    const p = positions[i];
    if (!primingInBounds(p, rows, cols)) return null;
    const key = p.r + '.' + p.c;
    if (seen.has(key)) return null;
    seen.add(key);
  }

  // ۱) خط راستِ افقیِ راست‌به‌چپ (فقط ۳ حرفی؛ در تولید فقط به‌عنوان آخرین سنگر)
  if (L >= 3 && primingIsRtlRun(positions)) return { kind: 'rtl_straight', length: L };

  if (L >= 3) {
    // ۲) خمِ L با دنباله‌ی راست‌به‌چپ: L-1 حرف اول روی یک ردیف (راست→چپ)، حرف آخر
    //    یک خانه پایین/بالای آخرین (چپ‌ترین) حرفِ آن ران.
    const tailRun = positions.slice(0, L - 1);
    const tailEnd = positions[L - 1];
    if (primingIsRtlRun(tailRun) && tailEnd.c === tailRun[L - 2].c &&
        Math.abs(tailEnd.r - tailRun[0].r) === 1) {
      return { kind: 'rtl_l_bend', variant: 'tail', dir: tailEnd.r > tailRun[0].r ? 'down' : 'up', length: L };
    }
    // خمِ L با سرِ آویزان: L-1 حرف آخر روی یک ردیف (راست→چپ)، حرف اول یک خانه
    // پایین/بالای اولین (راست‌ترین) حرفِ آن ران.
    const headRun = positions.slice(1);
    const headStart = positions[0];
    if (primingIsRtlRun(headRun) && headStart.c === headRun[0].c &&
        Math.abs(headStart.r - headRun[0].r) === 1) {
      return { kind: 'rtl_l_bend', variant: 'head', dir: headStart.r > headRun[0].r ? 'down' : 'up', length: L };
    }
  }

  if (L >= 4) {
    // ۳) پله‌ی Z: s حرف راست‌به‌چپ روی ردیف اول، یک پله‌ی عمودی، بقیه راست‌به‌چپ روی ردیف دوم.
    for (let s = 2; s <= L - 2; s++) {
      const top = positions.slice(0, s);
      const bottom = positions.slice(s);
      if (primingIsRtlRun(top) && primingIsRtlRun(bottom) &&
          Math.abs(bottom[0].r - top[0].r) === 1 &&
          bottom[0].c === top[s - 1].c && bottom[1].c === top[s - 1].c - 1) {
        return { kind: 'rtl_z_step', variant: bottom[0].r > top[0].r ? 'down' : 'up', split: s, length: L };
      }
    }
  }

  if (L >= 3) {
    // ۴) نفس‌گیرِ یک‌خانه‌ای: ۲–۳ حرف راست‌به‌چپ، یک ستون فاصله، بقیه راست‌به‌چپ.
    for (let g = 2; g <= Math.min(3, L - 1); g++) {
      if (positions.every(p => p.r === positions[0].r) &&
          positions.every((p, k) => k === 0 || p.c === positions[k - 1].c - (k === g ? 2 : 1))) {
        return { kind: 'rtl_gap', gapAfter: g, length: L };
      }
    }
    // ۵) جریان موربِ ملایمِ راست‌به‌چپ: هر حرف یک ستون چپ‌تر و یک ردیف پایین‌تر/بالاتر.
    const dr = positions[1].r - positions[0].r;
    if ((dr === 1 || dr === -1) &&
        positions.every((p, k) => k === 0 || (p.r === positions[k - 1].r + dr && p.c === positions[k - 1].c - 1))) {
      return { kind: 'diagonal_rtl', variant: dr > 0 ? 'down' : 'up', length: L };
    }
  }

  // ۶) خوشه‌ی فشرده‌ی ۲×۲: کل حروف در یک بلوک ۲×۲؛ دو حرف اول یک جفتِ راست‌به‌چپ‌اند.
  if (L === 3 || L === 4) {
    const rMin = Math.min(...positions.map(p => p.r));
    const rMax = Math.max(...positions.map(p => p.r));
    const cMin = Math.min(...positions.map(p => p.c));
    const cMax = Math.max(...positions.map(p => p.c));
    if (rMax - rMin === 1 && cMax - cMin === 1 &&
        positions[0].r === positions[1].r && positions[0].c === positions[1].c + 1) {
      return { kind: 'cluster_2x2', length: L };
    }
  }

  // ۷) خوشه‌ی نرمِ ۲×۲ / ۲×۳: جفتِ چسبیده‌ی راست‌به‌چپ، بقیه در فاصله‌ی منهتن ≤ ۲ از جفت،
  //    غیرخطی (دقیقاً دو ردیف) و در گستره‌ی حداکثر سه ستون.
  if (L >= 3 && positions[0].r === positions[1].r && positions[0].c === positions[1].c + 1) {
    const rest = positions.slice(2);
    const rMin = Math.min(...positions.map(p => p.r));
    const rMax = Math.max(...positions.map(p => p.r));
    const cMin = Math.min(...positions.map(p => p.c));
    const cMax = Math.max(...positions.map(p => p.c));
    const near = rest.every(p => Math.min(primingManhattan(p, positions[0]), primingManhattan(p, positions[1])) <= 2);
    if (rMax - rMin === 1 && cMax - cMin <= 2 && near) {
      return { kind: 'soft_cluster', length: L };
    }
  }
  return null;
}

// انتخاب‌های مرتب (جای‌گشت جزئی) از یک فهرست کوچک
function primingOrderedSelections(list, count) {
  const out = [];
  const used = new Array(list.length).fill(false);
  const cur = [];
  const walk = () => {
    if (cur.length === count) { out.push(cur.slice()); return; }
    for (let i = 0; i < list.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      cur.push(list[i]);
      walk();
      cur.pop();
      used[i] = false;
    }
  };
  if (count >= 0 && count <= list.length) walk();
  return out;
}

// تولید همه‌ی جای‌گذاری‌های هندسیِ معتبر برای یک واژه با انواع خواسته‌شده.
// خروجی: [{ kind, variant, split, gapAfter, cells: [{r,c}...] }] با kind از طبقه‌بند.
function buildPrimingPlacements(wordLength, rows, cols, kinds) {
  const L = wordLength;
  const want = new Set(Array.isArray(kinds) ? kinds : []);
  const placements = [];
  const seen = new Set();
  const add = cells => {
    const classified = classifyPrimingPattern(cells, rows, cols);
    if (!classified) return;
    const key = cells.map(p => p.r + '.' + p.c).join('|');
    if (seen.has(key)) return;
    seen.add(key);
    placements.push({
      kind: classified.kind, variant: classified.variant || '', split: classified.split,
      gapAfter: classified.gapAfter, cells: cells.map(p => ({ r: p.r, c: p.c }))
    });
  };

  if (want.has('rtl_straight')) {
    for (let r = 0; r < rows; r++) {
      for (let c0 = L - 1; c0 < cols; c0++) {
        const cells = [];
        for (let k = 0; k < L; k++) cells.push({ r: r, c: c0 - k });
        add(cells);
      }
    }
  }

  if (want.has('rtl_l_bend') && L >= 3) {
    for (let r = 0; r < rows; r++) {
      for (const dr of [1, -1]) {
        const r2 = r + dr;
        if (r2 < 0 || r2 >= rows) continue;
        for (let c0 = L - 2; c0 < cols; c0++) {
          // دنباله‌ی راست‌به‌چپ + حرف آخر یک خانه پایین/بالا
          const tail = [];
          for (let k = 0; k <= L - 2; k++) tail.push({ r: r, c: c0 - k });
          tail.push({ r: r2, c: c0 - (L - 2) });
          add(tail);
          // سرِ آویزان + دنباله‌ی راست‌به‌چپ
          const head = [{ r: r2, c: c0 }];
          for (let k = 1; k < L; k++) head.push({ r: r, c: c0 - (k - 1) });
          add(head);
        }
      }
    }
  }

  if (want.has('rtl_z_step') && L >= 4) {
    // فقط split = L-2 تا مسیر حلِ ۳لغزشی تضمین شود (L=4 ⇒ ۲+۲ و L=5 ⇒ ۳+۲).
    const s = L - 2;
    for (let r = 0; r < rows; r++) {
      for (const dr of [1, -1]) {
        const r2 = r + dr;
        if (r2 < 0 || r2 >= rows) continue;
        for (let c0 = L - 2; c0 < cols; c0++) {
          const cells = [];
          for (let k = 0; k < s; k++) cells.push({ r: r, c: c0 - k });
          for (let k = s; k < L; k++) cells.push({ r: r2, c: c0 - (s - 1) - (k - s) });
          add(cells);
        }
      }
    }
  }

  if (want.has('rtl_gap') && L >= 3 && L <= 4) {
    // فقط یک حرف پس از شکاف (g = L-1) تا مسیر حلِ ۳لغزشی (پارک‌کردن، لغزش ردیف، بازگرداندن) برقرار باشد.
    const g = L - 1;
    for (let r = 0; r < rows; r++) {
      for (let c0 = L; c0 < cols; c0++) {
        const cells = [];
        for (let k = 0; k < L; k++) cells.push({ r: r, c: c0 - k - (k >= g ? 1 : 0) });
        add(cells);
      }
    }
  }

  if (want.has('diagonal_rtl') && L >= 3) {
    for (const dr of [1, -1]) {
      for (let r0 = 0; r0 < rows; r0++) {
        const rLast = r0 + (L - 1) * dr;
        if (rLast < 0 || rLast >= rows) continue;
        for (let c0 = L - 1; c0 < cols; c0++) {
          const cells = [];
          for (let k = 0; k < L; k++) cells.push({ r: r0 + k * dr, c: c0 - k });
          add(cells);
        }
      }
    }
  }

  if (want.has('cluster_2x2') && L >= 3 && L <= 4) {
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        // جفتِ راست‌به‌چپ روی ردیف بالا (یا پایین) + ادامه در ردیف دیگر با چرخشِ غیرخطی
        if (L === 3) {
          add([{ r: r, c: c + 1 }, { r: r, c: c }, { r: r + 1, c: c + 1 }]);
          add([{ r: r + 1, c: c + 1 }, { r: r + 1, c: c }, { r: r, c: c + 1 }]);
        } else {
          add([{ r: r, c: c + 1 }, { r: r, c: c }, { r: r + 1, c: c + 1 }, { r: r + 1, c: c }]);
          add([{ r: r + 1, c: c + 1 }, { r: r + 1, c: c }, { r: r, c: c + 1 }, { r: r, c: c }]);
        }
      }
    }
  }

  if (want.has('soft_cluster') && L >= 3) {
    for (let r0 = 0; r0 < rows; r0++) {
      for (let c0 = 1; c0 < cols; c0++) {
        for (const dr of [1, -1]) {
          const r2 = r0 + dr;
          if (r2 < 0 || r2 >= rows) continue;
          const windows = [];
          if (c0 - 2 >= 0) windows.push([c0 - 2, c0 - 1, c0]);
          if (c0 + 1 < cols) windows.push([c0 - 1, c0, c0 + 1]);
          for (const win of windows) {
            for (const seq of primingOrderedSelections(win, L - 2)) {
              const cells = [{ r: r0, c: c0 }, { r: r0, c: c0 - 1 }];
              for (const cc of seq) cells.push({ r: r2, c: cc });
              add(cells);
            }
          }
        }
      }
    }
  }

  return placements;
}

// جست‌وجوی مستقلِ الگوهای پرایمینگ برای یک واژه روی یک شبکه‌ی حروف (برای آزمون/بازبینی).
function findPrimedPatternsInGrid(cells, word, kinds) {
  const rows = Array.isArray(cells) ? cells.length : 0;
  const cols = rows && Array.isArray(cells[0]) ? cells[0].length : 0;
  const w = normalizeWord(String(word || ''));
  if (!rows || !cols || w.length < 3) return [];
  const allowed = Array.isArray(kinds) && kinds.length ? kinds : [
    'rtl_l_bend', 'rtl_z_step', 'rtl_gap', 'diagonal_rtl', 'cluster_2x2', 'soft_cluster'
  ];
  const placements = buildPrimingPlacements(w.length, rows, cols, allowed);
  const found = [];
  for (const pl of placements) {
    if (allowed.indexOf(pl.kind) === -1) continue;
    let ok = true;
    for (let k = 0; k < w.length; k++) {
      const cell = cells[pl.cells[k].r] && cells[pl.cells[k].r][pl.cells[k].c];
      const ch = typeof cell === 'string' ? cell : (cell && cell.letter);
      if (ch !== w[k]) { ok = false; break; }
    }
    if (ok) found.push({ word: w, kind: pl.kind, variant: pl.variant, cells: pl.cells.map(p => ({ r: p.r, c: p.c })) });
  }
  return found;
}

// مسیرهای حلِ شناخته‌شده‌ی هر الگوی آغازگر (۲ تا ۳ لغزش). هر مسیر آرایه‌ای از حرکت‌هاست
// با قرارداد cyclic shift بازی: خانه‌ی c به (c + steps) mod span می‌رود.
function primingPatternSolvePlans(placement, wordLength, rows, cols) {
  const pos = placement && placement.cells;
  const L = wordLength;
  const plans = [];
  if (!Array.isArray(pos) || pos.length !== L || !rows || !cols || L < 3) return plans;
  const mod = (v, n) => ((v % n) + n) % n;
  const kind = placement.kind;

  if (kind === 'rtl_l_bend') {
    if (placement.variant === 'tail') {
      const runRow = pos[0].r, bendRow = pos[L - 1].r;
      const c0 = pos[0].c, cEnd = pos[L - 1].c;
      const colSteps = mod(runRow - bendRow, rows);
      if (!colSteps) return plans;
      // الف) حرف آخر را یک خانه چپ‌تر در همان ردیفِ خم ببر، سپس ستونش را بالا/پایین بیاور.
      const targetCol = cEnd - 1;
      if (targetCol >= 0) {
        plans.push([
          { axis: 'ROW', index: bendRow, steps: mod(targetCol - cEnd, cols) },
          { axis: 'COL', index: targetCol, steps: colSteps }
        ]);
      }
      // ب) ردیفِ ران را یک خانه راست ببر تا ستونِ خم یک خانه چپ‌تر از ران بنشیند.
      if (c0 + 1 <= cols - 1) {
        plans.push([
          { axis: 'ROW', index: runRow, steps: 1 },
          { axis: 'COL', index: cEnd, steps: colSteps }
        ]);
      }
      return plans;
    }
    if (placement.variant === 'head') {
      // ران = L-1 حرف آخر روی runRow (از c0 تا c0-L+2)، حرف اول در (bendRow, c0).
      // برای کامل‌شدن، حرف اول باید سمتِ راستِ ران بنشیند (ستون c0+1 یا c0 پس از لغزش ران).
      const runRow = pos[1].r, bendRow = pos[0].r;
      const c0 = pos[0].c;
      const colSteps = mod(runRow - bendRow, rows);
      if (!colSteps) return plans;
      // الف) ردیفِ خم را یک خانه راست ببر تا حرف اول به ستون c0+1 برسد، سپس ستون را بالا/پایین بیاور.
      if (c0 + 1 <= cols - 1) {
        plans.push([
          { axis: 'ROW', index: bendRow, steps: 1 },
          { axis: 'COL', index: c0 + 1, steps: colSteps }
        ]);
      }
      // ب) ردیفِ ران را یک خانه چپ ببر و حرف اول را در ستونِ خودش (c0) بالا/پایین بیاور.
      if (c0 - L + 1 >= 0) {
        plans.push([
          { axis: 'ROW', index: runRow, steps: cols - 1 },
          { axis: 'COL', index: c0, steps: colSteps }
        ]);
      }
      return plans;
    }
    return plans;
  }

  if (kind === 'diagonal_rtl') {
    const plan = [];
    for (let k = 1; k < L; k++) {
      const steps = mod(pos[0].r - pos[k].r, rows);
      if (!steps) return [];
      plan.push({ axis: 'COL', index: pos[k].c, steps: steps });
    }
    if (plan.length) plans.push(plan);
    return plans;
  }

  if (kind === 'rtl_z_step') {
    const split = placement.split;
    if (!(split >= 2 && split <= L - 2) || pos[L - 1].c < 1) return plans;
    const r0 = pos[0].r, r2 = pos[L - 1].r;
    const colSteps = mod(r0 - r2, rows);
    if (!colSteps) return plans;
    const plan = [{ axis: 'ROW', index: r2, steps: cols - 1 }];
    for (let k = split; k < L; k++) plan.push({ axis: 'COL', index: pos[k].c - 1, steps: colSteps });
    plans.push(plan);
    return plans;
  }

  if (kind === 'rtl_gap') {
    const parkCol = pos[L - 1].c;
    const r0 = pos[0].r;
    plans.push([
      { axis: 'COL', index: parkCol, steps: rows - 1 },
      { axis: 'ROW', index: r0, steps: cols - 1 },
      { axis: 'COL', index: parkCol, steps: 1 }
    ]);
    return plans;
  }

  return plans;
}

// آیا الگوی آغازگرِ entry روی این شبکه یک مسیر حلِ واقعیِ ≤ maxSlides دارد؟
// (لغزش‌های میانی باید تخته را آرام نگه دارند و لغزش آخر واژه را بسازد.)
function initialBoardHasPrimedSolvePath(cells, entry, maxSlides) {
  if (!Array.isArray(cells) || !cells.length || !entry || !entry.word) return false;
  if (entry.kind === 'rtl_prefix_pair' || entry.kind === 'rtl_straight') return false;
  const rows = cells.length;
  const cols = Array.isArray(cells[0]) ? cells[0].length : 0;
  const word = normalizeWord(String(entry.word));
  const L = word.length;
  if (!cols || !L) return false;
  const plans = primingPatternSolvePlans(entry, L, rows, cols);
  if (!plans.length) return false;
  const base = cells.map(row => row.map(cell => (typeof cell === 'string' ? cell : (cell && cell.letter) || '')));
  const limit = maxSlides == null ? 3 : maxSlides;
  for (const plan of plans) {
    if (!plan.length || plan.length > limit) continue;
    let matrix = base;
    let ok = true;
    for (let i = 0; i < plan.length; i++) {
      const mv = plan[i];
      const span = mv.axis === 'ROW' ? cols : rows;
      const lineCount = mv.axis === 'ROW' ? rows : cols;
      if (!Number.isInteger(mv.index) || mv.index < 0 || mv.index >= lineCount) { ok = false; break; }
      const steps = ((mv.steps % span) + span) % span;
      if (!steps) { ok = false; break; }
      matrix = shiftLetterMatrix(matrix, mv.axis, mv.index, 1, steps);
      const hits = scanLetterMatrix(matrix);
      if (i < plan.length - 1) {
        if (hits.length) { ok = false; break; }
      } else if (!hits.some(hit => hit.word === word)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

// وضعیت مسیرِ حلِ قلاب روی یک شبکه: آیا مسیری با لغزش‌های میانیِ آرام هست؟
// اگر نه، کمترین شمار واژه‌های ناخواسته‌ی میانی (minBlocks) و خانه‌های اولیه‌ی
// دخیل در آن‌ها (sources) را برمی‌گرداند تا پخشِ حروف هدفمند ترمیم شود.
function primingPathBlockInfo(cells, entry, rows, cols) {
  const word = normalizeWord(String((entry && entry.word) || ''));
  const L = word.length;
  const plans = primingPatternSolvePlans(entry, L, rows, cols);
  const base = cells.map(row => row.map(cell => (typeof cell === 'string' ? cell : (cell && cell.letter) || '')));
  let bestBlocks = Infinity;
  let bestSources = [];
  let okAny = false;

  for (const plan of plans) {
    if (!plan.length || plan.length > 3) continue;
    let matrix = base;
    const applied = [];
    const planSources = [];
    const seen = new Set();
    let blocks = 0;
    let clean = true;
    let ok = true;
    const addSource = (pos, moves) => {
      let r = pos.r, c = pos.c;
      for (let i = moves.length - 1; i >= 0; i--) {
        const mv = moves[i];
        const span = mv.axis === 'ROW' ? cols : rows;
        const steps = ((mv.steps % span) + span) % span;
        if (mv.axis === 'ROW') c = ((c - steps) % cols + cols) % cols;
        else r = ((r - steps) % rows + rows) % rows;
      }
      const key = r + '.' + c;
      if (seen.has(key)) return;
      seen.add(key);
      planSources.push({ r: r, c: c });
    };
    for (let i = 0; i < plan.length; i++) {
      const mv = plan[i];
      const span = mv.axis === 'ROW' ? cols : rows;
      const steps = ((mv.steps % span) + span) % span;
      if (!steps) { ok = false; break; }
      matrix = shiftLetterMatrix(matrix, mv.axis, mv.index, 1, steps);
      applied.push({ axis: mv.axis, index: mv.index, steps: steps });
      const hits = scanLetterMatrix(matrix);
      if (i < plan.length - 1) {
        if (hits.length) {
          clean = false;
          blocks += hits.length;
          if (blocks >= bestBlocks) { ok = false; break; }   // از بهترینِ فعلی بدتر می‌شود
          for (const hit of hits) for (const p of hit.cells) addSource(p, applied);
        }
      } else if (!hits.some(hit => hit.word === word)) {
        ok = false;
        break;
      }
    }
    if (ok && clean) { okAny = true; bestBlocks = 0; bestSources = []; break; }
    if (!clean && blocks < bestBlocks) { bestBlocks = blocks; bestSources = planSources; }
  }
  return {
    ok: okAny,
    minBlocks: okAny ? 0 : (bestBlocks === Infinity ? 4 : bestBlocks),
    sources: okAny ? [] : bestSources
  };
}

// بلندترین تکه‌ی پیوسته‌ی یک واژه که به‌صورت خط راست (ردیف راست‌به‌چپ یا ستون بالا‌به‌پایین)
// روی شبکه دیده می‌شود؛ برای جریمه‌ی «چیده‌شدن خطیِ حروفِ واژه‌های پرایم‌نشده».
function longestStraightWordFragmentInLines(lines, word) {
  const L = word.length;
  if (!Array.isArray(lines) || !lines.length || L < 3) return 0;
  for (let len = L; len >= 3; len--) {
    for (let start = 0; start + len <= L; start++) {
      const sub = word.slice(start, start + len);
      if (lines.some(line => line.indexOf(sub) !== -1)) return len;
    }
  }
  return 0;
}

function longestStraightWordFragment(matrix, word) {
  const L = word.length;
  if (!Array.isArray(matrix) || !matrix.length || L < 3) return 0;
  const lines = [];
  for (let r = 0; r < matrix.length; r++) lines.push(matrix[r].slice().reverse().join(''));
  const cols = matrix[0] ? matrix[0].length : 0;
  for (let c = 0; c < cols; c++) {
    let col = '';
    for (let r = 0; r < matrix.length; r++) col += matrix[r][c] || '';
    lines.push(col);
  }
  return longestStraightWordFragmentInLines(lines, word);
}

function primingMultisetKey(cells) {
  const counts = {};
  for (const row of (Array.isArray(cells) ? cells : [])) {
    for (const cell of (Array.isArray(row) ? row : [])) {
      const ch = typeof cell === 'string' ? cell : (cell && cell.letter);
      if (ch) counts[ch] = (counts[ch] || 0) + 1;
    }
  }
  return Object.keys(counts).sort().map(ch => ch + ':' + counts[ch]).join('|');
}

// ── پاس اصلی: فقط جای حروفِ همان چندمجموعه را عوض می‌کند (قطعی، بی‌افت حرف) ──
const _primingResultCache = new Map();
function clonePrimingResult(r) {
  const out = {
    applied: r.applied,
    band: r.band,
    cells: r.cells.map(row => row.map(cell => ({ letter: cell.letter, isTarget: !!cell.isTarget }))),
    primed: (r.primed || []).map(entry => ({
      word: entry.word, kind: entry.kind, variant: entry.variant, split: entry.split,
      role: entry.role, cells: entry.cells.map(p => ({ r: p.r, c: p.c }))
    })),
    prefixPair: r.prefixPair ? {
      word: r.prefixPair.word, letters: r.prefixPair.letters,
      cells: r.prefixPair.cells.map(p => ({ r: p.r, c: p.c }))
    } : null
  };
  if (r.reason !== undefined) out.reason = r.reason;
  if (r.score !== undefined) out.score = r.score;
  if (r.stats !== undefined) out.stats = Object.assign({}, r.stats);
  return out;
}
function arrangeInitialGridWithPriming(cells, targets, options) {
  const opts = options || {};
  const trace = Array.isArray(opts.trace) ? opts.trace : null;
  const cacheable = !trace && opts.enabled !== false && Array.isArray(cells) && cells.length > 0;
  let cacheKey = '';
  if (cacheable) {
    cacheKey = JSON.stringify([
      Number.isFinite(Number(opts.levelNum)) ? Number(opts.levelNum) : 0,
      opts.nonce || 0,
      opts.seed != null ? String(opts.seed) : '',
      Array.isArray(targets) ? targets : [],
      cells.map(row => (Array.isArray(row) ? row : []).map(cell => (
        typeof cell === 'string' ? [cell, false] : [(cell && cell.letter) || '', !!(cell && cell.isTarget)]
      )))
    ]);
    const hit = _primingResultCache.get(cacheKey);
    if (hit) return clonePrimingResult(hit);
  }
  const res = arrangeInitialGridWithPrimingCore(cells, targets, options);
  if (cacheable) {
    if (_primingResultCache.size > 400) _primingResultCache.clear();
    _primingResultCache.set(cacheKey, clonePrimingResult(res));
  }
  return clonePrimingResult(res);
}
function arrangeInitialGridWithPrimingCore(cells, targets, options) {
  const opts = options || {};
  const rows = Array.isArray(cells) ? cells.length : 0;
  const cols = rows && Array.isArray(cells[0]) ? cells[0].length : 0;
  const original = (Array.isArray(cells) ? cells : []).map(row => (Array.isArray(row) ? row : []).map(cell => ({
    letter: cell && cell.letter != null ? String(cell.letter) : '',
    isTarget: !!(cell && cell.isTarget)
  })));
  const copyCells = () => original.map(row => row.map(cell => ({ letter: cell.letter, isTarget: cell.isTarget })));
  const unchanged = (band, reason) => ({
    applied: false, band: band || 0, cells: copyCells(), primed: [], prefixPair: null, reason: reason || 'skipped'
  });

  const levelNum = Math.floor(Number(opts.levelNum));
  const band = initialPrimingBand(levelNum);
  if (opts.enabled === false) return unchanged(band, 'disabled');
  if (!band) return unchanged(0, 'not-campaign-stage');
  if (rows < 2 || cols < 2) return unchanged(band, 'tiny-grid');

  const rawTargets = Array.isArray(targets) ? targets : [];
  const wave1 = rawTargets.slice(0, Math.min(rawTargets.length, rows))
    .map(word => normalizeWord(String(word || '')))
    .filter(word => word.length >= 3 && word.length <= cols);
  if (!wave1.length) return unchanged(band, 'no-wave1-targets');

  const inputCounts = {};
  original.forEach(row => row.forEach(cell => {
    if (cell.letter) inputCounts[cell.letter] = (inputCounts[cell.letter] || 0) + 1;
  }));
  const canForm = word => {
    const need = {};
    for (let i = 0; i < word.length; i++) need[word[i]] = (need[word[i]] || 0) + 1;
    return Object.keys(need).every(ch => (inputCounts[ch] || 0) >= need[ch]);
  };
  if (!wave1.every(canForm)) return unchanged(band, 'not-formable');

  const seedBase = opts.seed != null
    ? String(opts.seed)
    : (typeof levelSeed === 'function' ? levelSeed(levelNum, opts.nonce || 0) : `priming:${levelNum}:${opts.nonce || 0}`);
  const seed = `${seedBase}:priming`;
  const trace = Array.isArray(opts.trace) ? opts.trace : null;

  // باند ۱ (L2–L20): انتخاب بهترین چیدمان معتبر با امتیاز یکپارچه‌ی At-a-Glance + خزانه
  if (band === 1 && typeof measureGlanceAndBonus === 'function') {
    const b1 = arrangeBand1GlancePriming(original, wave1,
      rawTargets.map(w => normalizeWord(String(w || ''))).filter(Boolean),
      rows, cols, seed, trace, levelNum);
    if (b1) return b1;
  }

  // باند ۲ (L21–L60): جست‌وجوی چیدمان پرایم‌شده‌ای که «کفِ آسانیِ زنده» را هم پاس کند
  // (تخته‌ی آرام، ≥۱ هدفِ کاشته‌ی تک‌لغزشی، صفر هدف بیش از ۲ لغزش). اگر هیچ
  // چیدمانی پیدا نشود، تمیز به تخته‌ی آرامِ glance برمی‌گردیم (applied: false).
  // L60 (نخستین ۴×۴) اختیاراً یک پژواک هم می‌گیرد، فقط اگر کف آسانی را پاس کند.
  if (band === 2 && levelNum >= 21 && levelNum <= 60 && typeof measureGlanceAndBonus === 'function') {
    const b2 = arrangeBand2EasePriming(original, wave1,
      rawTargets.map(w => normalizeWord(String(w || ''))).filter(Boolean),
      rows, cols, seed, trace, levelNum);
    if (b2) return b2;
    return unchanged(band, 'ease-floor');
  }

  // باند ۳ (L61–L150): پرایمینگ ظریفِ باند ۳ با کفِ آسانیِ زنده؛ همیشه یک چیدمان
  // applied:true و ease-compliant برمی‌گرداند (بدون تله‌ی ۰/۰/۴ یا ۰/۰/۵).
  if (band === 3 && levelNum >= 61 && levelNum <= 150 && typeof measureGlanceAndBonus === 'function') {
    const b3 = arrangeBand3EasePriming(original, wave1,
      rawTargets.map(w => normalizeWord(String(w || ''))).filter(Boolean),
      rows, cols, seed, trace, levelNum);
    if (b3) return b3;
    return unchanged(band, 'ease-floor');
  }

  const rng = createRng(seed);
  const ranked = wave1.map((word, index) => {
    const tier = typeof wordDifficultyTier === 'function' ? wordDifficultyTier(word) : 2;
    const lenPenalty = word.length === 5 ? 20 : word.length === 4 ? 2 : 0;
    return { word: word, index: index, rank: tier * 100 + lenPenalty };
  }).sort((a, b) => a.rank - b.rank || a.index - b.index);
  const w1 = ranked[0].word;
  const L1 = w1.length;

  let primedCount = 1;
  if (band === 1) primedCount = wave1.length >= 3 ? 2 : 1;
  else if (band === 2) primedCount = wave1.length >= 4 ? 2 : 1;
  primedCount = Math.max(1, Math.min(2, primedCount, ranked.length));
  const wantPrefixPair = band === 3 && wave1.length >= 5 && ranked.length >= 2 && cols >= 2;

  const allTargetsNorm = rawTargets.map(word => normalizeWord(String(word || ''))).filter(Boolean);
  const allTargetSet = new Set(allTargetsNorm);

  function hookKindOrder() {
    if (band === 1) return ['rtl_l_bend'];
    if (band === 2) {
      if (L1 < 4) return ['rtl_l_bend'];
      return rng() < 0.45 ? ['rtl_z_step', 'rtl_l_bend'] : ['rtl_l_bend', 'rtl_z_step'];
    }
    const pool = ['rtl_l_bend', 'rtl_l_bend', 'rtl_l_bend', 'rtl_l_bend'];
    if (L1 <= 4) { pool.push('diagonal_rtl', 'diagonal_rtl', 'diagonal_rtl'); }
    if (L1 <= 4) { pool.push('rtl_gap', 'rtl_gap'); }
    if (L1 >= 4) { pool.push('rtl_z_step', 'rtl_z_step'); }
    shuffleInPlace(pool, rng);
    const order = [];
    for (const kind of pool) if (order.indexOf(kind) === -1) order.push(kind);
    if (order.indexOf('rtl_l_bend') === -1) order.push('rtl_l_bend');
    return order;
  }

  function buildWithHook(hook) {
    const pool = [];
    original.forEach(row => row.forEach(cell => {
      if (cell.letter) pool.push({ letter: cell.letter, isTarget: cell.isTarget });
    }));
    const takeTile = letter => {
      let idx = -1;
      for (let i = 0; i < pool.length; i++) {
        if (pool[i].letter === letter && pool[i].isTarget) { idx = i; break; }
      }
      if (idx === -1) {
        for (let i = 0; i < pool.length; i++) if (pool[i].letter === letter) { idx = i; break; }
      }
      return idx === -1 ? null : pool.splice(idx, 1)[0];
    };
    const grid = Array.from({ length: rows }, () => Array(cols).fill(null));
    const primed = [];

    for (let k = 0; k < L1; k++) {
      const tile = takeTile(w1[k]);
      if (!tile) return null;
      grid[hook.cells[k].r][hook.cells[k].c] = tile;
    }
    primed.push({
      word: w1, kind: hook.kind, variant: hook.variant || '', split: hook.split,
      role: 'hook', cells: hook.cells.map(p => ({ r: p.r, c: p.c }))
    });

    if (primedCount >= 2 && ranked[1]) {
      const w2 = ranked[1].word;
      const kinds2 = band === 1 ? ['cluster_2x2'] : ['soft_cluster', 'cluster_2x2'];
      const candidates = buildPrimingPlacements(w2.length, rows, cols, kinds2);
      const avail = {};
      for (const t of pool) avail[t.letter] = (avail[t.letter] || 0) + 1;
      const c1r = hook.cells.reduce((s, p) => s + p.r, 0) / L1;
      const c1c = hook.cells.reduce((s, p) => s + p.c, 0) / L1;
      let best2 = null;
      for (const pl of candidates) {
        const need = {};
        let shared = 0, fits = true;
        for (let k = 0; k < w2.length; k++) {
          const p = pl.cells[k];
          const cur = grid[p.r][p.c];
          if (cur) {
            if (cur.letter !== w2[k]) { fits = false; break; }
            shared++;
          } else {
            need[w2[k]] = (need[w2[k]] || 0) + 1;
          }
        }
        if (!fits) continue;
        for (const ch of Object.keys(need)) {
          if ((avail[ch] || 0) < need[ch]) { fits = false; break; }
        }
        if (!fits) continue;
        const sparse = grid.map(row => row.map(cell => (cell ? cell.letter : '')));
        for (let k = 0; k < w2.length; k++) {
          const p = pl.cells[k];
          if (!sparse[p.r][p.c]) sparse[p.r][p.c] = w2[k];
        }
        if (scanLetterMatrix(sparse).length) continue;
        const c2r = pl.cells.reduce((s, p) => s + p.r, 0) / w2.length;
        const c2c = pl.cells.reduce((s, p) => s + p.c, 0) / w2.length;
        const dist = Math.abs(c1r - c2r) + Math.abs(c1c - c2c);
        let touching = 0;
        for (const p of pl.cells) {
          if (grid[p.r][p.c]) continue;
          for (const q of hook.cells) {
            if (Math.abs(p.r - q.r) + Math.abs(p.c - q.c) === 1) { touching++; break; }
          }
        }
        const shapeBonus = band === 2 && pl.kind === 'rtl_l_bend' ? 2.2
          : band === 2 && pl.kind === 'soft_cluster' ? -1.2 : 0;
        const score = -9 * shared + 2.5 * touching - 0.5 * dist + shapeBonus + rng() * 1.8;
        if (!best2 || score < best2.score) best2 = { pl: pl, score: score };
      }
      if (best2) {
        const pl = best2.pl;
        for (let k = 0; k < w2.length; k++) {
          const p = pl.cells[k];
          if (grid[p.r][p.c]) continue;
          const tile = takeTile(w2[k]);
          if (!tile) return null;
          grid[p.r][p.c] = tile;
        }
        primed.push({
          word: w2, kind: pl.kind, variant: pl.variant || '', split: pl.split,
          role: 'echo', cells: pl.cells.map(p => ({ r: p.r, c: p.c }))
        });
      }
      if (primedCount >= 2 && primed.length < 2) return null;
    }

    // ── باند ۳: جفتِ پیشوندیِ دوحرفی از واژه‌ی دوم (فقط اگر موج ۱ ≥ ۵ هدف باشد) ──
    let prefixPair = null;
    if (wantPrefixPair) {
      // واژه‌ی پیشوندی باید نخستین واژه‌ی غیرقلابِ ترتیبِ صف (wave1) با آن پیشوندِ دوحرفی باشد
      // تا به‌طور یکتا متعلق به همان واژه شناخته شود (حتی اگر دو هدف پیشوند مشترک داشته باشند).
      const prefixCandidates = ranked.filter(r => r.word !== w1).map(r => r.word);
      let chosenW3 = null, chosenBestP = null, chosenAB = null;
      for (const candW of prefixCandidates) {
        if (candW.length < 2) continue;
        const a = candW[0], b = candW[1], letters = a + b;
        const firstWithPrefix = wave1.find(w => w !== w1 && w.slice(0, 2) === letters);
        if (firstWithPrefix !== candW) continue;
        const avail = {};
        for (const t of pool) avail[t.letter] = (avail[t.letter] || 0) + 1;
        const needAB = a === b ? { [a]: 2 } : { [a]: 1, [b]: 1 };
        const hasTiles = Object.keys(needAB).every(ch => (avail[ch] || 0) >= needAB[ch]);
        if (!hasTiles) continue;
        const c1r = hook.cells.reduce((s, p) => s + p.r, 0) / L1;
        const c1c = hook.cells.reduce((s, p) => s + p.c, 0) / L1;
        let bestP = null;
        for (let r = 0; r < rows; r++) {
          for (let c = 1; c < cols; c++) {
            if (grid[r][c] || grid[r][c - 1]) continue;
            const pair = [{ r: r, c: c }, { r: r, c: c - 1 }];
            let touch = 0;
            for (const p of pair) {
              for (const q of hook.cells) {
                if (Math.abs(p.r - q.r) + Math.abs(p.c - q.c) === 1) { touch++; break; }
              }
            }
            const dist = Math.abs((r + 0.5) - c1r) + Math.abs((c - 0.5) - c1c);
            const score = 2.5 * touch - 0.55 * dist + rng() * 1.8;
            if (!bestP || score < bestP.score) bestP = { pair: pair, score: score };
          }
        }
        if (bestP) {
          chosenW3 = candW;
          chosenBestP = bestP;
          chosenAB = { a: a, b: b };
          break;
        }
      }
      if (chosenW3 && chosenBestP) {
        const t0 = takeTile(chosenAB.a);
        const t1 = takeTile(chosenAB.b);
        if (t0 && t1) {
          grid[chosenBestP.pair[0].r][chosenBestP.pair[0].c] = t0;
          grid[chosenBestP.pair[1].r][chosenBestP.pair[1].c] = t1;
          prefixPair = {
            word: chosenW3, letters: chosenAB.a + chosenAB.b,
            cells: [{ r: chosenBestP.pair[0].r, c: chosenBestP.pair[0].c }, { r: chosenBestP.pair[1].r, c: chosenBestP.pair[1].c }]
          };
        }
      }
    }

    const empty = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!grid[r][c]) empty.push({ r: r, c: c });
    if (empty.length !== pool.length) return null;

    const fixedKeys = new Set();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (grid[r][c]) fixedKeys.add(r + '.' + c);
    const primedSet = new Set(primed.map(p => p.word));
    const nonPrimedWave1 = wave1.filter(word => !primedSet.has(word));

    const evaluate = trial => {
      const matrix = trial.map(row => row.map(cell => cell.letter));
      const matches = scanLetterMatrix(matrix);
      let targetHits = 0, bonusHits = 0, straightRowTargets = 0;
      for (const m of matches) {
        if (allTargetSet.has(m.word)) {
          targetHits++;
          if (m.axis === 'ROW') straightRowTargets++;
        } else {
          bonusHits++;
        }
      }
      const lines = [];
      for (let r = 0; r < rows; r++) lines.push(matrix[r].slice().reverse().join(''));
      for (let c = 0; c < cols; c++) {
        let col = '';
        for (let r = 0; r < rows; r++) col += matrix[r][c] || '';
        lines.push(col);
      }
      let linearPenalty = 0;
      for (const word of nonPrimedWave1) {
        const frag = longestStraightWordFragmentInLines(lines, word);
        if (frag >= word.length) linearPenalty += 500;
        else if (frag === word.length - 1) linearPenalty += 80;
        else if (word.length >= 4 && frag === word.length - 2) linearPenalty += 12;
      }
      let adjacentDup = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 1; c < cols; c++) {
          if (!matrix[r][c] || matrix[r][c] !== matrix[r][c - 1]) continue;
          if (fixedKeys.has(r + '.' + c) && fixedKeys.has(r + '.' + (c - 1))) continue;
          adjacentDup++;
        }
      }
      const baseScore = targetHits * 1000 + bonusHits * 120 + straightRowTargets * 400 +
        linearPenalty + adjacentDup * 3;
      return {
        matrix: matrix, matches: matches, baseScore: baseScore, targetHits: targetHits, bonusHits: bonusHits,
        straightRowTargets: straightRowTargets, linearPenalty: linearPenalty, adjacentDup: adjacentDup
      };
    };

    const scatteredKeys = new Set(empty.map(p => p.r + '.' + p.c));
    const scoreTrial = (trial, cutoff) => {
      const verdict = evaluate(trial);
      if (cutoff != null && verdict.baseScore >= cutoff) {
        return {
          trial: trial, verdict: verdict, pathOk: false, pathBlocks: 4, pathSources: [],
          score: verdict.baseScore, pruned: true
        };
      }
      const path = primingPathBlockInfo(trial, primed[0], rows, cols);
      const pathPenalty = path.ok ? 0 : 4000 + 150 * path.minBlocks;
      return {
        trial: trial, verdict: verdict, pathOk: path.ok, pathBlocks: path.minBlocks,
        pathSources: path.sources, score: verdict.baseScore + pathPenalty, pruned: false
      };
    };
    const repairRng = createRng(`${seed}:repair:${hook.kind}:${hook.variant || ''}:${hook.cells[0].r}.${hook.cells[0].c}`);
    const repairTrial = start => {
      let current = start;
      let best = start;
      for (let pass = 0; pass < 7 && best.score > 0; pass++) {
        const bad = [];
        const pushBad = p => {
          if (!p || p.r < 0 || p.r >= rows || p.c < 0 || p.c >= cols) return;
          if (!scatteredKeys.has(p.r + '.' + p.c)) return;
          if (bad.some(q => q.r === p.r && q.c === p.c)) return;
          bad.push({ r: p.r, c: p.c });
        };
        for (const m of current.verdict.matches) for (const p of m.cells) pushBad(p);
        if (!current.pathOk) for (const p of current.pathSources) pushBad(p);
        for (let r = 0; r < rows; r++) {
          for (let c = 1; c < cols; c++) {
            const a = current.trial[r][c], b = current.trial[r][c - 1];
            if (!a || !b || a.letter !== b.letter) continue;
            if (fixedKeys.has(r + '.' + c) && fixedKeys.has(r + '.' + (c - 1))) continue;
            pushBad({ r: r, c: c });
            pushBad({ r: r, c: c - 1 });
          }
        }
        if (!bad.length && empty.length) pushBad(empty[(pass * 7 + 3) % empty.length]);
        if (!bad.length) break;
        const swapAt = (cell, other) => {
          const trial = current.trial.map(row => row.slice());
          const tmp = trial[cell.r][cell.c];
          trial[cell.r][cell.c] = trial[other.r][other.c];
          trial[other.r][other.c] = tmp;
          return trial;
        };
        let improved = false;
        const badLimit = Math.min(bad.length, 5);
        for (let bi = 0; bi < badLimit && !improved; bi++) {
          const cell = bad[bi];
          const offset = Math.floor(repairRng() * empty.length);
          const probes = Math.min(empty.length, 9);
          for (let k = 0; k < probes; k++) {
            const other = empty[(offset + k) % empty.length];
            if (other.r === cell.r && other.c === cell.c) continue;
            const next = scoreTrial(swapAt(cell, other), current.score);
            if (next.score < current.score) { current = next; improved = true; break; }
          }
        }
        if (!improved) {
          const cell = bad[Math.floor(repairRng() * bad.length)];
          const other = empty[Math.floor(repairRng() * empty.length)];
          if (other && (other.r !== cell.r || other.c !== cell.c)) current = scoreTrial(swapAt(cell, other));
        }
        if (current.score < best.score) best = current;
      }
      return best;
    };

    const MIN_CANDIDATES = 12, MAX_CANDIDATES = 22;
    let best = null;
    let evaluated = 0;
    for (let cand = 0; cand < MAX_CANDIDATES; cand++) {
      const candRng = createRng(`${seed}:scatter:${cand}`);
      const tiles = shuffleInPlace(pool.map(t => ({ letter: t.letter, isTarget: t.isTarget })), candRng);
      const trial = grid.map(row => row.map(cell => (cell ? { letter: cell.letter, isTarget: cell.isTarget } : null)));
      for (let i = 0; i < empty.length; i++) trial[empty[i].r][empty[i].c] = tiles[i];
      const scored = scoreTrial(trial, best ? best.score : null);
      evaluated++;
      if (scored.pruned) {
        // pruned
      } else if (!best || scored.score < best.score) {
        best = scored;
      }
      if (evaluated >= MIN_CANDIDATES && best.score === 0) break;
      if (evaluated === MIN_CANDIDATES && best.score > 0) {
        const repaired = repairTrial(best);
        if (repaired.score < best.score) best = repaired;
        if (best.score === 0) break;
      }
    }
    if (!best) return null;
    if (best.score > 0) {
      const repaired = repairTrial(best);
      if (repaired.score < best.score) best = repaired;
    }
    if (trace) {
      trace.push({
        kind: hook.kind, variant: hook.variant || '', cells: hook.cells.map(p => ({ r: p.r, c: p.c })),
        pathOk: best.pathOk, baseScore: best.verdict.baseScore, score: best.score,
        targetHits: best.verdict.targetHits, bonusHits: best.verdict.bonusHits, scatterTries: evaluated
      });
    }

    if (primingMultisetKey(best.trial) !== primingMultisetKey(original)) return null;

    const verdict = {
      targetHits: best.verdict.targetHits, bonusHits: best.verdict.bonusHits,
      straightRowTargets: best.verdict.straightRowTargets, linearPenalty: best.verdict.linearPenalty,
      adjacentDup: best.verdict.adjacentDup
    };
    return {
      trial: best.trial, primed: primed, prefixPair: prefixPair, pathOk: best.pathOk,
      score: best.score, verdict: verdict
    };
  }

  const kindOrder = hookKindOrder();
  let bestOk = null;
  let fallback = null;
  let attempts = 0;
  const MAX_ATTEMPTS = 20;
  search:
  for (const kind of kindOrder) {
    const placements = buildPrimingPlacements(L1, rows, cols, [kind]).filter(pl =>
      pl.kind === kind && primingPatternSolvePlans(pl, L1, rows, cols).length > 0);
    if (!placements.length) continue;
    for (const pl of placements) {
      const avgR = pl.cells.reduce((s, p) => s + p.r, 0) / L1;
      const avgC = pl.cells.reduce((s, p) => s + p.c, 0) / L1;
      pl._score = (rows > 1 ? avgR / (rows - 1) : 0) * 0.65 +
        (cols > 1 ? ((cols - 1) - avgC) / (cols - 1) : 0) * 0.35 + rng() * 0.55;
    }
    placements.sort((a, b) => a._score - b._score);
    const limit = kind === 'rtl_l_bend' ? 8 : 3;
    for (let i = 0; i < Math.min(limit, placements.length) && attempts < MAX_ATTEMPTS; i++) {
      attempts++;
      const attempt = buildWithHook(placements[i]);
      if (!attempt) continue;
      if (attempt.pathOk) {
        if (!bestOk || attempt.score < bestOk.attempt.score) bestOk = { attempt: attempt, kind: kind };
        if (attempt.score === 0) break search;
      } else if (!fallback || attempt.score < fallback.score) {
        fallback = attempt;
      }
    }
  }

  const winner = bestOk || (fallback ? { attempt: fallback, kind: '' } : null);
  if (winner) {
    const attempt = winner.attempt;
    // Band 1 (L2–L20): never ship a primed layout that violates the live ease
    // floor — fall back cleanly to the caller's quiet 1-slide glance layout.
    if (band === 1 && typeof evaluateEarlyLiveEaseFloor === 'function') {
      const ease = evaluateEarlyLiveEaseFloor(attempt.trial, wave1, levelNum);
      if (!ease.ok) return unchanged(band, 'ease-floor');
    }
    return {
      applied: true, band: band, cells: attempt.trial, primed: attempt.primed,
      prefixPair: attempt.prefixPair, score: attempt.score,
      stats: Object.assign({ seed: seed, hookKind: winner.kind, pathOk: attempt.pathOk }, attempt.verdict)
    };
  }
  return unchanged(band, 'no-placement');
}

// ── پرایمینگ فضاییِ ویژه‌ی باند ۱ (L2–L20): ساختار ثابتِ همان باند ────────────────
//  • قلاب = rtl_l_bend و (وقتی تعداد Wave-1 ≥ ۳ باشد) پژواک = cluster_2x2، بدون prefixPair؛
//  • واژه‌های قلاب و پژواک از میان اهداف Wave-1 (plantedTargets) انتخاب می‌شوند تا هم
//    الگوهای باند ۱ حفظ شوند و هم چیدمان با بهترین خوانایی و خزانه پیدا شود؛
//  • هر چیدمان منتخب جای‌گشت دقیق چندمجموعه و تعداد کاشی‌های isTargetِ ورودی است، تخته‌اش
//    کاملاً آرام است (۰ واژه)، قلابش مسیر حلِ آرامِ تأییدشده‌ی ≤ ۳ لغزش دارد، و از میان
//    نامزدهای معتبر بالاترین امتیاز یکپارچه‌ی Glanceability + خزانه را دارد (قطعی از seed).
//  • کفِ آسانیِ زنده (فصل ۱): هر نامزد باید کف evaluateEarlyLiveEaseFloor را پاس کند؛
//    اگر خوشه‌ی پژواک ۲×۲ کف را خراب کند، نسخه‌ی تک‌قلاب (بدون پژواک) دوباره جست‌وجو می‌شود.
function arrangeBand1GlancePriming(original, wave1, allTargetsNorm, rows, cols, seed, trace, levelNum, forceSingle) {
  const origMultisetKey = primingMultisetKey(original);
  const allTargetSet = new Set(allTargetsNorm);
  const primedCount = forceSingle
    ? 1
    : Math.max(1, Math.min(2, wave1.length >= 3 ? 2 : 1, wave1.length));
  const easeFloorLevel = Number.isFinite(Number(levelNum)) ? Number(levelNum) : 2;

  const freshPool = () => {
    const out = [];
    original.forEach(row => row.forEach(c => { if (c.letter) out.push({ letter: c.letter, isTarget: c.isTarget }); }));
    return out;
  };
  const takeFrom = (poolArr, letter) => {
    let idx = -1;
    for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter && poolArr[i].isTarget) { idx = i; break; }
    if (idx === -1) for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter) { idx = i; break; }
    return idx === -1 ? null : poolArr.splice(idx, 1)[0];
  };
  const availFromPool = p => { const a = {}; for (const t of p) a[t.letter] = (a[t.letter] || 0) + 1; return a; };

  // Place word letters on cells without ever moving existing letters; overlaps only on equal letters.
  function placeWordOnGrid(workGrid, workPool, word, positions) {
    if (!Array.isArray(positions) || positions.length !== word.length) return false;
    const need = {}, seen = new Set();
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (!p || p.r < 0 || p.r >= rows || p.c < 0 || p.c >= cols) return false;
      const key = p.r + '.' + p.c;
      if (seen.has(key)) return false;
      seen.add(key);
      const cur = workGrid[p.r][p.c];
      if (cur) { if (cur.letter !== word[k]) return false; }
      else need[word[k]] = (need[word[k]] || 0) + 1;
    }
    const avail = availFromPool(workPool);
    for (const ch in need) if ((avail[ch] || 0) < need[ch]) return false;
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (workGrid[p.r][p.c]) continue;
      const tile = takeFrom(workPool, word[k]);
      if (!tile) return false;
      workGrid[p.r][p.c] = tile;
    }
    return true;
  }

  const stemGeomCache = {};
  const stemGeomsFor = len => {
    if (!stemGeomCache[len]) stemGeomCache[len] = buildDirectStemGeometry(len, rows, cols);
    return stemGeomCache[len];
  };

  const echoPlCache = new Map();
  const echoPlsFor = word => {
    if (!echoPlCache.has(word)) echoPlCache.set(word, buildPrimingPlacements(word.length, rows, cols, ['cluster_2x2']));
    return echoPlCache.get(word);
  };
  function placeEcho(workGrid, workPool, echoWord, hookCells, localRng) {
    const L2 = echoWord.length;
    const hLen = hookCells.length || 1;
    const c1r = hookCells.reduce((s, p) => s + p.r, 0) / hLen;
    const c1c = hookCells.reduce((s, p) => s + p.c, 0) / hLen;
    const optsFit = [];
    const avail = availFromPool(workPool);
    for (const pl of echoPlsFor(echoWord)) {
      const need = {};
      let shared = 0, ok = true;
      for (let k = 0; k < L2; k++) {
        const p = pl.cells[k], cur = workGrid[p.r][p.c];
        if (cur) { if (cur.letter !== echoWord[k]) { ok = false; break; } shared++; }
        else need[echoWord[k]] = (need[echoWord[k]] || 0) + 1;
      }
      if (!ok) continue;
      for (const ch in need) if ((avail[ch] || 0) < need[ch]) { ok = false; break; }
      if (!ok) continue;
      const c2r = pl.cells.reduce((s, p) => s + p.r, 0) / L2;
      const c2c = pl.cells.reduce((s, p) => s + p.c, 0) / L2;
      const dist = Math.abs(c1r - c2r) + Math.abs(c1c - c2c);
      let touching = 0;
      for (const p of pl.cells) {
        if (workGrid[p.r][p.c]) continue;
        for (const q of hookCells) {
          if (Math.abs(p.r - q.r) + Math.abs(p.c - q.c) === 1) { touching++; break; }
        }
      }
      const score = -6 * shared + 2.0 * touching - 0.4 * dist + localRng() * 6;
      optsFit.push({ pl: pl, score: score });
    }
    if (!optsFit.length) return null;
    optsFit.sort((a, b) => a.score - b.score);
    const chosen = optsFit[0].pl;
    if (!placeWordOnGrid(workGrid, workPool, echoWord, chosen.cells)) return null;
    return {
      word: echoWord, kind: chosen.kind, variant: chosen.variant || '', split: chosen.split,
      role: 'echo', cells: chosen.cells.map(p => ({ r: p.r, c: p.c }))
    };
  }

  // Guide targets that are NOT primed as hook/echo for this pair (plus deferred stage targets)
  function guidesForPair(hookWord, echoWord) {
    const primedSet = new Set([hookWord]);
    if (echoWord) primedSet.add(echoWord);
    const nonP = wave1.filter(w => !primedSet.has(w));
    const def = allTargetsNorm.filter(w => wave1.indexOf(w) === -1 && !primedSet.has(w));
    const out = [], seen = new Set();
    nonP.concat(def).forEach(w => { if (w && !seen.has(w)) { seen.add(w); out.push(w); } });
    return out;
  }

  function buildCandidate(hookWord, echoWord, hookPl, localRng, guideCount, useGuides) {
    const workGrid = Array.from({ length: rows }, () => Array(cols).fill(null));
    const workPool = freshPool();
    if (!placeWordOnGrid(workGrid, workPool, hookWord, hookPl.cells)) return null;
    const hookEntry = {
      word: hookWord, kind: hookPl.kind, variant: hookPl.variant || '', split: hookPl.split,
      role: 'hook', cells: hookPl.cells.map(p => ({ r: p.r, c: p.c }))
    };
    const primed = [hookEntry];
    let echoEntry = null;
    // Place echo before guides on half candidates, after guides on the other half
    const echoFirst = useGuides ? (localRng() < 0.45) : true;
    if (primedCount >= 2 && echoFirst) {
      echoEntry = placeEcho(workGrid, workPool, echoWord, hookEntry.cells, localRng);
      if (!echoEntry) return null;
      primed.push(echoEntry);
    }
    if (useGuides && guideCount > 0) {
      const guides = guidesForPair(hookWord, echoWord);
      if (guides.length > 1) shuffleInPlace(guides, localRng);
      let placedG = 0;
      for (let gi = 0; gi < guides.length && placedG < guideCount; gi++) {
        const w = guides[gi], geoms = stemGeomsFor(w.length);
        if (!geoms.length) continue;
        const idxOrder = geoms.map((_, idx) => idx);
        shuffleInPlace(idxOrder, localRng);
        for (let k = 0; k < Math.min(idxOrder.length, 6); k++) {
          if (placeWordOnGrid(workGrid, workPool, w, geoms[idxOrder[k]].cells)) { placedG++; break; }
        }
      }
    }
    if (primedCount >= 2 && !echoEntry) {
      echoEntry = placeEcho(workGrid, workPool, echoWord, hookEntry.cells, localRng);
      if (!echoEntry) return null;
      primed.push(echoEntry);
    }
    const restCells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!workGrid[r][c]) restCells.push({ r: r, c: c });
    if (restCells.length !== workPool.length) return null;
    shuffleInPlace(workPool, localRng);
    for (let i = 0; i < restCells.length; i++) workGrid[restCells[i].r][restCells[i].c] = workPool[i];
    return { trial: workGrid, primed: primed };
  }

  // All ordered (hookWord, echoWord) pairs from distinct Wave-1 targets (bounded for safety)
  const pairs = [];
  for (let i = 0; i < wave1.length; i++) {
    if (primedCount >= 2) {
      for (let j = 0; j < wave1.length; j++) {
        if (i !== j) pairs.push([wave1[i], wave1[j]]);
      }
    } else {
      pairs.push([wave1[i], null]);
    }
  }
  const pairsLimited = pairs.slice(0, 6);

  const cleanCandidates = [];
  const nearPool = [];
  const seenCleanKeys = new Set();

  const scoreIfClean = cand => {
    if (!cand) return -Infinity;
    const matrix = cand.trial.map(row => row.map(cell => cell.letter));
    for (const entry of cand.primed) {
      for (let k = 0; k < entry.word.length; k++) {
        if (matrix[entry.cells[k].r][entry.cells[k].c] !== entry.word[k]) return -Infinity;
      }
    }
    if (scanLetterMatrix(matrix).length !== 0) return -Infinity;
    const cleanKey = matrix.map(r => r.join('')).join('|');
    if (seenCleanKeys.has(cleanKey)) return -Infinity;
    if (!initialBoardHasPrimedSolvePath(cand.trial, cand.primed[0], 3)) return -Infinity;
    // Hard live-board ease floor (L2–L20): reject any layout that pushes a
    // planted target beyond 2 slides or loses the required 1-slide solve.
    const ease = typeof evaluateEarlyLiveEaseFloor === 'function'
      ? evaluateEarlyLiveEaseFloor(cand.trial, wave1, easeFloorLevel)
      : { ok: true, preferTwo: false, oneSlide: 0, nonWrapOneSlide: 0 };
    if (!ease.ok) return -Infinity;
    seenCleanKeys.add(cleanKey);
    const m = measureGlanceAndBonus(matrix, wave1, allTargetsNorm, { full: false });
    return glanceCompositeScore(m) - m.adjacentDuplicatePairs * 250 +
      (ease.preferTwo ? 40 : 0) + (ease.oneSlide || 0) * 20 + (ease.nonWrapOneSlide || 0) * 25;
  };

  const consider = cand => {
    if (!cand) return;
    const rs = scoreIfClean(cand);
    if (rs === -Infinity) {
      if (nearPool.length < 30) nearPool.push(cand);
      return;
    }
    cleanCandidates.push({ cand: cand, rankScore: rs });
  };

  function permutationsOfCount(n) {
    const out = [];
    const cur = [], used = new Array(n).fill(false);
    const walk = () => {
      if (cur.length === n) { out.push(cur.slice()); return; }
      for (let i = 0; i < n; i++) {
        if (used[i]) continue;
        used[i] = true; cur.push(i);
        walk();
        cur.pop(); used[i] = false;
      }
    };
    if (n <= 5) walk();
    return out;
  }

  const hookPlCache = new Map();
  const hookPlsFor = word => {
    if (!hookPlCache.has(word)) {
      const pls = buildPrimingPlacements(word.length, rows, cols, ['rtl_l_bend']).filter(pl =>
        pl.kind === 'rtl_l_bend' && primingPatternSolvePlans(pl, word.length, rows, cols).length > 0);
      hookPlCache.set(word, pls);
    }
    return hookPlCache.get(word);
  };

  if (rows * cols <= 6) {
    // ۲×۳ (L2–L6): فقط قلاب پرایم می‌شود؛ برای هر واژه‌ی قلاب ممکن، همه‌ی جای‌گذاری‌های قلاب
    // و همه‌ی جای‌گشت‌های حروف باقی‌مانده به‌طور جامع بررسی می‌شوند.
    for (let pi = 0; pi < pairsLimited.length; pi++) {
      const hookWord = pairsLimited[pi][0];
      const pls = hookPlsFor(hookWord);
      for (let hi = 0; hi < pls.length; hi++) {
        const hookPl = pls[hi];
        const hookOnlyPool = freshPool();
        const hookGrid = Array.from({ length: rows }, () => Array(cols).fill(null));
        let okHook = true;
        for (let k = 0; k < hookWord.length; k++) {
          const t = takeFrom(hookOnlyPool, hookWord[k]);
          if (!t) { okHook = false; break; }
          hookGrid[hookPl.cells[k].r][hookPl.cells[k].c] = t;
        }
        if (!okHook) continue;
        const hookEntry = {
          word: hookWord, kind: hookPl.kind, variant: hookPl.variant || '', split: hookPl.split,
          role: 'hook', cells: hookPl.cells.map(p => ({ r: p.r, c: p.c }))
        };
        const empty = [];
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!hookGrid[r][c]) empty.push({ r: r, c: c });
        if (empty.length !== hookOnlyPool.length) continue;
        const perms = permutationsOfCount(hookOnlyPool.length);
        const list = perms.length ? perms : null;
        if (list) {
          for (const perm of list) {
            const trial = hookGrid.map(row => row.map(c => (c ? { letter: c.letter, isTarget: c.isTarget } : null)));
            for (let i = 0; i < empty.length; i++) trial[empty[i].r][empty[i].c] = hookOnlyPool[perm[i]];
            consider({ trial: trial, primed: [hookEntry] });
          }
        } else {
          for (let s = 0; s < 24; s++) {
            const sh = hookOnlyPool.map(t => ({ letter: t.letter, isTarget: t.isTarget }));
            shuffleInPlace(sh, createRng(`${seed}:b1perm:${pi}:${hi}:${s}`));
            const trial = hookGrid.map(row => row.map(c => (c ? { letter: c.letter, isTarget: c.isTarget } : null)));
            for (let i = 0; i < empty.length; i++) trial[empty[i].r][empty[i].c] = sh[i];
            consider({ trial: trial, primed: [hookEntry] });
          }
        }
      }
    }
  } else {
    // ۳×۳ (L7–L15): هر جفت قلاب/پژواک از اهداف Wave-1 × چند جای‌گذاری قلاب × پخش‌های متنوع
    for (let pi = 0; pi < pairsLimited.length; pi++) {
      const [hookWord, echoWord] = pairsLimited[pi];
      const pls = hookPlsFor(hookWord).slice();
      const plRng = createRng(`${seed}:b1plorder:${pi}`);
      for (const pl of pls) {
        const avgR = pl.cells.reduce((s, p) => s + p.r, 0) / hookWord.length;
        const avgC = pl.cells.reduce((s, p) => s + p.c, 0) / hookWord.length;
        pl._score = (pl.variant === 'tail' ? 0 : 0.2) +
          (rows > 1 ? avgR / (rows - 1) : 0) * 0.55 +
          (cols > 1 ? ((cols - 1) - avgC) / (cols - 1) : 0) * 0.45 + plRng() * 0.5;
      }
      pls.sort((a, b) => a._score - b._score);
      const topPls = pls.slice(0, 4);
      const hasGuides = guideCountForPair(hookWord, echoWord) > 0;
      for (let hi = 0; hi < topPls.length; hi++) {
        const hookPl = topPls[hi];
        for (let s = 0; s < 6; s++) {
          const localRng = createRng(`${seed}:b1j:${pi}:${hi}:${s}`);
          const useGuides = s < 4 && hasGuides;
          const guideCount = (s % 3 === 2) ? 1 : 2;
          consider(buildCandidate(hookWord, echoWord, hookPl, localRng, guideCount, useGuides));
        }
      }
    }
  }

  function guideCountForPair(hookWord, echoWord) {
    return guidesForPair(hookWord, echoWord).length;
  }

  cleanCandidates.sort((a, b) => b.rankScore - a.rankScore);
  let winnerCand = null;
  for (const item of cleanCandidates) {
    const c = item.cand;
    const okPrimed = c.primed.length === primedCount &&
      new Set(c.primed.map(p => p.word)).size === c.primed.length &&
      c.primed.every(entry => wave1.indexOf(entry.word) !== -1) &&
      c.primed[0].role === 'hook' && c.primed[0].kind === 'rtl_l_bend' &&
      (c.primed.length < 2 || (c.primed[1].role === 'echo' && c.primed[1].kind === 'cluster_2x2')) &&
      c.primed.every(entry =>
        findPrimedPatternsInGrid(c.trial, entry.word, [entry.kind])
          .some(f => f.kind === entry.kind && JSON.stringify(f.cells) === JSON.stringify(entry.cells)));
    if (!okPrimed) continue;
    winnerCand = c;
    break;
  }

  // Last-resort targeted swap repair over near-misses (preserves invariants)
  if (!winnerCand && nearPool.length) {
    const repairRng = createRng(`${seed}:b1repairfallback`);
    const allPos = Array.from({ length: rows * cols }, (_, i) => ({ r: Math.floor(i / cols), c: i % cols }));
    for (let si = 0; si < Math.min(nearPool.length, 40) && !winnerCand; si++) {
      const startCand = nearPool[si];
      const fixed = new Set();
      for (const pEntry of startCand.primed) for (const p of pEntry.cells) fixed.add(p.r + '.' + p.c);
      const free = allPos.filter(p => !fixed.has(p.r + '.' + p.c));
      let cur = startCand;
      for (let pass = 0; pass < 8 && !winnerCand; pass++) {
        const matrix = cur.trial.map(row => row.map(cell => cell.letter));
        const path = primingPathBlockInfo(cur.trial, cur.primed[0], rows, cols);
        const bad = [];
        const pushBad = p => {
          if (!p || fixed.has(p.r + '.' + p.c)) return;
          if (!bad.some(q => q.r === p.r && q.c === p.c)) bad.push({ r: p.r, c: p.c });
        };
        for (const hit of scanLetterMatrix(matrix)) for (const p of hit.cells) pushBad(p);
        for (const p of (path.sources || [])) pushBad(p);
        if (!bad.length && free.length) bad.push(free[(pass * 3) % free.length]);
        if (!bad.length) break;
        let improved = false;
        for (let bi = 0; bi < Math.min(bad.length, 5) && !improved; bi++) {
          const a = bad[bi];
          for (let k = 0; k < free.length; k++) {
            const other = free[(k + Math.floor(repairRng() * free.length)) % free.length];
            if (a.r === other.r && a.c === other.c) continue;
            const next = cur.trial.map(row => row.map(cell => ({ letter: cell.letter, isTarget: cell.isTarget })));
            const tmp = next[a.r][a.c]; next[a.r][a.c] = next[other.r][other.c]; next[other.r][other.c] = tmp;
            const nc = { trial: next, primed: cur.primed };
            const rs = scoreIfClean(nc);
            if (rs > -Infinity) {
              winnerCand = nc;
              improved = true;
              break;
            }
            cur = nc;
            improved = true;
            break;
          }
        }
        if (!improved) break;
      }
    }
  }

  // Echo suppression: when the 2×2 cluster degrades the ease floor, retry the
  // whole search with the hook only (never degrade into 0 live 1-slide solves).
  if (!winnerCand && primedCount >= 2) {
    const hookOnly = arrangeBand1GlancePriming(original, wave1, allTargetsNorm, rows, cols,
      seed + ':hookonly', trace, easeFloorLevel, true);
    if (hookOnly) return hookOnly;
  }

  if (!winnerCand || primingMultisetKey(winnerCand.trial) !== origMultisetKey) return null;
  const winnerMatrix = winnerCand.trial.map(row => row.map(cell => cell.letter));
  const wm = measureGlanceAndBonus(winnerMatrix, wave1, allTargetsNorm, { full: true });
  const compFinal = glanceCompositeScore(wm);
  const easeFinal = typeof evaluateEarlyLiveEaseFloor === 'function'
    ? evaluateEarlyLiveEaseFloor(winnerCand.trial, wave1, easeFloorLevel)
    : { ok: true, oneSlide: 0, nonWrapOneSlide: 0, beyondTwo: 0 };
  if (trace) trace.push({ band1Winner: true, cleanCandidates: cleanCandidates.length, compositeScore: compFinal });
  return {
    applied: true, band: 1, cells: winnerCand.trial, primed: winnerCand.primed,
    prefixPair: null, score: compFinal,
    stats: {
      seed: seed, hookKind: winnerCand.primed[0].kind,
      pathOk: initialBoardHasPrimedSolvePath(winnerCand.trial, winnerCand.primed[0], 3),
      targetHits: 0, bonusHits: 0, straightRowTargets: 0,
      linearPenalty: wm.misleadingFragmentCount * 25, adjacentDup: wm.adjacentDuplicatePairs,
      compositeScore: compFinal
    }
  };
}

// ── پرایمینگ فضاییِ باند ۲ ویژه‌ی فصل ۲ (L21–L50): قلاب + کفِ آسانیِ زنده ──────────
//  • قلاب از میان واژه‌های Wave-1 انتخاب می‌شود (اول ۳ حرفی‌ها چون مسیر حلِ خمِ L
//    دو‌لغزشی است) و در چند جای‌گذاری/جهتِ مختلفِ rtl_l_bend آزمایش می‌شود؛
//  • سایر هدف‌های کاشته‌ی Wave-1 روی «ساقه‌ی مستقیمِ تک‌لغزشی» (buildDirectStemGeometry)
//    به‌عنوان راهنما کاشته می‌شوند تا کفِ آسانیِ زنده حفظ شود؛
//  • هر نامزد باید هم‌زمان: آرام باشد (۰ واژه)، الگوی قلاب را مستقیماً بازشناختنی
//    نگه دارد، مسیر حلِ تأییدشده‌ی ≤۳ لغزش داشته باشد، و کف
//    evaluateEarlyLiveEaseFloor را پاس کند (≥۱ هدفِ تک‌لغزشی، صفر هدف >۲ لغزش)؛
//  • اگر هیچ چیدمانی همه‌ی شرط‌ها را پاس نکند null برمی‌گردد تا فراخواننده تمیز به
//    تخته‌ی آرامِ glance خودش برگردد. خروجی از seed کاملاً قطعی است.
function arrangeBand2EasePriming(original, wave1, allTargetsNorm, rows, cols, seed, trace, levelNum) {
  if (levelNum === 60 && wave1.length >= 4) {
    const withEcho = arrangeBand2EchoEasePriming(original, wave1, allTargetsNorm, rows, cols, seed, trace, levelNum);
    if (withEcho) return withEcho;
  }
  const origMultisetKey = primingMultisetKey(original);
  const easeFloorLevel = Number.isFinite(Number(levelNum)) ? Number(levelNum) : 21;

  const freshPool = () => {
    const out = [];
    original.forEach(row => row.forEach(c => { if (c.letter) out.push({ letter: c.letter, isTarget: c.isTarget }); }));
    return out;
  };
  const takeFrom = (poolArr, letter) => {
    let idx = -1;
    for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter && poolArr[i].isTarget) { idx = i; break; }
    if (idx === -1) for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter) { idx = i; break; }
    return idx === -1 ? null : poolArr.splice(idx, 1)[0];
  };
  const availFromPool = p => { const a = {}; for (const t of p) a[t.letter] = (a[t.letter] || 0) + 1; return a; };

  function placeWordOnGrid(workGrid, workPool, word, positions) {
    if (!Array.isArray(positions) || positions.length !== word.length) return false;
    const need = {}, seen = new Set();
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (!p || p.r < 0 || p.r >= rows || p.c < 0 || p.c >= cols) return false;
      const key = p.r + '.' + p.c;
      if (seen.has(key)) return false;
      seen.add(key);
      const cur = workGrid[p.r][p.c];
      if (cur) { if (cur.letter !== word[k]) return false; }
      else need[word[k]] = (need[word[k]] || 0) + 1;
    }
    const avail = availFromPool(workPool);
    for (const ch in need) if ((avail[ch] || 0) < need[ch]) return false;
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (workGrid[p.r][p.c]) continue;
      const tile = takeFrom(workPool, word[k]);
      if (!tile) return false;
      workGrid[p.r][p.c] = tile;
    }
    return true;
  }

  const rankedHooks = wave1.map((word, index) => ({
    word: word, index: index,
    rank: (word.length === 3 ? 0 : 10) + (typeof wordDifficultyTier === 'function' ? wordDifficultyTier(word) : 2)
  })).sort((a, b) => a.rank - b.rank || a.index - b.index);

  const hookPlCache = new Map();
  const hookPlsFor = word => {
    if (!hookPlCache.has(word)) {
      const pls = buildPrimingPlacements(word.length, rows, cols, ['rtl_l_bend']).filter(pl =>
        pl.kind === 'rtl_l_bend' && primingPatternSolvePlans(pl, word.length, rows, cols).length > 0);
      hookPlCache.set(word, pls);
    }
    return hookPlCache.get(word);
  };
  const stemGeomCache = {};
  const stemGeomsFor = len => {
    if (!stemGeomCache[len]) stemGeomCache[len] = buildDirectStemGeometry(len, rows, cols);
    return stemGeomCache[len];
  };

  function buildCandidate(hookWord, hookPl, localRng) {
    const workGrid = Array.from({ length: rows }, () => Array(cols).fill(null));
    const workPool = freshPool();
    if (!placeWordOnGrid(workGrid, workPool, hookWord, hookPl.cells)) return null;
    const hookEntry = {
      word: hookWord, kind: hookPl.kind, variant: hookPl.variant || '', split: hookPl.split,
      role: 'hook', cells: hookPl.cells.map(p => ({ r: p.r, c: p.c }))
    };
    // راهنماها: سایر هدف‌های کاشته‌ی Wave-1 روی ساقه‌ی مستقیمِ تک‌لغزشی
    // (بلندترین راهنما اول تا ساقه‌ی ۴ حرفی جای کافی داشته باشد)
    const guides = wave1.filter(w => w !== hookWord).sort((a, b) => b.length - a.length);
    if (guides.length > 1 && localRng() < 0.5) guides.reverse();
    for (let gi = 0; gi < guides.length; gi++) {
      const w = guides[gi], geoms = stemGeomsFor(w.length);
      if (!geoms.length) continue;
      const idxOrder = geoms.map((_, idx) => idx);
      shuffleInPlace(idxOrder, localRng);
      for (let k = 0; k < idxOrder.length; k++) {
        if (placeWordOnGrid(workGrid, workPool, w, geoms[idxOrder[k]].cells)) break;
      }
    }
    const restCells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!workGrid[r][c]) restCells.push({ r, c });
    if (restCells.length !== workPool.length) return null;

    let bestLocal = null;
    for (let s = 0; s < 8; s++) {
      const poolCopy = workPool.map(t => ({ letter: t.letter, isTarget: t.isTarget }));
      shuffleInPlace(poolCopy, localRng);
      const trial = workGrid.map(row => row.map(c => (c ? { letter: c.letter, isTarget: c.isTarget } : null)));
      for (let i = 0; i < restCells.length; i++) trial[restCells[i].r][restCells[i].c] = poolCopy[i];
      const matrix = trial.map(row => row.map(cell => cell.letter));
      if (scanLetterMatrix(matrix).length) continue;
      const detected = findPrimedPatternsInGrid(trial, hookWord, ['rtl_l_bend']).some(f =>
        f.kind === hookPl.kind && JSON.stringify(f.cells) === JSON.stringify(hookEntry.cells));
      if (!detected) continue;
      if (!initialBoardHasPrimedSolvePath(trial, hookEntry, 3)) continue;
      const ease = typeof evaluateEarlyLiveEaseFloor === 'function'
        ? evaluateEarlyLiveEaseFloor(trial, wave1, easeFloorLevel)
        : { ok: true, oneSlide: 1, nonWrapOneSlide: 1, preferTwo: false };
      if (!ease.ok) continue;
      const m = measureGlanceAndBonus(matrix, wave1, allTargetsNorm, { full: false });
      const score = glanceCompositeScore(m) + ease.oneSlide * 40 + ease.nonWrapOneSlide * 30 +
        (ease.preferTwo ? 30 : 0);
      if (!bestLocal || score > bestLocal.score) bestLocal = { trial: trial, score: score, ease: ease, m: m };
      if (ease.oneSlide >= 2 && ease.nonWrapOneSlide >= 1) break;
    }
    return bestLocal ? { trial: bestLocal.trial, score: bestLocal.score, ease: bestLocal.ease, m: bestLocal.m, hookEntry: hookEntry } : null;
  }

  let best = null;
  for (let hi = 0; hi < rankedHooks.length; hi++) {
    const hookWord = rankedHooks[hi].word;
    const pls = hookPlsFor(hookWord).slice();
    const plRng = createRng(`${seed}:b2pl:${hi}`);
    for (const pl of pls) {
      const avgR = pl.cells.reduce((s, p) => s + p.r, 0) / hookWord.length;
      const avgC = pl.cells.reduce((s, p) => s + p.c, 0) / hookWord.length;
      pl._score = (rows > 1 ? avgR / (rows - 1) : 0) * 0.55 +
        (cols > 1 ? ((cols - 1) - avgC) / (cols - 1) : 0) * 0.45 + plRng() * 0.5;
    }
    pls.sort((a, b) => a._score - b._score);
    const topPls = pls.slice(0, 20);
    for (let pi = 0; pi < topPls.length; pi++) {
      const localRng = createRng(`${seed}:b2j:${hi}:${pi}`);
      const cand = buildCandidate(hookWord, topPls[pi], localRng);
      if (!cand) continue;
      if (!best || cand.score > best.score) best = { trial: cand.trial, score: cand.score, ease: cand.ease, m: cand.m, hookEntry: cand.hookEntry, hookWord: hookWord };
      if (cand.ease.oneSlide >= 2 && cand.ease.nonWrapOneSlide >= 1) break;
    }
    if (best && best.ease.oneSlide >= 2 && best.ease.nonWrapOneSlide >= 1) break;
  }
  if (!best) return null;
  if (primingMultisetKey(best.trial) !== origMultisetKey) return null;
  if (trace) trace.push({ band2Winner: true, hook: best.hookWord, score: best.score });
  return {
    applied: true, band: 2, cells: best.trial, primed: [best.hookEntry],
    prefixPair: null, score: best.score,
    stats: {
      seed: seed, hookKind: best.hookEntry.kind,
      pathOk: initialBoardHasPrimedSolvePath(best.trial, best.hookEntry, 3),
      targetHits: 0, bonusHits: 0, straightRowTargets: 0,
      linearPenalty: best.m.misleadingFragmentCount * 25, adjacentDup: best.m.adjacentDuplicatePairs,
      compositeScore: best.score
    }
  };
}

// ── Band 2 (L60 first 4×4): hook + optional echo only if live ease passes ─────
// The echo may use rtl_l_bend (guaranteed 2-slide solve), soft_cluster or
// cluster_2x2; every candidate must be quiet, keep the hook solve path, and
// pass evaluateEarlyLiveEaseFloor. Returns null when no echo layout is safe so
// arrangeBand2EasePriming cleanly retries hook-only, then quiet glance fallback.
function arrangeBand2EchoEasePriming(original, wave1, allTargetsNorm, rows, cols, seed, trace, levelNum) {
  const origMultisetKey = primingMultisetKey(original);
  const easeFloorLevel = Number.isFinite(Number(levelNum)) ? Number(levelNum) : 60;

  const freshPool = () => {
    const out = [];
    original.forEach(row => row.forEach(c => { if (c.letter) out.push({ letter: c.letter, isTarget: c.isTarget }); }));
    return out;
  };
  const takeFrom = (poolArr, letter) => {
    let idx = -1;
    for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter && poolArr[i].isTarget) { idx = i; break; }
    if (idx === -1) for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter) { idx = i; break; }
    return idx === -1 ? null : poolArr.splice(idx, 1)[0];
  };
  const availFromPool = p => { const a = {}; for (const t of p) a[t.letter] = (a[t.letter] || 0) + 1; return a; };
  function placeWordOnGrid(workGrid, workPool, word, positions) {
    if (!Array.isArray(positions) || positions.length !== word.length) return false;
    const need = {}, seen = new Set();
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (!p || p.r < 0 || p.r >= rows || p.c < 0 || p.c >= cols) return false;
      const key = p.r + '.' + p.c;
      if (seen.has(key)) return false;
      seen.add(key);
      const cur = workGrid[p.r][p.c];
      if (cur) { if (cur.letter !== word[k]) return false; }
      else need[word[k]] = (need[word[k]] || 0) + 1;
    }
    const avail = availFromPool(workPool);
    for (const ch in need) if ((avail[ch] || 0) < need[ch]) return false;
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (workGrid[p.r][p.c]) continue;
      const tile = takeFrom(workPool, word[k]);
      if (!tile) return false;
      workGrid[p.r][p.c] = tile;
    }
    return true;
  }
  const stemGeomCache = {};
  const stemGeomsFor = len => {
    if (!stemGeomCache[len]) stemGeomCache[len] = buildDirectStemGeometry(len, rows, cols);
    return stemGeomCache[len];
  };

  const rankedHooks = wave1.map((word, index) => ({
    word: word, index: index,
    rank: (word.length === 3 ? 0 : 10) + (typeof wordDifficultyTier === 'function' ? wordDifficultyTier(word) : 2)
  })).sort((a, b) => a.rank - b.rank || a.index - b.index);

  const hookPlCache = new Map();
  const hookPlsFor = word => {
    if (!hookPlCache.has(word)) {
      const pls = buildPrimingPlacements(word.length, rows, cols, ['rtl_l_bend']).filter(pl =>
        pl.kind === 'rtl_l_bend' && primingPatternSolvePlans(pl, word.length, rows, cols).length > 0);
      hookPlCache.set(word, pls);
    }
    return hookPlCache.get(word);
  };
  const echoPlCache = new Map();
  const echoPlsFor = word => {
    if (!echoPlCache.has(word)) {
      const pls = buildPrimingPlacements(word.length, rows, cols, ['rtl_l_bend', 'soft_cluster', 'cluster_2x2']).filter(pl =>
        (pl.kind === 'rtl_l_bend' || pl.kind === 'soft_cluster' || pl.kind === 'cluster_2x2') &&
        (pl.kind !== 'rtl_l_bend' || primingPatternSolvePlans(pl, word.length, rows, cols).length > 0));
      echoPlCache.set(word, pls);
    }
    return echoPlCache.get(word);
  };

  function buildWith(hookWord, hookPl, echoWord, echoPl, localRng) {
    const workGrid = Array.from({ length: rows }, () => Array(cols).fill(null));
    const workPool = freshPool();
    if (!placeWordOnGrid(workGrid, workPool, hookWord, hookPl.cells)) return null;
    const hookEntry = {
      word: hookWord, kind: hookPl.kind, variant: hookPl.variant || '', split: hookPl.split,
      role: 'hook', cells: hookPl.cells.map(p => ({ r: p.r, c: p.c }))
    };
    if (!placeWordOnGrid(workGrid, workPool, echoWord, echoPl.cells)) return null;
    const echoEntry = {
      word: echoWord, kind: echoPl.kind, variant: echoPl.variant || '', split: echoPl.split,
      role: 'echo', cells: echoPl.cells.map(p => ({ r: p.r, c: p.c }))
    };
    const guides = wave1.filter(w => w !== hookWord && w !== echoWord).sort((a, b) => b.length - a.length);
    if (guides.length > 1 && localRng() < 0.5) guides.reverse();
    for (let gi = 0; gi < guides.length; gi++) {
      const w = guides[gi], geoms = stemGeomsFor(w.length);
      if (!geoms.length) return null;
      const idxOrder = geoms.map((_, idx) => idx);
      shuffleInPlace(idxOrder, localRng);
      let placed = false;
      for (let k = 0; k < idxOrder.length; k++) {
        if (placeWordOnGrid(workGrid, workPool, w, geoms[idxOrder[k]].cells)) { placed = true; break; }
      }
      if (!placed) return null;
    }
    const restCells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!workGrid[r][c]) restCells.push({ r: r, c: c });
    if (restCells.length !== workPool.length) return null;
    for (let s = 0; s < 8; s++) {
      const poolCopy = workPool.map(t => ({ letter: t.letter, isTarget: t.isTarget }));
      shuffleInPlace(poolCopy, localRng);
      const trial = workGrid.map(row => row.map(c => (c ? { letter: c.letter, isTarget: c.isTarget } : null)));
      for (let i = 0; i < restCells.length; i++) trial[restCells[i].r][restCells[i].c] = poolCopy[i];
      const matrix = trial.map(row => row.map(cell => cell.letter));
      if (scanLetterMatrix(matrix).length) continue;
      const hookDetected = findPrimedPatternsInGrid(trial, hookWord, [hookEntry.kind]).some(f =>
        f.kind === hookEntry.kind && JSON.stringify(f.cells) === JSON.stringify(hookEntry.cells));
      if (!hookDetected) continue;
      const echoDetected = findPrimedPatternsInGrid(trial, echoWord, [echoEntry.kind]).some(f =>
        f.kind === echoEntry.kind && JSON.stringify(f.cells) === JSON.stringify(echoEntry.cells));
      if (!echoDetected) continue;
      if (!initialBoardHasPrimedSolvePath(trial, hookEntry, 3)) continue;
      const ease = typeof evaluateEarlyLiveEaseFloor === 'function'
        ? evaluateEarlyLiveEaseFloor(trial, wave1, easeFloorLevel)
        : { ok: true, oneSlide: 1, nonWrapOneSlide: 1, preferTwo: false };
      if (!ease.ok) continue;
      const m = measureGlanceAndBonus(matrix, wave1, allTargetsNorm, { full: false });
      return {
        trial: trial, primed: [hookEntry, echoEntry], score: glanceCompositeScore(m) + ease.oneSlide * 40 + ease.nonWrapOneSlide * 30,
        ease: ease, m: m, hookEntry: hookEntry
      };
    }
    return null;
  }

  for (let hi = 0; hi < Math.min(2, rankedHooks.length); hi++) {
    const hookWord = rankedHooks[hi].word;
    const hookPls = hookPlsFor(hookWord).slice();
    const plRng = createRng(`${seed}:b2epl:${hi}`);
    for (const pl of hookPls) {
      const avgR = pl.cells.reduce((s, p) => s + p.r, 0) / hookWord.length;
      const avgC = pl.cells.reduce((s, p) => s + p.c, 0) / hookWord.length;
      pl._score = (rows > 1 ? avgR / (rows - 1) : 0) * 0.55 +
        (cols > 1 ? ((cols - 1) - avgC) / (cols - 1) : 0) * 0.45 + plRng() * 0.5;
    }
    hookPls.sort((a, b) => a._score - b._score);
    const topHookPls = hookPls.slice(0, 4);
    const echoWords = rankedHooks.filter(r => r.word !== hookWord).map(r => r.word);
    for (let hpi = 0; hpi < topHookPls.length; hpi++) {
      const hookPl = topHookPls[hpi];
      const hookCellMap = {};
      for (const p of hookPl.cells) hookCellMap[p.r + '.' + p.c] = hookWord[hookPl.cells.indexOf(p)];
      const hookPool = freshPool();
      for (let k = 0; k < hookWord.length; k++) takeFrom(hookPool, hookWord[k]);
      const hookAvail = availFromPool(hookPool);
      for (let ei = 0; ei < echoWords.length; ei++) {
        const echoWord = echoWords[ei];
        const echoPls = echoPlsFor(echoWord).slice();
        if (!echoPls.length) continue;
        const eRng = createRng(`${seed}:b2eorder:${hi}:${hpi}:${ei}`);
        const c1r = hookPl.cells.reduce((s, p) => s + p.r, 0) / hookWord.length;
        const c1c = hookPl.cells.reduce((s, p) => s + p.c, 0) / hookWord.length;
        const compatible = [];
        for (const ep of echoPls) {
          let fits = true;
          const need = {};
          for (let k = 0; k < echoWord.length; k++) {
            const p = ep.cells[k];
            const hc = hookCellMap[p.r + '.' + p.c];
            if (hc) { if (hc !== echoWord[k]) { fits = false; break; } }
            else need[echoWord[k]] = (need[echoWord[k]] || 0) + 1;
          }
          if (!fits) continue;
          for (const ch in need) if ((hookAvail[ch] || 0) < need[ch]) { fits = false; break; }
          if (!fits) continue;
          const c2r = ep.cells.reduce((s, p) => s + p.r, 0) / echoWord.length;
          const c2c = ep.cells.reduce((s, p) => s + p.c, 0) / echoWord.length;
          ep._score = (ep.kind === 'rtl_l_bend' ? 0 : ep.kind === 'cluster_2x2' ? 0.5 : 1.0) +
            Math.abs(c1r - c2r) * 0.35 + Math.abs(c1c - c2c) * 0.25 + eRng() * 0.7;
          compatible.push(ep);
        }
        if (!compatible.length) continue;
        compatible.sort((a, b) => a._score - b._score);
        const topEchoPls = compatible.slice(0, 4);
        for (let epi = 0; epi < topEchoPls.length; epi++) {
          const localRng = createRng(`${seed}:b2ej:${hi}:${hpi}:${ei}:${epi}`);
          const cand = buildWith(hookWord, hookPl, echoWord, topEchoPls[epi], localRng);
          if (!cand) continue;
          if (primingMultisetKey(cand.trial) !== origMultisetKey) continue;
          if (trace) trace.push({ band2EchoWinner: true, hook: hookWord, echo: echoWord, score: cand.score });
          return {
            applied: true, band: 2, cells: cand.trial, primed: cand.primed,
            prefixPair: null, score: cand.score,
            stats: {
              seed: seed, hookKind: cand.hookEntry.kind,
              pathOk: initialBoardHasPrimedSolvePath(cand.trial, cand.hookEntry, 3),
              targetHits: 0, bonusHits: 0, straightRowTargets: 0,
              linearPenalty: cand.m.misleadingFragmentCount * 25, adjacentDup: cand.m.adjacentDuplicatePairs,
              compositeScore: cand.score
            }
          };
        }
      }
    }
  }
  return null;
}

// ── Band 3 (L61–L150): subtle hook variety + prefix pair under live ease ─────
// Preserves the Band-3 hook kinds (rtl_l_bend / diagonal_rtl / rtl_gap /
// rtl_z_step) and the 2-letter prefix pair when Wave-1 >= 5 (5×5 stages),
// while every accepted layout is quiet, keeps the hook solve path, and passes
// evaluateEarlyLiveEaseFloor (>=1 live 1-slide target, ZERO >2-slide targets).
function arrangeBand3EasePriming(original, wave1, allTargetsNorm, rows, cols, seed, trace, levelNum) {
  const origMultisetKey = primingMultisetKey(original);
  const easeFloorLevel = Number.isFinite(Number(levelNum)) ? Number(levelNum) : 61;
  const wantPrefixPair = wave1.length >= 5 && cols >= 2;

  const freshPool = () => {
    const out = [];
    original.forEach(row => row.forEach(c => { if (c.letter) out.push({ letter: c.letter, isTarget: c.isTarget }); }));
    return out;
  };
  const takeFrom = (poolArr, letter) => {
    let idx = -1;
    for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter && poolArr[i].isTarget) { idx = i; break; }
    if (idx === -1) for (let i = 0; i < poolArr.length; i++) if (poolArr[i].letter === letter) { idx = i; break; }
    return idx === -1 ? null : poolArr.splice(idx, 1)[0];
  };
  const availFromPool = p => { const a = {}; for (const t of p) a[t.letter] = (a[t.letter] || 0) + 1; return a; };
  function placeWordOnGrid(workGrid, workPool, word, positions) {
    if (!Array.isArray(positions) || positions.length !== word.length) return false;
    const need = {}, seen = new Set();
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (!p || p.r < 0 || p.r >= rows || p.c < 0 || p.c >= cols) return false;
      const key = p.r + '.' + p.c;
      if (seen.has(key)) return false;
      seen.add(key);
      const cur = workGrid[p.r][p.c];
      if (cur) { if (cur.letter !== word[k]) return false; }
      else need[word[k]] = (need[word[k]] || 0) + 1;
    }
    const avail = availFromPool(workPool);
    for (const ch in need) if ((avail[ch] || 0) < need[ch]) return false;
    for (let k = 0; k < word.length; k++) {
      const p = positions[k];
      if (workGrid[p.r][p.c]) continue;
      const tile = takeFrom(workPool, word[k]);
      if (!tile) return false;
      workGrid[p.r][p.c] = tile;
    }
    return true;
  }
  const stemGeomCache = {};
  const stemGeomsFor = len => {
    if (!stemGeomCache[len]) stemGeomCache[len] = buildDirectStemGeometry(len, rows, cols);
    return stemGeomCache[len];
  };

  const rankedHooks = wave1.map((word, index) => ({
    word: word, index: index,
    rank: (word.length === 3 ? 0 : word.length === 4 ? 5 : 10) +
      (typeof wordDifficultyTier === 'function' ? wordDifficultyTier(word) : 2)
  })).sort((a, b) => a.rank - b.rank || a.index - b.index);

  const hookPlCache = new Map();
  const hookPlsFor = (word, kind) => {
    const key = word + ':' + kind;
    if (!hookPlCache.has(key)) {
      const pls = buildPrimingPlacements(word.length, rows, cols, [kind]).filter(pl =>
        pl.kind === kind && primingPatternSolvePlans(pl, word.length, rows, cols).length > 0);
      hookPlCache.set(key, pls);
    }
    return hookPlCache.get(key);
  };
  function kindOrderFor(word) {
    const L = word.length;
    const pool = ['rtl_l_bend', 'rtl_l_bend', 'rtl_l_bend', 'rtl_l_bend'];
    if (L >= 3 && rows >= L) pool.push('diagonal_rtl', 'diagonal_rtl', 'diagonal_rtl');
    if (L >= 3 && L <= 4) pool.push('rtl_gap', 'rtl_gap');
    if (L >= 4) pool.push('rtl_z_step', 'rtl_z_step');
    const rng = createRng(`${seed}:b3kinds:${word}`);
    shuffleInPlace(pool, rng);
    const order = [];
    for (const kind of pool) if (order.indexOf(kind) === -1) order.push(kind);
    if (order.indexOf('rtl_l_bend') === -1) order.push('rtl_l_bend');
    return order;
  }

  function placePrefixPair(workGrid, workPool, hookWord, hookEntry, localRng) {
    const avail = availFromPool(workPool);
    const hLen = hookEntry.cells.length || 1;
    const hR = hookEntry.cells.reduce((s, p) => s + p.r, 0) / hLen;
    const hC = hookEntry.cells.reduce((s, p) => s + p.c, 0) / hLen;
    let best = null;
    for (let wi = 0; wi < wave1.length; wi++) {
      const candW = wave1[wi];
      if (candW === hookWord || candW.length < 2) continue;
      const a = candW[0], b = candW[1], letters = a + b;
      const firstWithPrefix = wave1.find(w => w !== hookWord && w.slice(0, 2) === letters);
      if (firstWithPrefix !== candW) continue;
      for (let r = 0; r < rows; r++) {
        for (let c = 1; c < cols; c++) {
          const p0 = { r: r, c: c }, p1 = { r: r, c: c - 1 };
          const c0 = workGrid[p0.r][p0.c], c1 = workGrid[p1.r][p1.c];
          if (c0 && c0.letter !== a) continue;
          if (c1 && c1.letter !== b) continue;
          const need = {};
          if (!c0) need[a] = (need[a] || 0) + 1;
          if (!c1) need[b] = (need[b] || 0) + 1;
          let ok = true;
          for (const ch in need) if ((avail[ch] || 0) < need[ch]) { ok = false; break; }
          if (!ok) continue;
          let touch = 0;
          for (const p of [p0, p1]) {
            for (const q of hookEntry.cells) {
              if (Math.abs(p.r - q.r) + Math.abs(p.c - q.c) === 1) { touch++; break; }
            }
          }
          const dist = Math.abs((r + 0.5) - hR) + Math.abs((c - 0.5) - hC);
          const score = -2.5 * touch + 0.55 * dist + localRng() * 2.0;
          if (!best || score < best.score) best = { word: candW, letters: letters, a: a, b: b, cells: [p0, p1], score: score };
        }
      }
    }
    if (!best) return null;
    if (!workGrid[best.cells[0].r][best.cells[0].c]) {
      const t0 = takeFrom(workPool, best.a);
      if (!t0) return null;
      workGrid[best.cells[0].r][best.cells[0].c] = t0;
    }
    if (!workGrid[best.cells[1].r][best.cells[1].c]) {
      const t1 = takeFrom(workPool, best.b);
      if (!t1) return null;
      workGrid[best.cells[1].r][best.cells[1].c] = t1;
    }
    return {
      word: best.word, letters: best.letters,
      cells: best.cells.map(p => ({ r: p.r, c: p.c }))
    };
  }

  const partialQuiet = grid => {
    const m = grid.map(row => row.map(c => (c ? c.letter : '')));
    return scanLetterMatrix(m).length === 0;
  };

  function buildCandidate(hookWord, hookPl, localRng) {
    const workGrid = Array.from({ length: rows }, () => Array(cols).fill(null));
    const workPool = freshPool();
    if (!placeWordOnGrid(workGrid, workPool, hookWord, hookPl.cells)) return null;
    const hookEntry = {
      word: hookWord, kind: hookPl.kind, variant: hookPl.variant || '', split: hookPl.split,
      role: 'hook', cells: hookPl.cells.map(p => ({ r: p.r, c: p.c }))
    };
    let prefixPair = null;
    if (wantPrefixPair) {
      prefixPair = placePrefixPair(workGrid, workPool, hookWord, hookEntry, localRng);
      if (!prefixPair) return null;
    }
    if (!partialQuiet(workGrid)) return null;
    const guides = wave1.filter(w => w !== hookWord).sort((a, b) => b.length - a.length);
    if (guides.length > 1 && localRng() < 0.5) guides.reverse();
    let placedGuides = 0;
    for (let gi = 0; gi < guides.length; gi++) {
      const w = guides[gi], geoms = stemGeomsFor(w.length);
      if (!geoms.length) continue;
      const idxOrder = geoms.map((_, idx) => idx);
      shuffleInPlace(idxOrder, localRng);
      for (let k = 0; k < idxOrder.length; k++) {
        const snapGrid = workGrid.map(row => row.map(c => (c ? { letter: c.letter, isTarget: c.isTarget } : null)));
        const snapPool = workPool.map(t => ({ letter: t.letter, isTarget: t.isTarget }));
        if (placeWordOnGrid(workGrid, workPool, w, geoms[idxOrder[k]].cells) && partialQuiet(workGrid)) {
          placedGuides++;
          break;
        }
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) workGrid[r][c] = snapGrid[r][c];
        workPool.length = 0;
        snapPool.forEach(t => workPool.push(t));
      }
    }
    if (placedGuides < 1) return null;
    const restCells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!workGrid[r][c]) restCells.push({ r: r, c: c });
    if (restCells.length !== workPool.length) return null;
    for (let s = 0; s < 12; s++) {
      const poolCopy = workPool.map(t => ({ letter: t.letter, isTarget: t.isTarget }));
      shuffleInPlace(poolCopy, localRng);
      const trial = workGrid.map(row => row.map(c => (c ? { letter: c.letter, isTarget: c.isTarget } : null)));
      for (let i = 0; i < restCells.length; i++) trial[restCells[i].r][restCells[i].c] = poolCopy[i];
      const matrix = trial.map(row => row.map(cell => cell.letter));
      if (scanLetterMatrix(matrix).length) continue;
      const detected = findPrimedPatternsInGrid(trial, hookWord, [hookEntry.kind]).some(f =>
        f.kind === hookEntry.kind && JSON.stringify(f.cells) === JSON.stringify(hookEntry.cells));
      if (!detected) continue;
      if (wantPrefixPair) {
        if (!prefixPair) continue;
        const pc0 = trial[prefixPair.cells[0].r][prefixPair.cells[0].c];
        const pc1 = trial[prefixPair.cells[1].r][prefixPair.cells[1].c];
        if (!pc0 || !pc1 || pc0.letter !== prefixPair.letters[0] || pc1.letter !== prefixPair.letters[1]) continue;
      }
      if (!initialBoardHasPrimedSolvePath(trial, hookEntry, 3)) continue;
      const ease = typeof evaluateEarlyLiveEaseFloor === 'function'
        ? evaluateEarlyLiveEaseFloor(trial, wave1, easeFloorLevel)
        : { ok: true, oneSlide: 1, nonWrapOneSlide: 1, preferTwo: false };
      if (!ease.ok) continue;
      const m = measureGlanceAndBonus(matrix, wave1, allTargetsNorm, { full: false });
      return {
        trial: trial, hookEntry: hookEntry, prefixPair: prefixPair,
        ease: ease, m: m,
        score: glanceCompositeScore(m) + ease.oneSlide * 40 + ease.nonWrapOneSlide * 30 + (ease.preferTwo ? 30 : 0)
      };
    }
    return null;
  }

  for (let hi = 0; hi < rankedHooks.length; hi++) {
    const hookWord = rankedHooks[hi].word;
    const kinds = kindOrderFor(hookWord);
    for (let ki = 0; ki < kinds.length; ki++) {
      const kind = kinds[ki];
      const L = hookWord.length;
      const plausible = kind === 'rtl_l_bend' || (kind === 'diagonal_rtl' && L === 3);
      const pls = hookPlsFor(hookWord, kind).slice();
      if (!pls.length) continue;
      const plRng = createRng(`${seed}:b3pl:${hi}:${ki}`);
      for (const pl of pls) {
        const avgR = pl.cells.reduce((s, p) => s + p.r, 0) / L;
        const avgC = pl.cells.reduce((s, p) => s + p.c, 0) / L;
        pl._score = (rows > 1 ? avgR / (rows - 1) : 0) * 0.55 +
          (cols > 1 ? ((cols - 1) - avgC) / (cols - 1) : 0) * 0.45 + plRng() * 0.5;
      }
      pls.sort((a, b) => a._score - b._score);
      const topPls = pls.slice(0, plausible ? 16 : 4);
      const variantCount = plausible ? 4 : 1;
      for (let pi = 0; pi < topPls.length; pi++) {
        for (let vi = 0; vi < variantCount; vi++) {
          const localRng = createRng(`${seed}:b3j:${hi}:${ki}:${pi}:${vi}`);
          const cand = buildCandidate(hookWord, topPls[pi], localRng);
          if (!cand) continue;
          if (primingMultisetKey(cand.trial) !== origMultisetKey) continue;
          if (trace) trace.push({ band3Winner: true, hook: hookWord, kind: kind, score: cand.score });
          return {
            applied: true, band: 3, cells: cand.trial, primed: [cand.hookEntry],
            prefixPair: cand.prefixPair, score: cand.score,
            stats: {
              seed: seed, hookKind: cand.hookEntry.kind,
              pathOk: initialBoardHasPrimedSolvePath(cand.trial, cand.hookEntry, 3),
              targetHits: 0, bonusHits: 0, straightRowTargets: 0,
              linearPenalty: cand.m.misleadingFragmentCount * 25, adjacentDup: cand.m.adjacentDuplicatePairs,
              compositeScore: cand.score
            }
          };
        }
      }
    }
  }
  return null;
}
