/* ============================================================================
 *  js/daily-leaderboard.js — Daily Challenge + Weekly Leaderboard
 *  ----------------------------------------------------------------------------
 *  چرخ‌واژه — additive classic script loaded right after js/ui-input.js.
 *  Contents:
 *   ۱) Deterministic date-seeded 4×4 daily puzzle (reuses buildLevelBoard via
 *      loadLevel on a 4×4/4-word campaign plan + hashSeed(date) nonce).
 *   ۲) Campaign-safe daily runtime (mirrors the existing practice snapshot so
 *      the saved campaign board/level/coins are never corrupted; the +50 coin
 *      reward is mirrored into the snapshot so flushProgress persists it).
 *   ۳) Daily Challenge tablet + Royal Record share card (Telegram / Web Share /
 *      clipboard + frosted royal toast).
 *   ۴) Weekly Champions Podium leaderboard with a live player score
 *      (completed stages × 100 + daily challenges solved this week × 250) and
 *      a single-point backend adapter (window.CharkhLeaderboardAPI).
 *
 *  Hooks called from js/ui-input.js (all optional, guarded with typeof there):
 *    noteDailyMove() · isDailyMode() · onDailyPuzzleSolved() ·
 *    handleDailyVictory(summary) · onExitDailyMode() · onModalClosed(modal) ·
 *    initDailyLeaderboard()
 * ==========================================================================*/

const DAILY_STORE_KEY = 'charkhvazheh_daily_v1';
const DAILY_MODE_LEVEL = 35;          // 4×4 plan, targets [3,4,3,4] → 4 clean TARGET_WORDS
const DAILY_REWARD_COINS = 50;
const DAILY_SCORE_STAGE = 100;
const DAILY_SCORE_DAILY = 250;
const DAILY_EPOCH_UTC = Date.UTC(2025, 2, 21);   // 1 Farvardin 1404 → challenge #1
const DAILY_STORE_HISTORY = 120;

// ۱۵ رقیب نمونه‌ی فارسی برای تالار برترین‌ها (امتیازها هر هفته با seed تازه می‌چینند)
const ROYAL_WEEK_NAMES = [
  'آرشام پارسی',
  'نیلوفر آذری',
  'کاوه راد',
  'سپیده تهرانی',
  'بهرام زندی',
  'مهسا شیرازی',
  'داریوش کیانی',
  'الناز صدرا',
  'فرهاد دماوندی',
  'شیرین نقش‌جهان',
  'پویا هخامنش',
  'آیدا نیک‌پی',
  'سامان مهرگان',
  'کیمیا ستوده',
  'رهام البرزی'
];

const dailyRuntime = {
  active: false,
  awaitingVictory: false,
  finished: false,
  rewarded: false,
  dateKey: null,
  challengeNo: 0,
  moves: 0,
  elapsedMs: 0,
  seconds: 0,
  lastTick: 0,
  lastShownSec: -1,
  timerId: null,
  countdownId: null,
  weekCountdownId: null,
  dayWatchId: null,
  dayKey: null,
  modalDateKey: null,
  suppressRecordExit: false,
  savedLastBuilt: null,
  lastRecord: null
};

let royalToastTimer = null;

/* ────────────────────────────────────────────────────────────────
 *  ۱) Date helpers — local calendar date, deterministic seed, Persian date
 * ──────────────────────────────────────────────────────────────── */
function royalNow() {
  return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

function royalPad2(n) {
  return String(n).padStart(2, '0');
}

function royalDateKeyOf(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${royalPad2(d.getMonth() + 1)}-${royalPad2(d.getDate())}`;
}

function royalTodayKey() {
  return royalDateKeyOf(new Date());
}

// عدد صحیحِ غیرصفر و قطعی از تاریخ محلی (YYYY-MM-DD)
function royalDateSeed(dateKey) {
  const h = hashSeed(`charkhvazheh:daily:${dateKey}`) >>> 0;
  return (h % 2000000000) + 1;
}

function royalDailyNumber(dateKey) {
  const parts = String(dateKey || royalTodayKey()).split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return 1;
  const day = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  return Math.max(1, Math.floor((day - DAILY_EPOCH_UTC) / 86400000) + 1);
}

function royalPersianDate(date) {
  const d = date || new Date();
  try {
    const fmt = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { day: 'numeric', month: 'long', year: 'numeric' });
    if (typeof fmt.formatToParts === 'function') {
      const parts = fmt.formatToParts(d);
      const pick = type => {
        const found = parts.find(part => part.type === type);
        return found ? found.value : '';
      };
      const day = pick('day');
      const month = pick('month');
      const year = pick('year');
      if (day && month && year) return `${day} ${month} ${year}`;
    }
    return fmt.format(d);
  } catch (error) {
    return royalDateKeyOf(d);
  }
}

function royalMsToMidnight(now) {
  const d = now || new Date();
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0);
  return Math.max(0, next.getTime() - d.getTime());
}

function royalFormatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${toPersianNum(h).padStart(2, '۰')}:${toPersianNum(m).padStart(2, '۰')}:${toPersianNum(s).padStart(2, '۰')}`;
}

function royalFormatClock(totalSeconds) {
  const total = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = toPersianNum(m).padStart(2, '۰');
  const ss = toPersianNum(s).padStart(2, '۰');
  return h > 0 ? `${toPersianNum(h)}:${mm}:${ss}` : `${mm}:${ss}`;
}

function royalFormatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${toPersianNum(total)} ثانیه`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${toPersianNum(h)} ساعت و ${toPersianNum(m)} دقیقه`;
  if (s === 0) return `${toPersianNum(m)} دقیقه`;
  return `${toPersianNum(m)} دقیقه و ${toPersianNum(s)} ثانیه`;
}

/* ────────────────────────────────────────────────────────────────
 *  ۲) Daily record storage (separate key — never touches campaign save)
 * ──────────────────────────────────────────────────────────────── */
function royalLoadDailyStore() {
  try {
    const raw = localStorage.getItem(DAILY_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object') {
        return { version: 1, records: parsed.records };
      }
    }
  } catch (error) { /* corrupted or unavailable storage → clean store */ }
  return { version: 1, records: {} };
}

function royalWriteDailyStore(store) {
  try {
    const keys = Object.keys(store.records).sort();
    if (keys.length > DAILY_STORE_HISTORY) {
      keys.slice(0, keys.length - DAILY_STORE_HISTORY).forEach(key => { delete store.records[key]; });
    }
    localStorage.setItem(DAILY_STORE_KEY, JSON.stringify({ version: 1, records: store.records }));
  } catch (error) { /* storage full / private mode — gameplay still works in-memory */ }
}

function royalTodayRecord() {
  const store = royalLoadDailyStore();
  const record = store.records[royalTodayKey()];
  return record && typeof record === 'object' ? record : null;
}

function royalSaveRecord(dateKey, record) {
  const store = royalLoadDailyStore();
  store.records[dateKey] = {
    date: dateKey,
    moves: Math.max(0, Math.floor(Number(record.moves) || 0)),
    seconds: Math.max(1, Math.ceil(Number(record.seconds) || 1)),
    solvedAt: Number(record.solvedAt) || Date.now()
  };
  royalWriteDailyStore(store);
  return store.records[dateKey];
}

// بهترین رکورد: حرکت کمتر، سپس زمان کمتر، در تساوی رکورد قبلی حفظ می‌شود
function royalPickBest(previous, candidate) {
  if (!previous) return candidate;
  if (candidate.moves < previous.moves) return candidate;
  if (candidate.moves === previous.moves && candidate.seconds < previous.seconds) return candidate;
  return previous;
}

/* ────────────────────────────────────────────────────────────────
 *  ۳) Daily runtime — deterministic board, moves, timer, campaign safety
 * ──────────────────────────────────────────────────────────────── */
function isDailyMode() {
  return !!dailyRuntime.active;
}

function noteDailyMove() {
  if (!dailyRuntime.active || dailyRuntime.finished) return;
  dailyRuntime.moves += 1;
  royalUpdateDailyHud();
}

function onDailyPuzzleSolved() {
  if (!dailyRuntime.active || dailyRuntime.finished) return;
  royalFreezeTimer();
  dailyRuntime.awaitingVictory = true;
}

function royalStartTimer() {
  royalStopTimer();
  dailyRuntime.lastTick = royalNow();
  dailyRuntime.timerId = setInterval(royalTickTimer, 300);
}

function royalSyncDailyCoins() {
  // موجودی زنده (پاداش روزانه، خرید فروشگاه یا خرج قدرت‌ها) در snapshot آینه
  // می‌شود تا هنگام خروج هیچ سکه‌ای گم یا دوباره‌شماری نشود
  if (dailyRuntime.active && state.practiceSnapshot) {
    state.practiceSnapshot.coins = state.coins;
  }
}

function royalTickTimer() {
  if (!dailyRuntime.active || dailyRuntime.finished) return;
  royalSyncDailyCoins();
  const now = royalNow();
  const dt = Math.max(0, now - dailyRuntime.lastTick);
  dailyRuntime.lastTick = now;
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (!hidden) dailyRuntime.elapsedMs += dt;
  royalUpdateDailyHud();
}

function royalStopTimer() {
  if (dailyRuntime.timerId != null) {
    clearInterval(dailyRuntime.timerId);
    dailyRuntime.timerId = null;
  }
}

function royalFreezeTimer() {
  if (!dailyRuntime.active || dailyRuntime.finished) return;
  const now = royalNow();
  const dt = Math.max(0, now - dailyRuntime.lastTick);
  dailyRuntime.lastTick = now;
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (!hidden) dailyRuntime.elapsedMs += dt;
  dailyRuntime.finished = true;
  dailyRuntime.seconds = Math.max(1, Math.floor(dailyRuntime.elapsedMs / 1000));
  royalStopTimer();
  royalUpdateDailyHud();
}

function royalUpdateDailyHud() {
  const movesEl = document.getElementById('dailyMoves');
  if (movesEl) {
    const movesText = toPersianNum(dailyRuntime.moves);
    if (movesEl.textContent !== movesText) movesEl.textContent = movesText;
  }
  const timeEl = document.getElementById('dailyTimer');
  if (timeEl) {
    const secs = dailyRuntime.finished ? dailyRuntime.seconds : Math.floor(dailyRuntime.elapsedMs / 1000);
    if (dailyRuntime.lastShownSec !== secs) {
      dailyRuntime.lastShownSec = secs;
      timeEl.textContent = royalFormatClock(secs);
    }
  }
}

function royalStartDailyChallenge(options) {
  const opts = options || {};
  const dateKey = royalTodayKey();

  if (!dailyRuntime.active) {
    // خروج از هر تمرین باز، پیش از گرفتن snapshot تمیز از پیشرفت واقعی
    if (state.practiceLevel != null && typeof exitPracticeMode === 'function') {
      exitPracticeMode();
    }
    state.practiceSnapshot = {
      level: state.level,
      coins: state.coins,
      piggyCount: state.piggyCount,
      claimedChests: [...state.claimedChests],
      boardNonce: state.boardNonce,
      levelScore: state.levelScore,
      foundTargets: new Set(state.foundTargets),
      claimedWords: new Set(state.claimedWords)
    };
    dailyRuntime.savedLastBuilt = {
      level: typeof lastBuiltLevelNum !== 'undefined' ? lastBuiltLevelNum : null,
      targets: typeof lastBuiltTargetWords !== 'undefined' ? lastBuiltTargetWords.slice() : []
    };
    dailyRuntime.active = true;
  }
  state.practiceLevel = DAILY_MODE_LEVEL;

  const today = royalTodayRecord();
  dailyRuntime.dateKey = dateKey;
  dailyRuntime.challengeNo = royalDailyNumber(dateKey);
  dailyRuntime.moves = 0;
  dailyRuntime.elapsedMs = 0;
  dailyRuntime.seconds = 0;
  dailyRuntime.lastTick = royalNow();
  dailyRuntime.lastShownSec = -1;
  dailyRuntime.finished = false;
  dailyRuntime.awaitingVictory = false;
  dailyRuntime.rewarded = !!today;

  // بستن مودال‌ها بدون فعال‌شدن قلاب «خروج از حالت روزانه»
  dailyRuntime.suppressRecordExit = true;
  closeModal(document.getElementById('dailyModal'));
  closeModal(document.getElementById('dailyRecordModal'));
  dailyRuntime.suppressRecordExit = false;
  royalStopDailyCountdown();

  // جدول قطعی روز: صفر کردن حافظه‌ی واژه‌های مرحله‌ی قبلی تا انتخاب واژه‌ها
  // فقط به تاریخ وابسته باشد (نه به آخرین مرحله‌ای که بازیکن بازی کرده)
  if (typeof lastBuiltLevelNum !== 'undefined') lastBuiltLevelNum = null;
  if (typeof lastBuiltTargetWords !== 'undefined') lastBuiltTargetWords = [];

  loadLevel(DAILY_MODE_LEVEL, royalDateSeed(dateKey));

  const gameEl = document.getElementById('game-screen');
  if (gameEl && gameEl.classList) gameEl.classList.add('is-daily');
  royalUpdateDailyHud();
  royalStartTimer();

  if (typeof activeScreen !== 'undefined' && activeScreen !== 'game') {
    showScreen('game');
  } else {
    resizeCanvas();
    positionFeedbackZones();
  }
  showToast(
    opts.replay
      ? 'تمرین مجدد چالش روزانه • پاداش تکراری ثبت نمی‌شود'
      : 'چالش روزانه شروع شد! واژه‌ها را سریع‌تر بساز',
    'info'
  );
}

function royalTeardownDaily() {
  if (!dailyRuntime.active && !dailyRuntime.awaitingVictory) return;
  royalStopTimer();
  royalStopDailyCountdown();
  royalStopWeekCountdown();

  // اگر بازیکن وسط جشن پایانی از صفحه خارج شد، پیروزی معلق لغو شود
  if (dailyRuntime.awaitingVictory) {
    if (typeof victoryTimer !== 'undefined' && victoryTimer) {
      clearTimeout(victoryTimer);
      victoryTimer = null;
    }
    if (typeof pendingVictory !== 'undefined') pendingVictory = null;
    if (typeof endFinale === 'function') endFinale();
  }
  dailyRuntime.awaitingVictory = false;
  dailyRuntime.finished = false;
  royalSyncDailyCoins();
  dailyRuntime.active = false;

  // بازگردانی حافظه‌ی مولد مرحله تا تخته‌ی کمپین دقیقاً مثل قبل بازسازی شود
  const saved = dailyRuntime.savedLastBuilt;
  if (saved) {
    if (typeof lastBuiltLevelNum !== 'undefined') lastBuiltLevelNum = saved.level;
    if (typeof lastBuiltTargetWords !== 'undefined') lastBuiltTargetWords = saved.targets.slice();
    dailyRuntime.savedLastBuilt = null;
  }

  const gameEl = document.getElementById('game-screen');
  if (gameEl && gameEl.classList) gameEl.classList.remove('is-daily');
  royalRefreshMedallion();
}

function onExitDailyMode() {
  royalTeardownDaily();
}

function royalLeaveDailyToMenu() {
  dailyRuntime.suppressRecordExit = true;
  const recordModal = document.getElementById('dailyRecordModal');
  if (recordModal && recordModal.classList && recordModal.classList.contains('is-open')) {
    closeModal(recordModal);
  }
  dailyRuntime.suppressRecordExit = false;
  if (typeof activeScreen !== 'undefined' && activeScreen === 'game') {
    showScreen('menu');
  } else {
    royalTeardownDaily();
  }
}

/* ────────────────────────────────────────────────────────────────
 *  ۴) Victory → record persistence + one-time +50 coin reward
 * ──────────────────────────────────────────────────────────────── */
function handleDailyVictory(summary) {
  if (!dailyRuntime.active) return false;
  dailyRuntime.awaitingVictory = false;

  const dateKey = dailyRuntime.dateKey || royalTodayKey();
  const record = {
    date: dateKey,
    moves: dailyRuntime.moves,
    seconds: Math.max(1, dailyRuntime.seconds || Math.floor(dailyRuntime.elapsedMs / 1000)),
    solvedAt: Date.now()
  };
  const previous = royalTodayRecord();
  const firstSolve = !previous;
  const best = royalPickBest(previous, record);
  const improved = !!previous && best !== previous;
  royalSaveRecord(dateKey, best);
  dailyRuntime.lastRecord = best;

  let rewardGranted = 0;
  if (firstSolve && !dailyRuntime.rewarded) {
    dailyRuntime.rewarded = true;
    rewardGranted = DAILY_REWARD_COINS;
    // snapshot سکه هم‌گام می‌شود تا flushProgress داخل grantEconomyCoins
    // پاداش را روی دیسک بنشاند و کمپین دست‌نخورده بماند
    if (state.practiceSnapshot) {
      state.practiceSnapshot.coins = (Number(state.practiceSnapshot.coins) || 0) + DAILY_REWARD_COINS;
    }
    const origin = {
      x: (typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 360) / 2,
      y: (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 640) / 2
    };
    grantEconomyCoins(
      DAILY_REWARD_COINS,
      origin,
      `چالش روزانه فتح شد! +${toPersianNum(DAILY_REWARD_COINS)} سکه`,
      false
    );
  }

  royalRefreshMedallion();
  royalOpenRecordModal({ record, best, firstSolve, improved, rewardGranted });
  return true;
}

function royalOpenRecordModal(info) {
  const record = info.record;
  const best = info.best || record;
  const titleEl = document.getElementById('dailyRecordTitle');
  const subEl = document.getElementById('dailyRecordSub');
  const dateEl = document.getElementById('dailyRecordDate');
  const timeEl = document.getElementById('dailyRecordTime');
  const movesEl = document.getElementById('dailyRecordMoves');
  const rewardEl = document.getElementById('dailyRecordReward');
  const bestNote = document.getElementById('dailyRecordBestNote');

  if (dateEl) {
    dateEl.textContent = `${royalPersianDate(new Date())} • چالش شماره ${toPersianNum(royalDailyNumber(record.date))}`;
  }
  if (titleEl) {
    titleEl.textContent = info.firstSolve
      ? 'چالش امروز فتح شد!'
      : info.improved
      ? 'رکورد تازه ثبت شد!'
      : 'چالش امروز تکمیل شد';
  }
  if (subEl) {
    subEl.textContent = info.firstSolve
      ? 'رکوردت ثبت شد؛ حالا دوستانت را به چالش بکش!'
      : info.improved
      ? 'بهتر از قبل زدی! حالا کل‌کل را در گروه راه بینداز.'
      : 'این دور پاداش تکراری ندارد؛ برای بهبود رکورد دوباره تلاش کن!';
  }
  if (timeEl) timeEl.textContent = royalFormatDuration(record.seconds);
  if (movesEl) movesEl.textContent = `${toPersianNum(record.moves)} حرکت`;
  if (rewardEl) {
    rewardEl.textContent = info.rewardGranted > 0
      ? `+${toPersianNum(info.rewardGranted)} سکه`
      : 'بدون پاداش';
  }
  if (bestNote) {
    if (best !== record) {
      bestNote.textContent = `بهترین رکورد امروز: ${royalFormatDuration(best.seconds)} • ${toPersianNum(best.moves)} حرکت`;
      bestNote.classList.remove('hidden');
    } else {
      bestNote.classList.add('hidden');
    }
  }
  openModalById('dailyRecordModal');
}

/* ────────────────────────────────────────────────────────────────
 *  ۵) Daily Challenge tablet (entry modal) + countdown + medallion pip
 * ──────────────────────────────────────────────────────────────── */
function royalRefreshDailyModal() {
  const now = new Date();
  const dateKey = royalDateKeyOf(now);
  const record = royalTodayRecord();
  dailyRuntime.modalDateKey = dateKey;

  const dateLine = document.getElementById('dailyDateLine');
  if (dateLine) {
    dateLine.textContent = `چالش شماره ${toPersianNum(royalDailyNumber(dateKey))} • ${royalPersianDate(now)}`;
  }
  const unsolved = document.getElementById('dailyUnsolved');
  const solved = document.getElementById('dailySolved');
  if (unsolved) unsolved.classList.toggle('hidden', !!record);
  if (solved) solved.classList.toggle('hidden', !record);
  if (record) {
    const timeEl = document.getElementById('dailyBestTime');
    const movesEl = document.getElementById('dailyBestMoves');
    if (timeEl) timeEl.textContent = royalFormatDuration(record.seconds);
    if (movesEl) movesEl.textContent = `${toPersianNum(record.moves)} حرکت`;
  }
  royalUpdateDailyCountdown();
  royalRefreshMedallion();
}

function royalUpdateDailyCountdown() {
  const el = document.getElementById('dailyCountdown');
  if (el) el.textContent = royalFormatCountdown(royalMsToMidnight());
}

function royalStartDailyCountdown() {
  royalStopDailyCountdown();
  royalUpdateDailyCountdown();
  dailyRuntime.countdownId = setInterval(() => {
    const modal = document.getElementById('dailyModal');
    if (!modal || !modal.classList || !modal.classList.contains('is-open')) {
      royalStopDailyCountdown();
      return;
    }
    if (royalTodayKey() !== dailyRuntime.modalDateKey) {
      royalRefreshDailyModal();   // نیمه‌شب گذشت ⇒ چالش تازه‌ی همان روز
    } else {
      royalUpdateDailyCountdown();
    }
  }, 1000);
}

function royalStopDailyCountdown() {
  if (dailyRuntime.countdownId != null) {
    clearInterval(dailyRuntime.countdownId);
    dailyRuntime.countdownId = null;
  }
}

function royalOpenDailyModal() {
  royalRefreshDailyModal();
  openModalById('dailyModal');
  royalStartDailyCountdown();
  if (typeof sound !== 'undefined' && sound && typeof sound.playSnap === 'function') sound.playSnap();
}

function royalRefreshMedallion() {
  const btn = document.getElementById('dailyMedallionBtn');
  if (!btn) return;
  const solved = !!royalTodayRecord();
  btn.classList.toggle('is-solved', solved);
  btn.classList.toggle('has-fresh', !solved);
  btn.setAttribute('aria-label', solved ? 'چالش روزانه • امروز حل شد' : 'چالش روزانه • هنوز حل نشده');
  const pip = typeof btn.querySelector === 'function' ? btn.querySelector('.medallion-pip') : null;
  if (pip) pip.setAttribute('title', solved ? 'حل‌شده امروز' : 'چالش تازه');
}

/* ────────────────────────────────────────────────────────────────
 *  ۶) Share flow ("کل‌کل در گروه") — Telegram → Web Share → clipboard
 * ──────────────────────────────────────────────────────────────── */
function royalShareText(record) {
  const seconds = Math.max(1, Math.round(Number(record && record.seconds) || 1));
  const moves = Math.max(0, Math.floor(Number(record && record.moves) || 0));
  return [
    '🌀 چالش روزانه‌ی چرخ‌واژه',
    `⏱ ${royalFormatDuration(seconds)} | 🎯 ${toPersianNum(moves)} حرکت`,
    'ببینم کی می‌تونه رکورد منو بزنه!'
  ].join('\n');
}

function royalShareLink() {
  try {
    if (typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)) {
      return location.href.split('#')[0];
    }
  } catch (error) { /* ignore */ }
  return '';
}

function royalShowRoyalToast(message) {
  const host = document.getElementById('royalToast');
  if (!host) return;
  host.textContent = message;
  host.classList.remove('is-show');
  if (host.offsetWidth !== undefined) void host.offsetWidth;
  host.classList.add('is-show');
  clearTimeout(royalToastTimer);
  royalToastTimer = setTimeout(() => host.classList.remove('is-show'), 2800);
}

async function royalCopyText(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) { /* fall through to legacy copy */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    area.remove();
    return !!ok;
  } catch (error) {
    return false;
  }
}

async function royalShareRecord(record) {
  const target = record || royalTodayRecord();
  if (!target) return;
  const text = royalShareText(target);
  const link = royalShareLink();

  // ۱) داخل تلگرام: دیالوگ اشتراک بومی t.me/share/url
  const tg = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp;
  if (tg && typeof tg.openTelegramLink === 'function') {
    const url = link
      ? `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`
      : `https://t.me/share/url?text=${encodeURIComponent(text)}`;
    try {
      tg.openTelegramLink(url);
      royalShowRoyalToast('پیام کل‌کل آماده‌ی ارسال شد!');
      return;
    } catch (error) { /* fall through */ }
  }

  // ۲) Web Share API روی مرورگرهای موبایل
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const payload = { title: 'چالش روزانه‌ی چرخ‌واژه', text };
      if (link) payload.url = link;
      await navigator.share(payload);
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') return;
    }
  }

  // ۳) کپی در کلیپ‌بورد + توست مات سلطنتی
  const payload = link ? `${text}\n${link}` : text;
  const copied = await royalCopyText(payload);
  royalShowRoyalToast(copied ? 'رکورد کپی شد! بفرست تو گروه' : 'کپی نشد؛ متن رکورد را دستی بفرست');
}

/* ────────────────────────────────────────────────────────────────
 *  ۷) Weekly Leaderboard — provider, adapter, podium renderer
 * ──────────────────────────────────────────────────────────────── */
function royalWeekStart(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();                 // Sat = 6 … Fri = 5
  const diff = (day + 1) % 7;             // Sat → 0, Sun → 1, … Fri → 6
  d.setDate(d.getDate() - diff);
  return d;
}

function royalWeekStartKey(date) {
  return royalDateKeyOf(royalWeekStart(date || new Date()));
}

function royalNextWeekReset(date) {
  const start = royalWeekStart(date || new Date());
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7, 0, 0, 0, 0);
}

function royalFormatWeekLeft(ms) {
  const totalMin = Math.max(0, Math.ceil(ms / 60000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${toPersianNum(days)} روز و ${toPersianNum(hours)} ساعت`;
  if (hours > 0) return `${toPersianNum(hours)} ساعت و ${toPersianNum(mins)} دقیقه`;
  return `${toPersianNum(mins)} دقیقه`;
}

// آمار زنده‌ی بازیکن از پیشرفت واقعی کمپین + چالش‌های روزانه‌ی حل‌شده
function royalPlayerStats() {
  const totalLevels = (typeof MAP_TOTAL === 'number' && MAP_TOTAL) ? MAP_TOTAL : 100;
  const level = Math.max(1, Number(state.level) || 1);
  const stagesDone = Math.max(0, Math.min(totalLevels, level - 1));
  const store = royalLoadDailyStore();
  const weekStart = royalWeekStartKey(new Date());
  const dates = Object.keys(store.records);
  const dailyTotal = dates.length;
  const dailyThisWeek = dates.filter(key => key >= weekStart).length;
  return {
    name: 'شما',
    avatarInitial: 'ش',
    isPlayer: true,
    stagesDone,
    dailyTotal,
    dailyThisWeek,
    dailyToday: !!store.records[royalTodayKey()],
    score: stagesDone * DAILY_SCORE_STAGE + dailyThisWeek * DAILY_SCORE_DAILY
  };
}

function royalRankBoard(entries) {
  const sorted = entries.slice().sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
    return String(a.name).localeCompare(String(b.name), 'fa');
  });
  sorted.forEach((entry, index) => { entry.rank = index + 1; });
  const player = sorted.find(entry => entry.isPlayer) || null;
  return {
    weekKey: royalWeekStartKey(new Date()),
    entries: sorted,
    podium: sorted.slice(0, 3),
    rest: sorted.slice(3, 15),
    player,
    totalPlayers: sorted.length,
    generatedAt: Date.now()
  };
}

/**
 * getWeeklyLeaderboard(playerStats) → board
 * منبع محلیِ آماده: رقبای نمونه‌ی فارسی با seed هفتگی + بازیکن واقعی که
 * بر اساس امتیاز زنده‌اش در جای درست مرتب می‌شود. برای اتصال به بک‌اند واقعی
 * (Telegram Mini App API) کافی است window.CharkhLeaderboardAPI.fetchWeekly
 * تعریف شود؛ همین تابع و ساختار خروجی بدون تغییر می‌مانند.
 */
function getWeeklyLeaderboard(playerStats) {
  const stats = playerStats || royalPlayerStats();
  const weekKey = royalWeekStartKey(new Date());
  const rng = createRng(`charkhvazheh:weekly:${weekKey}`);
  const entries = ROYAL_WEEK_NAMES.map((name, index) => {
    const base = 3720 - index * 190;
    const jitter = rng.int(220) - 40;
    const score = Math.max(240, Math.round((base + jitter) / 10) * 10);
    return {
      id: `contender-${index + 1}`,
      name,
      score,
      isPlayer: false,
      avatarInitial: name.trim().charAt(0) || '؟'
    };
  });
  entries.push({
    id: 'player',
    name: stats.name || 'شما',
    score: Math.max(0, Math.round(Number(stats.score) || 0)),
    isPlayer: true,
    avatarInitial: stats.avatarInitial || 'ش',
    detail: stats
  });
  const board = royalRankBoard(entries);
  board.source = 'local';
  return board;
}

// آداپتور تک‌نقطه‌ای بک‌اند: اگر window.CharkhLeaderboardAPI.fetchWeekly موجود
// باشد، نتیجه‌ی ریموت نرمال‌سازی و جایگزین تخته‌ی محلی می‌شود؛ در غیر این صورت
// همان منبع محلی پاسخ می‌دهد.
function royalFetchWeeklyLeaderboard(playerStats) {
  const stats = playerStats || royalPlayerStats();
  const api = typeof window !== 'undefined' ? window.CharkhLeaderboardAPI : null;
  if (!api || typeof api.fetchWeekly !== 'function') {
    return Promise.resolve(getWeeklyLeaderboard(stats));
  }
  return Promise.resolve()
    .then(() => api.fetchWeekly({ weekKey: royalWeekStartKey(new Date()), player: stats }))
    .then(remote => {
      if (!remote || !Array.isArray(remote.entries)) return getWeeklyLeaderboard(stats);
      const entries = remote.entries
        .filter(entry => entry && !entry.isPlayer && entry.name !== 'شما')
        .map((entry, index) => ({
          id: entry.id || `remote-${index + 1}`,
          name: String(entry.name || 'بازیکن'),
          score: Math.max(0, Math.round(Number(entry.score) || 0)),
          isPlayer: false,
          avatarInitial: entry.avatarInitial || String(entry.name || '؟').trim().charAt(0) || '؟'
        }));
      entries.push({
        id: 'player',
        name: stats.name || 'شما',
        score: Math.max(0, Math.round(Number(stats.score) || 0)),
        isPlayer: true,
        avatarInitial: stats.avatarInitial || 'ش',
        detail: stats
      });
      const board = royalRankBoard(entries);
      board.source = 'remote';
      return board;
    })
    .catch(() => getWeeklyLeaderboard(stats));
}

function royalCrownSvg(kind) {
  const palette = kind === 'silver'
    ? ['#FFFFFF', '#DCE6F7', '#9AAACA', '#5B6C8A']
    : kind === 'bronze'
    ? ['#FFE0BC', '#E39A5B', '#B2642B', '#6E3A12']
    : ['#FFF6CF', '#F7C24C', '#D98A14', '#8A4F04'];
  const gid = `lbCrown-${kind}`;
  return `<svg viewBox="0 0 48 34" aria-hidden="true"><defs>`
    + `<linearGradient id="${gid}" x1="0%" y1="0%" x2="0%" y2="100%">`
    + `<stop offset="0%" stop-color="${palette[0]}"/><stop offset="42%" stop-color="${palette[1]}"/>`
    + `<stop offset="78%" stop-color="${palette[2]}"/><stop offset="100%" stop-color="${palette[3]}"/>`
    + `</linearGradient></defs>`
    + `<path d="M7 25.5 4.6 9.5l9.8 6.8L24 4.6l9.6 11.7 9.8-6.8L41 25.5z" fill="url(#${gid})" stroke="#FFF6DC" stroke-width="1.2" stroke-linejoin="round"/>`
    + `<path d="M9.5 12.6l1.6 8.6" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="1.4" stroke-linecap="round"/>`
    + `<rect x="7" y="24.5" width="34" height="6.2" rx="2.6" fill="url(#${gid})" stroke="#FFF6DC" stroke-width="1.1"/>`
    + `<rect x="10" y="26.6" width="28" height="1.4" rx=".7" fill="#FFFFFF" fill-opacity=".32"/>`
    + `<circle cx="24" cy="4.6" r="2.2" fill="${palette[0]}" stroke="#8A4F04" stroke-width=".7"/>`
    + `<circle cx="4.6" cy="9.5" r="2" fill="${palette[0]}" stroke="#8A4F04" stroke-width=".7"/>`
    + `<circle cx="43.4" cy="9.5" r="2" fill="${palette[0]}" stroke="#8A4F04" stroke-width=".7"/>`
    + `<circle cx="24" cy="27.6" r="2.1" fill="#22C8DC" stroke="#FFF6DC" stroke-width=".8"/>`
    + `<circle cx="14" cy="27.6" r="1.4" fill="#FF6B6B" stroke="#FFF6DC" stroke-width=".6"/>`
    + `<circle cx="34" cy="27.6" r="1.4" fill="#FF6B6B" stroke="#FFF6DC" stroke-width=".6"/>`
    + `</svg>`;
}

function royalPodiumSpotHtml(entry) {
  if (!entry) return '';
  const kind = entry.rank === 1 ? 'gold' : entry.rank === 2 ? 'silver' : 'bronze';
  const me = entry.isPlayer ? ' is-me' : '';
  const meTag = entry.isPlayer ? '<i class="lb-spot-me-tag">این شما</i>' : '';
  return `<div class="lb-spot lb-spot--${entry.rank} is-${kind}${me}" role="listitem" aria-label="رتبه ${toPersianNum(entry.rank)}: ${entry.name} با ${toPersianNum(entry.score)} امتیاز">`
    + `<div class="lb-spot-top">`
    + `<span class="lb-crown${entry.rank === 1 ? '' : ' lb-crown--sm'}" aria-hidden="true">${royalCrownSvg(kind)}</span>`
    + `<span class="lb-avatar" aria-hidden="true"><span class="lb-avatar-initial">${entry.avatarInitial || '؟'}</span></span>`
    + `<span class="lb-spot-name">${entry.name}${meTag}</span>`
    + `<span class="lb-spot-score"><svg viewBox="0 0 36 36" aria-hidden="true"><use href="#icoCoin"/></svg><b>${toPersianNum(entry.score)}</b></span>`
    + `</div>`
    + `<div class="lb-pedestal" aria-hidden="true"><span class="lb-pedestal-num">${toPersianNum(entry.rank)}</span></div>`
    + `</div>`;
}

function royalRowHtml(entry) {
  const me = entry.isPlayer ? ' is-me' : '';
  const meTag = entry.isPlayer ? '<i>این شما</i>' : '';
  return `<div class="lb-row${me}" role="listitem" aria-label="رتبه ${toPersianNum(entry.rank)}: ${entry.name} با ${toPersianNum(entry.score)} امتیاز">`
    + `<span class="lb-rank-pill">${toPersianNum(entry.rank)}</span>`
    + `<span class="lb-row-avatar" aria-hidden="true">${entry.avatarInitial || '؟'}</span>`
    + `<span class="lb-row-name">${entry.name}${meTag}</span>`
    + `<span class="lb-row-score"><svg viewBox="0 0 36 36" aria-hidden="true"><use href="#icoCoin"/></svg><b>${toPersianNum(entry.score)}</b></span>`
    + `</div>`;
}

function royalUpdateWeekReset() {
  const el = document.getElementById('leaderboardResetText');
  if (!el) return;
  const left = royalNextWeekReset(new Date()).getTime() - Date.now();
  el.textContent = `پایان هفته: ${royalFormatWeekLeft(left)}`;
}

function royalPaintLeaderboard(board, stats) {
  const podiumHost = document.getElementById('lbPodium');
  if (podiumHost) {
    const podium = board.podium || [];
    // راست #۲، مرکز #۱ (بلندترین)، چپ #۳ — direction: rtl
    podiumHost.innerHTML = [podium[1], podium[0], podium[2]]
      .map(entry => royalPodiumSpotHtml(entry))
      .join('');
  }
  const restHost = document.getElementById('lbRest');
  if (restHost) {
    restHost.innerHTML = (board.rest || []).map(entry => royalRowHtml(entry)).join('');
    if (restHost.scrollTop !== undefined) restHost.scrollTop = 0;
  }
  const player = board.player;
  const rankEl = document.getElementById('lbMeRank');
  const avatarEl = document.getElementById('lbMeAvatar');
  const detailEl = document.getElementById('lbMeDetail');
  const scoreEl = document.getElementById('lbMeScore');
  if (rankEl) rankEl.textContent = player ? toPersianNum(player.rank) : '—';
  if (avatarEl) avatarEl.textContent = 'ش';
  if (detailEl) {
    detailEl.textContent = `${toPersianNum(stats.stagesDone)} مرحله • ${toPersianNum(stats.dailyThisWeek)} چالش`;
  }
  if (scoreEl) scoreEl.textContent = toPersianNum(stats.score);
  royalUpdateWeekReset();
}

function royalStartWeekCountdown() {
  royalStopWeekCountdown();
  royalUpdateWeekReset();
  dailyRuntime.weekCountdownId = setInterval(() => {
    const modal = document.getElementById('leaderboardModal');
    if (!modal || !modal.classList || !modal.classList.contains('is-open')) {
      royalStopWeekCountdown();
      return;
    }
    royalUpdateWeekReset();
  }, 30000);
}

function royalStopWeekCountdown() {
  if (dailyRuntime.weekCountdownId != null) {
    clearInterval(dailyRuntime.weekCountdownId);
    dailyRuntime.weekCountdownId = null;
  }
}

function royalOpenLeaderboard() {
  const stats = royalPlayerStats();
  const localBoard = getWeeklyLeaderboard(stats);
  royalPaintLeaderboard(localBoard, stats);
  openModalById('leaderboardModal');
  royalStartWeekCountdown();
  if (typeof sound !== 'undefined' && sound && typeof sound.playSnap === 'function') sound.playSnap();

  // اگر آداپتور بک‌اند تعریف شده باشد، تخته با داده‌ی تازه‌ی ریموت به‌روز می‌شود
  const api = typeof window !== 'undefined' ? window.CharkhLeaderboardAPI : null;
  if (api && typeof api.fetchWeekly === 'function') {
    royalFetchWeeklyLeaderboard(stats).then(board => {
      if (!board || board.source !== 'remote') return;
      const modal = document.getElementById('leaderboardModal');
      if (!modal || !modal.classList || !modal.classList.contains('is-open')) return;
      const freshStats = royalPlayerStats();
      royalPaintLeaderboard(board, freshStats);
    }).catch(() => {});
  }
}

/* ────────────────────────────────────────────────────────────────
 *  ۸) Modal close hook + event wiring + init
 * ──────────────────────────────────────────────────────────────── */
function onModalClosed(modal) {
  const id = modal && modal.id;
  if (id === 'dailyModal') {
    royalStopDailyCountdown();
  } else if (id === 'leaderboardModal') {
    royalStopWeekCountdown();
  } else if (id === 'dailyRecordModal') {
    if (dailyRuntime.suppressRecordExit) return;
    if (dailyRuntime.active) royalLeaveDailyToMenu();
  }
}

function royalBindClick(id, handler) {
  const el = document.getElementById(id);
  if (!el || typeof el.addEventListener !== 'function') return;
  el.addEventListener('click', handler);
}

function royalBindEvents() {
  royalBindClick('dailyMedallionBtn', () => royalOpenDailyModal());
  royalBindClick('leaderboardMedallionBtn', () => royalOpenLeaderboard());
  royalBindClick('dailyStartBtn', () => royalStartDailyChallenge());
  royalBindClick('dailyReplayBtn', () => royalStartDailyChallenge({ replay: true }));
  royalBindClick('dailyShareBtn', () => { royalShareRecord(royalTodayRecord()); });
  royalBindClick('dailyRecordShareBtn', () => {
    royalShareRecord(royalTodayRecord() || dailyRuntime.lastRecord);
  });
  royalBindClick('dailyRecordMenuBtn', () => royalLeaveDailyToMenu());
  royalBindClick('dailyRecordReplayBtn', () => royalStartDailyChallenge({ replay: true }));

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') return;
      royalRefreshMedallion();
      if (dailyRuntime.active && !dailyRuntime.finished) dailyRuntime.lastTick = royalNow();
      const dailyModal = document.getElementById('dailyModal');
      if (dailyModal && dailyModal.classList && dailyModal.classList.contains('is-open')) {
        royalRefreshDailyModal();
      }
    });
  }
}

function initDailyLeaderboard() {
  dailyRuntime.dayKey = royalTodayKey();
  royalBindEvents();
  royalRefreshMedallion();

  // پایش سبک تغییر روز برای مدالیون (فقط هنگام عوض‌شدن تاریخ دست به DOM می‌زند)
  if (dailyRuntime.dayWatchId == null) {
    dailyRuntime.dayWatchId = setInterval(() => {
      const key = royalTodayKey();
      if (key === dailyRuntime.dayKey) return;
      dailyRuntime.dayKey = key;
      royalRefreshMedallion();
      royalUpdateDailyCountdown();
    }, 60000);
  }
}

/* ────────────────────────────────────────────────────────────────
 *  ۹) Public surface for backend integration & QA
 * ──────────────────────────────────────────────────────────────── */
if (typeof window !== 'undefined') {
  window.CharkhLeaderboard = {
    getWeeklyLeaderboard,
    fetchWeeklyLeaderboard: royalFetchWeeklyLeaderboard,
    getPlayerStats: royalPlayerStats,
    getTodayRecord: royalTodayRecord,
    getDailySeed: royalDateSeed,
    getDailyChallengeNumber: royalDailyNumber,
    startDailyChallenge: royalStartDailyChallenge,
    shareTodayRecord: () => royalShareRecord(royalTodayRecord())
  };
}
