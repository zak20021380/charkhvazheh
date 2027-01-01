/* ============================================================================
 *  js/ui-input.js — HUD, objective slots, drag/swipe, modals, bootstrap
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: pointer/touch conveyor drag · objective-card slots & reveal orbs ·
 *  fitBoardFrame · HUD + power-up state · toasts · 200-level saga map & menu
 *  HUD · modal open/close + focus trap · bindEvents + window.onload bootstrap.
 * ==========================================================================*/

/********************************************************************
 * ۸. سیستم کشیدن نوار نقاله (Live Pixel-by-Pixel Conveyor Drag)
 ********************************************************************/
// مستطیل بوم از کش خوانده می‌شود (fitBoardFrame / resize / scroll آن را
// تازه می‌کنند) تا pointermove و touchmove هیچ layout read نداشته باشند.
function getPointerPos(e) {
  const r = getBoardRect();
  const touch = e.touches && e.touches.length ? e.touches[0]
    : (e.changedTouches && e.changedTouches.length ? e.changedTouches[0] : null);
  const clientX = touch ? touch.clientX : e.clientX;
  const clientY = touch ? touch.clientY : e.clientY;
  // تبدیل مختصات بصری به مختصات چیدمان بوم (مستقل از transform والدین)
  return {
    x: (clientX - r.left) / r.sx,
    y: (clientY - r.top) / r.sy
  };
}

// نگاشت نقطه‌ی لمس به خانه‌ی شبکه با همان چیدمان مربع‌کاشی و متمرکز رندر:
// مختصات (x, y) دقیقاً به (row در 0..rows-1، col در 0..cols-1) نگاشت می‌شود.
function getCellAtPoint(pos) {
  const L = getBoardLayout();
  const nRows = getBoardRows();
  const nCols = getBoardCols();
  const c = Math.floor((pos.x - L.x) / L.pitch);
  const r = Math.floor((pos.y - L.y) / L.pitch);
  return {
    c: Math.max(0, Math.min(nCols - 1, c)),
    r: Math.max(0, Math.min(nRows - 1, r))
  };
}

function onPointerDown(e) {
  // تعامل با شبکه‌ی حروف، کشوی تنظیمات درون‌بازی را همیشه می‌بندد
  closeIngameDrawer();
  // قفل موقت: فقط در حین شکستن/سقوط کاشی‌ها (بلافاصله پس از نشستن آزاد می‌شود)
  if (state.inputLocked) return;
  // چالش شبانه: پس از پایان چالش (برد/باخت) هیچ حرکتی پذیرفته نیست
  if (typeof isDailyGoldenFinished === 'function' && isDailyGoldenFinished()) return;

  // یک‌بار در شروع لمس، مستطیل بوم تازه می‌شود تا کل حرکتِ انگشت بدون
  // هیچ خواندنی از چیدمان (و بدون reflow) روی مختصات دقیق بنشیند
  refreshBoardRect();

  if (state.mode !== 'IDLE') return;
  sound.init();
  // لمس/کشیدنِ تازه: نشانگر بی‌حرکتی فوراً پاک و شمارش از نو شروع می‌شود
  if (typeof notePlayerInteraction === 'function') notePlayerInteraction('drag');
  else if (typeof clearIdleNudge === 'function') clearIdleNudge();

  const pos = getPointerPos(e);
  const cell = getCellAtPoint(pos);
  const c = cell.c;
  const r = cell.r;

  state.drag.active = true;
  state.drag.startX = pos.x;
  state.drag.startY = pos.y;
  state.drag.axis = null;
  state.drag.row = r;
  state.drag.col = c;
  state.drag.index = -1;
  state.drag.offsetPx = 0;
  state.drag.lastTickStep = 0;
  if (typeof syncTutorial === 'function') syncTutorial();   // دست راهنما کنار می‌رود
}

function onPointerMove(e) {
  if (!state.drag.active || state.inputLocked) return;
  // فقط لمس باید اسکرول صفحه را متوقف کند؛ شنونده‌ی ماوس passive است
  if (e.type === 'touchmove' && e.cancelable) e.preventDefault();

  const pos = getPointerPos(e);
  const dx = pos.x - state.drag.startX;
  const dy = pos.y - state.drag.startY;

  // قفل کردن محور حرکت پس از عبور از آستانه ۸ پیکسل
  if (!state.drag.axis) {
    if (Math.hypot(dx, dy) < 8) return;
    // آموزش مرحله‌ی ۱: لغزشِ کمی کج روی خطِ درست هم همان محورِ درست شمرده می‌شود
    const guided = typeof tutorialDragAxis === 'function'
      ? tutorialDragAxis(dx, dy, state.drag.row, state.drag.col) : null;
    if (guided ? guided === 'ROW' : Math.abs(dx) >= Math.abs(dy)) {
      state.drag.axis = 'ROW';
      state.drag.index = state.drag.row;
    } else {
      state.drag.axis = 'COL';
      state.drag.index = state.drag.col;
    }
    state.mode = 'DRAGGING';
    // راهنمای پولی با شروع کشیدن یا لمس خطِ دیگر پاک نمی‌شود؛ اگر حرکت نهایی
    // خارج از مسیر ثبت شود، پس از نشستن تخته رایگان بازمحاسبه خواهد شد.
    wakeBoardLoop();
  }

  const pitch = getBoardLayout().pitch;
  const raw = state.drag.axis === 'ROW' ? dx : dy;
  state.drag.offsetPx = typeof tutorialDragOffset === 'function'
    ? tutorialDragOffset(state.drag.axis, state.drag.index, raw) : raw;
  wakeBoardLoop();

  // پخش صدای تیک چوبی هر بار که کاشی از مرز شبکه عبور می‌کند
  const currentStep = Math.round(state.drag.offsetPx / pitch);
  if (currentStep !== state.drag.lastTickStep) {
    state.drag.lastTickStep = currentStep;
    SFX.tick();
  }
}

function onPointerUp() {
  if (!state.drag.active) return;
  state.drag.active = false;

  if (!state.drag.axis) {
    state.mode = 'IDLE';
    if (typeof syncTutorial === 'function') syncTutorial();
    return;
  }

  // محاسبه تعداد خانه‌های جابجایی و انیمیشن Ease-Out Snap
  const pitch = getBoardLayout().pitch;
  const shiftSteps = typeof tutorialSnapSteps === 'function'
    ? tutorialSnapSteps(state.drag.axis, state.drag.index, state.drag.offsetPx, pitch)
    : Math.round(state.drag.offsetPx / pitch);
  const targetPx = shiftSteps * pitch;
  const startPx = state.drag.offsetPx;
  const swipeAxis = state.drag.axis;
  const swipeIndex = state.drag.index;

  state.mode = 'SNAPPING';
  wakeBoardLoop();
  const snapDuration = 150;
  let snapElapsed = 0;
  let snapLast = 0;

  function animateSnap(now) {
    // گام زمانی محدود به ۵۰ms تا هیچ hiccup سیستم‌عاملی پرش ناگهانی نسازد
    snapElapsed += snapLast ? Math.min(50, now - snapLast) : 16;
    snapLast = now;
    const t = Math.min(1, snapElapsed / snapDuration);
    const ease = 1 - Math.pow(1 - t, 3);
    state.drag.offsetPx = startPx + (targetPx - startPx) * ease;
    wakeBoardLoop();

    if (t < 1) {
      requestAnimationFrame(animateSnap);
    } else {
      // اعمال چرخش حلقوی روی آرایه ۵×۵
      if (shiftSteps !== 0) {
        applyCyclicShift(swipeAxis, swipeIndex, shiftSteps);
        // شمارش حرکت‌های چالش روزانه (در حالت عادی بی‌اثر است)
        if (typeof noteDailyMove === 'function') noteDailyMove();
        sound.playSnap();
        triggerHaptic('light');   // لمسِ نشستن کاشی‌ها
        // راهنمای چندگامی: گامِ انجام‌شده کم می‌شود و اگر گامی مانده باشد
        // هایلایت روی همان خط می‌ماند (پیش از اسکن، چون اسکن در صورت
        // ساخته‌شدن واژه راهنما را پاک می‌کند).
        consumeHintSwipe(swipeAxis, swipeIndex, shiftSteps);
      }
      state.drag.axis = null;
      state.drag.offsetPx = 0;

      if (shiftSteps !== 0) {
        // اسکن کامل تخته (همه‌ی ردیف‌ها و ستون‌ها): لغزش ردیف می‌تواند واژه‌ای
        // عمودی و لغزش ستون می‌تواند واژه‌ای افقی بسازد. پس از نشستن کاشی‌های
        // تازه هیچ آبشار خودکاری وجود ندارد و واژه‌ی بعدی به لغزش بعدی نیاز دارد.
        resolveBoardScan(false);
      } else {
        state.mode = 'IDLE';
        if (typeof syncTutorial === 'function') syncTutorial();
      }
    }
  }

  requestAnimationFrame(animateSnap);
}


/********************************************************************
 * ۱۰. کارت هدف (خانه‌های خالی واژه)، تکمیل مرحله و مدیریت HUD
 ********************************************************************/

// ── ۱۰.۱ — خانه‌های خالی واژه‌های هدف در کارت بالای صفحه ──────────────
//   هر واژه یک گروه فشرده از خانه‌های کوچک به تعداد حروفش دارد؛ تا زمانی
//   که واژه ساخته نشود هیچ حرفی داخل خانه‌ها نیست (بدون هیچ اسپویلری).
const goalSlotsEl = document.getElementById('hudGoalSlots');
const goalCardEl = document.querySelector('.objective-card');

let goalSlotsSignature = '';
let slotRevealQueue = 0;   // شمار واژه‌های هدفی که گوی طلایی‌شان هنوز در راه است

// حروف نمایشی واژه (با املای درست فارسی: آ، ی، ک) برای نشستن در خانه‌ها
function targetWordLetters(word) {
  const pretty = displayWord(word).replace(/\u200c/g, '');
  return (pretty.length === word.length ? pretty : word).split('');
}

function findGoalWordGroup(word) {
  if (!goalSlotsEl) return null;
  const groups = goalSlotsEl.querySelectorAll('.obj-word');
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].dataset.word === word) return groups[i];
  }
  return null;
}

// خانه‌های یک گروه را با حروف واژه پر می‌کند (با تأخیر پله‌ای برای پاپ نرم)
function fillWordSlots(group, word, delay) {
  const letters = targetWordLetters(word);
  group.querySelectorAll('.obj-slot').forEach((slot, i) => {
    if (slot.classList.contains('is-filled')) return;
    slot.classList.remove('obj-slot--clue', 'fx-clue-pop');
    slot.textContent = letters[i] || '';
    slot.style.animationDelay = `${delay + i * 70}ms`;
    slot.classList.add('is-filled');
  });
}

// ── اندازه‌ی قاب تخته از فضای واقعیِ صحنه ──────────────────────────────
//   چالش شبانه (کیپد مربعی قدیمی) همان مسیر پیشین را دارد؛ کمپین اما تخته را
//   طوری می‌چیند که شبکه‌ی کاشی‌ها (۲×۳ تا ۵×۵) هرچه بزرگ‌تر و متناسب، کل
//   فضای بین کارت هدف و کرسی/داک را پر کند: بدون فضای مرده‌ی بالا/پایین/کنار.
const BOARD_MAX_PX = 436;   // سقف قدیمیِ کیپد چالش شبانه
const BOARD_MIN_PX = 150;   // کف قدیمیِ کیپد چالش شبانه

/* ── کمپین: تخته‌ی پرمقیاس و متقارن (بدون فضای مرده) ─────────────────────
 * اندازه‌ی کاشی همیشه مربعِ دقیق است و از فرمول زیر می‌آید:
 *   tile = floor(min((availW - 2*bleed - (cols-1)*gap) / cols,
 *                    (availH - 2*bleed - (rows-1)*gap) / rows))
 * که availW/availH فضای واقعیِ صحنه پس از حاشیه‌ی امن کناری/عمودی است و
 * bleed فقط جای سایه‌ی نرمِ اسپرایت‌های لبه را داخل بوم باز می‌کند تا سایه‌ی
 * کاشی‌های بیرونی روی لبه‌ی بوم بریده نشود. */
const BOARD_TILE_MAX = 116;   // سقف سخاوتمندانه؛ فقط روی نمایشگرهای خیلی بزرگ اثر دارد
const BOARD_TILE_MIN = 4;
const BOARD_SIDE_INSET_RATIO = 0.025;  // ~۹۵٪ پهنای صحنه؛ هم‌تراز با قاب کارت هدف
const BOARD_V_INSET_RATIO = 0.018;
const CAMPAIGN_BOARD_GAP_RATIO = 0.10;
const CAMPAIGN_BOARD_BLEED_RATIO = 0.075;

function clampBoardMetric(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// حل‌کننده‌ی خالصِ چیدمان (فقط عدد، بدون DOM) تا هم computeBoardMetrics و هم
// برنامه‌ریزِ سینی واژه‌ها از یک ریاضیِ واحد استفاده کنند.
function solveCampaignBoard(stageW, stageH, rows, cols) {
  if (!(stageW > 0) || !(stageH > 0) || !(rows > 0) || !(cols > 0)) return null;
  const sideInset = clampBoardMetric(Math.round(stageW * BOARD_SIDE_INSET_RATIO), 7, 10);
  const vInset = clampBoardMetric(Math.round(stageH * BOARD_V_INSET_RATIO), 4, 10);
  const availW = Math.max(0, stageW - sideInset * 2);
  const availH = Math.max(0, stageH - vInset * 2);
  if (!(availW > 0) || !(availH > 0)) return null;

  // تخمین اولیه (بدون bleed) ⇒ gap و bleed متناسب با همان اندازه
  const estimate = Math.min(
    (availW - (cols - 1) * 8) / cols,
    (availH - (rows - 1) * 8) / rows
  );
  let gap = clampBoardMetric(Math.round(estimate * CAMPAIGN_BOARD_GAP_RATIO), 6, 12);
  let bleed = clampBoardMetric(Math.round(estimate * CAMPAIGN_BOARD_BLEED_RATIO), 5, 9);
  const fitTile = (g, b) => Math.floor(Math.min(
    (availW - 2 * b - (cols - 1) * g) / cols,
    (availH - 2 * b - (rows - 1) * g) / rows
  ));
  let tile = clampBoardMetric(fitTile(gap, bleed), BOARD_TILE_MIN, BOARD_TILE_MAX);
  // اگر سقف ۱۱۶px فعال شد، فاصله/حاشیه را با خودِ کاشی نهایی هم‌مقیاس کن
  const finalGap = clampBoardMetric(Math.round(tile * CAMPAIGN_BOARD_GAP_RATIO), 6, 12);
  const finalBleed = clampBoardMetric(Math.round(tile * CAMPAIGN_BOARD_BLEED_RATIO), 5, 9);
  if (finalGap !== gap || finalBleed !== bleed) {
    gap = finalGap;
    bleed = finalBleed;
    tile = clampBoardMetric(fitTile(gap, bleed), BOARD_TILE_MIN, BOARD_TILE_MAX);
  }
  const spanX = cols * tile + (cols - 1) * gap;
  const spanY = rows * tile + (rows - 1) * gap;
  return {
    rows, cols, tile, gap, bleed,
    spanX, spanY,
    frameW: spanX + 2 * bleed,
    frameH: spanY + 2 * bleed,
    availW, availH, sideInset, vInset
  };
}

function isDailyLayout() {
  return !!(gameScreenEl && gameScreenEl.classList && gameScreenEl.classList.contains('daily-mode'));
}

/* متریک‌های واقعیِ تخته‌ی کمپین را می‌سنجد، متغیرهای CSS متناسب را روی قاب
 * می‌نویسد (--tile-size/--tile-gap/--tile-font/--tile-radius/--tile-bleed و
 * ابعاد شبکه) و همان آبجکت را برای getBoardLayout کش می‌کند.
 * در چالش شبانه (کیپد مربعی قدیمی) یا وقتی صحنه هنوز اندازه ندارد ⇒ null. */
function computeBoardMetrics() {
  const stage = document.querySelector('.board-stage');
  const frame = boardFrameEl || document.querySelector('.board-frame');
  if (!stage || !frame) return null;
  if (isDailyLayout()) { boardMetricsCache = null; return null; }

  const rows = Math.max(1, getBoardRows() || 3);
  const cols = Math.max(1, getBoardCols() || 3);
  const metrics = solveCampaignBoard(stage.clientWidth, stage.clientHeight, rows, cols);
  if (!metrics) { boardMetricsCache = null; return null; }

  const style = frame.style;
  if (style && typeof style.setProperty === 'function') {
    style.setProperty('--tile-size', `${metrics.tile}px`);
    style.setProperty('--tile-gap', `${metrics.gap}px`);
    style.setProperty('--tile-font', `${Math.round(metrics.tile * 0.52)}px`);
    style.setProperty('--tile-radius', `${Math.round(metrics.tile * 0.20)}px`);
    style.setProperty('--tile-bleed', `${metrics.bleed}px`);
    style.setProperty('--board-cols', String(cols));
    style.setProperty('--board-rows', String(rows));
  }
  boardMetricsCache = metrics;
  return metrics;
}

function fitBoardFrame() {
  const stage = document.querySelector('.board-stage');
  const frame = boardFrameEl || document.querySelector('.board-frame');
  if (!stage || !frame) return;

  // هر تغییرِ هندسه‌ی صحنه، اندازه‌گیری‌های کش‌شده‌ی راهروها را باطل می‌کند
  invalidateFeedbackGeometry();

  const stageW = stage.clientWidth;
  const stageH = stage.clientHeight;
  if (!stageW || !stageH) return;
  const plinth = document.querySelector('.board-plinth');

  // چالش شبانه: کیپد مربعیِ قدیمی دست‌نخورده (همان مسیر پیشین، بیت‌به‌بیت)
  if (isDailyLayout()) {
    boardMetricsCache = null;
    const size = Math.max(BOARD_MIN_PX, Math.floor(Math.min(stageW, stageH, BOARD_MAX_PX)));
    if (frame.dataset.fitSize === String(size)) return;
    frame.dataset.fitSize = String(size);
    frame.style.setProperty('--frame-size', `${size}px`);
    if (plinth) plinth.style.width = `${Math.min(stageW, size + 44)}px`;
    // اندازه‌ی قاب عوض شد ⇒ معیارهای بوم و مستطیل آن باید از نو خوانده شوند
    invalidateBoardMetrics();
    syncCanvasBackingStore();
    refreshBoardRect();
    wakeBoardLoop();
    return;
  }

  // کمپین: قاب دقیقاً به اندازه‌ی شبکه (از متغیرهای CSS بالا) اندازه می‌گیرد
  const metrics = computeBoardMetrics();
  if (!metrics) return;
  const stamp = `${metrics.rows}x${metrics.cols}:${metrics.tile}:${metrics.gap}:${metrics.bleed}`;
  if (frame.dataset.fitSize === stamp) return;
  frame.dataset.fitSize = stamp;
  if (plinth) plinth.style.width = `${Math.min(stageW, metrics.frameW + 44)}px`;

  invalidateBoardMetrics();
  syncCanvasBackingStore();
  refreshBoardRect();
  wakeBoardLoop();
}

/* ── سینی واژه‌های هدف: اندازه‌ی پویا و چیدمان یک/دو ردیفه ───────────────
 * جعبه‌های حروف بر اساس طول واژه‌های هدف و پهنای واقعیِ داخل کارت مقیاس
 * می‌گیرند تا سینی همیشه پر، متوازن و خوانا باشد:
 *   • ۱–۳ واژه: یک ردیف تمیز؛ جای هر خانه تا سقف ۴۶px باز می‌شود (مرحله‌ی
 *     ۱ با یک واژه‌ی ۳ حرفی وسط‌چین و خوش‌اندازه می‌ماند، نه غول‌آسا).
 *   • ۴–۵ واژه: دو ردیف متوازن؛ هیچ واژه‌ای هرگز بین دو ردیف شکسته نمی‌شود
 *     و تقسیم بر اساس تعداد حروف (با ترجیح تعادل تعداد واژه‌ها) انجام می‌شود.
 *   • اولویت با تخته است: اگر بزرگ‌کردن خانه‌ها تخته را بیش از ۳٫۵٪ کوچک‌تر
 *     از بهترین حالت کند، اندازه‌ی خانه‌ها پله‌پله کم می‌شود تا تخته بزرگ بماند.
 *   • ناحیه‌ی امن نیلوفر: پهنای usable همیشه پس از کم‌کردن padding-inline
 *     واقعی سینی (گوشه‌های نیلوفر کارت) محاسبه می‌شود — هیچ پیل بیرونی
 *     هرگز روی نیلوفرهای گوشه‌ی پایینی نمی‌نشیند (ابعاد در css/game.css).
 * اندازه‌ها با متغیرهای CSS روی #hudGoalSlots به CSS داده می‌شوند. */
const GOAL_SLOT_MAX_PX = 46;        // سقف خانه‌ی تک‌ردیفی
const GOAL_SLOT_MIN_PX = 22;        // کفِ راحتی برای ردیف تک‌واژه‌ای
const GOAL_SLOT_BOARD_TOLERANCE = 0.035;
const GOAL_SLOT_ONE_ROW = { gap: 3, wordGap: 8, wordPad: 3, rowGap: 0 };
// فاصله‌ی بین‌حرفی ۲px و بین‌واژه‌ای دست‌کم ۸px: مرز واژه‌ها در یک نگاه خوانا می‌ماند.
const GOAL_SLOT_TWO_ROWS = { gap: 2, wordGap: 8, wordPad: 2, rowGap: 5 };
const GOAL_SLOT_THREE_ROWS = { gap: 2, wordGap: 8, wordPad: 1, rowGap: 4 };
// کف خوانایی سخت: در پهنای باریک (۳۲۰px) خانه هرگز زیر ۱۸px و در پهن‌ترها زیر ۲۲px نمی‌رود.
const GOAL_SLOT_MIN_CELL_NARROW = 18;
const GOAL_SLOT_MIN_CELL_WIDE = 22;
// اینستِ افقیِ چیدمان سه‌ردیفه همان CSS است (data-slot-rows="3"): سینی ۲px در هر سو
// و ردیف پایانی ۲۵px اضافه برای ناحیه‌ی امن نیلوفرها ⇒ ردیف‌های بالا ۴px و ردیف
// پایانی ۵۴px از پهنای سینی کم می‌کنند. برنامه‌ریز دقیقاً همین اینست‌ها را فرض می‌گیرد.
const GOAL_SLOT_THREE_ROW_INSET = 4;
const GOAL_SLOT_THREE_ROW_BOTTOM_INSET = 54;

let goalSlotApplyKey = '';

// تقسیم پیوسته‌ی واژه‌ها به rowCount ردیف با بودجه‌ی حرفی متوازن: کمینه‌کردنِ
// بیشینه‌ی حرف‌های یک ردیف (و در تساوی، کمینه‌کردنِ مجموع مجذورها) با حفظ ترتیب هدف.
function splitGoalWordIndices(lengths, rowCount) {
  const n = lengths.length;
  if (n <= 1) return [lengths.map((_, i) => i)];
  const rowsWanted = Math.max(1, Math.min(rowCount, n));
  if (rowsWanted === 1) return [lengths.map((_, i) => i)];
  let best = null;
  const cuts = [];
  const consider = () => {
    const rows = [], sums = [];
    let start = 0;
    for (const cut of [...cuts, n]) {
      rows.push(Array.from({ length: cut - start }, (_, k) => start + k));
      sums.push(rows[rows.length - 1].reduce((sum, i) => sum + lengths[i], 0));
      start = cut;
    }
    const score = [Math.max(...sums), sums.reduce((sum, s) => sum + s * s, 0)];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
      best = { rows, score };
    }
  };
  const walk = (from, left) => {
    if (left === 1) { consider(); return; }
    for (let cut = from + 1; cut <= n - left + 1; cut++) {
      cuts.push(cut);
      walk(cut, left - 1);
      cuts.pop();
    }
  };
  walk(0, rowsWanted);
  return best.rows;
}

// بسته‌بندی متوازنِ غیرپیوسته (جایگزینِ هنگام ناتوانیِ تقسیم پیوسته در رسیدن به
// کف خوانایی): واژه‌های بلندتر نخست در سبک‌ترین ردیف می‌نشینند؛ ردیف سبک‌تر پایین
// می‌آید تا اینستِ نیلوفرها به کم‌حرف‌ترین ردیف بخورد. ترتیب درون ردیف حفظ می‌شود.
function packGoalWordIndices(lengths, rowCount) {
  const n = lengths.length;
  const rowsWanted = Math.max(1, Math.min(rowCount, n));
  const rows = Array.from({ length: rowsWanted }, () => []);
  const sums = new Array(rowsWanted).fill(0);
  const order = lengths.map((_, i) => i).sort((a, b) => lengths[b] - lengths[a] || a - b);
  for (const i of order) {
    let target = 0;
    for (let r = 1; r < rowsWanted; r++) {
      if (sums[r] < sums[target] || (sums[r] === sums[target] && rows[r].length < rows[target].length)) target = r;
    }
    rows[target].push(i);
    sums[target] += lengths[i];
  }
  rows.forEach(row => row.sort((a, b) => a - b));
  return rows
    .map((row, r) => ({ row, letters: sums[r] }))
    .sort((a, b) => b.letters - a.letters)
    .map(item => item.row);
}

// بیشترین پهنای خانه‌ی ممکن برای یک ردیف در پهنای موجود
function goalRowSlotWidth(lengths, row, availW, spacing) {
  const words = row.length;
  const slots = row.reduce((sum, i) => sum + lengths[i], 0);
  if (!words || !slots) return 0;
  const overhead = words * (2 * spacing.wordPad + 2)
    + Math.max(0, slots - words) * spacing.gap
    + Math.max(0, words - 1) * spacing.wordGap;
  return Math.floor((availW - overhead) / slots);
}

function makeGoalSlotPlan(rows, spacing, slotW, stacked) {
  const w = Math.max(8, Math.round(slotW));
  return {
    rows, spacing, stacked, twoRows: stacked, slotW: w,
    slotH: Math.max(12, Math.round(w * 1.12)),
    // کف ۱۱px (نه ۱۲): در خانه‌های ریز (w≤۱۶) نقطه‌های ش/س/ت از سقف خانه
    // بیرون می‌زدند و بریده می‌شدند (سرریز scroll در پروب پرشده‌ی ۳۲۰×۵۶۸)؛
    // با ۱۱px ارتفاع حروف نقطه‌دار داخل جعبه می‌ماند و خوانایی حفظ می‌شود.
    font: Math.max(11, Math.round(w * 0.62)),
    lip: Math.max(2, Math.min(4, Math.round(w * 0.09))),
    radius: Math.max(5, Math.min(10, Math.round(w * 0.26))),
    wordRadius: Math.max(8, Math.min(12, Math.round(w * 0.28)))
  };
}

function goalCardHeightFor(plan, chromeH) {
  const spacing = plan.spacing;
  const wordBoxH = plan.slotH + 2 * spacing.wordPad + 2;   // +2 = border 1px بالا/پایین
  return chromeH + plan.rows.length * wordBoxH + (plan.rows.length - 1) * spacing.rowGap;
}

// cornerClearancePx: مجموع padding-inline واقعی سینی (ناحیه‌ی امن نیلوفرهای
// دو گوشه‌ی پایینی کارت، اندازه‌گیری‌شده از CSS در applyGoalSlotLayout).
// پهنای قابل‌استفاده برای خانه‌ها همیشه از همین ناحیه‌ی امنِ باقی‌مانده حساب
// می‌شود تا هیچ پیل بیرونی — در چیدمان یک‌ردیفه یا دورریفه — روی نیلوفرها ننشیند.
function planGoalSlotLayout(lengths, availW, stageW, stageBudget, chromeH, boardRows, boardCols, cornerClearancePx) {
  const n = lengths.length;
  const indexed = lengths.map((_, i) => i);
  // پهنای سینیِ واقعی از اندازه‌ی زنده‌ی DOM می‌آید؛ کف خوانایی از همین پهنا
  // خوانده می‌شود: تا ۳۰۰px ⇒ ۱۸px، بالاتر ⇒ ۲۲px. اینست‌ها منطقی‌اند (نه
  // اندازه‌گیریِ لحظه‌ایِ padding سینی): padding فعلیِ سینی به چیدمانِ قبلیِ
  // همین صفحه (مثلاً سه‌ردیفه‌ی مرحله‌ی پیش) وابسته است و اگر مبنای fit شود،
  // ردیف‌ها پس از بازگشت CSS به ۲۷px از کناره‌ها بیرون می‌زنند و روی نیلوفرها
  // می‌نشینند. پس: یک/دو ردیفه همیشه اینست کاملِ ۲۷+۲۷ و سه‌ردیفه ۴/۵۴ دارد.
  const minCellPx = availW > 300 ? GOAL_SLOT_MIN_CELL_WIDE : GOAL_SLOT_MIN_CELL_NARROW;
  const measured = cornerClearancePx > 0;
  const safeAvailW = availW - (measured ? GOAL_SLOT_THREE_ROW_BOTTOM_INSET : 0);
  if (!(safeAvailW > 0) || !n) {
    // DOM آزمون (بدون چیدمان واقعی): طرح خنثی، فقط برای ساختار درست ردیف‌ها
    const stacked = n >= 4;
    return makeGoalSlotPlan(stacked ? splitGoalWordIndices(lengths, 2) : [indexed],
      stacked ? GOAL_SLOT_TWO_ROWS : GOAL_SLOT_ONE_ROW, stacked ? 20 : 32, stacked);
  }

  // fit هر ردیف با پهنای امن خودش؛ در چیدمان سه‌ردیفه فقط ردیف پایانی اینست کامل
  // نیلوفرها را دارد (همان data-slot-rows="3" در CSS) و بقیه تقریباً تمام پهنا را.
  const bottomInset = measured ? GOAL_SLOT_THREE_ROW_BOTTOM_INSET : 0;
  const upperInset = measured ? GOAL_SLOT_THREE_ROW_INSET : 0;
  const fitRows = (rows, spacing, threeRowInsets) => Math.min(...rows.map((row, i) => {
    const rowAvailW = threeRowInsets
      ? availW - (i === rows.length - 1 ? bottomInset : upperInset)
      : safeAvailW;
    return goalRowSlotWidth(lengths, row, rowAvailW, spacing);
  }));

  let rows, spacing;
  if (n <= 3) {
    rows = [indexed];
    spacing = GOAL_SLOT_ONE_ROW;
  } else {
    const rowsTwo = splitGoalWordIndices(lengths, 2);
    if (fitRows(rowsTwo, GOAL_SLOT_TWO_ROWS, false) >= minCellPx) {
      rows = rowsTwo;
      spacing = GOAL_SLOT_TWO_ROWS;
    } else {
      // دو ردیف خانه‌ها را زیر کف خوانایی می‌برد ⇒ سه ردیف متوازنِ بودجه‌حرفی؛
      // اگر تقسیم پیوسته هنوز نرسد، بسته‌بندی متوازن جایگزین می‌شود.
      rows = splitGoalWordIndices(lengths, 3);
      spacing = GOAL_SLOT_THREE_ROWS;
      if (fitRows(rows, spacing, true) < minCellPx) {
        const packed = packGoalWordIndices(lengths, 3);
        if (fitRows(packed, spacing, true) > fitRows(rows, spacing, true)) rows = packed;
      }
    }
  }

  const stacked = rows.length > 1;
  const fit = fitRows(rows, spacing, rows.length === 3);
  const compactDensity = n >= 7 || (n >= 6 && lengths.every(len => len >= 4));
  const maxSlotW = compactDensity ? 24 : n >= 5 ? 32 : GOAL_SLOT_MAX_PX;
  const preferred = makeGoalSlotPlan(rows, spacing, Math.min(maxSlotW, Math.max(8, fit)), stacked);

  if (!(stageW > 0) || !(stageBudget > 0) || !(boardRows > 0) || !(boardCols > 0)) return preferred;

  // حلقه‌ی حفظ ارتفاع تخته هرگز خانه را زیر کف خواناییِ ردیف‌های چندگانه نمی‌برد؛
  // تخته به‌جایش کمی کوچک‌تر می‌شود (کارتِ سه‌ردیفه از svg صحنه‌ی انعطاف‌پذیر می‌خورد).
  const floorW = Math.min(preferred.slotW, stacked ? minCellPx : GOAL_SLOT_MIN_PX);
  if (floorW >= preferred.slotW) return preferred;

  const tileFor = plan => {
    const solved = solveCampaignBoard(stageW, stageBudget - goalCardHeightFor(plan, chromeH), boardRows, boardCols);
    return solved ? solved.tile : 0;
  };
  const compact = makeGoalSlotPlan(rows, spacing, floorW, stacked);
  const bestTile = tileFor(compact);
  if (!(bestTile > 0)) return preferred;
  const tolerance = Math.max(2, Math.round(bestTile * GOAL_SLOT_BOARD_TOLERANCE));
  for (let w = preferred.slotW; w >= floorW; w--) {
    const candidate = makeGoalSlotPlan(rows, spacing, w, stacked);
    if (tileFor(candidate) >= bestTile - tolerance) return candidate;
  }
  return compact;
}

function clearGoalSlotVars() {
  if (!goalSlotsEl) return;
  const style = goalSlotsEl.style;
  if (style && typeof style.removeProperty === 'function') {
    ['--slot-cell-size', '--slot-w', '--slot-h', '--slot-font', '--slot-gap', '--slot-word-gap',
      '--slot-word-pad', '--slot-row-gap', '--slot-lip', '--slot-radius', '--slot-word-radius'
    ].forEach(name => style.removeProperty(name));
  }
  if (goalSlotsEl.classList) goalSlotsEl.classList.remove('obj-slots--stacked', 'obj-slots--single');
  if (goalSlotsEl.dataset) {
    delete goalSlotsEl.dataset.slotRows;
    delete goalSlotsEl.dataset.wordCount;
    delete goalSlotsEl.dataset.slotDensity;
  }
}

// گروه‌های واژه را (بدون بازسازی گره‌ها) داخل ردیف‌های .obj-row می‌چیند
function regroupGoalRows(rowIndices) {
  if (!goalSlotsEl) return;
  const key = rowIndices.map(row => row.join(',')).join('|');
  if (goalSlotsEl.dataset && goalSlotsEl.dataset.rowsKey === key) return;
  const groups = Array.from(goalSlotsEl.querySelectorAll('.obj-word'));
  if (!groups.length) return;
  const rowEls = rowIndices.map((indices, index) => {
    const row = document.createElement('span');
    row.className = 'obj-row';
    row.dataset.row = String(index);
    indices.forEach(i => { if (groups[i]) row.appendChild(groups[i]); });
    return row;
  });
  goalSlotsEl.innerHTML = '';
  rowEls.forEach(row => goalSlotsEl.appendChild(row));
  if (goalSlotsEl.dataset) goalSlotsEl.dataset.rowsKey = key;
}

// محاسبه و اعمال چیدمان سینی واژه‌ها برای مرحله‌ی جاری (کمپین). در چالش
// شبانه فقط متغیرهای کمپین پاک می‌شوند و DOM/استایل کیپد دست‌نخورده می‌ماند.
function applyGoalSlotLayout() {
  if (!goalSlotsEl) return;
  const daily = isDailyLayout();
  const words = orderedGoalWords();
  const rows = Math.max(1, getBoardRows() || 3);
  const cols = Math.max(1, getBoardCols() || 3);
  const key = `${daily ? 'd' : 'c'}|${words.join('|')}|${rows}x${cols}|${window.innerWidth}x${window.innerHeight}`;
  if (key === goalSlotApplyKey) return;
  goalSlotApplyKey = key;

  if (daily || !words.length) {
    clearGoalSlotVars();
    return;
  }

  const stage = document.querySelector('.board-stage');
  const card = goalCardEl || document.querySelector('.objective-card');
  const slotsRect = goalSlotsEl.getBoundingClientRect ? goalSlotsEl.getBoundingClientRect() : null;
  const cardRect = card && card.getBoundingClientRect ? card.getBoundingClientRect() : null;
  const availW = goalSlotsEl.clientWidth || 0;
  const cardH = cardRect ? cardRect.height : 0;
  const slotsH = slotsRect ? slotsRect.height : 0;
  const chromeH = Math.max(0, cardH - slotsH);
  const stageW = stage ? stage.clientWidth : 0;
  const stageH = stage ? stage.clientHeight : 0;
  // مجموع «ارتفاع صحنه + ارتفاع کارت» با تغییر ارتفاع کارت ثابت است (صحنه flex:1)
  const stageBudget = stageW > 0 && stageH > 0 && cardH > 0 ? stageH + cardH : 0;

  // padding-inline واقعی سینی (همان ناحیه‌ی امن نیلوفرهای گوشه در CSS) از
  // پهنای سینی کم می‌شود؛ در DOM ساختگی آزمون که getComputedStyle نیست،
  // برنامه‌ریز با همان پهنای خامِ پیشین کار می‌کند (رفتار کهنه بی‌تغییر).
  let cornerClearancePx = 0;
  try {
    if (typeof getComputedStyle === 'function') {
      const slotsStyle = getComputedStyle(goalSlotsEl);
      cornerClearancePx = (parseFloat(slotsStyle.paddingLeft) || 0)
        + (parseFloat(slotsStyle.paddingRight) || 0);
    }
  } catch (err) { cornerClearancePx = 0; }

  const plan = planGoalSlotLayout(words.map(word => word.length), availW, stageW, stageBudget, chromeH, rows, cols, cornerClearancePx);

  const style = goalSlotsEl.style;
  if (style && typeof style.setProperty === 'function') {
    style.setProperty('--slot-cell-size', `${plan.slotW}px`);
    style.setProperty('--slot-w', `${plan.slotW}px`);
    style.setProperty('--slot-h', `${plan.slotH}px`);
    style.setProperty('--slot-font', `${plan.font}px`);
    style.setProperty('--slot-gap', `${plan.spacing.gap}px`);
    style.setProperty('--slot-word-gap', `${plan.spacing.wordGap}px`);
    style.setProperty('--slot-word-pad', `${plan.spacing.wordPad}px`);
    style.setProperty('--slot-row-gap', `${plan.spacing.rowGap}px`);
    style.setProperty('--slot-lip', `${plan.lip}px`);
    style.setProperty('--slot-radius', `${plan.radius}px`);
    style.setProperty('--slot-word-radius', `${plan.wordRadius}px`);
  }
  if (goalSlotsEl.classList) {
    goalSlotsEl.classList.toggle('obj-slots--stacked', plan.stacked);
    goalSlotsEl.classList.toggle('obj-slots--single', !plan.stacked);
  }
  if (goalSlotsEl.dataset) {
    goalSlotsEl.dataset.slotRows = String(plan.rows.length);
    goalSlotsEl.dataset.wordCount = String(words.length);
    goalSlotsEl.dataset.slotDensity = words.length >= 7 || (words.length >= 6 && words.every(word => word.length >= 4))
      ? 'compact' : words.length >= 5 ? 'medium' : 'comfortable';
  }

  regroupGoalRows(plan.rows);

  // ارتفاع کارت ممکن است عوض شده باشد ⇒ قاب/بوم تخته دوباره جا می‌گیرند
  fitBoardFrame();
}

// Display-only short-to-long ordering for the top goal tray: 3-letter words
// always render before 4-letter words (stable within equal lengths). Never
// mutates state.targetWords — canonical planted/deferred order, save provenance
// and slot lookup by word stay untouched.
function orderedGoalWords() {
  const words = Array.isArray(state.targetWords) ? state.targetWords : [];
  return words
    .map((word, index) => ({ word: word, index: index }))
    .sort((a, b) => (a.word.length - b.word.length) || (a.index - b.index))
    .map(item => item.word);
}

// ساخت/همگام‌سازی گروه‌های خانه بر اساس واژه‌های هدف همین مرحله.
// اگر فهرست واژه‌ها عوض شده باشد، کارت از نو ساخته می‌شود و واژه‌های
// از پیش یافته (بارگذاری ذخیره) بی‌درنگ پر می‌شوند.
function buildObjectiveSlots() {
  if (!goalSlotsEl) return;
  const words = state.targetWords || [];
  const displayWords = orderedGoalWords();
  const signature = words.join('|');
  const rebuilt = signature !== goalSlotsSignature;
  const totalSlots = words.reduce((sum, word) => sum + word.length, 0);
  goalSlotsEl.classList.toggle('obj-slots--compact', words.length >= 5 || totalSlots > 16);

  if (rebuilt) {
    goalSlotsSignature = signature;
    goalSlotApplyKey = '';   // DOM از نو ساخته شد ⇒ چیدمان پویا باید دوباره اعمال شود
    goalSlotsEl.innerHTML = '';
    if (goalSlotsEl.dataset) goalSlotsEl.dataset.rowsKey = '';

    displayWords.forEach(word => {
      const group = document.createElement('span');
      group.className = 'obj-word';
      group.dataset.word = word;
      group.setAttribute('aria-label', `خانه‌های یک واژه‌ی ${toPersianNum(word.length)} حرفی`);
      for (let i = 0; i < word.length; i++) {
        const slot = document.createElement('i');
        slot.className = 'obj-slot';
        group.appendChild(slot);
      }
      goalSlotsEl.appendChild(group);
    });
  }

  goalSlotsEl.querySelectorAll('.obj-word').forEach(group => {
    const word = group.dataset.word;
    const filled = state.foundTargets.has(word);
    group.classList.toggle('is-done', filled);
    const slotEls = group.querySelectorAll('.obj-slot');

    if (!filled) {
      const letters = targetWordLetters(word);
      const clueSet = new Set(revealedClueIndices(word));
      slotEls.forEach((slot, i) => {
        slot.classList.remove('is-filled');
        if (clueSet.has(i)) {
          slot.classList.add('obj-slot--clue');
          slot.textContent = letters[i] || '';
        } else {
          slot.classList.remove('obj-slot--clue', 'fx-clue-pop');
          slot.textContent = '';
        }
      });
    } else {
      const hasClueSlots = Array.from(slotEls).some(slot => slot.classList.contains('obj-slot--clue'));
      if (rebuilt || hasClueSlots) {
        slotEls.forEach(slot => slot.classList.remove('obj-slot--clue', 'fx-clue-pop'));
        fillWordSlots(group, word, 0);
      }
    }
  });

  // اندازه‌ی پویای خانه‌ها + ردیف‌بندی + جاگیری مجدد تخته (کمپین)
  applyGoalSlotLayout();
}

// روشن کردن حروف یک واژه در لحظه‌ی نشستن گوی طلایی روی گروهش
function revealWordSlots(word) {
  const group = findGoalWordGroup(word);
  if (!group) return false;
  group.classList.add('is-done');
  group.setAttribute('aria-label', displayWord(word));
  if (state.revealedClues && typeof state.revealedClues === 'object') {
    delete state.revealedClues[normalizeWord(word)];
  }
  group.querySelectorAll('.obj-slot').forEach(slot => {
    slot.classList.remove('obj-slot--clue', 'fx-clue-pop');
  });
  fillWordSlots(group, word, 0);
  return true;
}

// مختصات مرکز گروه خانه‌های یک واژه (مقصد گوی طلایی)
function goalWordAnchor(word) {
  const cardRect = goalCardEl ? goalCardEl.getBoundingClientRect() : null;
  const fallback = cardRect
    ? { x: cardRect.left + cardRect.width * 0.5, y: cardRect.top + cardRect.height * 0.5 }
    : { x: window.innerWidth / 2, y: 64 };

  const group = findGoalWordGroup(word);
  if (!group) return fallback;
  const rect = group.getBoundingClientRect();
  if (!rect.width && !rect.height) return fallback;
  return { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
}

function noteSlotRevealStart() {
  slotRevealQueue += 1;
}

// پایان پرواز گوی: اگر تخته آرام است و همه‌ی خانه‌ها پر شده‌اند، مرحله بسته می‌شود
function noteSlotRevealDone() {
  slotRevealQueue = Math.max(0, slotRevealQueue - 1);
  if (slotRevealQueue === 0 && state.mode === 'IDLE') checkLevelCompletion();
}

// آیا همه‌ی واژه‌های هدف مرحله پیدا شده‌اند؟
function allTargetsFound() {
  const total = state.targetWords.length;
  if (!total) return false;
  return state.foundTargets.size >= total;
}

function updateHUD() {
  document.getElementById('hudLevelNum').textContent = toPersianNum(state.level);
  document.getElementById('hudCoins').textContent = toPersianNum(state.coins);
  document.getElementById('hudScore').textContent = toPersianNum(state.levelScore);
  document.getElementById('hudPiggyText').textContent =
    `${toPersianNum(state.piggyCount)}/${toPersianNum(PIGGY_CAPACITY)}`;

  // شمارنده‌ی سرصفحه‌ی کارت هدف: «واژه‌های معما (یافته / کل)» — اعداد داخل پیل پیشرفت
  const goalFoundEl = document.getElementById('goalFoundCount');
  const goalTotalEl = document.getElementById('goalTotalCount');
  if (goalFoundEl) goalFoundEl.textContent = toPersianNum(state.foundTargets.size);
  if (goalTotalEl) goalTotalEl.textContent = toPersianNum(state.targetWords.length);

  // نوار پیشرفت ظریف قلک
  const piggyFill = document.getElementById('piggyFill');
  if (piggyFill) {
    piggyFill.style.transform = piggyFillTransform(state.piggyCount);
  }

  // پالس آماده‌بودن طلایی نشان خزانه فقط بر پایه‌ی شمار نمایشی (پس از نشستن پرواز)
  syncPiggyBadgeFullState();

  // خانه‌های خالی/پرشده‌ی واژه‌های هدف
  buildObjectiveSlots();

  updatePowerStates();
  syncMenuHUD();
  if (typeof syncTutorial === 'function') syncTutorial();
}

// حالت بصری «سکه کافی نیست» برای دکمه‌های قدرت (فقط ظاهری، منطق بازی دست‌نخورده)
// هزینه‌ها از پیکربندی اقتصاد (js/economy.js) خوانده می‌شوند تا یک منبع حقیقت باشند.
const POWER_COSTS = {
  btnReveal: POWER_UP_COSTS.reveal,
  btnHint: POWER_UP_COSTS.hint,
  btnShuffle: POWER_UP_COSTS.shuffle
};
// آیا پیل قیمت «کشف حرف» اکنون در حالت رایگان است؟ (پیش‌فرض = دست‌نخورده)
let revealPillIsFree = false;

// پیل قیمت «کشف حرف»: با موجودی رایگان، نشانِ زمردی-زرینِ «رایگان (N)»؛ با صفر شدن
// موجودی، دقیقاً همان پیل ۴۰ سکه‌ی پیشین بازمی‌گردد. در حالت پیش‌فرض DOM لمس نمی‌شود.
function syncFreeRevealPill(freeReveals) {
  const isFree = freeReveals > 0;
  if (!revealPillIsFree && !isFree) return;
  const btn = document.getElementById('btnReveal');
  const badge = btn && btn.querySelector('.cost-badge');
  if (!badge) return;
  if (revealPillIsFree !== isFree) {
    revealPillIsFree = isFree;
    badge.classList.toggle('is-free', isFree);
    const icon = badge.querySelector('.coin-mini');
    if (icon) icon.classList.toggle('is-hidden', isFree);
  }
  // برچسب دسترس‌پذیری همیشه تعداد زنده را می‌گوید
  btn.setAttribute('aria-label', isFree
    ? `کشف حرف — رایگان (${toPersianNum(freeReveals)} کشف رایگان باقی‌مانده)`
    : `کشف حرف — آشکارسازی ۱ تا ۲ حرف راهنما در کارت هدف (${toPersianNum(POWER_UP_COSTS.reveal)} سکه)`);
  const label = badge.querySelector('b');
  if (label) label.textContent = isFree
    ? `رایگان (${toPersianNum(freeReveals)})`
    : toPersianNum(POWER_UP_COSTS.reveal);
}

// نشان «رایگان» روی دکمه‌ی «چینش مجدد» تا وقتی چینش رایگانِ همین مرحله مصرف نشده است.
function syncShuffleFreeBadge() {
  const btn = document.getElementById('btnShuffle');
  if (!btn) return;
  const free = state.freeShuffleAvailable === true &&
    !(typeof isDailyGoldenActive === 'function' && isDailyGoldenActive());
  btn.classList.toggle('has-free-shuffle', free);
  const badge = document.getElementById('btnShuffleFreeBadge') || btn.querySelector('.free-stage-badge');
  if (badge) {
    badge.hidden = !free;
    badge.classList.toggle('is-on', free);
  }
}

function updatePowerStates() {
  const freeReveals = typeof getFreeReveals === 'function' ? getFreeReveals() : 0;
  Object.keys(POWER_COSTS).forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    // «کشف حرف» با موجودی رایگان، حتی با سکه‌ی کم قفل بصری نمی‌شود
    const covered = id === 'btnReveal' && freeReveals > 0;
    el.classList.toggle('is-locked', !covered && state.coins < POWER_COSTS[id]);
  });
  syncFreeRevealPill(freeReveals);
  syncShuffleFreeBadge();
}

/* ── قرص شناور کمک ویدیویی: «▶ تماشا» فشرده، حداکثر ۲ بار در هر مرحله ──────
 * هنگام کمبود سکه (پس از سنجش قابلیت اجرا در board-engine.js) به‌جای مودال
 * تمام‌صفحه، همین کپسول کوچک بالای داک قدرت می‌نشیند و تخته را قفل نمی‌کند.
 * تماشای کامل ⇒ شمارنده‌ی مرحله +۱ و اجرای همان قدرت با {free:true} و صفر سکه؛
 * لغو ⇒ هیچ جایزه‌ای و هیچ مصرفی از سقف. سقف در charkhvazheh_cache می‌ماند.
 * ======================================================================*/
const REWARDED_BOOSTER_PILL_MS = 6500;   // بستن نرم خودکار (هنگام لمس متوقف می‌شود)
const REWARDED_BOOSTER_META = Object.freeze({
  reveal: Object.freeze({ cost: POWER_UP_COSTS.reveal, title: 'کشف حرف رایگان!' }),
  hint: Object.freeze({ cost: POWER_UP_COSTS.hint, title: 'راهنمای رایگان!' }),
  shuffle: Object.freeze({ cost: POWER_UP_COSTS.shuffle, title: 'چینش مجدد رایگان!' })
});
let rewardedPillBooster = null;   // قدرتِ در انتظارِ قرص («reveal» | «hint» | «shuffle»)
let rewardedPillTimer = null;
let rewardedPillWired = false;
let rewardedPillBusy = false;

function rewardedBoosterStageCap() {
  return typeof MAX_STAGE_REWARDED_ADS === 'number' && MAX_STAGE_REWARDED_ADS > 0
    ? MAX_STAGE_REWARDED_ADS
    : 2;
}

function getStageRewardedAds() {
  return normalizeStageRewardedAds(state.stageRewardedAds);
}

function rewardedPillEl(id) {
  try {
    if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
      return document.getElementById(id) || null;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function pauseRewardedPillTimer() {
  if (rewardedPillTimer) { clearTimeout(rewardedPillTimer); rewardedPillTimer = null; }
}

function armRewardedPillTimer() {
  pauseRewardedPillTimer();
  rewardedPillTimer = setTimeout(() => {
    rewardedPillTimer = null;
    hideRewardedBoosterPill();
  }, REWARDED_BOOSTER_PILL_MS);
}

function hideRewardedBoosterPill() {
  pauseRewardedPillTimer();
  rewardedPillBooster = null;
  const pill = rewardedPillEl('rewardedBoosterPill');
  if (!pill) return;
  try { if (pill.classList) pill.classList.remove('is-on'); } catch (e) { /* ignore */ }
  try { pill.hidden = true; } catch (e) { /* ignore */ }
  try { if (typeof pill.setAttribute === 'function') pill.setAttribute('aria-hidden', 'true'); } catch (e) { /* ignore */ }
}

function claimRewardedPillVault() {
  hideRewardedBoosterPill();
  if (typeof breakPiggyBank === 'function' && state.piggyCount >= PIGGY_CAPACITY) {
    breakPiggyBank();
  }
}

// سیم‌کشی تنبل و یک‌باره‌ی قرص (در محیط Node/VM با DOM ناقص هرگز نمی‌ترکد)
function wireRewardedBoosterPill() {
  if (rewardedPillWired) return;
  rewardedPillWired = true;
  const pill = rewardedPillEl('rewardedBoosterPill');
  const watch = rewardedPillEl('rewardedPillWatch');
  const vault = rewardedPillEl('rewardedPillVault');
  const on = (el, type, cb) => {
    try { if (el && typeof el.addEventListener === 'function') el.addEventListener(type, cb); } catch (e) { /* ignore */ }
  };
  on(watch, 'click', () => { watchRewardedBoosterPill(); });
  on(vault, 'click', e => {
    try { if (e && typeof e.stopPropagation === 'function') e.stopPropagation(); } catch (err) { /* ignore */ }
    claimRewardedPillVault();
  });
  if (pill) {
    // تایمرِ بستن خودکار هنگام لمس قرص مکث می‌کند و با رها شدن از نو بسته می‌شود
    on(pill, 'pointerdown', pauseRewardedPillTimer);
    on(pill, 'touchstart', pauseRewardedPillTimer);
    const resume = () => { if (rewardedPillBooster) armRewardedPillTimer(); };
    on(pill, 'pointerup', resume);
    on(pill, 'pointercancel', resume);
    on(pill, 'pointerleave', resume);
    on(pill, 'touchend', resume);
    on(pill, 'touchcancel', resume);
  }
  // لمس بیرون قرص (آغاز کشیدن روی تخته هم همین است) قرص را بی‌درنگ می‌بندد
  try {
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', e => {
        if (!rewardedPillBooster) return;
        const p = rewardedPillEl('rewardedBoosterPill');
        if (p && e && e.target && typeof p.contains === 'function' && !p.contains(e.target)) {
          hideRewardedBoosterPill();
        }
      }, true);
    }
  } catch (e) { /* ignore */ }
}

function showRewardedBoosterPill(boosterType) {
  const meta = REWARDED_BOOSTER_META[boosterType];
  const pill = rewardedPillEl('rewardedBoosterPill');
  if (!meta || !pill) return false;
  wireRewardedBoosterPill();
  rewardedPillBooster = boosterType;
  try { pill.dataset.boosterType = boosterType; } catch (e) { /* ignore */ }
  try {
    if (pill.classList) {
      ['reveal', 'hint', 'shuffle'].forEach(t => pill.classList.toggle(`is-${t}`, t === boosterType));
    }
  } catch (e) { /* ignore */ }
  const title = rewardedPillEl('rewardedPillTitle');
  if (title) title.textContent = meta.title;
  const costEl = rewardedPillEl('rewardedPillCost');
  if (costEl) costEl.textContent = toPersianNum(meta.cost);
  const quota = rewardedPillEl('rewardedPillQuota');
  if (quota) {
    const cap = rewardedBoosterStageCap();
    quota.textContent = `${toPersianNum(cap - getStageRewardedAds())}/${toPersianNum(cap)}`;
  }
  // روبان باریک خزانه فقط وقتی خزانه پر است (۸/۸) روی لبه‌ی بالایی قرص می‌نشیند
  const vault = rewardedPillEl('rewardedPillVault');
  if (vault) {
    const full = state.piggyCount >= PIGGY_CAPACITY;
    try { vault.hidden = !full; } catch (e) { /* ignore */ }
    try { if (vault.classList) vault.classList.toggle('is-on', full); } catch (e) { /* ignore */ }
  }
  try { pill.hidden = false; } catch (e) { /* ignore */ }
  try { if (typeof pill.setAttribute === 'function') pill.setAttribute('aria-hidden', 'false'); } catch (e) { /* ignore */ }
  try {
    if (pill.classList) {
      pill.classList.remove('is-on', 'is-pop');
      void pill.offsetWidth;
      pill.classList.add('is-on', 'is-pop');
    }
  } catch (e) { /* ignore */ }
  armRewardedPillTimer();
  return true;
}

// دروازه‌ی کمبود سکه: زیر سقف ⇒ «pill»؛ روی سقف ⇒ پیام کوتاه سقف و «cap» (بدون تبلیغ)
function offerRewardedBooster(boosterType) {
  if (!REWARDED_BOOSTER_META[boosterType]) return false;
  if (getStageRewardedAds() >= rewardedBoosterStageCap()) {
    hideRewardedBoosterPill();
    showToast('سکه کافی نیست — سقف کمک ویدیویی این مرحله تکمیل شده', 'warn');
    return 'cap';
  }
  return showRewardedBoosterPill(boosterType) ? 'pill' : false;
}

async function watchRewardedBoosterPill() {
  const booster = rewardedPillBooster;
  const meta = booster ? REWARDED_BOOSTER_META[booster] : null;
  if (!meta || rewardedPillBusy) return false;
  if (getStageRewardedAds() >= rewardedBoosterStageCap()) {
    hideRewardedBoosterPill();
    showToast('سکه کافی نیست — سقف کمک ویدیویی این مرحله تکمیل شده', 'warn');
    return false;
  }
  rewardedPillBusy = true;
  hideRewardedBoosterPill();
  let result = null;
  try {
    if (typeof AdManager !== 'undefined' && AdManager && typeof AdManager.showRewardedAd === 'function') {
      result = await AdManager.showRewardedAd({ placement: `booster_${booster}`, boosterType: booster });
    }
  } catch (e) { result = null; }
  rewardedPillBusy = false;
  if (result && result.rewarded === true) {
    state.stageRewardedAds = Math.min(rewardedBoosterStageCap(), getStageRewardedAds() + 1);
    flushProgress();   // مصرف سقف ویدیویی بی‌درنگ روی دیسک می‌نشیند
    if (booster === 'reveal') triggerRevealWord({ free: true });
    else if (booster === 'hint') triggerHint({ free: true });
    else if (booster === 'shuffle') triggerShuffle({ free: true });
    return true;
  }
  showToast('برای کمک رایگان، ویدیو باید تا پایان پخش شود', 'info');
  return false;
}

// مکث جشن پایان مرحله: کل آبشار (قفل ← شکستن ← سقوط) و نشستن گوی‌های طلایی
// کاملاً تمام شده و خانه‌های هدف پر شده‌اند؛ تازه آن‌وقت جشن پایانی چهارحالته
// آغاز می‌شود و بلافاصله پس از آن مودال پیروزی باز می‌شود.
const VICTORY_PAUSE_MS = 2650;    // طول جشن پایانی (پنجره‌ی ۲۶۵۰ تا ۲۹۰۰ms)
const FINALE_FALLBACK_MS = 3400;  // سقف قطعی: مودال پیروزی همیشه باز می‌شود
let victoryTimer = null;
let pendingVictory = null;
let finaleFinished = false;

// موسیقی پیروزی (assets/victory.mp3 از طریق MusicController): در لحظه‌ی باز
// شدن مودال پیروزی از صفر پخش می‌شود؛ فانفار سنتزی فقط جایگزینِ زمان
// خاموش‌بودن/در دسترس نبودن موسیقی است تا دو ملودی با هم رقابت نکنند.
let victoryFallbackPlayed = false;
function preloadVictoryMusic() {
  try {
    if (typeof MusicController !== 'undefined' && MusicController &&
        typeof MusicController.preloadVictory === 'function') {
      MusicController.preloadVictory();
    }
  } catch (err) { /* موسیقی اختیاری است و هرگز نباید جریان بازی را قطع کند */ }
}
function victoryMusicWillPlay() {
  try {
    return typeof MusicController !== 'undefined' && MusicController &&
      typeof MusicController.canPlayVictory === 'function' && MusicController.canPlayVictory() === true;
  } catch (err) { return false; }
}
function startVictoryMusic(opts) {
  const o = opts || {};
  let played = false;
  try {
    if (typeof MusicController !== 'undefined' && MusicController &&
        typeof MusicController.playVictory === 'function') {
      played = MusicController.playVictory() === true;
    }
  } catch (err) { played = false; }
  if (!played && o.fallbackFanfare && typeof SFX !== 'undefined' && SFX &&
      typeof SFX.victoryFanfare === 'function') {
    try { SFX.victoryFanfare(); } catch (err) { /* ignore */ }
  }
  return played;
}
function stopVictoryMusic(fadeMs) {
  try {
    if (typeof MusicController !== 'undefined' && MusicController &&
        typeof MusicController.stopVictory === 'function') {
      MusicController.stopVictory(fadeMs != null ? { fadeMs: fadeMs } : undefined);
    }
  } catch (err) { /* ignore */ }
}

// Presentation-only, session-local assistance history; never serialized into game saves.
let victoryAssistanceUsed = 0;
let pendingVictoryAssistance = 0;
const loadLevelForVictoryPresentation = loadLevel;
loadLevel = function (level, nonce, options) {
  const result = loadLevelForVictoryPresentation.apply(this, arguments);
  // A resumed stage has incomplete session history: do not claim an unassisted clear.
  victoryAssistanceUsed = options && options.keepProgress ? 1 : 0;
  if (activeScreen === 'game' && typeof maybeShowLevelTwoMicroTip === 'function') {
    maybeShowLevelTwoMicroTip(level, options);
  }
  return result;
};
function noteVictoryAssistance() {
  victoryAssistanceUsed += 1;
}
let victoryCountFrames = [];
function stopVictoryCounts() {
  victoryCountFrames.forEach(cancelAnimationFrame);
  victoryCountFrames = [];
}
function animateVictoryCount(element, value, coins = false) {
  const format = n => coins ? `+${toPersianNum(n)} سکه` : toPersianNum(n);
  // Start positive rewards at one: even the first animation frame must never show +۰.
  const first = coins ? 1 : 0;
  element.textContent = format(prefersReducedMotion() ? value : first);
  if (prefersReducedMotion()) return;
  const start = performance.now();
  const tick = now => {
    const progress = Math.min(1, (now - start) / 720);
    element.textContent = format(Math.round(first + (value - first) * (1 - Math.pow(1 - progress, 3))));
    if (progress < 1) victoryCountFrames.push(requestAnimationFrame(tick));
  };
  victoryCountFrames.push(requestAnimationFrame(tick));
}

// احترام به تنظیم «کاهش حرکت» سیستم‌عامل
// (MediaQueryList یک‌بار ساخته می‌شود: boardMotionActive هر فریم آن را می‌پرسد)
let reducedMotionQuery = null;
let reducedMotionKnown = false;

function prefersReducedMotion() {
  if (reducedMotionKnown) return reducedMotionQuery ? reducedMotionQuery.matches : false;
  reducedMotionKnown = true;
  try {
    reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  } catch (err) {
    reducedMotionQuery = null;
  }
  return reducedMotionQuery ? reducedMotionQuery.matches : false;
}

// اجرای جشن پایانی و باز کردن قطعی مودال پیروزی پس از آن (دقیقاً یک‌بار)
function scheduleVictoryFinale() {
  finaleFinished = false;
  const finish = () => {
    if (finaleFinished) return;
    finaleFinished = true;
    if (victoryTimer) {
      clearTimeout(victoryTimer);
      victoryTimer = null;
    }
    endFinale();
    openVictoryModal();
  };

  victoryTimer = setTimeout(finish, FINALE_FALLBACK_MS);

  // کاهش حرکت ⇒ جشن بی‌درنگ رد می‌شود و مودال فوراً باز می‌شود
  if (prefersReducedMotion()) {
    finish();
    return;
  }

  runFinale(pickFinaleStyle(), finish);
}

function checkLevelCompletion() {
  if (state.mode === 'VICTORY' || state.mode === 'VICTORY_WAIT') return;
  // تا گوی‌های در راه ننشینند، مرحله بسته نمی‌شود (تا حروف در کارت دیده شوند)
  if (slotRevealQueue > 0) return;
  // هدف مرحله: پر شدن همه‌ی خانه‌های واژه‌های هدف
  if (!allTargetsFound()) return;

  const cfg = getLevelConfig(state.level);
  // اشتراک زرّین: ۱.۵× سکه‌ی پایان مرحله‌ی کمپین (گرد‌شده)؛ بدون اشتراک همان عدد پیشین
  const baseReward = cfg.reward;
  const stageReward = typeof getVipStageCoins === 'function' ? getVipStageCoins(baseReward) : baseReward;
  pendingVictory = {
    level: state.level,
    reward: stageReward,
    vipBoost: stageReward !== baseReward,
    isMilestone: state.level % 5 === 0,
    solved: state.foundTargets.size,
    total: state.targetWords.length,
    bonus: state.stageBonusWords.length,
    score: state.levelScore
  };
  pendingVictoryAssistance = victoryAssistanceUsed;
  victoryFallbackPlayed = false;
  // واکشی زودهنگام استینگ پیروزی در مکث جشن تا لحظه‌ی باز شدن مودال بی‌درنگ باشد
  preloadVictoryMusic();

  // ۱) قفل ورودی تخته: در مکث جشن هیچ لغزش اضافه‌ای پذیرفته نمی‌شود
  state.mode = 'VICTORY_WAIT';
  lockBoardInput();
  // توقف قطعی کرنومتر چالش روزانه در همان لحظه‌ی حل (پیش از مکث جشن)
  if (typeof onDailyPuzzleSolved === 'function') {
    try {
      onDailyPuzzleSolved();
    } catch (err) {
      console.error('[چرخ‌واژه] توقف کرنومتر چالش روزانه ناموفق بود:', err);
    }
  }

  // چالش شبانه: گاوصندوق شاهانه جشن پیروزی را اجرا می‌کند؛ پس از چرخش
  // سه‌بعدی در و مکث گنجینه، مودال نتیجه‌ی شبانه باز می‌شود.
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive() &&
      typeof scheduleDailyVaultVictory === 'function' && scheduleDailyVaultVictory()) {
    return;
  }

  // ۲) ضرب‌آهنگ جشن: درخشش طلایی کارت هدف، کاغذرنگی و فنفار پیروزی
  try {
    pulseStageClearCard(VICTORY_PAUSE_MS);
    const L = getBoardLayout();
    const center = boardToViewport(L.W / 2, L.H / 2);
    fxConfetti({ x: center.x, y: center.y });
    // وقتی موسیقی روشن است assets/victory.mp3 قهرمان صوتی پیروزی است؛
    // فانفار کوتاه سنتزی فقط هنگام خاموشی/نبود موسیقی جایگزین می‌شود.
    if (!victoryMusicWillPlay()) {
      victoryFallbackPlayed = true;
      SFX.victoryFanfare();
    }
    triggerHaptic('success');   // پیروزی مرحله
  } catch (err) {
    console.error('[چرخ‌واژه] جلوه‌های پیروزی ناموفق بود:', err);
  }

  // پاداش و پیشرفت همین‌جا ثبت می‌شوند تا با بستن صفحه در مکث از دست نروند.
  // پیشرفت واژه‌های هدف و قفل واژه‌ها به مرحله‌ی تمام‌شده تعلق دارند؛
  // loadLevel بعدی هر دو را از صفر شروع می‌کند.
  if (state.practiceLevel != null) {
    // تمرین امن: نه سکه و نه پیشرفت؛ تنها جشن پایان مرحله‌ی تمرینی
    pendingVictory.reward = 0;
    if (!(typeof isDailyMode === 'function' && isDailyMode())) {
      showToast('پایان تمرین • پاداش و پیشرفتی ثبت نشد', 'info');
    }
  } else {
    rememberTargetWords(state.targetWords);
    state.coins += pendingVictory.reward + (pendingVictory.isMilestone ? MILESTONE_STAGE_REWARD : 0);
    state.level += 1;
    flushProgress();   // پایان مرحله: پیشرفت بی‌درنگ روی دیسک می‌نشیند
    // مرحله‌ی کمپین → لیگ هفتگی (js/weekly-league.js)
    if (typeof onLeagueCampaignLevelComplete === 'function') {
      onLeagueCampaignLevelComplete(pendingVictory.level);
    }
  }

  // ۳) جشن پایانی چهارحالته روی کاشی‌های زرینِ حل‌شده، سپس مودال پیروزی
  scheduleVictoryFinale();
}

// Short, conversational praise tied only to facts captured for this stage.
// Every line comes verbatim from the handcrafted VictoryCopy pools
// (js/victory-copy.js) through an anti-repeat shuffle-bag selector.
function selectVictoryPresentation(summary) {
  const clean = summary.assistanceUsed === 0;
  const tier = clean ? (summary.bonus >= 1 || summary.level % 5 === 0 ? 3 : 2) : 1;
  const copy = VictoryCopy.selectVictoryCopy({
    level: summary.level,
    bonusWordsFound: summary.bonus,
    isChestMilestone: summary.isMilestone,
    isMajorMilestone: summary.level >= 10 && summary.level % 10 === 0
  });
  const hasCoins = summary.reward > 0;
  return {
    tier,
    category: copy.category,
    headline: copy.title,
    praise: copy.sub,
    rank: copy.chip,
    // Zero-coin practice sessions show a calm neutral capsule label, never +۰.
    highlight: hasCoins ? '' : 'تمرین آزاد',
    hasCoins
  };
}

// ============================================================================
// دانستنی تاریخی («تاریخِ لقمه‌ای»): کارت فشرده‌ی مراحل مضرب ۵ کمپین (۵، ۱۰، ...، ۲۰۰)
// ----------------------------------------------------------------------------
// داده و قواعد انتخاب در js/historical-facts.js (ماژول HistoricalFacts) است.
// در مراحل غیرمضرب ۵ و چالش شبانه کارت کاملاً پنهان می‌ماند و چیدمان کلاسیک دست‌نخورده است.
// ============================================================================
const HISTORICAL_FACT_BADGE_MS = 1800;
let historicalFactBadgeTimer = null;

// انتخاب خالص دانستنی برای خلاصه‌ی پیروزی (بدون دست‌کاری DOM)
function getVictoryHistoricalFact(summary) {
  if (typeof HistoricalFacts === 'undefined') return null;
  const src = summary && typeof summary === 'object' ? summary : {};
  if (src.isDaily || src.isDailyMode) return null;
  if (typeof isDailyMode === 'function' && isDailyMode()) return null;
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return null;
  const level = Number(src.level);
  if (!Number.isInteger(level) || level < 1 || level % 5 !== 0) return null;
  return HistoricalFacts.getMilestoneFact(level);
}

function hideVictoryHistoricalFact() {
  const card = document.getElementById('historicalFactCard');
  const modal = document.getElementById('victoryModal');
  if (card) {
    card.classList.add('hidden');
    card.hidden = true;
    card.classList.remove('is-visible');
    if (card.dataset) delete card.dataset.factId;
  }
  if (modal && modal.classList) modal.classList.remove('has-fact-card');
  const badge = document.getElementById('historicalFactCopiedBadge');
  if (badge) badge.classList.remove('is-visible');
  const label = document.getElementById('historicalFactShareLabel');
  if (label) label.textContent = 'ارسال';
  if (historicalFactBadgeTimer) {
    clearTimeout(historicalFactBadgeTimer);
    historicalFactBadgeTimer = null;
  }
}

function showHistoricalFactCopiedFeedback() {
  const badge = document.getElementById('historicalFactCopiedBadge');
  if (badge) badge.classList.add('is-visible');
  if (historicalFactBadgeTimer) clearTimeout(historicalFactBadgeTimer);
  historicalFactBadgeTimer = setTimeout(() => {
    historicalFactBadgeTimer = null;
    if (badge) badge.classList.remove('is-visible');
  }, HISTORICAL_FACT_BADGE_MS);
}

// پر کردن کارت دانستنی و نمایش آن در مایل‌استون‌های کمپین؛ در غیر این صورت پنهانش می‌کند
function renderVictoryHistoricalFact(summary) {
  const card = document.getElementById('historicalFactCard');
  if (!card) return null;
  const fact = getVictoryHistoricalFact(summary);
  if (!fact) {
    hideVictoryHistoricalFact();
    return null;
  }

  const modal = document.getElementById('victoryModal');
  const eraEl = document.getElementById('historicalFactEra');
  const textEl = document.getElementById('historicalFactText');
  const badge = document.getElementById('historicalFactCopiedBadge');

  if (eraEl) eraEl.textContent = fact.badge;
  if (textEl) textEl.textContent = fact.text;
  if (card.dataset) {
    card.dataset.factId = fact.id;
    card.dataset.eraIndex = String(fact.eraIndex);
  }
  card.classList.remove('hidden');
  card.hidden = false;
  card.classList.add('is-visible');
  if (modal && modal.classList) modal.classList.add('has-fact-card');
  if (badge) badge.classList.remove('is-visible');
  const label = document.getElementById('historicalFactShareLabel');
  if (label) label.textContent = 'ارسال';
  if (historicalFactBadgeTimer) {
    clearTimeout(historicalFactBadgeTimer);
    historicalFactBadgeTimer = null;
  }

  if (typeof HistoricalFacts.markFactSeen === 'function') {
    try { HistoricalFacts.markFactSeen(fact.id); } catch (err) { /* optional */ }
  }
  bindHistoricalFactEvents();
  return fact;
}

function legacyCopyHistoricalFactText(text) {
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
    if (typeof document.body === 'object' && document.body == null) return false;
    if (typeof document.execCommand !== 'function') return false;
    const host = document.body || document.documentElement;
    if (!host || typeof host.appendChild !== 'function') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    if (area.style) area.style.position = 'fixed';
    host.appendChild(area);
    if (typeof area.select === 'function') area.select();
    const ok = document.execCommand('copy');
    if (typeof area.remove === 'function') area.remove();
    else if (typeof host.removeChild === 'function') host.removeChild(area);
    return !!ok;
  } catch (err) {
    return false;
  }
}

function copyHistoricalFactToClipboard(text) {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      return Promise.resolve(nav.clipboard.writeText(text)).then(
        () => true,
        () => legacyCopyHistoricalFactText(text)
      );
    } catch (err) {
      return Promise.resolve(legacyCopyHistoricalFactText(text));
    }
  }
  return Promise.resolve(legacyCopyHistoricalFactText(text));
}

// یک‌ضربه ارسال یا کپی دانستنی؛ خروجی Promise<string|null> برای تست و بازخورد دقیق است
function shareHistoricalFact() {
  if (typeof HistoricalFacts === 'undefined') return Promise.resolve(null);
  const card = document.getElementById('historicalFactCard');
  if (!card || card.hidden || card.classList.contains('hidden')) return Promise.resolve(null);
  const textEl = document.getElementById('historicalFactText');
  const factText = textEl ? String(textEl.textContent || '').trim() : '';
  if (!factText) return Promise.resolve(null);
  const shareText = HistoricalFacts.formatShareText(factText);

  const finishCopy = () => copyHistoricalFactToClipboard(shareText).then(ok => {
    if (ok) showHistoricalFactCopiedFeedback();
    return ok ? 'copied' : null;
  });

  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (nav && typeof nav.share === 'function') {
    let pendingShare;
    try {
      pendingShare = nav.share({ title: 'چرخ‌واژه', text: shareText });
    } catch (err) {
      return finishCopy();
    }
    return Promise.resolve(pendingShare).then(
      () => 'shared',
      err => {
        // انصراف کاربر (AbortError) نباید به‌زور کلیپ‌بورد را پر کند؛ خطاهای فنی در کپی می‌شوند
        if (err && (err.name === 'AbortError' || err.code === 20)) return null;
        return finishCopy();
      }
    );
  }
  return finishCopy();
}

function bindHistoricalFactEvents() {
  const btn = document.getElementById('historicalFactShareBtn');
  if (!btn || typeof btn.addEventListener !== 'function') return;
  if (btn.dataset && btn.dataset.hfBound === '1') return;
  if (btn.dataset) btn.dataset.hfBound = '1';
  btn.addEventListener('click', e => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    shareHistoricalFact();
  });
}

// پر کردن مودال پیروزی و باز کردن نرم آن (پس از پایان مکث جشن)
function openVictoryModal() {
  // باز شدن جشن/مودال پیروزی: هر راهنما و بنر فعال کاملاً پاک می‌شود
  if (typeof clearHintUI === 'function') clearHintUI();
  victoryTimer = null;
  const summary = pendingVictory;
  pendingVictory = null;
  if (!summary) return;

  state.mode = 'VICTORY';
  // چالش روزانه: به‌جای مودال پیروزی کمپین، کارت رکورد سلطنتی باز می‌شود
  if (typeof handleDailyVictory === 'function' && handleDailyVictory(summary)) return;

  stopVictoryCounts();
  const presentation = selectVictoryPresentation({ ...summary, assistanceUsed: pendingVictoryAssistance });
  const modal = document.getElementById('victoryModal');
  modal.dataset.tier = presentation.tier;
  modal.dataset.category = presentation.category;
  document.getElementById('victoryEyebrow').textContent = `مرحله ${toPersianNum(summary.level)}`;
  document.getElementById('victoryTitle').textContent = presentation.headline;
  const coins = document.getElementById('victoryCoins');
  const banner = document.getElementById('victoryRewardPill');
  banner.classList.toggle('is-prestige', !presentation.hasCoins);
  if (presentation.hasCoins) animateVictoryCount(coins, summary.reward, true);
  else coins.textContent = presentation.highlight;
  const vipBadge = document.getElementById('victoryVipBadge');
  if (vipBadge) vipBadge.hidden = !summary.vipBoost || !presentation.hasCoins;
  // لیگ هفتگی: چیپ امتیاز لیگ فقط در پیروزی واقعی کمپین (هرگز در تمرین)
  const leagueChip = document.getElementById('victoryLeagueChip');
  if (leagueChip) {
    const leaguePoints = (typeof window !== 'undefined' && window.CharkhLeague && window.CharkhLeague.points)
      ? Math.max(0, Math.floor(Number(window.CharkhLeague.points.level) || 0))
      : 120;
    const isPracticeWin = Number(summary.reward) === 0 ||
      (typeof state !== 'undefined' && state && state.practiceLevel != null);
    const showLeagueChip = !isPracticeWin && leaguePoints > 0;
    leagueChip.hidden = !showLeagueChip;
    leagueChip.classList.toggle('hidden', !showLeagueChip);
    if (showLeagueChip) leagueChip.textContent = `★ +${toPersianNum(leaguePoints)} امتیاز لیگ`;
  }
  document.getElementById('victoryRankBadge').textContent = presentation.rank;
  document.getElementById('victoryPraise').textContent = presentation.praise;

  // ردیف قرص‌های خلاصه‌ی مرحله
  document.getElementById('sumTargets').textContent =
    `${toPersianNum(summary.solved)} / ${toPersianNum(summary.total)}`;
  document.getElementById('sumBonus').textContent = toPersianNum(summary.bonus);
  animateVictoryCount(document.getElementById('sumScore'), summary.score);

  const chestRow = document.getElementById('milestoneChestRow');
  if (summary.isMilestone && chestRow) {
    const milestoneCoinsEl = chestRow.querySelector('span:last-child');
    if (milestoneCoinsEl) milestoneCoinsEl.textContent = `+${toPersianNum(MILESTONE_STAGE_REWARD)} سکه`;
    chestRow.classList.remove('hidden');
    chestRow.classList.add('flex');
  } else if (chestRow) {
    chestRow.classList.add('hidden');
    chestRow.classList.remove('flex');
  }

  renderVictoryHistoricalFact({ ...summary, assistanceUsed: pendingVictoryAssistance });

  modal.classList.remove('hidden');
  modal.classList.add('flex', 'is-open');
  // موسیقی پیروزی دقیقاً هم‌زمان با باز شدن مودال از currentTime = 0 آغاز می‌شود
  startVictoryMusic({ fallbackFanfare: !victoryFallbackPlayed });
  syncOverlayState();

  syncMenuHUD();
}

function startNextLevel() {
  // بستن مودال پیروزی: استینگ طی ~۲۸۰ms محو، متوقف و به صفر بازگردانده می‌شود
  stopVictoryMusic(280);
  stopVictoryCounts();
  hideVictoryHistoricalFact();
  if (victoryTimer) {
    clearTimeout(victoryTimer);
    victoryTimer = null;
  }
  endFinale();
  pendingVictory = null;

  const modal = document.getElementById('victoryModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex', 'is-open');
  syncOverlayState();

  if (typeof clearHintUI === 'function') clearHintUI();
  else state.hint = null;
  state.mode = 'IDLE';

  // پایان تمرین امن: بازگشت به مرحله‌ی واقعی بازیکن با همان پیشرفت
  if (exitPracticeMode()) return;

  // مرحله‌ی تازه با مولد قطعی و اندازه‌ی شبکه‌ی جدید
  loadLevel(state.level, 0);
  syncMenuHUD();
}

// تاریخچه‌ی کوتاه واژه‌های کشف‌شده (برای آمار/ذخیره) — بدون هیچ رندر نواری
function addDiscoveredWordPill(word, score) {
  state.recentWords.unshift({ word, score });
  if (state.recentWords.length > 10) state.recentWords.pop();
}

// نوتیفیکیشن‌ها همیشه در فاصله‌ی میان کارت هدف و تخته بنشینند
function positionToastLayer() {
  const layer = document.getElementById('toastOverlay');
  if (!layer) return;
  // در بازی زیر کارت هدف؛ در منو زیر نوار وضعیت؛ در ریلز واژه زیر سربرگ شیشه‌ای
  const anchor = activeScreen === 'menu'
    ? document.querySelector('.menu-top')
    : activeScreen === 'reels'
      ? (document.getElementById('reelsHud') || document.getElementById('screenReels'))
      : document.querySelector('.objective-card');
  if (!anchor || typeof anchor.getBoundingClientRect !== 'function') return;
  layer.style.top = `${Math.round(anchor.getBoundingClientRect().bottom + 4)}px`;
}

function showToast(message, type = 'info') {
  // در صفحه‌ی بازی، پاپ‌آپ وضعیتِ شناور در مرکز صفحه پیام را نشان می‌دهد
  // (مستقل از بنر راهنما و بدون هیچ پیل متنی در پایین تخته)
  if (activeScreen === 'game' && showGameStatus(message, type)) return;

  positionToastLayer();
  const container = document.getElementById('toastOverlay');
  const el = document.createElement('div');
  // 'royal': پیام موفقیتِ فروشگاه زرّین — همان لاجورد و زرِ مودال‌های فروشگاه (css/royal-shop.css)
  const bgClass = type === 'gold'
    ? 'bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 border-white'
    : type === 'royal'
    ? 'shop-toast'
    : type === 'warn'
    ? 'bg-rose-600/95 text-white border-rose-300'
    : 'bg-teal-900/95 text-amber-200 border-amber-300/50';

  el.className = `${bgClass} border px-4 py-2 rounded-2xl shadow-xl text-xs font-black tracking-wide animate-[popIn_0.22s_ease]`;
  el.textContent = message;
  container.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

/* ── ریزآموزش یک‌باره‌ی مرحله ۲ (فصل ۱): یک خط راهنمای غیرمسدودکننده ─────
 * فقط نخستین ورود به مرحله ۲؛ با اولین لغزش یا پس از ۵ ثانیه خودش محو می‌شود. */
const L2_MICRO_TIP_MS = 5000;
let l2MicroTipEl = null;
let l2MicroTipTimer = null;

function dismissLevelTwoMicroTip() {
  if (l2MicroTipTimer) {
    clearTimeout(l2MicroTipTimer);
    l2MicroTipTimer = null;
  }
  if (l2MicroTipEl) {
    const el = l2MicroTipEl;
    l2MicroTipEl = null;
    if (el && typeof el.remove === 'function') el.remove();
    else if (el && el.parentNode && typeof el.parentNode.removeChild === 'function') el.parentNode.removeChild(el);
  }
}

function maybeShowLevelTwoMicroTip(levelNum, options) {
  if (Math.floor(Number(levelNum)) !== 2) return false;
  if (options && options.keepProgress) return false;
  if (state.l2TipSeen === true) return false;
  if (typeof isDailyGoldenActive === 'function' && isDailyGoldenActive()) return false;
  if (typeof activeScreen !== 'undefined' && activeScreen !== 'game') return false;
  state.l2TipSeen = true;
  if (typeof flushProgress === 'function') flushProgress();
  const container = document.getElementById('toastOverlay');
  if (!container || typeof document.createElement !== 'function') return false;
  dismissLevelTwoMicroTip();
  const el = document.createElement('div');
  el.className = 'l2-micro-tip';
  el.setAttribute('role', 'status');
  el.setAttribute('dir', 'rtl');
  el.textContent = 'ردیف‌ها و ستون‌ها رو بلغزون تا حروف کنار هم واژه بسازن! ✨';
  container.appendChild(el);
  positionToastLayer();
  l2MicroTipEl = el;
  l2MicroTipTimer = setTimeout(() => {
    l2MicroTipTimer = null;
    dismissLevelTwoMicroTip();
  }, L2_MICRO_TIP_MS);
  return true;
}


/* ============================================================================
 *  ۱۲.۵ — راهروهای بازخورد در #game-screen (بدون هیچ هم‌پوشانی)
 *  ----------------------------------------------------------------------------
 *  راهروهای کاملاً جدا، تا هیچ دو بازخوردی روی هم نیفتند:
 *    ۱) شکافِ بازِ میان لوح هدف و لبه‌ی بالای تخته
 *         ← اعلان آبشار (تک‌اسلات، ۸۵۰ms پاپ و محو) — هرگز نام واژه نیست
 *    ۲) پاپ‌آپ اقدامِ شناور در مرکز صفحه (fixed، z-index: 95، ~۱۳۵۰ms)
 *         ← پیام وضعیت «خزانه پر شد!» / بر زدن / کمبود سکه (تک‌اسلات و مستقل)
 *    ۳) روی پیل «امتیاز» در لوح هدف
 *         ← عدد امتیاز شناورِ ۱۶px که در ۶۵۰ms به پیل می‌رسد و محو می‌شود
 *    ۴) راهروی میان کرسی زرین و داک قدرت
 *         ← بنر راهنمای گام‌شمار (#hintBanner) با گره و استایل اختصاصی
 *    ۵) درست زیر پیل خزانه‌ی HUD (#piggyBadge / #piggyBtn)
 *         ← چیپ پذیرش خزانه‌ی واژه‌ی اضافه (Vault-Anchored Intake Chip)
 *
 *  هیچ پاپ‌آپ متنیِ واژه‌ی یافته‌ای وجود ندارد: واژه‌ی هدف هیچ متن، پیل یا
 *  بنری نمی‌گیرد (فقط درخشش کاشی‌ها و پر شدن خانه‌های طلایی لوح هدف) و
 *  واژه‌ی خزانه هیچ متنی روی تخته نمی‌گیرد — چیپ آن فقط زیر پیل خزانه
 *  می‌نشیند و به درون همان پیل جذب می‌شود.
 * ==========================================================================*/
const PRAISE_RIBBON_MS = 850;     // پاپ و محو نرم بنر ستایش
const SCORE_FLOAT_MS = 650;       // محو کامل عدد امتیاز شناور
const ACTION_TOAST_TOTAL_MS = 1350; // چرخه‌ی کامل پاپ‌آپ اقدامِ وسط صفحه
const ACTION_TOAST_EXIT_MS = 260;   // محوِ شناورِ رو به بالا (-10px) در پایان چرخه
const ACTION_TOAST_HOLD_MS = ACTION_TOAST_TOTAL_MS - ACTION_TOAST_EXIT_MS; // نمایش تا آغاز محو

// پالت گوی خزانه: غبارستاره‌ی طلاییِ گرم (عاج + طلای عتیقه) — بدون فیروزه‌ی نئونی
const TREASURE_SPARKS = ['253, 224, 71', '247, 201, 82'];
const TREASURE_TRAIL_KEY = 'trail|253, 224, 71';
const TREASURE_HALO_KEY = 'orb|253, 224, 71';


/* ── راهرو ۱: بنر ستایشِ تک‌اسلات در شکاف بالای تخته ───────────────────── */
let praiseRibbonEl = null;
let praiseRibbonTimer = null;

function ensurePraiseRibbon() {
  if (praiseRibbonEl && praiseRibbonEl.isConnected) return praiseRibbonEl;
  if (typeof document.createElement !== 'function' || typeof document.querySelector !== 'function') return null;
  const host = document.querySelector('#game-screen .board-stage');
  if (!host || typeof host.appendChild !== 'function') return null;
  const el = document.createElement('div');
  el.className = 'praise-ribbon';
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('dir', 'rtl');
  host.appendChild(el);
  praiseRibbonEl = el;
  return el;
}

function hidePraiseRibbon() {
  if (praiseRibbonTimer) { clearTimeout(praiseRibbonTimer); praiseRibbonTimer = null; }
  if (praiseRibbonEl) {
    praiseRibbonEl.classList.remove('is-on');
    praiseRibbonEl.textContent = '';          // هیچ متنِ کهنه‌ای در اسلات نمی‌ماند
  }
}

// تک‌اسلات: بنر تازه جای بنر قبلی را می‌گیرد، پس هرگز دو بنر هم‌زمان دیده نمی‌شوند
function showPraiseCallout(text) {
  if (!text) return;
  const el = ensurePraiseRibbon();
  if (!el) return;
  el.textContent = text;
  restartAnimationClass(el, 'is-on');
  if (praiseRibbonTimer) clearTimeout(praiseRibbonTimer);
  praiseRibbonTimer = setTimeout(() => {
    hidePraiseRibbon();
  }, PRAISE_RIBBON_MS);
}


/* ── هندسه‌ی کش‌شده‌ی راهروهای بازخورد ────────────────────────────────────
 * --hint-dock-h و شکاف‌های --fb-gap-* فقط در resize /
 * بارگذاری مرحله / باز شدن صفحه‌ی بازی یک‌بار اندازه‌گیری می‌شوند. پیش‌تر
 * refreshHintBanner() هر بار وسط بازی چند
 * getBoundingClientRect/offsetHeight صدا می‌زدند و همان، یک چیدمان اجباری
 * ۱۰ تا ۲۵ میلی‌ثانیه‌ای روی فریمِ «واژه پیدا شد» می‌ساخت.
 * همه‌ی خواندن‌ها در یک گذر و پیش از همه‌ی نوشتن‌ها انجام می‌شود.
 * ======================================================================*/
const feedbackGeometry = { valid: false, dockBand: 0 };

function invalidateFeedbackGeometry() {
  feedbackGeometry.valid = false;
}

function measureFeedbackGeometry() {
  const host = document.getElementById('game-screen');
  if (!host || !host.style || typeof host.style.setProperty !== 'function') return feedbackGeometry;
  if (typeof document.querySelector !== 'function') return feedbackGeometry;

  // ── گذر ۱: گره‌ها ──
  const card = document.querySelector('#game-screen .objective-card');
  const stage = document.querySelector('#game-screen .board-stage');
  const frame = document.querySelector('#game-screen .board-frame');
  const dock = document.querySelector('#game-screen .power-dock');

  // ── گذر ۲: همه‌ی خواندن‌ها، پشت سر هم ──
  const readRect = el => (el && typeof el.getBoundingClientRect === 'function'
    ? el.getBoundingClientRect() : null);
  const hostRect = readRect(host);
  const cardRect = readRect(card);
  const stageRect = readRect(stage);
  const frameRect = readRect(frame);
  const dockRect = readRect(dock);

  // ── گذر ۳: همه‌ی نوشتن‌ها ──
  if (hostRect && hostRect.height) {
    if (dockRect && dockRect.height) {
      const dockBand = hostRect.bottom - dockRect.top;
      if (isFinite(dockBand) && dockBand > 0) {
        feedbackGeometry.dockBand = dockBand;
        host.style.setProperty('--hint-dock-h', `${dockBand.toFixed(1)}px`);
      }
    }
    if (stageRect && frameRect && stageRect.height && frameRect.height) {
      const gapTop = frameRect.top - stageRect.top;          // شکافِ لوح هدف ← لبه‌ی بالای تخته
      const gapBottom = stageRect.bottom - frameRect.bottom; // شکافِ لبه‌ی پایین تخته ← کرسی زرین
      if (isFinite(gapTop) && isFinite(gapBottom)) {
        host.style.setProperty('--fb-gap-top', `${Math.max(0, gapTop).toFixed(1)}px`);
        host.style.setProperty('--fb-gap-bottom', `${Math.max(0, gapBottom).toFixed(1)}px`);
      }
    }
  }

  feedbackGeometry.valid = true;
  return feedbackGeometry;
}

/* واژه‌ی هدف هیچ روبان/پاپ‌آپ متنی نمی‌گیرد — این سامانه کاملاً حذف شد. */


/* ── راهرو ۳: عدد امتیاز شناورِ تک‌اسلات روی پیل «امتیاز» ─────────────── */
let scoreFloatEl = null;
let scoreFloatTimer = null;

function scorePillRect() {
  if (typeof document.querySelector !== 'function') return null;
  const pill = document.querySelector('#game-screen .obj-score');
  if (!pill || typeof pill.getBoundingClientRect !== 'function') return null;
  const rect = pill.getBoundingClientRect();
  return rect && rect.width && rect.height ? rect : null;
}

function hideFloatingScore() {
  if (scoreFloatTimer) { clearTimeout(scoreFloatTimer); scoreFloatTimer = null; }
  if (scoreFloatEl) scoreFloatEl.classList.remove('is-on');
}

// عدد فشرده‌ی طلایی که از لبه‌ی پایینی پیل «امتیاز» به درون آن بالا می‌رود و
// در ۶۵۰ms محو می‌شود؛ هرگز وارد شبکه‌ی سنگی نمی‌شود و پیش از پوشاندنِ
// رقم‌های خودِ پیل محو می‌گردد.
function showFloatingScore(gained) {
  if (!(gained > 0)) return;
  const pill = scorePillRect();
  if (!pill) return;
  const host = document.getElementById('game-screen');
  if (!host || typeof host.appendChild !== 'function' || typeof document.createElement !== 'function') return;

  if (!scoreFloatEl || !scoreFloatEl.isConnected) {
    const el = document.createElement('span');
    el.className = 'fx-score-float';
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('dir', 'ltr');
    host.appendChild(el);
    scoreFloatEl = el;
  }

  scoreFloatEl.textContent = `+${toPersianNum(gained)}`;
  scoreFloatEl.style.left = `${Math.round(pill.left + pill.width / 2)}px`;
  scoreFloatEl.style.top = `${Math.round(pill.bottom)}px`;   // زیرِ پیل، در نوارِ خالی
  restartAnimationClass(scoreFloatEl, 'is-on');

  if (scoreFloatTimer) clearTimeout(scoreFloatTimer);
  scoreFloatTimer = setTimeout(() => {
    if (scoreFloatEl) scoreFloatEl.classList.remove('is-on');
    scoreFloatTimer = null;
  }, SCORE_FLOAT_MS);
}


/* ── پاپ‌آپ وضعیت اقدام در مرکز صفحه (گرهی کاملاً مستقل از بنر راهنما) ────── */
let gameStatusToastEl = null;
let gameStatusTextEl = null;
let gameStatusIconEl = null;
let statusSlotTimer = null;
let statusClearTimer = null;

function ensureGameStatusToast() {
  if (gameStatusToastEl && gameStatusToastEl.isConnected !== false) return gameStatusToastEl;
  if (typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      typeof document.getElementById !== 'function') return null;
  const host = document.getElementById('game-screen');
  if (!host || typeof host.appendChild !== 'function') return null;

  const el = document.createElement('div');
  el.id = 'gameStatusToast';
  el.className = 'game-status-toast';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  el.setAttribute('dir', 'rtl');

  const icon = document.createElement('span');
  icon.className = 'gst-icon';
  icon.setAttribute('aria-hidden', 'true');
  el.appendChild(icon);

  const text = document.createElement('span');
  text.className = 'gst-text';
  el.appendChild(text);

  host.appendChild(el);
  gameStatusToastEl = el;
  gameStatusIconEl = icon;
  gameStatusTextEl = text;
  return el;
}

// محتوای پاپ‌آپ تا پایان محو شدن دست‌نخورده می‌ماند و سپس پاک می‌شود.
function hideStatusSlot() {
  if (statusSlotTimer) { clearTimeout(statusSlotTimer); statusSlotTimer = null; }
  const el = gameStatusToastEl;
  if (!el) return;
  el.classList.remove('is-on');

  if (statusClearTimer) clearTimeout(statusClearTimer);
  statusClearTimer = setTimeout(() => {
    statusClearTimer = null;
    if (!gameStatusToastEl || gameStatusToastEl.classList.contains('is-on')) return;
    if (gameStatusToastEl.dataset) delete gameStatusToastEl.dataset.actionKind;
    if (gameStatusTextEl) gameStatusTextEl.textContent = '';
  }, 320);
}

function armStatusSlot(holdMs) {
  const el = gameStatusToastEl;
  if (!el) return false;
  if (statusClearTimer) { clearTimeout(statusClearTimer); statusClearTimer = null; }
  restartAnimationClass(el, 'is-on');
  if (statusSlotTimer) clearTimeout(statusSlotTimer);
  statusSlotTimer = setTimeout(() => {
    statusSlotTimer = null;
    hideStatusSlot();
  }, holdMs);
  return true;
}

/* ── چیپ پذیرش خزانه‌ی واژه‌ی اضافه: فقط زیر پیل خزانه‌ی HUD ─────────────
 * هیچ متنِ واژه‌ای روی تخته، بالای کاشی‌ها یا پایین تخته ساخته نمی‌شود.
 * واژه‌ی خزانه یک جرقه‌ی نور طلاییِ بی‌متن (۳۲۰ms) از مرکز کاشی‌ها تا پیل
 * خزانه می‌فرستد و یک چیپ فشرده‌ی یاقوتِ نیمه‌شب/طلای عتیقه درست زیر همان
 * پیل (#piggyBadge / #piggyBtn) نشان می‌دهد: ظهور ۲۴۰ms ← مکث خوانا ۹۵۰ms
 * ← جذب به درون پیل ۳۲۰ms (مجموع ~۱۵۱۰ms). چند واژه در یک لغزش دقیقاً
 * یکی‌یکی (FIFO) و بدون هم‌پوشانی نمایش داده می‌شوند. فقط transform و
 * opacity انیمیت می‌شوند؛ همه‌ی گره‌ها و تایمرها در clearBonusWordFlights
 * (ریست مرحله/خروج) پاک می‌شوند. */
const VAULT_CHIP_EMERGE_MS = 240;
const VAULT_CHIP_HOLD_MS = 950;
const VAULT_CHIP_ABSORB_MS = 320;
const VAULT_CHIP_TOTAL_MS = VAULT_CHIP_EMERGE_MS + VAULT_CHIP_HOLD_MS + VAULT_CHIP_ABSORB_MS;
const VAULT_SPARK_MS = 320;
const BONUS_VAULT_EMERGE_MS = VAULT_CHIP_EMERGE_MS;
const BONUS_VAULT_HOLD_MS = VAULT_CHIP_HOLD_MS;
const BONUS_VAULT_ABSORB_MS = VAULT_CHIP_ABSORB_MS;
const BONUS_VAULT_TOTAL_MS = VAULT_CHIP_TOTAL_MS;
const bonusWordFlights = [];        // رکوردهای فعال + در صف (سازگار با پاک‌سازی قدیمی)
const bonusVaultQueue = [];         // صف FIFO واژه‌های خزانه‌ی در انتظار
let bonusVaultActive = null;        // چیپِ در حال نمایش (حداکثر یکی)

// مرکز کاشی‌های واژه‌ی خزانه در مختصات دید؛ با نگهبان کامل برای محیط‌های بدون چیدمان
function bonusWordAnchor(match) {
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 360;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 640;
  const fallback = { x: vw / 2, y: Math.max(96, vh * 0.30) };
  if (!match || !Array.isArray(match.cells) || !match.cells.length) return fallback;
  if (typeof getBoardLayout !== 'function' || typeof boardToViewport !== 'function') return fallback;
  try {
    const L = getBoardLayout();
    if (!L || !(L.tile > 0) || !(L.pitch > 0)) return fallback;
    let sx = 0;
    let sy = 0;
    let n = 0;
    match.cells.forEach(cell => {
      const p = boardToViewport(
        L.x + cell.c * L.pitch + L.tile / 2,
        L.y + cell.r * L.pitch + L.tile / 2
      );
      if (p && isFinite(p.x) && isFinite(p.y)) {
        sx += p.x;
        sy += p.y;
        n += 1;
      }
    });
    if (!n) return fallback;
    const x = sx / n;
    const y = sy / n;
    if (!isFinite(x) || !isFinite(y) || (x === 0 && y === 0)) return fallback;
    return { x, y };
  } catch (err) {
    return fallback;
  }
}

// پیل خزانه‌ی HUD: ابتدا #piggyBadge و سپس #piggyBtnِ موجود در صفحه
function piggyBadgeElement() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
  try {
    return document.getElementById('piggyBadge') || document.getElementById('piggyBtn');
  } catch (err) {
    return null;
  }
}

// مستطیل پیل خزانه در مختصات دید؛ اگر نامعتبر بود، مختصات جایگزین امن
function piggyBadgeRect(vw, vh) {
  const fallback = { left: vw - 104, top: 16, right: vw - 24, bottom: 52, width: 80, height: 36 };
  const piggy = piggyBadgeElement();
  if (!piggy || typeof piggy.getBoundingClientRect !== 'function') return fallback;
  try {
    const rect = piggy.getBoundingClientRect();
    if (rect && isFinite(rect.left) && isFinite(rect.top) &&
        isFinite(rect.width) && isFinite(rect.height) &&
        rect.width > 0 && rect.height > 0) {
      return {
        left: rect.left, top: rect.top,
        right: isFinite(rect.right) ? rect.right : rect.left + rect.width,
        bottom: isFinite(rect.bottom) ? rect.bottom : rect.top + rect.height,
        width: rect.width, height: rect.height
      };
    }
  } catch (err) {
    // محیط بدون چیدمان واقعی — مختصات جایگزین
  }
  return fallback;
}

// مرکز پیل خزانه در HUD (مقصد جرقه و نقطه‌ی جذب چیپ)
function piggyBankCenter(vw, vh) {
  const rect = piggyBadgeRect(vw, vh);
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// پالس طلاییِ آماده‌بودن روی نشان خزانه: فقط وقتی شمار نمایشی (پس از کسر
// پروازهای در راه) به ظرفیت رسیده باشد؛ محاسبه‌ی قلک دست‌نخورده می‌ماند.
function syncPiggyBadgeFullState() {
  const badge = piggyBadgeElement();
  if (!badge || !badge.classList) return;
  const pending = (typeof pendingPiggyFlights !== 'undefined' && pendingPiggyFlights &&
    typeof pendingPiggyFlights.size === 'number') ? pendingPiggyFlights.size : 0;
  const banked = (typeof state !== 'undefined' && state) ? (state.piggyCount || 0) : 0;
  const shown = Math.max(0, banked - pending);
  badge.classList.toggle('is-full', shown >= PIGGY_CAPACITY);
}

const VAULT_SPARKLE_SVG = '<svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" fill="#F7C952"/><circle cx="12" cy="12" r="2" fill="#FFF3C4"/></svg>';
const VAULT_CHECK_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M4 12.8l5.2 5L20 6.8" fill="none" stroke="#0B1636" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// چیپ دو-ناحیه‌ای: ناحیه‌ی راست فقط واژه‌ی خالص، ناحیه‌ی چپ یک ریز-نشان جدا
// (زمردیِ «+۱» هنگام پرشدن / طلاییِ «دریافت» هنگام پر بودن خزانه).
function createVaultChipElement(word, tagText, isFull) {
  const full = isFull != null ? !!isFull : /دریافت/.test(String(tagText || ''));
  const chip = document.createElement('div');
  chip.className = 'vault-intake-chip vault-bonus-chip ' +
    (full ? 'is-full is-vault-full' : 'is-filling is-vault-gain');
  chip.setAttribute('dir', 'rtl');
  chip.setAttribute('aria-hidden', full ? 'false' : 'true');

  if (full) {
    chip.setAttribute('role', 'button');
    chip.setAttribute('aria-label', 'دریافت جایزه‌ی خزانه');
    if (typeof chip.addEventListener === 'function') {
      chip.addEventListener('click', () => {
        if (typeof openModalById === 'function') openModalById('piggyModal');
      });
    }
  }

  const wordEl = document.createElement('span');
  wordEl.className = 'vbc-word';
  wordEl.textContent = word;

  const tagEl = document.createElement('span');
  tagEl.className = 'vbc-tag ' + (full ? 'vbc-tag--full' : 'vbc-tag--gain');
  tagEl.textContent = tagText;

  const iconEl = document.createElement('span');
  iconEl.className = 'vbc-icon vbc-tag-icon';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.innerHTML = full ? VAULT_CHECK_SVG : VAULT_SPARKLE_SVG;
  tagEl.appendChild(iconEl);

  chip.appendChild(wordEl);
  chip.appendChild(tagEl);
  return chip;
}

function removeRecordElement(el) {
  if (!el) return;
  if (typeof el.remove === 'function') {
    try { el.remove(); } catch (err) {}
  } else if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
    try { el.parentNode.removeChild(el); } catch (err) {}
  }
}

function detachBonusVaultRecord(record, settleTicket) {
  if (!record) return;
  if (Array.isArray(record.timers)) {
    record.timers.forEach(id => clearTimeout(id));
    record.timers.length = 0;
  }
  removeRecordElement(record.el);
  removeRecordElement(record.sparkEl);
  record.el = null;
  record.sparkEl = null;
  const flightIdx = bonusWordFlights.indexOf(record);
  if (flightIdx !== -1) bonusWordFlights.splice(flightIdx, 1);
  const queueIdx = bonusVaultQueue.indexOf(record);
  if (queueIdx !== -1) bonusVaultQueue.splice(queueIdx, 1);
  if (bonusVaultActive === record) bonusVaultActive = null;
  if (settleTicket && record.ticket && typeof landPiggyFlight === 'function') {
    try { landPiggyFlight(record.ticket); } catch (err) {}
  }
}

function clearBonusWordFlights(settleTickets) {
  const list = bonusWordFlights.slice();
  bonusVaultQueue.length = 0;
  bonusVaultActive = null;
  list.forEach(record => detachBonusVaultRecord(record, settleTickets));
  bonusWordFlights.length = 0;
}

// بازخورد رسیدن چیپ به پیل خزانه: پالس طلایی، پاپ شمارنده و پر شدن نوار
function bonusWordArriveFeedback(info) {
  const data = info || {};
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 360;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 640;
  const dest = piggyBankCenter(vw, vh);
  const piggy = piggyBadgeElement();
  landPiggyFlight(data.piggyTicket);
  syncPiggyBadgeFullState();
  pulseElement(piggy, 'fx-treasure-pulse');
  const countEl = typeof document !== 'undefined' && typeof document.getElementById === 'function'
    ? document.getElementById('hudPiggyText')
    : null;
  if (countEl) pulseElement(countEl, 'fx-piggy-count-pop');
  fxSparks(dest.x, dest.y, 22, 0.9, TREASURE_SPARKS);
  fxRing(dest.x, dest.y, 6, 40, '247, 201, 82', 460);
  fxRing(dest.x, dest.y, 6, 34, '253, 224, 71', 420);
  SFX.piggySparkle();
}

function vaultChipIsFull(data) {
  return (data && data.piggyGain === false) ||
    (data && typeof data.piggyCount === 'number' && typeof PIGGY_CAPACITY !== 'undefined' &&
      data.piggyCount >= PIGGY_CAPACITY) ||
    (typeof state !== 'undefined' && typeof PIGGY_CAPACITY !== 'undefined' &&
      state.piggyCount >= PIGGY_CAPACITY && !(data && data.piggyGain));
}

function vaultChipTagText(data) {
  return vaultChipIsFull(data) ? 'دریافت' : '+' + toPersianNum(1);
}

function startBonusVaultChip(record) {
  const data = record.info || {};
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 360;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 640;
  const badgeRect = piggyBadgeRect(vw, vh);
  const badgeCenter = { x: badgeRect.left + badgeRect.width / 2, y: badgeRect.top + badgeRect.height / 2 };

  const chip = createVaultChipElement(record.word, vaultChipTagText(data), vaultChipIsFull(data));
  chip.style.transitionDuration = VAULT_CHIP_ABSORB_MS + 'ms';

  const host = record.host;
  host.appendChild(chip);
  record.el = chip;

  // جای دقیق زیر پیل خزانه، با کلمپ امن دست‌کم ۱۰px از هر لبه‌ی صفحه
  let halfW = 72;
  try {
    const w = chip.offsetWidth ||
      (typeof chip.getBoundingClientRect === 'function' ? chip.getBoundingClientRect().width : 0);
    if (w > 0 && isFinite(w)) halfW = Math.min(w / 2, Math.max(10, vw / 2 - 10));
  } catch (err) {}
  const minX = 10 + halfW;
  const maxX = Math.max(minX, vw - 10 - halfW);
  const chipX = Math.max(minX, Math.min(maxX, badgeCenter.x));
  const chipY = badgeRect.bottom + 6;
  chip.style.left = chipX.toFixed(1) + 'px';
  chip.style.top = chipY.toFixed(1) + 'px';

  // جرقه‌ی نورِ بی‌متن از مرکز کاشی‌های واژه تا پیل خزانه (۳۲۰ms، GPU)
  const spark = document.createElement('span');
  spark.className = 'vault-bonus-spark';
  spark.setAttribute('aria-hidden', 'true');
  const sparkFrom = bonusWordAnchor(record.match);
  spark.style.left = sparkFrom.x.toFixed(1) + 'px';
  spark.style.top = sparkFrom.y.toFixed(1) + 'px';
  host.appendChild(spark);
  record.sparkEl = spark;

  const sparkFlip = setTimeout(() => {
    const idx = record.timers.indexOf(sparkFlip);
    if (idx !== -1) record.timers.splice(idx, 1);
    if (spark.isConnected === false) return;
    const dx = badgeCenter.x - sparkFrom.x;
    const dy = badgeCenter.y - sparkFrom.y;
    spark.style.transform = 'translate(calc(-50% + ' + dx.toFixed(1) + 'px), calc(-50% + ' + dy.toFixed(1) + 'px)) scale(0.4)';
    spark.style.opacity = '0';
  }, 16);
  record.timers.push(sparkFlip);

  const sparkDone = setTimeout(() => {
    const idx = record.timers.indexOf(sparkDone);
    if (idx !== -1) record.timers.splice(idx, 1);
    removeRecordElement(spark);
    if (record.sparkEl === spark) record.sparkEl = null;
  }, VAULT_SPARK_MS);
  record.timers.push(sparkDone);

  const absorbTimer = setTimeout(() => {
    const idx = record.timers.indexOf(absorbTimer);
    if (idx !== -1) record.timers.splice(idx, 1);
    if (chip.isConnected === false) return;
    chip.classList.add('is-absorbing');
    chip.style.transform = 'translate(-50%, -12px) scale(0.75)';
    chip.style.opacity = '0';
  }, VAULT_CHIP_EMERGE_MS + VAULT_CHIP_HOLD_MS);
  record.timers.push(absorbTimer);

  const finishTimer = setTimeout(() => {
    const idx = record.timers.indexOf(finishTimer);
    if (idx !== -1) record.timers.splice(idx, 1);
    detachBonusVaultRecord(record, false);
    try {
      bonusWordArriveFeedback(data);
    } catch (err) {
      console.error('[چرخ‌واژه] خطای بازخورد رسیدن واژه‌ی خزانه:', err);
    }
    pumpBonusVaultQueue();
  }, VAULT_CHIP_TOTAL_MS);
  record.timers.push(finishTimer);
}

function pumpBonusVaultQueue() {
  if (bonusVaultActive) return;
  const next = bonusVaultQueue.shift();
  if (!next) return;
  bonusVaultActive = next;
  startBonusVaultChip(next);
}

// ورودی واژه‌ی خزانه: فقط در صف FIFO خزانه می‌نشیند — هیچ متنی روی تخته نیست.
// نام قدیمی حفظ شده تا showWordShowcase و پاک‌سازی مرحله بی‌تغییر بمانند.
function spawnBonusWordFlight(word, info, match) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
  const host = (typeof document.getElementById === 'function' && document.getElementById('game-screen')) ||
    document.body;
  if (!host || typeof host.appendChild !== 'function') return false;

  const record = {
    word: word,
    info: info || {},
    match: match || null,
    host: host,
    el: null,
    sparkEl: null,
    timers: [],
    ticket: (info && info.piggyTicket) || null
  };
  bonusWordFlights.push(record);
  bonusVaultQueue.push(record);
  pumpBonusVaultQueue();
  return true;
}

// پاپ‌آپ اقدامِ وسط صفحه: نشانِ زمینه‌مندِ کنار متن (چینش مجدد = فیروزه‌ی شوش،
// کشف واژه = آذرخش زرین-یاقوتی، هشدارهای سکه/وضعیت = سکه‌ی زرین)
const ACTION_TOAST_ICONS = {
  shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="M4 4l5 5"/></svg>',
  reveal: '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="actionToastRevealG" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#FFF7CC"/><stop offset="48%" stop-color="#FFC93A"/><stop offset="100%" stop-color="#E11D48"/></linearGradient></defs><path d="M13.6 1.8 5.6 12.6h4.5l-1.5 9.6 8.8-12.2h-4.6z" fill="url(#actionToastRevealG)" stroke="#FFF3C4" stroke-width="1" stroke-linejoin="round"/><path d="M18.8 3.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z" fill="#FFE9A3"/></svg>',
  gold: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.8l1.65 3.35 3.7.54-2.68 2.6.63 3.68L12 15.5l-3.3 1.47.63-3.68-2.68-2.6 3.7-.54z" fill="currentColor"/></svg>'
};

function actionToastKind(message) {
  const text = String(message || '');
  if (/کشف واژه|کشف حرف|آشکارسازی|آذرخش/.test(text)) return 'reveal';
  if (/بُر|بر زد|بازچینی|کاشی‌ها|چینش مجدد|چینش خودکار/.test(text)) return 'shuffle';
  return 'gold';
}

function ensureActionToastIcon(kind) {
  if (!gameStatusIconEl) return null;
  gameStatusIconEl.innerHTML = ACTION_TOAST_ICONS[kind] || ACTION_TOAST_ICONS.gold;
  return gameStatusIconEl;
}

// بنر وضعیت تک‌اسلات در مرکز صفحه: «خزانه پر شد! (+X سکه)»، کمبود سکه و ...
// فقط برای پیام‌های وضعیت — هرگز برای نام واژه/امتیاز/کمبوی واژه‌های یافته‌شده.
// چرخه‌ی ~۱۳۵۰ms: ورود فنری ۱۸۰ms، مکث خوانا، سپس محوِ شناورِ ۲۶۰ms.
function showGameStatus(message, type) {
  const el = ensureGameStatusToast();
  if (!el) return false;
  const kind = actionToastKind(message, type);
  if (el.dataset) el.dataset.actionKind = kind;
  ensureActionToastIcon(kind);
  if (gameStatusTextEl) gameStatusTextEl.textContent = message;
  return armStatusSlot(ACTION_TOAST_HOLD_MS);
}


/* ── بنر راهنما: راهروی بازِ میان کرسی زرین و داک قدرت ─────────────────
 *  بنر یک گره‌ی مستقل است (index.html دست‌نخورده می‌ماند) که با z-index: 60
 *  بالاتر از کرسی زرین می‌نشیند: نه بریده می‌شود، نه زیر کرسی پنهان می‌ماند،
 *  و نه به داک قدرت می‌رسد. متن هرگز نمی‌شکند و هرگز ellipsis نمی‌خورد.
 * ────────────────────────────────────────────────────────────────────── */
let hintBannerEl = null;

// برچسب خط: سطرها از بالا (۱) و ستون‌ها از راست (۱) — هم‌خوان با چیدمان RTL
function hintLineLabel(hint) {
  if (hint.axis === 'ROW') return `سطر ${toPersianNum(hint.index + 1)}`;
  return `ستون ${toPersianNum(Math.max(1, getBoardCols() - hint.index))}`;
}

function hintDirectionSign(hint) {
  if (hint.dir) return hint.dir > 0 ? 1 : -1;
  return (hint.shift || 1) < 0 ? -1 : 1;
}

function hintDirectionLabel(hint) {
  const sign = hintDirectionSign(hint);
  if (hint.axis === 'ROW') return sign > 0 ? 'راست' : 'چپ';
  return sign > 0 ? 'پایین' : 'بالا';
}

// گام‌های باقی‌مانده (۲ بار ← پس از یک لغزش ← ۱ بار)
function hintStepsLeft(hint) {
  const left = hint.remainingSteps != null
    ? hint.remainingSteps
    : (hint.remaining != null ? hint.remaining : hint.steps);
  return Math.max(1, Math.round(left || 1));
}

// پیشوند گام برای نقشه‌ی چندحرکتی: «قدم ۱ از ۲ • »؛ تک‌حرکتی همان بنر ساده را دارد
function hintStepPrefix(hint) {
  const plan = hint && Array.isArray(hint.plan) ? hint.plan : null;
  if (!plan || plan.length <= 1) return '';
  const idx = Math.max(0, Math.min(plan.length - 1, Math.round(hint.currentStepIndex || 0)));
  return `قدم ${toPersianNum(idx + 1)} از ${toPersianNum(plan.length)} • `;
}

// «سطر ۲ را ۲ بار به راست بکشید» / «ستون ۱ را ۱ بار به پایین بکشید»
// برای نقشه‌ی دو/سه‌حرکتی: «قدم ۱ از ۲ • سطر ۲ را ۱ بار به چپ بکشید»
function hintActionText(hint) {
  return `${hintStepPrefix(hint)}${hintLineLabel(hint)} را ${toPersianNum(hintStepsLeft(hint))} بار به ${hintDirectionLabel(hint)} بکشید`;
}

function hintGlyphText(hint) {
  const sign = hintDirectionSign(hint);
  if (hint.axis === 'ROW') return sign > 0 ? '› › ›' : '‹ ‹ ‹';
  return sign > 0 ? 'ˇ ˇ ˇ' : 'ˆ ˆ ˆ';
}

function ensureHintBanner() {
  if (hintBannerEl && hintBannerEl.isConnected) return hintBannerEl;
  if (typeof document.createElement !== 'function' || typeof document.getElementById !== 'function') return null;
  const host = document.getElementById('game-screen');
  if (!host || typeof host.appendChild !== 'function') return null;

  const el = document.createElement('div');
  el.id = 'hintBanner';
  el.className = 'hint-banner';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  el.setAttribute('dir', 'rtl');

  const glyphs = document.createElement('span');
  glyphs.className = 'hb-glyphs';
  glyphs.setAttribute('aria-hidden', 'true');
  el.appendChild(glyphs);

  const text = document.createElement('span');
  text.className = 'hb-text';
  el.appendChild(text);

  host.appendChild(el);
  hintBannerEl = el;
  return el;
}

// پنهان‌کردن قطعی بنر: کلاس نمایش حذف، صفِ انیمیشنِ فریمِ بعد لغو، و متن/داده‌ی
// بنر کاملاً خالی می‌شود تا هیچ دستور راهنمای کهنه‌ای روی صفحه یا در DOM نماند.
// (کلاس is-on با restartAnimationClass در فریم بعد اضافه می‌شد؛ اگر همان فریم
// راهنما پاک می‌شد، آن callback بنر را دوباره نمایان می‌کرد — ریشه‌ی بنر گیرکرده.)
function hideHintBanner() {
  const el = (hintBannerEl && hintBannerEl.classList) ? hintBannerEl
    : (typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('hintBanner') : null);
  if (!el) return;
  if (typeof cancelAnimationRestartClass === 'function') cancelAnimationRestartClass(el, 'is-on');
  if (el.classList) el.classList.remove('is-on');
  const glyphs = el.querySelector ? el.querySelector('.hb-glyphs') : null;
  const text = el.querySelector ? el.querySelector('.hb-text') : null;
  if (glyphs) glyphs.textContent = '';
  if (text) text.textContent = '';
  if (el.dataset) {
    delete el.dataset.axis;
    delete el.dataset.dir;
  }
  if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', 'true');
}

// پاک‌سازی یک‌جای راهنما: حالت فعال (state.hint/state.activeHint)، بنر و متن آن،
// و همه‌ی هایلایت‌های سطر/ستون (رندر مستقیم از state.hint می‌خواند) با هم پاک
// می‌شوند. هر مسیر پایانِ راهنما باید فقط همین تابع را صدا بزند.
function clearHintUI() {
  state.hint = null;
  hideHintBanner();
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();
}

// جای بنر از هندسه‌ی واقعی داک قدرت گرفته می‌شود (نه از یک عدد حدسی):
// لبه‌ی پایینی بنر دقیقاً ۲px بالای داک می‌نشیند و ارتفاعش روی کرسی زرین
// می‌افتد — همان راهروی خالیِ میان کرسی و داک.
// اندازه‌گیری فقط در resize/بارگذاری مرحله/باز شدن صفحه انجام شده است
// (measureFeedbackGeometry)؛ اینجا هیچ خواندنِ چیدمانی رخ نمی‌دهد.
function positionHintBanner() {
  if (!feedbackGeometry.valid) measureFeedbackGeometry();
}

// بنر را با متنِ تازه‌ی همین گام روی تخته می‌نشاند
function refreshHintBanner() {
  const hint = state.hint;
  if (!hint) {
    hideHintBanner();
    return;
  }
  const el = ensureHintBanner();
  if (!el) return;

  el.dataset.axis = hint.axis;
  el.dataset.dir = String(hintDirectionSign(hint));

  const glyphs = el.querySelector ? el.querySelector('.hb-glyphs') : null;
  const text = el.querySelector ? el.querySelector('.hb-text') : null;
  if (glyphs) glyphs.textContent = hintGlyphText(hint);
  if (text) text.textContent = hintActionText(hint);
  if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', 'false');

  positionHintBanner();
  restartAnimationClass(el, 'is-on');
}

// پس از هر لغزشِ ثبت‌شده‌ی بازیکن: فقط لغزشِ دقیقِ هم‌محور، هم‌خط و هم‌جهت گام
// راهنما را کم می‌کند (۲ ← ۱) و در گام آخر به اسکن کامل می‌رسد. حرکت خارج از
// مسیر راهنما را لغو نمی‌کند؛ راهنما پس از نشستن تخته رایگان بازمحاسبه می‌شود.
// چون applyCyclicShift نیز لغزش را ثبت کرده است، شناسه‌ی commit مشترک مانع
// دوباره‌کاری می‌شود؛ فراخوانی مستقیم تست‌ها (بدون applyCyclicShift) هم کار می‌کند.
function consumeHintSwipe(axis, index, signedSteps) {
  if (!signedSteps || typeof noteHintSlideCommitted !== 'function') return 'none';
  const commitId = typeof consumeLastHintSlideCommitId === 'function'
    ? consumeLastHintSlideCommitId(axis, index, signedSteps)
    : null;
  return noteHintSlideCommitted(axis, index, signedSteps, commitId);
}


/* ── هم‌ترازی راهروها با هندسه‌ی واقعی صفحه ──────────────────────────── */
function positionFeedbackZones() {
  if (activeScreen !== 'game') return;
  measureFeedbackGeometry();
  // بنر راهنما از پیش ساخته می‌شود تا هزینه‌ی ساختِ DOM آن از فریمِ
  // «واژه پیدا شد» بیرون بماند (idempotent و نامرئی است).
  if (typeof ensureHintBanner === 'function') ensureHintBanner();
}


/* ── بازنویسی لایه‌ی جشن (renderer.js دست‌نخورده می‌ماند) ────────────────
 * چون اسکریپت‌ها کلاسیک‌اند و ui-input.js آخر از همه بارگذاری می‌شود، اینجا
 * توابع نمایشیِ renderer.js را با نسخه‌ی «earned-only» جایگزین می‌کنیم.
 * رنگ‌آمیزی اسلب‌های سنگی تخت‌جمشید و لوح هدف ۱۰۰٪ دست‌نخورده می‌مانند. */

// واژه‌ی اضافه: هیچ پاپ‌آپ متنی — فقط پرواز پیل شناور و گوی‌ها و پالس خزانه
showBonusWordPopup = function () {};

// هیچ پاپ‌آپ متنیِ واژه‌ای برای هیچ واژه‌ای (هدف یا خزانه) نمایش داده نمی‌شود.
// واژه‌ی هدف: فقط درخشش کاشی‌ها + گوی طلایی به خانه‌های لوح هدف.
// واژه‌ی خزانه: چیپ پذیرش خزانه فقط زیر پیل خزانه‌ی HUD (#piggyBadge).
showWordShowcase = function (word, info, match) {
  const data = info || {};
  if (data.isTargetWord === false) {
    data.bonusVaultActive = spawnBonusWordFlight(word, data, match);
    data.bonusPillActive = data.bonusVaultActive;   // سازگاری با celebrateWord
  }
  return false;
};

hideWordShowcase = function () { hideStatusSlot(); };

// شمار گوی‌های خزانه در راه: تا پایان پرواز، دنباله و هاله‌ی گوی طلایی
// با فیروزه‌ی شوش ترکیب می‌شود (پرواز گوی «طلایی-فیروزه‌ای»).
let treasureFlights = 0;
const treasureGlowCache = new Map();
const baseGlowSprite = getGlowSprite;

getGlowSprite = function (key, stops, innerRatio) {
  if (treasureFlights > 0 && (key === TREASURE_TRAIL_KEY || key === TREASURE_HALO_KEY)) {
    let sprite = treasureGlowCache.get(key);
    if (!sprite && typeof document.createElement === 'function') {
      const R = GLOW_SPRITE_PX / 2;
      const canvas = document.createElement('canvas');
      canvas.width = GLOW_SPRITE_PX;
      canvas.height = GLOW_SPRITE_PX;
      const g = canvas.getContext('2d');
      if (g) {
        const grad = g.createRadialGradient(R, R, 0, R, R, R);
        if (key === TREASURE_TRAIL_KEY) {
          grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
          grad.addColorStop(0.45, 'rgba(255, 214, 92, 1)');   // طلای گرم غبارستاره
          grad.addColorStop(1, 'rgba(247, 201, 82, 0)');
        } else {
          grad.addColorStop(0, 'rgba(255, 232, 133, 1)');      // طلای مذاب #FFE885
          grad.addColorStop(0.5, 'rgba(245, 180, 39, 0.38)');
          grad.addColorStop(1, 'rgba(247, 201, 82, 0)');
        }
        g.fillStyle = grad;
        g.fillRect(0, 0, GLOW_SPRITE_PX, GLOW_SPRITE_PX);
        sprite = canvas;
        treasureGlowCache.set(key, sprite);
      }
    }
    if (sprite) return sprite;
  }
  return baseGlowSprite(key, stops, innerRatio);
};

const baseFxReset = fxReset;
fxReset = function () {
  baseFxReset();
  treasureFlights = 0;
  hidePraiseRibbon();
  resetTargetPraiseState();   // مرحله‌ی تازه: زنجیره و کیسه‌های ستایش از نو
  hideFloatingScore();
  hideStatusSlot();
  clearHintUI();         // بارگذاری مرحله/بازچینی: راهنما و بنر کهنه کاملاً پاک می‌شوند
  clearBonusWordFlights(false);   // هیچ چیپ/جرقه/تایمری به مرحله‌ی بعد نمی‌رسد
};

// جشن کامل یک واژه‌ی تازه: حلقه، ذرات، امتیاز شناور، ستایشِ earned و گوی‌های پرنده
celebrateWord = function (match, info) {
  const L = getBoardLayout();
  const cells = orderedMatchCells(match);
  const pts = cells.map(cell => boardToViewport(
    L.x + cell.c * L.pitch + L.tile / 2,
    L.y + cell.r * L.pitch + L.tile / 2
  ));
  if (!pts.length) return;

  const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
  const cy = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
  const tileSize = L.tile * pts[0].s;

  // ۱) موج پاپ راست‌به‌چپ (در انفجار کاشی‌های هدف، مقیاس را خودِ چرخه‌ی انفجار کنترل می‌کند
  //    تا fxFrame موج پاپ با اسکیل انفجار نجنگد)
  if (!info.shatter && info.popWave !== false && !info.explode) fxTilePopWave(cells);

  // ۲) موج ضربه‌ای پهن‌تر (۵۰۰ms) و جرقه‌های درخشان (۵۵۰–۶۸۰ms) از مرکز واژه
  fxRing(cx, cy, tileSize * 0.35, tileSize * (info.isNewTarget ? 2.5 : 1.8), '253, 224, 71', 500);
  fxSparks(cx, cy, info.isNewTarget ? 25 : 12, info.isNewTarget ? 1 : 0.75, SPARK_GOLD, { lifeMin: 0.55, lifeVar: 0.13 });

  // ۲ب) پاپ مخملی واژه‌ی هدف (ضربه ۱ب): حلقه‌ی شوک زرینِ پهن‌تر (۵۰۰ms) در هر کاشی،
  //     ترکش‌ها، جرقه‌های طلاییِ شناور (۵۵۰–۶۸۰ms با درگ ملایم) و گوی‌های نورانی که
  //     در قوس منحنی ~۷۰۰ms به سمت خانه‌های واژه در کارت هدف می‌روند و به‌طور
  //     طبیعی با سقوط کاشی‌ها (ضربه ۲) هم‌پوشانی می‌کنند.
  if (info.explode) {
    const burstAnchor = goalWordAnchor(match.word);
    const calm = typeof prefersReducedMotion === 'function' && prefersReducedMotion();
    pts.forEach((p, k) => {
      fxRing(p.x, p.y, tileSize * 0.26, tileSize * (info.finalBurst ? 2.2 : 1.9), '255, 214, 84', 500);
      fxSparks(p.x, p.y, info.finalBurst ? 16 : 12, 0.9, SPARK_GOLD, { lifeMin: 0.55, lifeVar: 0.13, drag: 0.8, gravity: 120 });
      if (!calm) fxShards(p.x, p.y, L.tile * 0.82);
      fxOrb(p, burstAnchor, 'gold', null, 700, { delay: k * 30 });
    });
  }

  // ۳) امتیاز شناور: عدد طلاییِ فشرده که به پیل «امتیاز» می‌رسد
  showFloatingScore(info.gained);

  // ۴) واژه‌ی هدف هیچ متن شناور/بنری نمی‌گیرد؛ فقط گوی طلایی به لوح هدف می‌رود.

  // ۵) گوی طلایی: واژه‌ی هدف در قوس منحنی ~۷۰۰ms به گروه خانه‌های خودش در لوح هدف
  if (info.isNewTarget) {
    const anchor = goalWordAnchor(match.word);
    noteSlotRevealStart();
    fxOrb({ x: cx, y: cy }, anchor, 'gold', () => {
      revealWordSlots(match.word);
      fxRing(anchor.x, anchor.y, 6, 30, '253, 224, 71', 460);
      pulseElement(goalCardEl, 'fx-goal-pulse');
      noteSlotRevealDone();
    }, 700);
  }

  // ۶) واژه‌ی اضافه: گوی‌های طلایی-فیروزه‌ای به کپسول خزانه + پالس و درخشش زرین
  if (info.isTargetWord === false) {
    const piggy = document.getElementById('piggyBtn');
    const dest = economyOrigin(piggy && piggy.querySelector('.piggy-ic') || piggy);
    const arrive = () => {
      landPiggyFlight(info.piggyTicket);             // شمارنده و نوار پر شدن خزانه
      pulseElement(piggy, 'fx-treasure-pulse');     // پالس مقیاس + درخشش زرین
      const countEl = document.getElementById('hudPiggyText');
      if (countEl) pulseElement(countEl, 'fx-piggy-count-pop');
      fxSparks(dest.x, dest.y, 22, 0.9, TREASURE_SPARKS);
      fxRing(dest.x, dest.y, 6, 40, '247, 201, 82', 460);
      fxRing(dest.x, dest.y, 6, 34, '253, 224, 71', 420);
      SFX.piggySparkle();                            // زنگ سکه‌ای
    };
    // اگر چیپ خزانه فعال است، جذب چیپ بازخورد کپسول خزانه را می‌زند؛
    // در غیر این صورت (محیط بدون DOM) آخرین گوی طلایی این کار را می‌کند.
    const pillHandlesArrival = !!(info.bonusPillActive || info.bonusVaultActive);
    const last = pts.length - 1;
    pts.forEach((p, k) => {
      treasureFlights += 1;
      // گوی‌های زمردیِ منحنی و روان به سمت صندوقچه‌ی خزانه (تخته ۱۰۰٪ ثابت می‌ماند)
      fxOrb(p, dest, 'emerald', () => {
        treasureFlights = Math.max(0, treasureFlights - 1);
        if (k === last && !pillHandlesArrival) arrive();
      }, PIGGY_ORB_MS, {
        delay: k * PIGGY_ORB_STAGGER_MS   // بدون حرف: هیچ متنی روی تخته سفر نمی‌کند
      });
    });
    fxRing(cx, cy, tileSize * 0.3, tileSize * 1.5, '52, 211, 153', 520);
  }

  // ۷) لرزش بسیار ظریف و میرای تخته برای واژه‌ی هدف (۱٫۸px سینوسیِ میرا، ۲۰۰ms؛
  //    تحت prefers-reduced-motion خود fxBoardShake آن را رد می‌کند)
  if (info.isNewTarget) fxBoardShake(1.8, 200);
};


/********************************************************************
 * ۱۳. راه‌اندازی رویدادها و شروع بازی
 ********************************************************************/
function bindEvents() {
  // ضربه‌ی سبک لمسی برای هر دکمه‌ی بازی: یک شنونده‌ی نماینده (delegated) به‌جای
  // فراخوانی دستی در ده‌ها handler. کلیدهای نقطه‌لغزِ افکت/لرزش خودشان در
  // setHapticsEnabled پالس تأیید می‌دهند، پس اینجا بی‌صدا رد می‌شوند.
  document.addEventListener('click', (e) => {
    const target = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!target || target.disabled) return;
    if (target.id === 'setHapticsSwitch') return;
    triggerHaptic('light');
  });

  window.addEventListener('resize', () => {
    applyGoalSlotLayout();
    fitBoardFrame();
    resizeCanvas();
    markFxViewDirty();
    invalidateFeedbackGeometry();
    positionFeedbackZones();
  });

  // اسکرول/تغییر نوار آدرس موبایل ⇒ مستطیل بوم و ابعاد بوم جشن تازه می‌شوند
  window.addEventListener('scroll', () => {
    refreshBoardRect();
    markFxViewDirty();
  }, { passive: true });

  // پس از بارگذاری فونت، معیارهای نوری گلیف‌ها و اسپرایت‌های کاشی دوباره ساخته شوند
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      clearSpriteCaches();
      goalSlotApplyKey = '';
      applyGoalSlotLayout();
      fitBoardFrame();
      resizeCanvas();
    });
  }

  // اطمینان از هم‌ترازی بوم با کادر چوبی در هر تغییر ابعاد (چرخش صفحه، نوار آدرس، فونت)
  if (window.ResizeObserver) {
    const boardObserver = new ResizeObserver(() => resizeCanvas());
    boardObserver.observe(canvas);

    // کارت هدف بلندتر/کوتاه‌تر شود (یک یا دو ردیف) → تخته دوباره جا می‌گیرد
    const stageEl = document.querySelector('.board-stage');
    if (stageEl) {
      const stageObserver = new ResizeObserver(() => fitBoardFrame());
      stageObserver.observe(stageEl);
    }
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
      resizeCanvas();
      markFxViewDirty();
      // نوار آدرس موبایل ارتفاع دید را عوض می‌کند ⇒ هندسه‌ی راهروها دوباره
      invalidateFeedbackGeometry();
      positionFeedbackZones();
    }, { passive: true });
    window.visualViewport.addEventListener('scroll', refreshBoardRect, { passive: true });
  }

  // رویدادهای لمسی و ماوس روی بوم ۵×۵؛ حرکتِ انگشت هیچ layout read ندارد
  canvas.addEventListener('mousedown', onPointerDown);
  window.addEventListener('mousemove', onPointerMove, { passive: true });
  window.addEventListener('mouseup', onPointerUp, { passive: true });

  canvas.addEventListener('touchstart', onPointerDown, { passive: false });
  window.addEventListener('touchmove', onPointerMove, { passive: false });
  window.addEventListener('touchend', onPointerUp, { passive: true });
  window.addEventListener('touchcancel', onPointerUp, { passive: true });

  // دکمه‌های قدرت کمکی: چینش مجدد (۱۵) — راهنما (۲۰) — کشف حرف (۴۰)
  document.getElementById('btnReveal').addEventListener('click', triggerRevealWord);
  document.getElementById('btnHint').addEventListener('click', triggerHint);
  document.getElementById('btnShuffle').addEventListener('click', triggerShuffle);

  // دکمه قلک کلمات
  document.getElementById('piggyBtn').addEventListener('click', () => openModalById('piggyModal'));

  // نشانگر افزودن سکه (فروشگاه)
  const coinPlus = document.getElementById('coinPlusBtn');
  if (coinPlus) {
    coinPlus.addEventListener('click', (e) => {
      e.stopPropagation();
      openModalById('shopModal');
    });
  }

  positionToastLayer();
  positionFeedbackZones();
  window.addEventListener('resize', positionToastLayer);
  window.addEventListener('resize', () => {
    invalidateFeedbackGeometry();
    positionFeedbackZones();
  });

  /* ── چرخه‌ی عمر صفحه: خوابِ کاملِ تخته + ذخیره‌ی قطعی ──────────────────
   * در پس‌زمینه هیچ فریم تخته گرفته نمی‌شود؛ پیش از رفتن به پس‌زمینه یا
   * بسته شدن صفحه، پیشرفتِ معلق بی‌درنگ روی دیسک نوشته می‌شود.
   * ==================================================================*/
  const visibilityTarget = typeof document.addEventListener === 'function' ? document : window;
  visibilityTarget.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushProgress();
    } else {
      wakeBoardLoop();
    }
  });
  window.addEventListener('pagehide', flushProgress);
  window.addEventListener('beforeunload', flushProgress);

  // دکمه صدا
  const soundBtn = document.getElementById('soundToggleBtn');
  const updateSoundIcons = () => {
    document.getElementById('soundOnIcon').classList.toggle('hidden', !state.soundOn);
    document.getElementById('soundOffIcon').classList.toggle('hidden', state.soundOn);
  };
  updateSoundIcons();

  soundBtn.addEventListener('click', () => {
    const on = setSoundEnabled(!state.soundOn);
    if (on) SFX.confirmChime();
  });

  // چرخ‌دنده‌ی HUD: کشوی عمودی موسیقی / صدای بازی / ترک مرحله را باز و بسته می‌کند.
  // بستن با لمس بیرون کشو، تعامل با تخته (onPointerDown)، کلید Escape و هر
  // جابه‌جایی صفحه (showScreen) انجام می‌شود؛ ترک مرحله نخست مودال تأیید را باز می‌کند.
  const gameSettingsBtn = document.getElementById('gameSettingsBtn');
  const gameSettingsDrawer = document.getElementById('gameSettingsDrawer');
  syncIngameAudioButtons();
  if (gameSettingsBtn && gameSettingsDrawer) {
    gameSettingsBtn.addEventListener('click', (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      toggleIngameDrawer();
    });
    const closeDrawerWhenTapOutside = (e) => {
      if (!isIngameDrawerOpen()) return;
      const t = e && e.target;
      if (!t) { closeIngameDrawer(); return; }
      const inside = t === gameSettingsBtn || t === gameSettingsDrawer
        || (typeof t.closest === 'function' && (
          t.closest('.settings-wrap') || t.closest('#gameSettingsBtn') || t.closest('#gameSettingsDrawer')))
        || (typeof gameSettingsBtn.contains === 'function' && gameSettingsBtn.contains(t))
        || (typeof gameSettingsDrawer.contains === 'function' && gameSettingsDrawer.contains(t));
      if (!inside) closeIngameDrawer();
    };
    window.addEventListener('pointerdown', closeDrawerWhenTapOutside, true);
    window.addEventListener('click', closeDrawerWhenTapOutside, true);
    window.addEventListener('keydown', (e) => {
      if (e && e.key === 'Escape') closeIngameDrawer();
    });
  }

  // موسیقی کشو: همان مسیر مشترک مودال تنظیمات (state + ذخیره + MusicController)
  const gameMusicToggleBtn = document.getElementById('gameMusicToggleBtn');
  if (gameMusicToggleBtn) {
    gameMusicToggleBtn.addEventListener('click', () => {
      setMusicEnabled(state.musicOn === false);
    });
  }

  // ترک مرحله: کشو بسته و مودال تأیید باز می‌شود (بدون خروج فوری)
  const leaveStageBtn = document.getElementById('leaveStageBtn');
  if (leaveStageBtn) {
    leaveStageBtn.addEventListener('click', () => openLeaveStageModal());
  }
  const leaveStageStayBtn = document.getElementById('leaveStageStayBtn');
  if (leaveStageStayBtn) {
    leaveStageStayBtn.addEventListener('click', () => {
      const modal = document.getElementById('leaveStageModal');
      if (modal && typeof closeModal === 'function') closeModal(modal);
    });
  }
  const leaveStageConfirmBtn = document.getElementById('leaveStageConfirmBtn');
  if (leaveStageConfirmBtn) {
    leaveStageConfirmBtn.addEventListener('click', () => confirmLeaveStage());
  }
  const leaveStageReelsBtn = document.getElementById('leaveStageReelsBtn');
  if (leaveStageReelsBtn) {
    leaveStageReelsBtn.addEventListener('click', () => openWordReelsFromLeaveStage());
  }

  // مودال راهنما
  const helpModal = document.getElementById('helpModal');
  const openHelp = () => {
    syncEconomyCopy();
    helpModal.classList.remove('hidden');
    helpModal.classList.add('flex');
    syncOverlayState();
  };
  const closeHelp = () => {
    helpModal.classList.add('hidden');
    helpModal.classList.remove('flex');
    syncOverlayState();
    wakeBoardLoop();
  };
  const helpBtn = document.getElementById('helpBtn');
  if (helpBtn) helpBtn.addEventListener('click', openHelp);
  document.getElementById('closeHelpBtn').addEventListener('click', closeHelp);
  document.getElementById('gotItHelpBtn').addEventListener('click', closeHelp);

  // دکمه مرحله بعد
  document.getElementById('nextLevelBtn').addEventListener('click', startNextLevel);

  // دکمه ارسال/کپی دانستنی تاریخی (فقط در مراحل مایل‌استون)
  bindHistoricalFactEvents();

  // منوی اصلی، نقشه مراحل و مودال‌ها
  bindMenuEvents();
}


/********************************************************************
 * ۱۴. منوی اصلی: کارت شاهانه‌ی فصل‌ها، کشوی انتخاب مرحله و تالار پادشاهان
 ********************************************************************/
const MAP_TOTAL = 200;   // تعداد کل مراحل
const CHAPTER_SIZE = 20; // هر فصل ۲۰ مرحله

// ده دوران تاریخ ایران به ترتیب گاه‌شماری؛ هر کدام یک فصل ۲۰ مرحله‌ای با پرتره و نماد اختصاصی
const ERAS = [
  { label: 'فصل اول • دوران مادها', era: 'دوران مادها', title: 'دیاکو', trait: 'نماد سلحشوری و عدالت' },
  { label: 'فصل دوم • دوران هخامنشی', era: 'دوران هخامنشی', title: 'کوروش بزرگ', trait: 'نماد تدبیر و شکوه' },
  { label: 'فصل سوم • دوران اشکانیان', era: 'دوران اشکانیان', title: 'مهرداد بزرگ', trait: 'نماد استقامت و همبستگی' },
  { label: 'فصل چهارم • دوران ساسانی', era: 'دوران ساسانی', title: 'انوشیروان دادگر', trait: 'نماد دانش و معماری' },
  { label: 'فصل پنجم • دوران صفاریان', era: 'دوران صفاریان', title: 'یعقوب لیث صفاری', trait: 'نماد شجاعت و پاسدار پارسی' },
  { label: 'فصل ششم • دوران سامانیان', era: 'دوران سامانیان', title: 'اسماعیل سامانی', trait: 'نماد ادب و عصر زرین' },
  { label: 'فصل هفتم • دوران سلجوقیان', era: 'دوران سلجوقیان', title: 'ملکشاه سلجوقی', trait: 'نماد دانش، نجوم و شکوفایی' },
  { label: 'فصل هشتم • دوران صفویه', era: 'دوران صفویه', title: 'شاه عباس بزرگ', trait: 'نماد هنر و شکوه اصفهان' },
  { label: 'فصل نهم • دوران افشاریه', era: 'دوران افشاریه', title: 'نادرشاه افشار', trait: 'نماد قدرت و صلابت' },
  { label: 'فصل دهم • دوران زندیه', era: 'دوران زندیه', title: 'کریم‌خان زند', trait: 'نماد هوش، هنر و مردم‌داری' }
];
const CHAPTER_COUNT = ERAS.length;

// چهل رویداد شاخص تاریخ ایران: چهار رویداد در هر فصل (مراحل ۵، ۱۰، ۱۵ و ۲۰)
const CHRONICLE_EVENTS = [
  // ۱) مادها
  [
    {
      stage: 5,
      title: 'اتحاد اقوام ماد',
      story: 'قبایل پراکنده ماد با برگزیدن دیاکو به عنوان قاضی و پادشاه دادگر، نخستین حکومت یکپارچه ایرانی را بنیان نهادند.'
    },
    {
      stage: 10,
      title: 'ساخت شهر هفت‌حصار هگمتانه',
      story: 'دیاکو پایتخت باشکوه هگمتانه را با هفت دیوار تو در تو و رنگارنگ بنا کرد تا خزانه و قانون در امنیت کامل باشد.'
    },
    {
      stage: 15,
      title: 'نبرد با امپراتوری آشور',
      story: 'سپاه متحد مادها با رشادت سلحشوران ایرانی، قدرت دیرینه آشور را در هم شکست و استقلال فلات ایران را تثبیت کرد.'
    },
    {
      stage: 20,
      title: 'اوج شکوه پادشاهی ماد',
      story: 'مرزهای ایران‌زمین از زاگرس تا فلات مرکزی گسترش یافت و پایه‌های نخستین امپراتوری بزرگ ایرانی شکل گرفت.'
    }
  ],
  // ۲) هخامنشی
  [
    {
      stage: 5,
      title: 'بنیان‌گذاری پاسارگاد',
      story: 'کوروش بزرگ پارس و ماد را یکپارچه کرد و کاخ‌ها و باغ‌های شگفت‌انگیز پاسارگاد را در قلب پارس بنا نهاد.'
    },
    {
      stage: 10,
      title: 'فتح بابل و منشور کوروش',
      story: 'پس از گشودن بابل بدون خونریزی، فرمان آزادی اقوام و ادیان بر استوانه گِلی کوروش به عنوان نخستین منشور حقوق بشر حک شد.'
    },
    {
      stage: 15,
      title: 'شکوه تخت جمشید و راه شاهی',
      story: 'ساخت کاخ آپادانا و جاده ۲۵۰۰ کیلومتری راه شاهی به همراه نخستین سامانه چاپار، ایران را به پیشرفته‌ترین امپراتوری جهان تبدیل کرد.'
    },
    {
      stage: 20,
      title: 'نبرد با اسکندر و حماسه دربند پارس',
      story: 'در برابر یورش اسکندر مقدونی، سرداران ایرانی همچون آریوبرزن با مقاومتی افسانه‌ای در دربند پارس از خاک وطن دفاع کردند.'
    }
  ],
  // ۳) اشکانیان
  [
    {
      stage: 5,
      title: 'بنیان‌گذاری سلسله اشکانی',
      story: 'ارشک نخست در سال ۲۴۷ پیش از میلاد فرمانروایی اشکانیان را در پارثیا بنیان نهاد و زمینه‌ی بازگشت اقتدار ایران را فراهم ساخت.'
    },
    {
      stage: 10,
      title: 'فتح‌های مهرداد بزرگ',
      story: 'مهرداد یکم با متحد ساختن ماد، پارس و بین‌النهرین، اشکانیان را به امپراتوری بزرگ و صاحب‌قدرت شرق تبدیل کرد.'
    },
    {
      stage: 15,
      title: 'نبرد کاراته و سپاه سورنا',
      story: 'کمانداران اسب‌سوار اشکانی به فرماندهی سورنا در نبرد کاراته سپاه روم را درهم شکستند و اقتدار دفاعی ایران را به رخ جهان کشیدند.'
    },
    {
      stage: 20,
      title: 'رونق جاده ابریشم و معماری ایوان',
      story: 'اشکانیان راه‌های بازرگانی ابریشم را زنده نگه داشتند و ایوان‌های بلند طاق‌کماندار به نماد ماندگار معماری ایرانی بدل شدند.'
    }
  ],
  // ۴) ساسانی
  [
    {
      stage: 5,
      title: 'شکوه ایوان مدائن',
      story: 'طاق کسری به عنوان بزرگ‌ترین طاق آجری جهان باستان در تیسفون ساخته شد تا نماد عظمت معماری و هنر ایران‌شهر باشد.'
    },
    {
      stage: 10,
      title: 'دانشگاه جندی‌شاپور',
      story: 'بزرگ‌ترین مرکز علمی و پزشکی جهان با گردهمایی دانشمندان ایرانی، یونانی و هندی در جندی‌شاپور شکوفا شد.'
    },
    {
      stage: 15,
      title: 'دادگری و ورود شطرنج به ایران',
      story: 'اصلاحات گسترده انوشیروان در عدالت‌خانه و آوردن بازی شطرنج (چترنگ) و کتاب کلیله و دمنه، عصر طلایی فرهنگ ایران را رقم زد.'
    },
    {
      stage: 20,
      title: 'تثبیت مرزهای ایران‌شهر',
      story: 'سپاه ساسانی با ایجاد دژهای استوار مرزی، امنیت جاده ابریشم و آرامش سرزمین‌های ایرانی را تضمین کرد.'
    }
  ],
  // ۵) صفاریان
  [
    {
      stage: 5,
      title: 'قیام یعقوب لیث در سیستان',
      story: 'یعقوب لیث صفاری با فرماندهی دلاورمردان سیستان فرمانروایی تازه‌ای بنیان نهاد و استقلال ایران‌زمین را از تسلط بیگانگان بازپس گرفت.'
    },
    {
      stage: 10,
      title: 'یکپارچگی سرزمین‌های ایرانی',
      story: 'صفاریان با متحد ساختن سیستان، فارس، کرمان و خراسان، بخش بزرگی از مرزهای تاریخی ایران را زیر یک فرمان واحد گرد آوردند.'
    },
    {
      stage: 15,
      title: 'نخستین قصیده‌ی فارسی در دربار صفاری',
      story: 'در دربار یعقوب لیث، محمد بن واصف قصیده‌ی معروف خود را به زبان فارسی سرود تا زبان پارسی بار دیگر جایگاه ادبی دربار را بیابد.'
    },
    {
      stage: 20,
      title: 'زمینه‌سازی احیای فرهنگ پارسی',
      story: 'صفاریان با پاسداری از زبان و سنت ایرانی، زمینه‌ساز احیای شکوهمند ادب و فرهنگ فارسی در قرن‌های پس از خود شدند.'
    }
  ],
  // ۶) سامانیان
  [
    {
      stage: 5,
      title: 'یکپارچگی فرمانروایی سامانی',
      story: 'اسماعیل سامانی با هم‌افزایی خراسان و ماوراءالنهر، دولت سامانیان را به نیرومندترین مرکز فرهنگی و سیاسی ایران تبدیل ساخت.'
    },
    {
      stage: 10,
      title: 'بخارا و مجالس بزرگ علم',
      story: 'کتابخانه‌های پرگهر بخارا و حمایت سامانیان از دانشمندان، میزبان دانشورانی چون رازی و ابوعلی سینا شد.'
    },
    {
      stage: 15,
      title: 'رودکی و احیای ادب فارسی',
      story: 'رودکی سمرقندی در دربار سامانیان دیوان اشعار فارسی آفرید و شاعران و نویسندگان بسیاری مسیر شکوفایی زبان فارسی را هموار کردند.'
    },
    {
      stage: 20,
      title: 'مروارید معماری آرامگاه بخارا',
      story: 'آرامگاه اسماعیل سامانی در بخارا با نسج ظریف هندسی خشت و هماهنگی بی‌نقص، یادگار ابدی معماری سامانی ماند.'
    }
  ],
  // ۷) سلجوقیان
  [
    {
      stage: 5,
      title: 'گسترش قلمرو سلجوقیان',
      story: 'طغرل بیک با متحد کردن فرمانروایی‌های پهناور آسیایی، امپراتوری سلجوقیان را بنیان نهاد و قلمرویی نیرومند آفرید.'
    },
    {
      stage: 10,
      title: 'دوران ملکشاه و نظام‌الملک',
      story: 'در دوران ملکشاه سلجوقی و وزارت خواجه نظام‌الملک، امنیت راه‌های تجاری، آبادی شهرها و دانشگاه‌های نظامیه به اوج رسید.'
    },
    {
      stage: 15,
      title: 'رصدخانه‌ی ملکشاهی و تقویم جلالی',
      story: 'عمر خیام و گروهی از ستاره‌شناسان بزرگ با رصد دقیق نجومی در اصفهان، تقویم جلالی را که مبنای تقویم خورشیدی امروز ماست تدوین کردند.'
    },
    {
      stage: 20,
      title: 'شکوفایی معماری چهارایوانی',
      story: 'معماران سلجوقی با گسترش طرح چهارایوان، مسجد جامع اصفهان و گنبدهای آجری، میراث معماری اصیل ایرانی را غنی ساختند.'
    }
  ],
  // ۸) صفویه
  [
    {
      stage: 5,
      title: 'احیای یکپارچگی ایران',
      story: 'شاه اسماعیل صفوی با یکپارچه ساختن سرزمین‌های ایران، پایه‌های یک دولت مرکزی و مستقل ایرانی را برای دو قرن مستحکم ساخت.'
    },
    {
      stage: 10,
      title: 'اصفهان، نقش جهان',
      story: 'شاه عباس بزرگ پایتخت را به اصفهان برد و میدان نقش جهان، مسجد شاه، مسجد شیخ لطف‌الله و عالی قاپو را به شگفتی معماری جهان تبدیل کرد.'
    },
    {
      stage: 15,
      title: 'شکوه نگارگری و هنر اصفهان',
      story: 'استادانی چون رضا عباسی و میر عماد در مکتب هنری صفوی، مینیاتور، خوشنویسی و قالی‌بافی ایرانی را به قله‌ی ظرافت رساندند.'
    },
    {
      stage: 20,
      title: 'چهارباغ، سی‌وسه‌پل و رونق تجارت',
      story: 'ساخت خیابان چهارباغ، پل سی‌وسه‌پل و شبکه وسیع کاروانسراها و بازارهای زرین، رونق بزرگی به تجارت ایران بخشید.'
    }
  ],
  // ۹) افشاریه
  [
    {
      stage: 5,
      title: 'بازپس‌گیری خاک ایران',
      story: 'نادرشاه با فرماندهی بی‌نظیر خود متجاوزان را از سراسر کشور بیرون راند و یکپارچگی دوباره ایران را احیا کرد.'
    },
    {
      stage: 10,
      title: 'تاج‌گذاری در دشت مغان',
      story: 'بزرگان ایران در دشت مغان گرد آمدند و نادر را به پادشاهی برگزیدند تا دوران اقتدار دوباره ایران آغاز شود.'
    },
    {
      stage: 15,
      title: 'فتح هندوستان و نبرد کرنال',
      story: 'سپاه ایران در نبرد سرنوشت‌ساز کرنال پیروز شد و گنجینه‌های افسانه‌ای همچون تخت طاووس و الماس کوه نور را به ایران بازگرداند.'
    },
    {
      stage: 20,
      title: 'نخستین ناوگان دریایی ایران',
      story: 'نادرشاه برای نخستین بار کشتی‌های جنگی مدرن ایران را در خلیج فارس و دریای مازندران به آب انداخت.'
    }
  ],
  // ۱۰) زندیه
  [
    {
      stage: 5,
      title: 'پایان آشوب و بازگشت آرامش',
      story: 'پس از سال‌ها جنگ داخلی، کریم‌خان امنیت و آرامش را به شهرها و راه‌های ایران بازگرداند.'
    },
    {
      stage: 10,
      title: 'لقب مردمی وکیل‌الرعایا',
      story: 'کریم‌خان به احترام مردم از پذیرفتن تاج شاهی خودداری کرد و خود را «وکیل‌الرعایا» یعنی نماینده مردم نامید.'
    },
    {
      stage: 15,
      title: 'ساخت ارگ کریم‌خان و بازار وکیل',
      story: 'شیراز به پایتخت هنر و معماری ایران تبدیل شد و بناهای ماندگاری چون ارگ، مسجد و بازار وکیل ساخته شدند.'
    },
    {
      stage: 20,
      title: 'شکوفایی فرهنگ و پایان سفر تاریخ',
      story: 'در سایه امنیت و رونق تجارت، هنر و ادب فارسی جان تازه‌ای گرفت و سفر شکوهمند تاریخ ایران به سرانجام رسید.'
    }
  ]
];

// صندوقچه‌ی مینیاتوری چندرنگ مراحل ۱۰ و ۲۰ هر فصل (پایین‌مرکز کاشی):
// درِ چوبی-یاقوتی گرم، بدنه‌ی چوب گردویی، نوارهای طلایی، قفل گوهر فیروزه‌ای-کهربایی
const CHEST_ART =
  '<svg class="chest-art" viewBox="0 0 24 18" fill="none" aria-hidden="true">'
  + '<path d="M3.4 9C3.4 5.1 6.9 2.7 12 2.7s8.6 2.4 8.6 6.3z" fill="#A93226" stroke="#FFD66B" stroke-width="1.1" stroke-linejoin="round"/>'
  + '<path d="M5.5 9V4.9Q6.9 3.7 8.3 3.3V9z" fill="#FFC238"/>'
  + '<path d="M15.7 9V3.3Q17.1 3.7 18.5 4.9V9z" fill="#FFC238"/>'
  + '<path d="M5.3 6.3c1.1-1.5 2.9-2.4 4.9-2.6" stroke="#FFB59E" stroke-width="1" stroke-linecap="round" opacity="0.85"/>'
  + '<rect x="3.4" y="9" width="17.2" height="7" rx="2" fill="#7A3B16" stroke="#FFD66B" stroke-width="1.1"/>'
  + '<rect x="5.5" y="9.8" width="2.8" height="6.2" fill="#FFC238"/>'
  + '<rect x="15.7" y="9.8" width="2.8" height="6.2" fill="#FFC238"/>'
  + '<rect x="3.4" y="8.3" width="17.2" height="1.7" rx="0.85" fill="#FFD66B"/>'
  + '<rect x="9.7" y="7.3" width="4.6" height="5.4" rx="1.5" fill="#FFC238" stroke="#FFF3B0" stroke-width="0.8"/>'
  + '<path d="M12 8.5l1.6 1.9-1.6 2-1.6-2z" fill="#17D6E0"/>'
  + '<circle cx="12" cy="10.4" r="0.75" fill="#FF9E00"/>'
  + '</svg>';

const menuScreen = document.getElementById('menu-screen');
const gameScreen = document.getElementById('game-screen');
const stageGrid = document.getElementById('stageGrid');
const mapNodes = [];
const mapChests = [];
let activeScreen = 'menu';
let viewEraIndex = 0;   // فصلی که کارت شاهانه و موزاییک سفرنامه اکنون نشان می‌دهند
let practiceScrambleSeed = 0; // هر اجرای تمرین برهم‌ریخت تازه‌ای می‌گیرد

// اندیس فصل (۰ تا ۹) برای هر مرحله (۱ تا ۲۰۰)
function chapterIndexOf(level) {
  const safe = Math.max(1, Math.min(MAP_TOTAL, level));
  return Math.min(CHAPTER_COUNT - 1, Math.floor((safe - 1) / CHAPTER_SIZE));
}
// تعداد مراحل تکمیل‌شده‌ی یک فصل (۰ تا ۲۰)
function eraLevelsDone(index) {
  return Math.max(0, Math.min(CHAPTER_SIZE, state.level - 1 - index * CHAPTER_SIZE));
}
// فصل‌های آینده تا رسیدن به نخستین مرحله‌شان قفل می‌مانند
function isEraLocked(index) {
  return index > chapterIndexOf(state.level);
}

// ساخت ۲۰۰ کاشی (۲۰ کاشی در هر فصل × ۱۰ فصل)؛ در شبکه‌ی ۵×۴ فقط ۲۰ کاشیِ فصلِ
// انتخاب‌شده در نقشه دیده می‌شود (بقیه با is-hidden پنهان‌اند)
function buildMapNodes() {
  if (!stageGrid) return;
  const frag = document.createDocumentFragment();

  for (let level = 1; level <= MAP_TOTAL; level++) {
    const localStage = ((level - 1) % CHAPTER_SIZE) + 1;
    const isChest = localStage % 10 === 0;

    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'map-node stage-tile' + (isChest ? ' is-chest' : '');
    tile.dataset.level = String(level);
    tile.innerHTML =
      `<span class="stage-tile-num">${toPersianNum(localStage)}</span>`;

    if (isChest) {
      const chest = document.createElement('span');
      chest.className = 'map-chest stage-tile-chest';
      chest.dataset.level = String(level);
      chest.innerHTML = CHEST_ART + '<span class="chest-label"></span>';
      tile.appendChild(chest);
      mapChests.push(chest);
    }

    frag.appendChild(tile);
    mapNodes.push(tile);
  }

  stageGrid.appendChild(frag);
}

// وضعیت کاشی‌های موزاییک: تکمیل‌شده / فعلی / قفل + پنهان‌سازی ۱۸۰ کاشیِ
// نُه فصل دیگر، و وضعیت ۲۰ صندوقچه‌ی مراحل ۱۰ و ۲۰ هر ۱۰ فصل
function updateMapStates() {
  const current = Math.min(Math.max(state.level, 1), MAP_TOTAL);

  mapNodes.forEach(node => {
    const level = Number(node.dataset.level);
    const localStage = ((level - 1) % CHAPTER_SIZE) + 1;
    const hidden = chapterIndexOf(level) !== viewEraIndex;
    const isDone = level < current;
    const isCurrent = level === current;
    const isLocked = level > current;

    node.classList.toggle('is-hidden', hidden);
    node.classList.toggle('is-done', isDone);
    node.classList.toggle('is-current', isCurrent);
    node.classList.toggle('is-locked', isLocked);
    node.setAttribute('aria-disabled', String(isLocked));
    node.setAttribute('aria-current', isCurrent ? 'step' : 'false');
    node.setAttribute('aria-label', isLocked
      ? `مرحله ${toPersianNum(localStage)} • قفل`
      : isCurrent
      ? `مرحله ${toPersianNum(localStage)} • شروع`
      : `مرحله ${toPersianNum(localStage)} • تکمیل‌شده • تکرار`);
  });

  mapChests.forEach(chest => {
    const level = Number(chest.dataset.level);
    const claimed = state.claimedChests.includes(level);
    const eligible = state.level >= level;
    chest.classList.toggle('is-open', claimed);
    chest.classList.toggle('is-locked', !eligible);
    chest.classList.toggle('is-claimable', eligible && !claimed);
    chest.setAttribute('aria-disabled', String(claimed || !eligible));
    const label = claimed ? 'دریافت شد' : eligible ? `+${toPersianNum(CHEST_REWARD)} سکه • دریافت` : 'قفل است';
    const labelEl = chest.querySelector('.chest-label');
    if (labelEl) labelEl.textContent = `مرحله ${toPersianNum(level)} • ${label}`;
    chest.setAttribute('aria-label', `صندوقچه مرحله ${toPersianNum(level)} • ${label}`);
  });
}

// باز کردن موزاییک سفرنامه: فقط ۲۰ مرحله‌ی فصلِ انتخاب‌شده روی #menu-screen
function openStageTablet() {
  syncEraCard();
  updateMapStates();
  openModalById('stageModal');
}

// لرزش ملایم کاشی قفل‌شده هنگام ضربه (بدون تغییر چیدمان)
function denyStageTap(node) {
  if (!node) return;
  node.classList.remove('is-denied');
  void node.offsetWidth;   // ری‌فلو تا ضربه‌های پیاپی لرزش را از نو شروع کنند
  node.classList.add('is-denied');
  clearTimeout(node._denyTimer);
  node._denyTimer = setTimeout(() => {
    node.classList.remove('is-denied');
    node._denyTimer = null;
  }, 460);
}

// ضربه روی گره‌ی مرحله: قفل ⇒ لرزش + توست؛ باز ⇒ اجرای فوری و تازه‌ی همان مرحله
function onStageNodeTap(level, node) {
  if (!Number.isInteger(level) || level < 1 || level > MAP_TOTAL) return;
  if (level > state.level) {
    denyStageTap(node);
    showToast('ابتدا مراحل قبلی را تکمیل کنید', 'info');
    return;
  }
  sound.playSnap();
  launchStageFresh(level);
}

// اجرای مستقیم مرحله از نقشه، همیشه با تخته‌ی نو و کاملاً حل‌نشده:
// • مرحله‌ی مرزی (state.level): همان مرحله‌ی واقعی با nonce تازه و بدون keepProgress؛
//   چون level تغییر نمی‌کند پیشرفت کلی حفظ می‌شود و فقط واژه‌ها/امتیاز همین تخته صفر می‌شوند.
// • مرحله‌ی تکمیل‌شده‌ی پیشین: تمرین امن با snapshot؛ بالاترین مرحله‌ی باز هرگز کم نمی‌شود.
function launchStageFresh(level) {
  if (!Number.isInteger(level) || level < 1 || level > MAP_TOTAL) return;
  if (level > state.level) return;

  const modal = document.getElementById('stageModal');

  if (level === state.level) {
    closeModal(modal);
    if (state.practiceLevel != null) exitPracticeMode();
    loadLevel(level, (Number(state.boardNonce) || 0) + 1);
    syncMenuHUD();
    showScreen('game');
    return;
  }

  startPracticeLevel(level);
}

// تمرین امن: مرحله‌ی تمرینی روی تخته می‌نشیند، اما پیشرفت واقعی بازیکن
// (level، claimedChests، سکه، قلک و واژه‌های کشف‌شده) دست‌نخورده می‌ماند.
function beginPractice(level) {
  if (state.practiceLevel == null) {
    state.practiceSnapshot = {
      level: state.level,
      coins: state.coins,
      piggyCount: state.piggyCount,
      claimedChests: [...state.claimedChests],
      boardNonce: state.boardNonce,
      levelScore: state.levelScore,
      foundTargets: new Set(state.foundTargets),
      revealedClues: normalizeRevealedClues(state.revealedClues),
      claimedWords: new Set(state.claimedWords),
      stageBonusWords: state.stageBonusWords.slice(),
      recentTargetWords: state.recentTargetWords.slice(),
      stageRewardedAds: state.stageRewardedAds,   // سقف کمک ویدیویی مرحله‌ی واقعی در تمرین دست نمی‌خورد
      freeReveals: getFreeReveals(),   // «کشف حرف» رایگانِ خرج‌شده در تمرین، در خروج برمی‌گردد
      freeShuffleAvailable: state.freeShuffleAvailable === true,
      // تخته‌ی زنده‌ی همین مرحله تا خروج از تمرین، همان تخته را (با همان موج‌ها) برگرداند
      stageBoard: typeof captureStageBoard === 'function' ? captureStageBoard() : null
    };
  }
  state.practiceLevel = level;
  // nonce تازه (جدا از nonce پیشرفت واقعی که در snapshot محفوظ است) ⇒ برهم‌ریخت نو
  practiceScrambleSeed += 1;
  loadLevel(level, (Number(state.boardNonce) || 0) + practiceScrambleSeed);
}

// خروج از تمرین (پایان مرحله‌ی تمرینی یا بازگشت به منو): بازگردانی پیشرفت واقعی
function exitPracticeMode() {
  // خروج از حالت چالش روزانه (توقف تایمر، پاک‌کردن نشان HUD، بازگردانی حافظه‌ی مولد)
  if (typeof onExitDailyMode === 'function') onExitDailyMode();
  if (state.practiceLevel == null) return false;

  const snapshot = state.practiceSnapshot;
  state.practiceLevel = null;
  state.practiceSnapshot = null;

  if (snapshot) {
    state.level = snapshot.level;
    state.coins = snapshot.coins;
    state.piggyCount = snapshot.piggyCount;
    state.claimedChests = [...snapshot.claimedChests];
    state.boardNonce = snapshot.boardNonce;
    state.levelScore = snapshot.levelScore;
    state.foundTargets = new Set(snapshot.foundTargets);
    state.revealedClues = normalizeRevealedClues(snapshot.revealedClues);
    state.claimedWords = new Set(snapshot.claimedWords);
    // snapshot چالش شبانه این فهرست را ندارد (و عوضش هم نمی‌کند)
    if (Array.isArray(snapshot.stageBonusWords)) state.stageBonusWords = snapshot.stageBonusWords.slice();
    if (Array.isArray(snapshot.recentTargetWords)) {
      state.recentTargetWords = snapshot.recentTargetWords.slice();
    }
    if (snapshot.freeReveals != null) state.freeReveals = Math.max(0, Math.floor(snapshot.freeReveals));
    if (snapshot.freeShuffleAvailable != null) state.freeShuffleAvailable = snapshot.freeShuffleAvailable === true;
    if (snapshot.stageRewardedAds != null) state.stageRewardedAds = normalizeStageRewardedAds(snapshot.stageRewardedAds);
  }

  // تخته‌ی واقعیِ همان لحظه‌ی ورود به تمرین (یا آخرین عکس معتبر همان مرحله) هم
  // بازگردانی می‌شود؛ وگرنه loadLevel تخته را از نو می‌ساخت و موج‌های حل‌شده از دست می‌رفت.
  const restoredBoard = snapshot && snapshot.stageBoard
    ? snapshot.stageBoard
    : (typeof lastRealStageBoard !== 'undefined' && lastRealStageBoard &&
       lastRealStageBoard.level === state.level &&
       (Number(lastRealStageBoard.nonce) || 0) === (Number(state.boardNonce) || 0)
      ? lastRealStageBoard : null);
  loadLevel(state.level, state.boardNonce, { keepProgress: true, stageBoard: restoredBoard });
  syncMenuHUD();
  return true;
}

function startPracticeLevel(level) {
  if (!Number.isInteger(level) || level < 1 || level > state.level) return;

  // پیش از loadLevel محاسبه می‌شود؛ چون loadLevel مقدار state.level را به مرحله‌ی تمرین می‌برد
  const verb = level < state.level ? 'تکرار' : 'شروع';
  beginPractice(level);
  closeModal(document.getElementById('stageModal'));
  showScreen('game');
  showToast(`${verb} مرحله ${toPersianNum(level)} • پیشرفت و پاداش ثبت نمی‌شود`, 'info');
}

// پرتره‌ی پادشاهان: نخست .jpg و اگر نبود، .jpeg (پشتیبانی king-4..king-10 با هر دو پسوند)
// با شکست هر دو، کلاس is-broken می‌نشیند تا مدالیون جانشین نمایش داده شود.
function setKingPortrait(img, eraNumber, alt) {
  if (!img) return;
  if (img.classList) img.classList.remove('is-broken');
  if (img.dataset) {
    img.dataset.kingNum = String(eraNumber);
    delete img.dataset.kingPortraitExt;
  }
  img.src = `assets/king-${eraNumber}.jpg`;
  if (alt != null) img.alt = alt;
}

function onKingPortraitError(img) {
  if (!img) return;
  const rawSrc = (img.getAttribute && img.getAttribute('src')) || img.src || '';
  const srcMatch = String(rawSrc).match(/king-(\d+)\.(jpe?g)(?:[?#]|$)/i);
  const dataNum = img.dataset ? Number(img.dataset.kingNum) : 0;
  const eraNumber = dataNum > 0 ? dataNum : (srcMatch ? Number(srcMatch[1]) : 0);
  const triedJpeg = (img.dataset && img.dataset.kingPortraitExt === 'jpeg')
    || (srcMatch && srcMatch[2].toLowerCase() === 'jpeg');
  if (eraNumber > 0 && !triedJpeg) {
    if (img.dataset) img.dataset.kingPortraitExt = 'jpeg';
    img.src = `assets/king-${eraNumber}.jpeg`;
    return;
  }
  if (img.classList) img.classList.add('is-broken');
}

// کارت شاهانه: پرتره، عنوان، صفت و نوار پیشرفت فصلِ انتخاب‌شده
// (و هم‌زمان سربرگ نقشه‌ی سفرنامه: عنوان دوران•پادشاه و قرص زرین پیشرفت)
function syncEraCard() {
  const era = ERAS[viewEraIndex];
  const card = document.getElementById('eraCard');
  if (!era || !card) return;

  const locked = isEraLocked(viewEraIndex);
  const done = eraLevelsDone(viewEraIndex);
  card.classList.toggle('is-locked', locked);
  // پوسته‌ی جواهری دوران روی کارت (۱ تا ۱۰)؛ فقط ویژگی داده تغییر می‌کند، بدون هیچ تغییری در چیدمان
  const eraThemeAttr = String(viewEraIndex + 1);
  if (card.dataset.era !== eraThemeAttr) card.dataset.era = eraThemeAttr;

  const portrait = document.getElementById('eraPortraitImg');
  if (portrait) setKingPortrait(portrait, viewEraIndex + 1, `پرتره‌ی ${era.title}`);
  const portraitFallback = document.getElementById('eraPortraitFallback');
  if (portraitFallback) {
    const numEl = portraitFallback.querySelector('.portrait-fallback-num');
    if (numEl) numEl.textContent = toPersianNum(viewEraIndex + 1);
    else portraitFallback.textContent = toPersianNum(viewEraIndex + 1);
  }

  const pill = document.getElementById('eraPill');
  if (pill) pill.textContent = era.label;
  const title = document.getElementById('eraTitle');
  if (title) title.textContent = era.title;
  const trait = document.getElementById('eraTrait');
  if (trait) trait.textContent = era.trait;
  const progressText = document.getElementById('eraProgressText');
  if (progressText) {
    progressText.textContent = `${toPersianNum(done)} / ${toPersianNum(CHAPTER_SIZE)} مرحله`;
  }
  const fill = document.getElementById('eraBarFill');
  if (fill) fill.style.width = `${(done / CHAPTER_SIZE) * 100}%`;

  document.querySelectorAll('#eraDots .era-dot').forEach(dot => {
    const active = Number(dot.dataset.era) === viewEraIndex;
    dot.classList.toggle('is-active', active);
    dot.setAttribute('aria-selected', String(active));
  });

  // فلش‌های دو سوی نقطه‌ها (LTR): چپ فقط در فصل اول و راست فقط در فصل دهم کم‌رنگ/غیرفعال است
  const prevBtn = document.getElementById('eraPrevBtn');
  if (prevBtn) {
    const atFirst = viewEraIndex <= 0;
    prevBtn.disabled = atFirst;
    prevBtn.classList.toggle('is-disabled', atFirst);
    prevBtn.setAttribute('aria-disabled', String(atFirst));
  }
  const nextBtn = document.getElementById('eraNextBtn');
  if (nextBtn) {
    const atLast = viewEraIndex >= CHAPTER_COUNT - 1;
    nextBtn.disabled = atLast;
    nextBtn.classList.toggle('is-disabled', atLast);
    nextBtn.setAttribute('aria-disabled', String(atLast));
  }

  const modalTitle = document.getElementById('stageModalTitle');
  if (modalTitle) modalTitle.textContent = `${era.era} • ${era.title}`;
  const modalSub = document.getElementById('stageModalSub');
  if (modalSub) modalSub.textContent = era.label.split('•')[0].trim();
  const progressPill = document.getElementById('stageProgressPill');
  if (progressPill) {
    progressPill.textContent = `${toPersianNum(done)} از ${toPersianNum(CHAPTER_SIZE)} مرحله`;
  }
  const progressBar = document.getElementById('stageProgressBar');
  if (progressBar) {
    progressBar.setAttribute('aria-valuenow', String(done));
    progressBar.setAttribute('aria-valuemax', String(CHAPTER_SIZE));
  }
  const progressFill = document.getElementById('stageProgressFill');
  if (progressFill) {
    progressFill.style.transform = `scaleX(${(done / CHAPTER_SIZE).toFixed(4)})`;
  }
}

// تالار پادشاهان: وضعیت هر ده فصل، نشانگر فصلِ انتخاب‌شده و پیشرفت کل سفر (از ۲۰۰ مرحله)
function syncKingsList() {
  const currentIndex = chapterIndexOf(state.level);
  let totalDone = 0;

  document.querySelectorAll('#kingsList .king-row').forEach(row => {
    const index = Number(row.dataset.era);
    const done = eraLevelsDone(index);
    const locked = isEraLocked(index);
    const isDone = !locked && done >= CHAPTER_SIZE;
    totalDone += done;

    row.classList.toggle('is-locked', locked);
    row.classList.toggle('is-done', isDone);
    row.classList.toggle('is-current', !locked && !isDone && index === currentIndex);
    row.classList.toggle('is-active', index === viewEraIndex);

    const stateEl = row.querySelector('.king-state');
    if (stateEl) {
      stateEl.textContent = locked
        ? 'قفل'
        : `${toPersianNum(done)} / ${toPersianNum(CHAPTER_SIZE)}`;
    }
    const fill = row.querySelector('.king-bar-fill');
    if (fill) fill.style.transform = `scaleX(${(done / CHAPTER_SIZE).toFixed(4)})`;
  });

  const journeyNum = document.getElementById('kingsJourneyNum');
  if (journeyNum) journeyNum.textContent = `${toPersianNum(totalDone)} / ${toPersianNum(MAP_TOTAL)}`;
  const journey = document.getElementById('kingsJourneyPill');
  if (journey) journey.setAttribute('title', `پیشرفت کل سفر: ${toPersianNum(totalDone)} از ${toPersianNum(MAP_TOTAL)} مرحله`);
}

function buildKingsList() {
  const host = document.getElementById('kingsList');
  if (!host) return;
  const frag = document.createDocumentFragment();

  ERAS.forEach((era, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'king-row';
    row.dataset.era = String(index);
    row.dataset.kingEra = String(index + 1);   // پالت رنگی ۱ تا ۱۰ برای مدالیون جانشین پرتره
    row.innerHTML =
      '<span class="king-medal">'
      + '<span class="king-portrait">'
      + `<img class="king-img" src="assets/king-${index + 1}.jpg" data-king-num="${index + 1}" alt="" style="width:100%; height:100%; object-fit:cover; object-position:center 15%;" onerror="onKingPortraitError(this)">`
      + '<span class="king-thumb-fallback" aria-hidden="true">'
      + '<svg class="king-fallback-emblem" viewBox="0 0 32 32" focusable="false">'
      + '<path class="fb-crown-body" d="M4.5 9.5L10.5 15 16 6l5.5 9 6-5.5-2.8 12.5H7.3z"/>'
      + '<path class="fb-crown-band" d="M7.6 25.6h16.8" fill="none" stroke-linecap="round"/>'
      + '</svg>'
      + `<i class="king-fallback-num">${toPersianNum(index + 1)}</i>`
      + '</span>'
      + `<span class="king-coin" aria-hidden="true"><i>${toPersianNum(index + 1)}</i></span>`
      + '</span>'
      + '<span class="king-check" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#icoVipCheck"/></svg></span>'
      + '</span>'
      + '<span class="king-txt">'
      + '<span class="king-name-row">'
      + `<b class="king-name">${era.title}</b>`
      + '<span class="king-active-tag">فصل فعال</span>'
      + '</span>'
      + `<i class="king-sub">${era.label}</i>`
      + '<span class="king-bar" aria-hidden="true"><i class="king-bar-fill"></i></span>'
      + '</span>'
      + '<span class="king-badge">'
      + '<svg class="king-badge-ic king-badge-ic--check" viewBox="0 0 24 24" aria-hidden="true"><use href="#icoVipCheck"/></svg>'
      + '<svg class="king-badge-ic king-badge-ic--lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.2" y="10.6" width="13.6" height="9.4" rx="2.4"/><path d="M8.4 10.6V8.2a3.6 3.6 0 0 1 7.2 0v2.4"/></svg>'
      + '<b class="king-state"></b>'
      + '</span>';
    frag.appendChild(row);
  });

  host.appendChild(frag);
}

// ساخت پویا و کاملِ هر ۱۰ دکمه‌ی .era-dot از ERAS در #eraDots؛ با هر فراخوانی از نو
// ساخته می‌شوند تا تعدادشان همیشه دقیقاً CHAPTER_COUNT و شنونده‌ی کلیکشان یکتا باشد.
function buildEraDots() {
  const host = document.getElementById('eraDots');
  if (!host) return;
  host.innerHTML = '';
  ERAS.forEach((era, index) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'era-dot' + (index === viewEraIndex ? ' is-active' : '');
    dot.dataset.era = String(index);
    dot.setAttribute('role', 'tab');
    dot.setAttribute('aria-label', era.label);
    dot.setAttribute('aria-selected', String(index === viewEraIndex));
    dot.addEventListener('click', () => {
      sound.playSnap();
      setViewEra(Number(dot.dataset.era));
    });
    host.appendChild(dot);
  });
}

// پیمایش فصل‌ها با دکمه‌های ‹ ›، نقطه‌ها و تالار پادشاهان
function setViewEra(index) {
  const clamped = Math.max(0, Math.min(CHAPTER_COUNT - 1, index));
  if (clamped === viewEraIndex) return;
  viewEraIndex = clamped;
  syncEraCard();
  updateMapStates();
  syncKingsList();
}

// متن راهنما و عنوان خزانه را از ثابت‌های اقتصادی زنده می‌خوانیم تا با نرخ‌های
// تازه (خزانه/صندوقچه) هم‌خوان بماند، بدون دست‌زدن به چیدمان index.html
function syncEconomyCopy() {
  const piggyBtn = document.getElementById('piggyBtn');
  if (piggyBtn) {
    piggyBtn.title = `خزانه‌ی واژگان • ${toPersianNum(PIGGY_CAPACITY)} واژه = ${toPersianNum(PIGGY_CAPACITY * PIGGY_COIN_VALUE)} سکه`;
  }
  const piggyNote = document.getElementById('modalPiggyNote') || document.querySelector('#piggyModal .q-note');
  if (piggyNote) {
    piggyNote.textContent = `هر واژه‌ی اضافه، ${toPersianNum(PIGGY_COIN_VALUE)} سکه در خزانه ذخیره می‌کند؛ پس از تکمیل، گنج خود را دریافت کنید.`;
  }
  const helpModal = document.getElementById('helpModal');
  const helpEconomy = helpModal && helpModal.querySelector('.space-y-3 > div:nth-child(3)');
  if (helpEconomy) {
    helpEconomy.innerHTML =
      `<div class="font-black text-amber-300 mb-1">۳. خزانه‌ی واژگان و صندوقچه</div>` +
      `هر واژه‌ی اضافه، ${toPersianNum(PIGGY_COIN_VALUE)} سکه در خزانه ذخیره می‌کند. با ${toPersianNum(PIGGY_CAPACITY)} واژه‌ی اضافه، خزانه را بگشایید و ` +
      `<strong class="text-amber-300">${toPersianNum(PIGGY_CAPACITY * PIGGY_COIN_VALUE)} سکه</strong> بگیرید. با رسیدن به هر ۱۰ مرحله، صندوقچه نقشه را لمس کنید و ` +
      `<strong class="text-amber-300">${toPersianNum(CHEST_REWARD)} سکه</strong> جایزه بگیرید!`;
  }
}

function syncMenuHUD() {
  const coins = document.getElementById('menuCoinCount');
  if (coins) coins.textContent = toPersianNum(state.coins);
  if (typeof syncShopBalance === 'function') syncShopBalance();

  const piggyText = document.getElementById('menuPiggyText');
  if (piggyText) piggyText.textContent = `${toPersianNum(state.piggyCount)}/${toPersianNum(PIGGY_CAPACITY)}`;

  const piggyFill = document.getElementById('menuPiggyFill');
  if (piggyFill) piggyFill.style.transform = piggyFillTransform(state.piggyCount);

  // دکمه‌ی اصلی CTA: یک ماده‌ی واحد زر ۲۴ عیار برای همه‌ی بازیکنان.
  // نخستین اجرا (سطح ≤ ۱ بدون مرحله‌ی پاک‌شده): فقط «شروع بازی»؛
  // بازیکن بازگشتی (سطح ≥ ۲): «ادامه بازی | مرحله X» در همان یک خط.
  const ctaLevel = Number(state.level) || 1;
  const isFirstRun = ctaLevel <= 1 && (!Array.isArray(state.claimedChests) || state.claimedChests.length === 0);
  const playCtaBtn = document.getElementById('playCtaBtn');
  if (playCtaBtn) playCtaBtn.classList.toggle('is-returning', !isFirstRun);

  const ctaLabel = document.getElementById('playCtaLabel');
  if (ctaLabel) ctaLabel.textContent = isFirstRun ? 'شروع بازی' : 'ادامه بازی';

  const ctaDivider = document.getElementById('playCtaDivider');
  if (ctaDivider) ctaDivider.hidden = isFirstRun;

  const ctaStage = document.getElementById('playCtaStage');
  if (ctaStage) {
    ctaStage.hidden = isFirstRun;
    ctaStage.textContent = isFirstRun ? '' : `مرحله ${toPersianNum(ctaLevel)}`;
  }

  syncEraCard();
  updateMapStates();
  syncKingsList();
  syncPiggyModal();

  const reelsApi = getWordReelsApi();
  if (reelsApi && typeof reelsApi.syncDockBadge === 'function') reelsApi.syncDockBadge();
  if (reelsApi && activeScreen === 'reels' && typeof reelsApi.syncHud === 'function') reelsApi.syncHud();
}


function syncSettingsUI() {
  const soundSwitch = document.getElementById('setSoundSwitch');
  const musicSwitch = document.getElementById('setMusicSwitch');
  const hapticsSwitch = document.getElementById('setHapticsSwitch');
  if (soundSwitch) {
    soundSwitch.classList.toggle('is-on', state.soundOn);
    soundSwitch.setAttribute('aria-checked', String(state.soundOn));
  }
  if (musicSwitch) {
    const musicOn = state.musicOn !== false;
    musicSwitch.classList.toggle('is-on', musicOn);
    musicSwitch.setAttribute('aria-checked', String(musicOn));
  }
  if (hapticsSwitch) {
    hapticsSwitch.classList.toggle('is-on', state.hapticsEnabled);
    hapticsSwitch.setAttribute('aria-checked', String(state.hapticsEnabled));
  }
  // کشوی درون‌بازی دقیقاً از همان وضعیت واقعی می‌خواند و همیشه با تنظیمات همگام است
  syncIngameAudioButtons();
}

/* ── کشوی تنظیمات درون‌بازی (چرخ‌دنده → موسیقی / صدای بازی / ترک مرحله) ──────
 * دکمه‌های موسیقی و صدا فقط از مسیر setMusicEnabled/setSoundEnabled تغییر
 * می‌کنند تا state، ذخیره‌سازی و مودال تنظیمات منوی اصلی هرگز از هم جدا نشوند. */
function syncIngameAudioButtons() {
  const musicBtn = document.getElementById('gameMusicToggleBtn');
  if (musicBtn && musicBtn.classList) {
    const musicOn = state.musicOn !== false;
    musicBtn.classList.toggle('is-muted', !musicOn);
    musicBtn.classList.toggle('is-on', musicOn);
    if (typeof musicBtn.setAttribute === 'function') musicBtn.setAttribute('aria-pressed', String(musicOn));
  }
  const soundBtn = document.getElementById('soundToggleBtn');
  if (soundBtn && soundBtn.classList) {
    const soundOn = state.soundOn === true;
    soundBtn.classList.toggle('is-on', soundOn);
    soundBtn.classList.toggle('is-muted', !soundOn);
    if (typeof soundBtn.setAttribute === 'function') soundBtn.setAttribute('aria-pressed', String(soundOn));
  }
}

function setIngameDrawerOpen(open) {
  const btn = document.getElementById('gameSettingsBtn');
  const drawer = document.getElementById('gameSettingsDrawer');
  if (!btn || !drawer || !drawer.classList || !btn.classList) return false;
  const next = open === true;
  drawer.classList.toggle('is-open', next);
  drawer.classList.toggle('hidden', !next);
  if (typeof drawer.setAttribute === 'function') drawer.setAttribute('aria-hidden', String(!next));
  if (typeof btn.setAttribute === 'function') btn.setAttribute('aria-expanded', String(next));
  btn.classList.toggle('is-open', next);
  if (next) syncIngameAudioButtons();
  return next;
}

function setGameSettingsOpen(open) {
  return setIngameDrawerOpen(open);
}

function isIngameDrawerOpen() {
  const drawer = document.getElementById('gameSettingsDrawer');
  return !!drawer && !!drawer.classList && drawer.classList.contains('is-open');
}

function closeIngameDrawer() {
  return setIngameDrawerOpen(false);
}

function toggleIngameDrawer() {
  return setIngameDrawerOpen(!isIngameDrawerOpen());
}

// ترک مرحله: نخست کشو بسته و مودال تأیید باز می‌شود؛ خروج فقط با دکمه‌ی تأیید
function openLeaveStageModal() {
  closeIngameDrawer();
  if (typeof openModalById === 'function') openModalById('leaveStageModal');
}

// تأیید ترک: دقیقاً همان جریان بازگشت پیشین به منوی اصلی (پاک‌کردن راهنما و
// کشیدن فعال، سپس showScreen('menu') با گذار صوتی و خروج از تمرین/چالش)
function confirmLeaveStage() {
  const modal = document.getElementById('leaveStageModal');
  if (modal && typeof closeModal === 'function' && modal.classList.contains('is-open')) {
    closeModal(modal);
  }
  closeIngameDrawer();
  if (typeof clearHintUI === 'function') clearHintUI();
  else if (typeof clearActiveHint === 'function') clearActiveHint();
  if (state.drag && state.drag.active) {
    state.drag.active = false;
    state.drag.axis = null;
    state.drag.offsetPx = 0;
    if (state.mode === 'DRAGGING') state.mode = 'IDLE';
  }
  showScreen('menu');
}

// ── ریلز واژه: دسترسی به ماژول و نقاط ورود اصلی ─────────────────────────────
// word-reels.js پس از ui-input.js بارگذاری می‌شود؛ لذا API همیشه هنگام رویداد خوانده
// می‌شود و در محیط‌های بدون ماژول با ایمنی کامل رد می‌شود.
function getWordReelsApi() {
  if (typeof WordReels !== 'undefined' && WordReels) return WordReels;
  if (typeof window !== 'undefined' && window && window.WordReels) return window.WordReels;
  if (typeof globalThis !== 'undefined' && globalThis && globalThis.WordReels) return globalThis.WordReels;
  return null;
}

function openWordReels() {
  showScreen('reels');
}

function closeWordReels() {
  if (activeScreen === 'reels') showScreen('menu');
}

// میانبر «خسته شدی؟ برو ریلز واژه» از مودال ترک مرحله: بستن مودال و سپس پاک‌سازی
// امن کشیدن/راهنما و گذار صوتی در showScreen('reels') انجام می‌شود.
function openWordReelsFromLeaveStage() {
  const modal = document.getElementById('leaveStageModal');
  if (modal && modal.classList) {
    if (typeof closeModal === 'function' && modal.classList.contains('is-open')) {
      closeModal(modal);
    } else {
      modal.classList.remove('is-open');
    }
  }
  showScreen('reels');
}


// جابه‌جایی نرم میان منوی اصلی، صفحه بازی و ریلز واژه (بدون از دست رفتن وضعیت)
function showScreen(name) {
  // جابه‌جایی صفحه/مرحله همیشه کشوی تنظیمات را می‌بندد
  closeIngameDrawer();
  if (name === activeScreen) {
    // همان صفحه (مثلاً شروع دوباره/تلاش مجدد): اگر مودال پیروزی باز است،
    // استینگ باید فوراً محو و خاموش شود تا به مرحله‌ی بعد سرریز نکند.
    if (typeof MusicController !== 'undefined' && MusicController &&
        typeof MusicController.isVictoryActive === 'function' && MusicController.isVictoryActive()) {
      stopVictoryMusic(280);
    }
    return;
  }
  // خروج از مرحله به منو راهنما، بنر و هایلایت‌های فعال را کاملاً پاک می‌کند
  if (name === 'menu') {
    if (typeof clearHintUI === 'function') clearHintUI();
    else if (typeof clearActiveHint === 'function') clearActiveHint();
  }
  // خروج از مرحله: پیل‌های شناور واژه‌ی خزانه و تایمرهایشان پاک می‌شوند
  if (name === 'menu' && typeof clearBonusWordFlights === 'function') clearBonusWordFlights(true);
  // خروج از تمرین پیش از بازگشت به منو تا پیشرفت واقعی نمایش داده شود
  if (name === 'menu') exitPracticeMode();
  const prevName = activeScreen;
  const resolveScreen = (screenName) => {
    if (screenName === 'menu') return menuScreen;
    if (screenName === 'reels') {
      return typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('screenReels')
        : null;
    }
    return gameScreen;
  };
  const prev = resolveScreen(prevName);
  const next = resolveScreen(name);
  if (!prev || !next) return;

  // ورود به ریلز واژه از هر مسیر: کشیدن و راهنمای فعال پاک و تمرین/چالش به مرحله‌ی
  // اصلی بازمی‌گردد تا سکه‌های ریلز مستقیماً به حساب واقعی بازیکن بنشینند. در کمپین
  // عادی تخته‌ی مرحله در حافظه دست‌نخورده می‌ماند تا CTA صندوقچه دقیقاً همان را برگرداند.
  if (name === 'reels') {
    if (state.practiceLevel != null || (typeof isDailyMode === 'function' && isDailyMode())) {
      if (typeof exitPracticeMode === 'function') exitPracticeMode();
    }
    if (state.drag) {
      state.drag.active = false;
      state.drag.axis = null;
      state.drag.offsetPx = 0;
    }
    if (state.mode === 'DRAGGING') state.mode = 'IDLE';
    if (typeof clearHintUI === 'function') clearHintUI();
    if (typeof flushProgress === 'function') flushProgress();
  }

  activeScreen = name;
  if (name === 'game') {
    if (typeof maybeShowLevelTwoMicroTip === 'function') maybeShowLevelTwoMicroTip(state.level);
    if (typeof notePlayerInteraction === 'function') notePlayerInteraction('screen');
    else if (typeof scheduleIdleNudgeCheck === 'function') scheduleIdleNudgeCheck();
  } else if (typeof clearIdleNudge === 'function') {
    clearIdleNudge();
  }

  if (prevName === 'reels' && name !== 'reels') {
    const reelsApi = getWordReelsApi();
    if (reelsApi && typeof reelsApi.onScreenExit === 'function') reelsApi.onScreenExit();
  }

  // موسیقی متن: منوی اصلی قطعه‌ی mainmenu.mp3 را با محو نرم بالا می‌آورد و
  // ورود به هر مرحله (کمپین، نقشه‌ی مراحل، تمرین یا چالش شبانه) آن را محو و
  // کاملاً خاموش می‌کند؛ بازگشت به منو دوباره با محو نرم پخش را آغاز می‌کند.
  if (typeof MusicController !== 'undefined') {
    MusicController.setScene(name === 'menu' ? 'menu' : 'gameplay');
  }

  prev.classList.remove('anim-in');
  next.classList.remove('anim-out');
  prev.classList.add('anim-out');
  next.classList.add('is-active', 'anim-in');

  setTimeout(() => {
    if (activeScreen !== prevName) prev.classList.remove('is-active');
    prev.classList.remove('anim-out');
  }, 250);
  setTimeout(() => {
    next.classList.remove('anim-in');
    positionToastLayer();
    positionFeedbackZones();
  }, 390);

  if (name === 'menu') {
    viewEraIndex = chapterIndexOf(state.level);
    syncMenuHUD();
  } else if (name === 'reels') {
    if (typeof positionToastLayer === 'function') positionToastLayer();
    const reelsApi = getWordReelsApi();
    if (reelsApi && typeof reelsApi.onScreenEnter === 'function') reelsApi.onScreenEnter();
  } else {
    applyGoalSlotLayout();
    fitBoardFrame();
    resizeCanvas();
    invalidateFeedbackGeometry();
    positionToastLayer();
    positionFeedbackZones();
    wakeBoardLoop();
  }
  updateComboUI();
  if (typeof syncTutorial === 'function') syncTutorial();
}

// ذرات طلایی معلق پس‌زمینه منو
function initMenuDust() {
  const host = document.getElementById('menuDust');
  if (!host) return;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 16; i++) {
    const dot = document.createElement('i');
    dot.style.setProperty('--x', `${(((i * 37) % 100) * 0.9 + 4).toFixed(1)}%`);
    dot.style.setProperty('--s', `${2 + (i % 4)}px`);
    dot.style.setProperty('--d', `${(9 + (i % 5) * 2.4).toFixed(1)}s`);
    dot.style.setProperty('--delay', `${(-(i * 1.7)).toFixed(1)}s`);
    dot.style.setProperty('--o', (0.25 + (i % 3) * 0.15).toFixed(2));
    dot.style.setProperty('--dx', `${(i % 2 ? 1 : -1) * (6 + (i % 5) * 4)}px`);
    frag.appendChild(dot);
  }
  // گوی‌های نورانی درشت‌تر (bokeh): لایه‌ی دوم برای عمق بیشتر روی تصویر کاخ
  for (let i = 0; i < 6; i++) {
    const ember = document.createElement('i');
    ember.className = 'is-ember';
    ember.style.setProperty('--x', `${(((i * 53) % 100) * 0.86 + 7).toFixed(1)}%`);
    ember.style.setProperty('--s', `${14 + (i % 3) * 8}px`);
    ember.style.setProperty('--d', `${(15 + (i % 4) * 3.2).toFixed(1)}s`);
    ember.style.setProperty('--delay', `${(-(i * 2.9)).toFixed(1)}s`);
    ember.style.setProperty('--o', (0.16 + (i % 3) * 0.07).toFixed(2));
    ember.style.setProperty('--dx', `${(i % 2 ? 1 : -1) * (10 + (i % 4) * 6)}px`);
    frag.appendChild(ember);
  }
  host.appendChild(frag);
}

/* هر مودالی که باز می‌شود، تخته را می‌پوشاند: هم حلقه‌ی رندر تخته می‌خوابد
 * (boardIsObscured) و هم انیمیشن‌های تزئینی CSS با کلاس body.is-covered
 * متوقف می‌شوند تا پشت پرده هیچ کامپوزیتوری کار نکند. */
function syncOverlayState() {
  const body = document.body;
  if (!body || !body.classList) return;
  body.classList.toggle('is-covered', boardIsObscured());
}

/* فروشگاه: سوییچ دو تب «بسته‌های سکه» / «اشتراک زرّین».
 * کاملاً نمایشی است: نه قیمتی، نه هندلر خریدی و نه وضعیت فروشگاهی را تغییر می‌دهد. */
function setShopTab(name) {
  const tab = name === 'vip' ? 'vip' : 'coins';
  const modal = document.getElementById('shopModal');
  if (!modal) return tab;
  modal.querySelectorAll('[data-shop-tab]').forEach(button => {
    const on = button.dataset.shopTab === tab;
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-selected', String(on));
  });
  const coins = document.getElementById('shopPanelCoins');
  const vip = document.getElementById('shopPanelVip');
  if (coins) coins.hidden = tab !== 'coins';
  if (vip) vip.hidden = tab !== 'vip';
  return tab;
}

function openModalById(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  // باز شدن مودال‌های پیروزی/چالش: هر راهنما و بنر فعال پشت پرده پاک می‌شود
  if ((id === 'victoryModal' || id === 'dailyModal' || id === 'dailyRecordModal') &&
      typeof clearHintUI === 'function') {
    clearHintUI();
  }
  modal.returnFocus = document.activeElement;
  if (id === 'settingsModal') syncSettingsUI();
  if (id === 'piggyModal') syncPiggyModal();
  modal.classList.add('is-open');
  document.querySelectorAll('[aria-controls="' + id + '"]').forEach(btn => {
    btn.setAttribute('aria-expanded', 'true');
  });
  if (id === 'shopModal') {
    vipRenewing = false;   // هر بار گشایش، کارت VIP از حالت «تمدید» خارج می‌شود
    setShopTab('coins');   // و فروشگاه همیشه روی تب پیش‌فرضِ بسته‌های سکه باز می‌شود
    syncShopUI();
    const shopScroll = modal.querySelector('.shop-scroll');
    if (shopScroll) shopScroll.scrollTop = 0;
  }
  syncOverlayState();
  const initialFocus = id === 'stageModal'
    ? (modal.querySelector('.stage-tile.is-current:not(.is-hidden)') || modal.querySelector('button:not(:disabled)'))
    : modal.querySelector('button:not(:disabled)');
  if (initialFocus) initialFocus.focus({ preventScroll: true });
}

function closeModal(modal) {
  if (!modal) return;
  if (modal.id === 'rewardedAdModal' && cancelAdPreview) {
    cancelAdPreview();
    return;
  }
  // بستن مودال پیروزی (کمپین یا چالش شبانه): محو نرم ~۲۸۰ms موسیقی پیروزی
  if (modal.id === 'victoryModal' || modal.id === 'dailyRecordModal') stopVictoryMusic(280);
  modal.classList.remove('is-open');
  document.querySelectorAll('[aria-controls="' + modal.id + '"]').forEach(btn => {
    btn.setAttribute('aria-expanded', 'false');
  });
  syncOverlayState();
  wakeBoardLoop();   // تخته پس از بسته شدن پرده یک فریم تمیز می‌گیرد
  if (modal.returnFocus && modal.returnFocus.isConnected) modal.returnFocus.focus({ preventScroll: true });
  // قلاب پس از بسته‌شدن مودال (توقف شمارش معکوس‌ها / خروج از کارت رکورد روزانه)
  if (typeof onModalClosed === 'function') onModalClosed(modal);
}


function bindMenuEvents() {
  // Tactile 24K-gold CTA (.play-cta) + lapis pedestal dock (.menu-dock): the
  // jewel emblems are static SVG in index.html; these handlers and IDs are unchanged.
  const playCta = document.getElementById('playCtaBtn');
  if (playCta) {
    playCta.addEventListener('click', () => {
      sound.playSnap();
      showScreen('game');
    });
  }

  // دکمه‌ی خانه‌ی پیشین با چرخ‌دنده‌ی تنظیمات جایگزین شده است؛ ترک مرحله از
  // کشوی درون‌بازی (bindEvents) با مودال تأیید #leaveStageModal انجام می‌شود.

  // موزاییک سفرنامه: ضربه روی صندوقچه‌ی بازشدنی ⇒ دریافت جایزه؛
  // ضربه روی کاشی ⇒ اجرای فوری همان مرحله (یا لرزش + توست اگر قفل باشد)
  if (stageGrid) {
    stageGrid.addEventListener('click', (e) => {
      const chest = e.target.closest('.map-chest');
      if (chest) {
        const now = Date.now();
        // دابل‌تپ تصادفی بلافاصله بعد از دریافت جایزه نباید ناخواسته مرحله را شروع کند
        if (chest._lastClaimAt && now - chest._lastClaimAt < 450) return;
        if (chest.classList.contains('is-claimable')) {
          onMapClick(e);
          if (state.claimedChests.includes(Number(chest.dataset.level))) chest._lastClaimAt = now;
          return;
        }
      }
      const node = e.target.closest('.map-node');
      if (!node) return;
      onStageNodeTap(Number(node.dataset.level), node);
    });
  }

  const menuCoinBox = document.getElementById('menuCoinBox');
  if (menuCoinBox) {
    menuCoinBox.addEventListener('click', (e) => {
      e.stopPropagation();
      openModalById('shopModal');
    });
  }

  const menuPiggyBtn = document.getElementById('menuPiggyBtn');
  if (menuPiggyBtn) menuPiggyBtn.addEventListener('click', () => openModalById('piggyModal'));

  const dockShopBtn = document.getElementById('dockShopBtn');
  if (dockShopBtn) dockShopBtn.addEventListener('click', () => openModalById('shopModal'));

  const dockSettingsBtn = document.getElementById('dockSettingsBtn');
  if (dockSettingsBtn) dockSettingsBtn.addEventListener('click', () => openModalById('settingsModal'));

  const dockKingsBtn = document.getElementById('dockKingsBtn');
  if (dockKingsBtn) {
    dockKingsBtn.addEventListener('click', () => {
      syncKingsList();
      openModalById('kingsModal');
    });
  }

  const dockReelsBtn = document.getElementById('dockReelsBtn');
  if (dockReelsBtn) {
    dockReelsBtn.addEventListener('click', () => openWordReels());
  }

  const stagePickerBtn = document.getElementById('stagePickerBtn');
  if (stagePickerBtn) {
    stagePickerBtn.addEventListener('click', () => {
      openStageTablet();
    });
  }

  // پیمایش فصل‌ها (LTR): ‎<‎ چپ = فصل قبلی، ‎>‎ راست = فصل بعدی، نقطه‌ها و کشیدن روی کارت
  const eraPrevBtn = document.getElementById('eraPrevBtn');
  if (eraPrevBtn) {
    eraPrevBtn.addEventListener('click', () => {
      sound.playSnap();
      setViewEra(viewEraIndex - 1);
    });
  }
  const eraNextBtn = document.getElementById('eraNextBtn');
  if (eraNextBtn) {
    eraNextBtn.addEventListener('click', () => {
      sound.playSnap();
      setViewEra(viewEraIndex + 1);
    });
  }
  // نقطه‌های صفحه‌بندی از ERAS ساخته می‌شوند (۱۰ نقطه) و هر کدام شنونده‌ی خود را دارند
  buildEraDots();

  const eraCard = document.getElementById('eraCard');
  if (eraCard) {
    let swipeStartX = null;
    const beginSwipe = (x) => { if (typeof x === 'number') swipeStartX = x; };
    const endSwipe = (x) => {
      if (swipeStartX === null || typeof x !== 'number') return;
      const dx = x - swipeStartX;
      // نخستین رویداد پایانی (pointerup یا touchend) ژست را می‌بندد؛ رویداد دوم همان ژست
      // چون swipeStartX خالی است بی‌اثر می‌ماند تا یک کشیدن هرگز دو فصل جلو نرود.
      swipeStartX = null;
      if (Math.abs(dx) < 40) return;
      // کشیدن طبیعی LTR: کشیدن به چپ (dx < 0) فصل بعدیِ سمت راست، کشیدن به راست فصل قبلیِ سمت چپ
      setViewEra(viewEraIndex + (dx < 0 ? 1 : -1));
    };
    eraCard.addEventListener('pointerdown', (e) => beginSwipe(e.clientX));
    eraCard.addEventListener('pointerup', (e) => endSwipe(e.clientX));
    eraCard.addEventListener('pointercancel', () => { swipeStartX = null; });
    eraCard.addEventListener('touchstart', (e) => {
      const touch = e.touches && e.touches[0];
      if (touch) beginSwipe(touch.clientX);
    }, { passive: true });
    eraCard.addEventListener('touchend', (e) => {
      const touch = e.changedTouches && e.changedTouches[0];
      if (touch) endSwipe(touch.clientX);
    }, { passive: true });
    eraCard.addEventListener('touchcancel', () => { swipeStartX = null; });
  }

  // تالار پادشاهان: انتخاب فصل، کارت شاهانه را روی همان پادشاه می‌برد
  const kingsList = document.getElementById('kingsList');
  if (kingsList) {
    kingsList.addEventListener('click', (e) => {
      const row = e.target.closest('.king-row');
      if (!row) return;
      setViewEra(Number(row.dataset.era));
      closeModal(document.getElementById('kingsModal'));
    });
  }

  document.getElementById('breakPiggyBtn').addEventListener('click', breakPiggyBank);
  document.getElementById('rewardedAdBtn').addEventListener('click', () => window.GameMonetization.showRewardedAd());
  // خرید: هر دکمه‌ی دارای data-sku (کارت VIP، گنجینه‌ی آغازین، بسته‌های سکه)
  document.querySelectorAll('#shopModal [data-sku]').forEach(button => {
    button.addEventListener('click', () => window.GameMonetization.purchaseProduct(
      button.dataset.sku, button.dataset.coins != null ? Number(button.dataset.coins) : undefined));
  });
  // کارت VIP: سوییچ ۱ ماهه/۳ ماهه، دریافت جیره‌ی روزانه و تمدید اشتراک
  document.querySelectorAll('#shopModal [data-plan]').forEach(tab => {
    tab.addEventListener('click', () => selectVipPlan(tab.dataset.plan));
  });
  // تب‌های فروشگاه: فقط نمایشِ پنل فعال را عوض می‌کنند
  document.querySelectorAll('#shopModal [data-shop-tab]').forEach(tab => {
    tab.addEventListener('click', () => setShopTab(tab.dataset.shopTab));
  });
  const vipClaimBtn = document.getElementById('shopVipClaimBtn');
  if (vipClaimBtn) vipClaimBtn.addEventListener('click', claimVipRationFromShop);
  const vipRenewBtn = document.getElementById('shopVipRenewBtn');
  if (vipRenewBtn) vipRenewBtn.addEventListener('click', toggleVipRenewal);

  // کلید صدا و لرزش در مودال تنظیمات: هر دو از تابع‌های مشترک audio.js
  // عبور می‌کنند تا وضعیت، آیکون و ذخیره همیشه یکسان بمانند
  const soundSwitch = document.getElementById('setSoundSwitch');
  if (soundSwitch) {
    soundSwitch.addEventListener('click', () => {
      const on = setSoundEnabled(!state.soundOn);
      if (on) SFX.confirmChime();
    });
  }

  // کلید موسیقی متن: خاموش‌کردن، محو سریع (~۲۵۰ms) و توقف کامل؛ روشن‌کردن فقط
  // روی منوی اصلی محو نرم را از نو آغاز می‌کند (درون مرحله کاری انجام نمی‌دهد)
  const musicSwitch = document.getElementById('setMusicSwitch');
  if (musicSwitch) {
    musicSwitch.addEventListener('click', () => {
      setMusicEnabled(state.musicOn === false);
    });
  }

  const hapticsSwitch = document.getElementById('setHapticsSwitch');
  if (hapticsSwitch) {
    hapticsSwitch.addEventListener('click', () => {
      setHapticsEnabled(!state.hapticsEnabled);
    });
  }

  // بستن مودال‌ها با ضربه روی پس‌زمینه، دکمه X یا کلید Escape
  document.querySelectorAll('.q-modal').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.closest('[data-close]')) closeModal(modal);
    });
  });

  window.addEventListener('keydown', (e) => {
    const modals = [...document.querySelectorAll('.q-modal.is-open')];
    const topModal = modals[modals.length - 1];
    if (!topModal) return;
    if (e.key === 'Escape') closeModal(topModal);
    if (e.key === 'Tab') {
      // فقط دکمه‌های قابل‌مشاهده: ۸۰ کاشیِ is-hidden فصل‌های دیگر در تله‌ی Tab حساب نشوند
      const buttons = [...topModal.querySelectorAll('button:not(:disabled)')].filter(el =>
        typeof el.getClientRects !== 'function' || el.getClientRects().length > 0);
      if (!buttons.length) return;
      const index = buttons.indexOf(document.activeElement);
      if (index < 0 || (e.shiftKey && index === 0) || (!e.shiftKey && index === buttons.length - 1)) {
        e.preventDefault();
        buttons[e.shiftKey ? buttons.length - 1 : 0].focus();
      }
    }
  });
}

function initMenuScreen() {
  buildMapNodes();
  buildKingsList();
  initMenuDust();
  syncEconomyCopy();
  viewEraIndex = chapterIndexOf(state.level);
  buildEraDots();
  syncKingsList();
  syncMenuHUD();
  syncSettingsUI();
}

window.onload = function () {
  loadSave();
  // مرحله‌ی ذخیره‌شده با همان seed و همان پیشرفت بازسازی می‌شود
  loadLevel(state.level, state.boardNonce, { keepProgress: true });
  bindEvents();
  initMenuScreen();
  if (typeof initDailyLeaderboard === 'function') initDailyLeaderboard();
  if (typeof initWeeklyLeague === 'function') initWeeklyLeague();
  // موسیقی منو پس از مسیریابی اولیه: اگر لینک مستقیم چالش شبانه بازیکن را
  // مستقیم به تخته برده باشد، موسیقی منو هرگز آغاز نمی‌شود.
  if (typeof MusicController !== 'undefined') {
    MusicController.setScene(activeScreen === 'menu' ? 'menu' : 'gameplay');
  }
  // بافت صوتی در زمان بیکاری ساخته می‌شود تا نخستین تیک کشیدن استال نکند
  if (state.soundOn && SFX.prewarm) {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => SFX.prewarm(), { timeout: 1500 });
    else setTimeout(() => SFX.prewarm(), 500);
  }
  // حلقه‌ی تخته «به‌درخواست» است: در منو هیچ فریمی گرفته نمی‌شود؛
  // نخستین فریم هنگام ورود به صفحه‌ی بازی (showScreen) کشیده می‌شود.
  wakeBoardLoop();
};
