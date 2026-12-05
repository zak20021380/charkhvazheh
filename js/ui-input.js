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
function getPointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  // تبدیل مختصات بصری به مختصات چیدمان بوم (مستقل از transform والدین)
  const sx = rect.width ? canvas.clientWidth / rect.width : 1;
  const sy = rect.height ? canvas.clientHeight / rect.height : 1;
  return {
    x: (clientX - rect.left) * sx,
    y: (clientY - rect.top) * sy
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
  if (e.cancelable) e.preventDefault();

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
  const snapStart = performance.now();
  const snapDuration = 150;

  function animateSnap(now) {
    const t = Math.min(1, (now - snapStart) / snapDuration);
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

  // شمارنده‌ی سرصفحه‌ی کارت هدف: «واژه‌های معما (یافته / کل)»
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

function checkLevelCompletion() {
  if (state.mode === 'VICTORY') return;
  // تا گوی‌های در راه ننشینند، مرحله بسته نمی‌شود (تا حروف در کارت دیده شوند)
  if (slotRevealQueue > 0) return;
  // هدف مرحله: پر شدن همه‌ی خانه‌های واژه‌های هدف
  if (!allTargetsFound()) return;

  state.mode = 'VICTORY';
  const cfg = getLevelConfig(state.level);
  const isMilestone = state.level % 5 === 0;
  const milestoneBonus = isMilestone ? 100 : 0;
  const totalReward = cfg.reward + milestoneBonus;

  state.coins += totalReward;
  SFX.victory();

  // بارش کاغذرنگی طلایی از مرکز تخته
  const L = getBoardLayout();
  const center = boardToViewport(L.W / 2, L.H / 2);
  fxConfetti({ x: center.x, y: center.y });

  document.getElementById('victoryTitle').textContent = `مرحله ${toPersianNum(state.level)} تکمیل شد!`;
  document.getElementById('victoryScore').textContent = toPersianNum(state.levelScore);
  document.getElementById('victoryCoins').textContent = `+${toPersianNum(cfg.reward)} سکه`;

  const chestRow = document.getElementById('milestoneChestRow');
  if (isMilestone) {
    chestRow.classList.remove('hidden');
    chestRow.classList.add('flex');
  } else {
    chestRow.classList.add('hidden');
    chestRow.classList.remove('flex');
  }

  document.getElementById('victoryModal').classList.remove('hidden');
  document.getElementById('victoryModal').classList.add('flex');

  state.level += 1;
  // پیشرفت واژه‌های هدف و قفل واژه‌ها به مرحله‌ی تمام‌شده تعلق دارند؛
  // loadLevel بعدی هر دو را از صفر شروع می‌کند.
  saveProgress();
  syncMenuHUD();
}

function startNextLevel() {
  document.getElementById('victoryModal').classList.add('hidden');
  document.getElementById('victoryModal').classList.remove('flex');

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
    positionComboBadge();
  });

  // پس از بارگذاری فونت، معیارهای نوری گلیف‌ها دوباره اندازه‌گیری شوند
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      glyphOffsetCache.clear();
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
    window.visualViewport.addEventListener('resize', resizeCanvas);
  }

  // رویدادهای لمسی و ماوس روی بوم ۵×۵
  canvas.addEventListener('mousedown', onPointerDown);
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);

  canvas.addEventListener('touchstart', onPointerDown, { passive: false });
  window.addEventListener('touchmove', onPointerMove, { passive: false });
  window.addEventListener('touchend', onPointerUp);
  window.addEventListener('touchcancel', onPointerUp);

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

const menuScreen = document.getElementById('menu-screen');
const gameScreen = document.getElementById('game-screen');
const mapScroll = document.getElementById('mapScroll');
const mapCanvas = document.getElementById('mapCanvas');
const mapNodes = [];
const mapChests = [];
let activeScreen = 'menu';
let mapPadTop = MAP_PAD;
let mapPadBottom = MAP_PAD;

// مختصات گره هر مرحله: مرحله ۱ پایین‌ترین و مرحله ۱۰۰ بالاترین نقطه
function levelX(level) {
  return 50 + MAP_AMP * Math.sin((level - 1) * Math.PI / 4);
}
function levelY(level) {
  return mapPadTop + (MAP_TOTAL - level) * MAP_STEP + MAP_STEP / 2;
}
function mapHeight() {
  return mapPadTop + MAP_TOTAL * MAP_STEP + mapPadBottom;
}

// مسیر پیوسته و نرم S-شکل که از میان هر ۱۰۰ گره عبور می‌کند
function buildMapPathData() {
  let d = '';
  for (let t = 0.5; t <= MAP_TOTAL + 0.5; t += 0.1) {
    d += (d === '' ? 'M' : 'L') + levelX(t).toFixed(3) + ' ' + levelY(t).toFixed(2);
  }
  return d;
}

function buildMapNodes() {
  const starSvg = '<svg aria-hidden="true"><use href="#icoStar"/></svg>';
  const frag = document.createDocumentFragment();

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
      '<span class="node-flag"><svg aria-hidden="true"><use href="#icoPlay"/></svg>مرحله فعلی</span>';
    frag.appendChild(node);
    mapNodes.push(node);

    // صندوقچه طلایی کنار هر ۱۰ مرحله
    if (level % 10 === 0) {
      const chest = document.createElement('button');
      chest.type = 'button';
      chest.className = 'map-chest';
      chest.dataset.level = String(level);
      const nodeX = levelX(level);
      chest.style.left = (nodeX > 50 ? nodeX - 24 : nodeX + 24) + '%';
      chest.innerHTML =
        '<svg aria-hidden="true"><use href="#icoChest"/></svg>' +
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
  mapPadBottom = mapPadTop;
  mapCanvas.style.height = mapHeight() + 'px';

  mapNodes.forEach(node => {
    node.style.top = levelY(Number(node.dataset.level)) + 'px';
  });
  mapChests.forEach(chest => {
    chest.style.top = levelY(Number(chest.dataset.level)) + 'px';
  });

  const topCap = mapCanvas.querySelector('.map-cap--top');
  if (topCap) topCap.style.top = (levelY(MAP_TOTAL) - 84) + 'px';
  const bottomCap = mapCanvas.querySelector('.map-cap--bottom');
  if (bottomCap) bottomCap.style.top = (levelY(1) + 62) + 'px';

  document.getElementById('mapPathSvg').setAttribute('viewBox', `0 0 100 ${mapHeight()}`);
  const pathData = buildMapPathData();
  ['mapPathBase', 'mapPathDim', 'mapPathDone'].forEach(id => {
    document.getElementById(id).setAttribute('d', pathData);
  });

  updateMapStates();
}

function updateMapStates() {
  const current = Math.min(Math.max(state.level, 1), MAP_TOTAL);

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
  if (smooth && typeof mapScroll.scrollTo === 'function') {
    mapScroll.scrollTo({ top, behavior: 'smooth' });
  } else {
    mapScroll.scrollTop = top;
  }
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
  centerActiveLevel(false);
}

window.onload = function () {
  loadSave();
  // مرحله‌ی ذخیره‌شده با همان seed و همان پیشرفت بازسازی می‌شود
  loadLevel(state.level, state.boardNonce, { keepProgress: true });
  bindEvents();
  initMenuScreen();
  requestAnimationFrame(renderBoard);
};
