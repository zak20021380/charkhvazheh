/* ============================================================================
 *  js/daily-leaderboard.js — Daily Challenge + Weekly Leaderboard
 *  ----------------------------------------------------------------------------
 *  چرخ‌واژه — additive classic script loaded right after js/ui-input.js.
 *  Contents:
 *   ۱) "Golden Row Rubik-Wordle" Daily Challenge (چالش شبانه‌ی خط طلایی):
 *      · deterministic date-seeded 4-letter Persian secret word (TARGET_WORDS)
 *      · deterministic 4×4 board with the secret placed on Row 1 (Persian RTL)
 *        and 5–6 verified wrap slides → always solvable in ≤ 6 moves
 *      · 12-move limit, zero power-ups, live 2-pass Wordle feedback on Row 1
 *      · medal tiers (Diamond ≤5 · Gold ≤8 · Silver ≤12) + daily streak
 *      · anti-cheat persistence in localStorage after EVERY slide (separate key;
 *        the campaign save/board is mirrored through practiceSnapshot and never
 *        modified or advanced)
 *      · jewel-toned result overlay + spoiler-free Telegram share card
 *   ۲) Legacy solved-day store (leaderboard score + menu medallion).
 *   ۳) Weekly Champions Podium leaderboard with a live player score and a
 *      single-point backend adapter (window.CharkhLeaderboardAPI).
 *
 *  Hooks called from js/ui-input.js / js/board-engine.js / js/renderer.js
 *  (all guarded with typeof there):
 *    isDailyGoldenActive() · isDailyGoldenFinished() · noteDailyMove() ·
 *    onDailyGoldenSlideResolved() · dailyGoldenTileInfo(tile) ·
 *    onDailyPuzzleSolved() · handleDailyVictory(summary) · onExitDailyMode() ·
 *    onModalClosed(modal) · initDailyLeaderboard()
 * ==========================================================================*/

const DAILY_STORE_KEY = 'charkhvazheh_daily_v1';
const GOLDEN_STORE_KEY = 'charkhvazheh_golden_daily_v1';
const DAILY_MODE_LEVEL = 35;          // snapshot marker only — the golden board is built locally
const DAILY_REWARD_COINS = 50;
const DAILY_SCORE_STAGE = 100;
const DAILY_SCORE_DAILY = 250;
const DAILY_EPOCH_UTC = Date.UTC(2025, 2, 21);   // 1 Farvardin 1404 → challenge #1
const DAILY_STORE_HISTORY = 120;

/* ── Golden Row constants ─────────────────────────────────────────────── */
const GOLDEN_SIZE = 4;
const GOLDEN_ROW = 1;                 // the Golden Target Row (2nd row from the top)
const GOLDEN_MAX_MOVES = 12;
const GOLDEN_MIN_SLIDES = 5;
const GOLDEN_MAX_SLIDES = 6;
const GOLDEN_DIAMOND_BONUS = 25;
const GOLDEN_DIAMOND_MAX = 5;         // 1–5 moves  → Diamond
const GOLDEN_GOLD_MAX = 8;            // 6–8 moves  → Gold (9–12 → Silver)
const GOLDEN_DECOY_POOL = ['ا', 'ن', 'ر', 'د', 'م', 'س', 'ت', 'ب', 'ک', 'ی', 'و', 'ه', 'ل', 'ش', 'پ', 'گ', 'ز', 'ف', 'ج', 'خ', 'چ', 'ح'];
const GOLDEN_MEDALS = {
  diamond: { key: 'diamond', label: 'الماس', emoji: '💎', maxMoves: 5 },
  gold: { key: 'gold', label: 'طلا', emoji: '🥇', maxMoves: 8 },
  silver: { key: 'silver', label: 'نقره', emoji: '🥈', maxMoves: 12 }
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
  dateKey: null,
  challengeNo: 0,
  secret: '',
  board: [],
  movesUsed: 0,
  moveHistory: [],
  discovered: {},
  lastStatuses: null,   // array[4] indexed by RTL word position (0 = rightmost)
  status: 'playing',    // 'playing' | 'won' | 'lost'
  streak: 0,
  medal: null,
  reward: 0,
  rewarded: false,
  solvedAt: 0,
  finished: false,
  resultTimer: null,
  resultCountdownId: null,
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
let goldenCrestSeq = 0;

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
 *  ۳) Golden daily store — exact in-progress / completed puzzle state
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
  return rec && typeof rec === 'object' ? rec : null;
}

function goldenTodayRecord() {
  return goldenLoadRecord(royalTodayKey());
}

function goldenSaveRecord(dateKey, patch) {
  const store = goldenLoadStore();
  const prev = store.records[dateKey] && typeof store.records[dateKey] === 'object' ? store.records[dateKey] : {};
  const src = patch || {};
  const board = Array.isArray(src.board)
    ? src.board.map(row => (Array.isArray(row) ? row.join('') : String(row || '')))
    : (Array.isArray(prev.board) ? prev.board : []);
  const history = Array.isArray(src.moveHistory)
    ? src.moveHistory.map(row => (Array.isArray(row) ? row.slice(0, GOLDEN_SIZE) : []))
    : (Array.isArray(prev.moveHistory) ? prev.moveHistory : []);
  const discovered = src.discovered && typeof src.discovered === 'object'
    ? { ...src.discovered }
    : (prev.discovered && typeof prev.discovered === 'object' ? { ...prev.discovered } : {});
  const status = (src.status === 'playing' || src.status === 'won' || src.status === 'lost')
    ? src.status
    : (prev.status === 'won' || prev.status === 'lost' ? prev.status : 'playing');
  const next = {
    date: dateKey,
    challengeNo: Math.max(1, Math.floor(Number(src.challengeNo != null ? src.challengeNo : prev.challengeNo) || royalDailyNumber(dateKey))),
    secretWord: String(src.secretWord != null ? src.secretWord : (prev.secretWord || '')),
    board,
    movesUsed: Math.max(0, Math.min(GOLDEN_MAX_MOVES, Math.floor(Number(src.movesUsed != null ? src.movesUsed : prev.movesUsed) || 0))),
    moveHistory: history,
    discovered,
    status,
    streak: Math.max(0, Math.floor(Number(src.streak != null ? src.streak : prev.streak) || 0)),
    medal: src.medal !== undefined ? src.medal : (prev.medal || null),
    reward: Math.max(0, Math.floor(Number(src.reward != null ? src.reward : prev.reward) || 0)),
    rewarded: src.rewarded != null ? !!src.rewarded : !!prev.rewarded,
    startedAt: Number(prev.startedAt) || Date.now(),
    updatedAt: Date.now(),
    solvedAt: Math.max(0, Math.floor(Number(src.solvedAt != null ? src.solvedAt : prev.solvedAt) || 0))
  };
  store.records[dateKey] = next;
  goldenWriteStore(store);
  return next;
}

/* ────────────────────────────────────────────────────────────────
 *  ۴) Deterministic secret word + guaranteed-solvable 4×4 puzzle
 * ──────────────────────────────────────────────────────────────── */
function goldenWordPool() {
  if (typeof TARGET_BY_LEN !== 'undefined' && TARGET_BY_LEN[4] && TARGET_BY_LEN[4].length) {
    return TARGET_BY_LEN[4].filter(word => typeof word === 'string' && word.length === GOLDEN_SIZE);
  }
  const raw = (typeof window !== 'undefined' && window.TARGET_WORDS && Array.isArray(window.TARGET_WORDS[4]))
    ? window.TARGET_WORDS[4] : [];
  return raw
    .map(word => (typeof normalizeWord === 'function' ? normalizeWord(String(word || '')) : String(word || '')))
    .filter(word => word.length === GOLDEN_SIZE);
}

// One clean 4-letter everyday Persian word per local date (never repeats yesterday)
function goldenSecretWordFor(dateKey) {
  const pool = goldenWordPool();
  if (!pool.length) return '';
  const rng = createRng(`charkhvazheh:golden-daily:${dateKey}:word`);
  let index = rng.int(pool.length);
  const parts = String(dateKey).split('-').map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const y = new Date(parts[0], parts[1] - 1, parts[2]);
    y.setDate(y.getDate() - 1);
    const yRng = createRng(`charkhvazheh:golden-daily:${royalDateKeyOf(y)}:word`);
    if (yRng.int(pool.length) === index) index = (index + 1) % pool.length;
  }
  return pool[index];
}

// Row 1 read in Persian RTL order: column 3 → 2 → 1 → 0
function goldenRowString(cells) {
  const row = cells[GOLDEN_ROW];
  return `${row[3]}${row[2]}${row[1]}${row[0]}`;
}

// Same wrap-around semantics as applyCyclicShift / shiftCells (steps > 0 → right/down)
function goldenShiftCells(cells, axis, index, steps) {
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

function goldenCloneCells(cells) {
  return cells.map(row => row.slice());
}

function goldenWordOnLine(cells, axis, index) {
  if (axis === 'ROW') {
    const row = cells[index];
    return `${row[3]}${row[2]}${row[1]}${row[0]}`;
  }
  let line = '';
  for (let r = 0; r < GOLDEN_SIZE; r++) line += cells[r][index];
  return line;
}

function goldenWordAppearsAnywhere(cells, word) {
  for (let i = 0; i < GOLDEN_SIZE; i++) {
    if (goldenWordOnLine(cells, 'ROW', i) === word) return true;
    if (goldenWordOnLine(cells, 'COL', i) === word) return true;
  }
  return false;
}

// Is the Golden Row solvable within `depth` row/column slides? (24 moves per ply)
function goldenSolvedWithin(cells, word, depth) {
  for (let a = 0; a < 2; a++) {
    const axis = a === 0 ? 'ROW' : 'COL';
    for (let index = 0; index < GOLDEN_SIZE; index++) {
      for (let steps = 1; steps < GOLDEN_SIZE; steps++) {
        const next = goldenCloneCells(cells);
        goldenShiftCells(next, axis, index, steps);
        if (goldenRowString(next) === word) return true;
        if (depth > 1 && goldenSolvedWithin(next, word, depth - 1)) return true;
      }
    }
  }
  return false;
}

// Deterministic puzzle: secret on Row 1 (RTL) + balanced decoy letters (never
// from the secret word) + 5–6 verified wrap slides. Every slide is invertible,
// so applying the inverses in reverse order solves the board in ≤ 6 moves.
function goldenBuildPuzzle(dateKey, secret) {
  const word = String(secret || '');
  const N = GOLDEN_SIZE;
  const secretSet = new Set(word.split(''));
  const pool = GOLDEN_DECOY_POOL.filter(ch => !secretSet.has(ch));
  let fallback = null;

  for (let attempt = 0; attempt < 160; attempt++) {
    // 1) base board — secret word in RTL order on the Golden Target Row
    const cells = Array.from({ length: N }, () => Array(N).fill(''));
    for (let k = 0; k < N; k++) cells[GOLDEN_ROW][N - 1 - k] = word[k] || '';

    // 2) balanced decoy letters (least-used first; never the secret's letters)
    const rng = createRng(`charkhvazheh:golden-daily:${dateKey}:fill:${attempt}`);
    const counts = {};
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (cells[r][c]) continue;
        const eligible = pool.filter(ch => (counts[ch] || 0) < 2);
        const list = eligible.length ? eligible : pool.slice();
        let min = Infinity;
        for (let i = 0; i < list.length; i++) {
          const n = counts[list[i]] || 0;
          if (n < min) min = n;
        }
        const least = list.filter(ch => (counts[ch] || 0) === min);
        const ch = least[rng.int(least.length)];
        counts[ch] = (counts[ch] || 0) + 1;
        cells[r][c] = ch;
      }
    }

    // 3) scramble with 5–6 deterministic slides (axes alternate; the first slide
    //    always touches Row 1 so the secret word never stays in place)
    const srng = createRng(`charkhvazheh:golden-daily:${dateKey}:scramble:${attempt}`);
    const slideCount = GOLDEN_MIN_SLIDES + srng.int(GOLDEN_MAX_SLIDES - GOLDEN_MIN_SLIDES + 1);
    const scrambled = goldenCloneCells(cells);
    const moves = [];
    let prevAxis = null;
    for (let i = 0; i < slideCount; i++) {
      const axis = i === 0
        ? (srng() < 0.5 ? 'ROW' : 'COL')
        : (prevAxis === 'ROW' ? 'COL' : 'ROW');
      let index = srng.int(N);
      if (i === 0 && axis === 'ROW') index = GOLDEN_ROW;
      const steps = 1 + srng.int(N - 1);
      goldenShiftCells(scrambled, axis, index, steps);
      moves.push({ axis, index, steps });
      prevAxis = axis;
    }

    if (goldenRowString(scrambled) === word) continue;
    if (!fallback) fallback = { board: scrambled, moves, slideCount };
    if (goldenWordAppearsAnywhere(scrambled, word)) continue;
    if (goldenSolvedWithin(scrambled, word, 2)) continue;   // no 1–2 move accidental solve
    return { board: scrambled, moves, slideCount };
  }

  // Practically unreachable safety net: keep scrambling deterministically until
  // Row 1 is no longer the secret word (solvability is still guaranteed).
  const base = fallback ? fallback.board : Array.from({ length: N }, () => Array(N).fill(pool[0] || 'ن'));
  for (let i = 0; i < 40 && goldenRowString(base) === word; i++) {
    goldenShiftCells(base, 'ROW', GOLDEN_ROW, 1);
  }
  return { board: base, moves: [], slideCount: 0 };
}

// Strict 2-pass Wordle evaluation (guess & secret are normalized arrays, RTL order)
function goldenEvaluate(guess, secret) {
  const len = GOLDEN_SIZE;
  const s = String(secret || '').split('');
  const result = new Array(len).fill('absent');
  const remaining = {};
  for (let i = 0; i < len; i++) {
    if (guess[i] === s[i]) result[i] = 'correct';
    else remaining[s[i]] = (remaining[s[i]] || 0) + 1;
  }
  for (let i = 0; i < len; i++) {
    if (result[i] === 'correct') continue;
    const ch = guess[i];
    if ((remaining[ch] || 0) > 0) {
      result[i] = 'present';
      remaining[ch] -= 1;
    }
  }
  return result;
}

function goldenMedalForMoves(moves) {
  const m = Math.max(1, Math.floor(Number(moves) || 1));
  if (m <= GOLDEN_DIAMOND_MAX) return 'diamond';
  if (m <= GOLDEN_GOLD_MAX) return 'gold';
  return 'silver';
}

// Best medal still achievable from the current move count (the "on pace" badge)
function goldenPaceMedal() {
  if (dailyRuntime.status === 'won') return dailyRuntime.medal || goldenMedalForMoves(dailyRuntime.movesUsed);
  if (dailyRuntime.status === 'lost') return null;
  const used = Math.max(0, dailyRuntime.movesUsed);
  if (used < GOLDEN_DIAMOND_MAX) return 'diamond';
  if (used < GOLDEN_GOLD_MAX) return 'gold';
  return 'silver';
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

function goldenBoardFromRecord(record, secret) {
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
  // integrity: every secret letter must still exist on the board
  const counts = {};
  board.forEach(row => row.forEach(ch => { counts[ch] = (counts[ch] || 0) + 1; }));
  const need = {};
  String(secret || '').split('').forEach(ch => { need[ch] = (need[ch] || 0) + 1; });
  const keys = Object.keys(need);
  for (let i = 0; i < keys.length; i++) {
    if ((counts[keys[i]] || 0) < need[keys[i]]) return null;
  }
  return board;
}

/* ────────────────────────────────────────────────────────────────
 *  ۵) Daily runtime — flags + hooks used by the engine / renderer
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

// Renderer hook: null outside daily mode; otherwise { golden, status }
function dailyGoldenTileInfo(tile) {
  if (!dailyRuntime.active || !tile) return null;
  const golden = tile.r === GOLDEN_ROW;
  let status = null;
  if (golden && dailyRuntime.lastStatuses) {
    const pos = GOLDEN_SIZE - 1 - tile.c;   // column 3 → word position 0 (RTL)
    status = dailyRuntime.lastStatuses[pos] || null;
  }
  return { golden, status };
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
    secretWord: dailyRuntime.secret,
    board,
    movesUsed: dailyRuntime.movesUsed,
    moveHistory: dailyRuntime.moveHistory,
    discovered: dailyRuntime.discovered,
    status: dailyRuntime.status,
    streak: dailyRuntime.streak,
    medal: dailyRuntime.medal,
    reward: dailyRuntime.reward,
    rewarded: dailyRuntime.rewarded,
    solvedAt: dailyRuntime.solvedAt
  });
}

// Restore today's exact board/moves/history or create a fresh deterministic puzzle
function goldenRestoreOrCreate(dateKey) {
  const secret = dailyRuntime.secret;
  const saved = goldenLoadRecord(dateKey);
  const savedBoard = (saved && saved.secretWord === secret) ? goldenBoardFromRecord(saved, secret) : null;

  if (savedBoard) {
    const history = (Array.isArray(saved.moveHistory) ? saved.moveHistory : [])
      .filter(row => Array.isArray(row) && row.length === GOLDEN_SIZE &&
        row.every(s => s === 'correct' || s === 'present' || s === 'absent'))
      .slice(0, GOLDEN_MAX_MOVES)
      .map(row => row.slice());
    const discovered = {};
    if (saved.discovered && typeof saved.discovered === 'object') {
      Object.keys(saved.discovered).forEach(ch => {
        const st = saved.discovered[ch];
        if (ch.length === 1 && (st === 'correct' || st === 'present' || st === 'absent')) discovered[ch] = st;
      });
    }
    const movesUsed = history.length;
    const rowLetters = savedBoard[GOLDEN_ROW].slice().reverse().join('');
    const allCorrect = rowLetters === secret;
    let status = (saved.status === 'won' || saved.status === 'lost' || saved.status === 'playing') ? saved.status : 'playing';
    if (allCorrect) status = 'won';
    else if (status === 'won') status = movesUsed >= GOLDEN_MAX_MOVES ? 'lost' : 'playing';
    else if (movesUsed >= GOLDEN_MAX_MOVES) status = 'lost';

    dailyRuntime.board = savedBoard;
    dailyRuntime.movesUsed = movesUsed;
    dailyRuntime.moveHistory = history;
    dailyRuntime.discovered = discovered;
    dailyRuntime.status = status;
    dailyRuntime.streak = Math.max(0, Math.floor(Number(saved.streak) || 0));
    dailyRuntime.medal = status === 'won'
      ? (GOLDEN_MEDALS[saved.medal] ? saved.medal : goldenMedalForMoves(movesUsed))
      : null;
    dailyRuntime.reward = Math.max(0, Math.floor(Number(saved.reward) || 0));
    dailyRuntime.rewarded = !!saved.rewarded;
    dailyRuntime.solvedAt = Math.max(0, Math.floor(Number(saved.solvedAt) || 0));
    dailyRuntime.lastStatuses = movesUsed > 0 ? goldenEvaluate(rowLetters.split(''), secret) : null;
    goldenPersist(savedBoard);   // re-normalize the stored record (integrity-checked)
    return;
  }

  const built = goldenBuildPuzzle(dateKey, secret);
  dailyRuntime.board = built.board;
  dailyRuntime.movesUsed = 0;
  dailyRuntime.moveHistory = [];
  dailyRuntime.discovered = {};
  dailyRuntime.status = 'playing';
  dailyRuntime.streak = goldenStreakBefore(dateKey);
  dailyRuntime.medal = null;
  dailyRuntime.reward = 0;
  dailyRuntime.rewarded = false;
  dailyRuntime.solvedAt = 0;
  dailyRuntime.lastStatuses = null;
  goldenPersist(built.board);   // persist the fresh board immediately (refresh-safe)
}

// Install the golden board as the live 4×4 grid (campaign state stays in practiceSnapshot)
function goldenInstallBoard(letters) {
  gridSize = GOLDEN_SIZE;
  state.level = DAILY_MODE_LEVEL;
  state.boardNonce = (Number(state.boardNonce) || 0) + 1;
  state.targetWords = [];
  state.foundTargets = new Set();
  state.scoredSignatures = new Set();
  state.claimedWords = new Set();
  state.levelScore = 0;
  // NOTE: levelWords / levelLongWords / stageBonusWords / recentWords belong to
  // the campaign stage summary and are never touched here, so the campaign
  // progress restored on exit stays 100% intact.
  state.mode = 'IDLE';
  state.inputLocked = false;
  state.cascadeDepth = 0;
  state.hint = null;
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
  // force the campaign objective slots to rebuild empty (no target words in daily mode)
  if (typeof goalSlotsSignature !== 'undefined') goalSlotsSignature = '\u0000';
  if (typeof buildObjectiveSlots === 'function') buildObjectiveSlots();
  if (typeof resizeCanvas === 'function') resizeCanvas();
  if (typeof positionFeedbackZones === 'function') positionFeedbackZones();
  if (typeof updateHUD === 'function') updateHUD();
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();
}

function goldenFinishDay(result) {
  const dateKey = dailyRuntime.dateKey || royalTodayKey();
  dailyRuntime.finished = true;
  dailyRuntime.status = result;
  state.inputLocked = true;
  state.mode = 'IDLE';

  if (result === 'won') {
    const medal = goldenMedalForMoves(dailyRuntime.movesUsed);
    dailyRuntime.medal = medal;
    dailyRuntime.streak = goldenStreakBefore(dateKey) + 1;
    dailyRuntime.solvedAt = Date.now();

    if (!dailyRuntime.rewarded) {
      dailyRuntime.rewarded = true;
      const reward = DAILY_REWARD_COINS + (medal === 'diamond' ? GOLDEN_DIAMOND_BONUS : 0);
      dailyRuntime.reward = reward;
      // persist the claimed reward BEFORE crediting coins (never double-granted)
      goldenPersist();
      // mirror the reward into the snapshot so flushProgress (inside grantEconomyCoins)
      // persists it while the campaign board/level remain untouched
      if (state.practiceSnapshot) {
        state.practiceSnapshot.coins = (Number(state.practiceSnapshot.coins) || 0) + reward;
      }
      const origin = {
        x: (typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 360) / 2,
        y: (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 640) / 2
      };
      if (typeof grantEconomyCoins === 'function') {
        grantEconomyCoins(reward, origin, `چالش شبانه فتح شد! +${toPersianNum(reward)} سکه`, false);
      }
    }

    // legacy solved-day record → leaderboard score + menu medallion
    royalSaveRecord(dateKey, { moves: dailyRuntime.movesUsed, seconds: 1, solvedAt: Date.now() });
    if (typeof SFX !== 'undefined' && SFX && typeof SFX.targetChime === 'function') SFX.targetChime(3, 0);
  } else {
    dailyRuntime.medal = null;
    dailyRuntime.streak = 0;
    dailyRuntime.reward = 0;
  }

  goldenPersist();
  royalRefreshMedallion();
}

// Called by ui-input.js after a slide has been applied (applyCyclicShift + noteDailyMove)
function noteDailyMove() {
  if (!dailyRuntime.active || dailyRuntime.finished) return null;
  const N = GOLDEN_SIZE;
  const guess = [];
  for (let pos = 0; pos < N; pos++) {
    const c = N - 1 - pos;   // RTL reading order: rightmost column first
    const tile = state.grid[GOLDEN_ROW] && state.grid[GOLDEN_ROW][c];
    guess.push(tile ? tile.letter : '');
  }

  dailyRuntime.movesUsed += 1;
  const statuses = goldenEvaluate(guess, dailyRuntime.secret);
  dailyRuntime.lastStatuses = statuses;
  dailyRuntime.moveHistory.push(statuses);

  // discovered-letters memory: correct > present > absent, never downgraded
  for (let pos = 0; pos < N; pos++) {
    const ch = guess[pos];
    if (!ch) continue;
    const prev = dailyRuntime.discovered[ch];
    const next = statuses[pos];
    if (prev === 'correct') continue;
    if (next === 'correct') dailyRuntime.discovered[ch] = 'correct';
    else if (next === 'present' && prev !== 'present') dailyRuntime.discovered[ch] = 'present';
    else if (next === 'absent' && !prev) dailyRuntime.discovered[ch] = 'absent';
  }

  if (statuses.every(s => s === 'correct')) {
    goldenFinishDay('won');
  } else if (dailyRuntime.movesUsed >= GOLDEN_MAX_MOVES) {
    goldenFinishDay('lost');
  } else {
    goldenPersist();
  }

  goldenUpdateDailyHud();
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();
  return statuses;
}

// Called by ui-input.js once the snap animation + evaluation finished
function onDailyGoldenSlideResolved() {
  if (!dailyRuntime.active) return;
  if (dailyRuntime.status !== 'won' && dailyRuntime.status !== 'lost') return;
  dailyRuntime.finished = true;
  state.inputLocked = true;
  const dateKey = dailyRuntime.dateKey;
  const status = dailyRuntime.status;
  if (dailyRuntime.resultTimer) clearTimeout(dailyRuntime.resultTimer);
  dailyRuntime.resultTimer = setTimeout(() => {
    dailyRuntime.resultTimer = null;
    if (!dailyRuntime.active || dailyRuntime.dateKey !== dateKey) return;
    goldenOpenResultModal(status);
  }, 720);
}

// Legacy hooks kept as safe no-ops for the campaign victory pipeline
function onDailyPuzzleSolved() {}
function handleDailyVictory() { return false; }

/* ────────────────────────────────────────────────────────────────
 *  ۶) Daily HUD (top panel + discovery tray)
 * ──────────────────────────────────────────────────────────────── */
function goldenUpdateDailyHud() {
  const noText = `#${toPersianNum(dailyRuntime.challengeNo || 1)}`;
  const noEl = document.getElementById('dailyChallengeNo');
  if (noEl && noEl.textContent !== noText) noEl.textContent = noText;
  const badgeNo = document.getElementById('dailyHudNo');
  if (badgeNo && badgeNo.textContent !== noText) badgeNo.textContent = noText;

  const left = Math.max(0, GOLDEN_MAX_MOVES - dailyRuntime.movesUsed);
  const leftEl = document.getElementById('dailyMovesLeft');
  if (leftEl) leftEl.textContent = toPersianNum(left);
  const pill = document.getElementById('dailyMovesPill');
  if (pill) {
    const playing = dailyRuntime.status === 'playing';
    pill.classList.toggle('is-amber', playing && left <= 4 && left > 2);
    pill.classList.toggle('is-ruby', left <= 2);
  }

  const pace = goldenPaceMedal();
  if (typeof document.querySelectorAll === 'function') {
    const medals = document.querySelectorAll('#dailyHudPanel .dhp-medal');
    for (let i = 0; i < medals.length; i++) {
      const el = medals[i];
      const active = el.dataset && el.dataset.medal === pace;
      el.classList.toggle('is-active', active);
      el.classList.toggle('is-dim', !!pace && !active);
    }
  }

  goldenRenderTrail();
  goldenRenderDiscovery();
}

function goldenRenderTrail() {
  const host = document.getElementById('dailyMoveTrail');
  if (!host) return;
  const history = dailyRuntime.moveHistory;
  let html = '';
  for (let i = 0; i < GOLDEN_MAX_MOVES; i++) {
    const row = history[i];
    if (row) {
      const dots = row.map(s => `<i class="dmt-dot is-${s}"></i>`).join('');
      const latest = i === history.length - 1 ? ' is-latest' : '';
      html += `<span class="dmt-slot is-done${latest}">${dots}</span>`;
    } else {
      html += '<span class="dmt-slot is-empty"></span>';
    }
  }
  host.innerHTML = html;
}

function goldenRenderDiscovery() {
  const host = document.getElementById('dailyDiscoveryList');
  if (!host) return;
  const order = { correct: 0, present: 1, absent: 2 };
  const entries = Object.keys(dailyRuntime.discovered).map((letter, index) => ({
    letter,
    status: dailyRuntime.discovered[letter],
    index
  }));
  entries.sort((a, b) => (order[a.status] - order[b.status]) || (a.index - b.index));

  if (!entries.length) {
    host.innerHTML = '<span class="ddt-empty">اولین حرکت را انجام بده تا حروف بررسی‌شده اینجا جمع شوند</span>';
  } else {
    host.innerHTML = entries.map(entry => {
      const label = entry.status === 'correct' ? 'جای درست' : entry.status === 'present' ? 'در واژه هست' : 'در واژه نیست';
      return `<span class="ddt-badge is-${entry.status}" role="listitem" aria-label="${entry.letter} ${label}">${entry.letter}</span>`;
    }).join('');
  }
  const countEl = document.getElementById('dailyDiscoveryCount');
  if (countEl) {
    const correct = entries.filter(entry => entry.status === 'correct').length;
    countEl.textContent = entries.length
      ? `${toPersianNum(entries.length)} حرف • ${toPersianNum(correct)} درست`
      : 'هنوز حرفی آزمایش نشده';
  }
}

/* ────────────────────────────────────────────────────────────────
 *  ۷) Start / teardown (campaign-safe via practiceSnapshot)
 * ──────────────────────────────────────────────────────────────── */
function royalStartDailyChallenge() {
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

  if (dailyRuntime.resultTimer) {
    clearTimeout(dailyRuntime.resultTimer);
    dailyRuntime.resultTimer = null;
  }
  dailyRuntime.dateKey = dateKey;
  dailyRuntime.challengeNo = royalDailyNumber(dateKey);
  dailyRuntime.secret = goldenSecretWordFor(dateKey);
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

  goldenInstallBoard(dailyRuntime.board);
  if (dailyRuntime.status !== 'playing') {
    dailyRuntime.finished = true;
    state.inputLocked = true;
  }
  goldenUpdateDailyHud();

  if (typeof activeScreen !== 'undefined' && activeScreen !== 'game') {
    showScreen('game');
  } else {
    resizeCanvas();
    positionFeedbackZones();
  }
  if (typeof wakeBoardLoop === 'function') wakeBoardLoop();

  if (dailyRuntime.status !== 'playing') {
    const status = dailyRuntime.status;
    setTimeout(() => {
      if (!dailyRuntime.active || dailyRuntime.dateKey !== dateKey) return;
      goldenOpenResultModal(status);
    }, 460);
  } else {
    showToast(
      dailyRuntime.movesUsed > 0
        ? 'ادامه‌ی چالش امشب • از همان‌جا که بودی'
        : 'چالش شبانه شروع شد! واژه را روی ردیف طلایی بچین',
      'info'
    );
  }
}

function royalTeardownDaily() {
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
  dailyRuntime.lastStatuses = null;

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
function goldenCrestSvg(kind) {
  const key = (kind === 'diamond' || kind === 'gold' || kind === 'silver') ? kind : 'lost';
  const uid = `gcr${++goldenCrestSeq}`;
  const pal = {
    diamond: { a: '#F2FEFF', b: '#7FEAFF', c: '#19A9D8', ring: '#8CF6FF' },
    gold: { a: '#FFF6CF', b: '#F7C24C', c: '#D98A14', ring: '#FFE082' },
    silver: { a: '#FFFFFF', b: '#DCE6F7', c: '#9AAACA', ring: '#EEF4FF' },
    lost: { a: '#C7D4F4', b: '#7E93C8', c: '#3D4F8C', ring: '#8FA6E0' }
  }[key];

  let rays = '';
  for (let i = 0; i < 12; i++) {
    const fill = i % 2 ? '#FFE9A3' : `url(#${uid}Gold)`;
    rays += `<path d="M60 5l4.6 14.4L60 26l-4.6-6.6z" fill="${fill}" transform="rotate(${i * 30} 60 60)"/>`;
  }
  let innerRays = '';
  for (let i = 0; i < 8; i++) {
    innerRays += `<path d="M60 15.6l3 9.6L60 30l-3-4.8z" transform="rotate(${22.5 + i * 45} 60 60)"/>`;
  }

  let emblem = '';
  if (key === 'diamond') {
    emblem = `<path d="M41 50 51 37h18l10 13-19 32z" fill="url(#${uid}Main)" stroke="#F2FFFF" stroke-width="1.6" stroke-linejoin="round"/>`
      + `<path d="M41 50h38M51 37l6 13 3 32M69 37l-6 13-3 32" fill="none" stroke="#FFFFFF" stroke-opacity=".7" stroke-width="1.2" stroke-linejoin="round"/>`;
  } else if (key === 'gold') {
    emblem = `<path d="M40 71 37.6 45.6l11.6 9.6L60 38.4l10.8 16.8 11.6-9.6L80 71z" fill="url(#${uid}Main)" stroke="#FFF6D6" stroke-width="1.6" stroke-linejoin="round"/>`
      + `<rect x="40" y="73" width="40" height="7.6" rx="3.8" fill="url(#${uid}Main)" stroke="#FFF6D6" stroke-width="1.3"/>`
      + `<circle cx="60" cy="38.4" r="3.2" fill="#FFF6D6"/>`
      + `<circle cx="37.6" cy="45.6" r="2.4" fill="#FFE9A3"/><circle cx="82.4" cy="45.6" r="2.4" fill="#FFE9A3"/>`;
  } else if (key === 'silver') {
    emblem = `<path d="M69 39.4a22 22 0 1 0 6.4 36.4 17.6 17.6 0 0 1-6.4-36.4z" fill="url(#${uid}Main)" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>`
      + `<path d="M71 52l2.4 5.4 5.4 2.4-5.4 2.4-2.4 5.4-2.4-5.4-5.4-2.4 5.4-2.4z" fill="#FFFFFF" opacity=".92"/>`;
  } else {
    emblem = `<path d="M69 40.4a21 21 0 1 0 6.2 35.2 16.8 16.8 0 0 1-6.2-35.2z" fill="url(#${uid}Main)" stroke="#C7D4F4" stroke-width="1.4" stroke-linejoin="round"/>`
      + `<path d="M44 44l1.7 4 4 1.7-4 1.7-1.7 4-1.7-4-4-1.7 4-1.7z" fill="#8FA6E0" opacity=".8"/>`
      + `<path d="M78 70l1.3 3 3 1.3-3 1.3-1.3 3-1.3-3-3-1.3 3-1.3z" fill="#8FA6E0" opacity=".65"/>`;
  }

  return `<svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="${uid}Gold" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FFF6D0"/><stop offset="46%" stop-color="#F5B942"/><stop offset="100%" stop-color="#9E630C"/>
      </linearGradient>
      <linearGradient id="${uid}Main" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${pal.a}"/><stop offset="48%" stop-color="${pal.b}"/><stop offset="100%" stop-color="${pal.c}"/>
      </linearGradient>
      <radialGradient id="${uid}Lapis" cx="38%" cy="30%" r="80%">
        <stop offset="0%" stop-color="#2A57BE"/><stop offset="56%" stop-color="#15327A"/><stop offset="100%" stop-color="#081838"/>
      </radialGradient>
    </defs>
    <g stroke="#8A4F04" stroke-width=".6" stroke-linejoin="round">${rays}</g>
    <g fill="#FFE9A3" opacity=".9">${innerRays}</g>
    <circle cx="60" cy="60" r="36" fill="url(#${uid}Lapis)" stroke="url(#${uid}Gold)" stroke-width="4.5"/>
    <circle cx="60" cy="60" r="30" fill="none" stroke="${pal.ring}" stroke-width="1.2" stroke-dasharray="2 4.2" opacity=".7"/>
    ${emblem}
  </svg>`;
}

function goldenRuntimeRecord() {
  const dateKey = dailyRuntime.dateKey || royalTodayKey();
  return {
    date: dateKey,
    challengeNo: dailyRuntime.challengeNo,
    secretWord: dailyRuntime.secret,
    movesUsed: dailyRuntime.movesUsed,
    moveHistory: dailyRuntime.moveHistory,
    status: dailyRuntime.status,
    streak: dailyRuntime.streak,
    medal: dailyRuntime.medal,
    reward: dailyRuntime.reward,
    rewarded: dailyRuntime.rewarded
  };
}

function goldenCurrentResultRecord() {
  if (dailyRuntime.active && dailyRuntime.dateKey === royalTodayKey() &&
      (dailyRuntime.status === 'won' || dailyRuntime.status === 'lost')) {
    return goldenRuntimeRecord();
  }
  return goldenTodayRecord();
}

function goldenResultGridHtml(history) {
  const rows = (history || []).filter(row => Array.isArray(row) && row.length === GOLDEN_SIZE);
  if (!rows.length) return '';
  return rows.map((row, i) => {
    const cells = row.map(s => {
      const st = s === 'correct' ? 'correct' : s === 'present' ? 'present' : 'absent';
      return `<i class="dres-cell is-${st}"></i>`;
    }).join('');
    return `<div class="dres-row${i === rows.length - 1 ? ' is-latest' : ''}">${cells}</div>`;
  }).join('');
}

function goldenOpenResultModal(kind) {
  const live = dailyRuntime.active && dailyRuntime.dateKey === royalTodayKey();
  const rec = live ? goldenRuntimeRecord() : goldenTodayRecord();
  if (!rec) return;
  const status = (kind === 'won' || kind === 'lost') ? kind : (rec.status === 'lost' ? 'lost' : 'won');
  const won = status === 'won';
  const medalKey = won ? (GOLDEN_MEDALS[rec.medal] ? rec.medal : goldenMedalForMoves(rec.movesUsed)) : 'lost';
  const medal = won ? GOLDEN_MEDALS[medalKey] : null;
  const moves = Math.max(0, Math.floor(Number(rec.movesUsed) || 0));
  const secretDisplay = displayWord(rec.secretWord || '');
  const challengeNo = Math.max(1, Math.floor(Number(rec.challengeNo) || royalDailyNumber(rec.date || royalTodayKey())));
  const streak = Math.max(0, Math.floor(Number(rec.streak) || 0));
  const reward = won ? Math.max(0, Math.floor(Number(rec.reward) || 0)) : 0;

  const card = document.getElementById('dailyResultCard');
  if (card) card.className = `q-card daily-result-card is-${medalKey}`;
  const crest = document.getElementById('dailyResultCrest');
  if (crest) crest.innerHTML = goldenCrestSvg(medalKey);
  const eyebrow = document.getElementById('dailyResultEyebrow');
  if (eyebrow) eyebrow.textContent = `چالش شبانه • #${toPersianNum(challengeNo)}${medal ? ` • مدال ${medal.label}` : ''}`;

  const titleEl = document.getElementById('dailyRecordTitle');
  const subEl = document.getElementById('dailyRecordSub');
  if (won) {
    if (medalKey === 'diamond') {
      if (titleEl) titleEl.textContent = 'شبِ الماسی!';
      if (subEl) subEl.textContent = `فوق‌العاده بود! واژه‌ی شب را در ${toPersianNum(moves)} حرکت روی ردیف طلایی نشاندی.`;
    } else if (medalKey === 'gold') {
      if (titleEl) titleEl.textContent = 'شبِ طلایی!';
      if (subEl) subEl.textContent = 'عالی بود! فقط چند حرکت تا مدال الماس فاصله داشتی؛ فردا شب سریع‌تر باش.';
    } else {
      if (titleEl) titleEl.textContent = 'شبِ نقره‌ای!';
      if (subEl) subEl.textContent = 'طلسم شبانه شکست؛ برای مدال طلا یا الماس باید کم‌حرکت‌تر حل کنی.';
    }
  } else {
    if (titleEl) titleEl.textContent = 'امشب فرصت تمام شد!';
    if (subEl) subEl.textContent = 'واژه‌ی امشب رونمایی شد؛ فردا شب دوباره روی ردیف طلایی امتحان کن!';
  }

  const wordEl = document.getElementById('dailyResultWord');
  if (wordEl) {
    const letters = Array.from(secretDisplay || '');
    wordEl.innerHTML = letters.map((ch, i) =>
      `<span class="dres-tile ${won ? 'dres-tile--gold' : 'dres-tile--slate'}" style="--i:${i}">${ch}</span>`).join('');
  }

  const movesEl = document.getElementById('dailyRecordMoves');
  if (movesEl) movesEl.textContent = `${toPersianNum(moves)} از ${toPersianNum(GOLDEN_MAX_MOVES)}`;
  const streakEl = document.getElementById('dailyResultStreak');
  if (streakEl) streakEl.textContent = `${toPersianNum(streak)} روز`;
  const rewardEl = document.getElementById('dailyRecordReward');
  if (rewardEl) {
    rewardEl.textContent = won
      ? (reward > 0 ? `+${toPersianNum(reward)} سکه` : 'ثبت شد')
      : 'بدون جایزه';
  }
  const bonusEl = document.getElementById('dailyResultBonusNote');
  if (bonusEl) {
    if (won && medal && medalKey === 'diamond') {
      bonusEl.textContent = `شامل ${toPersianNum(GOLDEN_DIAMOND_BONUS)} سکه‌ی ویژه‌ی مدال الماس`;
      bonusEl.classList.remove('hidden');
    } else {
      bonusEl.classList.add('hidden');
    }
  }

  const gridEl = document.getElementById('dailyResultGrid');
  if (gridEl) gridEl.innerHTML = goldenResultGridHtml(rec.moveHistory || []);
  const countdownEl = document.getElementById('dailyResultCountdown');
  if (countdownEl) countdownEl.textContent = royalFormatCountdown(royalMsToMidnight());

  openModalById('dailyRecordModal');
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
  if (rec.status === 'won') {
    const medal = GOLDEN_MEDALS[rec.medal] || GOLDEN_MEDALS.silver;
    lines.push(`${medal.emoji} مدال ${medal.label} | 🎯 ${toPersianNum(moves)} حرکت`);
  } else {
    lines.push(`🎯 ${toPersianNum(moves)} حرکت | ❌ حل نشد`);
  }
  (rec.moveHistory || []).forEach(row => {
    if (!Array.isArray(row) || !row.length) return;
    lines.push(row.map(s => (s === 'correct' ? '🟩' : s === 'present' ? '🟨' : '⬛')).join(''));
  });
  lines.push('کی تو گروه می‌تونه رکورد منو بزنه؟ 👇');
  return lines.join('\n');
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

async function goldenShareRecord(record) {
  const target = record || goldenTodayRecord();
  if (!target) return;
  const text = goldenShareText(target);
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
      const payload = { title: 'چالش شبانه‌ی چرخ‌واژه', text };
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
  royalShowRoyalToast(copied ? 'نتیجه کپی شد! بفرست تو گروه' : 'کپی نشد؛ متن نتیجه را دستی بفرست');
}

/* ────────────────────────────────────────────────────────────────
 *  ۹) Entry tablet (#dailyModal) + countdown + medallion pip
 * ──────────────────────────────────────────────────────────────── */
function royalRefreshDailyModal() {
  const now = new Date();
  const dateKey = royalDateKeyOf(now);
  const record = goldenLoadRecord(dateKey);
  dailyRuntime.modalDateKey = dateKey;
  const no = royalDailyNumber(dateKey);
  const played = !!record && (record.status === 'won' || record.status === 'lost');
  const inProgress = !!record && record.status === 'playing' && record.movesUsed > 0;

  const dateLine = document.getElementById('dailyDateLine');
  if (dateLine) dateLine.textContent = `چالش شماره ${toPersianNum(no)} • ${royalPersianDate(now)}`;

  const unsolved = document.getElementById('dailyUnsolved');
  const solved = document.getElementById('dailySolved');
  if (unsolved) unsolved.classList.remove('hidden');
  if (solved) solved.classList.toggle('hidden', !played);

  const startLabel = document.getElementById('dailyStartLabel');
  if (startLabel) {
    startLabel.textContent = played
      ? 'مشاهده کارت نتیجه'
      : inProgress ? 'ادامه‌ی چالش امشب' : 'شروع چالش شبانه';
  }
  const hint = document.getElementById('dailyHintLine');
  if (hint) {
    hint.textContent = inProgress
      ? `تا الان ${toPersianNum(record.movesUsed)} حرکت انجام دادی؛ ${toPersianNum(Math.max(0, GOLDEN_MAX_MOVES - record.movesUsed))} حرکت باقی مانده.`
      : 'چالش شبانه‌ی خط طلایی (۱۲ حرکت • بدون راهنما) — واژه‌ی ۴ حرفی امروز را روی ردیف طلایی بچین؛ هر حرکت رنگ‌های راهنما می‌دهد.';
  }

  if (played) {
    const won = record.status === 'won';
    const medal = won ? (GOLDEN_MEDALS[record.medal] || GOLDEN_MEDALS.silver) : null;
    const seal = document.getElementById('dailySolvedSeal');
    if (seal) seal.innerHTML = goldenCrestSvg(won ? record.medal : 'lost');
    const title = document.getElementById('dailySolvedTitle');
    if (title) title.textContent = won ? `مدال ${medal.label} امشب مال توست!` : 'امشب فرصت تمام شد!';
    const sub = document.getElementById('dailySolvedSub');
    if (sub) sub.innerHTML = `واژه‌ی امروز: <b>${displayWord(record.secretWord || '')}</b>`;
    const medalEl = document.getElementById('dailyBestMedal');
    if (medalEl) medalEl.textContent = won ? medal.label : '—';
    const movesEl = document.getElementById('dailyBestMoves');
    if (movesEl) movesEl.textContent = `${toPersianNum(record.movesUsed || 0)} از ${toPersianNum(GOLDEN_MAX_MOVES)}`;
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
 *  ۱۱) Modal close hook + event wiring + init
 * ──────────────────────────────────────────────────────────────── */
function onModalClosed(modal) {
  const id = modal && modal.id;
  if (id === 'dailyModal') {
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
  royalBindClick('dailyMedallionBtn', () => royalOpenDailyModal());
  royalBindClick('leaderboardMedallionBtn', () => royalOpenLeaderboard());
  royalBindClick('dailyStartBtn', () => royalStartDailyChallenge());
  royalBindClick('dailyShareBtn', () => { goldenShareRecord(goldenTodayRecord()); });
  royalBindClick('dailyRecordShareBtn', () => {
    goldenShareRecord(goldenCurrentResultRecord());
  });
  royalBindClick('dailyRecordMenuBtn', () => royalLeaveDailyToMenu());

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') return;
      royalRefreshMedallion();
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
 *  ۱۲) Public surface for backend integration & QA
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
    shareTodayRecord: () => goldenShareRecord(goldenTodayRecord()),
    // Golden Row daily surface (QA / backend)
    getGoldenTodayState: goldenTodayRecord,
    getGoldenSecretWord: goldenSecretWordFor,
    getGoldenShareText: goldenShareText
  };
}
