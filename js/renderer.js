/* ============================================================================
 *  js/renderer.js — board canvas, #fx-canvas juice layer
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: combo frame glow · #fx-canvas juice
 *  layer (pops, rings, sparks, shards, callouts, orbs, coin bursts, confetti,
 *  shake) · board layout & glyph metrics · offscreen honey-oak grain cache ·
 *  3D tile painter · HUD particle helpers · the renderBoard loop.
 * ==========================================================================*/

/********************************************************************
 * ۷.۰ — بازخورد واژه (بدون هیچ پاپ‌آپ متنی)
 *    هیچ متن واژه‌ای روی تخته، بالای کاشی‌ها یا پایین تخته رندر نمی‌شود؛
 *    واژه‌ی هدف فقط با گوی طلایی به لوح هدف می‌رسد و واژه‌ی خزانه چیپ
 *    پذیرش را فقط زیر پیل خزانه‌ی HUD در ui-input.js می‌گیرد.
 ********************************************************************/

/* ── بازراه‌اندازی انیمیشن CSS بدون هیچ reflow اجباری ─────────────────────
 * الگوی قدیمی «classList.remove → void el.offsetWidth → classList.add» هر بار
 * یک چیدمان همگامِ کل صفحه را به main thread تحمیل می‌کرد؛ همان چیزی که
 * هنگام «واژه پیدا شد» یک فریم ۲۰+ میلی‌ثانیه‌ای می‌ساخت.
 * جایگزین: کلاس همین حالا برداشته می‌شود و افزودنش به فریم بعد موکول می‌شود.
 * چون هیچ‌کدام از این کلاس‌ها در فریمِ خالیِ میانی حالت پایدار ندارند
 * (همه یا opacity:0 دارند یا keyframeِ ورودی‌اند)، نتیجه‌ی بصری مو‌به‌مو
 * همان قبلی است، بدون یک خط خواندنِ چیدمان.
 * ======================================================================*/
const animationRestartQueue = [];

function flushAnimationRestarts() {
  const items = animationRestartQueue.splice(0, animationRestartQueue.length);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.el && item.el.classList) item.el.classList.add(item.cls);
  }
}

function restartAnimationClass(el, cls) {
  if (!el || !el.classList) return;
  el.classList.remove(cls);
  for (let i = 0; i < animationRestartQueue.length; i++) {
    const item = animationRestartQueue[i];
    if (item.el === el && item.cls === cls) return;   // از قبل در صف است
  }
  animationRestartQueue.push({ el, cls });
  if (animationRestartQueue.length === 1) requestAnimationFrame(flushAnimationRestarts);
}

// لغو افزودنِ کلاسِ در انتظارِ فریمِ بعد: اگر عنصری پیش از اجرای صف پنهان/پاک
// شود، نباید فریمِ بعدی دوباره همان کلاس را برگرداند (بنر راهنمای کهنه).
function cancelAnimationRestartClass(el, cls) {
  if (!el) return;
  for (let i = animationRestartQueue.length - 1; i >= 0; i--) {
    const item = animationRestartQueue[i];
    if (item && item.el === el && (!cls || item.cls === cls)) animationRestartQueue.splice(i, 1);
  }
}

// جای‌نگهدارهای سازگاری — نسخه‌ی نهایی در ui-input.js جایگزین این دو می‌شود.
function showWordShowcase() {}
function hideWordShowcase() {}

// هیچ پاپ‌آپ واژه‌ی جایزه‌ای روی تخته وجود ندارد: واژه‌ی خزانه فقط چیپ پذیرش
// زیر پیل خزانه‌ی HUD را در ui-input.js می‌گیرد. این نگه‌دار فقط برای سازگاری
// با بارگذاری ترتیبی اسکریپت‌هاست و هرگز چیزی رندر نمی‌کند.
function showBonusWordPopup() {}

// کمبو فقط با درخشش گرم قاب چوبی نشان داده می‌شود؛ هیچ نشان شناوری
// روی کارت هدف یا پایین تخته نمی‌نشیند.
function updateComboUI() {
  const frame = document.querySelector('.board-frame');
  const active = currentCombo >= 2 && activeScreen === 'game';
  if (frame) frame.classList.toggle('combo-fever', active);
}

// پالس ظریف ۱.۰۶× روی خود بوم تخته در ضربه‌ی «قفل شدن واژه»
let boardPulseTimer = null;
function pulseBoardCanvas(ms) {
  if (!canvas) return;
  const hold = ms || 750;
  if (canvas.style) {
    if (typeof canvas.style.setProperty === 'function') {
      canvas.style.setProperty('--canvas-pulse-ms', `${hold}ms`);
    } else {
      canvas.style['--canvas-pulse-ms'] = `${hold}ms`;
    }
  }
  restartAnimationClass(canvas, 'canvas-lock-pulse');
  if (boardPulseTimer) clearTimeout(boardPulseTimer);
  boardPulseTimer = setTimeout(() => {
    canvas.classList.remove('canvas-lock-pulse');
    boardPulseTimer = null;
  }, hold + 60);
}

// پاپ کوتاه و تیز بوم تخته هنگام «چینش مجدد» (فقط transform/opacity روی GPU)
let boardShuffleTimer = null;
function pulseBoardShuffle(ms = 280) {
  if (!canvas) return;
  restartAnimationClass(canvas, 'canvas-shuffle-pop');
  if (boardShuffleTimer) clearTimeout(boardShuffleTimer);
  boardShuffleTimer = setTimeout(() => {
    canvas.classList.remove('canvas-shuffle-pop');
    boardShuffleTimer = null;
  }, ms + 60);
}


/********************************************************************
 * ۷.۲ — لایه‌ی جشن بصری (Juice) روی بوم تمام‌صفحه‌ی غیرمسدودکننده
 *    هیچ رویداد لمسی را نمی‌گیرد؛ هندسه‌ی متقارن تخته و منطق تولید
 *    مرحله دست‌نخورده می‌ماند و فقط جلوه‌های گذرا رسم می‌شود.
 ********************************************************************/
const fxCanvas = document.getElementById('fx-canvas');
const fxCtx = fxCanvas.getContext('2d');
const boardFrameEl = document.querySelector('.board-frame');
const gameScreenEl = document.getElementById('game-screen');
const stageBadgeEl = document.querySelector('.stage-badge');

/* لایه‌ی درخششِ کمبو: یک span تزئینی که نوار نور را داخل لبه‌ی گردِ قاب
 * کراپ می‌کند (بدون آن، نوارِ متحرک از کادر بیرون می‌زد). هیچ رویدادی
 * نمی‌گیرد و هیچ چیدمانی را عوض نمی‌کند. */
if (boardFrameEl && typeof document.createElement === 'function' &&
    typeof boardFrameEl.insertBefore === 'function') {
  const shimmer = document.createElement('span');
  shimmer.className = 'board-shimmer';
  shimmer.setAttribute('aria-hidden', 'true');
  boardFrameEl.insertBefore(shimmer, boardFrameEl.firstChild);
}

const FX = {
  running: false,
  lastNow: 0,
  pops: [],
  rings: [],
  sparks: [],
  shards: [],
  callouts: [],
  orbs: [],
  coins: [],
  confetti: [],
  shake: null,
  // لایه‌های جشن پایانی چهارحالته (همه روی #fx-canvas؛ هیچ گره‌ی DOM تازه‌ای ساخته نمی‌شود)
  tiles: [],
  stars: [],
  glows: [],
  screenShake: null
};

const clamp01 = t => (t < 0 ? 0 : t > 1 ? 1 : t);
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = t => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/* ── سقف DPR برای موبایل ────────────────────────────────────────────────
 * بوم تخته تا ۲× و بوم جشن تا ۱٫۵×: پر شدن پیکسل‌های GPU روی گوشی‌های
 * ۳× به‌شدت کم می‌شود اما کاشی‌های چوبی همچنان تیز می‌مانند.
 * ======================================================================*/
const BOARD_DPR_CAP = 2;
const FX_DPR_CAP = 1.5;
const boardDpr = () => Math.min(window.devicePixelRatio || 1, 2);
const fxDpr = () => Math.min(window.devicePixelRatio || 1, FX_DPR_CAP);

// ابعاد دید بوم جشن فقط در رویداد resize خوانده می‌شود، نه در هر فریم
const FX_VIEW = { w: 0, h: 0, dpr: 0, dirty: true };

function markFxViewDirty() {
  FX_VIEW.dirty = true;
}

// همگام‌سازی بوم جشن با devicePixelRatio برای رندر نرم ۶۰ فریم
function syncFxCanvas() {
  if (FX_VIEW.dirty) {
    FX_VIEW.w = window.innerWidth;
    FX_VIEW.h = window.innerHeight;
    FX_VIEW.dpr = fxDpr();
    FX_VIEW.dirty = false;
    const bw = Math.max(1, Math.round(FX_VIEW.w * FX_VIEW.dpr));
    const bh = Math.max(1, Math.round(FX_VIEW.h * FX_VIEW.dpr));
    if (fxCanvas.width !== bw || fxCanvas.height !== bh) {
      fxCanvas.width = bw;
      fxCanvas.height = bh;
    }
  }
  fxCtx.setTransform(FX_VIEW.dpr, 0, 0, FX_VIEW.dpr, 0, 0);
}

/* ── کش مستطیل بوم تخته (بدون layout thrash) ────────────────────────────
 * getBoundingClientRect فقط در fitBoardFrame / resize / scroll بازخوانی
 * می‌شود؛ در pointermove و touchmove هیچ خواندنی از چیدمان رخ نمی‌دهد.
 * ======================================================================*/
const boardRectCache = { left: 0, top: 0, height: 0, sx: 1, sy: 1, valid: false };

function refreshBoardRect() {
  const rect = canvas.getBoundingClientRect();
  boardRectCache.left = rect.left;
  boardRectCache.top = rect.top;
  boardRectCache.height = rect.height;
  // نسبت «بصری ← چیدمان» تا انیمیشن scale بوم، لمس را جابه‌جا نکند
  boardRectCache.sx = canvas.clientWidth && rect.width ? rect.width / canvas.clientWidth : 1;
  boardRectCache.sy = canvas.clientHeight && rect.height ? rect.height / canvas.clientHeight : 1;
  boardRectCache.valid = true;
  return boardRectCache;
}

function getBoardRect() {
  return boardRectCache.valid ? boardRectCache : refreshBoardRect();
}

// تبدیل مختصات چیدمان بوم تخته به مختصات دید (Viewport)
function boardToViewport(lx, ly) {
  const r = getBoardRect();
  return { x: r.left + lx * r.sx, y: r.top + ly * r.sy, s: r.sx };
}

function fxRoundRect(x, y, w, h, r) {
  fxCtx.beginPath();
  fxCtx.moveTo(x + r, y);
  fxCtx.arcTo(x + w, y, x + w, y + h, r);
  fxCtx.arcTo(x + w, y + h, x, y + h, r);
  fxCtx.arcTo(x, y + h, x, y, r);
  fxCtx.arcTo(x, y, x + w, y, r);
  fxCtx.closePath();
}

function fxStarPath(cx, cy, spikes, outerR, innerR) {
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / spikes;
  fxCtx.beginPath();
  fxCtx.moveTo(cx, cy - outerR);
  for (let i = 0; i < spikes; i++) {
    fxCtx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    rot += step;
    fxCtx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
    rot += step;
  }
  fxCtx.closePath();
}

function fxBezierPoint(o, t) {
  const u = 1 - t;
  return {
    x: u * u * o.x0 + 2 * u * t * o.cx + t * t * o.x1,
    y: u * u * o.y0 + 2 * u * t * o.cy + t * t * o.y1
  };
}

/* ── کش اسپرایت‌های درخشش (Glow Sprites) ────────────────────────────────
 * هیچ گرادیان شعاعی و هیچ بلور در حلقه‌ی فریم ساخته نمی‌شود: هاله‌ها
 * یک‌بار روی بومِ خارج از صفحه پخته و بعد با drawImage و 'lighter' مُهر می‌شوند.
 * ======================================================================*/
const GLOW_SPRITE_PX = 96;
const glowSpriteCache = new Map();

function getGlowSprite(key, stops, innerRatio = 0) {
  let sprite = glowSpriteCache.get(key);
  if (sprite) return sprite;

  const R = GLOW_SPRITE_PX / 2;
  sprite = document.createElement('canvas');
  sprite.width = GLOW_SPRITE_PX;
  sprite.height = GLOW_SPRITE_PX;
  const g = sprite.getContext('2d');
  const grad = g.createRadialGradient(R, R, R * innerRatio, R, R, R);
  stops.forEach(stop => grad.addColorStop(stop[0], stop[1]));
  g.fillStyle = grad;
  g.fillRect(0, 0, GLOW_SPRITE_PX, GLOW_SPRITE_PX);
  glowSpriteCache.set(key, sprite);
  return sprite;
}

// هاله‌ی ذرات درخشان: مرکز سفید ← رنگ پالت ← محو
const sparkSprite = rgb => getGlowSprite(`spark|${rgb}`, [
  [0, 'rgba(255, 255, 255, 1)'],
  [0.4, `rgba(${rgb}, 0.9)`],
  [1, `rgba(${rgb}, 0)`]
]);

// دنباله‌ی گوی‌های پرنده (طلایی / یاقوتی)
const trailSprite = rgb => getGlowSprite(`trail|${rgb}`, [
  [0, 'rgba(255, 255, 255, 1)'],
  [0.45, `rgba(${rgb}, 1)`],
  [1, `rgba(${rgb}, 0)`]
]);

// هاله‌ی نرمِ جایگزینِ بلور روی بدنه‌ی گوی
const orbHaloSprite = rgb => getGlowSprite(`orb|${rgb}`, [
  [0, `rgba(${rgb}, 1)`],
  [0.5, `rgba(${rgb}, 0.42)`],
  [1, `rgba(${rgb}, 0)`]
]);

// هاله‌ی طلاییِ موج پاپ کاشی‌ها (همان گرادیانِ پیشین، از پیش پخته‌شده)
const popAuraSprite = () => getGlowSprite('popAura', [
  [0, 'rgba(255, 231, 168, 0.55)'],
  [0.55, 'rgba(245, 185, 66, 0.3)'],
  [1, 'rgba(245, 185, 66, 0)']
], 0.163);

/* ── کش اسپرایت‌های متنی (Text Sprites) ─────────────────────────────────
 * متن‌های شناور و حروفِ روی گوی‌ها یک‌بار با سایه‌ی نرم پخته می‌شوند و در
 * حلقه‌ی فریم فقط مُهر می‌شوند (بدون بلور و بدون fillText در هر فریم).
 * ======================================================================*/
const TEXT_SPRITE_SS = 2;          // نمونه‌برداری ۲ برابر تا مُهر در هر مقیاسی تیز بماند
const TEXT_SPRITE_MAX = 40;
const textSpriteCache = new Map();

function clearTextSpriteCache() {
  textSpriteCache.clear();
}

function getTextSprite(text, fontSize, color, glow, stroke) {
  const key = `${text}|${fontSize}|${color}|${glow || ''}|${stroke ? stroke.width : 0}`;
  let sprite = textSpriteCache.get(key);
  if (sprite) return sprite;

  const font = `900 ${fontSize}px 'Vazirmatn', sans-serif`;
  const pad = Math.ceil(fontSize * 0.5 + (stroke ? stroke.width : 0) + 18);
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width) + pad * 2;
  const h = Math.ceil(fontSize * 1.6) + pad * 2;

  const off = document.createElement('canvas');
  off.width = w * TEXT_SPRITE_SS;
  off.height = h * TEXT_SPRITE_SS;
  const g = off.getContext('2d');
  g.scale(TEXT_SPRITE_SS, TEXT_SPRITE_SS);
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  if (stroke) {
    g.lineWidth = stroke.width;
    g.strokeStyle = stroke.color;
    g.strokeText(text, w / 2, h / 2);
  }
  if (glow) {
    // هاله‌ی نرمِ لایه‌ای به‌جای بلور (سریع روی GPU موبایل، بدون بلور گران)
    g.save();
    g.strokeStyle = glow;
    g.lineJoin = 'round';
    g.globalAlpha = 0.16;
    g.lineWidth = 10;
    g.strokeText(text, w / 2, h / 2);
    g.globalAlpha = 0.28;
    g.lineWidth = 4.5;
    g.strokeText(text, w / 2, h / 2);
    g.restore();
  }
  g.fillStyle = color;
  g.fillText(text, w / 2, h / 2);

  sprite = { canvas: off, w, h };
  textSpriteCache.set(key, sprite);
  if (textSpriteCache.size > TEXT_SPRITE_MAX) {
    textSpriteCache.delete(textSpriteCache.keys().next().value);
  }
  return sprite;
}

// حلقه‌ی #fx-canvas کاملاً «به‌درخواست» است: تا هیچ ذره/گوی/حلقه‌ای زنده
// نباشد هیچ requestAnimationFrame اجرا نمی‌شود و به محض خالی شدن آرایه‌ها
// حلقه می‌خوابد؛ هر افکت تازه با fxKick آن را بیدار می‌کند.
function fxKick() {
  if (FX.running) return;
  FX.running = true;
  FX.lastNow = 0;
  requestAnimationFrame(fxFrame);
}

// پالس کوتاه روی یک عنصر DOM (پیل واژه / قلک)
const pulseElementTimers = new WeakMap();
function pulseElement(el, cls) {
  if (!el) return;
  restartAnimationClass(el, cls);
  const pending = pulseElementTimers.get(el);
  if (pending) clearTimeout(pending);
  pulseElementTimers.set(el, setTimeout(() => {
    el.classList.remove(cls);
    pulseElementTimers.delete(el);
  }, 700));
}

// درخشش طلایی گرم کارت هدف در مکث جشن پایان مرحله (به‌اندازه‌ی همان مکث)
let stageClearTimer = null;
function pulseStageClearCard(ms) {
  if (!goalCardEl) return;
  const hold = ms || 1200;
  restartAnimationClass(goalCardEl, 'fx-stage-clear');
  if (stageClearTimer) clearTimeout(stageClearTimer);
  stageClearTimer = setTimeout(() => {
    goalCardEl.classList.remove('fx-stage-clear');
    stageClearTimer = null;
  }, hold + 120);
}

// موج پاپ کاشی‌ها از راست به چپ + هاله‌ی طلایی
function fxTilePopWave(cells, delayStep = 62) {
  const L = getBoardLayout();
  const now = performance.now();
  cells.forEach((cell, i) => {
    const p = boardToViewport(
      L.x + cell.c * L.pitch + L.tile / 2,
      L.y + cell.r * L.pitch + L.tile / 2
    );
    FX.pops.push({
      tile: state.grid[cell.r] && state.grid[cell.r][cell.c],
      x: p.x,
      y: p.y,
      size: L.tile * p.s,
      t0: now,
      delay: i * delayStep,
      dur: 460
    });
  });
  fxKick();
  wakeBoardLoop();   // موج پاپ scale کاشی‌ها را عوض می‌کند، پس تخته باید بکشد
}

function fxRing(x, y, r0, r1, rgb = '253, 224, 71', dur = 620) {
  FX.rings.push({ x, y, r0, r1, rgb, t0: performance.now(), dur });
  fxKick();
}

// پالت ذرات درخشان: طلایی پیش‌فرض، و یاقوتی-طلایی برای افشانه‌ی قلک
const SPARK_GOLD = ['253, 224, 71', '255, 236, 179'];
const SPARK_RUBY_GOLD = ['253, 224, 71', '251, 113, 133'];
// سقف ذرات درخشانِ فعال: روی موبایل هرگز بیش از ۵۰ ذره‌ی زنده روی بوم جشن نیست
const FX_SPARK_CAP = 50;

// پیش‌پختِ یک‌باره‌ی همه‌ی هاله‌ها: از این پس هیچ گرادیان شعاعی و هیچ
// بلور درون حلقه‌ی فریم ساخته نمی‌شود (فقط drawImage)
function warmGlowSprites() {
  try {
    SPARK_GOLD.concat(SPARK_RUBY_GOLD).forEach(rgb => {
      sparkSprite(rgb);
      trailSprite(rgb);
      orbHaloSprite(rgb);
    });
    popAuraSprite();
  } catch (err) {
    // محیط‌های بدون بومِ واقعی (آزمون‌های Node) — کشِ هاله خالی می‌ماند
  }
}
if (typeof document.createElement === 'function') {
  warmGlowSprites();
  // ترکش‌های جشن پایانی در زمان بیکاری پخته می‌شوند، نه وسط انیمیشن
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => warmFinaleShardSprites(), { timeout: 1600 });
  } else {
    setTimeout(warmFinaleShardSprites, 420);
  }
}

// opts اختیاری: { lifeMin, lifeVar, drag, gravity } — برای جرقه‌های طلاییِ
// شناورِ انفجار هدف با عمر ~۴۵۰–۶۰۰ms و درگ هوای ملایم (پیش‌فرض‌ها دست‌نخورده).
function fxSparks(x, y, count = 25, spread = 1, palette = SPARK_GOLD, opts) {
  const o = opts || {};
  const lifeMin = o.lifeMin != null ? o.lifeMin : 0.55;
  const lifeVar = o.lifeVar != null ? o.lifeVar : 0.45;
  const room = Math.max(0, FX_SPARK_CAP - FX.sparks.length);
  const total = Math.min(count, room);
  for (let i = 0; i < total; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
    const speed = (120 + Math.random() * 260) * spread;
    FX.sparks.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 60,
      r: 1.6 + Math.random() * 2.6,
      age: 0,
      life: lifeMin + Math.random() * lifeVar,
      drag: o.drag != null ? o.drag : undefined,
      g: o.gravity != null ? o.gravity : undefined,
      rgb: palette[Math.random() < 0.72 ? 0 : 1]
    });
  }
  if (total > 0) fxKick();
}

// ذرات فیزیکی متلاشی شدن کاشی: ۸ تا ۱۰ قطعه‌ی عاجی/طلایی مربعی و مثلثی
// با جاذبه و چرخش، روی بوم #fx-canvas
const SHARD_COLORS = ['#fffdf7', '#fdf3d7', '#efd39a', '#fbbf24', '#fde047', '#c69249'];

function fxShards(x, y, size) {
  const count = 8 + Math.floor(Math.random() * 3);   // ۸ تا ۱۰ قطعه
  // daily keypad caps break into steel / emerald chips, never cream stone
  const palette = isDailyKeypad() ? KEY_SHARD_COLORS : SHARD_COLORS;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.7;
    const speed = 95 + Math.random() * 205;
    FX.shards.push({
      x: x + (Math.random() - 0.5) * size * 0.55,
      y: y + (Math.random() - 0.5) * size * 0.55,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 85,
      size: Math.max(4, size * (0.13 + Math.random() * 0.13)),
      rot: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 17,
      shape: Math.random() < 0.5 ? 'square' : 'tri',
      color: palette[Math.floor(Math.random() * palette.length)],
      age: 0,
      life: 0.55 + Math.random() * 0.4
    });
  }
  fxKick();
}

// گوی نورانی در مسیر منحنی بزیه به سمت مقصد؛ opts.delay پرتاب را در ضربه‌ی
// شکستن پخش می‌کند و opts.letter حرف طلاییِ کاشی را روی گوی می‌نشاند
function fxOrb(from, to, kind, onImpact, duration = 640, opts) {
  const extra = opts || {};
  const cx = (from.x + to.x) / 2;
  const cy = Math.min(from.y, to.y) - Math.max(60, Math.abs(to.x - from.x) * 0.35);
  // حرفِ روی گوی همین‌جا پخته می‌شود (بیرون از حلقه‌ی فریم)
  if (extra.letter) getTextSprite(extra.letter, 15, '#ffe9a3', 'rgba(255, 233, 163, 0.95)', null);
  FX.orbs.push({
    x0: from.x,
    y0: from.y,
    cx,
    cy,
    x1: to.x,
    y1: to.y,
    kind,
    letter: extra.letter || null,
    t0: performance.now() + (extra.delay || 0),
    dur: duration,
    onImpact
  });
  fxKick();
}

function fxCoinBurst(origin) {
  for (let i = 0; i < 28; i++) {
    const angle = Math.PI * 2 * i / 28;
    const speed = 100 + Math.random() * 240;
    FX.coins.push({ x: origin.x, y: origin.y, vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 180, age: 0, life: 1.1 + Math.random() * 0.5,
      r: 4 + Math.random() * 4, flip: Math.random() * Math.PI });
  }
  fxRing(origin.x, origin.y, 12, 90);
  fxSparks(origin.x, origin.y, 35);
  fxKick();
}

function fxConfetti(origin) {
  const palette = ['#fbbf24', '#fde047', '#f59e0b', '#fff7d6', '#eab308', '#ffe9a3'];
  for (let i = 0; i < 90; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5;
    const speed = 240 + Math.random() * 460;
    FX.confetti.push({
      x: origin.x + (Math.random() - 0.5) * 40,
      y: origin.y + (Math.random() - 0.5) * 40,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 4 + Math.random() * 4,
      h: 9 + Math.random() * 9,
      rot: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 9,
      flip: Math.random() * Math.PI * 2,
      flipSpeed: 5 + Math.random() * 7,
      color: palette[i % palette.length],
      age: 0,
      life: 2.2 + Math.random() * 1.1
    });
  }
  fxKick();
}

// لرزش میرای ظریف کادر تخته (۲ پیکسل، ۱۵۰ میلی‌ثانیه)
function fxBoardShake(amplitude = 2, dur = 150) {
  if (!boardFrameEl) return;
  if (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) {
    FX.shake = null;
    boardFrameEl.style.transform = '';
    return;
  }
  FX.shake = { t0: performance.now(), dur, amp: amplitude };
  fxKick();
}

/* ── ۷.۳ — جشن پایانی چهارحالته (End-of-Level Word Burst Finale) ─────────
 * همه‌ی جلوه‌ها روی #fx-canvas کشیده می‌شوند: هیچ گره‌ی DOM تازه‌ای ساخته
 * نمی‌شود، هندسه‌ی خانه‌های هدف و کاشی‌های تخته هرگز تغییر نمی‌کند و با
 * خالی شدن آرایه‌ها حلقه‌ی فریم خودش می‌خوابد (پاک‌سازی قطعی).
 * ======================================================================*/
// پالت جشن پایانی: زر چکش‌خورده (#FFD24C) + فیروزه‌ی شوش (#2BE3F2)
const SPARK_FORGED_TURQ = ['255, 210, 76', '43, 227, 242'];
const FINALE_GOLD_RGB = '255, 210, 76';
const FINALE_TURQ_RGB = '43, 227, 242';

// هاله‌ی نرمِ دلخواه: پالس طلایی تخته، تاج مدالیون و فلاشِ گروه واژه
function fxGlow(x, y, r, rgb = FINALE_GOLD_RGB, dur = 520, opts) {
  const o = opts || {};
  FX.glows.push({
    x,
    y,
    r0: r,
    r1: o.r1 != null ? o.r1 : r,
    rgb,
    t0: performance.now() + (o.delay || 0),
    dur,
    peak: o.peak != null ? o.peak : 0.8
  });
  fxKick();
}

// ذرات متلاشی شدن کاشی زرین: زر چکش‌خورده + فیروزه‌ی شوش
function fxFinaleBurst(x, y, count = 14, spread = 1) {
  const room = Math.max(0, FX_SPARK_CAP - FX.sparks.length);
  const total = Math.min(count, room);
  for (let i = 0; i < total; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.6;
    const speed = (96 + Math.random() * 190) * spread;
    FX.sparks.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 58,
      r: 1.4 + Math.random() * 2.6,
      age: 0,
      life: 1.2 + Math.random() * 0.3,     // ۱۲۰۰ تا ۱۵۰۰ms: اسلوموشن واقعی
      g: 240 + Math.random() * 40,         // جاذبه‌ی کم: ذره در هوا معلق می‌ماند
      drag: 1.05,                          // درگِ هوا (≈۰.۹۶۵ در هر فریم)
      dragY: 0.12,
      rgb: SPARK_FORGED_TURQ[i % 2]
    });
  }
  if (total > 0) fxKick();
}

// باران جرقه‌های ستاره‌ای (شلیک واژه‌به‌واژه)
function fxFinaleStars(x, y, count = 24, delay = 0, spread = 1) {
  const t0 = performance.now() + delay;
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.7;
    const speed = (120 + Math.random() * 250) * spread;
    FX.stars.push({
      x: x + (Math.random() - 0.5) * 26,
      y: y + (Math.random() - 0.5) * 10,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 4 + Math.random() * 4.5,
      rot: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 12,
      t0,
      age: 0,
      life: 1.2 + Math.random() * 0.3,     // ۱۲۰۰ تا ۱۵۰۰ms
      g: 250 + Math.random() * 40,         // جاذبه‌ی کمِ اسلوموشن
      drag: 0.9,
      rgb: SPARK_FORGED_TURQ[i % 3 === 0 ? 1 : 0]
    });
  }
  fxKick();
}

// کاشی زرینِ گذرا روی بوم (بدون هیچ دستکاری در DOM). چهار گونه‌ی حرکت:
//   pop   — پاپ رو به بالا با scale و فلاش سفید-طلایی، سپس متلاشی شدن
//   blast — پرتاب شعاعی با چرخش و دنباله‌ی اخگر
//   vortex — چرخش مارپیچی و سپس پرواز بزیه به سمت مدالیون
function fxFinaleTile(tile, opts) {
  const o = opts || {};
  const fontSize = Math.max(12, Math.round(tile.h * 0.58));
  if (o.letter) getTextSprite(o.letter, fontSize, '#0E1F47', null, null);
  const kind = o.kind || 'pop';
  const angle = o.angle || 0;
  const dist = o.dist || 0;
  // نقطه‌ی پایان عمر کاشی: جایی که متلاشی می‌شود (ترکش/اخگر از همان‌جا پرتاب می‌شود)
  let endX = tile.x;
  let endY = tile.y;
  if (kind === 'blast') {
    endX = tile.x + Math.cos(angle) * dist;
    endY = tile.y + Math.sin(angle) * dist + 90;
  } else if (kind === 'vortex') {
    endX = o.to ? o.to.x : tile.x;
    endY = o.to ? o.to.y : tile.y;
  } else {
    endY = tile.y - (o.lift || 0);
  }
  FX.tiles.push({
    x: tile.x,
    y: tile.y,
    x1: o.to ? o.to.x : tile.x,
    y1: o.to ? o.to.y : tile.y,
    endX,
    endY,
    w: tile.w,
    h: tile.h,
    fontSize,
    letter: o.letter || '',
    kind,
    scale: o.scale != null ? o.scale : 1.32,
    lift: o.lift || 0,
    angle,
    dist,
    spin: o.spin || 0,
    swirl: o.swirl || 0,
    t0: performance.now() + (o.delay || 0),
    dur: o.dur || 170,
    swirlMs: o.swirlMs || 0,          // طول چرخش مارپیچی؛ ۰ ⇒ یک‌سومِ عمر
    burst: o.burst || 'none',
    burstCount: o.burstCount || 12,
    burstSpread: o.burstSpread != null ? o.burstSpread : 0.9,
    rgb: o.rgb || FINALE_GOLD_RGB
  });
  fxKick();
}

// لرزش میرای ۳ پیکسلی روی کل #game-screen (فقط در طول جشن پایانی)
function fxScreenShake(amplitude = 3, dur = 180) {
  if (!gameScreenEl) return;
  FX.screenShake = { t0: performance.now(), dur, amp: amplitude };
  fxKick();
}

// تاج زرینِ مدالیون مرحله: کلاس گذرا که در endFinale پاک می‌شود
let medallionCoronaTimer = null;
function pulseMedallionCorona(ms = 420) {
  const el = stageBadgeEl || document.querySelector('.stage-badge');
  if (!el || !el.classList) return;
  restartAnimationClass(el, 'fx-medallion-corona');
  if (medallionCoronaTimer) clearTimeout(medallionCoronaTimer);
  medallionCoronaTimer = setTimeout(() => {
    el.classList.remove('fx-medallion-corona');
    medallionCoronaTimer = null;
  }, ms + 60);
}

function fxReset() {
  hideWordShowcase();
  if (typeof clearBonusTileFlags === 'function') clearBonusTileFlags();
  pendingPiggyFlights.clear();
  syncPiggyPresentation();
  FX.pops.forEach(p => { if (p.tile) p.tile.scale = 1; });
  FX.pops.length = 0;
  FX.rings.length = 0;
  FX.sparks.length = 0;
  FX.shards.length = 0;
  FX.callouts.length = 0;
  FX.orbs.length = 0;
  FX.coins.length = 0;
  FX.confetti.length = 0;
  FX.shake = null;
  if (boardFrameEl) boardFrameEl.style.transform = '';
  // پاک‌سازی قطعی جشن پایانی: هیچ کاشی/ذره/هاله‌ای به مرحله‌ی بعد نمی‌رسد
  endFinale();
  markFxViewDirty();
  syncFxCanvas();
  fxCtx.clearRect(0, 0, FX_VIEW.w, FX_VIEW.h);
}

function fxFrame(now) {
  syncFxCanvas();
  const W = FX_VIEW.w;
  const H = FX_VIEW.h;
  fxCtx.clearRect(0, 0, W, H);

  // گام زمانی محدود به ۵۰ms: هیچ hiccup سیستم‌عاملی پرش ناگهانی نمی‌سازد
  const dt = FX.lastNow ? Math.min(0.05, (now - FX.lastNow) / 1000) : 0.016;
  FX.lastNow = now;
  let alive = false;

  // ۱) موج پاپ کاشی‌ها: اوج سریع تا ۱.۱۵ و بازگشت نرم + هاله
  for (let i = FX.pops.length - 1; i >= 0; i--) {
    const p = FX.pops[i];
    const t = (now - p.t0 - p.delay) / p.dur;
    if (t < 0) { alive = true; continue; }
    if (t >= 1) {
      if (p.tile) p.tile.scale = 1;
      FX.pops.splice(i, 1);
      continue;
    }
    alive = true;

    const k = t < 0.32 ? easeOutBack(t / 0.32) : 1 - easeInOutCubic((t - 0.32) / 0.68);
    const scale = 1 + 0.15 * k;
    const size = p.size * scale;
    if (p.tile) p.tile.scale = scale;

    fxCtx.save();
    fxCtx.globalCompositeOperation = 'lighter';
    // هاله‌ی طلایی از اسپرایتِ از پیش پخته‌شده (بدون گرادیان شعاعی در هر فریم)
    fxCtx.globalAlpha = clamp01(k);
    fxCtx.drawImage(popAuraSprite(), p.x - size * 0.92, p.y - size * 0.92, size * 1.84, size * 1.84);
    fxCtx.globalAlpha = 1;

    fxCtx.globalCompositeOperation = 'source-over';
    fxCtx.strokeStyle = `rgba(253, 224, 71, ${0.9 * k})`;
    fxCtx.lineWidth = Math.max(1.5, size * 0.045);
    fxRoundRect(p.x - size / 2, p.y - size / 2, size, size, size * 0.23);
    fxCtx.stroke();
    fxCtx.restore();
  }

  // ۲) حلقه‌ی موج ضربه‌ای طلایی
  for (let i = FX.rings.length - 1; i >= 0; i--) {
    const r = FX.rings[i];
    const t = Math.max(0, (now - r.t0) / r.dur);
    if (t >= 1) { FX.rings.splice(i, 1); continue; }
    alive = true;

    const radius = r.r0 + (r.r1 - r.r0) * easeOutCubic(t);
    fxCtx.save();
    fxCtx.globalCompositeOperation = 'lighter';
    fxCtx.strokeStyle = `rgba(${r.rgb}, ${Math.pow(1 - t, 1.4)})`;
    fxCtx.lineWidth = 1.2 + 7 * (1 - t);
    fxCtx.beginPath();
    fxCtx.arc(r.x, r.y, radius, 0, Math.PI * 2);
    fxCtx.stroke();
    fxCtx.restore();
  }

  // ۳) ذرات درخشان
  fxCtx.save();
  fxCtx.globalCompositeOperation = 'lighter';
  for (let i = FX.sparks.length - 1; i >= 0; i--) {
    const s = FX.sparks[i];
    s.age += dt;
    if (s.age >= s.life) { FX.sparks.splice(i, 1); continue; }
    alive = true;

    s.vy += (s.g != null ? s.g : 420) * dt;
    s.vx *= 1 - (s.drag != null ? s.drag : 1.6) * dt;
    if (s.dragY) s.vy *= 1 - s.dragY * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;

    const a = 1 - s.age / s.life;
    const rad = s.r * 3.2;
    fxCtx.globalAlpha = a;
    fxCtx.drawImage(sparkSprite(s.rgb), s.x - rad, s.y - rad, rad * 2, rad * 2);
  }
  fxCtx.globalAlpha = 1;
  fxCtx.restore();

  // ۳.۵) قطعات متلاشی‌شده‌ی کاشی (جاذبه + چرخش + محو تدریجی)
  for (let i = FX.shards.length - 1; i >= 0; i--) {
    const s = FX.shards[i];
    s.age += dt;
    if (s.age >= s.life) { FX.shards.splice(i, 1); continue; }
    alive = true;

    s.vy += 980 * dt;          // جاذبه
    s.vx *= 1 - 0.9 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.spin * dt;

    const a = 1 - Math.pow(s.age / s.life, 1.6);
    fxCtx.save();
    fxCtx.globalAlpha = clamp01(a);
    fxCtx.translate(s.x, s.y);
    fxCtx.rotate(s.rot);
    fxCtx.fillStyle = s.color;
    fxCtx.strokeStyle = 'rgba(146, 92, 24, 0.85)';
    fxCtx.lineWidth = 1;
    if (s.shape === 'square') {
      fxCtx.fillRect(-s.size / 2, -s.size / 2, s.size, s.size);
      fxCtx.strokeRect(-s.size / 2, -s.size / 2, s.size, s.size);
    } else {
      fxCtx.beginPath();
      fxCtx.moveTo(0, -s.size * 0.62);
      fxCtx.lineTo(s.size * 0.58, s.size * 0.46);
      fxCtx.lineTo(-s.size * 0.58, s.size * 0.46);
      fxCtx.closePath();
      fxCtx.fill();
      fxCtx.stroke();
    }
    fxCtx.restore();
  }

  // ۴) متن‌های شناور فنری (امتیاز + تحسین)
  for (let i = FX.callouts.length - 1; i >= 0; i--) {
    const c = FX.callouts[i];
    const t = (now - c.t0) / c.dur;
    if (t >= 1) { FX.callouts.splice(i, 1); continue; }
    alive = true;

    const sec = (now - c.t0) / 1000;
    const spring = 1 - Math.exp(-9 * sec) * Math.cos(17 * sec);
    const alpha = t < 0.62 ? 1 : 1 - (t - 0.62) / 0.38;
    const x = Math.max(70, Math.min(W - 70, c.x));
    let lineY = c.y - CALLOUT_RISE_PX * easeOutCubic(t);

    fxCtx.save();
    fxCtx.globalAlpha = clamp01(alpha);
    c.lines.forEach(line => {
      // متنِ شناور از اسپرایتِ پخته‌شده (حاشیه‌ی تیره + درخشش) مُهر می‌شود
      const sprite = getTextSprite(line.text, line.size, line.color, line.glow, {
        width: Math.max(3, line.size * 0.22),
        color: 'rgba(5, 25, 32, 0.92)'
      });
      fxCtx.save();
      fxCtx.translate(x, lineY);
      fxCtx.scale(spring, spring);
      fxCtx.drawImage(sprite.canvas, -sprite.w / 2, -sprite.h / 2, sprite.w, sprite.h);
      fxCtx.restore();
      lineY += line.size * 0.95 + 4;
    });
    fxCtx.restore();
  }

  // ۵) گوی‌های نورانی در مسیر منحنی بزیه
  for (let i = FX.orbs.length - 1; i >= 0; i--) {
    const o = FX.orbs[i];
    const t = (now - o.t0) / o.dur;
    if (t < 0) { alive = true; continue; }   // هنوز از کاشی پرتاب نشده است
    if (t >= 1) {
      FX.orbs.splice(i, 1);
      if (o.onImpact) o.onImpact();
      continue;
    }
    alive = true;

    const e = easeInOutCubic(t);
    const pos = fxBezierPoint(o, e);
    const rgb = o.kind === 'piggy' ? '251, 113, 133'
      : o.kind === 'emerald' ? '52, 211, 153' : '253, 224, 71';

    fxCtx.save();
    fxCtx.globalCompositeOperation = 'lighter';
    const trail = trailSprite(rgb);
    for (let k = 6; k >= 0; k--) {
      const tp = fxBezierPoint(o, Math.max(0, e - k * 0.035));
      const a = (1 - k / 7) * 0.55;
      const rad = (o.kind === 'piggy' ? 9 : 11) * (1 - k / 9) * 2.4;
      fxCtx.globalAlpha = a;
      fxCtx.drawImage(trail, tp.x - rad, tp.y - rad, rad * 2, rad * 2);
    }
    fxCtx.restore();

    // هاله‌ی نرمِ جایگزینِ بلور روی بدنه‌ی گوی
    const body = o.letter ? 12 : 10;
    const halo = body + 22;
    fxCtx.save();
    fxCtx.globalAlpha = 0.95;
    fxCtx.drawImage(orbHaloSprite(rgb), pos.x - halo, pos.y - halo, halo * 2, halo * 2);
    fxCtx.restore();

    fxCtx.save();
    fxCtx.translate(pos.x, pos.y);
    if (o.kind === 'piggy') {
      fxCtx.beginPath();
      fxCtx.arc(0, 0, body, 0, Math.PI * 2);
      fxCtx.fillStyle = '#e35b79';
      fxCtx.fill();
      fxCtx.strokeStyle = '#F2C666';
      fxCtx.lineWidth = 2;
      fxCtx.stroke();
      if (o.letter) {
        // حرف طلاییِ کاشی، بدون چرخش تا در تمام مسیر خوانا بماند
        const glyph = getTextSprite(o.letter, 15, '#ffe9a3', 'rgba(255, 233, 163, 0.95)', null);
        fxCtx.drawImage(glyph.canvas, -glyph.w / 2, -glyph.h / 2 + 1, glyph.w, glyph.h);
      } else {
        fxCtx.rotate(t * Math.PI * 2.2);
        fxStarPath(0, 0, 5, 5, 2.3);
        fxCtx.fillStyle = '#ffe9a3';
        fxCtx.fill();
      }
    } else {
      fxCtx.rotate(t * Math.PI * 2.2);
      fxCtx.beginPath();
      fxCtx.arc(0, 0, 8, 0, Math.PI * 2);
      fxCtx.fillStyle = o.kind === 'emerald' ? '#6ee7b7' : '#fef08a';
      fxCtx.fill();
      fxCtx.strokeStyle = o.kind === 'emerald' ? '#d1fae5' : '#ffffff';
      fxCtx.lineWidth = 1.2;
      fxCtx.stroke();
    }
    fxCtx.restore();
  }

  // Economy coins use viewport coordinates, independently of the board.
  for (let i = FX.coins.length - 1; i >= 0; i--) {
    const p = FX.coins[i];
    p.age += dt;
    if (p.age >= p.life) { FX.coins.splice(i, 1); continue; }
    alive = true;
    p.vy += 430 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    fxCtx.save();
    fxCtx.globalAlpha = Math.min(1, (p.life - p.age) * 3);
    fxCtx.translate(p.x, p.y);
    fxCtx.scale(Math.max(0.2, Math.abs(Math.cos(p.age * 9 + p.flip))), 1);
    fxCtx.fillStyle = '#f5b942';
    fxCtx.strokeStyle = '#fff0bd';
    fxCtx.lineWidth = 1.5;
    fxCtx.beginPath();
    fxCtx.arc(0, 0, p.r, 0, Math.PI * 2);
    fxCtx.fill();
    fxCtx.stroke();
    fxCtx.strokeStyle = '#9c6c25';
    fxCtx.beginPath();
    fxCtx.arc(0, 0, p.r * 0.6, 0, Math.PI * 2);
    fxCtx.stroke();
    fxCtx.restore();
  }

  // ۶) کاغذرنگی‌های طلایی پیروزی مرحله
  for (let i = FX.confetti.length - 1; i >= 0; i--) {
    const p = FX.confetti[i];
    p.age += dt;
    if (p.age >= p.life) { FX.confetti.splice(i, 1); continue; }
    alive = true;

    p.vy += 520 * dt;
    p.vx *= 1 - 1.2 * dt;
    p.vy *= 1 - 0.9 * dt;
    p.x += (p.vx + Math.sin(p.age * 3 + p.flip) * 40) * dt;
    p.y += p.vy * dt;
    p.rot += p.spin * dt;
    p.flip += p.flipSpeed * dt;

    const a = p.age / p.life;
    fxCtx.save();
    fxCtx.globalAlpha = a < 0.7 ? 1 : 1 - (a - 0.7) / 0.3;
    fxCtx.translate(p.x, p.y);
    fxCtx.rotate(p.rot);
    fxCtx.scale(1, Math.cos(p.flip));
    fxCtx.fillStyle = p.color;
    fxCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    fxCtx.restore();
  }

  // ۷) لرزش میرای کادر تخته
  if (FX.shake && boardFrameEl) {
    const t = (now - FX.shake.t0) / FX.shake.dur;
    if (t >= 1) {
      boardFrameEl.style.transform = '';
      FX.shake = null;
    } else {
      alive = true;
      const damp = (1 - t) * FX.shake.amp;
      const dx = Math.sin(t * Math.PI * 5) * damp;
      const dy = Math.cos(t * Math.PI * 4) * damp * 0.6;
      boardFrameEl.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
    }
  }

  // ۸) هاله‌های نرم (پالس طلایی تخته، تاج مدالیون، فلاشِ گروه واژه)
  fxCtx.save();
  fxCtx.globalCompositeOperation = 'lighter';
  for (let i = FX.glows.length - 1; i >= 0; i--) {
    const g = FX.glows[i];
    const t = (now - g.t0) / g.dur;
    if (t < 0) { alive = true; continue; }
    if (t >= 1) { FX.glows.splice(i, 1); continue; }
    alive = true;

    const k = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75;
    const rad = g.r0 + (g.r1 - g.r0) * easeOutCubic(t);
    fxCtx.globalAlpha = clamp01(k * g.peak);
    fxCtx.drawImage(sparkSprite(g.rgb), g.x - rad, g.y - rad, rad * 2, rad * 2);
  }
  fxCtx.globalAlpha = 1;
  fxCtx.restore();

  // ۹) جرقه‌های ستاره‌ای (شلیک واژه‌به‌واژه)
  for (let i = FX.stars.length - 1; i >= 0; i--) {
    const s = FX.stars[i];
    if (now < s.t0) { alive = true; continue; }
    s.age += dt;
    if (s.age >= s.life) { FX.stars.splice(i, 1); continue; }
    alive = true;

    s.vy += (s.g != null ? s.g : 470) * dt;   // جاذبه‌ی ملایم‌تر: جرقه‌ها بلندتر می‌مانند و نرم فرو می‌افتند
    s.vx *= 1 - (s.drag != null ? s.drag : 1.3) * dt;
    if (s.dragY) s.vy *= 1 - s.dragY * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.spin * dt;

    const a = clamp01(1 - Math.pow(s.age / s.life, 1.5));
    const size = s.size * (0.55 + 0.45 * a);
    fxCtx.save();
    fxCtx.globalCompositeOperation = 'lighter';
    fxCtx.globalAlpha = a * 0.55;
    const halo = size * 2.6;
    fxCtx.drawImage(sparkSprite(s.rgb), s.x - halo, s.y - halo, halo * 2, halo * 2);
    fxCtx.globalAlpha = a;
    fxCtx.translate(s.x, s.y);
    fxCtx.rotate(s.rot);
    fxStarPath(0, 0, 4, size, size * 0.36);
    fxCtx.fillStyle = '#FFFBE0';
    fxCtx.fill();
    fxCtx.restore();
  }

  // ۱۰) کاشی‌های زرینِ گذرا (جشن پایانی؛ هیچ گره‌ی DOM ساخته نمی‌شود)
  for (let i = FX.tiles.length - 1; i >= 0; i--) {
    const tl = FX.tiles[i];
    const t = (now - tl.t0) / tl.dur;
    if (t < 0) { alive = true; continue; }
    if (t >= 1) {
      FX.tiles.splice(i, 1);
      if (tl.burst !== 'none') fxFinaleBurst(tl.endX, tl.endY, tl.burstCount, tl.burstSpread);
      continue;
    }
    alive = true;

    let x = tl.x;
    let y = tl.y;
    let scale = 1;
    let rot = 0;
    let alpha = 1;
    let flash = 0;

    if (tl.kind === 'blast') {
      const e = easeOutCubic(t);
      x = tl.x + Math.cos(tl.angle) * tl.dist * e;
      y = tl.y + Math.sin(tl.angle) * tl.dist * e + 90 * t * t;
      scale = 1 + (tl.scale - 1) * e;
      rot = tl.spin * t;
      alpha = 1 - Math.pow(t, 2);
      flash = 0.4;
    } else if (tl.kind === 'vortex') {
      // بخش اول: چرخش مارپیچی درجا؛ بخش دوم: پرواز بزیه به‌سوی مدالیون.
      // مرز دو بخش از swirlMs می‌آید تا ریتمِ ۴۸۰+۶۸۰ms دقیقاً حفظ شود.
      const sw = tl.swirlMs ? clamp01(tl.swirlMs / tl.dur) : 0.3;
      if (t < sw) {
        const u = t / sw;
        const ang = u * Math.PI * 1.6;
        const rad = tl.swirl * Math.sin(Math.PI * u);
        x = tl.x + Math.cos(ang) * rad;
        y = tl.y - 10 * u + Math.sin(ang) * rad * 0.6;
        scale = 1 + 0.18 * u;
        rot = u * 0.9;
        flash = 0.25;
      } else {
        const u = (t - sw) / (1 - sw);
        const e = easeInOutCubic(u);
        const pos = fxBezierPoint({
          x0: tl.x,
          y0: tl.y - 10,
          cx: tl.x + (tl.x1 - tl.x) * 0.15,
          cy: tl.y - 130,
          x1: tl.x1,
          y1: tl.y1
        }, e);
        x = pos.x;
        y = pos.y;
        scale = 1.18 - 0.72 * e;
        rot = 0.9 + u * 3.2;
        alpha = 1 - Math.pow(u, 3) * 0.85;
        flash = 0.3;
      }
    } else {
      // pop — پاپ رو به بالا، فلاش سفید-طلایی، سپس محو
      scale = 1 + (tl.scale - 1) * easeOutBack(Math.min(1, t / 0.55));
      y = tl.y - tl.lift * easeOutCubic(t);
      alpha = t < 0.62 ? 1 : 1 - (t - 0.62) / 0.38;
      flash = t < 0.3 ? (t / 0.3) * 0.85 : 0.85 * (1 - (t - 0.3) / 0.7);
    }

    const w = tl.w * scale;
    const h = tl.h * scale;
    const radius = Math.min(w, h) * 0.24;

    // هاله‌ی زرینِ پیرامون کاشی
    fxCtx.save();
    fxCtx.globalCompositeOperation = 'lighter';
    fxCtx.globalAlpha = clamp01(alpha) * 0.6;
    const glowR = Math.max(w, h) * 1.05;
    fxCtx.drawImage(sparkSprite(tl.rgb), x - glowR, y - glowR, glowR * 2, glowR * 2);
    fxCtx.restore();

    fxCtx.save();
    fxCtx.globalAlpha = clamp01(alpha);
    fxCtx.translate(x, y);
    fxCtx.rotate(rot);
    fxRoundRect(-w / 2, -h / 2, w, h, radius);
    fxCtx.fillStyle = '#FFD24C';
    fxCtx.fill();
    fxCtx.save();
    fxCtx.clip();
    fxCtx.fillStyle = 'rgba(255, 249, 219, 0.55)';   // رویه‌ی روشن‌ترِ نیمه‌ی بالایی
    fxCtx.fillRect(-w / 2, -h / 2, w, h * 0.42);
    if (flash > 0) {
      fxCtx.fillStyle = `rgba(255, 252, 236, ${clamp01(flash).toFixed(3)})`;
      fxCtx.fillRect(-w / 2, -h / 2, w, h);
    }
    fxCtx.restore();
    fxCtx.lineWidth = Math.max(1, Math.min(w, h) * 0.06);
    fxCtx.strokeStyle = '#FFF9DB';
    fxRoundRect(-w / 2, -h / 2, w, h, radius);
    fxCtx.stroke();
    if (tl.letter) {
      const glyph = getTextSprite(tl.letter, tl.fontSize, '#0E1F47', null, null);
      fxCtx.drawImage(glyph.canvas, -glyph.w / 2, -glyph.h / 2, glyph.w, glyph.h);
    }
    fxCtx.restore();
  }

  // ۱۱) لرزش میرای ۳ پیکسلی روی کل #game-screen (فقط جشن پایانی)
  if (FX.screenShake && gameScreenEl) {
    const t = (now - FX.screenShake.t0) / FX.screenShake.dur;
    if (t >= 1) {
      gameScreenEl.style.transform = '';
      FX.screenShake = null;
    } else {
      alive = true;
      const damp = (1 - t) * FX.screenShake.amp;
      const dx = Math.sin(t * Math.PI * 6) * damp;
      const dy = Math.cos(t * Math.PI * 5) * damp * 0.6;
      gameScreenEl.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
    }
  }

  paintSlotAnticipation(now, fxCtx);
  paintBoardFinale(now, fxCtx, true);
  if (boardFinale.active) alive = true;

  // اثرهای تازه‌ای که درون همین فریم (مثلاً در onImpact) ساخته شدند
  if (FX.pops.length || FX.rings.length || FX.sparks.length || FX.shards.length ||
      FX.callouts.length || FX.orbs.length || FX.coins.length || FX.confetti.length || FX.shake ||
      FX.tiles.length || FX.stars.length || FX.glows.length || FX.screenShake) {
    alive = true;
  }

  if (alive) {
    requestAnimationFrame(fxFrame);
  } else {
    FX.running = false;
    FX.lastNow = 0;
  }
}

// ترتیب کاشی‌های واژه: افقی از راست به چپ، عمودی از بالا به پایین
function orderedMatchCells(match) {
  const cells = match.cells.slice();
  const sameRow = cells.every(cell => cell.r === cells[0].r);
  if (sameRow) cells.sort((a, b) => b.c - a.c);
  return cells;
}

// پرواز قوسی حروف از کاشی‌های در حال شکستن تا قلک: همه‌ی پرتاب‌ها درون
// ضربه‌ی ۲ (SHATTER_MS) انجام می‌شوند و تنها آخرین گوی، جشن رسیدن را می‌زند
const PIGGY_ORB_MS = 700;
const PIGGY_ORB_STAGGER_MS = 55;

// جشن کامل یک واژه‌ی تازه: موج پاپ، حلقه، ذرات، متن فنری و گوی‌های پرنده
function celebrateWord(match, info) {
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
  const stack = info.stack || 0;   // واژه‌های هم‌زمان روی هم نیفتند

  // ۱) موج پاپ راست‌به‌چپ روی کاشی‌های واژه (کاشی‌ها روی تخته می‌مانند و
  //    درخشش/جرقه‌ی طلایی در pulseMatchedCells اجرا می‌شود)
  if (!info.shatter) fxTilePopWave(cells);

  // ۲) حلقه‌ی طلایی و ذرات درخشان از مرکز واژه
  fxRing(cx, cy, tileSize * 0.35, tileSize * (info.isNewTarget ? 2.1 : 1.5));
  fxSparks(cx, cy, info.isNewTarget ? 25 : 12, info.isNewTarget ? 1 : 0.75);

  // ۳) متن شناور فنری: امتیاز + تحسین
  // هیچ متن شناورِ واژه/ستایشی روی تخته رندر نمی‌شود.

  // ۴) گوی طلایی: واژه‌ی هدف به گروه خانه‌های خودش در کارت هدف
  if (info.isNewTarget) {
    const anchor = goalWordAnchor(match.word);
    noteSlotRevealStart();
    fxOrb({ x: cx, y: cy }, anchor, 'gold', () => {
      revealWordSlots(match.word);
      fxRing(anchor.x, anchor.y, 6, 30, '253, 224, 71', 460);
      pulseElement(goalCardEl, 'fx-goal-pulse');
      noteSlotRevealDone();
    });
  }

  // ۵) واژه‌ی اضافه: حروف طلایی-یاقوتی مستقیم از کاشی‌های در حال شکستن به قلک
  if (info.isTargetWord === false) {
    const piggy = document.getElementById('piggyBtn');
    const dest = economyOrigin(piggy && piggy.querySelector('.piggy-ic') || piggy);
    const arrive = () => {
      landPiggyFlight(info.piggyTicket);             // شمارنده و نوار پر شدن قلک
      pulseElement(piggy, 'bonus-piggy-impact');     // جهش فنری روی پیل قلک
      fxSparks(dest.x, dest.y, 26, 0.95, SPARK_RUBY_GOLD);
      fxRing(dest.x, dest.y, 6, 40, '251, 113, 133', 460);
      fxRing(dest.x, dest.y, 6, 34, '253, 224, 71', 420);
      SFX.piggySparkle();                            // زنگ سکه‌ای
    };
    const last = pts.length - 1;
    pts.forEach((p, k) => {
      fxOrb(p, dest, 'piggy', k === last ? arrive : null, PIGGY_ORB_MS, {
        delay: k * PIGGY_ORB_STAGGER_MS   // بدون حرف: هیچ متنی روی تخته سفر نمی‌کند
      });
    });
  }

  // ۶) لرزش ظریف تخته برای واژه‌ی هدف
  if (info.isNewTarget) fxBoardShake(2, 150);
}


/* ── جشن «کشف حرف» (۴۰ سکه): جرقه‌ی کوتاه روی فقط خانه‌های تازه‌روشده ──
 * هیچ کاشی‌ای روی تخته دست نمی‌خورد؛ فقط همان خانه‌های کارت هدف که حرف
 * راهنمای تازه در آن‌ها نشسته با پاپ، هاله‌ی کهربایی و جرقه روشن می‌شوند.
 * ────────────────────────────────────────────────────────────────────── */
const CLUE_REVEAL_MS = 520;
const CLUE_AMBER_RGB = '255, 196, 86';

function playClueRevealVfx(word, indices) {
  triggerHaptic('medium');
  if (typeof sound !== 'undefined' && sound && typeof sound.playCoin === 'function') sound.playCoin();
  if (typeof SFX !== 'undefined' && SFX && typeof SFX.piggySparkle === 'function') SFX.piggySparkle();

  const group = typeof findGoalWordGroup === 'function' ? findGoalWordGroup(word) : null;
  if (!group || typeof group.querySelectorAll !== 'function') return;
  const slots = group.querySelectorAll('.obj-slot');
  const wanted = Array.isArray(indices) ? indices : [];
  wanted.forEach((index, order) => {
    const slot = slots[index];
    if (!slot) return;
    if (slot.classList) slot.classList.add('obj-slot--clue');
    restartAnimationClass(slot, 'fx-clue-pop');
    const rect = typeof slot.getBoundingClientRect === 'function' ? slot.getBoundingClientRect() : null;
    if (!rect || (!rect.width && !rect.height)) return;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const delay = order * 70;
    fxGlow(x, y, Math.max(6, rect.width * 0.35), CLUE_AMBER_RGB, CLUE_REVEAL_MS, {
      r1: Math.max(26, rect.width * 1.15),
      peak: 0.85,
      delay
    });
    fxRing(x, y, 4, Math.max(20, rect.width * 0.95), CLUE_AMBER_RGB, CLUE_REVEAL_MS - 60);
    fxSparks(x, y, 10, 0.55, SPARK_RUBY_GOLD);
  });
}


/********************************************************************
 * ۱۱. ذرات انفجار و متن‌های شناور روی بوم (Particles & Floating Banners)
 ********************************************************************/
function spawnBurstParticles(x, y, color = '#fbbf24') {
  for (let i = 0; i < 12; i++) {
    const angle = (Math.PI * 2 * i) / 12 + Math.random() * 0.3;
    const speed = 1.8 + Math.random() * 3.5;
    state.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.8,
      r: 3 + Math.random() * 3.5,
      alpha: 1,
      color
    });
  }
  wakeBoardLoop();
}

function spawnFloatingText(text, x, y, color = '#fde047') {
  state.floatingTexts.push({
    text,
    x,
    y,
    vy: -1.15,
    alpha: 1,
    scale: 1,
    color
  });
  wakeBoardLoop();
}


/********************************************************************
 * ۱۲. رندرینگ گرافیکی ۶۰ فریم بر ثانیه با پشتیبانی از High-DPI و Wrap-Around
 ********************************************************************/
// ── چیدمان متقارن تخته (مستقل از اندازه‌ی شبکه، پشتیبان rows × cols) ─────
// حاشیه‌ی داخلی (pad) از هر چهار طرف یکسان است و فاصله‌ی بین کاشی‌ها (gap)
// برای همه‌ی ستون‌ها و سطرها از یک فرمول واحد می‌آید. کاشی‌ها هرگز کشیده
// نمی‌شوند: یک اندازه‌ی مربعِ واحد `tile` از محدودیت هم عرض (cols) و هم
// ارتفاع (rows) به دست می‌آید و شبکه‌ی مستطیلی cols×rows در مرکز بوم با
// حاشیه‌های متقارن می‌نشیند. روی تخته‌های مربعی (rows === cols و W === H)
// همه‌ی مقادیر دقیقاً بیت‌به‌بیت همان فرمول قبلی N×N است:
//   span = N*tile + (N-1)*gap = S - 2*pad
const BOARD_PAD_RATIO = 0.030;  // ۳٪ ضلع تخته، از هر چهار سمت
const BOARD_GAP_RATIO = 0.021;  // ۲.۱٪ ضلع تخته، بین هر دو کاشی مجاور

// اندازه‌ی چیدمان بوم یک‌بار در resize/fit خوانده و کش می‌شود؛ حلقه‌ی ۶۰
// فریم و handlerهای لمسی دیگر هیچ خواندنی از چیدمان (clientWidth) ندارند.
let boardCssSize = null;

function invalidateBoardMetrics() {
  boardCssSize = null;
  boardLayoutCache = null;
}

function getBoardMetrics() {
  if (!boardCssSize) {
    const W = canvas.clientWidth || 0;
    boardCssSize = { W, H: canvas.clientHeight || W };
  }
  return boardCssSize;
}

/* ── کش چیدمان تخته ─────────────────────────────────────────────────────
 * قبلاً هر فریم یک آبجکت تازه با ۱۲ فیلد ساخته می‌شد (۶۰ آبجکت در ثانیه،
 * فقط برای دور ریختن). حالا تا وقتی اندازه‌ی بوم یا gridSize عوض نشود همان
 * آبجکت برگردانده می‌شود؛ هیچ تخصیصی در حالت پایدار رخ نمی‌دهد.
 * ======================================================================*/
let boardLayoutCache = null;

/* ── متریک‌های دقیقِ تخته‌ی کمپین (از computeBoardMetrics در ui-input.js) ──
 * در حالت کمپین، قاب/بوم دقیقاً به اندازه‌ی شبکه‌ی کاشی‌ها (به‌علاوه‌ی حاشیه‌ی
 * سایه‌ی اسپرایت‌ها) است؛ این آبجکت همان tile/gap/bleed محاسبه‌شده را نگه
 * می‌دارد تا getBoardLayout بدون گرد کردن دوباره و بدون حاشیه‌ی اضافه، همان
 * شبکه را بسازد. در چالش شبانه (کیپد مربعی قدیمی) و در آزمون‌های Node خالی
 * می‌ماند و فرمول پایین دست‌نخورده اجرا می‌شود. */
let boardMetricsCache = null;

function getBoardLayout() {
  const nRows = getBoardRows() || 3;
  const nCols = getBoardCols() || 3;
  const N = nRows === nCols ? nRows : Math.max(nRows, nCols);
  const { W, H } = getBoardMetrics();
  const cached = boardLayoutCache;
  if (cached && cached.W === W && cached.H === H &&
      cached.rows === nRows && cached.cols === nCols && cached.gridSize === N) return cached;

  // کمپین: اگر بوم دقیقاً همان اندازه‌ی محاسبه‌شده توسط computeBoardMetrics را
  // دارد، همان کاشی/فاصله‌ی دقیق را برگردان (x/y فقط حاشیه‌ی سایه‌ی اسپرایت).
  const exact = boardMetricsCache;
  if (exact && exact.rows === nRows && exact.cols === nCols &&
      exact.frameW === W && exact.frameH === H && exact.tile > 0) {
    const tile = exact.tile;
    const gap = exact.gap;
    const pitch = tile + gap;
    const spanX = tile * nCols + gap * (nCols - 1);
    const spanY = tile * nRows + gap * (nRows - 1);
    const layout = {
      W, H, S: Math.max(W, H), pad: exact.bleed, gap, tile, pitch, gridSize: N,
      rows: nRows, cols: nCols,
      x: exact.bleed, y: exact.bleed,
      span: spanX, spanX, spanY,
      period: pitch * nCols,
      periodX: pitch * nCols,
      periodY: pitch * nRows,
      exact: true
    };
    boardLayoutCache = layout;
    return layout;
  }

  const S = Math.min(W, H);
  const pad = S * BOARD_PAD_RATIO;
  const gap = S * BOARD_GAP_RATIO;
  // یک اندازه‌ی مربعِ واحد برای همه‌ی کاشی‌ها: هم از پهنای موجود برای cols ستون
  // و هم از ارتفاع موجود برای rows سطر محدود می‌شود — هرگز کشیدگی مستطیلی نیست.
  const tileW = (W - pad * 2 - gap * (nCols - 1)) / nCols;
  const tileH = (H - pad * 2 - gap * (nRows - 1)) / nRows;
  const tile = Math.min(tileW, tileH);
  const pitch = tile + gap;
  const originX = (W - S) / 2;
  const originY = (H - S) / 2;
  const spanX = tile * nCols + gap * (nCols - 1);
  const spanY = tile * nRows + gap * (nRows - 1);
  const squareCanvas = nRows === nCols && W === H;
  const layout = {
    W, H, S, pad, gap, tile, pitch, gridSize: N,
    rows: nRows, cols: nCols,
    x: squareCanvas ? originX + pad : (W - spanX) / 2,
    y: squareCanvas ? originY + pad : (H - spanY) / 2,
    span: spanX,
    spanX,
    spanY,
    // دوره‌ی چرخه‌ی نوار نقاله شامل فاصله‌ی بعد از آخرین کاشی هم هست
    period: pitch * nCols,
    periodX: pitch * nCols,
    periodY: pitch * nRows
  };
  boardLayoutCache = layout;
  return layout;
}

// مرکز نوری گلیف بر اساس جعبه‌ی جوهر واقعی حرف محاسبه می‌شود تا
// حروف بلند (گ، ظ، ا) و کاسه‌های عمیق (ن، ی، و) دقیقاً وسط بنشینند.
const glyphOffsetCache = new Map();

function getGlyphOffset(letter, fontSize) {
  const key = `${fontSize}|${letter}`;
  const cached = glyphOffsetCache.get(key);
  if (cached) return cached;

  ctx.save();
  ctx.font = `900 ${fontSize}px 'Vazirmatn', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(letter);
  ctx.restore();

  const ascent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : fontSize * 0.72;
  const descent = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : fontSize * 0.22;
  const inkLeft = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0;
  const inkRight = Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : 0;

  const offset = {
    x: -(inkRight - inkLeft) / 2,
    y: (ascent - descent) / 2
  };
  glyphOffsetCache.set(key, offset);
  return offset;
}

// اندازه‌ی بیت‌مپ از جعبه‌ی چیدمان (clientWidth) گرفته می‌شود، نه از
// getBoundingClientRect که هنگام انیمیشن scale صفحه، اندازه‌ی کوچک‌تر
// را برمی‌گرداند و باعث بریدگی ستون راست و سطر پایین می‌شد.
const renderScale = { sx: 1, sy: 1 };

function syncCanvasBackingStore() {
  const { W: cssW, H: cssH } = getBoardMetrics();
  if (!cssW || !cssH) return false;

  const dpr = boardDpr();
  const bw = Math.max(1, Math.round(cssW * dpr));
  const bh = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
    // اسپرایت‌های کاشی با اندازه/DPR قبلی دیگر معتبر نیستند
    clearSpriteCaches();
  }
  // نگاشت دقیق مختصات CSS به بیت‌مپ، مستقل از transform والدین
  renderScale.sx = bw / cssW;
  renderScale.sy = bh / cssH;
  ctx.setTransform(renderScale.sx, 0, 0, renderScale.sy, 0, 0);
  return true;
}

function resizeCanvas() {
  invalidateBoardMetrics();
  syncCanvasBackingStore();
  refreshBoardRect();
  wakeBoardLoop();
}

function drawRoundedRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

// ── بافت رگه‌ی چوب بلوط عسلی (رویه‌ای، بدون هیچ فایل تصویری بیرونی) ──────
// یک بار روی بومِ خارج از صفحه ساخته و کش می‌شود؛ هر کاشی در هر فریم فقط
// یک fill با الگو انجام می‌دهد تا رندر در ۶۰ فریمِ ثابت بماند.
const WOOD_GRAIN_SIZE = 320;   // بزرگ‌تر از هر کاشی ⇒ تکرار الگو داخل یک کاشی دیده نمی‌شود
const WOOD_GRAIN_SS = 2;       // نمونه‌برداری ۲ برابر برای رگه‌های نرم روی نمایشگر پرتراکم
const WOOD_GRAIN_INK = 'rgba(92, 48, 12, 0.11)';
let woodGrainPattern = null;

function getWoodGrainPattern() {
  if (woodGrainPattern) return woodGrainPattern;

  const S = WOOD_GRAIN_SIZE;
  const off = document.createElement('canvas');
  off.width = S * WOOD_GRAIN_SS;
  off.height = S * WOOD_GRAIN_SS;
  const g = off.getContext('2d');
  if (!g) return null;

  g.scale(WOOD_GRAIN_SS, WOOD_GRAIN_SS);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = WOOD_GRAIN_INK;

  // PRNG قطعی (xorshift) تا رگه‌ها در هر بارگذاری دقیقاً یکسان باشند
  let seed = 0x9E3779B9;
  const rand = () => {
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5; seed >>>= 0;
    return seed / 4294967296;
  };

  const TAU = Math.PI * 2;

  // ۱) رگه‌های کشیده و مواج؛ تناوب صحیح در محور افقی ⇒ الگو بدون درز تکرار می‌شود
  const streaks = 54;
  for (let i = 0; i < streaks; i++) {
    const baseY = (i + rand() * 0.85) * (S / streaks);
    const amp = 1.2 + rand() * 5.2;
    const k1 = 1 + Math.floor(rand() * 2);
    const k2 = 2 + Math.floor(rand() * 3);
    const p1 = rand() * TAU;
    const p2 = rand() * TAU;
    g.lineWidth = 0.5 + rand() * 1.5;
    for (let wrap = -1; wrap <= 1; wrap++) {
      g.beginPath();
      for (let x = 0; x <= S; x += 6) {
        const t = (x / S) * TAU;
        const y = baseY + wrap * S + amp * Math.sin(k1 * t + p1) + amp * 0.4 * Math.sin(k2 * t + p2);
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
  }

  // ۲) چند کمانِ کوتاه (گره/تاج چوب) برای حس ارگانیک
  for (let i = 0; i < 8; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const rx = 10 + rand() * 22;
    const ry = 3 + rand() * 6;
    g.lineWidth = 0.6 + rand() * 0.9;
    for (let wx = -1; wx <= 1; wx++) {
      for (let wy = -1; wy <= 1; wy++) {
        g.beginPath();
        g.ellipse(cx + wx * S, cy + wy * S, rx, ry, 0, Math.PI * 1.04, Math.PI * 1.96);
        g.stroke();
      }
    }
  }

  const pattern = ctx.createPattern(off, 'repeat');
  // نگاشت بومِ ۲ برابری به واحد CSS تا تراکم رگه‌ها مستقل از DPR بماند
  if (pattern && pattern.setTransform && typeof DOMMatrix !== 'undefined') {
    pattern.setTransform(new DOMMatrix([1 / WOOD_GRAIN_SS, 0, 0, 1 / WOOD_GRAIN_SS, 0, 0]));
  }
  woodGrainPattern = pattern;
  return woodGrainPattern;
}

// ── بافت رگه‌ی مرمرِ عاجیِ شاهانه (رویه‌ای، بدون هیچ فایل تصویری بیرونی) ──
// یک بار روی بومِ خارج از صفحه ساخته و کش می‌شود؛ هر کاشی در زمان ساخت
// اسپرایت فقط یک fill با الگو انجام می‌دهد تا رندر در ۶۰ فریمِ ثابت بماند.
// رگه‌ها قطعی‌اند (xorshift با seed ثابت) ⇒ هر بارگذاری دقیقاً یکسان است.
const MARBLE_GRAIN_SIZE = 320;   // بزرگ‌تر از هر کاشی ⇒ تکرار الگو داخل یک کاشی دیده نمی‌شود
const MARBLE_GRAIN_SS = 2;       // نمونه‌برداری ۲ برابر برای رگه‌های نرم روی نمایشگر پرتراکم
let marbleGrainPattern = null;

function getMarbleGrainPattern() {
  if (marbleGrainPattern) return marbleGrainPattern;

  const S = MARBLE_GRAIN_SIZE;
  const off = document.createElement('canvas');
  off.width = S * MARBLE_GRAIN_SS;
  off.height = S * MARBLE_GRAIN_SS;
  const g = off.getContext('2d');
  if (!g) return null;

  g.scale(MARBLE_GRAIN_SS, MARBLE_GRAIN_SS);

  // PRNG قطعی (xorshift) تا رگه‌های مرمر در هر بارگذاری دقیقاً یکسان باشند
  let seed = 0x2F6E2B1;
  const rand = () => {
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5; seed >>>= 0;
    return seed / 4294967296;
  };

  const TAU = Math.PI * 2;

  // ۱) رگه‌های مواجِ مرمر: سیم‌های گرمِ قهوه‌ای-طلایی با برقِ سفیدِ لابه‌لا؛
  //    تناوب صحیح در محور افقی ⇒ الگو بدون درز تکرار می‌شود
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let i = 0; i < 26; i++) {
    const baseY = rand() * S;
    const amp = 2 + rand() * 7;
    const k1 = 1 + Math.floor(rand() * 2);
    const k2 = 2 + Math.floor(rand() * 3);
    const p1 = rand() * TAU;
    const p2 = rand() * TAU;
    g.strokeStyle = rand() < 0.62
      ? `rgba(176, 143, 92, ${(0.07 + rand() * 0.09).toFixed(3)})`
      : `rgba(255, 255, 255, ${(0.20 + rand() * 0.14).toFixed(3)})`;
    g.lineWidth = 0.6 + rand() * 1.4;
    for (let wrap = -1; wrap <= 1; wrap++) {
      g.beginPath();
      for (let x = 0; x <= S; x += 8) {
        const t = (x / S) * TAU;
        const y = baseY + wrap * S + amp * Math.sin(k1 * t + p1) + amp * 0.4 * Math.sin(k2 * t + p2);
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
  }

  // ۲) ابرهای بسیار نرمِ نور و سایه و دانه‌های ریزِ زرینِ مرمر
  for (let i = 0; i < 90; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 0.8 + rand() * 4.5;
    g.fillStyle = rand() < 0.55
      ? `rgba(196, 164, 105, ${(0.04 + rand() * 0.06).toFixed(3)})`
      : `rgba(255, 255, 255, ${(0.08 + rand() * 0.10).toFixed(3)})`;
    g.beginPath();
    g.ellipse(x, y, r * (1.6 + rand() * 2.2), r, rand() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }

  const pattern = ctx.createPattern(off, 'repeat');
  // نگاشت بومِ ۲ برابری به واحد CSS تا تراکم دانه‌ها مستقل از DPR بماند
  if (pattern && pattern.setTransform && typeof DOMMatrix !== 'undefined') {
    pattern.setTransform(new DOMMatrix([1 / MARBLE_GRAIN_SS, 0, 0, 1 / MARBLE_GRAIN_SS, 0, 0]));
  }
  marbleGrainPattern = pattern;
  return marbleGrainPattern;
}

/* ── کش اسپرایت کاشی‌ها (Offscreen Tile Sprite Cache) ───────────────────
 * هر کاشی چوبی یک‌بار روی بومِ خارج از صفحه رندر می‌شود (بدنه، رویه، رگه‌ی
 * چوب، لبه‌ها و حرف حکاکی‌شده) و در حلقه‌ی ۶۰ فریم فقط با drawImage روی
 * #boardCanvas مُهر می‌شود؛ هیچ گرادیان/الگو/مسیر/سایه‌ای در هر فریم دوباره
 * محاسبه نمی‌شود. کلید کش: (اندازه‌ی پیکسلی، مقیاس بیت‌مپ، حرف، وضعیت‌ها).
 * ======================================================================*/
const TILE_SPRITE_PAD = 0.14;     // حاشیه‌ی امنِ سایه و درخشش (نسبت به ضلع کاشی)
const TILE_SPRITE_MAX = 240;      // سقف تعداد اسپرایت‌ها (تخلیه‌ی FIFO)
const tileSpriteCache = new Map();
const tileHaloCache = new Map();
const tileOverlayCache = new Map();

// باطل‌سازی تمیزِ همه‌ی کش‌های رندر (resize، تغییر DPR، بارگذاری مرحله، فونت)
/* نسلِ کش: با هر پاک‌سازی یک پله بالا می‌رود تا بسته‌های اسپرایتِ روی خودِ
 * کاشی‌ها (tile._sprites) خودکار باطل شوند — بدون هیچ پیمایشی روی شبکه. */
let spriteGeneration = 0;

function clearSpriteCaches() {
  spriteGeneration++;
  glyphOffsetCache.clear();
  tileSpriteCache.clear();
  tileHaloCache.clear();
  tileOverlayCache.clear();
  clearTextSpriteCache();
  spriteFrameKey.key = '';
  spriteFrameKey.px = -1;
  spriteFrameKey.py = -1;
}

function cacheSet(map, key, value) {
  map.set(key, value);
  if (map.size > TILE_SPRITE_MAX) map.delete(map.keys().next().value);
  return value;
}

// بومِ خارج از صفحه با مبدأ در مرکز کاشی و مقیاس دقیقِ بیت‌مپ (مُهرِ ۱:۱)
function createTileSpriteCanvas(px, py, padPx, padPy) {
  const c = document.createElement('canvas');
  c.width = px + padPx * 2;
  c.height = py + padPy * 2;
  const g = c.getContext('2d');
  g.setTransform(renderScale.sx, 0, 0, renderScale.sy, padPx + px / 2, padPy + py / 2);
  return { canvas: c, g, w: c.width / renderScale.sx, h: c.height / renderScale.sy };
}

// هندسه‌ی مشترک کاشی (بدنه، رویه و لبه‌ی ضخامت) — دقیقاً بدون هیچ تغییر
function tileFaceGeometry(size) {
  const bevel = Math.max(1.6, size * 0.032);
  const radius = Math.max(8, size * 0.23);
  const x = -size / 2;
  const y = -size / 2;
  // رویه‌ی عاجی کمی بالاتر می‌نشیند تا لبِ ضخیمِ زرینِ تراش‌خورده‌ی زیرین دیده شود
  const rimTop = Math.max(1.2, size * 0.024);
  const rimBottom = Math.max(5, size * 0.05);   // لبِ زیرینِ ۵px (در اندازه‌ی معمول کاشی)
  const fx = x + bevel;
  const fy = y + rimTop;
  const fw = size - bevel * 2;
  const fh = size - rimTop - rimBottom;
  const fr = Math.max(6, radius - bevel);
  return { bevel, radius, x, y, rimTop, rimBottom, fx, fy, fw, fh, fr, faceCY: fy + fh / 2 };
}

// ۰. هاله‌ی گداخته‌ی طلای مذاب و فیروزه‌ی شوش برای اسلب‌های قفل‌شده‌ی واژه
//    (ضربه‌ی ۱ آبشار). بیرون از بدنه‌ی اسلب رسم می‌شود، پس رویه‌ی سنگی
//    دست‌نخورده می‌ماند و فقط نور اطراف اسلب عوض می‌شود.
//    واژه‌ی خزانه (kind === 'bonus') هاله‌ی گرم زمردی-طلایی / کهربایی-فیروزه‌ای
//    می‌گیرد تا از واژه‌ی هدف متمایز باشد.
function paintTileHalo(g, size, kind) {
  const haloR = size * 0.9;
  const halo = g.createRadialGradient(0, 0, size * 0.16, 0, 0, haloR);
  if (kind === 'bonus') {
    halo.addColorStop(0, 'rgba(255, 232, 133, 0.66)');   // طلای گرم #FFE885
    halo.addColorStop(0.38, 'rgba(52, 211, 153, 0.46)'); // زمردی #34D399
    halo.addColorStop(0.68, 'rgba(245, 158, 11, 0.30)'); // کهربایی #F59E0B
    halo.addColorStop(1, 'rgba(45, 212, 191, 0)');       // فیروزه‌ای محو #2DD4BF
  } else {
    halo.addColorStop(0, 'rgba(255, 232, 133, 0.58)');   // طلای مذاب #FFE885
    halo.addColorStop(0.5, 'rgba(28, 224, 208, 0.36)');  // فیروزه‌ی شوش #1CE0D0
    halo.addColorStop(1, 'rgba(28, 224, 208, 0)');
  }
  g.fillStyle = halo;
  g.beginPath();
  g.arc(0, 0, haloR, 0, Math.PI * 2);
  g.fill();
}

// بدنه‌ی ثابتِ کاشیِ مرمرِ عاجی با پایه‌ی زرین: همه‌ی گرادیان‌ها و سایه‌ها فقط
// هنگام ساخت اسپرایت کش می‌شوند. پالت یکپارچه‌ی عاجِ شاهانه و طلای آهنگری؛
// تنوع تُنالِ مجاز فقط برای آن است که شبکه یک دستِ سنگِ مرمرِ زنده خوانده شود.
function paintTileBase(g, size, flags) {
  const ctx = g;
  const ignite = flags.sel;      // ضربه‌ی ۲ — لبه‌های گداخته‌ی طلای مذاب
  const locked = flags.lock;     // ضربه‌ی ۱ — قفل واژه
  const isHinted = flags.hint;   // اسلبِ هدفِ راهنما
  const { radius, x, y, fx, fy, fw, fh, fr } = tileFaceGeometry(size);

  // ۱) پایه‌ی زرینِ تراش‌خورده: لبِ ضخیمِ طلای عتیقه/ماسه‌سنگ زیر رویه
  //    (linear-gradient(180deg, #C79238 0%, #8F5E19 100%)) + سایه‌ی محیطیِ نرم
  //    سایه با دو لایه‌ی نیمه‌شفافِ گردگوشه ساخته می‌شود (بدون بلور گران).
  ctx.save();
  ctx.fillStyle = 'rgba(18, 10, 2, 0.15)';
  drawRoundedRect(ctx, x - size * 0.02, y + size * 0.06, size + size * 0.04, size + size * 0.02, radius + size * 0.02);
  ctx.fill();
  ctx.fillStyle = 'rgba(18, 10, 2, 0.2)';
  drawRoundedRect(ctx, x, y + size * 0.038, size, size, radius);
  ctx.fill();
  const baseGrad = ctx.createLinearGradient(0, y, 0, y + size);
  baseGrad.addColorStop(0, '#C79238');
  baseGrad.addColorStop(1, '#8F5E19');
  ctx.fillStyle = baseGrad;
  drawRoundedRect(ctx, x, y, size, size, radius);
  ctx.fill();
  ctx.restore();

  // ۲) پخِ مجسمه‌سازی‌شده‌ی پایه: ذوزنقه‌ی بالا/چپ نورِ لبه‌ی تراش‌خورده می‌گیرد
  //    و ذوزنقه‌ی پایین/راست در سایه‌ی گرمِ طلای عتیقه می‌ماند تا لبِ زیرین برجسته شود
  ctx.save();
  drawRoundedRect(ctx, x, y, size, size, radius);
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + size, y);
  ctx.lineTo(fx + fw, fy);
  ctx.lineTo(fx, fy);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 248, 214, 0.26)';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(fx, fy);
  ctx.lineTo(fx, fy + fh);
  ctx.lineTo(x, y + size);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(122, 78, 16, 0.34)';
  ctx.beginPath();
  ctx.moveTo(x, y + size);
  ctx.lineTo(x + size, y + size);
  ctx.lineTo(fx + fw, fy + fh);
  ctx.lineTo(fx, fy + fh);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(122, 78, 16, 0.20)';
  ctx.beginPath();
  ctx.moveTo(x + size, y);
  ctx.lineTo(fx + fw, fy);
  ctx.lineTo(fx + fw, fy + fh);
  ctx.lineTo(x + size, y + size);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // ۳) رویه‌ی مرمرِ عاجیِ شاهانه: #FFFDF8 در بالا ← #F5E8CF در مرکز ← #E3CFA8 در پایه؛
  //    واژه‌ی قفل‌شده/در حال شکستن ⇒ رویه‌ی زرینِ درخشان #FFE885 ← #F5B427
  //    (هم‌خانواده‌ی کاشی‌های حل‌شده‌ی لوح هدف)
  const isGoldFace = !!(locked || ignite);
  const grad = ctx.createLinearGradient(0, fy, 0, fy + fh);
  if (isGoldFace) {
    grad.addColorStop(0, '#FFE885');
    grad.addColorStop(1, '#F5B427');
  } else {
    grad.addColorStop(0, '#FFFDF8');
    grad.addColorStop(0.5, '#F5E8CF');
    grad.addColorStop(1, '#E3CFA8');
  }
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, fx, fy, fw, fh, fr);
  ctx.fill();

  // ۴) تنوع تُنال ۴٪ + دانه‌ی ریز سنگ + ساتنِ مات (نه براقِ شیشه‌ای)
  ctx.save();
  drawRoundedRect(ctx, fx, fy, fw, fh, fr);
  ctx.clip();

  // تنوع تُنالِ بسیار ظریف تا شبکه یکپارچه بماند و شطرنجی نشود
  if (flags.alt && !isGoldFace) {
    ctx.fillStyle = 'rgba(214, 178, 110, 0.045)';
    ctx.fillRect(fx, fy, fw, fh);
  }

  // رگه‌های مرمر (الگوی قطعی و کش‌شده)؛ فازِ الگو از کدِ حرف می‌آید تا هر
  // حرف بافتِ مرمرِ خودش را بگیرد و شبکه از یکنواختیِ مصنوعی نجات یابد
  const grain = getMarbleGrainPattern();
  if (grain) {
    const code = flags.code || 0;
    const phaseX = (code * 53) % MARBLE_GRAIN_SIZE;
    const phaseY = (code * 29) % MARBLE_GRAIN_SIZE;
    ctx.save();
    ctx.translate(phaseX, phaseY);
    ctx.globalAlpha = isGoldFace ? 0.35 : 1;
    ctx.fillStyle = grain;
    ctx.fillRect(fx - phaseX, fy - phaseY, fw, fh);
    ctx.restore();
  }

  // برقِ ساتنِ بالای رویه، برقِ موربِ مرمر و سایه‌ی گرمِ لبه‌ی پایین
  const satin = ctx.createLinearGradient(0, fy, 0, fy + fh * 0.55);
  satin.addColorStop(0, isGoldFace ? 'rgba(255, 255, 255, 0.26)' : 'rgba(255, 255, 255, 0.42)');
  satin.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = satin;
  ctx.fillRect(fx, fy, fw, fh * 0.55);

  const sheen = ctx.createLinearGradient(fx, fy, fx + fw * 0.9, fy + fh);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
  sheen.addColorStop(0.34, isGoldFace ? 'rgba(255, 255, 255, 0.10)' : 'rgba(255, 255, 255, 0.22)');
  sheen.addColorStop(0.52, 'rgba(255, 255, 255, 0.04)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(fx, fy, fw, fh);

  const depth = ctx.createLinearGradient(0, fy + fh * 0.6, 0, fy + fh);
  depth.addColorStop(0, 'rgba(146, 110, 55, 0)');
  depth.addColorStop(1, isGoldFace ? 'rgba(160, 100, 10, 0.16)' : 'rgba(146, 110, 55, 0.13)');
  ctx.fillStyle = depth;
  ctx.fillRect(fx, fy + fh * 0.6, fw, fh * 0.4);

  // کاشیِ در حال لغزش: رویه کمی روشن‌تر می‌شود (هاله‌ی فیروزه-طلایی در گام ۷)
  if (flags.slide && !isGoldFace) {
    const bright = ctx.createLinearGradient(0, fy, 0, fy + fh);
    bright.addColorStop(0, 'rgba(255, 255, 255, 0.30)');
    bright.addColorStop(1, 'rgba(255, 255, 255, 0.12)');
    ctx.fillStyle = bright;
    ctx.fillRect(fx, fy, fw, fh);
  }
  ctx.restore();

  // ۵) پخِ داخلیِ رویه: برقِ عاجیِ ۱.۵px روی لبه‌ی بالایی (just inside the gold
  //    hairline) + نورِ نرمِ چپ و سایه‌ی گرمِ پایین/راست
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(fx + fr, fy + 2.25);
  ctx.lineTo(fx + fw - fr, fy + 2.25);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.beginPath();
  ctx.moveTo(fx + 2.25, fy + fr);
  ctx.lineTo(fx + 2.25, fy + fh - fr);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(146, 110, 55, 0.32)';
  ctx.beginPath();
  ctx.moveTo(fx + fr, fy + fh - 2.25);
  ctx.lineTo(fx + fw - fr, fy + fh - 2.25);
  ctx.moveTo(fx + fw - 2.25, fy + fr);
  ctx.lineTo(fx + fw - 2.25, fy + fh - fr);
  ctx.stroke();

  // ۶) قاب موییِ طلای آهنگری پیرامون رویه (1.5px #DFAC44) + خطِ بیرونیِ پایه
  ctx.strokeStyle = '#DFAC44';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, fx, fy, fw, fh, fr);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(143, 94, 25, 0.55)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, x + 0.5, y + 0.5, size - 1, size - 1, Math.max(4, radius - 0.5));
  ctx.stroke();

  // ۷) وضعیت‌ها: لغزش ⇒ هاله‌ی فیروزه-طلایی؛ قفل/شکستن واژه ⇒ رویه‌ی زرین و
  //    لبه‌های گداخته؛ راهنما ⇒ قاب رونیک فیروزه‌ای-طلایی
  if (flags.slide && !locked && !ignite && !isHinted) {
    const rimW = Math.max(2.2, size * 0.045);
    ctx.strokeStyle = 'rgba(28, 224, 208, 0.85)';   // فیروزه‌ی شوش #1CE0D0
    ctx.lineWidth = rimW;
    drawRoundedRect(ctx, fx, fy, fw, fh, fr);
    ctx.stroke();

    const innerW = Math.max(1.2, size * 0.022);
    ctx.strokeStyle = 'rgba(255, 213, 79, 0.90)';   // طلای چکش‌خورده #FFD54F
    ctx.lineWidth = innerW;
    drawRoundedRect(ctx, fx + rimW, fy + rimW, fw - rimW * 2, fh - rimW * 2, Math.max(3, fr - rimW));
    ctx.stroke();
  }

  if (locked || ignite) {
    const rimW = Math.max(2.4, size * 0.048);
    ctx.strokeStyle = ignite ? 'rgba(28, 224, 208, 0.95)' : 'rgba(28, 224, 208, 0.72)';
    ctx.lineWidth = rimW;
    drawRoundedRect(ctx, fx, fy, fw, fh, fr);
    ctx.stroke();

    const innerW = Math.max(1.2, size * 0.022);
    ctx.strokeStyle = ignite ? 'rgba(255, 213, 79, 0.96)' : 'rgba(255, 213, 79, 0.78)';
    ctx.lineWidth = innerW;
    drawRoundedRect(ctx, fx + rimW, fy + rimW, fw - rimW * 2, fh - rimW * 2, Math.max(3, fr - rimW));
    ctx.stroke();
  }

  if (isHinted) {
    const rimW = Math.max(2.2, size * 0.045);
    ctx.strokeStyle = 'rgba(28, 224, 208, 0.92)';   // فیروزه‌ی شوش #1CE0D0
    ctx.lineWidth = rimW;
    drawRoundedRect(ctx, fx, fy, fw, fh, fr);
    ctx.stroke();

    const innerW = Math.max(1, size * 0.02);
    ctx.strokeStyle = 'rgba(255, 213, 79, 0.95)';    // طلای چکش‌خورده #FFD54F
    ctx.lineWidth = innerW;
    drawRoundedRect(ctx, fx + rimW, fy + rimW, fw - rimW * 2, fh - rimW * 2, Math.max(3, fr - rimW));
    ctx.stroke();

    // نشانه‌های رونیکِ چهار گوشه
    const rune = Math.max(1.8, size * 0.036);
    const inset = rimW + innerW + rune * 0.9;
    ctx.fillStyle = 'rgba(255, 213, 79, 0.95)';
    [[fx + inset, fy + inset], [fx + fw - inset, fy + inset],
     [fx + inset, fy + fh - inset], [fx + fw - inset, fy + fh - inset]].forEach(([rx, ry]) => {
      ctx.beginPath();
      ctx.moveTo(rx, ry - rune);
      ctx.lineTo(rx + rune, ry);
      ctx.lineTo(rx, ry + rune);
      ctx.lineTo(rx - rune, ry);
      ctx.closePath();
      ctx.fill();
    });
  }
}
// اسپرایتِ جداگانه که با globalAlpha مُهر می‌شود (بدون مسیر در هر فریم).
// آلفاهای نسبی (۰.۱۶/۰.۸۵ و ۰.۴۲/۰.۹۵) داخل اسپرایت پخته شده‌اند.
function paintTileOverlay(g, size, kind) {
  const { fx, fy, fw, fh, fr } = tileFaceGeometry(size);

  // درخشش گرم زمردی-طلایی واژه‌ی خزانه: شست‌وشوی زمردی-کهربایی + قاب زمردی
  // و طلای درونی + نوار درخشش مورب. یک‌بار پخته می‌شود و هر فریم فقط با
  // globalAlpha مُهر می‌خورد (بدون گرادیان در حلقه‌ی فریم).
  if (kind === 'bonus') {
    const wash = g.createLinearGradient(0, fy, 0, fy + fh);
    wash.addColorStop(0, 'rgba(255, 232, 133, 0.34)');
    wash.addColorStop(0.55, 'rgba(52, 211, 153, 0.28)');
    wash.addColorStop(1, 'rgba(245, 158, 11, 0.30)');
    g.fillStyle = wash;
    drawRoundedRect(g, fx, fy, fw, fh, fr);
    g.fill();

    const rimW = Math.max(2.2, size * 0.052);
    g.strokeStyle = 'rgba(52, 211, 153, 0.98)';
    g.lineWidth = rimW;
    drawRoundedRect(g, fx, fy, fw, fh, fr);
    g.stroke();

    const innerW = Math.max(1.2, size * 0.024);
    g.strokeStyle = 'rgba(255, 213, 79, 0.98)';
    g.lineWidth = innerW;
    drawRoundedRect(g, fx + rimW, fy + rimW, fw - rimW * 2, fh - rimW * 2, Math.max(3, fr - rimW));
    g.stroke();

    g.save();
    drawRoundedRect(g, fx, fy, fw, fh, fr);
    g.clip();
    const sheen = g.createLinearGradient(fx, fy + fh, fx + fw, fy);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.42, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.5, 'rgba(255, 250, 220, 0.34)');
    sheen.addColorStop(0.58, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = sheen;
    g.fillRect(fx, fy, fw, fh);
    g.restore();
    return;
  }

  const strong = kind !== 'pulse';

  // شست‌وشوی زرینِ درخشان روی رویه: #FFE885 ← #F5B427 (رویه‌ی واژه‌ی یافته)
  const wash = g.createLinearGradient(0, fy, 0, fy + fh);
  wash.addColorStop(0, strong ? 'rgba(255, 232, 133, 0.42)' : 'rgba(255, 232, 133, 0.17)');
  wash.addColorStop(1, strong ? 'rgba(245, 180, 39, 0.42)' : 'rgba(245, 180, 39, 0.17)');
  g.fillStyle = wash;
  drawRoundedRect(g, fx, fy, fw, fh, fr);
  g.fill();

  // لبه‌های گداخته: فیروزه‌ی شوش بیرونی + طلای چکش‌خورده درونی
  const rimW = Math.max(2, size * 0.05);
  g.strokeStyle = strong ? 'rgba(28, 224, 208, 1)' : 'rgba(28, 224, 208, 0.78)';
  g.lineWidth = rimW;
  g.stroke();

  const innerW = Math.max(1.2, size * 0.024);
  g.strokeStyle = strong ? 'rgba(255, 213, 79, 1)' : 'rgba(255, 213, 79, 0.9)';
  g.lineWidth = innerW;
  drawRoundedRect(g, fx + rimW, fy + rimW, fw - rimW * 2, fh - rimW * 2, Math.max(3, fr - rimW));
  g.stroke();
}

// ۵. حرف فارسیِ «لاجوردِ نشانده در مرمر»: پرکردنِ لاجوردیِ سلطنتی #0B1C48 با
//    برقِ عاجیِ ۱px در لبه‌ی پایینی تا حرف حکاکی‌شده و درونِ سنگ خوانده شود
function paintTileGlyph(g, letter, size, bright) {
  const { fw, fh, faceCY } = tileFaceGeometry(size);
  const fontSize = Math.max(10, Math.round(Math.min(fw, fh) * 0.60));
  g.font = `900 ${fontSize}px 'Vazirmatn', sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  const off = getGlyphOffset(letter, fontSize);
  const gx = off.x;
  const gy = faceCY + off.y;

  // ۱) برقِ عاجیِ پخِ پایینی: همان حرف، ۱px پایین‌تر، تا لبه‌ی زیرینِ حکاکی بدرخشد
  g.fillStyle = 'rgba(255, 255, 255, 0.85)';
  g.fillText(letter, gx, gy + 1);

  // ۲) پرکردنِ لاجوردیِ خالص و فوق‌العاده تیز روی جعبه‌ی جوهر حرف
  g.fillStyle = '#0B1C48';
  g.fillText(letter, gx, gy);

  // کاشیِ در حال لغزش: هاله‌ی گرمِ طلاییِ ملایم پیرامون حرف (رنگِ حرف همان لاجورد می‌ماند)
  if (bright) {
    // هاله‌ی لایه‌ایِ نیمه‌شفاف به‌جای بلور (سریع روی GPU موبایل)
    g.save();
    g.fillStyle = 'rgba(255, 213, 79, 0.22)';
    g.fillText(letter, gx - size * 0.014, gy + size * 0.012);
    g.fillText(letter, gx + size * 0.014, gy - size * 0.012);
    g.fillStyle = 'rgba(255, 213, 79, 0.16)';
    g.fillText(letter, gx, gy + size * 0.022);
    g.restore();
  }
}

/* ── Daily Challenge ONLY: Moonlit Porcelain-Ivory & Royal Gold keypad ────
 * Same sprite pipeline as the campaign marble tiles (painted once, stamped
 * per frame); only the painters differ, so campaign pixels are untouched.
 * Canvas shadows ignore the transform ⇒ every blur/offset is × renderScale.
 * ======================================================================*/
let keypadSkin = false;   // refreshed by renderBoard before any sprite is built

const KEY_AMBER_RGB = '246, 204, 102';     // warm royal gold — live / pressed key
const KEY_EMERALD_RGB = '16, 185, 129';    // #10b981 — accepted jewel sparkle accent
const KEY_SHARD_COLORS = ['#fffdf6', '#f7ebd2', '#e3cca0', '#d4a039', '#ffe28a', '#34d399'];

function isDailyKeypad() {
  return typeof isDailyGoldenActive === 'function' && isDailyGoldenActive();
}

// The porcelain jewel cap is inset slightly inside its velvet socket; layout
// and pointer math stay exactly what getBoardLayout() says. `pressed` pushes
// the face down ~3px cleanly, compressing the carved bronze-gold bottom lip.
function keypadGeometry(size, pressed) {
  const inset = Math.max(1.2, size * 0.024);
  const w = size - inset * 2;
  const h = size - inset * 2;
  const skirt = Math.max(4, Math.min(5, size * 0.082));
  const travel = pressed ? Math.max(2.5, skirt * 0.65) : 0;
  const x = -size / 2 + inset;
  const y = -size / 2 + inset;
  const radius = Math.max(9, Math.min(15, size * 0.21));
  const fy = y + travel;
  const fh = h - skirt;
  return { w, h, skirt, travel, x, y, radius, fy, fh, faceCY: fy + fh / 2 };
}

// Recessed midnight-sapphire velvet pocket behind each porcelain keycap.
function paintKeySocket(g, size) {
  const out = Math.max(1, size * 0.022);
  const x = -size / 2 - out;
  const w = size + out * 2;
  const r = Math.max(9, Math.min(15, size * 0.21)) + out;

  // warm antique-gold whisper catch-light on the lower lip of the velvet pocket
  g.fillStyle = 'rgba(240, 196, 95, 0.20)';
  drawRoundedRect(g, x, x + 1.1, w, w, r);
  g.fill();
  // deep recessed upper shadow lip
  g.fillStyle = 'rgba(0, 0, 0, 0.78)';
  drawRoundedRect(g, x, x - 0.8, w, w, r);
  g.fill();
  g.fillStyle = '#050c1d';
  drawRoundedRect(g, x, x, w, w, r);
  g.fill();
}

function paintKeypadHalo(g, size) {
  const haloR = size * 0.92;
  const halo = g.createRadialGradient(0, 0, size * 0.2, 0, 0, haloR);
  halo.addColorStop(0, `rgba(${KEY_AMBER_RGB}, 0.62)`);
  halo.addColorStop(0.55, `rgba(${KEY_EMERALD_RGB}, 0.26)`);
  halo.addColorStop(1, 'rgba(246, 204, 102, 0)');
  g.fillStyle = halo;
  g.beginPath();
  g.arc(0, 0, haloR, 0, Math.PI * 2);
  g.fill();
}

function paintKeypadBase(g, size, flags) {
  const accepted = !!(flags.lock || flags.sel);
  const active = !accepted && !!(flags.slide || flags.hint);
  const { w, h, skirt, x, y, radius, fy, fh } = keypadGeometry(size, active);
  const floor = y + h;

  // 1) Grounded contact shadow + authentic 3D carved bronze-gold bottom lip
  g.save();
  g.fillStyle = 'rgba(0, 0, 0, 0.24)';
  drawRoundedRect(g, x - size * 0.018, fy + size * 0.042, w + size * 0.036, floor - fy + size * 0.024, radius + size * 0.018);
  g.fill();
  g.fillStyle = 'rgba(0, 0, 0, 0.34)';
  drawRoundedRect(g, x, fy + size * 0.022, w, floor - fy + 0.5, radius);
  g.fill();

  const side = g.createLinearGradient(0, floor - skirt * 2.2, 0, floor);
  if (accepted) {
    side.addColorStop(0, '#c89122');
    side.addColorStop(0.55, '#8f5d0e');
    side.addColorStop(1, '#5c3906');
  } else {
    side.addColorStop(0, '#bf8b29');
    side.addColorStop(0.55, '#9a6918');
    side.addColorStop(1, '#68430b');
  }
  g.fillStyle = side;
  drawRoundedRect(g, x, fy, w, floor - fy, radius);
  g.fill();
  g.restore();

  // subtle metallic bevel sheen across the carved bottom lip
  g.save();
  drawRoundedRect(g, x, fy, w, floor - fy, radius);
  g.clip();
  const lipHighlight = g.createLinearGradient(x, 0, x + w, 0);
  lipHighlight.addColorStop(0, 'rgba(255, 240, 186, 0.22)');
  lipHighlight.addColorStop(0.18, 'rgba(255, 240, 186, 0.06)');
  lipHighlight.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  lipHighlight.addColorStop(0.82, 'rgba(255, 240, 186, 0.06)');
  lipHighlight.addColorStop(1, 'rgba(255, 240, 186, 0.20)');
  g.fillStyle = lipHighlight;
  g.fillRect(x, fy + fh - 2, w, floor - (fy + fh) + 2);
  g.restore();

  // 2) Tile Face:
  //    Default  -> Moonlit Porcelain-Ivory (#fffdf6 -> #f7ebd2 -> #e3cca0)
  //    Active   -> Gleaming Royal Molten Gold (#fff7cf -> #f8ce60 -> #d49422)
  //    Accepted -> Burnished Imperial Gold (#fff3b4 -> #f4c145 -> #c48418)
  const cap = g.createLinearGradient(0, fy, 0, fy + fh);
  if (accepted) {
    cap.addColorStop(0, '#fff3b4');
    cap.addColorStop(0.52, '#f4c145');
    cap.addColorStop(1, '#c48418');
  } else if (active) {
    cap.addColorStop(0, '#fff8d4');
    cap.addColorStop(0.52, '#f8cf64');
    cap.addColorStop(1, '#d79825');
  } else {
    cap.addColorStop(0, '#fffdf6');
    cap.addColorStop(0.52, '#f7ebd2');
    cap.addColorStop(1, '#e3cca0');
  }
  g.fillStyle = cap;
  drawRoundedRect(g, x, fy, w, fh, radius);
  g.fill();

  g.save();
  drawRoundedRect(g, x, fy, w, fh, radius);
  g.clip();

  // soft moonlit porcelain satin dome + delicate upper-left corner sheen
  const dome = g.createRadialGradient(0, fy + fh * 0.14, size * 0.04, 0, fy + fh * 0.14, w * 0.78);
  dome.addColorStop(0, accepted || active ? 'rgba(255, 255, 240, 0.56)' : 'rgba(255, 255, 255, 0.72)');
  dome.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = dome;
  g.fillRect(x, fy, w, fh);

  const cornerSheen = g.createLinearGradient(x, fy, x + w * 0.75, fy + fh * 0.75);
  cornerSheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  cornerSheen.addColorStop(0.38, 'rgba(255, 255, 255, 0.08)');
  cornerSheen.addColorStop(0.56, 'rgba(255, 255, 255, 0)');
  cornerSheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = cornerSheen;
  g.fillRect(x, fy, w, fh);

  // warm lower curve shading (inset 0 -2px 3px rgba(154,104,22,0.32))
  const foot = g.createLinearGradient(0, fy + fh * 0.70, 0, fy + fh);
  foot.addColorStop(0, 'rgba(154, 104, 22, 0)');
  foot.addColorStop(1, accepted ? 'rgba(120, 68, 8, 0.30)' : 'rgba(154, 104, 22, 0.32)');
  g.fillStyle = foot;
  g.fillRect(x, fy + fh * 0.70, w, fh * 0.30);

  g.restore();

  // 3) Inner pearl specular top edge (inset 0 2px 1px rgba(255,255,255,0.95))
  g.lineCap = 'round';
  g.lineWidth = 1.6;
  g.strokeStyle = 'rgba(255, 255, 255, 0.94)';
  g.beginPath();
  g.moveTo(x + radius * 0.65, fy + 2);
  g.lineTo(x + w - radius * 0.65, fy + 2);
  g.stroke();

  // subtle inner chamfer frame for porcelain jewel depth
  const c = Math.max(2.6, size * 0.056);
  const facet = g.createLinearGradient(0, fy + c, 0, fy + fh - c);
  facet.addColorStop(0, 'rgba(255, 255, 255, 0.52)');
  facet.addColorStop(0.5, 'rgba(212, 160, 57, 0.10)');
  facet.addColorStop(1, 'rgba(154, 104, 22, 0.28)');
  g.lineWidth = 0.9;
  g.strokeStyle = facet;
  drawRoundedRect(g, x + c, fy + c, w - c * 2, fh - c * 2, Math.max(5, radius - c));
  g.stroke();

  // 4) Crisp antique-gold metallic border (1.5px solid #d4a039)
  const rim = g.createLinearGradient(0, fy, 0, fy + fh);
  if (active) {
    rim.addColorStop(0, '#fff5cc');
    rim.addColorStop(0.5, '#f2c14e');
    rim.addColorStop(1, '#b87f1c');
  } else {
    rim.addColorStop(0, '#ecc566');
    rim.addColorStop(0.5, '#d4a039');
    rim.addColorStop(1, '#b37d1e');
  }
  g.lineWidth = 1.5;
  g.strokeStyle = rim;
  drawRoundedRect(g, x + 0.75, fy + 0.75, w - 1.5, fh - 1.5, radius - 0.75);
  g.stroke();

  // 5) Accepted word tile: crisp emerald-gold jewel radiance
  if (accepted) {
    g.save();
    g.strokeStyle = `rgba(${KEY_EMERALD_RGB}, 0.22)`;
    g.lineWidth = Math.max(5, size * 0.085);
    drawRoundedRect(g, x + 1, fy + 1, w - 2, fh - 2, radius - 1);
    g.stroke();
    g.strokeStyle = `rgba(${KEY_EMERALD_RGB}, 0.45)`;
    g.lineWidth = Math.max(2.6, size * 0.048);
    drawRoundedRect(g, x + 1, fy + 1, w - 2, fh - 2, radius - 1);
    g.stroke();
    g.strokeStyle = '#34d399';
    g.lineWidth = Math.max(1.5, size * 0.028);
    drawRoundedRect(g, x + 1, fy + 1, w - 2, fh - 2, radius - 1);
    g.stroke();
    g.restore();

    g.strokeStyle = '#fff0b2';
    g.lineWidth = Math.max(1.2, size * 0.022);
    drawRoundedRect(g, x + c, fy + c, w - c * 2, fh - c * 2, Math.max(5, radius - c));
    g.stroke();
  }
}

// 'pulse' = a new letter seating; 'flash'/'bonus' = accepted-digit gold/emerald sparkle
function paintKeypadOverlay(g, size, kind) {
  const { w, x, fy, fh, radius } = keypadGeometry(size, false);

  if (kind === 'pulse') {
    g.save();
    g.strokeStyle = `rgba(${KEY_AMBER_RGB}, 0.24)`;
    g.lineWidth = Math.max(5, size * 0.075);
    drawRoundedRect(g, x + 1.5, fy + 1.5, w - 3, fh - 3, radius - 1.5);
    g.stroke();
    g.strokeStyle = 'rgba(255, 232, 160, 0.92)';
    g.lineWidth = Math.max(1.6, size * 0.028);
    drawRoundedRect(g, x + 1.5, fy + 1.5, w - 3, fh - 3, radius - 1.5);
    g.stroke();
    g.restore();
    return;
  }

  g.fillStyle = 'rgba(255, 236, 158, 0.34)';
  drawRoundedRect(g, x, fy, w, fh, radius);
  g.fill();

  g.save();
  g.strokeStyle = 'rgba(52, 211, 153, 0.24)';
  g.lineWidth = Math.max(6, size * 0.095);
  drawRoundedRect(g, x + 1, fy + 1, w - 2, fh - 2, radius - 1);
  g.stroke();
  g.strokeStyle = 'rgba(255, 224, 130, 0.55)';
  g.lineWidth = Math.max(3.6, size * 0.056);
  drawRoundedRect(g, x + 1, fy + 1, w - 2, fh - 2, radius - 1);
  g.stroke();
  g.strokeStyle = '#fff0b2';
  g.lineWidth = Math.max(1.8, size * 0.038);
  drawRoundedRect(g, x + 1, fy + 1, w - 2, fh - 2, radius - 1);
  g.stroke();
  g.restore();

  const inner = Math.max(3.4, size * 0.068);
  g.strokeStyle = '#34d399';
  g.lineWidth = Math.max(1.2, size * 0.022);
  drawRoundedRect(g, x + inner, fy + inner, w - inner * 2, fh - inner * 2, Math.max(4, radius - inner));
  g.stroke();
}

// Deep royal lapis-navy engraved ink with carved pearl highlight.
// mode: 0 idle porcelain-ivory · 1 pressed/live molten-gold · 2 accepted gold
function paintKeypadGlyph(g, letter, size, mode) {
  const accepted = mode === 2;
  const { fh, faceCY } = keypadGeometry(size, mode === 1);
  const fontSize = Math.max(10, Math.round(fh * 0.63));
  g.font = `900 ${fontSize}px 'Vazirmatn', sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const off = getGlyphOffset(letter, fontSize);
  const gx = off.x;
  const gy = faceCY + off.y;

  // carved pearl highlight (text-shadow: 0 1px 0 rgba(255,255,255,0.85))
  g.fillStyle = accepted ? 'rgba(255, 248, 214, 0.80)' : 'rgba(255, 255, 255, 0.85)';
  g.fillText(letter, gx, gy + 1);

  // crisp deep royal lapis-navy ink (#0f214a); espresso-navy on accepted gold
  g.fillStyle = accepted ? '#241100' : '#0f214a';
  g.fillText(letter, gx, gy);
}

// A held key sinks on touch-down, before any axis lock: the demand loop is
// asleep then, so wake it. The frame runs after ui-input.js updates state.drag.
function wakeKeypadPress() {
  if (isDailyKeypad()) wakeBoardLoop();
}
['mousedown', 'touchstart'].forEach(type =>
  canvas.addEventListener(type, wakeKeypadPress, { passive: true }));
['mouseup', 'touchend', 'touchcancel'].forEach(type =>
  window.addEventListener(type, wakeKeypadPress, { passive: true }));

/* ── ساخت و بازیابی اسپرایت‌ها ─────────────────────────────────────────*/
/* کلید رشته‌ایِ اسپرایت در یک فریم برای همه‌ی کاشی‌ها یکی است (px/py/scale
 * مشترک‌اند)؛ پس یک‌بار ساخته و در فریم‌های بعد بی‌درنگ برگردانده می‌شود.
 * پیش‌تر هر کاشی در هر فریم سه رشته‌ی تازه + دو toFixed می‌ساخت. */
const spriteFrameKey = { key: '', px: -1, py: -1, sx: 0, sy: 0 };

function tileSpriteKey(px, py) {
  const sx = renderScale.sx;
  const sy = renderScale.sy;
  if (spriteFrameKey.px === px && spriteFrameKey.py === py &&
      spriteFrameKey.sx === sx && spriteFrameKey.sy === sy) {
    return spriteFrameKey.key;
  }
  spriteFrameKey.px = px;
  spriteFrameKey.py = py;
  spriteFrameKey.sx = sx;
  spriteFrameKey.sy = sy;
  spriteFrameKey.key = `${px}x${py}|${sx.toFixed(4)}|${sy.toFixed(4)}`;
  return spriteFrameKey.key;
}

function getTileHaloSprite(key, px, py, size, kind) {
  const bonus = kind === 'bonus';
  const cacheKey = bonus ? `${key}|bonus` : key;
  let sprite = tileHaloCache.get(cacheKey);
  if (sprite) return sprite;
  sprite = createTileSpriteCanvas(px, py, Math.ceil(px * 0.42), Math.ceil(py * 0.42));
  if (keypadSkin) paintKeypadHalo(sprite.g, size);
  else paintTileHalo(sprite.g, size, bonus ? 'bonus' : '');
  return cacheSet(tileHaloCache, cacheKey, sprite);
}

function getTileSprite(key, px, py, size, letter, flags) {
  const fullKey = `${key}|${letter}|${flags.alt ? 1 : 0}${flags.sel ? 1 : 0}${flags.lock ? 1 : 0}${flags.hint ? 1 : 0}${flags.slide ? 1 : 0}`;
  let sprite = tileSpriteCache.get(fullKey);
  if (sprite) return sprite;
  sprite = createTileSpriteCanvas(px, py, Math.ceil(px * TILE_SPRITE_PAD), Math.ceil(py * TILE_SPRITE_PAD));
  (keypadSkin ? paintKeypadBase : paintTileBase)(sprite.g, size, flags);
  return cacheSet(tileSpriteCache, fullKey, sprite);
}

function getTileGlyphSprite(key, px, py, size, letter, bright) {
  // campaign passes a boolean (0/1); the daily keypad passes a mode (0/1/2)
  const fullKey = `g|${key}|${letter}|${Number(bright)}`;
  let sprite = tileSpriteCache.get(fullKey);
  if (sprite) return sprite;
  sprite = createTileSpriteCanvas(px, py, Math.ceil(px * TILE_SPRITE_PAD), Math.ceil(py * TILE_SPRITE_PAD));
  if (keypadSkin) paintKeypadGlyph(sprite.g, letter, size, Number(bright));
  else paintTileGlyph(sprite.g, letter, size, !!bright);
  return cacheSet(tileSpriteCache, fullKey, sprite);
}

function getTileOverlaySprite(key, px, py, size, kind) {
  const fullKey = `o|${kind}|${key}`;
  let sprite = tileOverlayCache.get(fullKey);
  if (sprite) return sprite;
  sprite = createTileSpriteCanvas(px, py, Math.ceil(px * TILE_SPRITE_PAD), Math.ceil(py * TILE_SPRITE_PAD));
  (keypadSkin ? paintKeypadOverlay : paintTileOverlay)(sprite.g, size, kind);
  return cacheSet(tileOverlayCache, fullKey, sprite);
}

function getKeySocketSprite(key, px, py, size) {
  const fullKey = `socket|${key}`;
  let sprite = tileOverlayCache.get(fullKey);
  if (sprite) return sprite;
  sprite = createTileSpriteCanvas(px, py, Math.ceil(px * TILE_SPRITE_PAD), Math.ceil(py * TILE_SPRITE_PAD));
  paintKeySocket(sprite.g, size);
  return cacheSet(tileOverlayCache, fullKey, sprite);
}

// Daily only: one fixed well per grid cell, painted behind the sliding keys
function drawKeySockets(L) {
  const { sx, sy } = renderScale;
  const px = Math.max(2, Math.round(L.tile * sx));
  const py = Math.max(2, Math.round(L.tile * sy));
  const sprite = getKeySocketSprite(tileSpriteKey(px, py), px, py, px / sx);
  for (let r = 0; r < L.rows; r++) {
    for (let c = 0; c < L.cols; c++) {
      stampSprite(sprite, L.x + c * L.pitch + L.tile / 2, L.y + r * L.pitch + L.tile / 2, 1);
    }
  }
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
}

// مُهر یک اسپرایت حول مرکز (cx, cy) با transform صریح: بدون save/restore و
// هم‌تراز با شبکه‌ی پیکسل، تا drawImage دقیقاً ۱:۱ و بدون تاری انجام شود.
// keepFloat=true (حین انیمیشن: yOffset/scale/alpha/لغزش) گرد کردن را رد می‌کند
// تا مختصات اعشاری حفظ شوند و حرکت پله‌پله (stair-step) نشود.
function stampSprite(sprite, cx, cy, scale, scaleY, keepFloat) {
  const sY = (typeof scaleY === 'number' && scaleY > 0) ? scaleY : scale;
  const { sx, sy } = renderScale;
  const w = sprite.w * scale;
  const h = sprite.h * sY;
  let dx = cx - w / 2;
  let dy = cy - h / 2;
  if (!keepFloat && scale === 1 && sY === 1) {
    dx = Math.round(dx * sx) / sx;
    dy = Math.round(dy * sy) / sy;
  }
  ctx.setTransform(sx * scale, 0, 0, sy * sY, dx * sx, dy * sy);
  ctx.drawImage(sprite.canvas, 0, 0, sprite.w, sprite.h);
}

// رسم یک کاشیِ سه‌بعدیِ «مرمرِ عاجیِ شاهانه با پایه‌ی زرین» و حروفِ لاجوردیِ نشانده
// drawX/drawY گوشه‌ی بالا-چپ خود کاشی است و size اندازه‌ی دقیق آن؛
// بدنه، رویه و لبِ ضخیمِ زرین همگی کاملاً داخل همین اندازه می‌مانند
// تا تقارن چهارطرفه‌ی تخته دست‌نخورده بماند. کل اسلب از اسپرایت‌های کش‌شده
// مُهر می‌شود: هاله ← بدنه ← روکش‌های متحرک ← حرف.
const tileFlags = { alt: false, sel: false, lock: false, hint: false, slide: false, code: 0 };

/* ── بسته‌ی اسپرایت هر کاشی (کش روی خودِ کاشی) ───────────────────────────
 * تا وقتی حرف/پرچم‌ها/اندازه عوض نشده‌اند، ارجاع مستقیم به اسپرایت‌ها نگه
 * داشته می‌شود؛ پس در حالت پایدار (کشیدن نوار، فرود، آبشار) هیچ کلید رشته‌ای
 * و هیچ lookup روی Map ساخته نمی‌شود.
 * ======================================================================*/
function tileSpriteBundle(tile, px, py, paintSize, flagBits, bright) {
  const letter = tile.letter || '';
  const cached = tile._sprites;
  if (cached && cached.gen === spriteGeneration && cached.px === px && cached.py === py &&
      cached.flags === flagBits && cached.letter === letter && cached.bright === bright) {
    return cached;
  }
  const key = tileSpriteKey(px, py);
  const bundle = {
    gen: spriteGeneration,
    px, py, flags: flagBits, letter, bright,
    halo: null,
    haloKind: null,
    body: getTileSprite(key, px, py, paintSize, letter, tileFlags),
    glyph: letter ? getTileGlyphSprite(key, px, py, paintSize, letter, bright) : null,
    pulse: null,
    flash: null,
    bonus: null
  };
  tile._sprites = bundle;
  return bundle;
}

function drawSingleTile(tile, drawX, drawY, size, isHinted = false, isSliding = false, hintLift = 1) {
  if (!(size > 0)) return;

  // محو آلفای کاشی (pop-dissolve انفجار / fade-in سقوط بازگشتی)؛ پیش‌فرض ۱
  const tileAlpha = (tile.alpha === undefined || !Number.isFinite(tile.alpha)) ? 1 : clamp01(tile.alpha);
  if (tileAlpha <= 0) return;

  const { sx, sy } = renderScale;
  const cx = drawX + size / 2;
  const yOff = tile.yOffset || 0;
  const cy = drawY + size / 2 + yOff;
  const rawScale = (tile.scale === undefined || !Number.isFinite(tile.scale) || tile.scale <= 0) ? 1 : tile.scale;
  const rawScaleY = (tile.scaleY === undefined || !Number.isFinite(tile.scaleY) || tile.scaleY <= 0) ? 1 : tile.scaleY;
  const scale = rawScale * (hintLift || 1);
  const scaleY = rawScaleY * (hintLift || 1);
  const matched = !!tile.matched;
  const locked = matched && !!tile.locked;
  // حین انیمیشن (سقوط/پاپ/محو/لغزش) مختصات اعشاری حفظ می‌شود؛ فقط کاشیِ
  // ساکن روی شبکه‌ی پیکسل snap می‌شود تا تیزیِ ۱:۱ دست‌نخورده بماند.
  const keepFloat = isSliding || Math.abs(yOff) > 0.0001 ||
    Math.abs(scale - 1) > 0.0001 || Math.abs(scaleY - 1) > 0.0001 || tileAlpha < 1;

  tileFlags.alt = (((tile.r || 0) + (tile.c || 0)) % 2) === 1;
  tileFlags.sel = matched && !locked;
  tileFlags.lock = locked;
  tileFlags.hint = !!isHinted;
  tileFlags.slide = !!isSliding;
  tileFlags.code = tile.letter ? tile.letter.charCodeAt(0) : 0;

  const px = Math.max(2, Math.round(size * sx));
  const py = Math.max(2, Math.round(size * sy));
  const paintSize = px / sx;   // اندازه‌ی دقیقِ منطبق با کلید کش
  const flagBits = (tileFlags.alt ? 1 : 0) | (tileFlags.sel ? 2 : 0) |
    (tileFlags.lock ? 4 : 0) | (tileFlags.hint ? 8 : 0) | (tileFlags.slide ? 16 : 0);
  const glyphState = keypadSkin ? (matched ? 2 : (isSliding ? 1 : 0)) : !!isSliding;
  const bundle = tileSpriteBundle(tile, px, py, paintSize, flagBits, glyphState);

  ctx.globalAlpha = tileAlpha;
  if (matched) {
    const haloKind = tile.bonusMatch ? 'bonus' : '';
    if (!bundle.halo || bundle.haloKind !== haloKind) {
      bundle.halo = getTileHaloSprite(tileSpriteKey(px, py), px, py, paintSize, haloKind);
      bundle.haloKind = haloKind;
    }
    stampSprite(bundle.halo, cx, cy, scale, scaleY, keepFloat);
  }
  stampSprite(bundle.body, cx, cy, scale, scaleY, keepFloat);

  const pulse = Math.max(tile.foundPulse || 0, tile.morph || 0);
  if (pulse > 0.01) {
    if (!bundle.pulse) bundle.pulse = getTileOverlaySprite(tileSpriteKey(px, py), px, py, paintSize, 'pulse');
    ctx.globalAlpha = 0.85 * pulse * tileAlpha;
    stampSprite(bundle.pulse, cx, cy, scale, scaleY, keepFloat);
  }
  const bonusShimmer = tile.bonusMatch ? (tile.bonusShimmer || 0) : 0;
  if (bonusShimmer > 0.01) {
    if (!bundle.bonus) bundle.bonus = getTileOverlaySprite(tileSpriteKey(px, py), px, py, paintSize, 'bonus');
    ctx.globalAlpha = 0.95 * bonusShimmer * tileAlpha;
    stampSprite(bundle.bonus, cx, cy, scale, scaleY, keepFloat);
  }
  const flash = tile.flash || 0;
  if (flash > 0.01) {
    if (!bundle.flash) bundle.flash = getTileOverlaySprite(tileSpriteKey(px, py), px, py, paintSize, 'flash');
    ctx.globalAlpha = 0.95 * flash * tileAlpha;
    stampSprite(bundle.flash, cx, cy, scale, scaleY, keepFloat);
  }
  ctx.globalAlpha = tileAlpha;

  if (bundle.glyph) stampSprite(bundle.glyph, cx, cy, scale, scaleY, keepFloat);
  ctx.globalAlpha = 1;
}

// تیرهای طلایی میان کاشی‌های متصلِ واژه؛ بدون بلور در حلقه‌ی فریم.
// جفت‌های زمردی-طلاییِ واژه‌ی خزانه مسیر جداگانه‌ای با رنگ گرم زمردی می‌گیرند.
function drawMatchConnectors(L) {
  const tileAt = (r, c) => (state.grid[r] && state.grid[r][c]) || null;
  const matched = (r, c) => !!(tileAt(r, c) && tileAt(r, c).matched);
  const isBonus = (r, c) => !!(tileAt(r, c) && tileAt(r, c).bonusMatch);
  const traceLinks = wantBonus => {
    let hasLinks = false;
    ctx.beginPath();
    for (let r = 0; r < L.rows; r++) {
      for (let c = 0; c < L.cols; c++) {
        if (!matched(r, c)) continue;
        const bonusHere = isBonus(r, c);
        const x1 = L.x + c * L.pitch + L.tile / 2;
        const y1 = L.y + r * L.pitch + L.tile / 2;
        if (c + 1 < L.cols && matched(r, c + 1)) {
          if ((bonusHere && isBonus(r, c + 1)) === wantBonus) {
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 + L.pitch, y1);
            hasLinks = true;
          }
        }
        if (r + 1 < L.rows && matched(r + 1, c)) {
          if ((bonusHere && isBonus(r + 1, c)) === wantBonus) {
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1, y1 + L.pitch);
            hasLinks = true;
          }
        }
      }
    }
    return hasLinks;
  };
  // پرتوهای اتصال با محو آلفای کاشی‌های در حال pop-dissolve هم‌نفس می‌شوند
  let linkAlpha = 1;
  for (let r = 0; r < L.rows; r++) {
    for (let c = 0; c < L.cols; c++) {
      const t = tileAt(r, c);
      if (t && t.matched && t.alpha !== undefined && t.alpha < linkAlpha) linkAlpha = clamp01(t.alpha);
    }
  }
  ctx.save();
  ctx.globalAlpha = linkAlpha;
  ctx.lineCap = 'round';
  if (traceLinks(false)) {
    ctx.strokeStyle = keypadSkin ? 'rgba(246, 204, 102, 0.36)' : 'rgba(255, 213, 79, 0.24)';
    ctx.lineWidth = Math.max(7, L.tile * 0.16);
    ctx.stroke();
    ctx.strokeStyle = keypadSkin ? 'rgba(255, 232, 150, 0.96)' : 'rgba(255, 220, 110, 0.94)';
    ctx.lineWidth = Math.max(2.5, L.tile * 0.055);
    ctx.stroke();
  }
  if (traceLinks(true)) {
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
    ctx.lineWidth = Math.max(7, L.tile * 0.16);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.96)';
    ctx.lineWidth = Math.max(2.5, L.tile * 0.055);
    ctx.stroke();
  }
  ctx.restore();
}

/* ── اسپرایت ترکش: هر چندضلعی یک‌بار پخته می‌شود و هر فریم فقط مُهر می‌خورد ──
 * جای fill + دو stroke روی هر ترکش، یک drawImage؛ روی تخته‌ی ۵×۵ با ~۲۵۰
 * ترکشِ هم‌زمان این تفاوت مستقیم در نرخ فریم دیده می‌شود.
 * ======================================================================*/
const SHARD_SPRITE_PX = 56;
const SHARD_SPRITE_R = SHARD_SPRITE_PX * 0.42;
const shardSpriteCache = new Map();

function finaleShardSprite(seed, face) {
  const key = `${((seed % 24) + 24) % 24}|${face}`;
  let sp = shardSpriteCache.get(key);
  if (sp) return sp;
  const poly = buildShardPoly(((seed % 24) + 24) % 24);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SHARD_SPRITE_PX;
  const sg = canvas.getContext('2d');
  sg.translate(SHARD_SPRITE_PX / 2, SHARD_SPRITE_PX / 2);
  sg.beginPath();
  for (let k = 0; k < poly.length; k++) {
    const x = poly[k].x * SHARD_SPRITE_R;
    const y = poly[k].y * SHARD_SPRITE_R;
    if (k) sg.lineTo(x, y); else sg.moveTo(x, y);
  }
  sg.closePath();
  sg.fillStyle = face;
  sg.fill();
  sg.lineJoin = 'round';
  // لبه‌ی تیره‌ی بیرونی: ترکش روی صحنِ روشن هم خوانا می‌ماند
  sg.strokeStyle = 'rgba(118, 76, 22, 0.62)';
  sg.lineWidth = SHARD_SPRITE_R * 0.26;
  sg.stroke();
  // لبه‌ی زر چکش‌خورده
  sg.strokeStyle = '#E9BC55';
  sg.lineWidth = SHARD_SPRITE_R * 0.12;
  sg.stroke();
  sp = { canvas, poly };
  shardSpriteCache.set(key, sp);
  return sp;
}

/* ── پیش‌پختِ اسپرایت‌های ترکشِ جشن پایانی ────────────────────────────────
 * ۲۴ چندضلعی × ۲ رویه = ۴۸ بومِ ۵۶×۵۶. پیش‌تر هر جفتِ تازه درست وسط
 * انیمیشن (درون حلقه‌ی فریم) ساخته می‌شد و همان فریم به ۳۰–۱۸۰ms می‌رسید؛
 * حالا یک‌بار در زمان بیکاری پخته می‌شود و شروع vortex/supernova هرگز
 * بیش از یک فریم هزینه ندارد.
 * ======================================================================*/
const FINALE_SHARD_FACES = ['#FFFDF4', '#F4E8CE'];
let finaleShardWarmed = false;

function warmFinaleShardSprites() {
  if (finaleShardWarmed) return;
  if (typeof document.createElement !== 'function') return;
  finaleShardWarmed = true;
  for (let seed = 0; seed < 24; seed++) {
    for (let f = 0; f < FINALE_SHARD_FACES.length; f++) {
      finaleShardSprite(seed, FINALE_SHARD_FACES[f]);
    }
  }
}

// Absolute-time effects and the mask advance together, before painting tiles.
function advanceBoardFinale(now) {
  if (!boardFinale.active) return;
  const elapsed = Math.max(0, now - boardFinale.t0);
  const style = boardFinale.style;
  // هیچ ترکشی به‌زور بریده نمی‌شود: عمر هر ذره ۱۲۰۰ تا ۱۴۵۰ms است و فقط در
  // آخرین ۳۴۰ms پنجره (settleAt) با یک شیب نرم به صفر می‌رسد. پیش‌درآمد
  // ۴۵۰ms هم دست‌نخورده می‌ماند تا کاشی‌ها تورم و رگه‌های شکست را ببینند.
  const anticip = boardFinale.anticipationMs || 0;
  for (const cell of boardFinale.cells) {
    if (elapsed < anticip) continue;
    const age = elapsed - cell.delay;
    if (age < 0 || cell.triggered) continue;
    const lead = cell.lead || 0;
    finaleHiddenCells.add(`${cell.r}.${cell.c}`);
    if (age < lead) continue;
    cell.triggered = true;
    const born = boardFinale.t0 + cell.delay + lead;
    const life = BOARD_SHARD_LIFE_MIN_MS +
      Math.random() * (BOARD_SHARD_LIFE_MS - BOARD_SHARD_LIFE_MIN_MS);
    const speedScale = style === 'center-shockwave' ? BOARD_SHOCK_SPEED_SCALE : 1;
    const originY = cell.y - (lead ? cell.size * 0.1 : 0);
    // گرداب: پوسته‌ی مرمری آرام می‌شکند و گوهر زرین بالا می‌رود
    const vortex = style === 'spiral-ascension';

    // ۸ تا ۱۰ ترکشِ چندضلعیِ سه‌بعدی با رویه‌ی عاج-مرمر و لبه‌ی زر
    const count = 8 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const angle = style === 'center-shockwave'
        ? cell.angle + (i - count / 2) * 0.09
        : (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const speed = vortex
        ? 24 + Math.random() * 48
        : (78 + Math.random() * 132) * speedScale;
      const face = i % 3 === 0 ? '#FFFDF4' : '#F4E8CE';
      const sprite = finaleShardSprite(i * 7 + cell.r * 3 + cell.c * 5, face);
      boardFinale.shards.push({
        x: cell.x + (Math.random() - 0.5) * cell.size * 0.3,
        y: originY + (Math.random() - 0.5) * cell.size * 0.3,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (vortex ? 42 : style === 'center-shockwave' ? 16 : 64),
        size: cell.size * (0.11 + Math.random() * 0.12),
        rot: angle + Math.random(),
        spin: (Math.random() - 0.5) * 5.2,
        tumble: 2.2 + Math.random() * 3.4,
        phase: Math.random() * Math.PI * 2,
        gravity: BOARD_SHARD_GRAVITY + Math.random() * 22,
        born,
        life,
        sprite,
        poly: sprite.poly
      });
    }

    if (vortex) {
      // غبارِ برخاستن، بدون حلقه‌ی انفجاری: صحنه باید «عروج» بخواند نه «انفجار»
      if (boardFinale.dust.length < BOARD_DUST_MAX) {
        for (let i = 0; i < 4; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 8 + Math.random() * 24;
          boardFinale.dust.push({
            x: cell.x + (Math.random() - 0.5) * cell.size * 0.35,
            y: originY + (Math.random() - 0.5) * cell.size * 0.35,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 18,
            r: 1.2 + Math.random() * 1.8,
            born,
            life: 900 + Math.random() * 520,
            tw: Math.random() * Math.PI * 2,
            turq: i % 2 === 0
          });
        }
      }
      continue;
    }

    // جرقه‌های دنباله‌دار (ستاره‌ای در موج‌های دارای پیش‌فلاش)
    for (let i = 0; i < 6; i++) {
      const angle = style === 'center-shockwave' ? cell.angle + (i - 2.5) * 0.16 : i * 1.05;
      boardFinale.sparks.push({
        x: cell.x,
        y: originY,
        vx: Math.cos(angle) * (108 + i * 18) * speedScale,
        vy: Math.sin(angle) * 132 * speedScale - (lead ? 96 : 24),
        born,
        life: life * 0.94,
        star: !!lead
      });
    }

    // حلقه‌ی اخگرِ زرین در کانون انفجار + حلقه‌ی نازک‌ترِ فیروزه‌ی شوش
    boardFinale.rings.push({
      x: cell.x, y: originY, r0: cell.size * 0.14, r1: cell.size * 1.05,
      born: born - 20, dur: 640, width: 2.0, turq: false
    });
    boardFinale.rings.push({
      x: cell.x, y: originY, r0: cell.size * 0.1, r1: cell.size * 0.82,
      born: born - 10, dur: 720, width: 1.2, turq: true
    });

    // غبار ریزِ زر و فیروزه که آرام به بیرون می‌رود
    if (boardFinale.dust.length < BOARD_DUST_MAX) {
      for (let i = 0; i < 6; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 12 + Math.random() * 36;
        boardFinale.dust.push({
          x: cell.x + (Math.random() - 0.5) * cell.size * 0.4,
          y: originY + (Math.random() - 0.5) * cell.size * 0.4,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 14,
          r: 0.7 + Math.random() * 1.5,
          born,
          life: 900 + Math.random() * 520,
          tw: Math.random() * Math.PI * 2,
          turq: i % 3 === 0
        });
      }
    }
  }
}

// تبدیل معکوس: مختصات دید ← مختصات چیدمان بوم تخته (برای غبارِ گرداب)
function viewportToBoard(vx, vy) {
  const r = getBoardRect();
  return { x: (vx - r.left) / (r.sx || 1), y: (vy - r.top) / (r.sy || 1) };
}

// غبار ریزِ زر و فیروزه‌ی شوش: آرام به بیرون می‌رود، سوسو می‌زند و محو می‌شود
function paintFinaleDust(g, now, settle) {
  const dust = boardFinale.dust;
  for (let i = dust.length - 1; i >= 0; i--) {
    const d = dust[i];
    const age = now - d.born;
    if (age < 0) continue;
    if (age >= d.life) { dust.splice(i, 1); continue; }
    const t = age / 1000;
    const drift = (1 - Math.exp(-1.5 * t)) / 1.5;
    const x = d.x + d.vx * drift;
    const y = d.y + d.vy * drift - 8 * t;
    const fade = Math.sin(Math.PI * Math.min(1, age / d.life));
    const twinkle = 0.58 + 0.42 * Math.sin(age * 0.013 + d.tw);
    const a = clamp01(fade * twinkle * settle);
    // هاله‌ی نرم + هسته‌ی روشن: غبار روی صحنِ روشن هم دیده می‌شود
    g.globalAlpha = a * 0.3;
    g.fillStyle = d.turq ? '#2BE3F2' : '#FFD24C';
    g.beginPath();
    g.arc(x, y, d.r * 2.4, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = a;
    g.fillStyle = d.turq ? '#BFFBFF' : '#FFF6D2';
    g.beginPath();
    g.arc(x, y, d.r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

// پیش‌درآمد روی کاشی‌های زرینِ لوح هدف (بوم جشن، مختصات دید): تورم ملایم،
// لرزش ریز و رگه‌های شکستِ زر-فیروزه که پیش از انفجار روی هر خانه پخش می‌شوند.
function paintSlotAnticipation(now, g) {
  if (!boardFinale.active) return;
  const anticip = boardFinale.anticipationMs || 0;
  if (!anticip) return;
  const elapsed = now - boardFinale.t0;
  if (elapsed < 0 || elapsed >= anticip) return;
  const tiles = boardFinale.slotTiles;
  if (!tiles) return;

  const k = clamp01(elapsed / anticip);
  const ease = easeOutCubic(k);
  const tremX = Math.sin(elapsed * 0.132) * 1.5;
  const tremY = Math.cos(elapsed * 0.161) * 1.2;

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';

  /* ── هاله و لبه‌ی زرینِ خودِ لوح هدف ──────────────────────────────────
   * پیش‌درآمد باید حتی پیش از پرشدن خانه‌ها هم روی کادر بالایی خوانا باشد؛
   * این لایه مستقل از کاشی‌های حل‌شده رسم می‌شود.
   * ================================================================== */
  const tb = boardFinale.tablet || finaleTabletCenter();
  if (tb && tb.w) {
    const pad = 7;
    const bx = tb.x - tb.w / 2 - pad;
    const by = tb.y - tb.h / 2 - pad;
    const bw = tb.w + pad * 2;
    const bh = tb.h + pad * 2;
    const br = Math.min(bw, bh) * 0.14;

    for (let i = 3; i >= 1; i--) {           // هاله‌ی نرمِ زرین
      g.globalAlpha = 0.11 * ease;
      g.strokeStyle = '#FFD24C';
      g.lineWidth = i * 8;
      fxRoundRect(bx, by, bw, bh, br);
      g.stroke();
    }
    g.globalAlpha = 0.34 + 0.62 * ease;      // لبه‌ی زر چکش‌خورده
    g.strokeStyle = '#FFD24C';
    g.lineWidth = 2.6;
    fxRoundRect(bx, by, bw, bh, br);
    g.stroke();
    g.globalAlpha = 0.92 * ease;             // مغزِ سفید-طلایی
    g.strokeStyle = '#FFF3C0';
    g.lineWidth = 1.1;
    fxRoundRect(bx, by, bw, bh, br);
    g.stroke();
    // رگه‌های شکست روی خودِ لوح عمداً رسم نمی‌شوند: حروفِ واژه‌های هدف باید
    // خوانا بمانند. شکست روی خانه‌های زرین (حلقه‌ی بعد) و روی کاشی‌های تخته است.
  }

  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const s = 1 + 0.10 * ease;
    const w = tile.w * s;
    const h = tile.h * s;
    const cx = tile.x + tremX;
    const cy = tile.y + tremY;
    const rad = Math.min(w, h) * 0.26;

    // صفحه‌ی گرمِ متورم
    g.globalAlpha = 0.05 + 0.20 * ease;
    g.fillStyle = '#FFF6DA';
    fxRoundRect(cx - w / 2, cy - h / 2, w, h, rad);
    g.fill();

    // هاله‌ی زرینِ لبه که بالا می‌رود
    g.globalAlpha = 0.14 + 0.66 * ease;
    g.strokeStyle = '#FFD24C';
    g.lineWidth = Math.max(1.2, tile.w * 0.07) * (0.65 + 0.55 * ease);
    fxRoundRect(cx - w / 2, cy - h / 2, w, h, rad);
    g.stroke();

    // رگه‌های شکستِ گداخته
    const veins = boardFinale.slotCracks[i];
    if (veins) {
      g.save();
      fxRoundRect(cx - w / 2, cy - h / 2, w, h, rad);
      g.clip();
      g.strokeStyle = '#2BE3F2';
      g.globalAlpha = 0.10 + 0.40 * ease;
      g.lineWidth = Math.max(1.6, w * 0.09);
      strokeFinaleCracks(g, veins, cx, cy, Math.max(w, h), ease);
      g.strokeStyle = '#FFE885';
      g.globalAlpha = 0.22 + 0.72 * ease;
      g.lineWidth = Math.max(0.9, w * 0.035);
      strokeFinaleCracks(g, veins, cx, cy, Math.max(w, h), ease);
      g.restore();
    }
  }
  g.restore();
  g.globalAlpha = 1;
}

// حلقه‌های موج ضربه‌ای، غبار زر-فیروزه، ترکش‌های سه‌بعدی و جرقه‌های ستاره‌ای.
// همه در مختصات چیدمان تخته‌اند: بوم تخته مستقیم، بوم جشن با تبدیل مختصات.
function paintFinaleDebris(g, now, settle) {
  /* ── حلقه‌های موج ضربه‌ای و اخگر ──────────────────────────────────── */
  // هر حلقه دو لایه دارد: هاله‌ی رنگیِ پهن + مغزِ سفید-طلاییِ باریک، تا روی
  // صحنِ روشن و شنی هم کاملاً خوانا بماند.
  for (const ring of boardFinale.rings) {
    const p = (now - ring.born) / ring.dur;   // born مطلق است، نه نسبی
    if (p < 0 || p >= 1) continue;
    const rad = ring.r0 + (ring.r1 - ring.r0) * easeOutCubic(p);
    const fade = (1 - p) * settle;
    g.beginPath();
    g.arc(ring.x, ring.y, rad, 0, Math.PI * 2);
    g.globalAlpha = fade * 0.78;
    g.strokeStyle = ring.turq ? '#19C8DC' : '#FF9F1F';
    g.lineWidth = ring.width * 3.1 * (1 - p) + 2.2;
    g.stroke();
    g.globalAlpha = fade;
    g.strokeStyle = ring.turq ? '#D6FEFF' : '#FFFBE0';
    g.lineWidth = Math.max(0.9, ring.width * 0.7 * (1 - p) + 0.7);
    g.stroke();
  }
  g.globalAlpha = 1;

  paintFinaleDust(g, now, settle);

  /* ── ترکش‌های سه‌بعدی: رویه‌ی عاج-مرمر + لبه‌ی زر + برقِ سایه‌روشن ─── */
  const shards = boardFinale.shards;
  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i];
    const age = now - s.born;
    if (age >= s.life) { shards.splice(i, 1); continue; }
    if (age < 0) continue;
    const t = age / 1000;
    // درگِ نمایی: دقیقاً همان ۰.۹۶۵ در هر فریم ۶۰fps، بدون انتگرال‌گیری
    const drift = (1 - Math.exp(-BOARD_SHARD_DRAG * t)) / BOARD_SHARD_DRAG;
    const x = s.x + s.vx * drift;
    const y = s.y + s.vy * drift + 0.5 * s.gravity * t * t;
    const lifeK = clamp01(1 - age / s.life);
    const alpha = Math.pow(lifeK, 1.25) * settle;
    if (alpha <= 0.004) continue;
    const rot = s.rot + s.spin * t;
    const tumble = Math.cos(s.tumble * t + s.phase);
    const flip = Math.max(0.16, Math.abs(tumble));
    const poly = s.poly;

    g.save();
    g.globalAlpha = clamp01(alpha);
    g.translate(x, y);
    g.rotate(rot);
    g.scale(flip, 1);
    // اسپرایتِ پخته‌شده (رویه + لبه‌ی تیره + لبه‌ی زر) با یک drawImage
    const drawSize = SHARD_SPRITE_PX * (s.size / SHARD_SPRITE_R);
    g.drawImage(s.sprite.canvas, -drawSize / 2, -drawSize / 2, drawSize, drawSize);

    // برقِ سایه‌روشن: وقتی رویه رو به نور می‌چرخد، یک لبه سفید می‌درخشد
    const glint = Math.max(0, tumble);
    if (glint > 0.5) {
      g.globalAlpha = clamp01(alpha * (glint - 0.5) * 2.6);
      g.strokeStyle = '#FFFFFF';
      g.lineWidth = Math.max(0.6, s.size * 0.14);
      g.beginPath();
      g.moveTo(poly[0].x * s.size, poly[0].y * s.size);
      g.lineTo(poly[1].x * s.size, poly[1].y * s.size);
      g.stroke();
    }
    g.restore();
  }

  /* ── جرقه‌های ستاره‌ای دنباله‌دار ──────────────────────────────────── */
  const sparks = boardFinale.sparks;
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    const age = now - s.born;
    if (age >= s.life) { sparks.splice(i, 1); continue; }
    if (age < 0) continue;
    const t = age / 1000;
    const drift = (1 - Math.exp(-1.9 * t)) / 1.9;
    const x = s.x + s.vx * drift;
    const y = s.y + s.vy * drift + 0.5 * (BOARD_SHARD_GRAVITY + 40) * t * t;
    const a = clamp01(1 - age / s.life) * settle;
    if (a <= 0.004) continue;
    g.save();
    g.globalAlpha = a;
    g.translate(x, y);
    g.rotate(t * 6);
    g.fillStyle = '#FFE885';
    g.beginPath();
    for (let k = 0; k < 8; k++) {
      const r = k % 2 ? 1.4 : (s.star ? 5 : 3);
      const ang = k * Math.PI / 4;
      const vx = Math.cos(ang) * r;
      const vy = Math.sin(ang) * r;
      if (k) g.lineTo(vx, vy); else g.moveTo(vx, vy);
    }
    g.closePath();
    g.fill();
    g.restore();
  }
  g.globalAlpha = 1;
}

// پرده ۱ — تورم، لرزش ریز و رگه‌های شکست زر-فیروزه روی کاشی‌های تخته.
// پس از پایان پیش‌درآمد رگه‌ها روی کاشی‌های «هنوز نترکیده» می‌مانند: کل تخته
// شارژشده به‌نظر می‌رسد و هر خانه درست پیش از انفجارش از پیش شکسته است.
// مختصات: چیدمان تخته (بوم تخته مستقیم، بوم جشن با تبدیل مختصات).
function paintFinaleCharge(g, elapsed) {
  const anticip = boardFinale.anticipationMs || 0;
  const charging = elapsed < anticip;
  const charge = clamp01(anticip ? elapsed / anticip : 1);
  const ease = easeOutCubic(charge);
  // لرزش ریزِ بسامد بالا: کاشی زیر فشار انرژی می‌لرزد
  const tremX = charging ? Math.sin(elapsed * 0.118) * 1.5 : 0;
  const tremY = charging ? Math.cos(elapsed * 0.147) * 1.5 : 0;
  const breathe = 0.86 + 0.14 * Math.sin(elapsed * 0.012);
  const glow = charging ? ease : breathe;

  for (const cell of boardFinale.cells) {
    if (cell.triggered) continue;         // این خانه دیگر روی تخته نیست
    const s = cell.size * (1 + 0.10 * ease);
    const cx = cell.x + tremX;
    const cy = cell.y + tremY;
    const half = s / 2;
    const rad = Math.max(6, s * 0.24);

    // صفحه‌ی مرمریِ متورم
    g.globalAlpha = 0.08 + 0.20 * glow;
    g.fillStyle = '#FFF6DA';
    drawRoundedRect(g, cx - half, cy - half, s, s, rad);
    g.fill();

    // هاله‌ی زرینِ لبه که بالا می‌رود
    g.globalAlpha = 0.12 + 0.62 * glow;
    g.strokeStyle = '#FFD24C';
    g.lineWidth = Math.max(1.4, cell.size * 0.045) * (0.65 + 0.55 * ease);
    drawRoundedRect(g, cx - half, cy - half, s, s, rad);
    g.stroke();

    // رگه‌های شکست: هاله‌ی فیروزه‌ی شوش زیر، مغز گداخته‌ی زرین رو
    g.save();
    drawRoundedRect(g, cx - half, cy - half, s, s, rad);
    g.clip();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#2BE3F2';
    g.globalAlpha = 0.10 + 0.38 * glow;
    g.lineWidth = Math.max(1.8, s * 0.055);
    strokeFinaleCracks(g, cell.cracks, cx, cy, s, ease);
    g.strokeStyle = '#FFE885';
    g.globalAlpha = 0.22 + 0.66 * glow;
    g.lineWidth = Math.max(0.9, s * 0.022);
    strokeFinaleCracks(g, cell.cracks, cx, cy, s, ease);
    g.restore();
  }
  g.globalAlpha = 1;
}

function paintBoardFinale(now, g, overlay = false) {
  if (!boardFinale.active) return;
  const elapsed = Math.max(0, now - boardFinale.t0);
  const style = boardFinale.style;
  if (overlay !== (style === 'spiral-ascension')) return;

  // شیبِ محوشدنِ هم‌زمان با مودال: هیچ ذره‌ای ناگهان بریده نمی‌شود
  const settleAt = boardFinale.settleAt || (boardFinale.t0 + FINALE_MAX_MS);
  const settle = clamp01((settleAt - now) / BOARD_SETTLE_MS);

  g.save();
  if (style === 'spiral-ascension') {
    const SWIRL = BOARD_SWIRL_MS;                 // ۷۵۰ms مارپیچ صعودی درجا
    const FLIGHT = BOARD_FLIGHT_MS;               // ۱۰۵۰ms پرواز بزیه
    const STAGGER = BOARD_SWIRL_STAGGER_MS;       // پخش شروع: جریان گرداب دیده شود
    const BASE = boardFinale.anticipationMs || 0; // پس از بیتِ پیش‌درآمد
    const SPAN = SWIRL + FLIGHT;
    const LIFT = 40;                              // بالا آمدنِ درجا پیش از پرواز
    const SWIRL_R = 38;                           // شعاع مارپیچ: آشکارا دیده شود
    const nRows = getBoardRows();
    const nCols = getBoardCols();
    const diagSpan = Math.max(1, nRows + nCols - 2);
    const medal = boardFinale.medal || finaleMedallionCenter();
    const tablet = boardFinale.tablet || finaleTabletCenter();
    const pxScale = boardToViewport(0, 0).s || 1;
    const wantDust = boardFinale.dust.length < BOARD_DUST_MAX &&
      elapsed - (boardFinale.lastDustAt || 0) > 70;
    if (wantDust) boardFinale.lastDustAt = elapsed;

    // پوسته‌های شکسته و غبار پیش از گوهرها رسم می‌شوند تا عروج روی آن‌ها بنشیند
    const br = getBoardRect();
    g.save();
    g.translate(br.left, br.top);
    g.scale(br.sx || 1, br.sy || 1);
    paintFinaleCharge(g, elapsed);      // کاشی‌های هنوز برخاسته‌نشده، شارژشده
    paintFinaleDebris(g, now, settle);
    g.restore();

    for (const cell of boardFinale.cells) {
      // هر کاشی با تأخیر متناسب با قطرش بلند می‌شود ⇒ دنباله‌ای از نقطه‌های
      // زرین که یکی‌یکی از تخته کنده و به لوح/مدالیون می‌رسند (نه یک لکه‌ی واحد)
      const phase = BASE + (cell.r + cell.c) / diagSpan * STAGGER;
      const dest = (cell.r + cell.c) % 2 ? medal : tablet;
      const point = ms => {
        const m = Math.max(0, ms - phase);
        const u = clamp01(m / SWIRL);
        const angle = u * Math.PI * 2;
        const radius = SWIRL_R * Math.sin(Math.PI * u);
        const lift = LIFT * easeOutCubic(u);
        const p = boardToViewport(
          cell.x + Math.cos(angle) * radius,
          cell.y - lift + Math.sin(angle) * radius * 0.7
        );
        if (m <= SWIRL) return p;
        const from = boardToViewport(cell.x, cell.y - LIFT);
        return fxBezierPoint({
          x0: from.x, y0: from.y,
          cx: from.x + (cell.c - nCols / 2) * 34,
          cy: from.y - 200,
          x1: dest.x, y1: dest.y
        }, easeInOutCubic(clamp01((m - SWIRL) / FLIGHT)));
      };

      if (elapsed < BASE) continue;
      if (elapsed >= BASE + SPAN + STAGGER + 180) continue;
      const mNow = Math.max(0, elapsed - phase);
      const coreR = Math.max(4.2, Math.min(8, cell.size * pxScale * 0.12))
        * (1 - 0.45 * clamp01((mNow - SWIRL) / FLIGHT));
      const fade = clamp01((BASE + SPAN + STAGGER + 180 - elapsed) / 200) * settle;

      // ردِّ ستاره‌ایِ ماندگار: هر کاشی در مسیرش غبار زر-فیروزه جا می‌گذارد
      if (wantDust && mNow > SWIRL * 0.55 && mNow < SPAN) {
        const bp = point(Math.max(0, elapsed - 24));
        const local = viewportToBoard(bp.x, bp.y);
        boardFinale.dust.push({
          x: local.x + (Math.random() - 0.5) * 4,
          y: local.y + (Math.random() - 0.5) * 4,
          vx: (Math.random() - 0.5) * 10,
          vy: -4 - Math.random() * 10,
          r: 1.2 + Math.random() * 1.8,
          born: now,
          life: 900 + Math.random() * 480,
          tw: Math.random() * Math.PI * 2,
          turq: Math.random() > 0.55
        });
      }

      for (let k = 6; k >= 0; k--) {
        const p = point(Math.max(0, elapsed - k * 24));
        if (!k) {
          // هاله‌ی فیروزه‌ای + میانه‌ی زرین + هسته‌ی سفید-طلایی: روی زمینه‌ی
          // روشن هم گرداب خوانا می‌ماند (پالت زر چکش‌خورده + فیروزه‌ی شوش)
          g.globalAlpha = 0.26 * fade;
          g.fillStyle = '#2BE3F2';
          g.beginPath();
          g.arc(p.x, p.y, coreR * 2.1, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = 0.85 * fade;
          g.fillStyle = '#FFD24C';
          g.beginPath();
          g.arc(p.x, p.y, coreR * 1.15, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = fade;
          g.fillStyle = '#FFFBE0';
          g.beginPath();
          g.arc(p.x, p.y, coreR * 0.55, 0, Math.PI * 2);
          g.fill();
        } else {
          g.globalAlpha = (1 - k / 7) * fade * 0.9;   // دنباله‌ی ریز
          g.fillStyle = k % 2 ? '#FFD24C' : '#2BE3F2';
          g.beginPath();
          g.arc(p.x, p.y, 2, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
  } else {

    paintFinaleCharge(g, elapsed);

    /* ── تورم سفید-طلاییِ ۱۲۰/۱۶۰ms پیش از هر انفجار ─────────────────── */
    for (const cell of boardFinale.cells) {
      if (!cell.lead) continue;
      const age = elapsed - cell.delay;
      if (age < 0 || age >= cell.lead) continue;
      const k = age / cell.lead;
      const s = cell.size * (1.04 + 0.12 * k);
      const half = s / 2;
      const cy = cell.y - 16 * k;
      const rad = Math.max(6, s * 0.24);
      g.globalAlpha = 0.18 + 0.8 * Math.pow(k, 1.25);
      g.fillStyle = '#FFE885';
      drawRoundedRect(g, cell.x - half, cy - half, s, s, rad);
      g.fill();
      g.save();
      drawRoundedRect(g, cell.x - half, cy - half, s, s, rad);
      g.clip();
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = '#FFFDF4';
      g.globalAlpha = 0.95 * k;
      g.lineWidth = Math.max(1.1, s * 0.03);
      strokeFinaleCracks(g, cell.cracks, cell.x, cy, s, Math.min(1, 0.45 + k));
      g.restore();
    }
    g.globalAlpha = 1;

    paintFinaleDebris(g, now, settle);
  }
  g.restore();
}

/* ── نشانه‌های جهت‌دار راهنما ────────────────────────────────────────────
 *  یک بردار واحدِ صفحه‌ای (dirX, dirY) — دقیقاً هم‌گام با متنِ #hintBanner —
 *  هر سه نشانه را می‌راند: تکانِ ملایم ردیف/ستون، موج نورِ لغزنده و
 *  شِوِرون‌های برداریِ طلایی-فیروزه‌ای که روی ریلِ بیرونیِ کانال می‌لغزند.
 *  هیچ پیل/بَج/فلش متنی روی کاشی‌ها رسم نمی‌شود؛ گيومه‌های «» در بومِ RTL
 *  آینه می‌شدند، پس شِوِرون‌ها فقط با مسیرِ برداری (lineTo + سرِ گرد) کشیده
 *  می‌شوند و هرگز حرفی را نمی‌پوشانند.
 * ────────────────────────────────────────────────────────────────────── */
/* ── Hint lane spotlight system ──────────────────────────────────────────
 * Light royal veil over non-target tiles + a padded Royal Lapis channel
 * behind the hinted lane + an idle-only directional nudge + a light sweep
 * gliding through the channel + crisp vector chevrons riding the thin
 * outer rail of the lane. All motion is driven by one canonical
 * screen-space unit vector (dirX, dirY) that mirrors #hintBanner exactly:
 *   ROW: sign>0 → «راست» (+1, 0)   sign<0 → «چپ» (−1, 0)
 *   COL: sign>0 → «پایین» (0, +1)  sign<0 → «بالا» (0, −1)
 * Layered translucent fills/strokes only: no بلور in the hot loop,
 * no per-frame object/string allocation (track geometry is a reused
 * module object; chevron positions are plain numbers). */
const HINT_VEIL_FILL = 'rgba(16, 22, 46, 0.28)';
const HINT_TRACK_FILL = 'rgba(9, 24, 62, 0.52)';
const HINT_TURQ_RIM = '#28E0D0';
const HINT_GOLD_RIM = '#FFD54F';
const HINT_LIFT_SCALE = 1.035;
const HINT_NUDGE_MS = 1350;
const HINT_NUDGE_PX = 4;
const HINT_CHEVRON_MS = 2100;        // یک چرخه‌ی کاملِ لغزشِ شِوِرون روی ریل
const HINT_CHEVRON_COUNT = 3;
const HINT_EMPHASIS_MS = 700;        // پالس ملایم تأکید هنگام تپ مجدد روی «راهنما»

// ۰ ← ۱ ← ۰ نرم در طول ۷۰۰ms پس از emphasizeActiveHint()
function hintEmphasisAmount(now) {
  const hint = state.hint;
  if (!hint || !hint.pulseAt) return 0;
  const age = now - hint.pulseAt;
  if (age < 0 || age >= HINT_EMPHASIS_MS) return 0;
  return Math.sin(Math.PI * (age / HINT_EMPHASIS_MS));
}

// Mirrors hintDirectionSign()/hintDirectionLabel() in js/ui-input.js, so the
// canvas cues can never contradict the #hintBanner wording.
function hintLaneSign(hint) {
  if (hint.dir) return hint.dir > 0 ? 1 : -1;
  return (hint.shift || 1) < 0 ? -1 : 1;
}

const hintTrackGeom = { x: 0, y: 0, w: 0, h: 0, r: 0, sign: 1, dirX: 1, dirY: 0, isRow: true, index: -1 };

function computeHintTrack(L) {
  const hint = state.hint;
  if (!hint) return null;
  const i = hint.index;
  const isRow = hint.axis === 'ROW';
  if (!(i >= 0 && i < (isRow ? L.rows : L.cols))) return null;
  const sign = hintLaneSign(hint);
  const grow = Math.max(4, L.tile * 0.045, L.gap * 0.6);
  hintTrackGeom.isRow = isRow;
  hintTrackGeom.index = i;
  hintTrackGeom.sign = sign;
  hintTrackGeom.dirX = isRow ? sign : 0;
  hintTrackGeom.dirY = isRow ? 0 : sign;
  hintTrackGeom.x = (isRow ? L.x : L.x + i * L.pitch) - grow;
  hintTrackGeom.y = (isRow ? L.y + i * L.pitch : L.y) - grow;
  hintTrackGeom.w = (isRow ? L.spanX : L.tile) + grow * 2;
  hintTrackGeom.h = (isRow ? L.tile : L.spanY) + grow * 2;
  hintTrackGeom.r = Math.max(7, L.tile * 0.19) + grow;
  return hintTrackGeom;
}

function drawHintDiamond(g, cx, cy, r) {
  g.beginPath();
  g.moveTo(cx, cy - r);
  g.lineTo(cx + r, cy);
  g.lineTo(cx, cy + r);
  g.lineTo(cx - r, cy);
  g.closePath();
  g.fill();
}

// Padded Royal Lapis channel behind the hinted lane: wide translucent
// halo strokes + lapis fill + crisp turquoise rim + gold accent inset.
function drawHintTrack(g, L, now, reduced) {
  const geom = computeHintTrack(L);
  if (!geom) return null;
  const pulse = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0045);
  const emphasis = reduced ? 0 : hintEmphasisAmount(now);
  g.save();
  g.globalAlpha = Math.min(1, 0.16 + pulse * 0.08 + emphasis * 0.22);
  g.strokeStyle = HINT_TURQ_RIM;
  g.lineWidth = Math.max(7, L.tile * 0.17);
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.stroke();

  g.globalAlpha = 1;
  g.fillStyle = HINT_TRACK_FILL;
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.fill();

  g.globalAlpha = 0.18 + pulse * 0.09;
  g.strokeStyle = HINT_GOLD_RIM;
  g.lineWidth = Math.max(3, L.tile * 0.07);
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.stroke();

  g.globalAlpha = 0.82 + pulse * 0.18;
  g.strokeStyle = HINT_TURQ_RIM;
  g.lineWidth = Math.max(2, L.tile * 0.04);
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.stroke();
  g.restore();
  return geom;
}

// Light royal lapis veil over every tile outside the hinted lane,
// matching each tile's rounded corners (and its live scale/yOffset).
function drawHintVeil(g, L, geom) {
  if (!geom) return;
  const tile = L.tile;
  const finaleOn = !!(boardFinale && boardFinale.active);
  g.save();
  g.fillStyle = HINT_VEIL_FILL;
  for (let r = 0; r < L.rows; r++) {
    for (let c = 0; c < L.cols; c++) {
      if (geom.isRow ? r === geom.index : c === geom.index) continue;
      if (finaleOn && finaleHiddenCells.has(r + '.' + c)) continue;
      const t = state.grid[r] && state.grid[r][c];
      let sz = tile;
      let yo = 0;
      if (t) {
        const s = t.scale === undefined ? 1 : t.scale;
        sz = tile * s;
        yo = t.yOffset || 0;
      }
      const bx = L.x + c * L.pitch;
      const by = L.y + r * L.pitch;
      drawRoundedRect(g, bx + (tile - sz) / 2, by + (tile - sz) / 2 + yo, sz, sz, Math.max(6, sz * 0.23));
      g.fill();
    }
  }
  g.restore();
}

// Luminous light-sweep wave gliding along the track in the canonical
// (dirX, dirY) direction: three layered translucent bands clipped to the
// channel, with the trail sitting behind the wave crest.
function drawHintLightSweep(g, L, now, reduced, geom) {
  if (!geom) return;
  const tile = L.tile;
  const laneLen = geom.isRow ? geom.w : geom.h;
  const laneDir = geom.isRow ? geom.dirX : geom.dirY;
  const bandW = tile * 0.85;
  let s;
  if (reduced) {
    s = laneLen * 0.42;
    if (laneDir < 0) s = laneLen - s;
  } else {
    s = -bandW + (now % 1900) / 1900 * (laneLen + bandW * 2);
    if (laneDir < 0) s = laneLen - s;
  }
  g.save();
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.clip();
  for (let k = 2; k >= 0; k--) {
    const centre = s - laneDir * k * tile * 0.3;
    const bw = bandW * (1 - k * 0.18);
    g.globalAlpha = k === 0 ? 0.15 : (k === 1 ? 0.1 : 0.06);
    g.fillStyle = k === 0 ? HINT_GOLD_RIM : HINT_TURQ_RIM;
    if (geom.isRow) g.fillRect(geom.x + centre - bw / 2, geom.y, bw, geom.h);
    else g.fillRect(geom.x, geom.y + centre - bw / 2, geom.w, bw);
  }
  g.restore();
  g.globalAlpha = 1;
}

// 3 crisp vector chevrons riding the thin outer rail of the hinted lane
// (top rail for rows, right rail for columns) — pure path strokes with
// rounded caps, never fillText: guillemets would be mirrored by the
// dir="rtl" page. Tips point strictly in (dirX, dirY) and glide along it;
// the rail sits outside every tile, so no letter is ever covered and no
// pill/badge is drawn over the tiles at all.
function drawHintChevrons(g, L, now, reduced, geom) {
  if (!geom) return;
  const tile = L.tile;
  const dx = geom.dirX;
  const dy = geom.dirY;
  const px = -dy;                              // perpendicular unit vector
  const py = dx;
  const emphasis = reduced ? 0 : hintEmphasisAmount(now);
  const reach = Math.max(3.5, tile * 0.075) * (1 + 0.4 * emphasis); // tip half-extent along dir
  const wing = reach * 1.45;                   // wing half-spread across dir
  const coreW = Math.max(1.3, tile * 0.024);
  const haloW = coreW * 3.1;

  const alongX = geom.isRow;                   // row lanes ride their top rail
  const railCx = geom.x + geom.w;              // column lanes ride their right rail
  const railCy = geom.y;
  const start = alongX ? geom.x + geom.r : geom.y + geom.r;
  const end = alongX ? geom.x + geom.w - geom.r : geom.y + geom.h - geom.r;
  const travel = Math.max(1, end - start);
  const forward = geom.sign > 0;

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let k = 0; k < HINT_CHEVRON_COUNT; k++) {
    let u = (k + 1) / (HINT_CHEVRON_COUNT + 1);
    let alpha = 1;
    if (!reduced) {
      u = ((now % HINT_CHEVRON_MS) / HINT_CHEVRON_MS + k / HINT_CHEVRON_COUNT) % 1;
      alpha = Math.min(1, u / 0.14, (1 - u) / 0.14);   // fade at rail ends
    }
    if (!forward) u = 1 - u;
    const along = start + u * travel;
    const cx = alongX ? along : railCx;
    const cy = alongX ? railCy : along;
    const glow = reduced ? 0.8 : 0.72 + 0.28 * Math.sin(now * 0.005 + k * 1.9);

    g.beginPath();
    g.moveTo(cx - dx * reach + px * wing, cy - dy * reach + py * wing);
    g.lineTo(cx + dx * reach, cy + dy * reach);
    g.lineTo(cx - dx * reach - px * wing, cy - dy * reach - py * wing);

    g.globalAlpha = Math.min(1, alpha * glow * 0.32 + emphasis * 0.25);
    g.strokeStyle = HINT_TURQ_RIM;
    g.lineWidth = haloW;
    g.stroke();

    g.globalAlpha = Math.min(1, alpha * (0.62 + 0.38 * glow) + emphasis * 0.5);
    g.strokeStyle = k === 1 ? HINT_TURQ_RIM : HINT_GOLD_RIM;
    g.lineWidth = coreW;
    g.stroke();
  }
  g.restore();
  g.globalAlpha = 1;
}

function drawHintDirectionCues(g, L, now, reduced, geom) {
  drawHintLightSweep(g, L, now, reduced, geom);
  drawHintChevrons(g, L, now, reduced, geom);
}

/* ── نشانگر نرمِ بی‌حرکتی (Idle Nudge): درخشش طلایی + شِوِرون جهت‌دار ────
 * کاملاً رایگان و غیرمسدودکننده: فقط یک ردیف/ستون را با هاله‌ی طلایی و موج
 * نور ملایم و سه شِوِرون کوچک در جهت حرکتِ پیشنهادی نشان می‌دهد. در حالت
 * کاهش حرکت ساکن است و هیچ حرفی را نمی‌پوشاند. */
const IDLE_NUDGE_GOLD = '#FFD54F';
const IDLE_NUDGE_GOLD_DEEP = '#F5B927';
const IDLE_NUDGE_CYCLE_MS = 1800;
const idleNudgeGeom = { x: 0, y: 0, w: 0, h: 0, r: 0, dirX: 1, dirY: 0, isRow: true, index: -1, axis: '' };

function computeIdleNudgeGeom(L) {
  const n = state.idleNudge;
  if (!n) return null;
  const i = n.index;
  const isRow = n.axis === 'ROW';
  if (!(i >= 0 && i < (isRow ? L.rows : L.cols))) return null;
  const sign = n.dir > 0 ? 1 : -1;
  const grow = Math.max(4, L.tile * 0.045, L.gap * 0.6);
  idleNudgeGeom.isRow = isRow;
  idleNudgeGeom.index = i;
  idleNudgeGeom.axis = n.axis;
  idleNudgeGeom.dirX = isRow ? sign : 0;
  idleNudgeGeom.dirY = isRow ? 0 : sign;
  idleNudgeGeom.x = (isRow ? L.x : L.x + i * L.pitch) - grow;
  idleNudgeGeom.y = (isRow ? L.y + i * L.pitch : L.y) - grow;
  idleNudgeGeom.w = (isRow ? L.spanX : L.tile) + grow * 2;
  idleNudgeGeom.h = (isRow ? L.tile : L.spanY) + grow * 2;
  idleNudgeGeom.r = Math.max(7, L.tile * 0.19) + grow;
  return idleNudgeGeom;
}

function drawIdleNudgeCue(g, L, now, reduced) {
  const geom = computeIdleNudgeGeom(L);
  if (!geom) return null;
  const pulse = reduced ? 0.55 : 0.5 + 0.5 * Math.sin(now * 0.0038);
  g.save();
  // هاله‌ی طلایی نرم دور خط
  g.globalAlpha = 0.14 + pulse * 0.10;
  g.strokeStyle = IDLE_NUDGE_GOLD;
  g.lineWidth = Math.max(6, L.tile * 0.15);
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.stroke();
  g.globalAlpha = 0.08 + pulse * 0.05;
  g.fillStyle = 'rgba(255, 213, 79, 0.22)';
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.fill();
  g.globalAlpha = 0.5 + pulse * 0.25;
  g.strokeStyle = IDLE_NUDGE_GOLD;
  g.lineWidth = Math.max(1.5, L.tile * 0.032);
  drawRoundedRect(g, geom.x, geom.y, geom.w, geom.h, geom.r);
  g.stroke();

  // موج نور ملایم که در جهت حرکت پیشنهادی می‌لغزد
  const alongX = geom.isRow;
  const laneLen = alongX ? geom.w : geom.h;
  const bandW = Math.max(12, L.tile * 0.82);
  const travel = Math.max(0, laneLen - bandW);
  const phase = reduced ? 0.5 : (now % IDLE_NUDGE_CYCLE_MS) / IDLE_NUDGE_CYCLE_MS;
  const along = (geom.dirX || geom.dirY) >= 0 ? phase : 1 - phase;
  const start = Math.max(0, Math.min(travel, along * laneLen - bandW / 2));
  const sx = alongX ? geom.x + start : geom.x + geom.w / 2 - bandW / 2;
  const sy = alongX ? geom.y + geom.h / 2 - bandW / 2 : geom.y + start;
  const grad = alongX
    ? g.createLinearGradient(sx, 0, sx + bandW, 0)
    : g.createLinearGradient(0, sy, 0, sy + bandW);
  grad.addColorStop(0, 'rgba(255, 213, 79, 0)');
  grad.addColorStop(0.5, reduced ? 'rgba(255, 235, 160, 0.20)' : 'rgba(255, 235, 160, 0.30)');
  grad.addColorStop(1, 'rgba(255, 213, 79, 0)');
  g.globalAlpha = 1;
  g.fillStyle = grad;
  drawRoundedRect(g, sx, sy, bandW, bandW, Math.max(5, L.tile * 0.16));
  g.fill();

  // سه شِوِرون کوچک روی ریلِ لبه‌ی خط، در جهت حرکت
  const railPad = Math.max(4, L.tile * 0.07);
  const railCx = alongX ? geom.x + geom.w / 2 : geom.x + railPad;
  const railCy = alongX ? geom.y + geom.h - railPad : geom.y + geom.h / 2;
  const railTravel = laneLen * 0.68;
  const wing = Math.max(3, L.tile * 0.07);
  const reach = Math.max(4, L.tile * 0.085);
  const px = alongX ? 0 : 1;
  const py = alongX ? 1 : 0;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, L.tile * 0.042);
  for (let k = 0; k < 3; k++) {
    const p = reduced ? (0.2 + k * 0.25) : ((phase + k / 3) % 1);
    const off = (p - 0.5) * railTravel;
    const cx = railCx + geom.dirX * off;
    const cy = railCy + geom.dirY * off;
    g.globalAlpha = 0.45 + 0.4 * Math.sin(Math.PI * p);
    g.strokeStyle = k === 1 ? IDLE_NUDGE_GOLD : IDLE_NUDGE_GOLD_DEEP;
    g.beginPath();
    g.moveTo(cx - geom.dirX * reach + px * wing, cy - geom.dirY * reach + py * wing);
    g.lineTo(cx + geom.dirX * reach, cy + geom.dirY * reach);
    g.lineTo(cx - geom.dirX * reach - px * wing, cy - geom.dirY * reach - py * wing);
    g.stroke();
  }
  g.restore();
  g.globalAlpha = 1;
  return geom;
}

/* ============================================================================
 * حلقه‌ی رندر تخته — کاملاً «به‌درخواست» (Demand-Driven)
 * ----------------------------------------------------------------------------
 * پیش‌تر یک requestAnimationFrame بی‌پایان بود: حتی روی #menu-screen، پشت
 * مودال‌ها و در حالت سکون هم ۶۰ فریم در ثانیه کل تخته (۲۵ کاشی، هاله، حرف)
 * را دوباره می‌کشید. حالا فقط وقتی فریم گرفته می‌شود که واقعاً حرکتی روی تخته
 * باشد و صفحه‌ی بازی هم دیده شود؛ پس از پایان انیمیشن یک فریم تمیزِ نشسته
 * کشیده می‌شود و حلقه کاملاً می‌خوابد.
 * ==========================================================================*/
const boardLoop = {
  raf: 0,
  settleFrames: 0,
  lastNow: 0,
  levelKey: '',
  frozen: false   // Daily vault opening: the board is never repainted behind the door
};

// لایه‌های مسدودکننده‌ای که تخته را می‌پوشانند (مودال‌های .q-modal + پیروزی/راهنما)
let blockingOverlays = null;

function boardIsObscured() {
  if (!blockingOverlays) {
    if (typeof document.querySelectorAll !== 'function') return false;
    const list = [];
    const modals = document.querySelectorAll('.q-modal');
    for (let i = 0; i < modals.length; i++) list.push({ el: modals[i], flag: 'is-open' });
    ['victoryModal', 'helpModal'].forEach(id => {
      const el = document.getElementById(id);
      if (el) list.push({ el, flag: 'visible' });
    });
    blockingOverlays = list;
  }
  for (let i = 0; i < blockingOverlays.length; i++) {
    const item = blockingOverlays[i];
    if (item.flag === 'is-open') {
      if (item.el.classList.contains('is-open')) return true;
    } else if (!item.el.classList.contains('hidden')) {
      return true;
    }
  }
  return false;
}

// آیا همین حالا چیزی روی بوم تخته حرکت می‌کند که فریم تازه لازم دارد؟
function boardMotionActive() {
  if (activeScreen !== 'game') return false;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
  if (boardIsObscured()) return false;
  if (boardFinale.active) return true;
  if (FX.pops.length) return true;                       // موج پاپ کاشی‌ها (scale روی کاشی)

  const mode = state.mode;
  if (mode === 'DRAGGING' || mode === 'SNAPPING' || mode === 'POPPING' ||
      mode === 'FALLING') return true;

  if (state.particles.length || state.floatingTexts.length) return true;
  // شِوِرون‌های راهنما بی‌وقفه می‌لغزند؛ در حالت «کاهش حرکت» ساکن‌اند
  if (state.hint && !prefersReducedMotion()) return true;
  // درخشش/موج نشانگر بی‌حرکتی هم تا وقتی فعال است زنده نگه می‌دارد
  if (state.idleNudge && !state.hint && !prefersReducedMotion()) return true;

  const grid = state.grid;
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const t = row[c];
      if (!t) continue;
      if (t.foundPulse > 0 || t.morph > 0) return true;
      if (t.bonusMatch || t.bonusShimmer > 0) return true;
      if (t.yOffset) return true;
      if (t.scale !== undefined && t.scale !== 1) return true;
      if (t.scaleY !== undefined && t.scaleY !== 1) return true;
      if (t.alpha !== undefined && t.alpha !== 1) return true;   // محو انفجار/ورود
      if (t.dropFrom < 0) return true;                   // در حال فرود
    }
  }
  return false;
}

// The vault door hides the board while it swings (and stays open afterwards),
// so the loop is parked outright until the vault is reset.
function freezeBoardLoop() {
  if (boardLoop.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(boardLoop.raf);
  boardLoop.raf = 0;
  boardLoop.frozen = true;
}

function thawBoardLoop() {
  if (!boardLoop.frozen) return;
  boardLoop.frozen = false;
  wakeBoardLoop();
}

function scheduleBoardRender() {
  if (boardLoop.raf || boardLoop.frozen) return;
  boardLoop.raf = requestAnimationFrame(renderBoardFrame);
}

// بیدارباشِ عمومی: هر تغییر وضعیتی که ظاهر تخته را عوض می‌کند این را صدا می‌زند
function wakeBoardLoop() {
  boardLoop.settleFrames = 1;
  scheduleBoardRender();
}

function renderBoardFrame(now) {
  boardLoop.raf = 0;
  if (boardLoop.frozen) return;

  // پشتِ پرده‌ی مودال یا در پس‌زمینه هیچ فریمی کشیده نمی‌شود؛ هنگام باز شدن
  // دوباره، closeModal/visibilitychange یک فریم تمیز می‌گیرند.
  if (boardIsObscured() ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
    boardLoop.settleFrames = 1;
    return;
  }

  renderBoard(now);

  // حرکت ادامه دارد ⇒ فریم بعد؛ وگرنه یک فریم نشسته‌ی اضافه و سپس خواب کامل
  if (boardMotionActive()) {
    boardLoop.settleFrames = 1;
    scheduleBoardRender();
  } else if (boardLoop.settleFrames > 0) {
    boardLoop.settleFrames--;
    scheduleBoardRender();
  }
}

function renderBoard(now) {
  // محیط‌های بدون DOM واقعی (آزمون‌های Node) بومی برای پختن اسپرایت ندارند
  if (typeof document.createElement !== 'function') return;
  // همگام‌سازی بیت‌مپ با جعبه‌ی چیدمان (بدون خواندن چیدمان در هر فریم)
  syncCanvasBackingStore();

  const L = getBoardLayout();
  const { W, H, x: gridX, y: gridY, tile, pitch, spanX, spanY, periodX, periodY, rows: nRows, cols: nCols } = L;
  if (!W || !H || !(tile > 0)) return;

  // بارگذاری مرحله‌ی تازه ⇒ اسپرایت‌های کاشیِ مرحله‌ی قبلی باطل می‌شوند
  // (the skin is part of the key: campaign and daily never share sprites)
  keypadSkin = isDailyKeypad();
  const dimTag = nRows === nCols ? nCols : `${nRows}x${nCols}`;
  const levelKey = `${state.level}|${state.boardNonce}|${dimTag}|${keypadSkin ? 'key' : 'tile'}`;
  if (boardLoop.levelKey !== levelKey) {
    boardLoop.levelKey = levelKey;
    clearSpriteCaches();
  }

  ctx.clearRect(0, 0, W, H);
  advanceBoardFinale(now);

  // محو شدن تدریجی هایلایت واژه‌های یافته‌شده (گام زمانی محدود به ۵۰ms)
  const dt = boardLoop.lastNow ? Math.min(50, now - boardLoop.lastNow) : 16;
  boardLoop.lastNow = now;
  const pulseDecay = dt / 1700;
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const t = state.grid[r] && state.grid[r][c];
      if (t && t.foundPulse > 0) {
        t.foundPulse = Math.max(0, t.foundPulse - pulseDecay);
      }
      if (t && t.morph > 0) {
        t.morph = Math.max(0, t.morph - dt / 420);
      }
    }
  }

  const cellRadius = Math.max(7, tile * 0.19);

  // ۱. در کمپین شبکه بدون قاب و بدون سوکت است؛ کاشی‌های شناور مستقیم روی
  //    پس‌زمینه می‌نشینند. فقط صفحه‌کلید چالش شبانه زیر هر خانه سوکتِ ثابت دارد.
  if (keypadSkin) drawKeySockets(L);
  drawMatchConnectors(L);

  // Hint track behind the tiles + idle directional nudge (zero while any
  // drag/snap is in progress, zero under reduced motion; the demand loop
  // already stays awake only while a hint is active).
  const hintReduced = state.hint
    ? (typeof prefersReducedMotion === 'function' && prefersReducedMotion())
    : false;
  const hintGeom = state.hint ? drawHintTrack(ctx, L, now, hintReduced) : null;
  const hintIsDragging = !!(state.drag &&
    (state.drag.active || state.mode === 'DRAGGING' || state.mode === 'SNAPPING'));
  let hintNudgeX = 0;
  let hintNudgeY = 0;
  if (hintGeom && !hintReduced && !hintIsDragging) {
    const nudgePhase = (now % HINT_NUDGE_MS) / HINT_NUDGE_MS;
    const nudgeAmt = HINT_NUDGE_PX * (0.5 - 0.5 * Math.cos(nudgePhase * Math.PI * 2));
    hintNudgeX = hintGeom.dirX * nudgeAmt;
    hintNudgeY = hintGeom.dirY * nudgeAmt;
  }
  // نشانگر نرمِ بی‌حرکتی: فقط وقتی راهنمای پولی فعال نیست
  const idleReduced = state.idleNudge && typeof prefersReducedMotion === 'function'
    ? prefersReducedMotion() : false;
  const idleGeom = state.idleNudge && !state.hint
    ? drawIdleNudgeCue(ctx, L, now, idleReduced) : null;
  let idleNudgeX = 0;
  let idleNudgeY = 0;
  if (idleGeom && !idleReduced && !hintIsDragging) {
    const idlePhase = (now % HINT_NUDGE_MS) / HINT_NUDGE_MS;
    const idleAmt = 3 * (0.5 - 0.5 * Math.cos(idlePhase * Math.PI * 2));
    idleNudgeX = idleGeom.dirX * idleAmt;
    idleNudgeY = idleGeom.dirY * idleAmt;
  }

  // هاله‌ی لبه‌ی «طلای چکش‌خورده و فیروزه‌ی شوش» پیرامون ردیف/ستون در حال لغزش
  // (پشت اسلب‌ها رسم می‌شود، پس در شکاف‌ها و پیرامون نوار دیده می‌شود)
  if ((state.mode === 'DRAGGING' || state.mode === 'SNAPPING') && state.drag.axis) {
    const i = state.drag.index;
    if (i >= 0 && i < (state.drag.axis === 'ROW' ? nRows : nCols)) {
      const grow = Math.max(2, L.gap * 0.5);
      const ax = (state.drag.axis === 'ROW' ? gridX : gridX + i * pitch) - grow;
      const ay = (state.drag.axis === 'ROW' ? gridY + i * pitch : gridY) - grow;
      const aw = (state.drag.axis === 'ROW' ? spanX : tile) + grow * 2;
      const ah = (state.drag.axis === 'ROW' ? tile : spanY) + grow * 2;
      const ar = cellRadius + grow;

      ctx.save();
      ctx.fillStyle = keypadSkin ? 'rgba(246, 204, 102, 0.11)' : 'rgba(255, 213, 79, 0.10)';
      drawRoundedRect(ctx, ax, ay, aw, ah, ar);
      ctx.fill();

      // هاله‌ی پهن و نرمِ فیروزه‌ای (بدون بلور در حلقه‌ی فریم)
      ctx.globalAlpha = keypadSkin ? 0.26 : 0.38;
      ctx.strokeStyle = keypadSkin ? '#f6cc66' : '#1CE0D0';
      ctx.lineWidth = Math.max(5, tile * 0.13);
      drawRoundedRect(ctx, ax, ay, aw, ah, ar);
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.strokeStyle = keypadSkin ? 'rgba(255, 232, 158, 0.82)' : '#FFD54F';
      ctx.lineWidth = keypadSkin ? 1.4 : Math.max(2, tile * 0.045);
      drawRoundedRect(ctx, ax, ay, aw, ah, ar);
      ctx.stroke();
      ctx.restore();
    }
  }

  // بررسی کاشی‌های راهنما (Hint)
  const hintLineAxis = state.hint ? state.hint.axis : null;
  const hintLineIndex = state.hint ? state.hint.index : -1;

  // ۲. رسم کاشی‌ها (همراه با Wrap-Around دوطرفه هنگام کشیدن نوار نقاله)
  //    ردیف‌ها با دوره‌ی periodX (cols ستون) و ستون‌ها با periodY (rows سطر) می‌چرخند
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const tileObj = state.grid[r] && state.grid[r][c];
      if (!tileObj || finaleHiddenCells.has(`${r}.${c}`)) continue;

      const isDraggingRow = (state.mode === 'DRAGGING' || state.mode === 'SNAPPING') && state.drag.axis === 'ROW' && state.drag.index === r;
      const isDraggingCol = (state.mode === 'DRAGGING' || state.mode === 'SNAPPING') && state.drag.axis === 'COL' && state.drag.index === c;

      const isHinted = (hintLineAxis === 'ROW' && hintLineIndex === r) || (hintLineAxis === 'COL' && hintLineIndex === c);
      const hintLift = isHinted ? HINT_LIFT_SCALE : 1;
      const isIdleLane = !!(idleGeom && ((idleGeom.isRow && idleGeom.index === r) ||
        (!idleGeom.isRow && idleGeom.index === c)));

      const baseX = gridX + c * pitch + (isHinted ? hintNudgeX : 0) + (isIdleLane ? idleNudgeX : 0);
      const baseY = gridY + r * pitch + (isHinted ? hintNudgeY : 0) + (isIdleLane ? idleNudgeY : 0);

      // daily keypad: the key under the finger sinks before an axis is chosen
      const isPressed = keypadSkin && state.drag.active && !state.drag.axis &&
        state.drag.row === r && state.drag.col === c;

      if (isDraggingRow) {
        // نوار نقاله‌ی افقی بی‌نهایت؛ موقعیت با دوره‌ی دقیق periodX جمع می‌شود
        if (Math.abs(state.drag.offsetPx) < 0.001) {
          drawSingleTile(tileObj, baseX, baseY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
        } else {
          const rel = (((baseX - gridX + state.drag.offsetPx) % periodX) + periodX) % periodX;
          const wrappedX = gridX + rel;
          drawSingleTile(tileObj, wrappedX, baseY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
          // همزاد در لبه‌ی مقابل هنگام عبور از انتهای دوره
          if (wrappedX + tile > gridX + periodX) {
            drawSingleTile(tileObj, wrappedX - periodX, baseY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
          }
          if (wrappedX < gridX + tile) {
            drawSingleTile(tileObj, wrappedX + periodX, baseY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
          }
        }
      } else if (isDraggingCol) {
        // نوار نقاله‌ی عمودی بی‌نهایت؛ موقعیت با دوره‌ی دقیق periodY جمع می‌شود
        if (Math.abs(state.drag.offsetPx) < 0.001) {
          drawSingleTile(tileObj, baseX, baseY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
        } else {
          const rel = (((baseY - gridY + state.drag.offsetPx) % periodY) + periodY) % periodY;
          const wrappedY = gridY + rel;
          drawSingleTile(tileObj, baseX, wrappedY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
          // همزاد در لبه‌ی مقابل هنگام عبور از انتهای دوره
          if (wrappedY + tile > gridY + periodY) {
            drawSingleTile(tileObj, baseX, wrappedY - periodY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
          }
          if (wrappedY < gridY + tile) {
            drawSingleTile(tileObj, baseX, wrappedY + periodY, tile, isHinted, isDraggingRow || isDraggingCol, hintLift);
          }
        }
      } else {
        drawSingleTile(tileObj, baseX, baseY, tile, isHinted, isPressed, hintLift);
      }
    }
  }

  // مُهرِ اسپرایت‌ها transform را جابه‌جا می‌کند؛ به transform پایه برگرد
  ctx.setTransform(renderScale.sx, 0, 0, renderScale.sy, 0, 0);

  // Spotlight isolation: light royal lapis veil over every non-target tile.
  if (hintGeom) drawHintVeil(ctx, L, hintGeom);

  paintBoardFinale(now, ctx);

  // ۳. قاب رونیکِ تپنده‌ی «فیروزه‌ی شوش و طلای چکش‌خورده» روی ردیف/ستون پیشنهاد شده
  if (hintGeom) {
    const pulse = hintReduced ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.008);
    const hx = hintGeom.x;
    const hy = hintGeom.y;
    const hw = hintGeom.w;
    const hh = hintGeom.h;
    const hr = hintGeom.r;
    const rimW = Math.max(2.5, tile * 0.055);

    ctx.save();
    // Layered translucent halo (no بلور), then crisp rims.
    ctx.globalAlpha = 0.18 + pulse * 0.1;
    ctx.strokeStyle = HINT_TURQ_RIM;
    ctx.lineWidth = Math.max(6, tile * 0.12);
    drawRoundedRect(ctx, hx, hy, hw, hh, hr);
    ctx.stroke();

    ctx.globalAlpha = 0.72 + pulse * 0.28;
    ctx.strokeStyle = HINT_TURQ_RIM;
    ctx.lineWidth = rimW;
    drawRoundedRect(ctx, hx, hy, hw, hh, hr);
    ctx.stroke();

    const innerW = Math.max(1.2, tile * 0.022);
    ctx.globalAlpha = 0.62 + pulse * 0.38;
    ctx.strokeStyle = HINT_GOLD_RIM;
    ctx.lineWidth = innerW;
    drawRoundedRect(ctx, hx + rimW, hy + rimW, hw - rimW * 2, hh - rimW * 2, Math.max(4, hr - rimW));
    ctx.stroke();

    const rune = Math.max(2.4, tile * 0.05);
    ctx.globalAlpha = 0.65 + pulse * 0.35;
    ctx.fillStyle = HINT_GOLD_RIM;
    drawHintDiamond(ctx, hx, hy, rune);
    drawHintDiamond(ctx, hx + hw, hy, rune);
    drawHintDiamond(ctx, hx, hy + hh, rune);
    drawHintDiamond(ctx, hx + hw, hy + hh, rune);
    ctx.restore();
  }

  // ۳.۱ نشانه‌های جهت‌دار: موج نور روی کانال + شِوِرون‌های برداریِ
  // لغزنده روی ریلِ بیرونی — هر دو دقیقاً هم‌جهت با (dirX, dirY)ِ بنر
  if (hintGeom) drawHintDirectionCues(ctx, L, now, hintReduced, hintGeom);

  // ۴. بروزرسانی و رسم ذرات انفجار (Particles)
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.14;
    p.alpha -= 0.028;

    if (p.alpha <= 0) {
      state.particles.splice(i, 1);
      continue;
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ۵. بروزرسانی و رسم بنرهای امتیاز شناور (Floating Word Banners)
  for (let i = state.floatingTexts.length - 1; i >= 0; i--) {
    const ft = state.floatingTexts[i];
    ft.y += ft.vy;
    ft.alpha -= 0.018;

    if (ft.alpha <= 0) {
      state.floatingTexts.splice(i, 1);
      continue;
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, ft.alpha);
    ctx.font = `900 18px 'Vazirmatn', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const clampedX = Math.max(62, Math.min(W - 62, ft.x));
    const clampedY = Math.max(22, Math.min(H - 22, ft.y));

    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(5, 25, 32, 0.9)';
    ctx.strokeText(ft.text, clampedX, clampedY);

    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, clampedX, clampedY);
    ctx.restore();
  }
}
