/* ============================================================================
 *  js/board-engine.js — dictionary, scan, shatter, gravity, hints, reveal
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: dictionary buckets + display spelling · RTL/vertical line scan ·
 *  full-board intentional scan (no auto-cascade) ·
 *  match signatures & claimed-word dedup · combo scoring · shatter + gravity +
 *  solvable refill planner (4×4 letter cap) · reveal/hint/shuffle.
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

// املای نمایشی واژه (با «آ»، «ی» و «ک» اصلی) برای رابط کاربری
function displayWord(word) {
  return DISPLAY_MAP.get(word) || word;
}


/********************************************************************
 * ۶. تشخیص واژه‌ها (افقی راست‌به‌چپ + عمودی بالا‌به‌پایین)
 *    در هر خط، همه‌ی زیررشته‌های معتبر ۳ تا ۵ حرفی جستجو می‌شوند.
 *    هر خط دقیقاً یک ردیف یا یک ستون است، پس هیچ مسیر L یا قطری
 *    هرگز ساخته نمی‌شود؛ ممیزی نهایی `isStraightMatch` هم همین را
 *    به‌صورت سخت تضمین می‌کند.
 ********************************************************************/
function findWordsInLine(lineCells, axis) {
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

      if (valid && DICT_SET.has(candidate)) {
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
  const N = letterMatrix.length;
  const lineCells = [];
  if (axis === 'ROW') {
    for (let c = N - 1; c >= 0; c--) {
      const row = letterMatrix[index] || [];
      lineCells.push({ r: index, c, letter: row[c] });
    }
  } else {
    for (let r = 0; r < N; r++) {
      const row = letterMatrix[r] || [];
      lineCells.push({ r, c: index, letter: row[index] });
    }
  }
  return lineCells;
}

// اسکن هر ردیف (راست→چپ) و هر ستون (بالا→پایین)
function scanLetterMatrix(letterMatrix) {
  const N = letterMatrix.length;
  const foundWords = [];

  // ردیف‌ها: راست‌به‌چپ، فقط خانه‌های پیوسته‌ی همان ردیف
  for (let r = 0; r < N; r++) {
    foundWords.push(...findWordsInLine(collectMatrixLineCells(letterMatrix, 'ROW', r), 'ROW'));
  }

  // ستون‌ها: بالا‌به‌پایین، فقط خانه‌های پیوسته‌ی همان ستون
  for (let c = 0; c < N; c++) {
    foundWords.push(...findWordsInLine(collectMatrixLineCells(letterMatrix, 'COL', c), 'COL'));
  }

  return foundWords.filter(isStraightMatch);
}

function findMatchesInGridMatrix(letterMatrix) {
  return scanLetterMatrix(letterMatrix);
}

function findAllBoardMatches() {
  const matrix = [];
  for (let r = 0; r < gridSize; r++) {
    const row = [];
    for (let c = 0; c < gridSize; c++) {
      const tile = state.grid[r] && state.grid[r][c];
      row.push(tile ? tile.letter : '');
    }
    matrix.push(row);
  }
  return scanLetterMatrix(matrix);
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

// ۷.۱ — سیستم کمبو: هر واژه‌ی تازه (هدف یا جایزه) در پنجره‌ی ۸ ثانیه‌ای
//        پله‌ی بعدی زنجیره را می‌سازد و امتیاز اضافه می‌دهد.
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
const BONUS_MATCH_LOCK_MS = 600; // ضربه ۱ — مکث خوانای واژه‌ی خزانه (۵۵۰–۶۵۰ms)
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
}

function unlockBoardInput() {
  state.inputLocked = false;
}

// واژه‌های تازه‌ی روی تخته که هنوز پاداش نگرفته‌اند.
// هر لغزش همه‌ی ردیف‌ها و ستون‌ها را اسکن می‌کند: بازیکن ممکن است ردیفی را
// لغزاند تا واژه‌ای عمودی در ستون بسازد و برعکس.
// قفل یکتایی مرحله‌ای: واژه‌ی تکراری حتی در جایگاه تازه هم نادیده گرفته می‌شود
function collectNewMatches() {
  const protectIntermediate = isHintIntermediateProtectionActive();
  return findAllBoardMatches().filter(match => {
    // گام میانیِ راهنمای چندمرحله‌ای: واژه‌ی خزانه‌ی غیرهدف جمع‌آوری/شکسته نمی‌شود
    // تا کاشی‌های تخته برای گام(های) بعدی دست‌نخورده باقی بمانند. اگر واژه‌ی هدف
    // زودتر ساخته شود، استثناً همان هدف طبیعی پاداش می‌گیرد.
    if (protectIntermediate && !isTargetStageWord(match.word)) return false;
    // Daily Challenge: only the 3 target words count; bonus words never fire
    // cascades, piggy flights or combo rewards in the fair 12-move race.
    if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) {
      return isTargetStageWord(match.word) &&
        !state.foundTargets.has(match.word);
    }
    if (state.claimedWords.has(normalizeWord(match.word))) return false;
    return !state.scoredSignatures.has(matchSignature(match));
  });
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
  state.claimedWords.add(wordKey);

  state.scoredSignatures.add(matchSignature(match));

  const isTargetWord = state.targetWords.indexOf(match.word) !== -1;
  const isNewTarget = isTargetWord && !state.foundTargets.has(match.word);
  if (isNewTarget) {
    state.foundTargets.add(match.word);
    // واژه با لغزش واقعی پیدا شد ⇒ حروف راهنمای آن دیگر لازم نیستند
    if (state.revealedClues && typeof state.revealedClues === 'object') {
      delete state.revealedClues[wordKey];
    }
  }

  // کمبو و امتیاز اضافه‌ی زنجیره (ضریب آبشار روی کمبو سوار می‌شود)
  const combo = registerWordDiscovery();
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
  }

  addDiscoveredWordPill(displayWord(match.word), gained);

  return {
    gained,
    combo,
    isNewTarget,
    isTargetWord,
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
// واژه‌ی خزانه مکث کوتاه‌تر اما خوانا (۶۰۰ms) با پالس ease-out و درخشش
// زمردی-طلایی می‌گیرد تا بازیکن واژه را بخواند و بعد کاشی‌ها بشکنند.
// (زمان‌محورِ مطلق: ضرب‌آهنگ یک قراردادِ آزمون‌شده است و نباید با
//  گام زمانی انباشتی جایگزین شود؛ پرشِ فریم فقط انیمیشن را جلو می‌برد.)
function playMatchLock(cells, onDone, options) {
  const opts = options || {};
  const isBonus = !!opts.isBonus;
  const duration = isBonus ? BONUS_MATCH_LOCK_MS : MATCH_LOCK_MS;
  const items = lockMatchCells(cells, isBonus);
  pulseBoardCanvas(duration);
  wakeBoardLoop();

  const t0 = performance.now();
  function step(now) {
    try {
      const p = Math.min(1, (now - t0) / duration);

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

      if (p < 1) {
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

  requestAnimationFrame(step);
}

// ضربه ۲ — شکستن و محو شدن کاشی‌های واژه: بزرگ‌نمایی ۱.۱۴ برابر با
// درخشش طلایی، سپس متلاشی شدن به ترکش چوب و جرقه‌ی طلایی روی #fx-canvas
function shatterMatchedCells(cells, onDone) {
  const items = [];
  cells.forEach(cell => {
    const tile = state.grid[cell.r] && state.grid[cell.r][cell.c];
    if (!tile || items.some(item => item.tile === tile)) return;
    tile.matched = true;
    tile.locked = false;   // از این لحظه رویه‌ی طلاییِ شکستن نمایان می‌شود
    tile.bonusMatch = false;
    tile.bonusShimmer = 0;
    items.push({ cell, tile });
  });

  state.mode = 'POPPING';
  // شکستن کاشی‌ها به‌تنهایی راهنمای پولی را لغو نمی‌کند؛ تصمیم نگه‌داری/پاک‌سازی
  // بر اساس هدف/خزانه در playMatchSequence و بازمحاسبه‌ی رایگان در finishCascade است.
  lockBoardInput();
  wakeBoardLoop();

  if (!items.length) {
    if (onDone) onDone();
    return;
  }

  const t0 = performance.now();
  function step(now) {
    try {
      const p = Math.min(1, (now - t0) / SHATTER_MS);
      const scale = 1 + (SHATTER_SCALE - 1) * easeOutCubic(p);
      items.forEach(item => {
        item.tile.scale = scale;
        item.tile.flash = 0.45 + 0.55 * p;
      });
      wakeBoardLoop();

      if (p < 1) {
        requestAnimationFrame(step);
        return;
      }

      const L = getBoardLayout();
      items.forEach(item => {
        const center = boardToViewport(
          L.x + item.cell.c * L.pitch + L.tile / 2,
          L.y + item.cell.r * L.pitch + L.tile / 2
        );
        fxShards(center.x, center.y, L.tile * center.s);   // ترکش چوب
        fxSparks(center.x, center.y, 7, 0.62);             // جرقه‌ی طلایی
        if (state.grid[item.cell.r] && state.grid[item.cell.r][item.cell.c] === item.tile) {
          state.grid[item.cell.r][item.cell.c] = null;
        }
      });

      if (onDone) onDone();
    } catch (err) {
      console.error('[چرخ‌واژه] خطای شکستن کاشی‌ها؛ بازگردانی جریان:', err);
      ensureBoardFilled();
      finishCascade();
    }
  }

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

// یک موج آبشار: واژه‌ها یکی پس از دیگری ضربه‌ی ۱ و ۲ را می‌گیرند
// (بدون سقوط میان‌شان، تا تخته ثابت بماند) و در پایان موج، یک بار
// ضربه‌ی ۳ (سقوط و پر شدن) اجرا می‌شود.
function playMatchSequence(matches, depth) {
  const queue = matches.slice();
  const cleared = [];
  const clearedKeys = new Set();
  let index = 0;

  function playNext() {
    if (index >= queue.length) {
      if (!cleared.length) {
        finishCascade();
        return;
      }
      applyGravityAndRefill(null, { quiet: depth >= MAX_CASCADE_DEPTH });
      return;
    }

    const match = queue[index];
    const stack = index;
    index += 1;

    // واژه‌ای که واژه‌ی قبلی یکی از خانه‌هایش را برده، دیگر وجود ندارد
    if (!matchStillOnBoard(match)) {
      playNext();
      return;
    }

    const info = scoreMatch(match, depth);
    if (!info) {
      playNext();
      return;
    }

    if (!info.isTargetWord) info.piggyTicket = reservePiggyFlight(info);
    updateHUD();
    saveProgress();

    state.mode = 'POPPING';
    if (info.isTargetWord) {
      // حداقل یک واژه‌ی هدف پیدا شد ⇒ بازیکن به نتیجه‌ی راهنما رسید
      clearActiveHint();
    } else if (state.hint) {
      // شکستن/پر شدن مجدد واژه‌ی خزانه هرگز راهنما را لغو نمی‌کند؛ فقط بعد از
      // نشستن کامل تخته در finishCascade() رایگان از نو محاسبه می‌شود.
      state.hint.needsRecompute = true;
    }
    lockBoardInput();

    // ضربه ۱ — قفل و هاله روی کاشی‌ها. بنر متنیِ پایین تخته برای واژه‌های هدف
    // و خزانه حذف شده است؛ فقط واژه‌ی خزانه پیل شناورِ پرواز به قلک می‌گیرد.
    if (!info.isTargetWord && typeof showWordShowcase === 'function') {
      showWordShowcase(displayWord(match.word), info, match);
    }

    playMatchLock(match.cells, () => {
      // ضربه ۲ — متلاشی شدن کاشی‌ها + پرتاب گوی پاداش
      celebrateWord(match, {
        gained: info.gained,
        combo: info.combo,
        isNewTarget: info.isNewTarget,
        isTargetWord: info.isTargetWord,
        piggyGain: info.piggyGain,
        piggyTicket: info.piggyTicket,
        bonusPillActive: info.bonusPillActive,
        stack,
        shatter: true,
        cascade: depth,
        multiplier: Math.max(1, depth)
      });

      if (info.isNewTarget) SFX.targetChime(info.combo, 0);
      triggerHaptic(info.isNewTarget ? 'success' : 'light');   // واژه‌ی هدف یا واژه‌ی جایزه

      // ستایش واژه‌ی هدف: هر واژه‌ی معمای تازه (۳، ۴ و ۵+ حرفی) روبان می‌گیرد.
      // واژه‌ی خزانه هیچ متنی نمی‌گیرد و فقط زنجیره‌ی پیاپی را می‌شکند.
      if (info.isTargetWord) {
        if (info.isNewTarget && typeof showTargetPraise === 'function') {
          showTargetPraise(registerTargetWordSolved(match.word));
        }
      } else {
        registerNonTargetWord();
      }

      shatterMatchedCells(match.cells, () => {
        match.cells.forEach(cell => {
          const key = `${cell.r}.${cell.c}`;
          if (clearedKeys.has(key)) return;
          clearedKeys.add(key);
          cleared.push({ r: cell.r, c: cell.c });
        });
        playNext();
      });
    }, { isBonus: !info.isTargetWord });
  }

  playNext();
}

// یک چرخه‌ی اسکن: اسکن کامل تخته (همه‌ی ردیف‌ها و ستون‌ها)، و در صورت
// وجود واژه‌ی تازه، ضربه‌های ۱ تا ۳. پس از پر شدن کاشی‌های تازه، اسکن
// خودکار بعدی انجام نمی‌شود؛ لغزش آگاهانه‌ی بعدی بازیکن لازم است.
function runCascadeCycle(depth) {
  state.cascadeDepth = depth;

  // همه‌ی خانه‌های واژه‌های هدف پر شد ⇒ مرحله همان لحظه بسته می‌شود
  if (allTargetsFound()) {
    finishCascade();
    return;
  }

  const matches = collectNewMatches();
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
  const N = gridSize;
  for (let r = 0; r < N; r++) {
    if (!Array.isArray(state.grid[r])) state.grid[r] = [];
    for (let c = 0; c < N; c++) {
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

// تخته به حالت پایدار رسید: ورودی فوراً آزاد می‌شود
function finishCascade() {
  ensureBoardFilled();
  clearBonusTileFlags();
  state.cascadeDepth = 0;
  state.mode = 'IDLE';
  unlockBoardInput();
  try {
    updateHUD();
  } catch (err) {
    console.error('[چرخ‌واژه] به‌روزرسانی HUD ناموفق بود:', err);
  }
  try {
    saveProgress();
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
  // هر لغزش کل تخته (همه‌ی ردیف‌ها و ستون‌ها) اسکن می‌شود.
  try {
    runCascadeCycle(isChain ? 1 : 0);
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

function cloneCells(cells) {
  return cells.map(row => row.map(cell => ({
    letter: cell.letter,
    isTarget: cell.isTarget
  })));
}

// پر کردن قطعی هر خانه‌ی خالیِ ماتریس برنامه با حرف پرکننده‌ی تمیز
function fillEmptyPlannedCells(cells, N, rand, goalWords) {
  const context = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (cells[r][c] && cells[r][c].letter) context.push(cells[r][c].letter);
    }
  }
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (cells[r][c] && cells[r][c].letter) continue;
      const ch = pickCleanFillerLetter(rand, context, goalWords);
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
//   مراحل ۱–۱۵  ← ۱ لغزش (آغاز نرم)
//   مراحل ۱۶–۴۰ ← ۲ لغزش متناوب و غیر خنثی‌کننده (۴×۴)
//   مراحل ۴۱+   ← ۲ لغزش، و ۳ لغزش در قله‌های %۵==۰ (۵×۵)
// چالش روزانه همیشه مسیر تک‌لغزشی قطعی خودش را حفظ می‌کند.
function refillScrambleShiftCount() {
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return 1;
  const lv = state.level;
  if (lv <= 15) return 1;
  if (lv <= 40) return 2;
  return lv % 5 === 0 ? 3 : 2;
}

let lastRefillScrambleMoves = [];

// کاشت واژه‌های هدفِ باقی‌مانده روی خانه‌های تازه + وارون‌سازی لغزش‌های حل‌پذیر.
// نتیجه: هر واژه‌ی حل‌نشده با دنباله‌ی وارونِ همان لغزش‌ها ساخته می‌شود،
// روی تخته‌ی نشست‌شده هیچ واژه‌ی هدفی از پیش آماده نیست و بازیکن هرگز به بن‌بست
// نمی‌رسد.
function planSolvableRefill(baseCells, newSlots, quiet) {
  // Daily Challenge: deterministic refill stream seeded by date + move count,
  // so every player gets the exact same board after the same slides.
  const refillRand = (typeof dailyRefillRand === 'function') ? dailyRefillRand : Math.random;
  const N = gridSize;
  const cells = cloneCells(baseCells);
  const newKeys = new Set(newSlots.map(slot => `${slot.r}.${slot.c}`));
  const remaining = state.targetWords.filter(word => !state.foundTargets.has(word));
  const plantedKeys = new Set();
  const rowWords = new Map();      // شماره‌ی ردیف ← واژه‌های کاشته‌شده در آن
  const plantedByRow = new Map();  // شماره‌ی ردیف ← ستون‌های حروف کاشته‌شده (پیش از لغزش)

  // حروف کل تخته به‌جز یک خانه — زمینه‌ی شمارش برای سقف تکرار پرکننده‌ی تمیز
  const boardContextExcept = (excludeR, excludeC) => {
    const context = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (r === excludeR && c === excludeC) continue;
        if (cells[r][c].letter) context.push(cells[r][c].letter);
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
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (cells[r][c].letter) contextLetters.push(cells[r][c].letter);
      }
    }
    newSlots.forEach(slot => {
      if (cells[slot.r][slot.c].letter) return;
      const ch = pickCleanFillerLetter(refillRand, contextLetters, remaining);
      contextLetters.push(ch);
      cells[slot.r][slot.c] = { letter: ch, isTarget: false };
    });
    fillEmptyPlannedCells(cells, N, refillRand, remaining);
    if (N === 4) {
      enforceBoardLetterCap(cells, N, refillRand, state.targetWords, new Set(), newKeys);
    }

    // هیچ واژه‌ی تازه‌ای (هدف یا خزانه) روی تخته‌ی پر شده از پیش آماده نماند.
    // جست‌وجوی کوچک روی حروف پرکننده: برای هر خانه‌ی دخیل در واژه‌ی
    // ازپیش‌آماده، حرفی انتخاب می‌شود که شمار واژه‌های خودکار را کم کند و
    // سقف تکرار ۴×۴ را نشکند؛ این کار از باقی ماندن تصادفی واژه‌ی خزانه
    // (مثل «لبه»/«کار») پس از پر شدن جلوگیری می‌کند.
    const fillerPool = CLEAN_FILLER_POOL.slice();
    const capNeeds = N === 4 ? targetWordLetterNeeds(state.targetWords) : null;
    const withinLetterCap = (r, c, letter) => {
      if (N !== 4) return true;
      const cap = letterRepeatCap(letter, capNeeds);
      let count = 0;
      for (let rr = 0; rr < N; rr++) {
        for (let cc = 0; cc < N; cc++) {
          if (rr === r && cc === c) continue;
          if (cells[rr][cc] && cells[rr][cc].letter === letter) count += 1;
        }
      }
      return count < cap;
    };
    const countUnclaimedMatches = () => scanLetterMatrix(cellsToLetterMatrix(cells))
      .filter(match => !(state.claimedWords && state.claimedWords.has(normalizeWord(match.word))))
      .length;

    for (let attempt = 0; attempt < 32; attempt++) {
      const spots = new Map();
      scanLetterMatrix(cellsToLetterMatrix(cells)).forEach(match => {
        if (state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return;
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
  // چندموجی: هر بار حداکثر به تعداد ردیف‌های تخته واژه می‌کاریم تا هر واژه
  // ردیف مستقل خودش را داشته باشد؛ باقی واژه‌ها در پر شدن‌های بعدی می‌آیند.
  const plantList = remaining.slice(0, Math.min(remaining.length, N));
  plantList.forEach(word => {
    let best = null;

    for (let r = 0; r < N; r++) {
      const rowFree = !rowWords.has(r);
      for (let start = 0; start + word.length <= N; start++) {
        const positions = wordPositions('ROW', r, start, word.length);
        let score = rowFree ? 1000 : 0;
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
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (cells[r][c].letter) contextLetters.push(cells[r][c].letter);
    }
  }
  newSlots.forEach(slot => {
    if (cells[slot.r][slot.c].letter) return;
    const ch = pickCleanFillerLetter(refillRand, contextLetters, remaining);
    contextLetters.push(ch);
    cells[slot.r][slot.c] = {
      letter: ch,
      isTarget: false
    };
  });

  // ۲.۵) سقف تکرار حروف روی تخته‌ی ۴×۴: حتی پس از کاشت واژه‌های هدف، هیچ
  //      حرفی بیش از ۲ بار (مگر نیاز صریح واژه‌های هدف مرحله) روی ۱۶ خانه
  //      نمی‌نشیند. حروف کاشته‌شده‌ی همین برنامه محافظت می‌شوند و اولویت
  //      جایگزینی با خانه‌های تازه‌ی همین پرکردن است.
  if (N === 4) {
    enforceBoardLetterCap(cells, N, refillRand, state.targetWords, plantedKeys, newKeys);
  }

  // ۳) واژه‌ی کاشته‌شده باید با همان تشخیص‌دهنده‌ی بازی در ردیف خودش دیده شود
  //    (واژه‌ی بلندتر نباید آن را بپوشاند)؛ در صورت نیاز حروف پرکننده‌ی همان ردیف
  //    دوباره انداخته می‌شوند
  rowWords.forEach((words, r) => {
    for (let guard = 0; guard < 12; guard++) {
      if (words.every(word => rowHasDetectableWord(cells[r], word))) break;

      const fresh = [];
      const spare = [];
      for (let c = 0; c < N; c++) {
        if (plantedKeys.has(`${r}.${c}`)) continue;
        if (newKeys.has(`${r}.${c}`)) fresh.push(c);
        else spare.push(c);
      }
      const pool = fresh.length ? fresh : spare;
      if (!pool.length) break;

      const c = pool[Math.floor(refillRand() * pool.length)];
      cells[r][c] = {
        letter: pickCleanFillerLetter(refillRand, boardContextExcept(r, c), remaining),
        isTarget: false
      };
    }
  });

  // ۴) وارون‌سازی: واژه‌های کاشته‌شده با دنباله‌ای از لغزش‌های حلقوی متناوب
  //    (ردیف/ستون) پنهان می‌شوند و واژه‌ی هدفی از پیش آماده روی تخته نمی‌ماند.
  //    چونทุก لغزش وارون‌پذیر است، بازیکن با اعمال وارون آن‌ها به ترتیب معکوس
  //    همیشه می‌تواند تخته را حل کند.
  const solvedSnapshot = snapshotCells(cells);
  const plantSet = new Set(plantList);
  const allTargetSet = new Set(state.targetWords);
  const scrambleCount = refillScrambleShiftCount();

  // نگاشت مختصات یک خانه پس از اعمال دنباله‌ی لغزش‌ها
  const mapCoordThrough = (r, c, moves) => {
    for (const move of moves) {
      if (move.axis === 'ROW' && r === move.index) c = (c + move.steps) % N;
      else if (move.axis === 'COL' && c === move.index) r = (r + move.steps) % N;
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
      shiftCells(out, m.axis, m.index, (N - (m.steps % N)) % N);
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

  // دنباله‌ی لغزش‌های متناوب و غیر خنثی‌کننده: برای هر واژه‌ی کاشته‌شده `count`
  // لغزش (ردیف/ستون یکی‌درمیان) اعمال می‌شود تا هر واژه واقعاً چند حرکت از حل
  // فاصله بگیرد. ستون‌ها ترجیحاً از میان ستون‌هایی برگزیده می‌شوند که حروف
  // کاشته‌شده در آنجا نشسته‌اند؛ مجموع خالص لغزش‌های یک خط هرگز صفر نمی‌شود.
  const buildScrambleMoves = (count, rng) => {
    const moves = [];
    const plantedRows = Array.from(rowWords.keys());
    if (!plantedRows.length) return moves;
    const rounds = Math.max(1, plantedRows.length);
    let axis = rng() < 0.5 ? 'ROW' : 'COL';
    for (let round = 0; round < rounds; round++) {
      for (let i = 0; i < count; i++) {
        let index;
        if (axis === 'ROW') {
          index = plantedRows[(round + i) % plantedRows.length];
        } else {
          const cols = new Set();
          plantedKeys.forEach(key => {
            const parts = key.split('.');
            cols.add(mapCoordThrough(Number(parts[0]), Number(parts[1]), moves).c);
          });
          const colList = Array.from(cols);
          index = colList.length && rng() < 0.85
            ? colList[Math.floor(rng() * colList.length)]
            : Math.floor(rng() * N);
        }
        let steps = 1 + Math.floor(rng() * (N - 1));
        for (let guard = 0; guard < 8; guard++) {
          const net = moves.reduce((sum, m) =>
            (m.axis === axis && m.index === index) ? sum + m.steps : sum, 0) % N;
          const last = moves[moves.length - 1];
          const immediateRepeat = last && last.axis === axis && last.index === index;
          if (!immediateRepeat && (net + steps) % N !== 0) break;
          steps = 1 + Math.floor(rng() * (N - 1));
        }
        moves.push({ axis, index, steps });
        axis = axis === 'ROW' ? 'COL' : 'ROW';
      }
    }
    return moves;
  };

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
              letter: pickCleanFillerLetter(refillRand, boardContextExcept(pos.r, pos.c), remaining),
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

    if (N === 4) {
      enforceBoardLetterCap(cells, N, refillRand, state.targetWords, plantedKeysNow, newKeysNow);
    }

    const autoSolvedNewCells = () => {
      const spots = new Map();
      scanLetterMatrix(cellsToLetterMatrix(cells)).forEach(match => {
        // هر واژه‌ی معتبر (هدف یا خزانه، ۳ تا ۵ حرفی) که با دخالت خانه‌های
        // تازه از پیش آماده شده باشد، نباید بدون حرکت بازیکن روی تخته بماند.
        if (state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return;
        if (!match.cells.some(pos => newKeysNow.has(`${pos.r}.${pos.c}`))) return;
        match.cells.forEach(pos => {
          const key = `${pos.r}.${pos.c}`;
          if (newKeysNow.has(key) && !plantedKeysNow.has(key)) spots.set(key, pos);
        });
      });
      return Array.from(spots.values());
    };

    const countAutoSolved = () => {
      let count = 0;
      scanLetterMatrix(cellsToLetterMatrix(cells)).forEach(match => {
        if (state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return;
        if (match.cells.some(pos => {
          const key = `${pos.r}.${pos.c}`;
          return newKeysNow.has(key) && !plantedKeysNow.has(key);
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
    const capNeeds = N === 4 ? targetWordLetterNeeds(state.targetWords) : null;
    const withinLetterCap = (r, c, letter) => {
      if (N !== 4) return true;
      const cap = letterRepeatCap(letter, capNeeds);
      let count = 0;
      for (let rr = 0; rr < N; rr++) {
        for (let cc = 0; cc < N; cc++) {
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

  // مراحل ۱۶ به بعد: حداکثر ۱۲ نامزدِ ۲/۳ لغزشی؛ هر نامزد تنها وقتی پذیرفته
  // می‌شود که هیچ واژه‌ی هدفی از پیش ساخته نباشد و واژه‌های کاشته‌شده هنوز
  // با وارون لغزش‌ها قابل حل باشند.
  if (scrambleCount >= 2 && plantedKeys.size > 0) {
    for (let attempt = 0; attempt < 12; attempt++) {
      restoreCells(cells, solvedSnapshot);
      const moves = buildScrambleMoves(scrambleCount, refillRand);
      moves.forEach(m => shiftCells(cells, m.axis, m.index, m.steps));
      const plantedKeysNow = mapKeysThrough(plantedKeys, moves);
      const newKeysNow = mapKeysThrough(newKeys, moves);
      settleQuietBoard(plantedKeysNow, newKeysNow, () => keepsAllPlantedWords(moves));

      const hasAutoSolvedNewCells = scanLetterMatrix(cellsToLetterMatrix(cells)).some(match => {
        if (state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return false;
        return match.cells.some(pos => {
          const key = `${pos.r}.${pos.c}`;
          return newKeysNow.has(key) && !plantedKeysNow.has(key);
        });
      });
      const valid = preformedWords(cells, N, allTargetSet).size === 0 &&
        !hasAutoSolvedNewCells &&
        keepsAllPlantedWords(moves) && remainingLettersPresent();
      if (valid) {
        scrambleMoves = moves;
        settled = true;
        break;
      }
    }
  }

  // پشتیبان تمیز (همچنین مسیر مراحل ۱–۱۵ و چالش روزانه): همان تک‌لغزشیِ
  // آزموده‌شده تا پرشدن مجدد هرگز معلق نماند یا تخته‌ی ازپیش‌حل‌شده نسازد.
  if (!settled) {
    restoreCells(cells, solvedSnapshot);
    const rowShift = new Map();
    const legacyMoves = [];
    rowWords.forEach((words, r) => {
      let chosen = 0;

      for (let k = 1; k < N && !chosen; k++) {
        const test = cloneCells(cells);
        shiftCells(test, 'ROW', r, k);
        if (preformedWords(test, N, plantSet).size) continue;
        chosen = k;
      }
      if (!chosen) {
        for (let k = 1; k < N && !chosen; k++) {
          const test = cloneCells(cells);
          shiftCells(test, 'ROW', r, k);
          if (!preformedWords(test, N, new Set(words)).size) chosen = k;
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
      cols.forEach(c => plantedKeysNow.add(`${r}.${(c + k) % N}`));
    });
    const newKeysNow = mapKeysThrough(newKeys, legacyMoves);
    settleQuietBoard(plantedKeysNow, newKeysNow, () => keepsAllPlantedWords(legacyMoves));
    scrambleMoves = legacyMoves;
  }

  fillEmptyPlannedCells(cells, N, refillRand, remaining);
  lastRefillScrambleMoves = scrambleMoves;
  return cells;
}

// سقوط کاشی‌های بالایی به پایین، ورود کاشی‌های تازه از بالای لبه‌ی تخته
// و جهش میرای فرود — همه درون ضربه‌ی سومِ ۴۲۰ میلی‌ثانیه‌ای
function applyGravityAndRefill(onSettled, options) {
  const opts = options || {};
  const N = gridSize;
  const pitch = getBoardLayout().pitch;

  state.mode = 'FALLING';
  lockBoardInput();
  wakeBoardLoop();

  try {
    // ۱) فشرده‌سازی ستون‌ها: کاشی‌های بازمانده به خانه‌های خالی پایین می‌افتند و
    //    خانه‌های خالی بالای هر ستون «خانه‌های تازه» می‌شوند
    const baseCells = emptyCellMatrix(N);
    const newSlots = [];
    const survivors = [];
    const colDelay = c => (N - 1 - c) * REFILL_STAGGER_MS;   // راست‌به‌چپ

    for (let c = 0; c < N; c++) {
      let writeRow = N - 1;
      for (let r = N - 1; r >= 0; r--) {
        const tile = state.grid[r] && state.grid[r][c];
        if (!tile) continue;

        if (writeRow !== r) {
          state.grid[writeRow][c] = tile;
          state.grid[r][c] = null;
          tile.r = writeRow;
          tile.c = c;

          // مسیر سقوط، تأخیر ستونی و زمان متناسب با همان مسیر
          const dropRows = writeRow - r;
          tile.yOffset = -dropRows * pitch;
          tile.dropFrom = tile.yOffset;
          tile.dropDelay = colDelay(c);
          tile.dropDur = DROP_SURVIVOR_MS * (0.62 + 0.38 * (dropRows / N));
          tile.bounceAt = -1;
          tile.bounceAmp = 0;
          tile.scale = 1;
          tile.matched = false;
          tile.locked = false;
          tile.bonusMatch = false;
          tile.bonusShimmer = 0;
          tile.flash = 0;
        } else {
          tile.dropFrom = 0;
          tile.bounceAt = -1;
          tile.scale = 1;
          tile.locked = false;
          tile.bonusMatch = false;
          tile.bonusShimmer = 0;
        }

        baseCells[writeRow][c] = {
          letter: tile.letter,
          isTarget: tile.isTarget
        };
        survivors.push({ tile, r: writeRow, c });
        writeRow--;
      }
      for (let r = writeRow; r >= 0; r--) newSlots.push({ r, c });
    }

    // ۲) برنامه‌ریزی حروف: واژه‌های هدفِ باقی‌مانده روی خانه‌های تازه کاشته می‌شوند
    let planned;
    try {
      planned = planSolvableRefill(baseCells, newSlots, !!opts.quiet);
    } catch (err) {
      console.error('[چرخ‌واژه] برنامه‌ریزی پر شدن ناموفق بود؛ پر کردن ساده‌ی تخته:', err);
      planned = cloneCells(baseCells);
    }
    if (!Array.isArray(planned) || planned.length !== N) {
      planned = cloneCells(baseCells);
    }
    fillEmptyPlannedCells(planned, N, Math.random, []);
    const letters = cellsToLetterMatrix(planned);

    survivors.forEach(item => {
      const next = letters[item.r][item.c];
      if (item.tile.letter !== next) {
        item.tile.letter = next;
        item.tile.morph = 1;
      }
      item.tile.isTarget = !!(planned[item.r][item.c] && planned[item.r][item.c].isTarget);
    });

    // ۳) کاشی‌های تازه از بالای لبه‌ی بالایی تخته (y < 0) وارد می‌شوند
    newSlots.forEach(slot => {
      const tile = createTile(letters[slot.r][slot.c], slot.r, slot.c);
      tile.isTarget = !!(planned[slot.r][slot.c] && planned[slot.r][slot.c].isTarget);
      tile.yOffset = -(slot.r + 1) * pitch;
      tile.dropFrom = tile.yOffset;
      tile.dropDelay = DROP_NEW_DELAY_MS + colDelay(slot.c);
      tile.dropDur = DROP_NEW_MS;
      tile.bounceAt = -1;
      tile.bounceAmp = 0;
      state.grid[slot.r][slot.c] = tile;
    });

    // اطمینان: هیچ خانه‌ی خالی روی تخته نماند
    ensureBoardFilled();

    // ۴) فیزیک سقوط: زمان‌محور با شتاب ملایم جاذبه (p²) + جهش میرای فرود
    const pending = new Array(N).fill(0);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const tile = state.grid[r][c];
        if (tile && tile.dropFrom < 0) pending[c]++;
      }
    }

    const t0 = performance.now();

    // سقفِ صدای فرود در هر موج: در تخته‌ی ۵×۵ تا پنج ستون پشت سر هم می‌نشستند و
    // پنج صدای هم‌زمان (هر کدام سه نوسان‌ساز) روی گوشی ترک می‌شد. حداکثر سه
    // تیک در هر موج کافی است تا ریتم شنیده شود و بار صوتی نصف شود.
    let landTicksPlayed = 0;
    const MAX_LAND_TICKS_PER_WAVE = 3;

    function stepGravity(now) {
      try {
        const elapsed = now - t0;
        let moving = false;

        for (let r = 0; r < N; r++) {
          for (let c = 0; c < N; c++) {
            const tile = state.grid[r][c];
            if (!tile || !(tile.dropFrom < 0)) continue;

            // ستون هنوز در نوبت خودش است (تأخیر ظریف راست‌به‌چپ)
            if (elapsed < tile.dropDelay) {
              moving = true;
              continue;
            }

            // جهش میرای فرود (فنر خاموش‌شونده)
            if (tile.bounceAt >= 0) {
              const bp = (elapsed - tile.bounceAt) / DROP_BOUNCE_MS;
              if (bp >= 1) {
                tile.bounceAt = -1;
                tile.yOffset = 0;
                tile.dropFrom = 0;
              } else {
                tile.yOffset = -tile.bounceAmp * bounceCurve(bp);
                moving = true;
              }
              continue;
            }

            // سقوط با شتاب ملایم: p² حس جاذبه می‌دهد بدون پرش یک‌باره
            const p = Math.min(1, (elapsed - tile.dropDelay) / tile.dropDur);
            tile.yOffset = tile.dropFrom * (1 - p * p);

            if (p >= 1) {
              tile.yOffset = 0;
              tile.bounceAt = elapsed;
              tile.bounceAmp = Math.min(DROP_BOUNCE_PX, 1.2 + tile.dropDur * 0.01);
              if (--pending[c] === 0 && landTicksPlayed < MAX_LAND_TICKS_PER_WAVE) {
                landTicksPlayed++;
                SFX.landTick(N - 1 - c);   // ستون نشست
              }
            }
            moving = true;
          }
        }

        wakeBoardLoop();

        if (moving) {
          requestAnimationFrame(stepGravity);
        } else if (onSettled) {
          onSettled();
        } else {
          // پایان بدون واکنش زنجیره‌ای خودکار: کاشی‌های تازه که نشستند، اسکن
          // نمی‌شوند؛ واژه‌ی بعدی فقط با لغزش آگاهانه‌ی بعدی بازیکن ساخته می‌شود.
          finishCascade();
        }
      } catch (err) {
        console.error('[چرخ‌واژه] خطای سقوط کاشی‌ها؛ بازگردانی جریان:', err);
        ensureBoardFilled();
        finishCascade();
      }
    }

    requestAnimationFrame(stepGravity);
  } catch (err) {
    console.error('[چرخ‌واژه] خطای پر شدن تخته؛ بازگردانی جریان:', err);
    ensureBoardFilled();
    finishCascade();
  }
}


// اعمال جابجایی حلقوی (Wrap-around) روی ردیف یا ستون
let hintSlideCommitSeq = 0;
let lastHintSlideCommit = null;

function applyCyclicShift(axis, index, steps) {
  const modSteps = ((steps % gridSize) + gridSize) % gridSize;
  if (modSteps === 0) return;

  if (axis === 'ROW') {
    const oldRow = state.grid[index].slice();
    for (let c = 0; c < gridSize; c++) {
      const newCol = (c + modSteps) % gridSize;
      state.grid[index][newCol] = oldRow[c];
      state.grid[index][newCol].r = index;
      state.grid[index][newCol].c = newCol;
    }
  } else {
    const oldCol = [];
    for (let r = 0; r < gridSize; r++) oldCol.push(state.grid[r][index]);
    for (let r = 0; r < gridSize; r++) {
      const newRow = (r + modSteps) % gridSize;
      state.grid[newRow][index] = oldCol[r];
      state.grid[newRow][index].r = newRow;
      state.grid[newRow][index].c = index;
    }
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

// نخستین واژه‌ی هدفِ کشف‌نشده که هنوز جای خالی برای حرف راهنما دارد
function nextClueTargetWord() {
  const words = state.targetWords || [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (state.foundTargets.has(word)) continue;
    if (state.claimedWords && state.claimedWords.has(normalizeWord(word))) continue;
    const revealed = revealedClueIndices(word);
    if (revealed.length < Math.max(0, word.length - 1)) return word;
  }
  return null;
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

function triggerRevealWord() {
  // چالش شبانه: هیچ قدرت کمکی مجاز نیست (رقابت ۱۰۰٪ عادلانه)
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  // تخته در حال انیمیشن/قفل است ⇒ ضربه نادیده گرفته می‌شود
  if (state.mode !== 'IDLE' || state.inputLocked) return;

  // نخستین واژه‌ی هدفِ کشف‌نشده که هنوز حرف راهنمای بازنشده دارد
  const word = nextClueTargetWord();
  if (!word) {
    showToast('همه‌ی حروف راهنمای این مرحله باز شده‌اند', 'info');
    return;
  }

  const cost = revealWordCost();
  if (state.coins < cost) {
    showToast(`سکه کافی نیست! (${toPersianNum(cost)} سکه نیاز است)`, 'warn');
    return;
  }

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

  // کسر ۴۰ سکه از مسیر اقتصاد (موجودی + ذخیره‌ی بی‌درنگ)
  if (!spendEconomyCoins(cost)) {
    triggerHaptic('warning');
    showToast(`سکه کافی نیست! (${toPersianNum(cost)} سکه نیاز است)`, 'warn');
    return;
  }

  if (!state.revealedClues || typeof state.revealedClues !== 'object' || Array.isArray(state.revealedClues)) {
    state.revealedClues = {};
  }
  state.revealedClues[key] = already.concat(picks).sort((a, b) => a - b).slice(0, maxTotal);
  flushProgress();   // حروف راهنمای تازه و سکه‌ی کسرشده بی‌درنگ روی دیسک می‌نشینند

  // فقط خانه‌های تازه‌روشده‌ی همان واژه در سینی هدف روشن و جشن می‌شوند؛
  // تخته، امتیاز، foundTargets و جریان پیروزی دست‌نخورده می‌مانند.
  updateHUD();
  if (typeof playClueRevealVfx === 'function') {
    playClueRevealVfx(word, picks);
  } else {
    SFX.piggySparkle();
    triggerHaptic('medium');
  }
}

/* ── ۲. راهنمای هوشمند (۲۰ سکه) ────────────────────────────────────────
 *  جست‌وجوی کاملِ «یک محور، یک خط»: هر ردیف/ستون (index: ۰..N-۱) در هر دو
 *  جهت (dir: +۱ راست/پایین، −۱ چپ/بالا) و برای ۱ تا ⌊N/۲⌋ خانه.
 *  ⌊N/۲⌋ کافی است چون لغزش k خانه در جهت مثبت با لغزش N−k در جهت منفی
 *  دقیقاً همان تخته را می‌سازد؛ پس هیچ حالتِ ممکنی از قلم نمی‌افتد.
 *
 *  رتبه‌بندی سخت‌گیرانه بر اساس ارزش بازی (نه ترتیب پیمایش):
 *    ۱) کامل‌شدن یک واژه‌ی هدفِ باقی‌مانده در همان یک حرکت
 *    ۲) بیشترشدن هم‌نشینی حروف یک واژه‌ی هدف نسبت به تخته‌ی فعلی
 *    ۳) ساختن یک واژه‌ی جایزه‌ی تازه (فقط اگر هیچ حرکتِ هدف‌محوری نباشد)
 *    ۴) بن‌بست: هیچ حرکتی سود ندارد ⇒ هزینه بازگردانده و بازچینی رایگان
 *  در تساویِ اولویت، حرکتی که عیناً پشت‌سرهم تکرار نمی‌شود مقدم است و پس از
 *  آن حرکتِ کم‌گام‌تر. (چون ⌊N/۲⌋ گام کافی است، «کم‌گام‌تر» همیشه یعنی
 *  «ساده‌تر برای بازیکن».)
 * ────────────────────────────────────────────────────────────────────── */
const HINT_COST = 20;

// آخرین حرکتِ راهنما: تکرارِ عین همان حرکت پشت‌سرهم کم‌ارزش می‌شود
// (level/nonce هم ثبت می‌شوند تا حافظه به مرحله‌ی بعد سرایت نکند)
let lastHintMove = null;

// حروف تخته به‌صورت ماتریس خام (همان چیزی که اسکنر بازی می‌خواند)
function boardLetterMatrix() {
  const matrix = [];
  for (let r = 0; r < gridSize; r++) {
    const row = [];
    for (let c = 0; c < gridSize; c++) {
      const tile = state.grid[r] && state.grid[r][c];
      row.push(tile ? tile.letter : '');
    }
    matrix.push(row);
  }
  return matrix;
}

// لغزش حلقویِ یک ردیف/ستون روی یک ماتریس موقت (بدون دست‌زدن به state.grid)
function shiftLetterMatrix(base, axis, index, dir, steps) {
  const N = base.length;
  const out = base.map(row => row.slice());
  const k = (((dir * steps) % N) + N) % N;
  if (!k) return out;

  if (axis === 'ROW') {
    const old = base[index].slice();
    for (let c = 0; c < N; c++) out[index][(c + k) % N] = old[c];
  } else {
    for (let r = 0; r < N; r++) out[(r + k) % N][index] = base[r][index];
  }
  return out;
}

// هم‌نشینی حروف یک واژه‌ی هدف در بهترین جای‌گیریِ پیوسته‌ی تخته:
// hits = تعداد حروفِ منطبق، run = بلندترین زنجیره‌ی پیوسته.
// ردیف‌ها راست‌به‌چپ خوانده می‌شوند و ستون‌ها بالا‌به‌پایین — دقیقاً مثل اسکنر.
function bestTargetAlignment(matrix, word) {
  const N = matrix.length;
  const len = word.length;
  const result = { hits: 0, run: 0 };
  if (!N || len > N) return result;

  const consider = line => {
    for (let start = 0; start + len <= line.length; start++) {
      let hits = 0;
      let run = 0;
      let best = 0;
      for (let k = 0; k < len; k++) {
        if (line[start + k] === word[k]) {
          hits++;
          run++;
          if (run > best) best = run;
        } else {
          run = 0;
        }
      }
      if (hits > result.hits) result.hits = hits;
      if (best > result.run) result.run = best;
    }
  };

  for (let r = 0; r < N; r++) consider(matrix[r].slice().reverse());
  for (let c = 0; c < N; c++) {
    const line = [];
    for (let r = 0; r < N; r++) line.push(matrix[r][c]);
    consider(line);
  }
  return result;
}

// ارزش یک لغزشِ نامزد: نخست واژه‌ی هدف، بعد پیشرفتِ هدف، بعد واژه‌ی جایزه
function rateHintShift(baseWords, unsolved, baseAlign, matrix) {
  const matches = scanLetterMatrix(matrix);
  const fresh = matches.filter(match => !baseWords.has(normalizeWord(match.word)));

  // اولویت ۱ — همان یک حرکت، یک واژه‌ی هدفِ باقی‌مانده را کامل می‌کند
  const solved = fresh.filter(match => unsolved.indexOf(match.word) !== -1);
  if (solved.length) {
    const best = solved.reduce((a, b) => (b.length > a.length ? b : a), solved[0]);
    return { tier: 3, value: solved.length * 100 + best.length, word: best.word, cells: best.cells };
  }

  // اولویت ۲ — هم‌نشینی واژه‌ی هدف بیشتر می‌شود: هم تعداد حروفِ جور‌شده و هم
  // طول زنجیره‌ی پیوسته‌ی درست پیشرفت‌اند (حتی اگر فقط زنجیره بلندتر شده باشد)
  let gainedHits = 0;
  let gainedRun = 0;
  let improved = 0;
  let beforeHitsTotal = 0;
  let beforeRunTotal = 0;
  let afterHitsTotal = 0;
  let afterRunTotal = 0;
  unsolved.forEach(word => {
    const before = baseAlign.get(word) || { hits: 0, run: 0 };
    const after = bestTargetAlignment(matrix, word);
    beforeHitsTotal += before.hits;
    beforeRunTotal += before.run;
    afterHitsTotal += after.hits;
    afterRunTotal += after.run;
    const dHits = after.hits - before.hits;
    const dRun = after.run - before.run;
    if (dHits > 0 || dRun > 0) {
      improved++;
      gainedHits += Math.max(0, dHits);
      gainedRun += Math.max(0, dRun);
    }
  });
  if (gainedHits > 0 || gainedRun > 0) {
    return { tier: 2, value: gainedHits * 100 + gainedRun * 10 + improved, word: '', cells: [] };
  }

  // اولویت ۳ — واژه‌ی جایزه‌ی تازه (تنها وقتی هیچ حرکتِ هدف‌محوری نیست)
  const bonus = fresh.filter(match =>
    !isTargetStageWord(match.word) &&
    !state.claimedWords.has(normalizeWord(match.word)));
  if (bonus.length) {
    const best = bonus.reduce((a, b) => (b.length > a.length ? b : a), bonus[0]);
    return { tier: 1, value: bonus.length * 100 + best.length, word: best.word, cells: best.cells };
  }

  // آخرین چاره — هیچ حل تک‌حرکتی و هیچ پیشرفت هم‌نشینیِ آشکاری نیست، ولی
  // واژه‌ی هدفِ حل‌نشده هست: به‌جای اعلام بن‌بستِ کاذب، لغزشی برگردد که
  // هم‌نشینی هدف را بیشترین (کمترین افت) تغییر می‌دهد
  if (unsolved.length) {
    const netHits = afterHitsTotal - beforeHitsTotal;
    const netRun = afterRunTotal - beforeRunTotal;
    return { tier: 1, value: -1000 + netHits * 100 + netRun * 10, word: '', cells: [] };
  }

  return { tier: 0, value: 0, word: '', cells: [] };
}

// حافظه‌ی ضدتکرار فقط تا وقتی همان مرحله/همان چیدمان روی تخته است معتبر می‌ماند
function hintMemoryIsLive() {
  return !!lastHintMove &&
    lastHintMove.level === state.level &&
    lastHintMove.nonce === state.boardNonce;
}

// بهترین لغزش یک‌محوری روی تخته‌ی فعلی (null ⇒ بن‌بست کامل)
function findBestHintMove() {
  const N = gridSize;
  if (!N || !state.grid || !state.grid.length) return null;

  const base = boardLetterMatrix();
  const baseWords = new Set(scanLetterMatrix(base).map(match => normalizeWord(match.word)));
  const unsolved = state.targetWords.filter(word => !state.foundTargets.has(word));
  const baseAlign = new Map();
  unsolved.forEach(word => baseAlign.set(word, bestTargetAlignment(base, word)));

  const maxSteps = Math.max(1, Math.floor(N / 2));
  const memoryLive = hintMemoryIsLive();
  const candidates = [];

  ['ROW', 'COL'].forEach(axis => {
    for (let index = 0; index < N; index++) {
      for (const dir of [1, -1]) {
        for (let steps = 1; steps <= maxSteps; steps++) {
          const matrix = shiftLetterMatrix(base, axis, index, dir, steps);
          const rated = rateHintShift(baseWords, unsolved, baseAlign, matrix);
          if (!rated.tier) continue;
          const repeated = memoryLive &&
            lastHintMove.axis === axis &&
            lastHintMove.index === index &&
            lastHintMove.dir === dir;
          // برای لغزش ۲گامی (مثل ±۲ روی ۴×۴ که مقصد یکسانی دارد) جهتی ارجح است
          // که حالت میانیِ پس از گام اول واژه‌ی خزانه‌ی تازه‌ای نسازد؛ اگر هر دو
          // جهت خزانه داشتند، ترتیب معمول حفظ می‌شود (Rule #1 محافظت می‌کند).
          const intermediateBonus = steps === 2
            ? countHintIntermediateBonuses(shiftLetterMatrix(base, axis, index, dir, 1))
            : 0;
          candidates.push({
            axis,
            index,
            dir,
            steps,
            shift: dir * steps,
            tier: rated.tier,
            value: rated.value,
            repeated,
            intermediateBonus,
            word: rated.word,
            cells: rated.cells
          });
        }
      }
    }
  });

  if (!candidates.length) return null;

  candidates.sort((a, b) =>
    b.tier - a.tier ||                 // ارزش بازی
    (a.repeated ? 1 : 0) - (b.repeated ? 1 : 0) ||   // تکرار پشت‌سرهم، تا جایگزین هست
    b.value - a.value ||               // کیفیت همان اولویت
    (a.intermediateBonus || 0) - (b.intermediateBonus || 0) || // گام میانی تمیزتر برای ۲گامی
    a.steps - b.steps ||               // کم‌گام‌تر
    a.index - b.index                  // قطعیتِ پایدار
  );

  const best = candidates[0];
  return {
    axis: best.axis,
    index: best.index,
    dir: best.dir,
    steps: best.steps,
    shift: best.shift,
    tier: best.tier,
    word: best.word,
    cells: best.cells
  };
}

// شمارش واژه‌های خزانه‌ی تازه‌ی قابل پاداش در یک ماتریس (بدون واژه‌های هدف/Claim‌شده)
function countHintIntermediateBonuses(matrix) {
  return scanLetterMatrix(matrix).reduce((count, match) => {
    if (isTargetStageWord(match.word)) return count;
    if (state.claimedWords && state.claimedWords.has(normalizeWord(match.word))) return count;
    if (state.scoredSignatures && state.scoredSignatures.has(matchSignature(match))) return count;
    return count + 1;
  }, 0);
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
    if (hint.protectIntermediate && activeHintRemainingSteps(hint) > 0) return 'intermediate';
    return activeHintRemainingSteps(hint) === 0 && hint.finalStepPending ? 'final' : 'off-hint';
  }

  const leftBefore = activeHintRemainingSteps(hint);
  const sameLine = hint.axis === axis && hint.index === index;
  const sameDir = Math.sign(signedSteps) === activeHintDirection(hint);

  if (sameLine && sameDir) {
    const consumed = Math.min(Math.max(1, leftBefore), Math.max(1, Math.abs(Math.round(signedSteps))));
    const left = Math.max(0, leftBefore - consumed);
    setActiveHintRemaining(hint, left);
    if (commitId != null) hint._consumedCommitId = commitId;

    if (left > 0) {
      // گام دقیق میانی: بنر («۱ بار»)، هایلایت و فلش فعال می‌مانند و خزانه سکوت می‌کند
      hint.protectIntermediate = true;
      hint.finalStepPending = false;
      hint.needsRecompute = false;
      if (typeof refreshHintBanner === 'function') refreshHintBanner();
      wakeBoardLoop();
      return 'intermediate';
    }

    // گام نهایی: اسکن عادی کامل اجرا می‌شود (collectNewMatches دیگر محدود نیست)
    hint.protectIntermediate = false;
    hint.finalStepPending = true;
    hint.needsRecompute = false;
    if (typeof refreshHintBanner === 'function') refreshHintBanner();
    wakeBoardLoop();
    return 'final';
  }

  // حرکت خارج از راهنما: هرگز لغوش نکن؛ در finishCascade رایگان بازمحاسبه می‌شود
  hint.protectIntermediate = false;
  hint.finalStepPending = false;
  hint.needsRecompute = true;
  if (commitId != null) hint._consumedCommitId = commitId;
  if (typeof refreshHintBanner === 'function') refreshHintBanner();
  wakeBoardLoop();
  return 'off-hint';
}

// پس از آرام‌شدن کامل تخته (پس از شکستن/پر شدن یا بدون آبشار): اگر راهنما هنوز
// فعال است اما مسیرش توسط حرکت خارج از مسیر/خزانه یا گام آخرِ بدون هدف کهنه شده
// باشد، رایگان و بدون کسر سکه از روی تخته‌ی جدید محاسبه می‌شود.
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

  let move = findBestHintMove();
  if (!move) {
    const hasUnsolved = (state.targetWords || []).some(word => !state.foundTargets.has(word));
    if (hasUnsolved) {
      replantRemainingTargets();
      move = findBestHintMove();
    }
  }

  if (move) {
    setActiveHint(move);   // رایگان — هیچ سکه‌ای کم نمی‌شود
  } else {
    clearActiveHint();
  }
}

// راهنمای فعال را روی تخته می‌نشاند و حافظه‌ی ضدتکرار را تازه می‌کند
function setActiveHint(move) {
  if (!move) return;
  state.hint = {
    axis: move.axis,
    index: move.index,
    dir: move.dir,
    steps: move.steps,
    remaining: move.steps,
    remainingSteps: move.steps,
    shift: move.shift,
    word: move.word || '',
    cells: move.cells || [],
    protectIntermediate: false,
    finalStepPending: false,
    needsRecompute: false,
    pulseAt: 0,
    createdAt: performance.now()
  };
  lastHintMove = {
    axis: move.axis,
    index: move.index,
    dir: move.dir,
    steps: move.steps,
    level: state.level,
    nonce: state.boardNonce
  };
  if (typeof refreshHintBanner === 'function') refreshHintBanner();
  wakeBoardLoop();   // قاب رونیک و شِوِرون‌های لغزان باید از همین فریم دیده شوند
}

// پاک‌کردن یک‌جای راهنما (بنر هم همان لحظه خاموش می‌شود)
function clearActiveHint() {
  if (!state.hint) return;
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

function triggerHint() {
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  if (state.mode !== 'IDLE') return;

  // راهنمای فعال از قبل پولش داده شده است: حتی اگر موجودی سکه زیر ۲۰ هم رفته
  // باشد، هیچ هزینه‌ای دوباره کم نمی‌شود و همان راهنما فعال می‌ماند.
  if (state.hint) {
    emphasizeActiveHint();
    return;
  }

  if (state.coins < HINT_COST) {
    triggerHaptic('warning');
    showToast('سکه کافی نیست! (۲۰ سکه نیاز است)', 'warn');
    return;
  }

  let move = findBestHintMove();
  let freeRescue = false;

  if (!move) {
    // اولویت ۴ — بن‌بست کامل: هیچ لغزشی سود ندارد. هزینه‌ای گرفته نمی‌شود و
    // واژه‌های هدفِ باقی‌مانده (هر کدام یک لغزش تا حل) رایگان بازکاشته می‌شوند.
    replantRemainingTargets();
    freeRescue = true;
    move = findBestHintMove();

    if (!move) {
      showToast('هیچ حرکتی پیدا نشد؛ تخته بازچینی شد', 'info');
      return;
    }
  }

  if (freeRescue) {
    showToast('صفحه قفل شده بود؛ بازچینی رایگان انجام شد', 'info');
  } else {
    state.coins -= HINT_COST;
    sound.playCoin();
    triggerHaptic('medium');   // استفاده از قدرت کمکی
    updateHUD();
    flushProgress();
  }

  setActiveHint(move);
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
    return true;
  }
  return false;
}

function shuffleMatrixSignature(matrix) {
  return matrix.map(row => row.join('')).join('|');
}

function buildSmartShufflePlacements(word, N, movableSet) {
  const L = word.length;
  const placements = [];
  const axes = ['ROW', 'COL'];
  const shifts = [1, -1, 2, -2];

  for (let a = 0; a < axes.length; a++) {
    const axis = axes[a];
    for (let line = 0; line < N; line++) {
      for (let start = 0; start + L <= N; start++) {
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
          const finalCell = axis === 'ROW'
            ? { r: last.r + shift, c: last.c }
            : { r: last.r, c: last.c + shift };
          if (finalCell.r < 0 || finalCell.r >= N || finalCell.c < 0 || finalCell.c >= N) continue;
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
  const N = gridSize;
  const beforeMatrix = boardLetterMatrix();
  const movableCells = [];
  const movableLetters = [];

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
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
    if (word.length < 3 || word.length > N) return;
    if (!canFormWordFromLetters(word, letterCounts)) return;
    unsolvedWords.push(word);
  });
  shuffleInPlace(unsolvedWords, shuffleRandomRng);

  const candidateLists = [];
  unsolvedWords.forEach(word => {
    const placements = buildSmartShufflePlacements(word, N, movableSet);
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
  const N = gridSize;
  const beforeGrid = state.grid;
  const movableCells = [];
  const tilesByLetter = new Map();

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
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

// ۳. چینش مجدد هوشمند (۱۵ سکه): فقط همان حروف موجود تخته جابه‌جا می‌شوند
function triggerShuffle() {
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return;
  if (state.mode !== 'IDLE') return;
  if (state.coins < SHUFFLE_COST) {
    triggerHaptic('warning');
    showToast('سکه کافی نیست! (۱۵ سکه نیاز است)', 'warn');
    return;
  }

  const plan = planSmartShuffle();
  if (!plan || !applyShuffleMatrix(plan.matrix)) {
    showToast('چینش تازه‌ای ممکن نیست', 'info');
    return;
  }

  state.coins -= SHUFFLE_COST;
  clearActiveHint();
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
  const cells = [];
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      if (!state.grid[r] || !state.grid[r][c]) continue;
      const x = L.x + c * L.pitch + L.tile / 2;
      const y = L.y + r * L.pitch + L.tile / 2;
      cells.push({ r, c, x, y, size: L.tile, distance: Math.hypot(x - cx, y - cy), triggered: false });
    }
  }
  cells.sort((a, b) => a.r + a.c - b.r - b.c || b.c - a.c);
  const reach = Math.max(1, ...cells.map(cell => cell.distance));

  // گام دومینوی قطری: هر قطر یک «گام» است، نه هر کاشی. برای ۳×۳ تا ۵×۵
  // یعنی ۵ تا ۹ گام با فاصله‌ی ۱۶۵ تا ۱۹۵ms؛ زنجیره آشکارا روی شبکه راه
  // می‌رود و هر کاشی ۱۲۰ms پیش از ترکیدن، تورم سفید-طلایی می‌گیرد.
  // توالیِ ریزِ درون‌قطری در بودجه حساب می‌شود تا ۵×۵ هم در ۱۸۵۰ms بماند.
  const diagonals = Math.max(1, gridSize * 2 - 1);
  const intraStep = 12;
  const intraBudget = (gridSize - 1) * intraStep;
  const diagStep = Math.min(
    BOARD_DIAG_STEP_MAX_MS,
    Math.max(BOARD_DIAG_STEP_MIN_MS,
      Math.floor((BOARD_WAVE_END_MS - BOARD_WAVE_START_MS - intraBudget) / Math.max(1, diagonals - 1)))
  );

  // گام شلیک سطری: ۳۸۰ تا ۴۴۰ms بین سطرها
  const rowStep = Math.min(
    BOARD_ROW_STEP_MAX_MS,
    Math.max(BOARD_ROW_STEP_MIN_MS,
      Math.floor((BOARD_WAVE_END_MS - BOARD_WAVE_START_MS) / Math.max(1, gridSize - 1)))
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
        (cell.r + cell.c) / Math.max(1, 2 * (gridSize - 1)) * BOARD_SWIRL_STAGGER_MS;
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
    for (let r = 0; r < gridSize; r++) {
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
