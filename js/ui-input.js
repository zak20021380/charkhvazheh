/* ============================================================================
 *  js/ui-input.js — HUD, objective slots, drag/swipe, modals, bootstrap
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: pointer/touch conveyor drag · objective-card slots & reveal orbs ·
 *  fitBoardFrame · HUD + power-up state · toasts · 100-level saga map & menu
 *  HUD · modal open/close + focus trap · bindEvents + window.onload bootstrap.
 * ==========================================================================*/

/********************************************************************
 * ۸. سیستم کشیدن نوار نقاله (Live Pixel-by-Pixel Conveyor Drag)
 ********************************************************************/
// مستطیل بوم از کش خوانده می‌شود (fitBoardFrame / resize / scroll آن را
// تازه می‌کنند) تا pointermove و touchmove هیچ layout read نداشته باشند.
function getPointerPos(e) {
  const r = getBoardRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  // تبدیل مختصات بصری به مختصات چیدمان بوم (مستقل از transform والدین)
  return {
    x: (clientX - r.left) / r.sx,
    y: (clientY - r.top) / r.sy
  };
}

// نگاشت نقطه‌ی لمس به خانه‌ی شبکه با همان چیدمان متقارن رندر
function getCellAtPoint(pos) {
  const L = getBoardLayout();
  const c = Math.floor((pos.x - L.x) / L.pitch);
  const r = Math.floor((pos.y - L.y) / L.pitch);
  return {
    c: Math.max(0, Math.min(gridSize - 1, c)),
    r: Math.max(0, Math.min(gridSize - 1, r))
  };
}

function onPointerDown(e) {
  // قفل موقت: فقط در حین شکستن/سقوط کاشی‌ها (بلافاصله پس از نشستن آزاد می‌شود)
  if (state.inputLocked) return;

  // یک‌بار در شروع لمس، مستطیل بوم تازه می‌شود تا کل حرکتِ انگشت بدون
  // هیچ خواندنی از چیدمان (و بدون reflow) روی مختصات دقیق بنشیند
  refreshBoardRect();

  if (state.mode === 'BOMB_TARGET') {
    const pos = getPointerPos(e);
    const cell = getCellAtPoint(pos);
    executeBombAt(cell.r, cell.c);
    return;
  }

  if (state.mode !== 'IDLE') return;
  sound.init();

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
    if (Math.abs(dx) >= Math.abs(dy)) {
      state.drag.axis = 'ROW';
      state.drag.index = state.drag.row;
    } else {
      state.drag.axis = 'COL';
      state.drag.index = state.drag.col;
    }
    state.mode = 'DRAGGING';
    state.hint = null; // پاک کردن راهنما به محض حرکت بازیکن
  }

  const pitch = getBoardLayout().pitch;
  state.drag.offsetPx = state.drag.axis === 'ROW' ? dx : dy;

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
    return;
  }

  // محاسبه تعداد خانه‌های جابجایی و انیمیشن Ease-Out Snap
  const pitch = getBoardLayout().pitch;
  const shiftSteps = Math.round(state.drag.offsetPx / pitch);
  const targetPx = shiftSteps * pitch;
  const startPx = state.drag.offsetPx;

  state.mode = 'SNAPPING';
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

    if (t < 1) {
      requestAnimationFrame(animateSnap);
    } else {
      // اعمال چرخش حلقوی روی آرایه ۵×۵
      if (shiftSteps !== 0) {
        applyCyclicShift(state.drag.axis, state.drag.index, shiftSteps);
        sound.playSnap();
      }
      state.drag.axis = null;
      state.drag.offsetPx = 0;

      if (shiftSteps !== 0) {
        resolveBoardScan(false);
      } else {
        state.mode = 'IDLE';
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
    slot.textContent = letters[i] || '';
    slot.style.animationDelay = `${delay + i * 70}ms`;
    slot.classList.add('is-filled');
  });
}

// ── اندازه‌ی قاب چوبی تخته از فضای عمودی باقی‌مانده ───────────────────
//   خانه‌های کارت هدف اکنون اندازه‌ی ثابت و لمسی دارند (clamp در CSS) و
//   خودشان در یک یا دو ردیف می‌نشینند؛ پس تخته باید بر اساس ارتفاع
//   باقی‌مانده‌ی ستون بازی اندازه بگیرد تا قاب چوبی و سه دکمه‌ی قدرت
//   هرگز بریده نشوند. هندسه‌ی متقارن بوم دست‌نخورده می‌ماند چون قاب
//   همیشه مربعِ دقیق است.
const BOARD_MAX_PX = 436;
const BOARD_MIN_PX = 150;

function fitBoardFrame() {
  const stage = document.querySelector('.board-stage');
  const frame = boardFrameEl || document.querySelector('.board-frame');
  if (!stage || !frame) return;

  const stageW = stage.clientWidth;
  const stageH = stage.clientHeight;
  if (!stageW || !stageH) return;

  const size = Math.max(BOARD_MIN_PX, Math.floor(Math.min(stageW, stageH, BOARD_MAX_PX)));
  if (frame.dataset.fitSize === String(size)) return;
  frame.dataset.fitSize = String(size);
  frame.style.setProperty('--frame-size', `${size}px`);

  // کرسی سنگی زیر تخته: کمی پهن‌تر از قاب، اما هرگز پهن‌تر از صحنه
  const plinth = document.querySelector('.board-plinth');
  if (plinth) plinth.style.width = `${Math.min(stageW, size + 44)}px`;

  // اندازه‌ی قاب عوض شد ⇒ معیارهای بوم و مستطیل آن باید از نو خوانده شوند
  invalidateBoardMetrics();
  syncCanvasBackingStore();
  refreshBoardRect();
}

// ساخت/همگام‌سازی گروه‌های خانه بر اساس واژه‌های هدف همین مرحله.
// اگر فهرست واژه‌ها عوض شده باشد، کارت از نو ساخته می‌شود و واژه‌های
// از پیش یافته (بارگذاری ذخیره) بی‌درنگ پر می‌شوند.
function buildObjectiveSlots() {
  if (!goalSlotsEl) return;
  const words = state.targetWords || [];
  const signature = words.join('|');
  const rebuilt = signature !== goalSlotsSignature;

  if (rebuilt) {
    goalSlotsSignature = signature;
    goalSlotsEl.innerHTML = '';

    words.forEach(word => {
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
    // ارتفاع کارت با شمار ردیف‌ها تغییر می‌کند → تخته دوباره جا می‌گیرد
    fitBoardFrame();
  }

  goalSlotsEl.querySelectorAll('.obj-word').forEach(group => {
    const word = group.dataset.word;
    const filled = state.foundTargets.has(word);
    group.classList.toggle('is-done', filled);

    if (!filled) {
      group.querySelectorAll('.obj-slot').forEach(slot => {
        slot.classList.remove('is-filled');
        slot.textContent = '';
      });
    } else if (rebuilt) {
      fillWordSlots(group, word, 0);
    }
  });
}

// روشن کردن حروف یک واژه در لحظه‌ی نشستن گوی طلایی روی گروهش
function revealWordSlots(word) {
  const group = findGoalWordGroup(word);
  if (!group) return false;
  group.classList.add('is-done');
  group.setAttribute('aria-label', displayWord(word));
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
    piggyFill.style.width = `${Math.min(100, (state.piggyCount / PIGGY_CAPACITY) * 100)}%`;
  }

  // خانه‌های خالی/پرشده‌ی واژه‌های هدف
  buildObjectiveSlots();

  updatePowerStates();
  syncMenuHUD();
}

// حالت بصری «سکه کافی نیست» برای دکمه‌های قدرت (فقط ظاهری، منطق بازی دست‌نخورده)
const POWER_COSTS = { btnBomb: 25, btnHint: 20, btnShuffle: 15 };
function updatePowerStates() {
  Object.keys(POWER_COSTS).forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('is-locked', state.coins < POWER_COSTS[id]);
  });
}

// مکث جشن پایان مرحله: کل آبشار (قفل ← شکستن ← سقوط) و نشستن گوی‌های طلایی
// کاملاً تمام شده و خانه‌های هدف پر شده‌اند؛ تازه آن‌وقت جشن آغاز می‌شود.
const VICTORY_PAUSE_MS = 1200;
let victoryTimer = null;
let pendingVictory = null;

function checkLevelCompletion() {
  if (state.mode === 'VICTORY' || state.mode === 'VICTORY_WAIT') return;
  // تا گوی‌های در راه ننشینند، مرحله بسته نمی‌شود (تا حروف در کارت دیده شوند)
  if (slotRevealQueue > 0) return;
  // هدف مرحله: پر شدن همه‌ی خانه‌های واژه‌های هدف
  if (!allTargetsFound()) return;

  const cfg = getLevelConfig(state.level);
  pendingVictory = {
    level: state.level,
    reward: cfg.reward,
    isMilestone: state.level % 5 === 0,
    solved: state.foundTargets.size,
    total: state.targetWords.length,
    bonus: state.stageBonusWords.length,
    score: state.levelScore
  };

  // ۱) قفل ورودی تخته: در مکث جشن هیچ لغزش اضافه‌ای پذیرفته نمی‌شود
  state.mode = 'VICTORY_WAIT';
  lockBoardInput();

  // ۲) ضرب‌آهنگ جشن: درخشش طلایی کارت هدف، کاغذرنگی و فنفار پیروزی
  pulseStageClearCard(VICTORY_PAUSE_MS);
  const L = getBoardLayout();
  const center = boardToViewport(L.W / 2, L.H / 2);
  fxConfetti({ x: center.x, y: center.y });
  SFX.victoryFanfare();

  // پاداش و پیشرفت همین‌جا ثبت می‌شوند تا با بستن صفحه در مکث از دست نروند.
  // پیشرفت واژه‌های هدف و قفل واژه‌ها به مرحله‌ی تمام‌شده تعلق دارند؛
  // loadLevel بعدی هر دو را از صفر شروع می‌کند.
  state.coins += pendingVictory.reward + (pendingVictory.isMilestone ? 100 : 0);
  state.level += 1;
  saveProgress();

  // ۳) پس از مکث، مودال پیروزی نرم باز می‌شود
  victoryTimer = setTimeout(openVictoryModal, VICTORY_PAUSE_MS);
}

// ستایش‌های فارسیِ متناسب با عملکرد بازیکن؛ هر دسته لحن خودش را دارد:
// واژه‌های اضافه‌ی زیاد → نبوغ واژگانی، امتیاز بالا → تیزی ذهن، پاک‌سازی معمولی → تسلط.
const VICTORY_PRAISE = {
  bonus: [
    'ذهن تیزبین تو هیچ واژه‌ای رو از قلم ننداخت؛ فراتر از انتظار درخشیدی!',
    'هوش کلامی فوق‌العاده‌ای داری؛ واژه‌های پنهان مثل آهنربا جذبت می‌شن!',
    'کمتر کسی با این دقت سراغ واژه‌های اضافه می‌ره؛ واقعاً تحسین‌برانگیزه!',
    'دایره واژگان و سرعت کشف تو توی این مرحله بی‌نظیر بود!'
  ],
  highScore: [
    'تمرکز و سرعت عملت فوق‌العاده‌ست؛ چیدمان حروف رو مثل یک استاد واقعی خوندی!',
    'الگوی ذهنی‌ت بی‌نقص کار می‌کنه؛ در کمترین زمان بهترین واژه‌ها رو شکار کردی!',
    'هوش تحلیلی و دقت بالات این مرحله رو به یک نمایش درخشان تبدیل کرد!'
  ],
  clean: [
    'دقت و هوشمندی‌ت توی پیدا کردن واژه‌ها واقعاً چشم‌گیره؛ یک قدم بزرگ جلو افتادی!',
    'ذهن خلاق تو از دل حروف پراکنده نظم ساخت؛ کارت بی‌نقص بود!',
    'تسلطت روی واژه‌های فارسی واقعاً تحسین‌برانگیزه؛ آماده‌ی چالش بعدی هستی!',
    'نگاه تیزبین و تمرکز بالات این مرحله رو به سادگی فتح کرد!',
    'هر مرحله با هوشمندی بیشتری جلو می‌ری؛ این پیروزی کاملاً حق تو بود!'
  ]
};
let lastVictoryQuotePool = null;
let lastVictoryQuoteIndex = -1;

// انتخاب ستایش بدون تکرار پشت‌سرهم: اگر دسته همان دسته‌ی قبلی باشد،
// جمله‌ی قبلی کنار گذاشته می‌شود تا دو مرحله‌ی پیاپی هم‌متن نباشند.
function pickVictoryPraise({ bonusCount, levelScore, level }) {
  const pool = bonusCount >= 2 ? VICTORY_PRAISE.bonus
    : levelScore >= 600 ? VICTORY_PRAISE.highScore
    : VICTORY_PRAISE.clean;
  let index = Math.floor(Math.random() * pool.length);
  if (pool === lastVictoryQuotePool && index === lastVictoryQuoteIndex) {
    index = (index + 1) % pool.length;
  }
  lastVictoryQuotePool = pool;
  lastVictoryQuoteIndex = index;
  return pool[index];
}

// نشان رتبه‌ی مرحله: عنوان طلایی متناسب با کیفیت عملکرد
function victoryRankTitle(bonusCount, levelScore) {
  if (bonusCount >= 2) return '👑 نابغه واژه‌ها';
  if (levelScore >= 600) return '⚡ ذهن تیزبین';
  return '✨ استاد چرخ‌واژه';
}

// پر کردن مودال پیروزی و باز کردن نرم آن (پس از پایان مکث جشن)
function openVictoryModal() {
  victoryTimer = null;
  const summary = pendingVictory;
  pendingVictory = null;
  if (!summary) return;

  state.mode = 'VICTORY';

  document.getElementById('victoryTitle').textContent = `مرحله ${toPersianNum(summary.level)} تکمیل شد!`;
  document.getElementById('victoryCoins').textContent = `+${toPersianNum(summary.reward)} سکه`;
  document.getElementById('victoryRankBadge').textContent = victoryRankTitle(summary.bonus, summary.score);
  document.getElementById('victoryPraise').textContent = pickVictoryPraise({
    bonusCount: summary.bonus,
    levelScore: summary.score,
    level: summary.level
  });

  // ردیف قرص‌های خلاصه‌ی مرحله
  document.getElementById('sumTargets').textContent =
    `${toPersianNum(summary.solved)} / ${toPersianNum(summary.total)}`;
  document.getElementById('sumBonus').textContent = toPersianNum(summary.bonus);
  document.getElementById('sumScore').textContent = toPersianNum(summary.score);

  const chestRow = document.getElementById('milestoneChestRow');
  if (summary.isMilestone) {
    chestRow.classList.remove('hidden');
    chestRow.classList.add('flex');
  } else {
    chestRow.classList.add('hidden');
    chestRow.classList.remove('flex');
  }

  const modal = document.getElementById('victoryModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex', 'is-open');

  syncMenuHUD();
}

function startNextLevel() {
  if (victoryTimer) {
    clearTimeout(victoryTimer);
    victoryTimer = null;
  }
  pendingVictory = null;

  const modal = document.getElementById('victoryModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex', 'is-open');

  state.hint = null;
  state.mode = 'IDLE';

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
  // در بازی زیر کارت هدف؛ در منو زیر نوار وضعیت
  const anchor = activeScreen === 'menu'
    ? document.querySelector('.menu-top')
    : document.querySelector('.objective-card');
  if (!anchor) return;
  layer.style.top = `${Math.round(anchor.getBoundingClientRect().bottom + 4)}px`;
}

function showToast(message, type = 'info') {
  positionToastLayer();
  const container = document.getElementById('toastOverlay');
  const el = document.createElement('div');
  const bgClass = type === 'gold'
    ? 'bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 border-white'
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


/********************************************************************
 * ۱۳. راه‌اندازی رویدادها و شروع بازی
 ********************************************************************/
function bindEvents() {
  window.addEventListener('resize', () => {
    fitBoardFrame();
    resizeCanvas();
    markFxViewDirty();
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

  // دکمه‌های قدرت کمکی
  document.getElementById('btnBomb').addEventListener('click', toggleBombMode);
  document.getElementById('cancelBombBtn').addEventListener('click', cancelBombMode);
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
  window.addEventListener('resize', positionToastLayer);

  // دکمه صدا
  const soundBtn = document.getElementById('soundToggleBtn');
  const updateSoundIcons = () => {
    document.getElementById('soundOnIcon').classList.toggle('hidden', !state.soundOn);
    document.getElementById('soundOffIcon').classList.toggle('hidden', state.soundOn);
  };
  updateSoundIcons();

  soundBtn.addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    sound.enabled = state.soundOn;
    updateSoundIcons();
    saveProgress();
    if (state.soundOn) sound.playSnap();
  });

  // منوی شناور تنظیمات؛ شنونده‌های اصلی خانه/راهنما/صدا دست‌نخورده می‌مانند
  const gameSettingsBtn = document.getElementById('gameSettingsBtn');
  const gameSettingsPopover = document.getElementById('gameSettingsPopover');
  const setGameSettingsOpen = (open) => {
    if (!gameSettingsBtn || !gameSettingsPopover) return;
    gameSettingsPopover.classList.toggle('hidden', !open);
    gameSettingsBtn.setAttribute('aria-expanded', String(open));
  };
  if (gameSettingsBtn && gameSettingsPopover) {
    gameSettingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setGameSettingsOpen(gameSettingsPopover.classList.contains('hidden'));
    });
    gameSettingsPopover.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('button')) setGameSettingsOpen(false);
    });
    window.addEventListener('click', () => setGameSettingsOpen(false));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setGameSettingsOpen(false);
    });
  }

  // مودال راهنما
  const helpModal = document.getElementById('helpModal');
  const openHelp = () => {
    helpModal.classList.remove('hidden');
    helpModal.classList.add('flex');
  };
  const closeHelp = () => {
    helpModal.classList.add('hidden');
    helpModal.classList.remove('flex');
  };
  document.getElementById('helpBtn').addEventListener('click', openHelp);
  document.getElementById('closeHelpBtn').addEventListener('click', closeHelp);
  document.getElementById('gotItHelpBtn').addEventListener('click', closeHelp);

  // دکمه مرحله بعد
  document.getElementById('nextLevelBtn').addEventListener('click', startNextLevel);

  // منوی اصلی، نقشه مراحل و مودال‌ها
  bindMenuEvents();
}


/********************************************************************
 * ۱۴. منوی اصلی، نقشه ۱۰۰ مرحله‌ای و مودال‌ها (فروشگاه / تنظیمات / قلک)
 ********************************************************************/
const MAP_TOTAL = 100;   // تعداد کل مراحل نقشه
const MAP_STEP = 86;     // فاصله عمودی هر گره (px)
const MAP_PAD = 46;      // حداقل حاشیه بالا و پایین نقشه (px)
const MAP_AMP = 25;      // دامنه پیچش افقی مسیر (درصد عرض)
const CHAPTER_SIZE = 20; // هر فصل ۲۰ مرحله
const CHAPTER_GAP = 62;  // فضای اضافه برای لوحِ فصل میان دو فصل (px)

// پنج فصلِ سفر: لوح گردویی-برنجی پیش از مرحله‌ی آغاز هر فصل می‌نشیند
const MAP_CHAPTERS = [
  { title: 'فصل اول', range: 'مراحل ۱ تا ۲۰', name: 'باغِ فیروزه و انار' },
  { title: 'فصل دوم', range: 'مراحل ۲۱ تا ۴۰', name: 'کاروانسرای جاده ابریشم' },
  { title: 'فصل سوم', range: 'مراحل ۴۱ تا ۶۰', name: 'بازار مسگرها و فیروزه‌تراشان' },
  { title: 'فصل چهارم', range: 'مراحل ۶۱ تا ۸۰', name: 'رصدخانه و گنبد مینا' },
  { title: 'فصل پنجم', range: 'مراحل ۸۱ تا ۱۰۰', name: 'تالار آینه و چهل‌ستون' }
];
const CHAPTER_COUNT = MAP_CHAPTERS.length;

// ویگنت‌های تزئینیِ فضای خالی: فانوس آویز، طاق جناغی، سرو، انار، اسطرلاب، طومار
const MAP_VIGNETTES = ['lantern', 'arch', 'cypress', 'pomegranate', 'astrolabe', 'scroll'];
const VIGNETTE_ART = {
  lantern: '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">'
    + '<path d="M32 0v13" stroke="#D8AE5E" stroke-width="1.5"/>'
    + '<path d="M24 13h16l5 7-5 20H24l-5-20z" fill="rgba(245,185,66,.16)" stroke="#D8AE5E" stroke-width="1.6" stroke-linejoin="round"/>'
    + '<path d="M28 20h8l2.4 5-2.4 11h-8L25.6 25z" fill="url(#gGold)"/>'
    + '<path d="M24 40h16l-3 6H27z" fill="#D8AE5E"/>'
    + '<circle cx="32" cy="49" r="2.2" fill="#F5B942"/></svg>',
  arch: '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">'
    + '<path d="M12 60V30c0-12 8-20 20-26 12 6 20 14 20 26v30" stroke="#D8AE5E" stroke-width="1.8" stroke-linejoin="round"/>'
    + '<path d="M19 60V32c0-9 6-15 13-20 7 5 13 11 13 20v28" fill="rgba(245,185,66,.09)" stroke="#D8AE5E" stroke-opacity=".7" stroke-width="1.2"/>'
    + '<path d="M7 60h50" stroke="#D8AE5E" stroke-width="1.8" stroke-linecap="round"/></svg>',
  cypress: '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">'
    + '<path d="M32 4c7 10 10 20 10 30 0 10-4 16-10 20-6-4-10-10-10-20 0-10 3-20 10-30z" fill="rgba(134,196,150,.16)" stroke="#D8AE5E" stroke-width="1.5" stroke-linejoin="round"/>'
    + '<path d="M32 16v38M26 30h12M25 41h14" stroke="#D8AE5E" stroke-opacity=".5" stroke-width="1"/>'
    + '<path d="M32 54v6" stroke="#D8AE5E" stroke-width="2.2" stroke-linecap="round"/></svg>',
  pomegranate: '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">'
    + '<path d="M32 15c10 0 17 7 17 16s-7 18-17 18-17-9-17-18 7-16 17-16z" fill="rgba(225,29,72,.16)" stroke="#D8AE5E" stroke-width="1.5"/>'
    + '<path d="M27 15l-2.4-6.4h14.8L37 15" stroke="#D8AE5E" stroke-width="1.5" stroke-linejoin="round"/>'
    + '<g fill="#F5B942"><circle cx="27" cy="30" r="1.7"/><circle cx="35" cy="27.5" r="1.7"/><circle cx="38" cy="35.5" r="1.7"/><circle cx="30" cy="39" r="1.7"/></g></svg>',
  astrolabe: '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">'
    + '<circle cx="32" cy="37" r="20" fill="rgba(245,185,66,.07)" stroke="#D8AE5E" stroke-width="1.6"/>'
    + '<circle cx="32" cy="37" r="14" stroke="#D8AE5E" stroke-opacity=".6" stroke-width="1"/>'
    + '<path d="M32 17v40M12 37h40M18 23l28 28M46 23L18 51" stroke="#D8AE5E" stroke-opacity=".42" stroke-width="1"/>'
    + '<circle cx="32" cy="37" r="2.8" fill="#F5B942"/>'
    + '<circle cx="32" cy="10" r="3.4" stroke="#D8AE5E" stroke-width="1.5"/></svg>',
  scroll: '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">'
    + '<path d="M17 20h30v24H17z" fill="rgba(255,243,196,.1)" stroke="#D8AE5E" stroke-width="1.4"/>'
    + '<rect x="11" y="11.5" width="40" height="9" rx="4.5" fill="rgba(216,174,94,.28)" stroke="#D8AE5E" stroke-width="1.4"/>'
    + '<rect x="13" y="43.5" width="40" height="9" rx="4.5" fill="rgba(216,174,94,.28)" stroke="#D8AE5E" stroke-width="1.4"/>'
    + '<path d="M23 27h18M23 33.5h18" stroke="#D8AE5E" stroke-opacity=".6" stroke-width="1.2" stroke-linecap="round"/></svg>'
};

// صندوقچه‌ی چوبی-برنجی روی پایه‌ی حکاکی‌شده (درپوش بسته + حالت باز)
const CHEST_ART =
  '<svg class="chest-art" viewBox="0 0 64 72" fill="none" aria-hidden="true">'
  + '<ellipse cx="32" cy="67" rx="24" ry="4" fill="rgba(0,0,0,.42)"/>'
  + '<path d="M9.5 63.5h45l-3.6-6.5h-37.8z" fill="url(#gWalnut)" stroke="#23140A" stroke-width=".8"/>'
  + '<rect x="7" y="54" width="50" height="4.6" rx="2.3" fill="url(#gBrass)" stroke="#5B3A12" stroke-width=".7"/>'
  + '<rect x="12" y="33" width="40" height="22" rx="3" fill="url(#gOak)" stroke="#6E3E12" stroke-width="1.2"/>'
  + '<path d="M12 40.5h40M12 48h40" stroke="#6E3E12" stroke-opacity=".3" stroke-width="1"/>'
  + '<rect x="12" y="33" width="40" height="4.5" fill="#6E3E12" fill-opacity=".26"/>'
  + '<rect x="18" y="33" width="5.6" height="22" fill="url(#gBrass)"/>'
  + '<rect x="40.4" y="33" width="5.6" height="22" fill="url(#gBrass)"/>'
  + '<g class="chest-lid">'
  + '<path d="M12 33c0-8.5 6.5-13.5 20-13.5S52 24.5 52 33z" fill="url(#gOak)" stroke="#6E3E12" stroke-width="1.2"/>'
  + '<path d="M18 33c0-6.4 2.4-10.2 4-12.2M46 33c0-6.4-2.4-10.2-4-12.2" stroke="url(#gBrass)" stroke-width="5.6"/>'
  + '<rect x="26.5" y="27.5" width="11" height="13" rx="2.6" fill="url(#gBrass)" stroke="#FFF3C4" stroke-width="1"/>'
  + '<circle cx="32" cy="32.6" r="1.9" fill="#3B1E02"/>'
  + '<path d="M32 34v3.2" stroke="#3B1E02" stroke-width="1.7" stroke-linecap="round"/>'
  + '</g>'
  + '<g class="chest-open">'
  + '<path d="M13 27c0-9 7-15.5 19-15.5S51 18 51 27z" fill="url(#gOak)" stroke="#6E3E12" stroke-width="1.2"/>'
  + '<path d="M13 33c0-4.6 8-8 19-8s19 3.4 19 8z" fill="#2F1B0B"/>'
  + '<ellipse cx="32" cy="32" rx="17" ry="6" fill="url(#gGold)"/>'
  + '<circle cx="24" cy="29.5" r="3.2" fill="url(#gGold)" stroke="#FFF3C4" stroke-width=".8"/>'
  + '<circle cx="32" cy="27.5" r="3.7" fill="url(#gGold)" stroke="#FFF3C4" stroke-width=".8"/>'
  + '<circle cx="40" cy="30" r="3.1" fill="url(#gGold)" stroke="#FFF3C4" stroke-width=".8"/>'
  + '<path d="M19 15l1.3 2.8 2.8 1.3-2.8 1.3-1.3 2.8-1.3-2.8-2.8-1.3 2.8-1.3z" fill="#FFFBEB"/>'
  + '<path d="M46 12l1 2.2 2.2 1-2.2 1-1 2.2-1-2.2-2.2-1 2.2-1z" fill="#FFFBEB" opacity=".85"/>'
  + '</g></svg>';

const menuScreen = document.getElementById('menu-screen');
const gameScreen = document.getElementById('game-screen');
const mapScroll = document.getElementById('mapScroll');
const mapCanvas = document.getElementById('mapCanvas');
const mapNodes = [];
const mapChests = [];
const mapChapters = [];
const mapVignettes = [];
let activeScreen = 'menu';
let mapPadTop = MAP_PAD;
let mapPadBottom = MAP_PAD;
let refocusHoldUntil = 0;

// مختصات گره هر مرحله: مرحله ۱ پایین‌ترین و مرحله ۱۰۰ بالاترین نقطه
function levelX(level) {
  return 50 + MAP_AMP * Math.sin((level - 1) * Math.PI / 4);
}
// اندیس فصل (۰ تا ۴) برای هر مرحله
function chapterIndexOf(level) {
  const safe = Math.max(1, Math.min(MAP_TOTAL, level));
  return Math.min(CHAPTER_COUNT - 1, Math.floor((safe - 1) / CHAPTER_SIZE));
}
// گره‌های فصل‌های پایین‌تر به اندازه‌ی شکافِ لوح‌های فصل پایین‌تر می‌آیند
function levelY(level) {
  const gapsAbove = CHAPTER_COUNT - 1 - chapterIndexOf(level);
  return mapPadTop + (MAP_TOTAL - level) * MAP_STEP + MAP_STEP / 2 + gapsAbove * CHAPTER_GAP;
}
function mapHeight() {
  return mapPadTop + MAP_TOTAL * MAP_STEP + (CHAPTER_COUNT - 1) * CHAPTER_GAP + mapPadBottom;
}
// لوح فصل درست پیش از نخستین مرحله‌ی آن فصل (در جهت حرکت سفر: از پایین به بالا)
function chapterBannerY(index) {
  const firstLevel = index * CHAPTER_SIZE + 1;
  return index === 0
    ? levelY(1) + MAP_STEP * 0.86
    : levelY(firstLevel) + (MAP_STEP + CHAPTER_GAP) / 2;
}

// مسیر پیوسته و نرم S-شکل که از میان هر ۱۰۰ گره عبور می‌کند
function buildMapPathData() {
  let d = '';
  for (let t = 0.5; t <= MAP_TOTAL + 0.5; t += 0.1) {
    d += (d === '' ? 'M' : 'L') + levelX(t).toFixed(3) + ' ' + levelY(t).toFixed(2);
  }
  return d;
}

// لوح‌های فصل، ویگنت‌های تزئینی و ذرات طلاییِ درون نقشه (زیرِ گره‌ها)
function buildMapScenery() {
  const frag = document.createDocumentFragment();

  MAP_CHAPTERS.forEach((chapter, index) => {
    const banner = document.createElement('div');
    banner.className = 'map-chapter';
    banner.dataset.chapter = String(index);
    banner.innerHTML =
      '<span class="chapter-plaque">'
      + '<svg class="chapter-orn" viewBox="-8 -8 16 16" aria-hidden="true"><use href="#icoStar8"/></svg>'
      + '<span class="chapter-txt">'
      + `<span class="chapter-top"><b class="chapter-no">${chapter.title}</b><i class="chapter-range">${chapter.range}</i></span>`
      + `<span class="chapter-name">${chapter.name}</span>`
      + '</span>'
      + '<svg class="chapter-orn" viewBox="-8 -8 16 16" aria-hidden="true"><use href="#icoStar8"/></svg>'
      + '</span>';
    frag.appendChild(banner);
    mapChapters.push(banner);
  });

  // هر ۴ مرحله یک ویگنت، در سمتِ مخالفِ پیچش مسیر (فضای خالی منحنی S)
  let kind = 0;
  for (let t = 2.5; t < MAP_TOTAL - 1; t += 4) {
    const vignette = document.createElement('div');
    const type = MAP_VIGNETTES[kind % MAP_VIGNETTES.length];
    vignette.className = `map-vignette is-${type}`;
    vignette.dataset.t = String(t);
    vignette.dataset.side = levelX(t) >= 50 ? 'left' : 'right';
    vignette.innerHTML = VIGNETTE_ART[type];
    frag.appendChild(vignette);
    mapVignettes.push(vignette);
    kind++;
  }

  const dust = document.createElement('div');
  dust.className = 'map-dust';
  let dustHtml = '';
  for (let i = 0; i < 34; i++) {
    const x = ((i * 53) % 94) + 3;
    const y = (i * 7.3) % 100;
    const size = 2 + (i % 4);
    const duration = (5 + (i % 5) * 1.6).toFixed(1);
    const delay = (-(i * 1.3)).toFixed(1);
    const opacity = (0.25 + (i % 3) * 0.18).toFixed(2);
    const drift = (i % 2 ? 1 : -1) * (6 + (i % 4) * 4);
    dustHtml += `<i style="--x:${x}%;--y:${y.toFixed(2)}%;--s:${size}px;--d:${duration}s;--delay:${delay}s;--o:${opacity};--dx:${drift}px"></i>`;
  }
  dust.innerHTML = dustHtml;
  frag.appendChild(dust);

  mapCanvas.appendChild(frag);
}

function buildMapNodes() {
  const starSvg = '<svg aria-hidden="true"><use href="#icoStar"/></svg>';
  const frag = document.createDocumentFragment();

  buildMapScenery();

  for (let level = 1; level <= MAP_TOTAL; level++) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'map-node';
    node.dataset.level = String(level);
    node.style.left = levelX(level) + '%';
    node.innerHTML =
      `<span class="num">${toPersianNum(level)}</span>` +
      `<span class="node-stars">${starSvg}${starSvg}${starSvg}</span>` +
      '<svg class="node-lock" aria-hidden="true"><use href="#icoLock"/></svg>' +
      '<span class="node-flag"><svg viewBox="-8 -8 16 16" aria-hidden="true"><use href="#icoStar8"/></svg>اینجایی</span>';
    frag.appendChild(node);
    mapNodes.push(node);

    // صندوقچه‌ی چوبی-برنجی کنار هر ۱۰ مرحله
    if (level % 10 === 0) {
      const chest = document.createElement('button');
      chest.type = 'button';
      chest.className = 'map-chest';
      chest.dataset.level = String(level);
      const nodeX = levelX(level);
      chest.style.left = (nodeX > 50 ? nodeX - 24 : nodeX + 24) + '%';
      chest.innerHTML =
        CHEST_ART +
        `<span class="chest-label">صندوقچه مرحله ${toPersianNum(level)}</span>`;
      frag.appendChild(chest);
      mapChests.push(chest);
    }
  }

  mapCanvas.appendChild(frag);
}

// چیدمان نقشه: حاشیه بالا/پایین به‌اندازه نیم‌صفحه، تا اولین و آخرین گره هم
// دقیقاً در مرکز عمودی قاب نقشه قرار بگیرند
function layoutMap() {
  if (!mapScroll || !mapCanvas) return;
  const half = Math.round(mapScroll.clientHeight / 2);
  mapPadTop = Math.max(MAP_PAD, half - MAP_STEP / 2);
  mapPadBottom = mapPadTop + CHAPTER_GAP;
  mapCanvas.style.height = mapHeight() + 'px';

  mapNodes.forEach(node => {
    node.style.top = levelY(Number(node.dataset.level)) + 'px';
  });
  mapChests.forEach(chest => {
    chest.style.top = levelY(Number(chest.dataset.level)) + 'px';
  });
  mapChapters.forEach(banner => {
    banner.style.top = chapterBannerY(Number(banner.dataset.chapter)) + 'px';
  });
  mapVignettes.forEach(vignette => {
    vignette.style.top = levelY(Number(vignette.dataset.t)) + 'px';
    vignette.style.left = vignette.dataset.side === 'left' ? '19%' : '81%';
  });

  const topCap = mapCanvas.querySelector('.map-cap--top');
  if (topCap) topCap.style.top = (levelY(MAP_TOTAL) - 84) + 'px';
  const bottomCap = mapCanvas.querySelector('.map-cap--bottom');
  if (bottomCap) bottomCap.style.top = (levelY(1) + 118) + 'px';

  document.getElementById('mapPathSvg').setAttribute('viewBox', `0 0 100 ${mapHeight()}`);
  const pathData = buildMapPathData();
  ['mapPathEdge', 'mapPathBase', 'mapPathRail', 'mapPathDim', 'mapPathGlow', 'mapPathDone'].forEach(id => {
    document.getElementById(id).setAttribute('d', pathData);
  });

  updateMapStates();
  positionRefocusPill();
}

function updateMapStates() {
  const current = Math.min(Math.max(state.level, 1), MAP_TOTAL);
  const chapterIndex = chapterIndexOf(current);

  mapNodes.forEach(node => {
    const level = Number(node.dataset.level);
    node.classList.toggle('is-done', level < current);
    node.classList.toggle('is-current', level === current);
    node.classList.toggle('is-locked', level > current);
  });

  mapChests.forEach(chest => {
    const level = Number(chest.dataset.level);
    const claimed = state.claimedChests.includes(level);
    const eligible = state.level >= level;
    chest.classList.toggle('is-open', claimed);
    chest.classList.toggle('is-locked', !eligible);
    chest.classList.toggle('is-claimable', eligible && !claimed);
    chest.setAttribute('aria-disabled', String(claimed || !eligible));
    const label = claimed ? 'دریافت شد' : eligible ? '+۱۲۰ سکه • دریافت' : 'قفل است';
    chest.querySelector('.chest-label').textContent = `مرحله ${toPersianNum(level)} • ${label}`;
    chest.setAttribute('aria-label', `صندوقچه مرحله ${toPersianNum(level)} • ${label}`);
  });

  // لوحِ فصل جاری می‌درخشد و فصل‌های گذشته کمی خاموش می‌شوند
  mapChapters.forEach(banner => {
    const index = Number(banner.dataset.chapter);
    banner.classList.toggle('is-current', index === chapterIndex);
    banner.classList.toggle('is-done', index < chapterIndex);
  });

  const refocusLabel = document.getElementById('mapRefocusLabel');
  if (refocusLabel) refocusLabel.textContent = `بازگشت به مرحله ${toPersianNum(current)}`;

  // بخش طلایی روشن مسیر تا مرحله فعلی
  const doneRect = document.getElementById('mapDoneRect');
  const y = levelY(current);
  doneRect.setAttribute('y', y);
  doneRect.setAttribute('height', Math.max(0, mapHeight() - y));
}

function syncMenuHUD() {
  const coins = document.getElementById('menuCoins');
  if (coins) coins.textContent = toPersianNum(state.coins);

  const piggyText = document.getElementById('menuPiggyText');
  if (piggyText) piggyText.textContent = `${toPersianNum(state.piggyCount)}/${toPersianNum(PIGGY_CAPACITY)}`;

  const piggyFill = document.getElementById('menuPiggyFill');
  if (piggyFill) piggyFill.style.width = `${Math.min(100, (state.piggyCount / PIGGY_CAPACITY) * 100)}%`;

  const ctaLabel = document.getElementById('playCtaLabel');
  if (ctaLabel) ctaLabel.textContent = `ادامه بازی • مرحله ${toPersianNum(state.level)}`;

  // خط دوم دکمه: نام فصلِ فعال
  const ctaChapter = document.getElementById('playCtaChapter');
  if (ctaChapter) {
    const chapter = MAP_CHAPTERS[chapterIndexOf(state.level)];
    ctaChapter.textContent = `${chapter.title} • ${chapter.name}`;
  }

  updateMapStates();
  syncPiggyModal();
}


function syncSettingsUI() {
  const soundSwitch = document.getElementById('setSoundSwitch');
  if (!soundSwitch) return;
  soundSwitch.classList.toggle('is-on', state.soundOn);
  soundSwitch.setAttribute('aria-checked', String(state.soundOn));
}


// جابه‌جایی نرم میان منوی اصلی و صفحه بازی (بدون از دست رفتن وضعیت)
function showScreen(name) {
  if (name === activeScreen) return;
  const prevName = activeScreen;
  const prev = prevName === 'menu' ? menuScreen : gameScreen;
  const next = name === 'menu' ? menuScreen : gameScreen;
  activeScreen = name;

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
  }, 390);

  if (name === 'menu') {
    syncMenuHUD();
    centerActiveLevel(true);
  } else {
    resizeCanvas();
    positionToastLayer();
  }
  updateComboUI();
}

// اسکرول نرم تا قرارگیری مرحله فعلی در مرکز عمودی نقشه
function centerActiveLevel(smooth) {
  if (!mapScroll) return;
  const current = Math.min(Math.max(state.level, 1), MAP_TOTAL);
  const target = levelY(current) - mapScroll.clientHeight / 2;
  const max = mapScroll.scrollHeight - mapScroll.clientHeight;
  const top = Math.max(0, Math.min(max, target));
  // در حین اسکرول برنامه‌ای، قرص «بازگشت» نباید دوباره ظاهر شود
  refocusHoldUntil = performance.now() + (smooth ? 750 : 0);
  if (smooth && typeof mapScroll.scrollTo === 'function') {
    mapScroll.scrollTo({ top, behavior: 'smooth' });
  } else {
    mapScroll.scrollTop = top;
  }
  hideRefocusPill();
}

// قرص شناور «بازگشت به مرحله X»: وقتی بازیکن از مرحله‌ی فعلی دور می‌شود
function hideRefocusPill() {
  const pill = document.getElementById('mapRefocusBtn');
  if (pill) pill.classList.remove('is-visible');
}

function updateRefocusPill() {
  const pill = document.getElementById('mapRefocusBtn');
  if (!pill || !mapScroll) return;
  const viewH = mapScroll.clientHeight;
  if (!viewH || performance.now() < refocusHoldUntil) {
    pill.classList.remove('is-visible');
    return;
  }
  const current = Math.min(Math.max(state.level, 1), MAP_TOTAL);
  const drift = Math.abs(levelY(current) - mapScroll.scrollTop - viewH / 2);
  pill.classList.toggle('is-visible', drift > viewH * 0.34);
}

// قرص روی لبه‌ی پایینی قاب نقشه می‌نشیند (بالای دکمه‌ی ادامه بازی)
function positionRefocusPill() {
  const pill = document.getElementById('mapRefocusBtn');
  if (!pill || !mapScroll || !menuScreen) return;
  const menuRect = menuScreen.getBoundingClientRect();
  const mapRect = mapScroll.getBoundingClientRect();
  if (!menuRect.height || !mapRect.height) return;
  pill.style.bottom = `${Math.round(menuRect.bottom - mapRect.bottom + 14)}px`;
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
  host.appendChild(frag);
}

function openModalById(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.returnFocus = document.activeElement;
  if (id === 'settingsModal') syncSettingsUI();
  if (id === 'piggyModal') syncPiggyModal();
  modal.classList.add('is-open');
  if (id === 'shopModal') syncShopUI();
  const firstButton = modal.querySelector('button:not(:disabled)');
  if (firstButton) firstButton.focus({ preventScroll: true });
}

function closeModal(modal) {
  if (!modal) return;
  if (modal.id === 'rewardedAdModal' && cancelAdPreview) {
    cancelAdPreview();
    return;
  }
  modal.classList.remove('is-open');
  if (modal.id === 'shopModal') clearTimeout(shopCooldownTimer);
  if (modal.returnFocus && modal.returnFocus.isConnected) modal.returnFocus.focus({ preventScroll: true });
}


function bindMenuEvents() {
  const playCta = document.getElementById('playCtaBtn');
  if (playCta) {
    playCta.addEventListener('click', () => {
      sound.playSnap();
      showScreen('game');
    });
  }

  const homeBtn = document.getElementById('homeBtn');
  if (homeBtn) homeBtn.addEventListener('click', () => showScreen('menu'));

  if (mapCanvas) mapCanvas.addEventListener('click', onMapClick);

  const menuCoinBox = document.getElementById('menuCoinBox');
  if (menuCoinBox) {
    menuCoinBox.addEventListener('click', (e) => {
      e.stopPropagation();
      openModalById('shopModal');
    });
  }

  const menuPiggyBtn = document.getElementById('menuPiggyBtn');
  if (menuPiggyBtn) menuPiggyBtn.addEventListener('click', () => openModalById('piggyModal'));

  const menuSettingsBtn = document.getElementById('menuSettingsBtn');
  if (menuSettingsBtn) menuSettingsBtn.addEventListener('click', () => openModalById('settingsModal'));

  const dockShopBtn = document.getElementById('dockShopBtn');
  if (dockShopBtn) dockShopBtn.addEventListener('click', () => openModalById('shopModal'));

  const dockSettingsBtn = document.getElementById('dockSettingsBtn');
  if (dockSettingsBtn) dockSettingsBtn.addEventListener('click', () => openModalById('settingsModal'));

  const dockMapBtn = document.getElementById('dockMapBtn');
  if (dockMapBtn) dockMapBtn.addEventListener('click', () => centerActiveLevel(true));

  // قرص بازگشت به مرحله‌ی فعلی + پایش اسکرول نقشه
  const refocusBtn = document.getElementById('mapRefocusBtn');
  if (refocusBtn) {
    refocusBtn.addEventListener('click', () => {
      sound.playSnap();
      centerActiveLevel(true);
    });
  }
  if (mapScroll) mapScroll.addEventListener('scroll', updateRefocusPill, { passive: true });

  document.getElementById('breakPiggyBtn').addEventListener('click', breakPiggyBank);
  document.getElementById('rewardedAdBtn').addEventListener('click', () => window.GameMonetization.showRewardedAd());
  document.querySelectorAll('#shopModal [data-sku]').forEach(button => {
    button.addEventListener('click', () => window.GameMonetization.purchaseProduct(button.dataset.sku, Number(button.dataset.coins)));
  });

  // کلید صدا: هم‌گام با وضعیت صدای بازی
  const soundSwitch = document.getElementById('setSoundSwitch');
  if (soundSwitch) {
    soundSwitch.addEventListener('click', () => {
      state.soundOn = !state.soundOn;
      sound.enabled = state.soundOn;
      syncSettingsUI();
      syncSoundIcons();
      saveProgress();
      if (state.soundOn) sound.playSnap();
    });
  }

  const aboutBtn = document.getElementById('setAboutBtn');
  if (aboutBtn) {
    aboutBtn.addEventListener('click', () => {
      showToast('بخش «درباره بازی» به‌زودی تکمیل می‌شود', 'info');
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
      const buttons = [...topModal.querySelectorAll('button:not(:disabled)')];
      if (!buttons.length) return;
      const index = buttons.indexOf(document.activeElement);
      if (index < 0 || (e.shiftKey && index === 0) || (!e.shiftKey && index === buttons.length - 1)) {
        e.preventDefault();
        buttons[e.shiftKey ? buttons.length - 1 : 0].focus();
      }
    }
  });

  window.addEventListener('resize', () => {
    layoutMap();
    centerActiveLevel(false);
  });
}

function initMenuScreen() {
  buildMapNodes();
  initMenuDust();
  layoutMap();
  syncMenuHUD();
  syncSettingsUI();
  // بارِ اول: پرش بی‌درنگ به مرحله‌ی فعلی؛ از این پس اسکرول نرم
  centerActiveLevel(false);
  updateRefocusPill();
}

window.onload = function () {
  loadSave();
  // مرحله‌ی ذخیره‌شده با همان seed و همان پیشرفت بازسازی می‌شود
  loadLevel(state.level, state.boardNonce, { keepProgress: true });
  bindEvents();
  initMenuScreen();
  requestAnimationFrame(renderBoard);
};
