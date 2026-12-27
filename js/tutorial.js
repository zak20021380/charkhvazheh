/* ============================================================================
 *  js/tutorial.js — آموزش تعاملی دو گامیِ مرحله‌ی ۱ کمپین
 *  ----------------------------------------------------------------------------
 *  Classic script, loaded after js/ui-input.js. The other modules call in through
 *  `typeof` guards: syncTutorial / resetTutorial / tutorialDrag* / tutorialSnapSteps.
 *
 *  گامِ جاری هر بار از وضعیت زنده‌ی بازی (مرحله، واژه‌های یافته، حروف تخته) خوانده
 *  می‌شود؛ هیچ «قفل» جداگانه‌ای ذخیره نمی‌شود که بتواند گیر کند. تنها پرچم ماندگار
 *  `state.tutorialL1Done` است. تخته‌ی دست‌ساز در js/state.js (LEVEL_ONE_LESSON).
 * ==========================================================================*/

const TUTORIAL_SNAP_RATIO = 0.3;        // کشیدنِ ۳۰٪ یک خانه در جهت درست کافی است
const TUTORIAL_WRONG_DAMPING = 0.22;    // حرکت اشتباه فقط کمی کش می‌آید و برمی‌گردد
const TUTORIAL_WRONG_MAX_TILE = 0.16;
const TUTORIAL_MISS_MS = 460;
const TUTORIAL_BOOSTER_IDS = ['btnShuffle', 'btnHint', 'btnReveal'];

const TUTORIAL_HAND_SVG =
  '<svg viewBox="0 0 64 80" width="100%" height="100%" aria-hidden="true">' +
  '<path d="M17 11C17 2 29 2 29 11V36C31 32.5 38 33 39 39C41.5 36 48.5 37 49 43C52.500 41 58 43.500 58 49V57C58 69 50 76 39 76H33C26 76 21.500 72.500 18 67L7 50C4 44.500 11 39.500 15.500 45L17 47Z" fill="#FFF4DC" stroke="#7A4A0C" stroke-width="2.600" stroke-linejoin="round"/>' +
  '<path d="M29 36v12M39 39v11M49 43v9" fill="none" stroke="#C99545" stroke-width="2.200" stroke-linecap="round"/>' +
  '<path d="M22 9v22" fill="none" stroke="#FFFFFF" stroke-width="2.600" stroke-linecap="round"/>' +
  '<path d="M25 70h28v6.500a2.500 2.500 0 0 1-2.500 2.500h-23a2.500 2.500 0 0 1-2.500-2.500z" fill="#17B8C9" stroke="#7A4A0C" stroke-width="2.200" stroke-linejoin="round"/>' +
  '</svg>';

const tutorialUI = {
  coach: null,
  layer: null,
  stepKey: '',
  missed: false,
  missTimer: null,
  observer: null,
  boostersLocked: false
};

/* ── منطق گام (بدون DOM) ─────────────────────────────────────────────────── */
function getTutorialStep() {
  if (state.tutorialL1Done || state.level !== 1 || state.practiceLevel != null) return null;
  if (typeof isDailyMode === 'function' && isDailyMode()) return null;
  const [first, second] = LEVEL_ONE_LESSON.targets;
  if (state.targetWords.join('|') !== `${first}|${second}`) return null;
  if (state.foundTargets.has(second)) return null;

  const lesson = state.foundTargets.has(first)
    ? { number: 2, axis: 'ROW', index: 1, word: second }
    : { number: 1, axis: 'COL', index: 0, word: first };

  // جهت برنده از خودِ تخته‌ی زنده محاسبه می‌شود، با همان چرخش حلقویِ موتور
  const span = lesson.axis === 'ROW' ? getBoardCols() : getBoardRows();
  const steps = [];
  for (let k = 1; k < span; k++) {
    const cells = state.grid.map(row => row.map(tile => ({ letter: tile ? tile.letter : '' })));
    shiftCells(cells, lesson.axis, lesson.index, k);
    if (scanLetterMatrix(cellsToLetterMatrix(cells)).some(match => match.word === lesson.word)) steps.push(k);
  }
  // علامت صفحه همان علامت offsetPx است: +۱ = راست/پایین ، −۱ = چپ/بالا
  lesson.forward = steps.indexOf(1) !== -1;
  lesson.backward = steps.indexOf(span - 1) !== -1;
  if (!lesson.forward && !lesson.backward) return null;
  lesson.sign = lesson.backward ? -1 : 1;
  return lesson;
}

function tutorialText(step) {
  if (step.axis === 'COL') {
    return `ستون چپ را ${step.sign < 0 ? 'بالا' : 'پایین'} بکش تا «${step.word}» ساخته شود`;
  }
  return `حالا ردیف پایین را به ${step.sign < 0 ? 'چپ' : 'راست'} بکش تا «${step.word}» ساخته شود`;
}

function completeTutorialIfSolved() {
  if (state.tutorialL1Done || state.level !== 1 || state.practiceLevel != null) return;
  const targets = LEVEL_ONE_LESSON.targets;
  if (state.targetWords.join('|') !== targets.join('|')) return;
  if (!targets.every(word => state.foundTargets.has(word))) return;
  state.tutorialL1Done = true;
  flushProgress();
}

/* ── قفل هدایت‌شده‌ی لغزش (فراخوانی از js/ui-input.js) ────────────────────── */
function tutorialDragAxis(dx, dy, row, col) {
  const step = getTutorialStep();
  if (!step) return null;
  const onLine = (step.axis === 'COL' ? col : row) === step.index;
  const along = Math.abs(step.axis === 'COL' ? dy : dx);
  const across = Math.abs(step.axis === 'COL' ? dx : dy);
  return onLine && along >= across * 0.6 ? step.axis : null;
}

function tutorialDragAllowed(step, axis, index, offset) {
  return axis === step.axis && index === step.index && (offset > 0 ? step.forward : step.backward);
}

// حرکت درست: حداکثر یک خانه (هرگز دور کامل). حرکت اشتباه: کشِ کوتاه و برگشت.
function tutorialDragOffset(axis, index, raw) {
  const step = getTutorialStep();
  if (!step) return raw;
  const L = getBoardLayout();
  tutorialUI.missed = !tutorialDragAllowed(step, axis, index, raw);
  const limit = tutorialUI.missed
    ? Math.min(Math.abs(raw) * TUTORIAL_WRONG_DAMPING, L.tile * TUTORIAL_WRONG_MAX_TILE)
    : Math.min(Math.abs(raw), L.pitch);
  return Math.sign(raw) * limit;
}

function tutorialSnapSteps(axis, index, offset, pitch) {
  const step = getTutorialStep();
  if (!step) return Math.round(offset / pitch);
  if (tutorialDragAllowed(step, axis, index, offset) && Math.abs(offset) >= pitch * TUTORIAL_SNAP_RATIO) {
    return Math.sign(offset);
  }
  if (tutorialUI.missed) pulseTutorialMiss();
  tutorialUI.missed = false;
  return 0;
}

/* ── نمایش ────────────────────────────────────────────────────────────────── */
function pulseTutorialMiss() {
  const layer = tutorialUI.layer;
  if (!layer) return;
  layer.classList.remove('is-miss');
  void layer.offsetWidth;   // شروع دوباره‌ی انیمیشن در خطاهای پشت‌سرهم
  layer.classList.add('is-miss');
  clearTimeout(tutorialUI.missTimer);
  tutorialUI.missTimer = setTimeout(() => layer.classList.remove('is-miss'), TUTORIAL_MISS_MS);
}

function setTutorialBoosterLock(locked) {
  if (tutorialUI.boostersLocked === locked) return;
  tutorialUI.boostersLocked = locked;
  TUTORIAL_BOOSTER_IDS.forEach(id => {
    const button = document.getElementById(id);
    if (button) button.disabled = locked;
  });
  const dock = document.querySelector('.power-dock');
  if (dock) dock.classList.toggle('is-tutorial-locked', locked);
}

// قرص راهنما یک ردیف واقعی بین لوح واژه‌ها و تخته است (نه لایه‌ی شناور)، پس تخته
// خودش در فضای باقی‌مانده جا می‌گیرد و هیچ همپوشانی یا اسکرولی ممکن نیست
function ensureTutorialDom() {
  if (typeof document.createElement !== 'function') return false;
  const stage = document.querySelector('.board-stage');
  const frame = document.querySelector('.board-frame');
  if (!stage || !frame || !stage.parentNode || typeof stage.parentNode.insertBefore !== 'function') return false;

  if (!tutorialUI.layer) {
    const layer = document.createElement('div');
    layer.className = 'tut-layer';
    layer.setAttribute('aria-hidden', 'true');
    frame.appendChild(layer);
    tutorialUI.layer = layer;
  }

  if (!tutorialUI.coach) {
    const coach = document.createElement('div');
    coach.id = 'tutorialCoach';
    coach.className = 'tut-coach';
    coach.setAttribute('role', 'status');
    coach.setAttribute('aria-live', 'polite');
    const pill = document.createElement('p');
    pill.className = 'tut-coach-pill';
    coach.appendChild(pill);
    stage.parentNode.insertBefore(coach, stage);
    stage.classList.add('has-tutorial');
    tutorialUI.coach = coach;
    goalSlotApplyKey = '';   // بودجه‌ی ارتفاع عوض شد
    applyGoalSlotLayout();
    fitBoardFrame();
    resizeCanvas();
  }

  if (!tutorialUI.observer && window.ResizeObserver) {
    tutorialUI.observer = new ResizeObserver(() => {
      if (!tutorialUI.layer) return;
      resizeCanvas();
      positionTutorial();
    });
    tutorialUI.observer.observe(canvas);
    tutorialUI.observer.observe(stage);
    window.addEventListener('resize', () => positionTutorial());
  }
  return true;
}

function buildTutorialLayer(step) {
  const layer = tutorialUI.layer;
  layer.innerHTML =
    (step.number === 1 ? '<i class="tut-target"></i>' : '') +
    '<i class="tut-rail"></i>' +
    '<i class="tut-trail"><b></b><b></b><b></b></i>' +
    `<div class="tut-hand">${TUTORIAL_HAND_SVG}</div>`;

  // فقط کاشی‌های بی‌ربط کمی تاریک می‌شوند
  for (let r = 0; r < getBoardRows(); r++) {
    for (let c = 0; c < getBoardCols(); c++) {
      const onLine = (step.axis === 'COL' ? c : r) === step.index;
      const onTargetRow = step.number === 1 && r === 0;
      if (onLine || onTargetRow) continue;
      const dim = document.createElement('i');
      dim.className = 'tut-dim';
      dim.dataset.r = String(r);
      dim.dataset.c = String(c);
      layer.insertBefore(dim, layer.firstChild);
    }
  }
}

function placeTutorialBox(el, x, y, w, h, radius) {
  if (!el) return;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  if (radius != null) el.style.borderRadius = `${radius}px`;
}

// همه‌ی مختصات از getBoardLayout() می‌آیند: همان اعدادی که رندر و لمس می‌خوانند
function positionTutorial() {
  const layer = tutorialUI.layer;
  const step = layer && getTutorialStep();
  if (!step) return;
  const L = getBoardLayout();
  if (!L.W || !(L.tile > 0)) return;

  const frame = layer.parentNode;
  const frameRect = frame.getBoundingClientRect();
  const boardRect = canvas.getBoundingClientRect();
  const scale = frame.offsetWidth && frameRect.width ? frameRect.width / frame.offsetWidth : 1;
  placeTutorialBox(layer,
    (boardRect.left - frameRect.left) / scale - frame.clientLeft,
    (boardRect.top - frameRect.top) / scale - frame.clientTop,
    L.W, L.H);

  const tile = L.tile;
  const cellX = c => L.x + c * L.pitch;
  const cellY = r => L.y + r * L.pitch;
  const radius = Math.round(tile * 0.2);

  layer.querySelectorAll('.tut-dim').forEach(dim => {
    placeTutorialBox(dim, cellX(Number(dim.dataset.c)), cellY(Number(dim.dataset.r)), tile, tile, radius);
  });

  const grow = Math.max(3, Math.min(L.x, L.gap * 0.5 + 1));
  const column = step.axis === 'COL';
  placeTutorialBox(layer.querySelector('.tut-rail'),
    (column ? cellX(step.index) : L.x) - grow,
    (column ? L.y : cellY(step.index)) - grow,
    (column ? tile : L.spanX) + grow * 2,
    (column ? L.spanY : tile) + grow * 2,
    radius + grow);
  const inner = Math.max(2, grow - 3);
  placeTutorialBox(layer.querySelector('.tut-target'),
    L.x - inner, cellY(0) - inner, L.spanX + inner * 2, tile + inner * 2, radius + inner);

  // مسیر دست: دقیقاً یک خانه در جهت برنده، کنارِ حرف تا حرف خوانا بماند
  let from;
  let to;
  if (column) {
    const x = cellX(step.index) + tile * 0.79;
    const first = step.sign < 0 ? 1 : 0;
    from = { x, y: cellY(first) + tile * 0.62 };
    to = { x, y: from.y + step.sign * L.pitch };
  } else {
    const y = cellY(step.index) + tile * 0.83;
    const middle = L.x + L.spanX / 2;
    from = { x: middle - step.sign * L.pitch / 2, y };
    to = { x: middle + step.sign * L.pitch / 2, y };
  }

  const trail = layer.querySelector('.tut-trail');
  if (trail) {
    const thickness = Math.max(10, Math.round(tile * 0.17));
    placeTutorialBox(trail, from.x, from.y - thickness / 2, L.pitch, thickness);
    trail.style.transform = `rotate(${column ? step.sign * 90 : (step.sign < 0 ? 180 : 0)}deg)`;
  }

  const hand = layer.querySelector('.tut-hand');
  if (hand) {
    const width = Math.round(Math.max(36, Math.min(72, tile * 0.62)));
    // نوک انگشت در نقطه‌ی (۲۳، ۴) از viewBox ۶۴×۸۰
    placeTutorialBox(hand, from.x - width * 23 / 64, from.y - width * 4 / 64, width, width * 1.25);
    hand.style.setProperty('--tut-dx', `${to.x - from.x}px`);
    hand.style.setProperty('--tut-dy', `${to.y - from.y}px`);
  }
}

// همگام‌سازی تکرارپذیر: پس از هر تغییر وضعیت (بارگذاری، لمس، آبشار، جابه‌جایی صفحه)
function syncTutorial() {
  completeTutorialIfSolved();
  const step = getTutorialStep();
  setTutorialBoosterLock(!!step);

  if (!step) {
    if (typeof isDailyLayout === 'function' && isDailyLayout()) {
      resetTutorial();
      return;
    }
    // محو نرم؛ جای قرص تا بارگذاری تخته‌ی بعدی می‌ماند تا تخته وسط جشن نپرد
    if (tutorialUI.layer) tutorialUI.layer.classList.remove('is-on');
    if (tutorialUI.coach) tutorialUI.coach.classList.remove('is-on');
    return;
  }
  if (!ensureTutorialDom()) return;

  const layer = tutorialUI.layer;
  const coach = tutorialUI.coach;
  // هنگام شکستن/سقوط همه‌چیز محو است؛ گام بعد پس از نشستن تخته ظاهر می‌شود
  const settled = !state.inputLocked &&
    (state.mode === 'IDLE' || state.mode === 'DRAGGING' || state.mode === 'SNAPPING');
  if (!settled) {
    layer.classList.remove('is-on');
    coach.classList.remove('is-on');
    return;
  }

  const key = `${step.number}:${step.sign}`;
  if (tutorialUI.stepKey !== key) {
    tutorialUI.stepKey = key;
    coach.firstChild.innerHTML = tutorialText(step).replace(/«(.+?)»/, '<b>«$1»</b>');
    buildTutorialLayer(step);
  }
  layer.classList.add('is-on');
  coach.classList.add('is-on');
  layer.classList.toggle('is-touching', state.mode !== 'IDLE' || state.drag.active);
  positionTutorial();
}

// پاک‌سازی کامل (بارگذاری تخته‌ی تازه یا ورود به چالش شبانه)
function resetTutorial() {
  clearTimeout(tutorialUI.missTimer);
  tutorialUI.stepKey = '';
  tutorialUI.missed = false;
  if (tutorialUI.layer) {
    tutorialUI.layer.remove();
    tutorialUI.layer = null;
  }
  if (tutorialUI.coach) {
    tutorialUI.coach.remove();
    tutorialUI.coach = null;
    const stage = document.querySelector('.board-stage');
    if (stage) stage.classList.remove('has-tutorial');
    goalSlotApplyKey = '';
  }
  setTutorialBoosterLock(false);
}
