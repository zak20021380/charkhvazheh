/* ============================================================================
 *  js/board-engine.js — dictionary, scan, shatter, gravity, hints, bomb
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: dictionary buckets + display spelling · RTL/vertical line scan ·
 *  match signatures & claimed-word dedup · combo scoring · shatter + gravity +
 *  cascade (`resolveBoardScan`) · solvable refill planner · bomb/hint/shuffle.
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
 ********************************************************************/
function findWordsInLine(lineCells) {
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
        matches.push({ word: candidate, cells: subset, length: len });
      }
    }
  }
  return matches;
}

// اسکن هر ردیف (راست→چپ) و هر ستون (بالا→پایین)
function scanLetterMatrix(letterMatrix) {
  const N = letterMatrix.length;
  const foundWords = [];

  for (let r = 0; r < N; r++) {
    const rowCells = [];
    for (let c = N - 1; c >= 0; c--) {
      rowCells.push({ r, c, letter: letterMatrix[r][c] });
    }
    foundWords.push(...findWordsInLine(rowCells));
  }

  for (let c = 0; c < N; c++) {
    const colCells = [];
    for (let r = 0; r < N; r++) {
      colCells.push({ r, c, letter: letterMatrix[r][c] });
    }
    foundWords.push(...findWordsInLine(colCells));
  }

  return foundWords;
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


// ۷.۳ — شکستن کاشی‌ها، سقوط گرانشی، پر شدن از بالا و آبشار زنجیره‌ای
//        (Candy Crush Cascade). چرخه‌ی کامل:
//        اسکن ← امتیازدهی ← شکستن کاشی‌های واژه ← سقوط و پر شدن ← اسکن دوباره
const MAX_CASCADE_DEPTH = 6;   // سقف ایمنی چرخه‌های آبشار (هرگز حلقه‌ی بی‌پایان نمی‌شود)
const SHATTER_MS = 110;        // درخشش طلایی + بزرگ‌نمایی پیش از متلاشی شدن
const SHATTER_SCALE = 1.14;    // بیشینه‌ی بزرگ‌نمایی کاشی در لحظه‌ی شکستن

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

// واژه‌های تازه‌ی روی تخته که هنوز پاداش نگرفته‌اند
// قفل یکتایی مرحله‌ای: واژه‌ی تکراری حتی در جایگاه تازه هم نادیده گرفته می‌شود
function collectNewMatches() {
  return findAllBoardMatches().filter(match => {
    if (state.claimedWords.has(normalizeWord(match.word))) return false;
    return !state.scoredSignatures.has(matchSignature(match));
  });
}

// امتیازدهی، قلک، کمبو و جشن بصری واژه‌های تازه؛ خانه‌های یکتای واژه‌ها برمی‌گردند
function scoreMatches(matches, cascadeDepth) {
  let targetChimeIndex = 0;
  let celebrateIndex = 0;
  const cells = [];
  const seen = new Set();
  const cascadeMult = Math.max(1, cascadeDepth);   // ضریب پله‌ای آبشار

  matches.forEach(match => {
    // ── قفل یکتایی مرحله (کلید: رشته‌ی نرمال‌شده، هرگز مختصات خانه) ──
    // واژه‌ی تکراری کاملاً نادیده گرفته می‌شود: نه شکستن، نه امتیاز،
    // نه قلک، نه کمبو و نه پیل تازه.
    const wordKey = normalizeWord(match.word);
    if (state.claimedWords.has(wordKey)) return;
    state.claimedWords.add(wordKey);

    state.scoredSignatures.add(matchSignature(match));

    const isTargetWord = state.targetWords.indexOf(match.word) !== -1;
    const isNewTarget = isTargetWord && !state.foundTargets.has(match.word);
    if (isNewTarget) {
      state.foundTargets.add(match.word);
    }

    // کمبو و امتیاز اضافه‌ی زنجیره (ضریب آبشار روی کمبو سوار می‌شود)
    const combo = registerWordDiscovery();
    const comboBonus = combo >= 2 ? COMBO_STEP_BONUS * (combo - 1) : 0;

    const base = match.length >= 5 ? 260 : match.length === 4 ? 160 : 90;
    const gained = Math.round(base * (isNewTarget ? 1.6 : 1) * Math.max(1, combo) * cascadeMult) + comboBonus;

    state.levelScore += gained;
    state.levelWords += 1;
    if (match.length >= 4) state.levelLongWords += 1;

    // Only bonus words fill the bank; a full bank waits for a manual claim.
    if (!isTargetWord) storePiggyBonusWord();

    addDiscoveredWordPill(displayWord(match.word), gained);

    // جشن لایه‌ی Juice روی بوم غیرمسدودکننده
    celebrateWord(match, {
      gained,
      combo,
      isNewTarget,
      stack: celebrateIndex++,
      shatter: true,
      cascade: cascadeDepth,
      multiplier: cascadeMult
    });
    if (isNewTarget) {
      SFX.targetChime(combo, targetChimeIndex * 0.14);
      targetChimeIndex++;
    }

    match.cells.forEach(cell => {
      const key = `${cell.r}.${cell.c}`;
      if (seen.has(key)) return;
      seen.add(key);
      cells.push({ r: cell.r, c: cell.c });
    });
  });

  return cells;
}

// شکستن و محو شدن کاشی‌های واژه: بزرگ‌نمایی ۱.۱۴ برابر با درخشش طلایی،
// سپس متلاشی شدن به ذرات عاجی/طلایی روی #fx-canvas و خالی شدن خانه‌ها
function shatterMatchedCells(cells, onDone) {
  const items = [];
  cells.forEach(cell => {
    const tile = state.grid[cell.r] && state.grid[cell.r][cell.c];
    if (!tile || items.some(item => item.tile === tile)) return;
    tile.matched = true;
    tile.flash = 1;
    tile.scale = 1;
    items.push({ cell, tile });
  });

  state.mode = 'POPPING';
  state.hint = null;
  lockBoardInput();

  const t0 = performance.now();
  function step(now) {
    const p = Math.min(1, (now - t0) / SHATTER_MS);
    const scale = 1 + (SHATTER_SCALE - 1) * easeOutCubic(p);
    items.forEach(item => {
      item.tile.scale = scale;
      item.tile.flash = 1 - 0.3 * p;
    });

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
      fxShards(center.x, center.y, L.tile * center.s);
      if (state.grid[item.cell.r][item.cell.c] === item.tile) {
        state.grid[item.cell.r][item.cell.c] = null;
      }
    });

    if (onDone) onDone();
  }

  requestAnimationFrame(step);
}

// اعلان واکنش زنجیره‌ای خودکار پس از سقوط کاشی‌ها
function announceCascade(depth) {
  const L = getBoardLayout();
  const top = boardToViewport(L.W / 2, L.y + L.tile * 0.5);
  fxCallout(top.x, top.y, [{
    text: depth > 1 ? `آبشار! ×${toPersianNum(depth)}` : 'آبشار کلمات!',
    size: Math.max(22, Math.round(L.tile * 0.5)),
    color: '#ffe9a3',
    glow: 'rgba(245, 185, 66, 0.95)'
  }], 1300);
  SFX.chainChime(depth);
  fxBoardShake(2 + Math.min(depth, 3), 170);
}

// یک چرخه‌ی آبشار: اسکن تخته، و در صورت وجود واژه‌ی تازه، شکستن + سقوط + پر شدن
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

  const cells = scoreMatches(matches, depth);
  updateHUD();
  saveProgress();

  shatterMatchedCells(cells, () => {
    applyGravityAndRefill(null, { quiet: depth >= MAX_CASCADE_DEPTH });
  });
}

// تخته به حالت پایدار رسید: ورودی فوراً آزاد می‌شود
function finishCascade() {
  state.cascadeDepth = 0;
  state.mode = 'IDLE';
  unlockBoardInput();
  updateHUD();
  saveProgress();
  checkLevelCompletion();
}

function resolveBoardScan(isChain = false) {
  runCascadeCycle(isChain ? 1 : 0);
}


// ۷.۴ — سقوط گرانشی، پر شدن از بالا و تضمین حل‌پذیری پس از هر شکستن
const REFILL_STAGGER_MS = 25;   // تأخیر هر ستون (راست‌به‌چپ)
const FALL_TIME_MS = 175;       // زمان سقوط بلندترین مسیر ممکن
const BOUNCE_MS = 125;          // زمان جهش میرای فرود
const BOUNCE_MAX_PX = 4;        // بیشینه‌ی جهش فرود (~۴ پیکسل)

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

// آیا واژه با همان منطق تشخیص بازی (همه‌ی زیررشته‌های معتبر، راست‌به‌چپ)
// در این ردیف دیده می‌شود؟
function rowHasDetectableWord(rowCells, word) {
  const lineCells = [];
  for (let c = rowCells.length - 1; c >= 0; c--) {
    lineCells.push({ r: 0, c, letter: rowCells[c].letter });
  }
  return findWordsInLine(lineCells).some(match => match.word === word);
}

// کاشت واژه‌های هدفِ باقی‌مانده روی خانه‌های تازه + وارون‌سازی یک‌لغزشی.
// نتیجه: هر واژه‌ی حل‌نشده دقیقاً با یک لغزش حلقوی (۱ تا ۳ حرکت مجاز) ساخته می‌شود،
// پس بازیکن هرگز به بن‌بست نمی‌رسد.
function planSolvableRefill(baseCells, newSlots, quiet) {
  const N = gridSize;
  const cells = cloneCells(baseCells);
  const newKeys = new Set(newSlots.map(slot => `${slot.r}.${slot.c}`));
  const remaining = state.targetWords.filter(word => !state.foundTargets.has(word));
  const plantedKeys = new Set();
  const rowWords = new Map();      // شماره‌ی ردیف ← واژه‌های کاشته‌شده در آن
  const plantedByRow = new Map();  // شماره‌ی ردیف ← ستون‌های حروف کاشته‌شده (پیش از لغزش)

  // ۱) کاشت: ترجیحاً در ردیفِ آزاد و روی خانه‌های تازه (کمترین دستکاری کاشی‌های بازمانده)
  const plantList = remaining.slice();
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

  // ۲) پر کردن خانه‌های تازه‌ی باقی‌مانده با حروف طبیعی فارسی
  const contextLetters = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (cells[r][c].letter) contextLetters.push(cells[r][c].letter);
    }
  }
  newSlots.forEach(slot => {
    if (cells[slot.r][slot.c].letter) return;
    const ch = pickSmartLetter(contextLetters);
    contextLetters.push(ch);
    cells[slot.r][slot.c] = {
      letter: ch,
      isTarget: false
    };
  });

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

      const c = pool[Math.floor(Math.random() * pool.length)];
      cells[r][c] = {
        letter: weightedLetter(Math.random, []),
        isTarget: false
      };
    }
  });

  // ۴) وارون‌سازی: هر ردیفِ کاشته‌شده یک لغزش تا حل فاصله می‌گیرد و واژه‌ی
  //    هدفی از پیش آماده روی تخته نمی‌ماند (تا آبشار آن را خودکار نسازد)
  const rowShift = new Map();   // شماره‌ی ردیف ← تعداد لغزش اعمال‌شده
  const plantSet = new Set(plantList);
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
  });

  // موقعیت تازه‌ی حروف کاشته‌شده پس از لغزش ردیف
  const plantedKeysNow = new Set();
  plantedByRow.forEach((cols, r) => {
    const k = rowShift.get(r) || 0;
    cols.forEach(c => plantedKeysNow.add(`${r}.${(c + k) % N}`));
  });

  // ۵) حالت آرام (سقف ایمنی آبشار): هیچ واژه‌ی آماده‌ای روی تخته نماند.
  //    حروف واژه‌های کاشته‌شده هرگز دست نمی‌خورند و اگر تغییری تشخیص‌پذیری
  //    واژه‌ی کاشته‌شده را بشکند، به حالت قبل برگردانده می‌شود.
  if (quiet) {
    const solvedRow = r => {
      const k = rowShift.get(r) || 0;
      const row = cells[r];
      const out = new Array(N);
      for (let c = 0; c < N; c++) out[c] = row[(c + k) % N];
      return out;
    };
    const keepsPlantedWords = r => {
      const words = rowWords.get(r);
      if (!words) return true;
      const row = solvedRow(r);
      return words.every(word => rowHasDetectableWord(row, word));
    };

    for (let guard = 0; guard < 16; guard++) {
      const matches = scanLetterMatrix(cellsToLetterMatrix(cells));
      if (!matches.length) break;

      let changed = false;
      for (const match of matches) {
        const candidates = match.cells.filter(pos => !plantedKeysNow.has(`${pos.r}.${pos.c}`));
        candidates.sort((a, b) => (newKeys.has(`${b.r}.${b.c}`) ? 1 : 0) - (newKeys.has(`${a.r}.${a.c}`) ? 1 : 0));

        for (const pos of candidates) {
          const previous = cells[pos.r][pos.c];
          cells[pos.r][pos.c] = {
            letter: weightedLetter(Math.random, []),
            isTarget: false
          };
          if (!keepsPlantedWords(pos.r)) {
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

  return cells;
}

// سقوط کاشی‌های بالایی به پایین، ورود کاشی‌های تازه از بالای لبه‌ی تخته
// (با تأخیر ستونی) و جهش میرای فرود
function applyGravityAndRefill(onSettled, options) {
  const opts = options || {};
  const N = gridSize;
  const pitch = getBoardLayout().pitch;

  state.mode = 'FALLING';
  lockBoardInput();

  // ۱) فشرده‌سازی ستون‌ها: کاشی‌های بازمانده به خانه‌های خالی پایین می‌افتند و
  //    خانه‌های خالی بالای هر ستون «خانه‌های تازه» می‌شوند
  const baseCells = emptyCellMatrix(N);
  const newSlots = [];
  const survivors = [];
  const colDelay = c => (N - 1 - c) * REFILL_STAGGER_MS;   // راست‌به‌چپ

  for (let c = 0; c < N; c++) {
    let writeRow = N - 1;
    for (let r = N - 1; r >= 0; r--) {
      const tile = state.grid[r][c];
      if (!tile) continue;

      if (writeRow !== r) {
        state.grid[writeRow][c] = tile;
        state.grid[r][c] = null;
        tile.r = writeRow;
        tile.c = c;
        tile.yOffset = -(writeRow - r) * pitch;
        tile.vy = 0;
        tile.fallDelay = colDelay(c);
        tile.bounceT = -1;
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
  const planned = planSolvableRefill(baseCells, newSlots, !!opts.quiet);
  const letters = cellsToLetterMatrix(planned);

  survivors.forEach(item => {
    const next = letters[item.r][item.c];
    if (item.tile.letter !== next) {
      item.tile.letter = next;
      item.tile.morph = 1;
    }
    item.tile.isTarget = planned[item.r][item.c].isTarget;
  });

  // ۳) کاشی‌های تازه از بالای لبه‌ی بالایی تخته (y < 0) وارد می‌شوند
  newSlots.forEach(slot => {
    const tile = createTile(letters[slot.r][slot.c], slot.r, slot.c);
    tile.isTarget = planned[slot.r][slot.c].isTarget;
    tile.yOffset = -(slot.r + 1) * pitch;
    tile.vy = 0;
    tile.fallDelay = colDelay(slot.c);
    tile.bounceT = -1;
    state.grid[slot.r][slot.c] = tile;
  });

  // ۴) فیزیک سقوط: شتاب واقعی رو به پایین + جهش میرای فرود + تیک ستونی
  const gravity = (2 * N * pitch) / (FALL_TIME_MS * FALL_TIME_MS);   // px/ms²
  const pending = new Array(N).fill(0);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const tile = state.grid[r][c];
      if (tile && tile.yOffset < 0) pending[c]++;
    }
  }

  let lastNow = 0;
  function stepGravity(now) {
    const dt = lastNow ? Math.min(40, now - lastNow) : 16;
    lastNow = now;
    let moving = false;

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const tile = state.grid[r][c];
        if (!tile) continue;

        if (tile.fallDelay > 0) {
          tile.fallDelay -= dt;
          moving = true;
          if (tile.fallDelay > 0) continue;
        }

        if (tile.bounceT >= 0) {
          // جهش میرای فرود (فنر خاموش‌شونده)
          tile.bounceT += dt;
          const p = tile.bounceT / BOUNCE_MS;
          if (p >= 1) {
            tile.bounceT = -1;
            tile.yOffset = 0;
          } else {
            tile.yOffset = -tile.bounceAmp * bounceCurve(p);
            moving = true;
          }
        } else if (tile.yOffset < 0) {
          tile.vy += gravity * dt;   // شتاب جاذبه
          tile.yOffset += tile.vy * dt;
          if (tile.yOffset >= 0) {
            const impact = tile.vy;
            tile.yOffset = 0;
            tile.vy = 0;
            tile.bounceT = 0;
            tile.bounceAmp = Math.max(1.6, Math.min(BOUNCE_MAX_PX, impact * 0.9));
            pending[c]--;
            if (pending[c] === 0) SFX.landTick(N - 1 - c);   // ستون نشست
          }
          moving = true;
        }
      }
    }

    if (moving) {
      requestAnimationFrame(stepGravity);
    } else if (onSettled) {
      onSettled();
    } else {
      runCascadeCycle((state.cascadeDepth || 0) + 1);
    }
  }

  requestAnimationFrame(stepGravity);
}


// اعمال جابجایی حلقوی (Wrap-around) روی ردیف یا ستون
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
}


/********************************************************************
 * ۹. قدرت‌های کمکی (بمب حرف، راهنمای هوشمند، بُر زدن)
 ********************************************************************/
// ۱. بمب حرف (۲۵ سکه): انفجار ناحیه ۳×۳
function toggleBombMode() {
  if (state.mode === 'BOMB_TARGET') {
    cancelBombMode();
    return;
  }
  if (state.mode !== 'IDLE') return;

  if (state.coins < 25) {
    showToast('سکه کافی نیست! (۲۵ سکه نیاز است)', 'warn');
    return;
  }

  state.mode = 'BOMB_TARGET';
  document.getElementById('btnBomb').classList.add('active-mode');
  document.getElementById('bombPromptBanner').classList.remove('hidden');
}

function cancelBombMode() {
  if (state.mode === 'BOMB_TARGET') state.mode = 'IDLE';
  document.getElementById('btnBomb').classList.remove('active-mode');
  document.getElementById('bombPromptBanner').classList.add('hidden');
}

function executeBombAt(centerR, centerC) {
  state.coins -= 25;
  cancelBombMode();
  state.mode = 'POPPING';
  sound.playBombBlast();

  const L = getBoardLayout();
  let blastedCount = 0;

  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const nr = centerR + dr;
      const nc = centerC + dc;
      if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize && state.grid[nr][nc]) {
        spawnBurstParticles(L.x + nc * L.pitch + L.tile / 2, L.y + nr * L.pitch + L.tile / 2, '#f97316');
        state.grid[nr][nc] = null;
        blastedCount++;
      }
    }
  }

  const bonusScore = blastedCount * 25;
  state.levelScore += bonusScore;
  spawnFloatingText(`انفجار! +${toPersianNum(bonusScore)}`, L.x + centerC * L.pitch + L.tile / 2, L.y + centerR * L.pitch + L.tile / 2, '#fb923c');

  updateHUD();
  saveProgress();

  // پس از سقوط و پر شدن، واژه‌های هدف باقی‌مانده روی خانه‌های تازه بازکاشته
  // می‌شوند (هر واژه دقیقاً یک لغزش تا حل) تا مرحله هرگز قفل نشود.
  state.cascadeDepth = 0;
  lockBoardInput();
  applyGravityAndRefill();
}

// ۲. راهنمای هوشمند (۲۰ سکه): جستجوی ۱ حرکت که کلمه می‌سازد
function triggerHint() {
  if (state.mode !== 'IDLE') return;
  if (state.coins < 20) {
    showToast('سکه کافی نیست! (۲۰ سکه نیاز است)', 'warn');
    return;
  }

  const bestMove = findSingleSwipeMove();
  if (!bestMove) {
    // اگر هیچ حرکت تک‌لغزشی واژه نمی‌سازد، واژه‌های هدفِ باقی‌مانده
    // دوباره کاشته می‌شوند (هر کدام دقیقاً یک لغزش تا حل) تا هم راهنما
    // کاری برای نشان دادن داشته باشد و هم مرحله هرگز قفل نشود.
    replantRemainingTargets();
  }

  const move = bestMove || findSingleSwipeMove();
  state.coins -= 20;
  sound.playCoin();
  updateHUD();
  saveProgress();

  if (move) {
    state.hint = {
      axis: move.axis,
      index: move.index,
      shift: move.shift,
      word: move.word,
      cells: move.cells,
      createdAt: performance.now()
    };
    const dirText = move.axis === 'ROW'
      ? (move.shift > 0 ? 'به راست' : 'به چپ')
      : (move.shift > 0 ? 'به پایین' : 'به بالا');
    const lineName = move.axis === 'ROW' ? `ردیف ${toPersianNum(move.index + 1)}` : `ستون ${toPersianNum(gridSize - move.index)}`;
    showToast(`راهنما: ${lineName} را ${dirText} بلغزانید (واژه «${move.word}»)`, 'info');
  } else {
    showToast('صفحه بهینه‌سازی شد! ردیف‌های طلایی را بلغزانید', 'info');
  }
}

// شبیه‌سازی تمام لغزش‌های تک‌حرکتی افقی و عمودی برای یافتن بهترین کلمه
function findSingleSwipeMove() {
  const baseMatrix = state.grid.map(row => row.map(t => (t ? t.letter : '')));

  // بررسی لغزش هر ردیف (۱ تا ۴ خانه)
  for (let r = 0; r < gridSize; r++) {
    for (let shift = 1; shift < gridSize; shift++) {
      const testMat = baseMatrix.map(row => row.slice());
      for (let c = 0; c < gridSize; c++) {
        testMat[r][(c + shift) % gridSize] = baseMatrix[r][c];
      }
      const matches = findMatchesInGridMatrix(testMat);
      if (matches.length > 0) {
        const normShift = shift > gridSize / 2 ? shift - gridSize : shift;
        return {
          axis: 'ROW',
          index: r,
          shift: normShift,
          word: matches[0].word,
          cells: matches[0].cells
        };
      }
    }
  }

  // بررسی لغزش هر ستون (۱ تا ۴ خانه)
  for (let c = 0; c < gridSize; c++) {
    for (let shift = 1; shift < gridSize; shift++) {
      const testMat = baseMatrix.map(row => row.slice());
      for (let r = 0; r < gridSize; r++) {
        testMat[(r + shift) % gridSize][c] = baseMatrix[r][c];
      }
      const matches = findMatchesInGridMatrix(testMat);
      if (matches.length > 0) {
        const normShift = shift > gridSize / 2 ? shift - gridSize : shift;
        return {
          axis: 'COL',
          index: c,
          shift: normShift,
          word: matches[0].word,
          cells: matches[0].cells
        };
      }
    }
  }
  return null;
}

// ۳. بُر زدن صفحه (۱۵ سکه): تخته با همان واژه‌های هدفِ باقی‌مانده بازچینی می‌شود
function triggerShuffle() {
  if (state.mode !== 'IDLE') return;
  if (state.coins < 15) {
    showToast('سکه کافی نیست! (۱۵ سکه نیاز است)', 'warn');
    return;
  }

  state.coins -= 15;
  state.hint = null;
  sound.playSnap();
  updateHUD();
  saveProgress();

  // nonce تازه ⇒ چیدمان و پراکندگی متفاوت، اما همان واژه‌های هدف
  loadLevel(state.level, state.boardNonce + 1, { keepProgress: true });
  showToast('کاشی‌ها بُر زده شدند!', 'info');
}
