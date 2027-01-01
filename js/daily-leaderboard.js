/* ============================================================================
 *  js/daily-leaderboard.js — Daily Challenge + Weekly Leaderboard
 *  ----------------------------------------------------------------------------
 *  چرخ‌واژه — additive classic script loaded right after js/ui-input.js.
 *  Contents:
 *   ۱) "Midnight Rubik Challenge" (چالش شبانه • حرکت نامحدود):
 *      · deterministic date-seeded 3 Persian target words picked strictly from
 *        the author's riddle book (js/daily-riddles.js: two 4-letter + one
 *        3-letter), with the old TARGET_WORDS picker as a safe fallback when
 *        the riddle pool is empty/too small; a deterministic 4×4 board built
 *        with the EXACT campaign placement / refill helpers
 *      · the exact familiar Rubik word-finding loop (`resolveBoardScan`) —
 *        zero new rules, zero power-ups, unlimited moves (no fail state)
 *      · medal tiers (Diamond ≤6 · Gold ≤9 · Silver 10+) + daily streak
 *      · anti-cheat persistence in localStorage after EVERY slide (separate key;
 *        the campaign save/board is mirrored through practiceSnapshot and never
 *        modified or advanced)
 *      · jewel-toned result overlay + spoiler-free Telegram share card
 *      · Royal Treasury Plaque entry modal (#dailyModal): sealed → resumed →
 *        opened, plus «برترین‌های امشب», in the vault's sapphire-gold chrome
 *   ۲) Legacy solved-day store (leaderboard score + menu medallion).
 *   ۳) Weekly Champions Podium leaderboard with a live player score and a
 *      single-point backend adapter (window.CharkhLeaderboardAPI).
 *
 *  Hooks called from js/ui-input.js / js/board-engine.js / js/renderer.js
 *  (all guarded with typeof there):
 *    isDailyGoldenActive() · isDailyGoldenFinished() · noteDailyMove() ·
 *    onDailyCascadeSettled() ·
 *    dailyRefillRand() · onDailyPuzzleSolved() · handleDailyVictory(summary) ·
 *    onExitDailyMode() · onModalClosed(modal) · initDailyLeaderboard()
 *
 *  Win flow: the third word opens the safe and the reward waits INSIDE it.
 *  Coins and diamonds are credited once per dateKey: by the «دریافت جایزه»
 *  button (claimDailyVaultReward), or, for a past day left unclaimed, on the
 *  next launch (royalPayPastVaultRewards).
 * ==========================================================================*/

// آدرس مینی‌اپ تلگرام برای لینک مستقیم چالش شبانه؛
// وقتی مینی‌اپ روی بات منتشر شد، مقدار آن را مثلاً 'https://t.me/YourBot/YourApp' بگذارید.
// تا آن زمان لینک اشتراک از آدرس وب میزبان (origin + pathname + ?mode=daily) ساخته می‌شود.
const DAILY_TELEGRAM_APP_URL = '';

const DAILY_STORE_KEY = 'charkhvazheh_daily_v1';
const GOLDEN_STORE_KEY = 'charkhvazheh_golden_daily_v1';
const DIAMOND_STORE_KEY = 'charkhvazheh_daily_diamonds_v1';
const DAILY_MODE_LEVEL = 35;          // snapshot marker only — the daily board is built locally
const DAILY_REWARD_COINS = 50;
// Vault claim diamonds per medal tier (on top of the +1 paid for each found word)
const GOLDEN_CLAIM_DIAMONDS = { diamond: 3, gold: 2, silver: 1 };
const DAILY_SCORE_STAGE = 100;
const DAILY_SCORE_DAILY = 250;
const DAILY_EPOCH_UTC = Date.UTC(2025, 2, 21);   // 1 Farvardin 1404 → challenge #1
const DAILY_STORE_HISTORY = 120;

/* ── Tonight's Best mock dataset ("برترین‌های امشب") ─────────────────────────
 * TOGGLE: USE_DAILY_LEADERBOARD_MOCK
 *   true  → merges 7 mock winners (3/3 solved) IN MEMORY ONLY into today's
 *           "برترین‌های امشب" tab inside #dailyModal so podium crowns, ranked
 *           rows, move/time badges and mobile scrolling can be inspected before
 *           connecting Supabase.
 *   false → disables mocks completely; list shows only real (or future remote)
 *           entries immediately.
 * NEVER persisted: mock entries are merged in fetchDailyLeaderboard() AFTER
 * localStorage is read and are never written back to localStorage. Turning this
 * flag to false (or switching fetchDailyLeaderboard to Supabase) leaves zero
 * stale mock data behind. */
const USE_DAILY_LEADERBOARD_MOCK = true;

/* ── Midnight Daily constants ───────────────────────────────────────────── */
// Moves are unlimited: they are only counted for the medal tier and leaderboard.
const GOLDEN_SIZE = 4;
const GOLDEN_STRIP_SLOTS = 12;        // width of the result / share move strip
const GOLDEN_WORD_LENGTHS = [4, 4, 3];
const GOLDEN_DIAMOND_BONUS = 25;
const GOLDEN_DIAMOND_MAX = 6;         // 1–6 moves   → Diamond (+75 coins)
const GOLDEN_GOLD_MAX = 9;            // 7–9 moves   → Gold (+50)
                                      // 10+ moves   → Silver (+50)
const GOLDEN_MEDALS = {
  diamond: { key: 'diamond', label: 'الماس', emoji: '💎', maxMoves: 6 },
  gold: { key: 'gold', label: 'طلا', emoji: '🥇', maxMoves: 9 },
  silver: { key: 'silver', label: 'نقره', emoji: '🥈' }
};
const GOLDEN_PACE_SVG = {
  diamond: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.2 4h11.6l3.2 5.2L12 20.8 3 9.2z" fill="#7FEAFF" stroke="#F2FFFF" stroke-width="1.2" stroke-linejoin="round"/><path d="M3 9.2h18M8.6 4l1.4 5.2L12 20.8l2-11.6L15.4 4" fill="none" stroke="#FFFFFF" stroke-opacity=".72" stroke-width="1"/></svg>',
  gold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 13.8 5.8 6.4l4 3L12 4.8l2.2 4.6 4-3-1.4 7.4z" fill="#F7C24C" stroke="#FFF6D6" stroke-width="1" stroke-linejoin="round"/><rect x="7" y="14.2" width="10" height="2.8" rx="1.4" fill="#F7C24C" stroke="#FFF6D6" stroke-width=".8"/></svg>',
  silver: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.4" fill="#D7E1F2" stroke="#FFFFFF" stroke-width="1.2"/><path d="M14.4 7.2a5.6 5.6 0 1 0 2.4 8.6 4.7 4.7 0 0 1-2.4-8.6z" fill="#5B6C8A" stroke="#EEF4FF" stroke-width=".8" stroke-linejoin="round"/></svg>'
};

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
  buildDepth: 0,        // mirrors goldenPuzzleBuildDepth for fast detector checks
  dateKey: null,
  challengeNo: 0,
  targetWords: [],
  board: [],
  foundTargets: [],
  riddleIndex: 0,       // lock / riddle currently shown on the terminal
  movesUsed: 0,
  moveLog: [],          // 'step' (no word) | 'hit' (≥1 word found)
  status: 'playing',    // 'playing' | 'won'
  streak: 0,
  medal: null,
  reward: 0,
  leaguePoints: 0,
  rewarded: false,
  rewardClaimed: false,
  claimedCoins: 0,
  claimedDiamonds: 0,
  solvedAt: 0,
  firstMoveAt: 0,
  durationMs: 0,
  completedAt: 0,
  finished: false,
  refillSeq: 0,
  resultTimer: null,
  resultCountdownId: null,
  countdownId: null,
  headerCountdownId: null,
  weekCountdownId: null,
  dayWatchId: null,
  dayKey: null,
  modalDateKey: null,
  suppressRecordExit: false,
  savedLastBuilt: null
};

let royalToastTimer = null;
let goldenCrestSeq = 0;
let goldenRefillRng = null;
let pendingDiamondDelta = 0;
let royalDiamondHudInstalled = false;
let royalDiamondScreenHookInstalled = false;

/* ────────────────────────────────────────────────────────────────
 *  ۱) Date helpers — local calendar date, deterministic seed, Persian date
 * ──────────────────────────────────────────────────────────────── */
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
 *  ۲) Legacy solved-day store (leaderboard score + menu medallion)
 *     Separate key — never touches the campaign save.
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

/* ────────────────────────────────────────────────────────────────
 *  ۳) Daily puzzle store — exact in-progress / completed state
 *     (separate key: anti-cheat restore, never touches campaign save)
 * ──────────────────────────────────────────────────────────────── */
function goldenLoadStore() {
  try {
    const raw = localStorage.getItem(GOLDEN_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object') {
        return { version: 1, records: parsed.records };
      }
    }
  } catch (error) { /* corrupted or unavailable storage → clean store */ }
  return { version: 1, records: {} };
}

function goldenWriteStore(store) {
  try {
    const keys = Object.keys(store.records).sort();
    if (keys.length > DAILY_STORE_HISTORY) {
      keys.slice(0, keys.length - DAILY_STORE_HISTORY).forEach(key => { delete store.records[key]; });
    }
    localStorage.setItem(GOLDEN_STORE_KEY, JSON.stringify({ version: 1, records: store.records }));
  } catch (error) { /* storage full / private mode — gameplay still works in-memory */ }
}

function goldenLoadRecord(dateKey) {
  const store = goldenLoadStore();
  const rec = store.records[dateKey];
  if (!rec || typeof rec !== 'object') return null;
  // Saved under the old move limit: that lockout no longer exists, so resume.
  return rec.status === 'lost' ? { ...rec, status: 'playing' } : rec;
}

function goldenTodayRecord() {
  return goldenLoadRecord(royalTodayKey());
}

function goldenRecordClaimed(rec) {
  return !!rec && (rec.rewardClaimed === true || rec.rewarded === true);
}

function goldenSaveRecord(dateKey, patch) {
  const store = goldenLoadStore();
  const prev = store.records[dateKey] && typeof store.records[dateKey] === 'object' ? store.records[dateKey] : {};
  const src = patch || {};
  const board = Array.isArray(src.board)
    ? src.board.map(row => (Array.isArray(row) ? row.join('') : String(row || '')))
    : (Array.isArray(prev.board) ? prev.board : []);
  const targets = Array.isArray(src.targetWords)
    ? src.targetWords.slice(0, 6).map(w => normalizeWord(String(w || ''))).filter(Boolean)
    : (Array.isArray(prev.targetWords) ? prev.targetWords.slice() : []);
  const found = Array.isArray(src.foundTargets)
    ? src.foundTargets.slice(0, 6).map(w => normalizeWord(String(w || ''))).filter(w => targets.indexOf(w) !== -1)
    : (Array.isArray(prev.foundTargets) ? prev.foundTargets.slice() : []);
  const moveLog = Array.isArray(src.moveLog)
    ? src.moveLog.map(s => (s === 'hit' ? 'hit' : 'step'))
    : (Array.isArray(prev.moveLog) ? prev.moveLog.slice() : []);
  const status = (src.status === 'playing' || src.status === 'won')
    ? src.status
    : (prev.status === 'won' ? 'won' : 'playing');
  // One-way claim marker: once paid, no later write can re-arm the reward.
  // `rewarded` covers days that were auto-paid before the vault claim existed.
  const claimed = goldenRecordClaimed(prev) || !!src.rewardClaimed;
  const next = {
    date: dateKey,
    challengeNo: Math.max(1, Math.floor(Number(src.challengeNo != null ? src.challengeNo : prev.challengeNo) || royalDailyNumber(dateKey))),
    targetWords: targets,
    board,
    foundTargets: found,
    movesUsed: Math.max(0, Math.floor(Number(src.movesUsed != null ? src.movesUsed : prev.movesUsed) || 0)),
    moveLog,
    status,
    streak: Math.max(0, Math.floor(Number(src.streak != null ? src.streak : prev.streak) || 0)),
    medal: src.medal !== undefined ? src.medal : (prev.medal || null),
    reward: Math.max(0, Math.floor(Number(src.reward != null ? src.reward : prev.reward) || 0)),
    rewarded: claimed || !!src.rewarded,
    rewardClaimed: claimed || !!src.rewarded,
    claimedCoins: Math.max(0, Math.floor(Number(prev.claimedCoins || src.claimedCoins) || 0)),
    claimedDiamonds: Math.max(0, Math.floor(Number(prev.claimedDiamonds || src.claimedDiamonds) || 0)),
    refillSeq: Math.max(0, Math.floor(Number(src.refillSeq != null ? src.refillSeq : prev.refillSeq) || 0)),
    startedAt: Number(prev.startedAt) || Date.now(),
    firstMoveAt: Number(prev.firstMoveAt) || Number(src.firstMoveAt) || 0,
    durationMs: Number(prev.durationMs) || Number(src.durationMs) || 0,
    completedAt: Number(prev.completedAt) || Number(src.completedAt) || 0,
    updatedAt: Date.now(),
    solvedAt: Math.max(0, Math.floor(Number(src.solvedAt != null ? src.solvedAt : prev.solvedAt) || 0))
  };
  store.records[dateKey] = next;
  goldenWriteStore(store);
  return next;
}

/* ────────────────────────────────────────────────────────────────
 *  ۳.۱) الماس هر واژه‌ی تازه در چالش شبانه (دفتر کلِ ضدتکرار)
 *      هر واژه فقط یک‌بار برای هر dateKey پاداش می‌دهد؛ رفرش یا پخش
 *      دوباره‌ی معما هرگز نمی‌تواند همان واژه را دوباره‌شماری کند.
 * ──────────────────────────────────────────────────────────────── */
function royalLoadDiamondLedger() {
  try {
    const raw = localStorage.getItem(DIAMOND_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.awarded && typeof parsed.awarded === 'object') {
        return { version: 1, awarded: parsed.awarded };
      }
    }
  } catch (error) { /* corrupted / unavailable storage → clean ledger */ }
  return { version: 1, awarded: {} };
}

function royalWriteDiamondLedger(ledger) {
  try {
    const keys = Object.keys(ledger.awarded).sort();
    if (keys.length > DAILY_STORE_HISTORY) {
      keys.slice(0, keys.length - DAILY_STORE_HISTORY).forEach(key => { delete ledger.awarded[key]; });
    }
    localStorage.setItem(DIAMOND_STORE_KEY, JSON.stringify({ version: 1, awarded: ledger.awarded }));
  } catch (error) { /* storage full / private mode — in-memory state still consistent */ }
}

function royalDiamondEarnedForDate(dateKey) {
  const ledger = royalLoadDiamondLedger();
  const list = ledger.awarded[dateKey];
  return Array.isArray(list) ? list.length : 0;
}

function royalDailyAwardDiamonds(dateKey, newWords) {
  if (!dateKey || !Array.isArray(newWords) || !newWords.length) return 0;
  const ledger = royalLoadDiamondLedger();
  const awarded = Array.isArray(ledger.awarded[dateKey]) ? ledger.awarded[dateKey].slice() : [];
  let fresh = 0;
  for (let i = 0; i < newWords.length; i++) {
    const word = normalizeWord(String(newWords[i] || ''));
    if (!word || awarded.indexOf(word) !== -1) continue;
    awarded.push(word);
    fresh++;
  }
  if (!fresh) return 0;
  ledger.awarded[dateKey] = awarded;
  royalWriteDiamondLedger(ledger);   // دفتر کل پیش از اعتبار دادن ثبت می‌شود
  if (typeof addDiamonds === 'function') addDiamonds(fresh);
  else { state.diamonds = getDiamonds() + fresh; flushProgress(); }
  pendingDiamondDelta += fresh;
  royalSyncDiamondPill();
  royalSpawnDiamondPop(fresh);
  const gemBox = document.getElementById('dailyGemBox');
  if (gemBox && typeof restartAnimationClass === 'function') {
    restartAnimationClass(gemBox, 'is-vault-receiving');
  }
  return fresh;
}

/* ────────────────────────────────────────────────────────────────
 *  ۴) Deterministic 3-word daily Rubik puzzle
 *     Reuses the EXACT campaign placement / filler / scan helpers so the
 *     familiar word-finding loop works with zero learning curve.
 * ──────────────────────────────────────────────────────────────── */
function goldenDateBefore(dateKey) {
  const parts = String(dateKey || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return dateKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() - 1);
  return royalDateKeyOf(d);
}

/* ── Riddle book (js/daily-riddles.js) ─────────────────────────────────────
 * window.CharkhDailyRiddles is the single source of truth for Daily words:
 * a plain { "کلمه": "متن چیستان" } map written by the author. Every key is
 * normalized with the board rules (آ→ا، ي→ی، ك→ک، حذف فاصله/نیم‌فاصله) so
 * natural spelling in the template always matches the board tiles.
 * Only valid 3- and 4-letter keys with a non-empty riddle are kept. */
function normalizeDailyRiddleKey(raw) {
  if (typeof raw !== 'string') return '';
  const compact = raw.replace(/[\s\u200c\u200e\u200f]+/g, '');
  if (!compact) return '';
  return typeof normalizeWord === 'function' ? normalizeWord(compact) : compact;
}

let dailyRiddleBookCache = {
  source: null, count: -1,
  byKey: new Map(), pools: { 3: [], 4: [] }, displayByKey: new Map()
};

function dailyRiddleBook() {
  const source = (typeof window !== 'undefined') ? window.CharkhDailyRiddles : null;
  const usable = !!source && typeof source === 'object' && !Array.isArray(source);
  const rawKeys = usable ? Object.keys(source) : [];
  if (dailyRiddleBookCache.source === source && dailyRiddleBookCache.count === rawKeys.length) {
    return dailyRiddleBookCache;
  }
  const byKey = new Map();
  const pools = { 3: [], 4: [] };
  const displayByKey = new Map();
  rawKeys.forEach(rawKey => {
    const key = normalizeDailyRiddleKey(rawKey);
    if (!key || (key.length !== 3 && key.length !== 4) || byKey.has(key)) return;
    const rawText = source[rawKey];
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    if (!text) return;
    byKey.set(key, text);
    pools[key.length].push(key);
    displayByKey.set(key, String(rawKey).replace(/[\s\u200c\u200e\u200f]+/g, ''));
  });
  dailyRiddleBookCache = { source, count: rawKeys.length, byKey, pools, displayByKey };
  return dailyRiddleBookCache;
}

// املای نمایشی نویسنده برای واژه‌های خاص چیستان (مثلاً «آرش» به‌جای «ارش»)
function dailyRiddleDisplayWord(word) {
  const key = typeof normalizeWord === 'function' ? normalizeWord(String(word || '')) : String(word || '');
  return dailyRiddleBook().displayByKey.get(key) || '';
}

// آیا این واژه یکی از کلیدهای معتبر ۳/۴ حرفی چیستان‌های روزانه است؟
// (مسیر داغ اسکنر: بدون بازسازی دفتر در هر فراخوانی)
function dailyRiddleHasWord(word) {
  const source = (typeof window !== 'undefined') ? window.CharkhDailyRiddles : null;
  if (dailyRiddleBookCache.source !== source) dailyRiddleBook();
  return dailyRiddleBookCache.byKey.has(word);
}

// واژه‌های چیستان فقط وقتی چالش شبانه فعال است (یا پازلش در حال ساخت است)
// برای تشخیص معتبرند؛ کمپین و واژه‌نامه‌ی آن هرگز تغییر نمی‌کنند.
let goldenPuzzleBuildDepth = 0;
function isDailyRiddleDictionaryActive() {
  return !!dailyRuntime.active || goldenPuzzleBuildDepth > 0;
}

// ترتیب ثابت و قطعی هر طول از روی کلیدهای چیستان (فیشر-یتس با seed ثابت)
function goldenRiddleOrder(pool, len) {
  const order = pool.slice();
  const rng = createRng(`charkhvazheh:daily-riddles:order:${len}`);
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return order;
}

// انتخاب قطعی واژه‌های روز از روی چیستان‌ها (دو ۴حرفی + یک ۳حرفی).
// اگر موجودی هر طول کمتر از نیاز باشد null برمی‌گرداند تا انتخاب‌گر به
// واژه‌نامه‌ی پیش‌فرض برگردد. چرخش روزانه تضمین می‌کند تا وقتی موجودی
// «به‌اندازه‌ی کافی بزرگ» است، هیچ واژه‌ای در روزهای اخیر تکرار نشود.
function goldenRiddleTargetWordsFor(dateKey) {
  const book = dailyRiddleBook();
  const need = {};
  GOLDEN_WORD_LENGTHS.forEach(len => { need[len] = (need[len] || 0) + 1; });
  const lengths = Object.keys(need).map(Number);
  for (const len of lengths) {
    if ((book.pools[len] || []).length < need[len]) return null;
  }

  const dayNo = Math.max(0, royalDailyNumber(dateKey) - 1);
  const dayRng = createRng(`charkhvazheh:daily-rubik:${dateKey}:riddles`);
  const picksByLen = {};
  lengths.forEach(len => {
    const order = goldenRiddleOrder(book.pools[len], len);
    const total = order.length;
    const start = (dayNo * need[len]) % total;
    const picks = [];
    for (let k = 0; k < need[len]; k++) picks.push(order[(start + k) % total]);
    // ترتیب واژه‌های هم‌طول هر روز با seed تاریخ جابه‌جا می‌شود
    for (let i = picks.length - 1; i > 0; i--) {
      const j = dayRng.int(i + 1);
      const tmp = picks[i];
      picks[i] = picks[j];
      picks[j] = tmp;
    }
    picksByLen[len] = picks;
  });

  const chosen = [];
  GOLDEN_WORD_LENGTHS.forEach(len => { chosen.push(picksByLen[len].shift()); });
  return chosen;
}

// ۳ واژه‌ی روزمره و قطعی برای امروز (دو ۴حرفی + یک ۳حرفی، بدون تکرار)
function goldenTargetWordsFor(dateKey) {
  // اولویت: چیستان‌های نویسنده در js/daily-riddles.js
  const riddleWords = goldenRiddleTargetWordsFor(dateKey);
  if (riddleWords) return riddleWords;

  // پشتیبان: همان انتخاب‌گر واژه‌نامه‌ی قبلی (وقتی فهرست چیستان‌ها خالی/ناقص است)
  const rng = createRng(`charkhvazheh:daily-rubik:${dateKey}:words`);
  const yesterday = goldenDateBefore(dateKey);
  const yRng = createRng(`charkhvazheh:daily-rubik:${yesterday}:words`);
  let words = pickTargetWords(GOLDEN_WORD_LENGTHS, rng, []);
  const prevWords = pickTargetWords(GOLDEN_WORD_LENGTHS, yRng, []);
  if (prevWords.length === words.length && words.every((w, i) => w === prevWords[i])) {
    const pool = (typeof TARGET_BY_LEN !== 'undefined' && TARGET_BY_LEN[3] && TARGET_BY_LEN[3].length)
      ? TARGET_BY_LEN[3] : [];
    if (pool.length) {
      const pick = pool[rng.int(pool.length)];
      if (words.indexOf(pick) === -1) words[2] = pick;
      else words[2] = pool[(pool.indexOf(pick) + 1) % pool.length];
    }
  }
  return words;
}

function goldenShiftMatrix(cells, axis, index, steps) {
  const N = GOLDEN_SIZE;
  const k = ((steps % N) + N) % N;
  if (!k) return;
  if (axis === 'ROW') {
    const old = cells[index].slice();
    for (let c = 0; c < N; c++) cells[index][(c + k) % N] = old[c];
  } else {
    const old = [];
    for (let r = 0; r < N; r++) old.push(cells[r][index]);
    for (let r = 0; r < N; r++) cells[(r + k) % N][index] = old[r];
  }
}

// آیا با حداکثر `depth` لغزش می‌توان نخستین واژه‌ی هدف را ساخت؟ (جست‌وجوی محدود)
function goldenFirstWordWithinDepth(cells, targetSet, depth) {
  const N = GOLDEN_SIZE;
  function search(letters, left) {
    if (scanLetterMatrix(letters).some(m => targetSet.has(m.word))) return true;
    if (left <= 0) return false;
    for (let a = 0; a < 2; a++) {
      const axis = a === 0 ? 'ROW' : 'COL';
      for (let index = 0; index < N; index++) {
        for (let steps = 1; steps < N; steps++) {
          const next = letters.map(row => row.slice());
          if (axis === 'ROW') {
            for (let c = 0; c < N; c++) next[index][(c + steps) % N] = letters[index][c];
          } else {
            for (let r = 0; r < N; r++) next[(r + steps) % N][index] = letters[r][index];
          }
          if (search(next, left - 1)) return true;
        }
      }
    }
    return false;
  }
  return search(cells.map(row => row.map(cell => cell.letter)), depth);
}

// ساخت پازل روزانه؛ در طول ساخت، واژه‌های چیستان برای اسکنر معتبرند حتی اگر
// این تابع خارج از اجرای زنده‌ی چالش (مثلاً در تست یا بازتولید تخته) صدا زده شود.
function goldenBuildPuzzle(dateKey, targets) {
  goldenPuzzleBuildDepth += 1;
  dailyRuntime.buildDepth += 1;
  try {
    return goldenBuildPuzzleInner(dateKey, targets);
  } finally {
    goldenPuzzleBuildDepth -= 1;
    dailyRuntime.buildDepth -= 1;
  }
}

function goldenBuildPuzzleInner(dateKey, targets) {
  const N = GOLDEN_SIZE;
  const targetSet = new Set(targets);
  let fallback = null;

  for (let attempt = 0; attempt < 90; attempt++) {
    const rng = createRng(`charkhvazheh:daily-rubik:${dateKey}:layout:${attempt}`);
    const cells = emptyCellMatrix(N);
    let placed = true;
    for (const word of targets) {
      if (!placeWord(cells, N, word, rng)) { placed = false; break; }
    }
    if (!placed) continue;

    fillEmptyCells(cells, N, rng, targets);

    // شکستن واژه‌های ناخواسته (همان پالایش مرحله‌های معمولی)
    for (let guard = 0; guard < 24; guard++) {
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
        let fresh = pickCleanFillerLetter(rng, boardLetters, targets);
        for (let retry = 0; fresh === cells[spot.r][spot.c].letter && retry < 6; retry++) {
          fresh = pickCleanFillerLetter(rng, boardLetters, targets);
        }
        cells[spot.r][spot.c] = { letter: fresh, isTarget: false };
        changed = true;
      }
      if (!changed) break;
    }

    // برهم‌زدن دو‌محوره (\(3..5\) لغزش وارون‌پذیر): مسیر حل تضمین‌شده است
    const srng = createRng(`charkhvazheh:daily-rubik:${dateKey}:scramble:${attempt}`);
    const shifts = [];
    let axis = srng() < 0.5 ? 'ROW' : 'COL';
    const count = 3 + srng.int(3);
    for (let i = 0; i < count; i++) {
      const index = srng.int(N);
      const steps = 1 + srng.int(N - 1);
      goldenShiftMatrix(cells, axis, index, steps);
      shifts.push({ axis, index, steps });
      axis = axis === 'ROW' ? 'COL' : 'ROW';
    }

    if (preformedWords(cells, N, targetSet).size) continue;
    if (countOneStepTargetSolves(cells, N, targetSet) > 0) continue;

    const board = cellsToLetterMatrix(cells);
    if (!fallback) fallback = board;
    // نخستین واژه حداکثر با ۳ لغزش ساخته شود ⇒ الماس در ۴–۶ حرکت ممکن است
    if (!goldenFirstWordWithinDepth(cells, targetSet, 3)) continue;
    return board;
  }

  if (fallback) return fallback;
  // پشتیبان نهایی (عملاً دست‌نیافتنی): چیدمان واژه‌ها در ۳ ردیف مجزا
  const cells = emptyCellMatrix(N);
  targets.slice(0, N).forEach((word, row) => {
    for (let k = 0; k < word.length && k < N; k++) {
      cells[row][N - 1 - k] = { letter: word[k], isTarget: true };
    }
  });
  return cellsToLetterMatrix(cells);
}

function goldenMedalForMoves(moves) {
  const m = Math.max(1, Math.floor(Number(moves) || 1));
  if (m <= GOLDEN_DIAMOND_MAX) return 'diamond';
  if (m <= GOLDEN_GOLD_MAX) return 'gold';
  return 'silver';
}

function goldenClaimReward(medal) {
  const key = GOLDEN_MEDALS[medal] ? medal : 'silver';
  return {
    coins: DAILY_REWARD_COINS + (key === 'diamond' ? GOLDEN_DIAMOND_BONUS : 0),
    diamonds: GOLDEN_CLAIM_DIAMONDS[key]
  };
}

// Balance half of a payout; the record's claim marker must already be on disk.
function royalCreditDailyReward(coins, diamonds) {
  // mirrored into the snapshot so the save keeps it while campaign stays parked
  if (state.practiceSnapshot) {
    state.practiceSnapshot.coins = (Number(state.practiceSnapshot.coins) || 0) + coins;
  }
  state.coins += coins;
  addDiamonds(diamonds);   // flushes coins and diamonds together
  royalSyncDiamondPill();
}

function goldenRecordSolved(rec) {
  if (!rec) return false;
  if (rec.status === 'won') return true;
  // closed between the third word and the finale: saved as 'playing' with 3/3
  const targets = Array.isArray(rec.targetWords) ? rec.targetWords : [];
  const found = Array.isArray(rec.foundTargets) ? rec.foundTargets : [];
  return targets.length === 3 && targets.every(word => found.indexOf(word) !== -1);
}

// Launch-time safety net: a past day solved but never claimed can no longer be
// opened, so pay it now. Today's reward stays in its vault.
function royalPayPastVaultRewards() {
  const today = royalTodayKey();
  let days = 0;
  let coins = 0;
  let diamonds = 0;
  Object.keys(goldenLoadStore().records).sort().forEach(dateKey => {
    const rec = goldenLoadRecord(dateKey);
    if (dateKey >= today || !goldenRecordSolved(rec) || goldenRecordClaimed(rec)) return;
    const medal = GOLDEN_MEDALS[rec.medal] ? rec.medal : goldenMedalForMoves(rec.movesUsed);
    const offer = goldenClaimReward(medal);
    goldenSaveRecord(dateKey, {
      status: 'won', medal, reward: offer.coins,
      rewardClaimed: true, claimedCoins: offer.coins, claimedDiamonds: offer.diamonds
    });
    // marker did not reach disk (storage full): pay nothing, retry next launch
    if (!goldenRecordClaimed(goldenLoadRecord(dateKey))) return;
    days += 1;
    coins += offer.coins;
    diamonds += offer.diamonds;
  });
  if (!days) return null;

  royalCreditDailyReward(coins, diamonds);
  if (typeof updateHUD === 'function') updateHUD();
  if (typeof syncMenuHUD === 'function') syncMenuHUD();
  const source = days === 1 ? 'خزانه‌ی شبانه‌ی قبلی' : `${toPersianNum(days)} خزانه‌ی شبانه‌ی قبلی`;
  showToast(`جایزه‌ی ${source} رسید: +${toPersianNum(coins)}\u00a0سکه و +${toPersianNum(diamonds)}\u00a0الماس`, 'gold');
  return { days, coins, diamonds };
}

// What the open vault is holding (or already paid out) for the running day.
function dailyVaultRewardState() {
  if (!dailyRuntime.active || dailyRuntime.status !== 'won') return null;
  const medal = GOLDEN_MEDALS[dailyRuntime.medal] ? dailyRuntime.medal : goldenMedalForMoves(dailyRuntime.movesUsed);
  const claimed = dailyRuntime.rewardClaimed || goldenRecordClaimed(goldenLoadRecord(dailyRuntime.dateKey));
  const offer = goldenClaimReward(medal);
  return {
    dateKey: dailyRuntime.dateKey,
    medal,
    claimed,
    coins: claimed ? (dailyRuntime.claimedCoins || dailyRuntime.reward) : offer.coins,
    diamonds: claimed ? dailyRuntime.claimedDiamonds : offer.diamonds
  };
}

// The only place a daily win pays. Returns null when there is nothing to pay.
function claimDailyVaultReward() {
  const pending = dailyVaultRewardState();
  if (!pending || pending.claimed) return null;

  dailyRuntime.rewarded = true;
  dailyRuntime.rewardClaimed = true;
  dailyRuntime.reward = pending.coins;
  dailyRuntime.claimedCoins = pending.coins;
  dailyRuntime.claimedDiamonds = pending.diamonds;
  goldenPersist();   // the claim marker reaches disk BEFORE any balance moves

  const coinsBefore = state.coins;
  const diamondsBefore = getDiamonds();
  royalCreditDailyReward(pending.coins, pending.diamonds);
  pendingDiamondDelta += pending.diamonds;
  return { coins: pending.coins, diamonds: pending.diamonds, coinsBefore, diamondsBefore };
}

// بهترین مدالی که هنوز ممکن است («روی ریتم فعلی»)
function goldenPaceMedal() {
  if (dailyRuntime.status === 'won') return dailyRuntime.medal || goldenMedalForMoves(dailyRuntime.movesUsed);
  const used = Math.max(0, dailyRuntime.movesUsed);
  if (used <= GOLDEN_DIAMOND_MAX) return 'diamond';
  if (used <= GOLDEN_GOLD_MAX) return 'gold';
  return 'silver';
}

// Move strip of fixed maximum width: long games are bucketed so every hit survives.
function goldenCompactLog(moveLog) {
  const log = Array.isArray(moveLog) ? moveLog : [];
  if (log.length <= GOLDEN_STRIP_SLOTS) return log.slice();
  const out = [];
  for (let i = 0; i < GOLDEN_STRIP_SLOTS; i++) {
    const from = Math.floor(i * log.length / GOLDEN_STRIP_SLOTS);
    const to = Math.floor((i + 1) * log.length / GOLDEN_STRIP_SLOTS);
    out.push(log.slice(from, to).indexOf('hit') !== -1 ? 'hit' : 'step');
  }
  return out;
}

// Consecutive winning days strictly before `dateKey`
function goldenStreakBefore(dateKey) {
  const store = goldenLoadStore();
  const parts = String(dateKey).split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return 0;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  let streak = 0;
  for (let i = 0; i < 400; i++) {
    d.setDate(d.getDate() - 1);
    const rec = store.records[royalDateKeyOf(d)];
    if (rec && rec.status === 'won') streak += 1;
    else break;
  }
  return streak;
}

function goldenBoardFromRecord(record, targets) {
  if (!record || !Array.isArray(record.board) || record.board.length !== GOLDEN_SIZE) return null;
  const board = [];
  for (let r = 0; r < GOLDEN_SIZE; r++) {
    const raw = record.board[r];
    const text = Array.isArray(raw) ? raw.join('') : String(raw || '');
    if (text.length !== GOLDEN_SIZE) return null;
    const chars = text.split('');
    if (chars.some(ch => !ch || ch === ' ')) return null;
    board.push(chars);
  }
  // integrity: every remaining target word's letters must still exist on the board
  const counts = {};
  board.forEach(row => row.forEach(ch => { counts[ch] = (counts[ch] || 0) + 1; }));
  const remaining = targets.filter(w => (record.foundTargets || []).indexOf(w) === -1);
  const need = {};
  remaining.forEach(word => word.split('').forEach(ch => { need[ch] = (need[ch] || 0) + 1; }));
  const keys = Object.keys(need);
  for (let i = 0; i < keys.length; i++) {
    if ((counts[keys[i]] || 0) < need[keys[i]]) return null;
  }
  return board;
}

/* ────────────────────────────────────────────────────────────────
 *  ۵) Daily runtime — flags + deterministic refill hook
 * ──────────────────────────────────────────────────────────────── */
function isDailyMode() {
  return !!dailyRuntime.active;
}

function isDailyGoldenActive() {
  return !!dailyRuntime.active;
}

function isDailyGoldenFinished() {
  return !!dailyRuntime.active && !!dailyRuntime.finished;
}

// Deterministic refill RNG consumed by planSolvableRefill() in board-engine.js
function goldenResetRefillRng() {
  goldenRefillRng = dailyRuntime.active
    ? createRng(`charkhvazheh:daily-rubik:${dailyRuntime.dateKey}:refill:${dailyRuntime.movesUsed}:${dailyRuntime.refillSeq}`)
    : null;
}

function dailyRefillRand() {
  return goldenRefillRng ? goldenRefillRng() : Math.random();
}

function royalSyncDailyCoins() {
  // موجودی زنده (پاداش شبانه، خرید فروشگاه یا خرج قدرت‌ها) در snapshot آینه
  // می‌شود تا هنگام خروج هیچ سکه‌ای گم یا دوباره‌شماری نشود
  if (dailyRuntime.active && state.practiceSnapshot) {
    state.practiceSnapshot.coins = state.coins;
  }
}

// Persist today's exact state. `boardMatrix` lets the fresh-puzzle path save the
// deterministic board BEFORE it is installed into state.grid (campaign-safe).
function goldenPersist(boardMatrix) {
  const dateKey = dailyRuntime.dateKey || royalTodayKey();
  const source = Array.isArray(boardMatrix) ? boardMatrix : state.grid;
  const board = source.map(row => row.map(cell => {
    const ch = (typeof cell === 'string') ? cell : (cell && cell.letter) || ' ';
    return ch || ' ';
  }).join(''));
  goldenSaveRecord(dateKey, {
    challengeNo: dailyRuntime.challengeNo,
    targetWords: dailyRuntime.targetWords,
    board,
    foundTargets: dailyRuntime.foundTargets,
    movesUsed: dailyRuntime.movesUsed,
    moveLog: dailyRuntime.moveLog,
    status: dailyRuntime.status,
    streak: dailyRuntime.streak,
    medal: dailyRuntime.medal,
    reward: dailyRuntime.reward,
    rewarded: dailyRuntime.rewarded,
    rewardClaimed: dailyRuntime.rewardClaimed,
    claimedCoins: dailyRuntime.claimedCoins,
    claimedDiamonds: dailyRuntime.claimedDiamonds,
    refillSeq: dailyRuntime.refillSeq,
    firstMoveAt: dailyRuntime.firstMoveAt,
    durationMs: dailyRuntime.durationMs,
    completedAt: dailyRuntime.completedAt,
    solvedAt: dailyRuntime.solvedAt
  });
}

// Restore today's exact board/moves/log or create a fresh deterministic puzzle
function goldenRestoreOrCreate(dateKey) {
  const targets = dailyRuntime.targetWords;
  const saved = goldenLoadRecord(dateKey);
  const savedSamePuzzle = saved &&
    Array.isArray(saved.targetWords) && saved.targetWords.length === targets.length &&
    saved.targetWords.every((w, i) => w === targets[i]);
  const savedBoard = savedSamePuzzle ? goldenBoardFromRecord(saved, targets) : null;

  if (savedBoard) {
    const found = (Array.isArray(saved.foundTargets) ? saved.foundTargets : [])
      .filter(w => targets.indexOf(w) !== -1);
    const moveLog = (Array.isArray(saved.moveLog) ? saved.moveLog : [])
      .map(s => (s === 'hit' ? 'hit' : 'step'));
    const movesUsed = Math.max(moveLog.length, Math.floor(Number(saved.movesUsed) || 0));
    while (moveLog.length < movesUsed) moveLog.push('step');
    const allFound = found.length === targets.length;
    // 'won' is only ever derived from the three solved words
    const status = allFound ? 'won' : 'playing';

    dailyRuntime.board = savedBoard;
    dailyRuntime.foundTargets = found;
    dailyRuntime.movesUsed = movesUsed;
    dailyRuntime.moveLog = moveLog;
    dailyRuntime.status = status;
    dailyRuntime.streak = Math.max(0, Math.floor(Number(saved.streak) || 0));
    dailyRuntime.medal = status === 'won'
      ? (GOLDEN_MEDALS[saved.medal] ? saved.medal : goldenMedalForMoves(movesUsed))
      : null;
    dailyRuntime.reward = Math.max(0, Math.floor(Number(saved.reward) || 0));
    dailyRuntime.rewarded = goldenRecordClaimed(saved);
    dailyRuntime.rewardClaimed = dailyRuntime.rewarded;
    dailyRuntime.claimedCoins = Math.max(0, Math.floor(Number(saved.claimedCoins) || 0));
    dailyRuntime.claimedDiamonds = Math.max(0, Math.floor(Number(saved.claimedDiamonds) || 0));
    dailyRuntime.refillSeq = Math.max(0, Math.floor(Number(saved.refillSeq) || 0));
    dailyRuntime.solvedAt = Math.max(0, Math.floor(Number(saved.solvedAt) || 0));
    // Older in-progress records use their persisted start, never a fresh timer.
    dailyRuntime.firstMoveAt = Number(saved.firstMoveAt) || (movesUsed > 0 ? Number(saved.startedAt) || 0 : 0);
    dailyRuntime.durationMs = Number(saved.durationMs) || 0;
    dailyRuntime.completedAt = Number(saved.completedAt) || 0;
    goldenPersist(savedBoard);   // re-normalize the stored record (integrity-checked)
    return;
  }

  const board = goldenBuildPuzzle(dateKey, targets);
  dailyRuntime.board = board;
  dailyRuntime.foundTargets = [];
  dailyRuntime.movesUsed = 0;
  dailyRuntime.moveLog = [];
  dailyRuntime.status = 'playing';
  dailyRuntime.streak = goldenStreakBefore(dateKey);
  dailyRuntime.medal = null;
  dailyRuntime.reward = 0;
  dailyRuntime.leaguePoints = 0;
  dailyRuntime.rewarded = false;
  dailyRuntime.rewardClaimed = false;
  dailyRuntime.claimedCoins = 0;
  dailyRuntime.claimedDiamonds = 0;
  dailyRuntime.refillSeq = 0;
  dailyRuntime.solvedAt = 0;
  dailyRuntime.firstMoveAt = 0;
  dailyRuntime.durationMs = 0;
  dailyRuntime.completedAt = 0;
  goldenPersist(board);   // persist the fresh board immediately (refresh-safe)
}

// Install the daily board as the live 4×4 grid (campaign state stays in practiceSnapshot)
function goldenInstallBoard(letters, foundTargets) {
  if (typeof setBoardDimensions === 'function') setBoardDimensions(GOLDEN_SIZE, GOLDEN_SIZE);
  else gridSize = GOLDEN_SIZE;
  state.level = DAILY_MODE_LEVEL;
  state.boardNonce = (Number(state.boardNonce) || 0) + 1;
  state.targetWords = dailyRuntime.targetWords.slice();
  state.foundTargets = new Set(foundTargets || []);
  state.scoredSignatures = new Set();
  state.claimedWords = new Set(state.foundTargets);
  state.revealedClues = {};
  state.levelScore = 0;
  // NOTE: levelWords / levelLongWords / stageBonusWords / recentWords belong to
  // the campaign stage summary and are never touched here, so the campaign
  // progress restored on exit stays 100% intact.
  state.mode = 'IDLE';
  state.inputLocked = false;
  state.cascadeDepth = 0;
  // ورود به چالش شبانه/نشستن تخته‌ی تازه: راهنما و بنر کهنه‌ی کمپین کاملاً پاک می‌شود
  if (typeof clearHintUI === 'function') clearHintUI();
  else state.hint = null;
  state.drag.active = false;
  state.drag.axis = null;
  state.drag.index = -1;
  state.drag.offsetPx = 0;
  state.particles.length = 0;
  state.floatingTexts.length = 0;
  state.grid = letters.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));

  if (typeof resetCombo === 'function') resetCombo();
  if (typeof fxReset === 'function') fxReset();
  if (typeof resetTargetPraiseState === 'function') resetTargetPraiseState();
  if (typeof slotRevealQueue !== 'undefined') slotRevealQueue = 0;
  // force the campaign objective slots to rebuild for the 3 daily target words
  if (typeof goalSlotsSignature !== 'undefined') goalSlotsSignature = '\u0000';
  if (typeof buildObjectiveSlots === 'function') buildObjectiveSlots();
  if (typeof resizeCanvas === 'function') resizeCanvas();
  if (typeof positionFeedbackZones === 'function') positionFeedbackZones();
  if (typeof updateHUD === 'function') updateHUD();
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();
}

function goldenFinishDay() {
  const solved = dailyRuntime.targetWords.filter(word => state.foundTargets.has(word));
  if (dailyRuntime.targetWords.length !== 3 || solved.length !== 3) return;
  dailyRuntime.foundTargets = solved;
  if (dailyRuntime.status === 'won' && dailyRuntime.finished) return;
  const dateKey = dailyRuntime.dateKey || royalTodayKey();
  dailyRuntime.finished = true;
  dailyRuntime.status = 'won';
  state.inputLocked = true;
  state.mode = 'IDLE';

  const medal = goldenMedalForMoves(dailyRuntime.movesUsed);
  dailyRuntime.medal = medal;
  dailyRuntime.streak = goldenStreakBefore(dateKey) + 1;
  const completedAt = Date.now();
  dailyRuntime.completedAt = completedAt;
  dailyRuntime.durationMs = Math.max(1000, completedAt - dailyRuntime.firstMoveAt);
  dailyRuntime.solvedAt = completedAt;

  // The reward only waits inside the vault here; claimDailyVaultReward() pays it.
  if (!dailyRuntime.rewardClaimed) dailyRuntime.reward = goldenClaimReward(medal).coins;

  // legacy solved-day record → leaderboard score + menu medallion
  royalSaveRecord(dateKey, { moves: dailyRuntime.movesUsed, seconds: 1, solvedAt: Date.now() });
  if (typeof SFX !== 'undefined' && SFX && typeof SFX.targetChime === 'function') SFX.targetChime(3, 0);

  goldenPersist();
  // چالش روزانه → لیگ هفتگی: +۴۰۰ فقط در اولین حلِ روز؛ چیپ نتیجه همان مقدار را نشان می‌دهد
  dailyRuntime.leaguePoints = typeof onLeagueDailyComplete === 'function'
    ? Math.max(0, Math.floor(Number(onLeagueDailyComplete(dateKey)) || 0))
    : 0;
  const player = getDailyPlayerIdentity();
  submitDailyLeaderboardScore(dateKey, {
    id: player.id, name: player.name,
    movesUsed: dailyRuntime.movesUsed,
    durationMs: dailyRuntime.durationMs,
    completedAt: dailyRuntime.completedAt,
    medal: dailyRuntime.medal, isCurrentUser: true
  }).then(() => {
    if (dailyLeaderboardView.tab === 'leaderboard') refreshTonightLeaderboard();
  }).catch(() => {
    dailyLeaderboardView.submitError = true;
    if (dailyLeaderboardView.tab === 'leaderboard') refreshTonightLeaderboard();
  });
  royalRefreshMedallion();
}

// Called by ui-input.js right after applyCyclicShift (before resolveBoardScan)
function noteDailyMove() {
  if (!dailyRuntime.active || dailyRuntime.finished) return null;
  if (!dailyRuntime.firstMoveAt) dailyRuntime.firstMoveAt = Date.now();
  dailyRuntime.movesUsed += 1;
  dailyRuntime.refillSeq = 0;
  goldenResetRefillRng();
  // Exactly what collectNewMatches() (daily filter) will score this slide
  const hit = (typeof collectNewMatches === 'function' && collectNewMatches().length > 0);
  dailyRuntime.moveLog.push(hit ? 'hit' : 'step');
  goldenPersist();
  goldenUpdateDailyHud();
  return hit ? 'hit' : 'step';
}

// Called by finishCascade() once the slide's shatter + refill have fully settled
function onDailyCascadeSettled() {
  if (!dailyRuntime.active) return;
  const beforeTargets = dailyRuntime.foundTargets.slice();
  const before = beforeTargets.length;
  const found = dailyRuntime.targetWords.filter(w => state.foundTargets.has(w));
  dailyRuntime.foundTargets = found;
  // هر واژه‌ی هدف تازه در چالش شبانه ← +۱ الماس (محافظت‌شده به‌ازای dateKey+واژه)
  const newlyFound = found.filter(w => beforeTargets.indexOf(w) === -1);
  if (newlyFound.length) {
    const dateKey = dailyRuntime.dateKey || royalTodayKey();
    royalDailyAwardDiamonds(dateKey, newlyFound);
    // هر واژه‌ی هدف یک پیستون گاوصندوق را باز می‌کند (۱ → ۲ → ۳)
    vaultRuntime.lastWord = newlyFound[newlyFound.length - 1];
    vaultUnlockTo(found.length, { animate: true });
    if (newlyFound.indexOf(dailyRuntime.targetWords[dailyRuntime.riddleIndex]) !== -1) {
      const next = goldenFirstUnsolvedIndex();
      if (next !== -1) dailyRuntime.riddleIndex = next;
    }
  }
  if (found.length > before && dailyRuntime.moveLog.length) {
    dailyRuntime.moveLog[dailyRuntime.moveLog.length - 1] = 'hit';
  }
  dailyRuntime.refillSeq += 1;

  // Win is finalized by onDailyPuzzleSolved() → goldenFinishDay() inside the
  // normal campaign victory celebration. Nothing else ever closes the day.
  goldenPersist();
  goldenUpdateDailyHud();
}

// Campaign victory pipeline hooks — daily win is handled via handleDailyVictory
function onDailyPuzzleSolved() {
  if (dailyRuntime.active) goldenFinishDay();
}

function handleDailyVictory() {
  if (!dailyRuntime.active) return false;
  goldenFinishDay();
  goldenOpenResultModal();
  return true;
}

/* ────────────────────────────────────────────────────────────────
 *  ۶) Daily HUD — header pill and objective meta strip
 * ──────────────────────────────────────────────────────────────── */
function goldenUpdateDailyHud() {
  goldenRenderRiddle();
  royalSyncDiamondPill();
}

function goldenPaceLabel(medal) {
  const { label, maxMoves } = GOLDEN_MEDALS[medal];
  return maxMoves ? `${label} ≤ ${toPersianNum(maxMoves)}` : label;
}

/* ────────────────────────────────────────────────────────────────
 *  ۶.۰.۱) Royal Riddle Terminal — lock N ↔ riddle N ↔ code well N
 *  Data source: window.CharkhDailyRiddles (js/daily-riddles.js) —
 *  { word: riddle }. Keys are normalized with the board rules, so «آ»,
 *  Arabic «ي»/«ك» and ZWNJ/whitespace match automatically. A function
 *  (word, { index, dateKey }) => riddle is still accepted as a legacy hook.
 *  The strip shows two lines and clips the rest, so keep each riddle to
 *  about 65 characters (≈70 fit at 320px).
 * ──────────────────────────────────────────────────────────────── */
const DAILY_RIDDLE_FALLBACK = 'واژه‌ی پنهانِ خزانه را کشف کن';

function dailyRiddleFor(word, index) {
  const source = typeof window !== 'undefined' ? window.CharkhDailyRiddles : null;
  let text = '';
  try {
    if (typeof source === 'function') {
      text = source(word, { index, dateKey: dailyRuntime.dateKey });
    } else if (word) {
      const key = normalizeDailyRiddleKey(String(word));
      text = dailyRiddleBook().byKey.get(key) || '';
    }
  } catch (error) { /* a broken riddle source must never break the puzzle */ }
  text = typeof text === 'string' ? text.trim() : '';
  return text || DAILY_RIDDLE_FALLBACK;
}

function goldenFirstUnsolvedIndex() {
  return dailyRuntime.targetWords.findIndex(word => dailyRuntime.foundTargets.indexOf(word) === -1);
}

function goldenRenderRiddle() {
  const words = dailyRuntime.targetWords;
  if (!words.length) return;
  const active = Math.max(0, Math.min(words.length - 1, dailyRuntime.riddleIndex));

  const textEl = document.getElementById('dailyRiddleText');
  const text = dailyRiddleFor(words[active], active);
  if (textEl && textEl.textContent !== text) textEl.textContent = text;

  const host = document.getElementById('hudGoalSlots');
  if (host && typeof host.querySelectorAll === 'function') {
    host.querySelectorAll('.obj-word').forEach(group => {
      const isActive = group.dataset.word === words[active];
      group.classList.toggle('is-selected', isActive);
      if (typeof group.setAttribute === 'function') {
        group.setAttribute('role', 'button');
        group.setAttribute('tabindex', '0');
        group.setAttribute('aria-pressed', String(isActive));
      }
    });
  }
}

function goldenSelectRiddle(index) {
  if (!dailyRuntime.active || index < 0 || index >= dailyRuntime.targetWords.length) return;
  dailyRuntime.riddleIndex = index;
  goldenRenderRiddle();
}

function goldenSelectRiddleFromEvent(event) {
  if (!dailyRuntime.active) return false;
  const target = event && event.target;
  const group = target && typeof target.closest === 'function' ? target.closest('.obj-word') : null;
  if (!group) return false;
  const index = dailyRuntime.targetWords.indexOf(group.dataset.word);
  if (index === -1) return false;
  goldenSelectRiddle(index);
  return true;
}

/* ────────────────────────────────────────────────────────────────
 *  ۶.۱) Royal Diamond Pill — HUD sync, jewel pop, return celebration
 * ──────────────────────────────────────────────────────────────── */
function royalSyncDiamondPill() {
  const formatted = toPersianNum(getDiamonds());
  const count = document.getElementById('menuDiamondCount');
  if (count) count.textContent = formatted;
  const hudCount = document.getElementById('hudDiamonds');
  if (hudCount) hudCount.textContent = formatted;
}

function royalSpawnDiamondPop(gain) {
  const host = document.getElementById('dailyObjectiveMeta');
  if (!host || typeof host.appendChild !== 'function' || typeof document.createElement !== 'function') return;
  const pop = document.createElement('span');
  pop.className = 'diamond-jewel-pop';
  pop.setAttribute('aria-hidden', 'true');
  pop.innerHTML = '<svg viewBox="0 0 40 40" aria-hidden="true"><use href="#icoRoyalDiamond"/></svg><b>+'
    + toPersianNum(gain) + '</b>';
  host.appendChild(pop);
  setTimeout(() => { if (typeof pop.remove === 'function') pop.remove(); }, 1100);
}

function installRoyalDiamondHUD() {
  if (royalDiamondHudInstalled || typeof syncMenuHUD !== 'function') return;
  royalDiamondHudInstalled = true;
  const render = syncMenuHUD;
  syncMenuHUD = function () {
    render();
    royalSyncDiamondPill();
  };
  royalSyncDiamondPill();
}

function royalCelebrateDiamondReturn() {
  const delta = Math.max(0, Math.floor(pendingDiamondDelta));
  if (!delta) return;
  pendingDiamondDelta = 0;
  const pill = document.getElementById('menuDiamondPill');
  const num = document.getElementById('menuDiamondCount');
  const tag = document.getElementById('menuDiamondDelta');
  const target = getDiamonds();
  const start = Math.max(0, target - delta);

  if (pill) {
    pill.classList.remove('is-celebrating');
    void pill.offsetWidth;
    pill.classList.add('is-celebrating');
    setTimeout(() => pill.classList.remove('is-celebrating'), 1650);
  }
  if (num) {
    const steps = Math.min(delta, 12);
    const stepMs = 70;
    let step = 0;
    const tick = () => {
      step++;
      const shown = step >= steps ? target : start + Math.round((delta * step) / steps);
      num.textContent = toPersianNum(shown);
      if (step < steps) setTimeout(tick, stepMs);
    };
    num.textContent = toPersianNum(start);
    setTimeout(tick, 120);
  }
  if (tag) {
    tag.textContent = `+${toPersianNum(delta)}`;
    tag.classList.remove('is-visible');
    void tag.offsetWidth;
    tag.classList.add('is-visible');
    setTimeout(() => {
      tag.classList.remove('is-visible');
      tag.textContent = '';
    }, 1650);
  }
}

function royalSetDiamondPopover(open) {
  const popover = document.getElementById('menuDiamondPopover');
  const backdrop = document.getElementById('menuDiamondBackdrop');
  const pill = document.getElementById('menuDiamondPill');
  if (!popover) return;
  const show = !!open;
  popover.classList.toggle('hidden', !show);
  if (backdrop) backdrop.classList.toggle('hidden', !show);
  if (pill) pill.setAttribute('aria-expanded', String(show));
  if (show) {
    const cta = document.getElementById('diamondDailyCta');
    const rec = goldenLoadRecord(royalTodayKey());
    const played = !!rec && rec.status === 'won';
    if (cta) cta.classList.toggle('hidden', played);
  }
}

function installRoyalDiamondReturnHook() {
  if (royalDiamondScreenHookInstalled || typeof showScreen !== 'function') return;
  royalDiamondScreenHookInstalled = true;
  const baseShowScreen = showScreen;
  showScreen = function (name) {
    if (name !== 'menu') royalSetDiamondPopover(false);
    const enteringMenu = name === 'menu' && typeof activeScreen !== 'undefined' && activeScreen !== 'menu';
    baseShowScreen(name);
    if (enteringMenu) royalCelebrateDiamondReturn();
  };
}

/* ────────────────────────────────────────────────────────────────
 *  ۶.۵) Royal Persian Vault Door — Daily-only 3D safe runtime
 *  Every visual/class here activates only while Daily mode is active.
 *  During gameplay the door wrapper stays transform-free so canvas
 *  pointer math (getBoundingClientRect) remains pixel-exact.
 * ──────────────────────────────────────────────────────────────── */
const vaultRuntime = {
  timers: [],
  opening: false,
  opened: false,
  dateKey: null,
  lastWord: null,       // the word cracked most recently: its plaque flares first
  socketObserver: null,
  claiming: false,      // the collection burst is running
  particles: []
};

// Win choreography (ms from the third word). The CSS in game.css follows these.
// Three beats that never overlap: unlatch → door swing → reward pop-in.
const VAULT_DOOR_AT = 240;      // unlatch beat ends, the door breaks away
const VAULT_OPEN_AT = 880;      // the 620ms swing has cleared the frame
const VAULT_LOOT_AT = 880;      // only then do the rewards pop in
const VAULT_COINS = 5;          // claim burst: 8 particles in total
const VAULT_GEMS = 3;
const VAULT_COIN_GAP = 110;
const VAULT_COIN_FLIGHT = 640;
const VAULT_BURST_MS = VAULT_COIN_GAP * (VAULT_COINS - 1) + VAULT_COIN_FLIGHT;
const VAULT_RESULT_DELAY = 950; // after the last coin lands

function vaultEl(id) {
  return (typeof document !== 'undefined' && document && typeof document.getElementById === 'function')
    ? document.getElementById(id)
    : null;
}

function vaultGameScreen() {
  return vaultEl('game-screen');
}

function vaultIsActive() {
  const game = vaultGameScreen();
  return !!(game && game.classList && game.classList.contains('is-daily-vault'));
}

// The receiver sockets stay on the cabinet wall while the bolts ride the door,
// so copy each bolt's layout height. offsetTop ignores the swing and pull-back.
function vaultAlignSockets() {
  const cabinet = vaultEl('vaultStage');
  const sockets = vaultEl('vaultStrikes');
  if (!vaultIsActive() || !cabinet || !sockets || !sockets.children) return;
  document.querySelectorAll('.vault-deadbolt').forEach((bolt, i) => {
    let y = bolt.offsetTop;
    for (let el = bolt.offsetParent; el && el !== cabinet; el = el.offsetParent) {
      y += el.offsetTop + el.clientTop;
    }
    if (sockets.children[i]) sockets.children[i].style.top = y + 'px';
  });
}

// The bolts only move relative to the cabinet when the keypad area resizes.
function vaultWatchSockets() {
  if (vaultRuntime.socketObserver || typeof ResizeObserver !== 'function') return;
  const stage = document.querySelector('#game-screen .board-stage');
  if (!stage) return;
  vaultRuntime.socketObserver = new ResizeObserver(vaultAlignSockets);
  vaultRuntime.socketObserver.observe(stage);
}

function vaultClearTimers() {
  for (let i = 0; i < vaultRuntime.timers.length; i++) {
    clearTimeout(vaultRuntime.timers[i]);
  }
  vaultRuntime.timers.length = 0;
}

function vaultLater(fn, ms) {
  const id = setTimeout(() => {
    const index = vaultRuntime.timers.indexOf(id);
    if (index !== -1) vaultRuntime.timers.splice(index, 1);
    fn();
  }, ms);
  vaultRuntime.timers.push(id);
  return id;
}

function vaultSetBoltState(count) {
  const unlocked = Math.max(0, Math.min(3, Math.floor(Number(count) || 0)));
  const game = vaultGameScreen();
  if (game && game.dataset) game.dataset.vaultUnlocked = String(unlocked);
  // Each gem belongs to its own lock, so solving word 2 first lights gem 2;
  // the door deadbolts and handle still advance by count.
  for (let i = 1; i <= 3; i++) {
    const bolt = vaultEl('vaultBolt' + i);
    const word = dailyRuntime.targetWords[i - 1];
    const cracked = unlocked >= 3 || (word ? dailyRuntime.foundTargets.indexOf(word) !== -1 : i <= unlocked);
    if (bolt && bolt.classList) bolt.classList.toggle('is-unlocked', cracked);
  }
  return unlocked;
}

function vaultReset() {
  vaultClearTimers();
  vaultRuntime.opening = false;
  vaultRuntime.opened = false;
  vaultRuntime.dateKey = null;
  vaultRuntime.lastWord = null;
  vaultRuntime.claiming = false;
  vaultClearParticles();
  if (typeof thawBoardLoop === 'function') thawBoardLoop();
  const game = vaultGameScreen();
  if (game && game.classList) {
    game.classList.remove('is-daily-vault', 'is-vault-unlatching', 'is-vault-opening', 'is-vault-open',
      'is-vault-reward', 'is-vault-instant');
  }
  const coinBox = vaultEl('coinBox');
  if (coinBox && coinBox.classList) coinBox.classList.remove('is-vault-receiving');
  const gemBox = vaultEl('dailyGemBox');
  if (gemBox && gemBox.classList) gemBox.classList.remove('is-vault-receiving');
  const gemToast = vaultEl('vaultGemToast');
  if (gemToast && gemToast.classList) gemToast.classList.remove('is-show');
  if (game && game.dataset) game.dataset.vaultUnlocked = '0';
  for (let i = 1; i <= 3; i++) {
    const bolt = vaultEl('vaultBolt' + i);
    if (bolt && bolt.classList) bolt.classList.remove('is-unlocked');
  }
  const handle = vaultEl('vaultHandle');
  if (handle && handle.classList) handle.classList.remove('is-unlatched');
  // Force the closed state to paint instantly before the vault can re-open.
  if (game && typeof game.offsetWidth === 'number') void game.offsetWidth;
}

function vaultActivate(foundCount, status) {
  vaultReset();
  const game = vaultGameScreen();
  if (!game || !game.classList) return;
  game.classList.add('is-daily-vault');
  // decode the treasury bitmap during play, not on the opening frame
  const art = vaultEl('vaultTreasuryArt');
  if (art && typeof art.decode === 'function') art.decode().catch(() => {});
  vaultWatchSockets();
  vaultAlignSockets();
  const count = Math.max(0, Math.min(3, Math.floor(Number(foundCount) || 0)));
  vaultSetBoltState(count);
  if (status === 'won') {
    vaultSetBoltState(3);
    const handle = vaultEl('vaultHandle');
    if (handle && handle.classList) handle.classList.add('is-unlatched');
    game.classList.add('is-vault-open', 'is-vault-instant');
    vaultRuntime.opened = true;
    if (typeof freezeBoardLoop === 'function') freezeBoardLoop();
  }
  if (typeof game.offsetWidth === 'number') void game.offsetWidth;
}

function vaultUnlockTo(count, options) {
  if (!vaultIsActive()) return 0;
  const opts = options || {};
  const game = vaultGameScreen();
  const prev = Math.max(0, Math.min(3, Math.floor(Number(game && game.dataset && game.dataset.vaultUnlocked) || 0)));
  const next = vaultSetBoltState(count);
  if (opts.animate && next > prev) {
    for (let n = prev + 1; n <= next; n++) {
      const step = n - prev - 1;
      const play = () => {
        if (typeof SFX !== 'undefined' && SFX && typeof SFX.playVaultBoltUnlock === 'function') {
          SFX.playVaultBoltUnlock(n);
        }
      };
      if (step === 0) play();
      else vaultLater(play, step * 110);
    }
    if (typeof triggerHaptic === 'function') triggerHaptic(next >= 3 ? 'success' : 'medium');
  }
  return next;
}

function scheduleDailyVaultVictory() {
  if (!dailyRuntime.active || !vaultIsActive()) return false;
  if (vaultRuntime.opening || vaultRuntime.opened) return false;
  const dateKey = dailyRuntime.dateKey;
  const game = vaultGameScreen();
  vaultRuntime.opening = true;
  vaultRuntime.dateKey = dateKey;
  vaultSetBoltState(3);
  const handle = vaultEl('vaultHandle');
  if (handle && handle.classList) handle.classList.add('is-unlatched');
  const slots = vaultEl('hudGoalSlots');
  if (slots && typeof slots.querySelectorAll === 'function') {
    slots.querySelectorAll('.obj-word').forEach(group => {
      group.classList.toggle('is-vault-final', group.dataset.word === vaultRuntime.lastWord);
    });
  }

  const beat = (ms, fn) => vaultLater(() => {
    if (!dailyRuntime.active || dailyRuntime.dateKey !== dateKey) return;
    fn();
  }, ms);
  const swing = () => {
    if (game && game.classList) game.classList.add('is-vault-opening');
    if (typeof SFX !== 'undefined' && SFX && typeof SFX.playVaultDoorOpen === 'function') {
      SFX.playVaultDoorOpen();
    }
    if (typeof triggerHaptic === 'function') triggerHaptic('heavy');
  };
  const settle = () => {
    if (game && game.classList) {
      game.classList.add('is-vault-open');
      // the swing is over: drop its will-change / containment hints
      game.classList.remove('is-vault-unlatching', 'is-vault-opening');
    }
    vaultRuntime.opened = true;
    vaultRuntime.opening = false;
  };

  // Nothing but the vault may paint from here on: park both canvas loops.
  if (typeof freezeBoardLoop === 'function') freezeBoardLoop();
  if (typeof fxReset === 'function') fxReset();
  if (typeof resetCombo === 'function') resetCombo();   // fever glow loops behind the door

  // 1) Unlatch beat: plaque pop, gem, third bolt, lever and seam gleam.
  if (game && game.classList) game.classList.add('is-vault-unlatching');
  if (typeof SFX !== 'undefined' && SFX && typeof SFX.playVaultUnlatch === 'function') {
    SFX.playVaultUnlatch();
  }

  if (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) {
    beat(VAULT_DOOR_AT, () => {
      if (game && game.classList) game.classList.add('is-vault-instant');
      swing();
      settle();
      vaultShowLoot();
    });
    return true;
  }
  // 2) Door swing-away → 3) treasure showcase. No modal until the claim.
  beat(VAULT_DOOR_AT, swing);
  beat(VAULT_OPEN_AT, settle);
  beat(VAULT_LOOT_AT, vaultShowLoot);
  return true;
}

// Fill the in-chamber showcase from the day's reward state.
function vaultRenderLoot() {
  const reward = dailyVaultRewardState();
  const loot = vaultEl('vaultLoot');
  if (!reward || !loot) return null;
  loot.dataset.medal = reward.medal;
  const set = (id, text) => {
    const el = vaultEl(id);
    if (el) el.textContent = text;
  };
  set('vaultLootMedal', `مدال ${GOLDEN_MEDALS[reward.medal].label}`);
  set('vaultLootCoins', `+${toPersianNum(reward.coins)}`);
  set('vaultLootDiamonds', `+${toPersianNum(reward.diamonds)}`);
  const gemPlaque = vaultEl('vaultGemPlaque');
  if (gemPlaque) gemPlaque.hidden = reward.diamonds <= 0;   // days paid before the claim flow
  // while the coins are still flying the (disabled) claim button keeps its spot
  const done = reward.claimed && !vaultRuntime.claiming;
  const claimBtn = vaultEl('vaultClaimBtn');
  if (claimBtn) {
    claimBtn.hidden = done;
    claimBtn.disabled = reward.claimed;
  }
  const badge = vaultEl('vaultLootBadge');
  if (badge) badge.hidden = !done;
  const resultBtn = vaultEl('vaultResultBtn');
  if (resultBtn) resultBtn.hidden = !done;
  return reward;
}

function vaultShowLoot() {
  const game = vaultGameScreen();
  const reward = vaultRenderLoot();
  if (!reward || !game || !game.classList) return false;
  game.classList.add('is-vault-reward');
  const button = vaultEl(reward.claimed ? 'vaultResultBtn' : 'vaultClaimBtn');
  if (button && typeof button.focus === 'function') {
    // focusing now would force a style flush on top of the one this frame already owes
    const focus = () => button.focus({ preventScroll: true });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    else focus();
  }
  return true;
}

// The result card. A live win still goes through openVictoryModal() so the
// campaign pipeline's VICTORY_WAIT state is closed out exactly as before.
function vaultOpenResult() {
  if (typeof pendingVictory !== 'undefined' && pendingVictory && typeof openVictoryModal === 'function') {
    openVictoryModal();
  } else {
    goldenOpenResultModal();
  }
}

function vaultClaimReward() {
  if (!vaultIsActive() || !vaultRuntime.opened || vaultRuntime.claiming) return false;
  vaultRuntime.claiming = true;
  const paid = claimDailyVaultReward();
  if (!paid) {
    vaultRuntime.claiming = false;
    vaultRenderLoot();
    return false;
  }
  vaultRenderLoot();
  if (typeof triggerHaptic === 'function') triggerHaptic('success');
  if (typeof syncMenuHUD === 'function') syncMenuHUD();
  const calm = typeof prefersReducedMotion === 'function' && prefersReducedMotion();
  vaultCollectCoins(paid, calm);
  vaultCollectDiamonds(paid, calm);

  const burst = calm ? 0 : VAULT_BURST_MS;
  vaultLater(() => {
    vaultRuntime.claiming = false;
    vaultRenderLoot();
  }, burst);
  vaultLater(vaultOpenResult, burst + VAULT_RESULT_DELAY);
  return true;
}

function vaultClearParticles() {
  vaultRuntime.particles.forEach(node => { if (node && typeof node.remove === 'function') node.remove(); });
  vaultRuntime.particles.length = 0;
}

function vaultCenterOf(el) {
  const rect = el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
  return rect && rect.width ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
}

// One compositor-only particle along a quadratic arc from → via → to.
function vaultSpawnParticle(className, html, from, via, to, opts) {
  if (!from || !to || !document.body || typeof document.createElement !== 'function') return;
  const node = document.createElement('i');
  node.className = className;
  node.innerHTML = html;
  node.setAttribute('aria-hidden', 'true');
  document.body.appendChild(node);
  vaultRuntime.particles.push(node);
  if (typeof node.animate === 'function') {
    const frames = [];
    const STEPS = 16;
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const u = 1 - t;
      const x = u * u * from.x + 2 * u * t * via.x + t * t * to.x;
      const y = u * u * from.y + 2 * u * t * via.y + t * t * to.y;
      const scale = 0.55 + Math.sin(Math.PI * t) * 0.6 + t * (opts.endScale - 0.55);
      frames.push({
        transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotate(${Math.round(opts.spin * t)}deg)`,
        opacity: i === 0 ? 0 : (opts.fade && t > 0.6 ? (1 - t) / 0.4 : 1)
      });
    }
    node.animate(frames, { duration: opts.duration, delay: opts.delay, easing: 'cubic-bezier(0.45, 0.05, 0.4, 1)', fill: 'both' });
  }
  vaultLater(() => {
    const index = vaultRuntime.particles.indexOf(node);
    if (index !== -1) vaultRuntime.particles.splice(index, 1);
    if (typeof node.remove === 'function') node.remove();
  }, opts.delay + opts.duration);
}

// Coins arc into the HUD pill; its number climbs as each one lands.
function vaultCollectCoins(paid, calm) {
  const label = vaultEl('hudCoins');
  const coinBox = vaultEl('coinBox');
  const show = value => { if (label) label.textContent = toPersianNum(value); };
  if (calm) {
    show(paid.coinsBefore + paid.coins);
    return;
  }
  show(paid.coinsBefore);
  const from = vaultCenterOf(vaultEl('vaultCoinArt'));
  const to = vaultCenterOf(coinBox && coinBox.querySelector('.coin-slot'));
  for (let i = 0; i < VAULT_COINS; i++) {
    const delay = i * VAULT_COIN_GAP;
    if (from && to) {
      const side = (i % 2 ? 1 : -1) * (24 + (i * 17) % 70);
      vaultSpawnParticle('vault-fly vault-fly--coin', '', from,
        { x: from.x + side, y: from.y - 90 - (i * 23) % 80 }, to,
        { delay, duration: VAULT_COIN_FLIGHT, spin: 0, endScale: 0.8, fade: false });
    }
    vaultLater(() => {
      show(paid.coinsBefore + Math.round(paid.coins * (i + 1) / VAULT_COINS));
      if (typeof restartAnimationClass === 'function') restartAnimationClass(coinBox, 'is-vault-receiving');
      if (typeof SFX !== 'undefined' && SFX && typeof SFX.playVaultCoinClink === 'function') {
        SFX.playVaultCoinClink(i);
      }
    }, delay + VAULT_COIN_FLIGHT);
  }
  vaultLater(() => {
    if (coinBox && coinBox.classList) coinBox.classList.remove('is-vault-receiving');
  }, VAULT_BURST_MS + 420);
}

// Cyan diamonds arc into the HUD gem pill and the «saved» pill floats in.
function vaultCollectDiamonds(paidOrCount, calm) {
  const count = typeof paidOrCount === 'object' && paidOrCount ? paidOrCount.diamonds : paidOrCount;
  const diamondsBefore = typeof paidOrCount === 'object' && paidOrCount && typeof paidOrCount.diamondsBefore === 'number'
    ? paidOrCount.diamondsBefore
    : Math.max(0, getDiamonds() - count);
  if (count <= 0) return;
  const label = vaultEl('hudDiamonds');
  const gemBox = vaultEl('dailyGemBox');
  const show = value => { if (label) label.textContent = toPersianNum(value); };
  const text = vaultEl('vaultGemToastText');
  if (text) text.textContent = `+${toPersianNum(count)} الماس ذخیره شد`;
  const toast = vaultEl('vaultGemToast');
  if (toast && toast.classList) toast.classList.add('is-show');
  if (typeof SFX !== 'undefined' && SFX && typeof SFX.playVaultDiamondChime === 'function') {
    SFX.playVaultDiamondChime();
  }
  if (calm) {
    show(diamondsBefore + count);
    return;
  }
  show(diamondsBefore);
  const from = vaultCenterOf(vaultEl('vaultGemArt'));
  const to = vaultCenterOf(gemBox && gemBox.querySelector('.daily-gem-slot'));
  const total = Math.max(1, Math.min(VAULT_GEMS, count));
  for (let i = 0; i < total; i++) {
    const delay = i * 85;
    const spread = (i - (total - 1) / 2) * 34;
    if (from) {
      vaultSpawnParticle('vault-fly vault-fly--gem',
        '<svg viewBox="0 0 48 44"><use href="#icoVaultSapphire"/></svg>', from,
        { x: from.x + spread * 0.9, y: from.y - 108 - (i % 2) * 26 },
        to || { x: from.x + spread * 1.7, y: from.y - 66 - (i % 3) * 16 },
        { delay, duration: to ? VAULT_COIN_FLIGHT : 760, spin: to ? 0 : spread, endScale: 0.78, fade: !to });
    }
    vaultLater(() => {
      show(diamondsBefore + Math.round(count * (i + 1) / total));
      if (gemBox && typeof restartAnimationClass === 'function') restartAnimationClass(gemBox, 'is-vault-receiving');
    }, delay + (to ? VAULT_COIN_FLIGHT : 520));
  }
  vaultLater(() => {
    if (gemBox && gemBox.classList) gemBox.classList.remove('is-vault-receiving');
  }, VAULT_BURST_MS + 420);
}

/* ────────────────────────────────────────────────────────────────
 *  ۷) Start / teardown (campaign-safe via practiceSnapshot)
 * ──────────────────────────────────────────────────────────────── */
function royalStartDailyChallenge(options) {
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
      revealedClues: normalizeRevealedClues(state.revealedClues),
      claimedWords: new Set(state.claimedWords),
      // required by flushProgress(): without it every save during Daily throws
      recentTargetWords: state.recentTargetWords.slice(),
      // «کشف حرف» رایگان: در چالش شبانه قدری مجاز نیست و موجودی واقعی دست‌نخورده می‌ماند
      freeReveals: getFreeReveals(),
      stageRewardedAds: state.stageRewardedAds
    };
    dailyRuntime.savedLastBuilt = {
      level: typeof lastBuiltLevelNum !== 'undefined' ? lastBuiltLevelNum : null,
      targets: typeof lastBuiltTargetWords !== 'undefined' ? lastBuiltTargetWords.slice() : []
    };
    dailyRuntime.active = true;
  }
  state.practiceLevel = DAILY_MODE_LEVEL;

  if (dailyRuntime.resultTimer) {
    clearTimeout(dailyRuntime.resultTimer);
    dailyRuntime.resultTimer = null;
  }
  dailyRuntime.dateKey = dateKey;
  dailyRuntime.challengeNo = royalDailyNumber(dateKey);
  dailyRuntime.targetWords = goldenTargetWordsFor(dateKey);
  dailyRuntime.finished = false;

  // بستن مودال‌ها بدون فعال‌شدن قلاب «خروج از حالت شبانه»
  dailyRuntime.suppressRecordExit = true;
  closeModal(document.getElementById('dailyModal'));
  closeModal(document.getElementById('dailyRecordModal'));
  dailyRuntime.suppressRecordExit = false;
  royalStopDailyCountdown();
  royalStopResultCountdown();

  // بازیابی دقیق وضعیت امروز (ضدتقلب) یا ساخت معماي قطعی تازه
  goldenRestoreOrCreate(dateKey);

  const gameEl = document.getElementById('game-screen');
  if (gameEl && gameEl.classList) gameEl.classList.add('is-daily', 'daily-mode');
  // گاوصندوق شاهانه: فقط در حالت چالش شبانه فعال می‌شود (۰ پیستون باز در شروع)
  vaultActivate(dailyRuntime.foundTargets.length, dailyRuntime.status);

  goldenInstallBoard(dailyRuntime.board, dailyRuntime.foundTargets);
  dailyRuntime.riddleIndex = Math.max(0, goldenFirstUnsolvedIndex());
  if (dailyRuntime.status !== 'playing') {
    dailyRuntime.finished = true;
    state.inputLocked = true;
  }
  goldenUpdateDailyHud();
  royalStartHeaderCountdown();

  if (typeof activeScreen !== 'undefined' && activeScreen !== 'game') {
    showScreen('game');
  } else {
    resizeCanvas();
    positionFeedbackZones();
  }
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();

  if (dailyRuntime.status !== 'playing') {
    vaultShowLoot();
  } else if (!(options && options.quiet)) {
    showToast(
      dailyRuntime.movesUsed > 0
        ? 'ادامه‌ی چالش امشب • از همان‌جا که بودی'
        : 'چالش شبانه شروع شد! ۳ واژه‌ی امشب رو پیدا کن',
      'info'
    );
  }
}

function royalTeardownDaily() {
  // خروج از چالش شبانه: هر راهنما/بنر فعال هم پاک می‌شود
  if (typeof clearHintUI === 'function') clearHintUI();
  // پاک‌سازی قطعی گاوصندوق (کلاس‌ها، پیستون‌ها، تایمرهای چرخش در) حتی اگر حالت شبانه فعال نباشد
  vaultReset();
  royalStopHeaderCountdown();
  if (!dailyRuntime.active) return;
  if (dailyRuntime.resultTimer) {
    clearTimeout(dailyRuntime.resultTimer);
    dailyRuntime.resultTimer = null;
  }
  royalStopDailyCountdown();
  royalStopResultCountdown();
  royalStopWeekCountdown();

  royalSyncDailyCoins();
  dailyRuntime.active = false;
  dailyRuntime.finished = false;
  dailyRuntime.status = 'playing';
  goldenResetRefillRng();
  // خروج زودهنگام هنگام چرخش در: هیچ مودال معلقی نباید بعداً باز شود
  if (typeof pendingVictory !== 'undefined') pendingVictory = null;

  // بازگردانی حافظه‌ی مولد مرحله تا تخته‌ی کمپین دقیقاً مثل قبل بازسازی شود
  const saved = dailyRuntime.savedLastBuilt;
  if (saved) {
    if (typeof lastBuiltLevelNum !== 'undefined') lastBuiltLevelNum = saved.level;
    if (typeof lastBuiltTargetWords !== 'undefined') lastBuiltTargetWords = saved.targets.slice();
    dailyRuntime.savedLastBuilt = null;
  }

  const gameEl = document.getElementById('game-screen');
  if (gameEl && gameEl.classList) {
    gameEl.classList.remove('is-daily');
    gameEl.classList.remove('daily-mode');
  }
  const slots = document.getElementById('hudGoalSlots');
  if (slots && typeof slots.querySelectorAll === 'function') {
    slots.querySelectorAll('.obj-word').forEach(group => {
      group.classList.remove('is-selected');
      if (typeof group.removeAttribute === 'function') {
        group.removeAttribute('role');
        group.removeAttribute('tabindex');
        group.removeAttribute('aria-pressed');
      }
    });
  }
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
 *  ۸) Jewel crest, result overlay & spoiler-free share card
 * ──────────────────────────────────────────────────────────────── */
// Medal emblem in the 120-unit crest box — shared by the result-overlay crest
// (goldenCrestSvg) and the Treasury Plaque crest (royalTreasuryMedalSvg).
function goldenCrestEmblemSvg(kind, uid) {
  if (kind === 'diamond') {
    return `<path d="M41 50 51 37h18l10 13-19 32z" fill="url(#${uid}Main)" stroke="#F2FFFF" stroke-width="1.6" stroke-linejoin="round"/>`
      + `<path d="M41 50h38M51 37l6 13 3 32M69 37l-6 13-3 32" fill="none" stroke="#FFFFFF" stroke-opacity=".7" stroke-width="1.2" stroke-linejoin="round"/>`;
  }
  if (kind === 'gold') {
    return `<path d="M40 71 37.6 45.6l11.6 9.6L60 38.4l10.8 16.8 11.6-9.6L80 71z" fill="url(#${uid}Main)" stroke="#FFF6D6" stroke-width="1.6" stroke-linejoin="round"/>`
      + `<rect x="40" y="73" width="40" height="7.6" rx="3.8" fill="url(#${uid}Main)" stroke="#FFF6D6" stroke-width="1.3"/>`
      + `<circle cx="60" cy="38.4" r="3.2" fill="#FFF6D6"/>`
      + `<circle cx="37.6" cy="45.6" r="2.4" fill="#FFE9A3"/><circle cx="82.4" cy="45.6" r="2.4" fill="#FFE9A3"/>`;
  }
  return `<path d="M42 50 51 39h18l9 11-18 30z" fill="url(#${uid}Main)" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>`
      + `<path d="M42 50h36M51 39l9 41 9-41" fill="none" stroke="#FFFFFF" stroke-opacity=".65" stroke-width="1.2"/>`;
}

function goldenCrestSvg(kind) {
  const key = (kind === 'diamond' || kind === 'gold') ? kind : 'silver';
  const uid = `gcr${++goldenCrestSeq}`;
  const pal = {
    diamond: { a: '#F2FEFF', b: '#7FEAFF', c: '#19A9D8', ring: '#8CF6FF' },
    gold: { a: '#FFF6CF', b: '#F7C24C', c: '#D98A14', ring: '#FFE082' },
    silver: { a: '#FFFFFF', b: '#DCE6F7', c: '#9AAACA', ring: '#EEF4FF' }
  }[key];

  return `<svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="${uid}Gold" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FFF6D0"/><stop offset="46%" stop-color="#F5B942"/><stop offset="100%" stop-color="#9E630C"/>
      </linearGradient>
      <linearGradient id="${uid}Rim" x1="10%" y1="0%" x2="88%" y2="100%">
        <stop offset="0%" stop-color="#FFF8DC"/><stop offset="38%" stop-color="#F2B94A"/><stop offset="72%" stop-color="#A66A10"/><stop offset="100%" stop-color="#FFE49A"/>
      </linearGradient>
      <linearGradient id="${uid}Main" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${pal.a}"/><stop offset="48%" stop-color="${pal.b}"/><stop offset="100%" stop-color="${pal.c}"/>
      </linearGradient>
      <radialGradient id="${uid}Lapis" cx="36%" cy="26%" r="82%">
        <stop offset="0%" stop-color="#3668D8"/><stop offset="52%" stop-color="#17347F"/><stop offset="100%" stop-color="#07132F"/>
      </radialGradient>
      <radialGradient id="${uid}Halo" cx="50%" cy="42%" r="55%">
        <stop offset="0%" stop-color="${pal.ring}" stop-opacity=".42"/><stop offset="100%" stop-color="${pal.ring}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <circle cx="60" cy="60" r="56" fill="url(#${uid}Halo)"/>
    <circle cx="60" cy="60" r="47.5" fill="#081430" stroke="url(#${uid}Rim)" stroke-width="2.6"/>
    <circle cx="60" cy="60" r="42" fill="url(#${uid}Lapis)" stroke="url(#${uid}Gold)" stroke-width="2"/>
    <circle cx="60" cy="60" r="36.4" fill="none" stroke="${pal.ring}" stroke-width=".9" opacity=".42"/>
    <path d="M25 43A38 38 0 0 1 85 32" stroke="#FFF8DC" stroke-opacity=".52" stroke-width="1.8" stroke-linecap="round" fill="none"/>
    <ellipse cx="44" cy="33" rx="12" ry="5.5" transform="rotate(-28 44 33)" fill="#FFFFFF" fill-opacity=".13"/>
    ${goldenCrestEmblemSvg(key, uid)}
  </svg>`;
}

// Treasury Plaque crest (#dailyModal only): the entry modal's deep-sapphire seal —
// seated dark well, beveled antique-gold ring, a second gold step, sapphire
// cabochon — with the medal emblem seated in it. #dailyRecordModal keeps
// goldenCrestSvg untouched.
function royalTreasuryMedalSvg(kind) {
  const key = (kind === 'diamond' || kind === 'gold') ? kind : 'silver';
  const uid = `trc${++goldenCrestSeq}`;
  const ring = { diamond: '#8CF6FF', gold: '#FFE082', silver: '#EEF4FF' }[key];
  const pal = {
    diamond: { a: '#F2FEFF', b: '#7FEAFF', c: '#19A9D8' },
    gold: { a: '#FFF6CF', b: '#F7C24C', c: '#D98A14' },
    silver: { a: '#FFFFFF', b: '#DCE6F7', c: '#9AAACA' }
  }[key];

  return `<svg viewBox="0 0 96 96" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="${uid}Gold" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FFFDF0"/><stop offset="40%" stop-color="#F7C24C"/><stop offset="100%" stop-color="#8E5A0A"/>
      </linearGradient>
      <linearGradient id="${uid}Rim" x1="8%" y1="0%" x2="90%" y2="100%">
        <stop offset="0%" stop-color="#FFFBE6"/><stop offset="34%" stop-color="#F2B94A"/><stop offset="62%" stop-color="#8F6B24"/><stop offset="100%" stop-color="#FFE49A"/>
      </linearGradient>
      <linearGradient id="${uid}Step" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#E9C878"/><stop offset="48%" stop-color="#A97A26"/><stop offset="100%" stop-color="#6D4F17"/>
      </linearGradient>
      <radialGradient id="${uid}Sapphire" cx="38%" cy="24%" r="86%">
        <stop offset="0%" stop-color="#3A5FA8"/><stop offset="44%" stop-color="#1B3169"/><stop offset="100%" stop-color="#060E26"/>
      </radialGradient>
      <radialGradient id="${uid}Main" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${pal.a}"/><stop offset="48%" stop-color="${pal.b}"/><stop offset="100%" stop-color="${pal.c}"/>
      </radialGradient>
      <radialGradient id="${uid}Halo" cx="50%" cy="42%" r="55%">
        <stop offset="0%" stop-color="${ring}" stop-opacity=".46"/><stop offset="100%" stop-color="${ring}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <circle cx="48" cy="48" r="46" fill="url(#${uid}Halo)"/>
    <circle cx="48" cy="48" r="45.4" fill="#05080f"/>
    <circle cx="48" cy="48" r="43.6" fill="url(#${uid}Rim)"/>
    <circle cx="48" cy="48" r="40.6" fill="url(#${uid}Step)"/>
    <circle cx="48" cy="48" r="38.8" fill="url(#${uid}Sapphire)"/>
    <circle cx="48" cy="48" r="35.4" fill="none" stroke="${ring}" stroke-opacity=".5" stroke-width=".9"/>
    <path d="M18 40A32 32 0 0 1 40 18.6" stroke="#FFF8DC" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round" fill="none"/>
    <ellipse cx="34" cy="29" rx="10" ry="4.6" transform="rotate(-28 34 29)" fill="#FFFFFF" fill-opacity=".14"/>
    <g transform="scale(.8)">${goldenCrestEmblemSvg(key, uid)}</g>
  </svg>`;
}

function goldenRuntimeRecord() {
  const dateKey = dailyRuntime.dateKey || royalTodayKey();
  return {
    date: dateKey,
    challengeNo: dailyRuntime.challengeNo,
    targetWords: dailyRuntime.targetWords.slice(),
    foundTargets: dailyRuntime.foundTargets.slice(),
    movesUsed: dailyRuntime.movesUsed,
    moveLog: dailyRuntime.moveLog.slice(),
    status: dailyRuntime.status,
    streak: dailyRuntime.streak,
    medal: dailyRuntime.medal,
    reward: dailyRuntime.reward,
    leaguePoints: Math.max(0, Math.floor(Number(dailyRuntime.leaguePoints) || 0)),
    rewarded: dailyRuntime.rewarded,
    claimedDiamonds: dailyRuntime.claimedDiamonds
  };
}

function goldenCurrentResultRecord() {
  if (dailyRuntime.active && dailyRuntime.dateKey === royalTodayKey() &&
      dailyRuntime.status === 'won') {
    return goldenRuntimeRecord();
  }
  return goldenTodayRecord();
}

// Compact visual emerald / royal-blue move strip for the result card
function goldenResultGridHtml(moveLog) {
  return goldenCompactLog(moveLog)
    .map(entry => `<i class="dres-pip ${entry === 'hit' ? 'is-hit' : 'is-step'}"></i>`)
    .join('');
}

function goldenEscapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function goldenDisplayLetters(word) {
  const raw = String(word || '');
  let pretty = raw;
  try { pretty = String(displayWord(raw) || raw); } catch (error) { pretty = raw; }
  pretty = pretty.replace(/\u200c/g, '');
  return Array.from(pretty.length === raw.length ? pretty : raw);
}

let goldenVaultUid = 0;

// Sculpted champagne-gold padlock SVG — no circular background, no white outline.
function goldenVaultLockSvg(uid) {
  return '<svg class="vault-lock" viewBox="0 0 20 24" fill="none" aria-hidden="true">'
    + '<defs><linearGradient id="' + uid + 'Lock" x1="0%" y1="0%" x2="100%" y2="100%">'
    + '<stop offset="0%" stop-color="#FFF6D8"/>'
    + '<stop offset="45%" stop-color="#EAC47B"/>'
    + '<stop offset="100%" stop-color="#B5843A"/>'
    + '</linearGradient></defs>'
    + '<path d="M6.2 10.2V7.4a3.8 3.8 0 0 1 7.6 0v2.8" fill="none" stroke="url(#' + uid + 'Lock)" stroke-width="2.1" stroke-linecap="round"/>'
    + '<rect x="3.2" y="10.2" width="13.6" height="10.8" rx="2.8" fill="url(#' + uid + 'Lock)" stroke="#C99A4E" stroke-opacity=".65" stroke-width=".6"/>'
    + '<path d="M6.4 12.4h3.4" stroke="#FFF9E6" stroke-opacity=".42" stroke-width=".8" stroke-linecap="round"/>'
    + '<circle cx="10" cy="15.1" r="1.3" fill="#2A1A08" fill-opacity=".72"/>'
    + '<path d="M10 15.9v1.8" stroke="#2A1A08" stroke-opacity=".72" stroke-width="1.2" stroke-linecap="round"/>'
    + '</svg>';
}

// Tiny delicate check-sparkle tucked above / in the top-left corner of found cards.
function goldenVaultCheckSvg(uid) {
  return '<svg class="vault-check" viewBox="0 0 16 16" fill="none" aria-hidden="true">'
    + '<defs><linearGradient id="' + uid + 'Chk" x1="0%" y1="0%" x2="100%" y2="100%">'
    + '<stop offset="0%" stop-color="#FFF7D6"/>'
    + '<stop offset="100%" stop-color="#E5B65E"/>'
    + '</linearGradient></defs>'
    + '<path d="M2.8 8.3l3.1 3.1 7.2-7.4" stroke="url(#' + uid + 'Chk)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
    + '<path d="M12.6 1.6l.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15-1.15-.45 1.15-.45z" fill="url(#' + uid + 'Chk)"/>'
    + '</svg>';
}

// "Sealed Vault Cards" — ZERO question marks, ZERO overlapping medallions.
// Found = illuminated imperial-gold plaque with the Persian word + tiny check-sparkle.
// Sealed = frosted obsidian vault with ONE sculpted gold padlock + exact-length jewel bars.
function goldenJewelWordSealsHtml(rec, sealClass) {
  const found = (rec && rec.foundTargets) || [];
  const targets = (rec && Array.isArray(rec.targetWords) && rec.targetWords.length)
    ? rec.targetWords
    : goldenTargetWordsFor((rec && rec.date) || royalTodayKey());
  return targets.map(word => {
    const isFound = found.indexOf(word) !== -1;
    const letters = goldenDisplayLetters(word);
    const uid = 'gv' + (++goldenVaultUid);
    const label = isFound
      ? `واژه‌ی یافته: ${goldenEscapeHtml(letters.join(''))}`
      : `واژه‌ی قفل‌شده، ${toPersianNum(letters.length)} حرفی`;
    const content = isFound
      ? goldenVaultCheckSvg(uid)
        + '<span class="vault-word-text">' + goldenEscapeHtml(letters.join('')) + '</span>'
      : goldenVaultLockSvg(uid)
        + '<span class="vault-bars" aria-hidden="true">'
        + letters.map(() => '<i class="vault-bar"></i>').join('')
        + '</span>';
    return `<div class="${sealClass} vault-word-card ${isFound ? 'is-found' : 'is-sealed'}" role="listitem" aria-label="${label}">`
      + content + '</div>';
  }).join('');
}

function goldenResultWordsHtml(rec) {
  return goldenJewelWordSealsHtml(rec, 'dres-word-seal');
}

function goldenOpenResultModal() {
  // کارت نتیجه‌ی چالش شبانه: بنر/هایلایت راهنمای فعال پشت مودال جا نمی‌ماند
  if (typeof clearHintUI === 'function') clearHintUI();
  const live = dailyRuntime.active && dailyRuntime.dateKey === royalTodayKey();
  const rec = live ? goldenRuntimeRecord() : goldenTodayRecord();
  if (!rec) return;
  const medalKey = GOLDEN_MEDALS[rec.medal] ? rec.medal : goldenMedalForMoves(rec.movesUsed);
  const moves = Math.max(0, Math.floor(Number(rec.movesUsed) || 0));
  const challengeNo = Math.max(1, Math.floor(Number(rec.challengeNo) || royalDailyNumber(rec.date || royalTodayKey())));
  const streak = Math.max(0, Math.floor(Number(rec.streak) || 0));
  const reward = Math.max(0, Math.floor(Number(rec.reward) || 0));

  const card = document.getElementById('dailyResultCard');
  if (card) card.className = `q-card daily-result-card is-${medalKey}`;
  const crest = document.getElementById('dailyResultCrest');
  if (crest) crest.innerHTML = goldenCrestSvg(medalKey);
  const eyebrow = document.getElementById('dailyResultEyebrow');
  if (eyebrow) eyebrow.textContent = `چالش شبانه • #${toPersianNum(challengeNo)}`;

  // Medal still drives the crest, card tint and share label; the title/sub are
  // the handcrafted Daily victory lines from js/victory-copy.js.
  const dailyCopy = (typeof VictoryCopy !== 'undefined' && VictoryCopy.SPECIAL_COPY && VictoryCopy.SPECIAL_COPY.daily)
    || { title: 'گاوصندوقِ امروز باز شد!', sub: 'چالش امروز رو با موفقیت رد کردی!' };
  const shareCopy = {
    diamond: 'بفرست تو گروه که بسوزن!',
    gold: 'ارسال رکورد و کل‌کل',
    silver: 'بفرست ببین رفیقت می‌زنه؟'
  }[medalKey] || 'بفرست تو گروه که بسوزن!';
  const titleEl = document.getElementById('dailyRecordTitle');
  const subEl = document.getElementById('dailyRecordSub');
  const shareLabel = document.getElementById('dailyResultShareLabel');
  if (titleEl) titleEl.textContent = dailyCopy.title;
  if (subEl) subEl.textContent = dailyCopy.sub;
  if (shareLabel) shareLabel.textContent = shareCopy;

  const wordEl = document.getElementById('dailyResultWord');
  if (wordEl) wordEl.innerHTML = goldenResultWordsHtml(rec);
  const streakText = `${toPersianNum(streak)} شب`;
  const firstLabel = document.getElementById('dailyResultFirstLabel');
  const secondLabel = document.getElementById('dailyResultSecondLabel');
  const thirdLabel = document.getElementById('dailyResultThirdLabel');
  if (firstLabel) firstLabel.textContent = 'حرکت';
  if (secondLabel) secondLabel.textContent = 'رکورد پیاپی';
  if (thirdLabel) thirdLabel.textContent = 'جایزه';
  const thirdStat = document.getElementById('dailyResultThirdStat');
  if (thirdStat) thirdStat.classList.add('dres-stat--reward');
  const movesEl = document.getElementById('dailyRecordMoves');
  if (movesEl) movesEl.textContent = toPersianNum(moves);
  const streakEl = document.getElementById('dailyResultStreak');
  if (streakEl) streakEl.textContent = streakText;
  const rewardEl = document.getElementById('dailyRecordReward');
  if (rewardEl) rewardEl.textContent = `+${toPersianNum(reward)} سکه`;
  const diamondNote = document.getElementById('dailyRecordDiamondNote');
  const earnedDiamonds = royalDiamondEarnedForDate(rec.date || royalTodayKey())
    + Math.max(0, Math.floor(Number(rec.claimedDiamonds) || 0));
  if (diamondNote) {
    diamondNote.classList.toggle('hidden', earnedDiamonds <= 0);
    diamondNote.textContent = earnedDiamonds > 0 ? `+${toPersianNum(earnedDiamonds)} الماس امشب` : '';
  }
  // لیگ هفتگی: چیپ +۴۰۰ فقط وقتی همین حل، جایزه‌ی روزانه‌ی لیگ را تازه اعطا کرده باشد
  const leagueChip = document.getElementById('dailyRecordLeagueChip');
  if (leagueChip) {
    const leaguePoints = Math.max(0, Math.floor(
      Number(rec.leaguePoints) || Number(dailyRuntime.leaguePoints) || 0));
    const showLeagueChip = leaguePoints > 0;
    leagueChip.hidden = !showLeagueChip;
    leagueChip.classList.toggle('hidden', !showLeagueChip);
    if (showLeagueChip) leagueChip.textContent = `★ +${toPersianNum(leaguePoints)} امتیاز لیگ`;
  }

  const gridEl = document.getElementById('dailyResultGrid');
  if (gridEl) gridEl.innerHTML = goldenResultGridHtml(rec.moveLog);
  const countdownEl = document.getElementById('dailyResultCountdown');
  if (countdownEl) countdownEl.textContent = royalFormatCountdown(royalMsToMidnight());

  openModalById('dailyRecordModal');
  // موسیقی پیروزی چالش شبانه (assets/victory.mp3) دقیقاً با باز شدن کارت نتیجه
  if (dailyRuntime.active && typeof startVictoryMusic === 'function') {
    startVictoryMusic({ fallbackFanfare: true });
  }
  royalStartResultCountdown();
}

function royalStartResultCountdown() {
  royalStopResultCountdown();
  const tick = () => {
    const modal = document.getElementById('dailyRecordModal');
    if (!modal || !modal.classList || !modal.classList.contains('is-open')) {
      royalStopResultCountdown();
      return;
    }
    const el = document.getElementById('dailyResultCountdown');
    if (el) el.textContent = royalFormatCountdown(royalMsToMidnight());
  };
  tick();
  dailyRuntime.resultCountdownId = setInterval(tick, 1000);
}

function royalStopResultCountdown() {
  if (dailyRuntime.resultCountdownId != null) {
    clearInterval(dailyRuntime.resultCountdownId);
    dailyRuntime.resultCountdownId = null;
  }
}

// Spoiler-free Wordle-style share text (emojis belong ONLY to the shared text)
function goldenShareText(record) {
  const rec = record || {};
  const challengeNo = Math.max(1, Math.floor(Number(rec.challengeNo) || royalDailyNumber(rec.date || royalTodayKey())));
  const moves = Math.max(0, Math.floor(Number(rec.movesUsed) || 0));
  const lines = [`🌙 چالش شبانه‌ی چرخ‌واژه #${toPersianNum(challengeNo)}`];
  const medal = GOLDEN_MEDALS[rec.medal] || GOLDEN_MEDALS.silver;
  lines.push(`${medal.emoji} مدال ${medal.label} | 🎯 ${toPersianNum(moves)} حرکت`);
  const log = goldenCompactLog(rec.moveLog);
  if (log.length) {
    lines.push(log.map(s => (s === 'hit' ? '🟩' : '🟦')).join(''));
  }
  lines.push(`۳ واژه‌ی امشب رو تو ${toPersianNum(moves)} حرکت زدم! ببینم تو با چند حرکت می‌زنی 👇`);
  return lines.join('\n');
}

// Canonical direct-launch link for the Midnight Daily Challenge.
// ۱) Telegram Mini App configured → https://t.me/<bot>/<app>?startapp=daily
// ۲) Otherwise → origin + pathname + ?mode=daily (stale query/hash stripped)
function getDailyShareUrl() {
  const configured = String(DAILY_TELEGRAM_APP_URL || '').trim();
  if (configured) {
    try {
      if (typeof URL === 'function') {
        const parsed = new URL(configured);
        parsed.searchParams.set('startapp', 'daily');
        parsed.hash = '';
        return parsed.toString();
      }
    } catch (error) { /* fall through to string append */ }
    const base = configured.split(/[?#]/)[0].replace(/\/$/, '');
    return `${base}?startapp=daily`;
  }
  try {
    const loc = typeof window !== 'undefined' ? window.location : (typeof location !== 'undefined' ? location : null);
    if (loc && /^https?:$/i.test(loc.protocol || '') && loc.origin && loc.pathname) {
      return `${loc.origin}${loc.pathname}?mode=daily`;
    }
  } catch (error) { /* ignore */ }
  return '';
}

function royalShareLink() {
  return getDailyShareUrl();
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

async function goldenShareRecord(record) {
  const target = record || goldenTodayRecord();
  if (!target) return;
  const shareText = goldenShareText(target);
  const shareUrl = getDailyShareUrl();

  // ۱) داخل تلگرام: پیش‌نمایش لینک بومی و کلیک‌پذیر + کارت کل‌کل بدون اسپویلر
  const tg = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp;
  if (tg && typeof tg.openTelegramLink === 'function') {
    const url = shareUrl
      ? `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`
      : `https://t.me/share/url?text=${encodeURIComponent(shareText)}`;
    try {
      tg.openTelegramLink(url);
      royalShowRoyalToast('پیام کل‌کل آماده‌ی ارسال شد!');
      return;
    } catch (error) { /* fall through */ }
  }

  // ۲) Web Share API روی مرورگرهای موبایل (لینک مستقیم به‌عنوان url جداگانه)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const payload = { title: 'چالش شبانه‌ی چرخ‌واژه', text: shareText };
      if (shareUrl) payload.url = shareUrl;
      await navigator.share(payload);
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') return;
    }
  }

  // ۳) کپی در کلیپ‌بورد: لینک همیشه در آخر متن می‌چسبد تا در هر گروه کلیک‌پذیر باشد
  const payload = shareUrl ? `${shareText}\n${shareUrl}` : shareText;
  const copied = await royalCopyText(payload);
  royalShowRoyalToast(copied ? 'نتیجه و لینک کپی شد! بفرست تو گروه' : 'کپی نشد؛ متن نتیجه را دستی بفرست');
}

/* ────────────────────────────────────────────────────────────────
 *  ۹) Entry tablet (#dailyModal) + countdown + medallion pip
 * ──────────────────────────────────────────────────────────────── */
const DAILY_LB_PREFIX = 'charkhvazheh_daily_lb_';
const DAILY_LB_TOP_ROWS = 10;
const dailyLeaderboardView = { tab: 'challenge', request: 0, submitError: false };

// ۷ برنده‌ی نمونه (همه ۳ از ۳) فقط برای بازبینی بصری «برترین‌های امشب» تحت USE_DAILY_LEADERBOARD_MOCK.
// #2 و #3 عمداً ۶ حرکت برابر با زمان‌های ۵۴ و ۷۳ ثانیه دارند تا تای‌بریک زمان دیده شود؛
// minuteOffset هم completedAt (زمان ثبت / submittedAt) را به ترتیب صعودی می‌چیند تا لایه‌ی سوم تای‌بریک هم مشخص باشد.
const DAILY_LB_MOCK_PLAYERS = [
  { name: 'آرشام پارسی', movesUsed: 5, seconds: 42, minuteOffset: 14 },
  { name: 'نیلوفر آذری', movesUsed: 6, seconds: 54, minuteOffset: 27 },
  { name: 'کاوه راد', movesUsed: 6, seconds: 73, minuteOffset: 39 },
  { name: 'سپیده تهرانی', movesUsed: 7, seconds: 88, minuteOffset: 55 },
  { name: 'بهرام زندی', movesUsed: 8, seconds: 115, minuteOffset: 78 },
  { name: 'مهسا شیرازی', movesUsed: 9, seconds: 144, minuteOffset: 112 },
  { name: 'پرهام کیانی', movesUsed: 11, seconds: 189, minuteOffset: 149 }
];

// تای‌بریک سه‌سطحه‌ی مشترک برای همه‌ی ورودی‌ها (واقعی و نمونه): moves → time (durationMs) → submittedAt (completedAt)
function compareDailyLeaderboardEntries(a, b) {
  return a.movesUsed - b.movesUsed || a.durationMs - b.durationMs || a.completedAt - b.completedAt;
}

// خروجی هم‌شِمای رکوردهای واقعی؛ تابع خالص و بدون هیچ خواندن/نوشتن روی localStorage.
function getDailyLeaderboardMockEntries(dateKey) {
  const parts = String(dateKey || '').split('-').map(Number);
  const midnight = parts.length === 3 && parts.every(Number.isFinite)
    ? new Date(parts[0], parts[1] - 1, parts[2]).getTime()
    : Date.now();
  const now = Date.now();
  const total = DAILY_LB_MOCK_PLAYERS.length;
  return DAILY_LB_MOCK_PLAYERS.map((mock, index) => ({
    id: `mock:daily:${dateKey}:${index + 1}`,
    name: mock.name,
    movesUsed: mock.movesUsed,
    durationMs: mock.seconds * 1000,
    // زمان ثبت همیشه مثبت، در گذشته و دقیقاً صعودی (کمینه‌ی دو دنباله‌ی اکیداً صعودی)
    completedAt: Math.min(midnight + mock.minuteOffset * 60000, now - (total - index) * 60000),
    medal: goldenMedalForMoves(mock.movesUsed),
    isCurrentUser: false
  }));
}

// TODO: Supabase hook — replace only these two async repository bodies.
// Server integration must verify Telegram initData, 3/3 completion and timing,
// enforce UNIQUE(dateKey, id), and use server time; localStorage is not trusted.
async function fetchDailyLeaderboard(dateKey) {
  pruneDailyLeaderboards(royalTodayKey());
  if (dateKey !== royalTodayKey()) return [];
  const raw = localStorage.getItem(DAILY_LB_PREFIX + dateKey);
  const entries = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(entries)) throw new Error('Invalid daily leaderboard');
  const player = getDailyPlayerIdentity();
  const seenIds = new Set();
  const merged = [];
  for (const entry of entries) {
    if (!isValidDailyLeaderboardEntry(entry) || seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    merged.push(entry);
  }
  // ادغام صرفاً در حافظه: localStorage فقط رکورد واقعی بازیکن را دارد و هرگز داده‌ی نمونه نمی‌گیرد.
  if (USE_DAILY_LEADERBOARD_MOCK) {
    for (const mock of getDailyLeaderboardMockEntries(dateKey)) {
      if (!seenIds.has(mock.id)) {
        seenIds.add(mock.id);
        merged.push(mock);
      }
    }
  }
  return merged
    .map(entry => ({ ...entry, isCurrentUser: entry.id === player.id }))
    .sort(compareDailyLeaderboardEntries);
}

async function submitDailyLeaderboardScore(dateKey, entry) {
  pruneDailyLeaderboards(royalTodayKey());
  if (dateKey !== royalTodayKey()) return;
  const record = goldenLoadRecord(dateKey);
  const player = getDailyPlayerIdentity();
  // Local submission must match the current player's saved 3/3 win.
  // This is a consistency check, not server-side authentication.
  if (!record || record.status !== 'won' || !Array.isArray(record.targetWords) ||
      record.targetWords.length !== 3 || !Array.isArray(record.foundTargets) ||
      !record.targetWords.every(word => record.foundTargets.includes(word)) ||
      !record.firstMoveAt || !isValidDailyLeaderboardEntry(entry) || entry.id !== player.id ||
      entry.movesUsed !== record.movesUsed || entry.durationMs !== record.durationMs ||
      entry.completedAt !== record.completedAt) return;
  const key = DAILY_LB_PREFIX + dateKey;
  const raw = localStorage.getItem(key);
  const entries = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(entries)) throw new Error('Invalid daily leaderboard');
  if (entries.some(saved => saved.id === entry.id)) return;
  entries.push({ id: player.id, name: player.name, movesUsed: entry.movesUsed,
    durationMs: entry.durationMs, completedAt: entry.completedAt,
    medal: goldenMedalForMoves(entry.movesUsed), isCurrentUser: true });
  localStorage.setItem(key, JSON.stringify(entries));
}

function pruneDailyLeaderboards(dateKey) {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && /^charkhvazheh_daily_lb_\d{4}-\d{2}-\d{2}$/.test(key) &&
        key.slice(DAILY_LB_PREFIX.length) < dateKey) keys.push(key);
  }
  keys.forEach(key => localStorage.removeItem(key));
}

function isValidDailyLeaderboardEntry(entry) {
  return !!entry && typeof entry.id === 'string' && !!entry.id &&
    typeof entry.name === 'string' && !!entry.name.trim() &&
    Number.isInteger(entry.movesUsed) && entry.movesUsed >= 1 &&
    Number.isFinite(entry.durationMs) && entry.durationMs >= 1000 &&
    Number.isFinite(entry.completedAt) && entry.completedAt > 0 && !!GOLDEN_MEDALS[entry.medal];
}

function getDailyPlayerIdentity() {
  const user = typeof window !== 'undefined' ? window.Telegram?.WebApp?.initDataUnsafe?.user : null;
  const name = [user?.first_name, user?.last_name].filter(value => typeof value === 'string')
    .map(value => value.trim()).filter(Boolean).join(' ') || 'شما';
  // One stable identity per browser profile; Telegram IDs remain distinct.
  return { id: user?.id != null ? `telegram:${user.id}` : 'local-player', name };
}

function formatDailySolveTime(durationMs) {
  const seconds = Math.floor(durationMs / 1000);
  return `${toPersianNum(Math.floor(seconds / 60))}:${toPersianNum(seconds % 60).padStart(2, '۰')}`;
}

// Rank medallion: the numeral is HTML so it stays razor-sharp at any zoom; the
// metallic rim (gold · silver · bronze) and the crown are painted by CSS.
function tonightRankMedallionHtml(rank) {
  const kind = rank === 1 ? 'gold' : rank === 2 ? 'silver' : rank === 3 ? 'bronze' : 'plain';
  return `<span class="dln-rank is-${kind}" aria-label="رتبه ${toPersianNum(rank)}">`
    + `<b aria-hidden="true">${toPersianNum(rank)}</b></span>`;
}

// تاج زرینِ «اشتراک زرّین»: miniature inline SVG که فقط کنار نام بازیکنِ
// دارای اشتراک فعال می‌نشیند (اگرنه نشانه‌گذاری ردیف دقیقاً như پیش می‌ماند)
function tonightVipCrownHtml() {
  return '<svg class="dln-vip-crown" viewBox="0 0 24 18" aria-hidden="true" focusable="false"><use href="#icoVipCrown"/></svg>';
}

function tonightRowHtml(entry, rank, firstId) {
  const vip = entry.isCurrentUser && typeof isVipActive === 'function' && isVipActive();
  const name = goldenEscapeHtml(entry.name);
  return `<div class="dln-row${entry.isCurrentUser ? ' is-me' : ''}" role="listitem">`
    + tonightRankMedallionHtml(rank)
    + `<span class="dln-name">${vip
      ? `<span class="dln-name-line" title="اشتراک زرّین">${tonightVipCrownHtml()}<bdi>${name}</bdi></span>`
      : `<bdi>${name}</bdi>`}`
    + (entry.id === firstId ? '<i class="dln-first">اولین نفر</i>' : '') + '</span>'
    + `<span class="dln-metrics"><span aria-label="مدال ${GOLDEN_MEDALS[entry.medal].label}">${GOLDEN_PACE_SVG[entry.medal]}</span>`
    + `<span>${toPersianNum(entry.movesUsed)} حرکت</span>`
    + `<bdi class="dln-time" dir="ltr" aria-label="زمان حل">${formatDailySolveTime(entry.durationMs)}</bdi></span></div>`;
}

async function refreshTonightLeaderboard() {
  const dateKey = royalTodayKey();
  const request = ++dailyLeaderboardView.request;
  const list = document.getElementById('dailyLeaderboardList');
  const empty = document.getElementById('dailyLeaderboardEmpty');
  const pinned = document.getElementById('dailyLeaderboardMe');
  const status = document.getElementById('dailyLeaderboardStatus');
  if (!list || !empty || !pinned || !status) return;
  list.innerHTML = '';
  list.hidden = false;
  list.setAttribute('aria-busy', 'true');
  empty.hidden = true;
  pinned.hidden = true;
  status.textContent = 'در حال دریافت برترین‌های امشب…';
  try {
    const rec = goldenTodayRecord();
    // Recover an interrupted submission after refresh without inventing timings.
    if (rec?.status === 'won' && rec.durationMs && rec.completedAt) {
      const player = getDailyPlayerIdentity();
      await submitDailyLeaderboardScore(dateKey, { ...player, movesUsed: rec.movesUsed,
        durationMs: rec.durationMs, completedAt: rec.completedAt, medal: rec.medal, isCurrentUser: true });
      dailyLeaderboardView.submitError = false;
    }
    const entries = await fetchDailyLeaderboard(dateKey);
    if (request !== dailyLeaderboardView.request || dateKey !== royalTodayKey()) return;
    const first = entries.reduce((earliest, entry) => !earliest || entry.completedAt < earliest.completedAt ? entry : earliest, null);
    list.innerHTML = entries.slice(0, DAILY_LB_TOP_ROWS).map((entry, index) => tonightRowHtml(entry, index + 1, first.id)).join('');
    list.hidden = entries.length === 0;
    empty.hidden = entries.length > 0;
    const start = document.getElementById('dailyLeaderboardStartBtn');
    if (start) start.hidden = !!rec && rec.status === 'won';
    const meIndex = entries.findIndex(entry => entry.isCurrentUser);
    if (meIndex >= DAILY_LB_TOP_ROWS) {
      pinned.innerHTML = '<span class="dln-pinned-label">رتبه‌ی تو</span><div role="list">'
        + tonightRowHtml(entries[meIndex], meIndex + 1, first.id) + '</div>';
      pinned.hidden = false;
    }
    list.scrollTop = 0;
    status.textContent = dailyLeaderboardView.submitError ? 'ثبت رکورد انجام نشد؛ دوباره جدول را باز کن.' : '';
  } catch (error) {
    if (request !== dailyLeaderboardView.request || dateKey !== royalTodayKey()) return;
    status.textContent = 'جدول در دسترس نیست؛ دوباره این زبانه را باز کن.';
  } finally {
    if (request === dailyLeaderboardView.request) list.setAttribute('aria-busy', 'false');
  }
}

function selectDailyTab(tab, focus) {
  dailyLeaderboardView.tab = tab;
  ++dailyLeaderboardView.request;
  const leaderboard = tab === 'leaderboard';
  ['dailyChallengeTab', 'dailyLeaderboardTab'].forEach((id, index) => {
    const button = document.getElementById(id);
    if (!button) return;
    const selected = leaderboard === (index === 1);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected && focus) button.focus();
  });
  const challenge = document.getElementById('dailyChallengePanel');
  const board = document.getElementById('dailyLeaderboardPanel');
  if (challenge) challenge.hidden = leaderboard;
  if (board) board.hidden = !leaderboard;
  // one fixed plaque height while the board is up: only the list scrolls
  const card = document.getElementById('dailyModalCard');
  if (card) card.classList.toggle('is-board', leaderboard);
  if (leaderboard) refreshTonightLeaderboard();
}

// Royal Treasury Plaques for #dailyModal — miniatures of the vault's inscribed
// plaques. Cracked = solid brushed-gold plaque with the word and a glowing emerald
// badge. Locked = recessed lapis-velvet plaque with a glowing ruby lock gem and one
// gold diamond engraving per letter (never dashes, never question marks).
function royalVaultPlaquesHtml(rec) {
  const found = (rec && rec.foundTargets) || [];
  const targets = (rec && Array.isArray(rec.targetWords) && rec.targetWords.length)
    ? rec.targetWords
    : goldenTargetWordsFor((rec && rec.date) || royalTodayKey());
  return targets.map(word => {
    const isCracked = found.indexOf(word) !== -1;
    const letters = goldenDisplayLetters(word);
    const label = isCracked
      ? `قفل باز شد؛ واژه: ${goldenEscapeHtml(letters.join(''))}`
      : `قفل بسته؛ ${toPersianNum(letters.length)} حرفی`;
    const content = isCracked
      ? '<i class="dmn-gem-badge" aria-hidden="true"><b></b></i>'
        + '<span class="dmn-plaque-word">' + goldenEscapeHtml(letters.join('')) + '</span>'
      : '<i class="dmn-lock-gem" aria-hidden="true"><b></b></i>'
        + '<span class="dmn-diamonds" aria-hidden="true">'
        + letters.map(() => '<i></i>').join('')
        + '</span>';
    return `<div class="dmn-plaque ${isCracked ? 'is-cracked' : 'is-locked'}" role="listitem" aria-label="${label}">`
      + content + '</div>';
  }).join('');
}

// #dailyModal shows the Royal Treasury Plaques; the result overlay keeps its own
// Sealed Vault Cards (goldenResultWordsHtml).
function goldenDailyModalWordsHtml(rec) {
  return royalVaultPlaquesHtml(rec);
}

// Resume copy by how many locks are still sealed — never a move limit and never a
// "chance to win": every resume is a step towards the treasury.
function royalProgressHookHtml(found, total) {
  const left = Math.max(0, total - found);
  if (found <= 0) return 'خزانه‌ی امشب منتظر رمزگشاییِ توست!';
  if (left <= 1) {
    return `<b>${toPersianNum(found)} قفل</b> از <b>${toPersianNum(total)} قفل</b> باز شده — فقط یک رمز تا باز شدن خزانه!`;
  }
  return `<b>${toPersianNum(found)} قفل</b> از <b>${toPersianNum(total)} قفل</b> باز شده — <b>${toPersianNum(left)} چیستان</b> تا گنجینه!`;
}

function royalRefreshDailyModal() {
  const now = new Date();
  const dateKey = royalDateKeyOf(now);
  const record = goldenLoadRecord(dateKey);
  dailyRuntime.modalDateKey = dateKey;
  const no = royalDailyNumber(dateKey);
  const played = !!record && record.status === 'won';
  const targets = record
    ? ((Array.isArray(record.targetWords) && record.targetWords.length) ? record.targetWords : goldenTargetWordsFor(dateKey))
    : [];
  const foundCount = record && Array.isArray(record.foundTargets)
    ? targets.filter(word => record.foundTargets.indexOf(word) !== -1).length
    : 0;
  const movesUsed = record ? Math.max(0, Math.floor(Number(record.movesUsed) || 0)) : 0;
  const inProgress = !!record && record.status === 'playing' && (movesUsed > 0 || foundCount > 0);

  const dateLine = document.getElementById('dailyDateLine');
  if (dateLine) {
    dateLine.innerHTML = `چالش <bdi dir="ltr">#${toPersianNum(no)}</bdi> • ${royalPersianDate(now)}`;
  }

  const ready = document.getElementById('dailyStateReady');
  const progress = document.getElementById('dailyStateProgress');
  const done = document.getElementById('dailyStateDone');
  if (ready) ready.classList.toggle('hidden', played || inProgress);
  if (progress) progress.classList.toggle('hidden', !inProgress);
  if (done) done.classList.toggle('hidden', !played);

  const card = document.getElementById('dailyModalCard');
  if (card) card.classList.remove('is-diamond', 'is-gold', 'is-silver');

  if (inProgress) {
    const wordsEl = document.getElementById('dailyProgressWords');
    if (wordsEl) wordsEl.innerHTML = goldenDailyModalWordsHtml(record);
    const leftEl = document.getElementById('dailyProgressLeft');
    if (leftEl) leftEl.textContent = `${toPersianNum(movesUsed)} حرکت تا اینجا`;
    const hookEl = document.getElementById('dailyProgressHook');
    if (hookEl) hookEl.innerHTML = royalProgressHookHtml(foundCount, targets.length || 3);
  }

  if (played) {
    const medalKey = GOLDEN_MEDALS[record.medal] ? record.medal : goldenMedalForMoves(movesUsed);
    if (card) card.classList.add(`is-${medalKey}`);

    const doneCard = document.getElementById('dailyDoneCard');
    if (doneCard) doneCard.className = `dmn-status-card dmn-done-card is-${medalKey}`;
    const crest = document.getElementById('dailyDoneCrest');
    if (crest) crest.innerHTML = royalTreasuryMedalSvg(medalKey);

    const diamond = medalKey === 'diamond';
    const gold = medalKey === 'gold';
    const movesText = toPersianNum(movesUsed);
    const titleEl = document.getElementById('dailyDoneTitle');
    if (titleEl) {
      titleEl.textContent = diamond ? 'ترکوندی! الماس مالِ تو شد'
        : gold ? 'دمت گرم! مدال طلا رسید' : 'خزانه باز شد! مدال نقره رسید';
    }
    const subEl = document.getElementById('dailyDoneSub');
    if (subEl) {
      subEl.textContent = diamond
        ? `هر ۳ قفل رو فقط با ${movesText} حرکت شکوندی و درِ خزانه رو گشودی!`
        : `هر ۳ قفل رو با ${movesText} حرکت گشودی؛ فرداشب بریم واسه الماس!`;
    }
    const shareLabelEl = document.getElementById('dailyShareLabel');
    if (shareLabelEl) shareLabelEl.textContent = diamond ? 'بفرست تو گروه که بسوزن!' : 'ارسال رکورد و کل‌کل';

    const wordsEl = document.getElementById('dailyDoneWords');
    if (wordsEl) wordsEl.innerHTML = goldenDailyModalWordsHtml(record);

    const stat1Label = document.getElementById('dailyDoneStat1Label');
    const stat1 = document.getElementById('dailyDoneStat1');
    const stat2Label = document.getElementById('dailyDoneStat2Label');
    const stat2 = document.getElementById('dailyDoneStat2');
    if (stat1Label) stat1Label.textContent = 'مدال';
    if (stat1) stat1.textContent = GOLDEN_MEDALS[medalKey].label;
    if (stat2Label) stat2Label.textContent = 'حرکت';
    if (stat2) stat2.textContent = toPersianNum(movesUsed);

    const fomo = document.getElementById('dailyDoneFomo');
    if (fomo) fomo.innerHTML = '';
  }

  royalUpdateDailyCountdown();
  royalRefreshMedallion();
  if (dailyLeaderboardView.tab === 'leaderboard') refreshTonightLeaderboard();
}

function royalUpdateDailyCountdown() {
  const text = royalFormatCountdown(royalMsToMidnight());
  ['dailyCountdown', 'dailyProgressCountdown', 'dailyDoneCountdown', 'dailyLeaderboardCountdown'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  });
  if (dailyRuntime.active) royalUpdateHeaderCountdown();
}

function royalUpdateHeaderCountdown() {
  const el = document.getElementById('dailyHeaderCountdown');
  if (!el) return;
  const text = royalFormatCountdown(royalMsToMidnight());
  if (el.textContent !== text) el.textContent = text;
}

function royalStartHeaderCountdown() {
  royalStopHeaderCountdown();
  royalUpdateHeaderCountdown();
  dailyRuntime.headerCountdownId = setInterval(() => {
    const game = document.getElementById('game-screen');
    if (!dailyRuntime.active || !game || !game.classList || !game.classList.contains('daily-mode')) {
      royalStopHeaderCountdown();
      return;
    }
    royalUpdateHeaderCountdown();
  }, 1000);
}

function royalStopHeaderCountdown() {
  if (dailyRuntime.headerCountdownId != null) {
    clearInterval(dailyRuntime.headerCountdownId);
    dailyRuntime.headerCountdownId = null;
  }
}

function royalOpenDailyDetails() {
  const rec = goldenTodayRecord();
  if (!rec || rec.status !== 'won') return;
  // still unclaimed: the reward is waiting in the vault, take the player there
  if (!goldenRecordClaimed(rec)) {
    royalStartDailyChallenge();
    return;
  }
  const dailyModal = document.getElementById('dailyModal');
  if (dailyModal) closeModal(dailyModal);
  goldenOpenResultModal();
  const recordModal = document.getElementById('dailyRecordModal');
  const medallion = document.getElementById('dailyMedallionBtn');
  if (recordModal && medallion) recordModal.returnFocus = medallion;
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
  selectDailyTab('challenge');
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
  btn.setAttribute('aria-label', solved ? 'چالش شبانه • امروز حل شد' : 'چالش شبانه • هنوز حل نشده');
  const pip = typeof btn.querySelector === 'function' ? btn.querySelector('.medallion-pip') : null;
  if (pip) pip.setAttribute('title', solved ? 'حل‌شده امروز' : 'چالش تازه');
}

/* ────────────────────────────────────────────────────────────────
 *  ۱۰) Weekly Leaderboard — provider, adapter, podium renderer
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
  const totalLevels = (typeof MAP_TOTAL === 'number' && MAP_TOTAL) ? MAP_TOTAL : 200;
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
  const gem = kind === 'silver'
    ? ['#8FC2FF', '#2E67B8']
    : kind === 'bronze'
    ? ['#FFD08A', '#B65A16']
    : ['#7BE8F0', '#C43A3A'];
  const gid = `lbCrown-${kind}`;
  return `<svg viewBox="0 0 48 34" aria-hidden="true"><defs>`
    + `<linearGradient id="${gid}" x1="0%" y1="0%" x2="0%" y2="100%">`
    + `<stop offset="0%" stop-color="${palette[0]}"/><stop offset="42%" stop-color="${palette[1]}"/>`
    + `<stop offset="78%" stop-color="${palette[2]}"/><stop offset="100%" stop-color="${palette[3]}"/>`
    + `</linearGradient></defs>`
    + `<path d="M7 25.5 4.6 9.5l9.8 6.8L24 4.6l9.6 11.7 9.8-6.8L41 25.5z" fill="url(#${gid})" stroke="#FFF6DC" stroke-width="1.2" stroke-linejoin="round"/>`
    + `<path d="M9.5 12.6l1.6 8.6" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="1.4" stroke-linecap="round"/>`
    + `<path d="M38.5 12.6l-1.6 8.6" stroke="#FFFFFF" stroke-opacity=".35" stroke-width="1.2" stroke-linecap="round"/>`
    + `<rect x="7" y="24.5" width="34" height="6.2" rx="2.6" fill="url(#${gid})" stroke="#FFF6DC" stroke-width="1.1"/>`
    + `<rect x="9.5" y="26.6" width="28" height="1.4" rx=".7" fill="#FFFFFF" fill-opacity=".32"/>`
    + `<circle cx="24" cy="4.6" r="2.2" fill="${palette[0]}" stroke="${palette[3]}" stroke-width=".7"/>`
    + `<circle cx="4.6" cy="9.5" r="2" fill="${palette[0]}" stroke="${palette[3]}" stroke-width=".7"/>`
    + `<circle cx="43.4" cy="9.5" r="2" fill="${palette[0]}" stroke="${palette[3]}" stroke-width=".7"/>`
    + `<circle cx="24" cy="27.6" r="2.1" fill="${gem[0]}" stroke="#FFF6DC" stroke-width=".8"/>`
    + `<circle cx="14" cy="27.6" r="1.4" fill="${gem[1]}" stroke="#FFF6DC" stroke-width=".6"/>`
    + `<circle cx="34" cy="27.6" r="1.4" fill="${gem[1]}" stroke="#FFF6DC" stroke-width=".6"/>`
    + `</svg>`;
}

function royalPodiumSpotHtml(entry) {
  if (!entry) return '';
  const kind = entry.rank === 1 ? 'gold' : entry.rank === 2 ? 'silver' : 'bronze';
  const me = entry.isPlayer ? ' is-me' : '';
  const meTag = entry.isPlayer ? '<i class="lb-spot-me-tag">شما</i>' : '';
  return `<div class="lb-spot lb-spot--${entry.rank} is-${kind}${me}" role="listitem" aria-label="رتبه ${toPersianNum(entry.rank)}: ${entry.name} با ${toPersianNum(entry.score)} امتیاز">`
    + `<div class="lb-spot-top">`
    + `<span class="lb-crown${entry.rank === 1 ? '' : ' lb-crown--sm'}" aria-hidden="true">${royalCrownSvg(kind)}</span>`
    + `<span class="lb-avatar" aria-hidden="true"><span class="lb-avatar-initial">${entry.avatarInitial || '؟'}</span></span>`
    + `<span class="lb-spot-name">${entry.name}${meTag}</span>`
    + `<span class="lb-spot-score"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icoMintCoin"/></svg><b>${toPersianNum(entry.score)}</b></span>`
    + `</div>`
    + `<div class="lb-pedestal" aria-hidden="true"><span class="lb-pedestal-num">${toPersianNum(entry.rank)}</span></div>`
    + `</div>`;
}

function royalRowHtml(entry) {
  const me = entry.isPlayer ? ' is-me' : '';
  const meTag = entry.isPlayer ? '<i>شما</i>' : '';
  return `<div class="lb-row${me}" role="listitem" aria-label="رتبه ${toPersianNum(entry.rank)}: ${entry.name} با ${toPersianNum(entry.score)} امتیاز">`
    + `<span class="lb-rank-pill">${toPersianNum(entry.rank)}</span>`
    + `<span class="lb-row-avatar" aria-hidden="true">${entry.avatarInitial || '؟'}</span>`
    + `<span class="lb-row-name">${entry.name}${meTag}</span>`
    + `<span class="lb-row-score"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icoMintCoin"/></svg><b>${toPersianNum(entry.score)}</b></span>`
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
  const chaseEl = document.getElementById('lbMeChaseText');
  const meBar = document.getElementById('lbMeBar');
  if (rankEl) rankEl.textContent = player ? toPersianNum(player.rank) : '—';
  if (avatarEl) avatarEl.textContent = (player && player.avatarInitial) || 'ش';
  if (detailEl) {
    detailEl.textContent = `${toPersianNum(stats.stagesDone)} مرحله • ${toPersianNum(stats.dailyThisWeek)} چالش`;
  }
  if (scoreEl) scoreEl.textContent = toPersianNum(stats.score);

  // فاصله‌ی دقیق امتیاز تا بازیکنِ رتبه‌ی بالاتر (انگیزه‌ی تعقیب رتبه)
  let chaseText = 'صدرنشین تالار برترین‌ها';
  let isChampion = true;
  if (player && player.rank > 1) {
    const all = board.entries || [];
    const idx = all.findIndex(entry => entry.isPlayer);
    const above = idx > 0 ? all[idx - 1] : null;
    if (above) {
      const diff = Math.max(0, Math.round(Number(above.score) || 0) - Math.round(Number(player.score) || 0));
      chaseText = `${toPersianNum(diff)} امتیاز تا رتبه‌ی ${toPersianNum(player.rank - 1)}`;
      isChampion = false;
    }
  }
  if (chaseEl) chaseEl.textContent = chaseText;
  if (meBar) meBar.classList.toggle('is-champion', isChampion);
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
  // The 5-Tier Weekly League (js/weekly-league.js) owns this entry point now.
  if (typeof openWeeklyLeague === 'function') {
    openWeeklyLeague();
    return;
  }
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
 *  ۱۱) Modal close hook + event wiring + init
 * ──────────────────────────────────────────────────────────────── */
function onModalClosed(modal) {
  const id = modal && modal.id;
  if (id === 'dailyModal') {
    ++dailyLeaderboardView.request;
    royalStopDailyCountdown();
  } else if (id === 'leaderboardModal') {
    royalStopWeekCountdown();
  } else if (id === 'dailyRecordModal') {
    royalStopResultCountdown();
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
  royalBindClick('dailyMedallionBtn', () => {
    // a finished day goes straight back into its open treasury
    const rec = goldenTodayRecord();
    if (rec && rec.status === 'won') royalStartDailyChallenge();
    else royalOpenDailyModal();
  });
  royalBindClick('vaultClaimBtn', () => vaultClaimReward());
  royalBindClick('vaultResultBtn', () => vaultOpenResult());
  royalBindClick('dailyRecordBoardBtn', () => {
    royalLeaveDailyToMenu();
    royalOpenDailyModal();
    selectDailyTab('leaderboard');
  });
  royalBindClick('leaderboardMedallionBtn', () => royalOpenLeaderboard());
  royalBindClick('dailyStartBtn', () => royalStartDailyChallenge());
  royalBindClick('dailyContinueBtn', () => royalStartDailyChallenge());
  royalBindClick('dailyChallengeTab', () => selectDailyTab('challenge'));
  royalBindClick('dailyLeaderboardTab', () => selectDailyTab('leaderboard'));
  royalBindClick('dailyLeaderboardStartBtn', () => royalStartDailyChallenge());
  ['dailyChallengeTab', 'dailyLeaderboardTab'].forEach(id => {
    const tab = document.getElementById(id);
    if (!tab) return;
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'challenge' : event.key === 'End' ? 'leaderboard'
        : dailyLeaderboardView.tab === 'challenge' ? 'leaderboard' : 'challenge';
      selectDailyTab(next, true);
    });
  });
  royalBindClick('dailyShareBtn', () => { goldenShareRecord(goldenTodayRecord()); });
  royalBindClick('dailyDetailsBtn', () => { royalOpenDailyDetails(); });
  royalBindClick('dailyBoardBtn', () => selectDailyTab('leaderboard', true));
  royalBindClick('dailyRecordShareBtn', () => {
    goldenShareRecord(goldenCurrentResultRecord());
  });
  royalBindClick('dailyRecordMenuBtn', () => royalLeaveDailyToMenu());
  const goalSlots = document.getElementById('hudGoalSlots');
  if (goalSlots && typeof goalSlots.addEventListener === 'function') {
    goalSlots.addEventListener('click', goldenSelectRiddleFromEvent);
    goalSlots.addEventListener('keydown', event => {
      if (!event || (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar')) return;
      if (goldenSelectRiddleFromEvent(event) && typeof event.preventDefault === 'function') event.preventDefault();
    });
  }
  royalBindClick('menuDiamondPill', () => {
    const popover = document.getElementById('menuDiamondPopover');
    const open = !!(popover && popover.classList && popover.classList.contains('hidden'));
    royalSetDiamondPopover(open);
  });
  royalBindClick('menuDiamondBackdrop', () => royalSetDiamondPopover(false));
  royalBindClick('diamondDailyCta', () => {
    royalSetDiamondPopover(false);
    royalOpenDailyModal();
  });

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('pointerdown', event => {
      const popover = document.getElementById('menuDiamondPopover');
      if (!popover || popover.classList.contains('hidden')) return;
      const target = event && event.target;
      if (target && typeof target.closest === 'function' && target.closest('.menu-diamond-wrap')) return;
      royalSetDiamondPopover(false);
    });
    document.addEventListener('keydown', event => {
      if (event && event.key === 'Escape') royalSetDiamondPopover(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') return;
      royalRefreshMedallion();
      fetchDailyLeaderboard(royalTodayKey()).catch(() => {});
      if (dailyRuntime.active) wakeBoardLoop();
      const dailyModal = document.getElementById('dailyModal');
      if (dailyModal && dailyModal.classList && dailyModal.classList.contains('is-open')) {
        royalRefreshDailyModal();
      }
      const resultModal = document.getElementById('dailyRecordModal');
      if (resultModal && resultModal.classList && resultModal.classList.contains('is-open')) {
        royalUpdateResultCountdown();
      }
    });
  }
}

function royalUpdateResultCountdown() {
  const el = document.getElementById('dailyResultCountdown');
  if (el) el.textContent = royalFormatCountdown(royalMsToMidnight());
}

/* ────────────────────────────────────────────────────────────────
 *  ۱۱.۱) Direct incoming deep-link → Midnight Challenge boot routing
 *  Telegram start_param / URL query / hash all launch straight into
 *  today's board (or the finished result card) without showing #menu-screen.
 * ──────────────────────────────────────────────────────────────── */
function royalIsDailyStartParam(raw) {
  const value = String(raw == null ? '' : raw).trim();
  return value === 'daily' || value.indexOf('daily_') === 0;
}

function royalQueryParam(rawQuery, key) {
  const query = String(rawQuery || '').replace(/^\?/, '');
  try {
    if (typeof URLSearchParams === 'function') {
      return new URLSearchParams(query).get(key);
    }
  } catch (error) { /* fall through to regex */ }
  const match = query.match(new RegExp(`(?:^|&)${key}=([^&]*)`));
  if (!match) return null;
  try { return decodeURIComponent(match[1].replace(/\+/g, ' ')); } catch (error) { return match[1]; }
}

function royalDetectDailyDeepLink() {
  try {
    const tg = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp;
    if (tg && typeof tg.ready === 'function') tg.ready();
    if (tg && tg.initDataUnsafe && royalIsDailyStartParam(tg.initDataUnsafe.start_param)) return true;
  } catch (error) { /* ignore unavailable Telegram API */ }

  try {
    const loc = typeof window !== 'undefined' ? window.location : (typeof location !== 'undefined' ? location : null);
    if (!loc) return false;
    const query = loc.search || '';
    if (royalQueryParam(query, 'mode') === 'daily') return true;
    if (royalQueryParam(query, 'daily') === '1') return true;
    if (royalIsDailyStartParam(royalQueryParam(query, 'tgWebAppStartParam'))) return true;
    if (royalIsDailyStartParam(royalQueryParam(query, 'startapp'))) return true;
    const hash = String(loc.hash || '').replace(/^#/, '').split('?')[0];
    if (hash === 'daily') return true;
  } catch (error) { /* ignore */ }
  return false;
}

function royalClearDailyDeepLink() {
  try {
    const loc = typeof window !== 'undefined' ? window.location : null;
    const history = typeof window !== 'undefined' ? window.history : null;
    if (loc && history && typeof history.replaceState === 'function' && loc.origin && loc.pathname) {
      history.replaceState(null, '', `${loc.origin}${loc.pathname}`);
    }
  } catch (error) { /* private / file:// origins — ignore */ }
}

function royalHandleDailyDeepLink(options) {
  if (!royalDetectDailyDeepLink()) return false;
  royalClearDailyDeepLink();
  royalStartDailyChallenge(options);   // a finished day lands in its open vault
  return true;
}

function initDailyLeaderboard() {
  dailyRuntime.dayKey = royalTodayKey();
  fetchDailyLeaderboard(dailyRuntime.dayKey).catch(() => {});
  installRoyalDiamondHUD();
  installRoyalDiamondReturnHook();
  royalBindEvents();
  royalRefreshMedallion();
  // before the deep link, so the payout toast lands while the menu is still up
  const paidPast = royalPayPastVaultRewards();
  // نقطه‌ی ورود لینک مستقیم (پس از آماده‌شدن state و DOM در window.onload)
  // the payout toast must not be covered by the «challenge started» one
  royalHandleDailyDeepLink({ quiet: !!paidPast });

  // پایش سبک تغییر روز برای مدالیون (فقط هنگام عوض‌شدن تاریخ دست به DOM می‌زند)
  if (dailyRuntime.dayWatchId == null) {
    dailyRuntime.dayWatchId = setInterval(() => {
      const key = royalTodayKey();
      if (key === dailyRuntime.dayKey) return;
      dailyRuntime.dayKey = key;
      fetchDailyLeaderboard(key).catch(() => {});
      royalRefreshMedallion();
      royalUpdateDailyCountdown();
    }, 1000);
  }
}

/* ────────────────────────────────────────────────────────────────
 *  ۱۲) Public surface for backend integration & QA
 * ──────────────────────────────────────────────────────────────── */
if (typeof window !== 'undefined') {
  window.CharkhLeaderboard = {
    fetchDailyLeaderboard,
    submitDailyLeaderboardScore,
    getDailyPlayerIdentity,
    getWeeklyLeaderboard,
    fetchWeeklyLeaderboard: royalFetchWeeklyLeaderboard,
    getPlayerStats: royalPlayerStats,
    getTodayRecord: royalTodayRecord,
    getDailySeed: royalDateSeed,
    getDailyChallengeNumber: royalDailyNumber,
    startDailyChallenge: royalStartDailyChallenge,
    getVaultReward: dailyVaultRewardState,
    claimVaultReward: vaultClaimReward,
    shareTodayRecord: () => goldenShareRecord(goldenTodayRecord()),
    // Midnight daily surface (QA / backend)
    getGoldenTodayState: goldenTodayRecord,
    getGoldenTargetWords: goldenTargetWordsFor,
    getGoldenShareText: goldenShareText,
    getDailyShareUrl,
    handleDailyDeepLink: royalHandleDailyDeepLink
  };
}
