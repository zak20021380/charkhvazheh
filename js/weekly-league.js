/* ============================================================================
 *  js/weekly-league.js — 5-Tier Weekly League («رتبه‌بندی»)
 *  ----------------------------------------------------------------------------
 *  چرخ‌واژه — additive classic script loaded right after js/daily-leaderboard.js.
 *  Replaces the interior of the existing #leaderboardModal with an offline-ready
 *  weekly league: 5 ascending Persepolis tiers, a 15-player bracket (14
 *  deterministic rivals + the player), promotion/safe/demotion zones, a live
 *  week countdown and an idempotent end-of-week settlement that pays real
 *  diamonds + coins.
 *
 *  Persistence: its OWN localStorage key (charkhvazheh_weekly_league_v1) —
 *  the campaign save (CACHE_KEY) is never touched, only credited through the
 *  existing economy primitives (state.coins / addDiamonds).
 *
 *  Hooks called from js/ui-input.js / js/board-engine.js / js/daily-leaderboard.js
 *  (all guarded with typeof there):
 *    onLeagueCampaignLevelComplete(level) · onLeagueBonusWord(wordKey) ·
 *    onLeagueDailySolved(dateKey) · initWeeklyLeague()
 *
 *  Public QA surface: window.CharkhLeague
 * ==========================================================================*/

const LEAGUE_STORE_KEY = 'charkhvazheh_weekly_league_v1';
const LEAGUE_SIZE = 15;          // player + 14 rivals
const LEAGUE_RIVALS = 14;
const LEAGUE_SETTLED_HISTORY = 12;
const LEAGUE_DAILY_HISTORY = 60;
// Rivals already have a small head start when the week opens.
const LEAGUE_START_FRAC = 0.12;

// Unified point sources — everything feeds the league.
const LEAGUE_POINTS_LEVEL = 120;      // per completed campaign level
const LEAGUE_POINTS_DAILY = 400;      // per solved Daily Challenge (generous)
const LEAGUE_POINTS_BONUS_WORD = 25;  // per discovered bonus word

/* ── The 5 ascending Persepolis tiers ───────────────────────────────────────
 *  promoteTop   → ranks that climb one tier
 *  demoteBottom → ranks that drop one tier
 *  crownTop     → Imperial only: top ranks earn the Royal Crown prize
 *  ladder       → [lowest, highest] final rival score at 100% of the week     */
const LEAGUE_TIERS = [
  { id: 'bronze',    title: 'لیگ برنزی',     promoteTop: 5, demoteBottom: 0, crownTop: 0, ladder: [300, 2600] },
  { id: 'silver',    title: 'لیگ نقره‌ای',   promoteTop: 5, demoteBottom: 3, crownTop: 0, ladder: [600, 4200] },
  { id: 'gold',      title: 'لیگ طلایی',     promoteTop: 4, demoteBottom: 3, crownTop: 0, ladder: [1000, 6000] },
  { id: 'turquoise', title: 'لیگ فیروزه‌ای', promoteTop: 3, demoteBottom: 4, crownTop: 0, ladder: [1500, 8000] },
  { id: 'imperial',  title: 'لیگ شاهنشاهی',  promoteTop: 0, demoteBottom: 4, crownTop: 3, ladder: [2000, 11000] }
];

// End-of-week prizes (diamonds + coins) per tier and outcome.
const LEAGUE_PRIZES = {
  bronze:    { promote: { coins: 150, diamonds: 2 }, safe: { coins: 80,  diamonds: 1 }, demote: { coins: 40,  diamonds: 0 } },
  silver:    { promote: { coins: 220, diamonds: 3 }, safe: { coins: 110, diamonds: 1 }, demote: { coins: 50,  diamonds: 0 } },
  gold:      { promote: { coins: 320, diamonds: 5 }, safe: { coins: 150, diamonds: 2 }, demote: { coins: 60,  diamonds: 0 } },
  turquoise: { promote: { coins: 450, diamonds: 7 }, safe: { coins: 200, diamonds: 3 }, demote: { coins: 80,  diamonds: 1 } },
  imperial:  { crown:   { coins: 800, diamonds: 15 }, safe: { coins: 300, diamonds: 5 }, demote: { coins: 120, diamonds: 1 } }
};

const LEAGUE_OUTCOME_LABELS = {
  promote: 'صعود',
  crown: 'تاجِ شاهنشاهی',
  safe: 'بدون تغییر',
  demote: 'سقوط'
};

const LEAGUE_TIER_STYLE = {
  bronze:    { fill: ['#FFE0BC', '#E39A5B', '#B2642B'], stroke: '#FFF3C4', mark: 'star' },
  silver:    { fill: ['#FFFFFF', '#DCE6F7', '#9AAACA'], stroke: '#F4F8FF', mark: 'star' },
  gold:      { fill: ['#FFF6CF', '#F7C24C', '#D98A14'], stroke: '#FFF9DB', mark: 'star' },
  turquoise: { fill: ['#A6FAFF', '#22C8DC', '#0A7F92'], stroke: '#E8FFFF', mark: 'gem' },
  imperial:  { fill: ['#FFE9A3', '#E1273A', '#7A0C2A'], stroke: '#FFF3C4', mark: 'crown' }
};

let leagueCountdownId = null;
let leagueInitDone = false;
let leaguePaintedSettlementKey = null;

/* ────────────────────────────────────────────────────────────────
 *  ۱) Tier helpers
 * ──────────────────────────────────────────────────────────────── */
function leagueTier(tierId) {
  return LEAGUE_TIERS.find(tier => tier.id === tierId) || LEAGUE_TIERS[0];
}

function leagueTierIndex(tierId) {
  const index = LEAGUE_TIERS.findIndex(tier => tier.id === tierId);
  return index === -1 ? 0 : index;
}

// Final rank (1-based, 15 players) → 'promote' | 'crown' | 'safe' | 'demote'
function leagueOutcomeForRank(tierId, rank) {
  const tier = leagueTier(tierId);
  const r = Math.floor(Number(rank));
  if (!Number.isFinite(r) || r < 1) return 'safe';
  if (tier.crownTop && r <= tier.crownTop) return 'crown';
  if (tier.promoteTop && r <= tier.promoteTop) return 'promote';
  if (tier.demoteBottom && r > LEAGUE_SIZE - tier.demoteBottom) return 'demote';
  return 'safe';
}

function leagueTierAfter(tierId, outcome) {
  const index = leagueTierIndex(tierId);
  if (outcome === 'promote') return LEAGUE_TIERS[Math.min(LEAGUE_TIERS.length - 1, index + 1)].id;
  if (outcome === 'demote') return LEAGUE_TIERS[Math.max(0, index - 1)].id;
  return LEAGUE_TIERS[index].id;
}

function leaguePrizeFor(tierId, outcome) {
  const table = LEAGUE_PRIZES[leagueTier(tierId).id] || LEAGUE_PRIZES.bronze;
  const prize = table[outcome] || table.safe;
  return { coins: prize.coins, diamonds: prize.diamonds };
}

/* ────────────────────────────────────────────────────────────────
 *  ۲) Store — own localStorage key, never the campaign save
 * ──────────────────────────────────────────────────────────────── */
function leagueNormalizeStore(raw) {
  const store = {
    version: 1,
    tier: 'bronze',
    weekKey: '',
    weeklyPoints: 0,
    settled: {},
    dailyAwarded: {}
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return store;
  store.tier = leagueTier(raw.tier).id;
  if (typeof raw.weekKey === 'string') store.weekKey = raw.weekKey;
  const points = Math.floor(Number(raw.weeklyPoints));
  store.weeklyPoints = Number.isFinite(points) && points > 0 ? points : 0;
  if (raw.settled && typeof raw.settled === 'object' && !Array.isArray(raw.settled)) {
    Object.keys(raw.settled).forEach(key => {
      const rec = raw.settled[key];
      if (!rec || typeof rec !== 'object') return;
      const weekKey = typeof rec.weekKey === 'string' ? rec.weekKey : key;
      store.settled[weekKey] = {
        weekKey,
        tier: leagueTier(rec.tier).id,
        rank: Math.max(1, Math.floor(Number(rec.rank) || LEAGUE_SIZE)),
        points: Math.max(0, Math.floor(Number(rec.points) || 0)),
        outcome: ['promote', 'crown', 'safe', 'demote'].includes(rec.outcome) ? rec.outcome : 'safe',
        tierBefore: leagueTier(rec.tierBefore).id,
        tierAfter: leagueTier(rec.tierAfter).id,
        coins: Math.max(0, Math.floor(Number(rec.coins) || 0)),
        diamonds: Math.max(0, Math.floor(Number(rec.diamonds) || 0)),
        claimed: rec.claimed === true
      };
    });
  }
  if (raw.dailyAwarded && typeof raw.dailyAwarded === 'object' && !Array.isArray(raw.dailyAwarded)) {
    Object.keys(raw.dailyAwarded).forEach(key => {
      if (raw.dailyAwarded[key] === true) store.dailyAwarded[key] = true;
    });
  }
  return store;
}

function leagueLoadStore() {
  try {
    const raw = localStorage.getItem(LEAGUE_STORE_KEY);
    if (raw) return leagueNormalizeStore(JSON.parse(raw));
  } catch (error) { /* corrupted or unavailable storage → clean store */ }
  return leagueNormalizeStore(null);
}

function leagueWriteStore(store) {
  try {
    const settledKeys = Object.keys(store.settled).sort();
    if (settledKeys.length > LEAGUE_SETTLED_HISTORY) {
      settledKeys.slice(0, settledKeys.length - LEAGUE_SETTLED_HISTORY)
        .forEach(key => { delete store.settled[key]; });
    }
    const dailyKeys = Object.keys(store.dailyAwarded).sort();
    if (dailyKeys.length > LEAGUE_DAILY_HISTORY) {
      dailyKeys.slice(0, dailyKeys.length - LEAGUE_DAILY_HISTORY)
        .forEach(key => { delete store.dailyAwarded[key]; });
    }
    localStorage.setItem(LEAGUE_STORE_KEY, JSON.stringify({
      version: 1,
      tier: store.tier,
      weekKey: store.weekKey,
      weeklyPoints: store.weeklyPoints,
      settled: store.settled,
      dailyAwarded: store.dailyAwarded
    }));
    return true;
  } catch (error) { /* storage full / private mode — in-memory state stays consistent */ }
  return false;
}

/* ────────────────────────────────────────────────────────────────
 *  ۳) Deterministic 14-rival bracket per (weekKey, tier)
 * ──────────────────────────────────────────────────────────────── */
function leagueWeekFraction(now) {
  const date = now || new Date();
  const start = royalWeekStart(date).getTime();
  const end = royalNextWeekReset(date).getTime();
  const total = end - start;
  if (!(total > 0)) return 1;
  return Math.max(0, Math.min(1, (date.getTime() - start) / total));
}

// Rival «end of week» scores, highest first, deterministic per (weekKey, tier).
function leagueRivalFinals(weekKey, tierId) {
  const tier = leagueTier(tierId);
  const rng = createRng(`charkhvazheh:league:${weekKey}:${tier.id}`);
  const names = (typeof ROYAL_WEEK_NAMES === 'object' && Array.isArray(ROYAL_WEEK_NAMES))
    ? ROYAL_WEEK_NAMES.slice()
    : [];
  for (let i = names.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = names[i];
    names[i] = names[j];
    names[j] = tmp;
  }
  const picked = names.slice(0, LEAGUE_RIVALS);
  const [low, high] = tier.ladder;
  const span = high - low;
  return picked.map((name, index) => {
    const base = high - span * (index / (LEAGUE_RIVALS - 1));
    const jitter = rng.int(Math.max(2, Math.round(span / 12))) - Math.round(span / 24);
    const final = Math.max(low, Math.round((base + jitter) / 5) * 5);
    // Per-rival pacing exponent keeps the ladder from moving in lockstep.
    const curve = 0.85 + rng() * 0.4;
    return {
      id: `league-rival-${index + 1}`,
      name,
      final,
      curve,
      isPlayer: false,
      avatarInitial: String(name || '').trim().charAt(0) || '؟'
    };
  });
}

// Score of one rival at elapsed week fraction f (0..1) — monotonic in f.
function leagueRivalScore(rival, fraction) {
  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  const shaped = Math.pow(f, rival.curve);
  const eased = shaped * shaped * (3 - 2 * shaped);   // smoothstep
  const raw = rival.final * (LEAGUE_START_FRAC + (1 - LEAGUE_START_FRAC) * eased);
  return Math.max(0, Math.round(raw / 5) * 5);
}

function leagueCompareEntries(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
  return String(a.name).localeCompare(String(b.name), 'fa');
}

/**
 * leagueComputeBoard({ weekKey, tier, playerPoints, fraction }) → board
 * Pure: no storage, no clock. `fraction` is the elapsed part of the week.
 */
function leagueComputeBoard(options) {
  const opts = options || {};
  const weekKey = String(opts.weekKey || royalWeekStartKey(new Date()));
  const tierId = leagueTier(opts.tier).id;
  const fraction = Math.max(0, Math.min(1, Number(opts.fraction)));
  const playerPoints = Math.max(0, Math.round(Number(opts.playerPoints) || 0));
  const tier = leagueTier(tierId);

  const entries = leagueRivalFinals(weekKey, tierId).map(rival => ({
    id: rival.id,
    name: rival.name,
    score: leagueRivalScore(rival, Number.isFinite(fraction) ? fraction : 1),
    isPlayer: false,
    avatarInitial: rival.avatarInitial
  }));
  entries.push({
    id: 'player',
    name: 'شما',
    score: playerPoints,
    isPlayer: true,
    avatarInitial: 'ش'
  });
  entries.sort(leagueCompareEntries);
  entries.forEach((entry, index) => { entry.rank = index + 1; });

  const player = entries.find(entry => entry.isPlayer) || null;
  const rank = player ? player.rank : LEAGUE_SIZE;
  const outcome = leagueOutcomeForRank(tierId, rank);
  return {
    weekKey,
    tier: tierId,
    fraction: Number.isFinite(fraction) ? fraction : 1,
    entries,
    player,
    playerRank: rank,
    outcome,
    promoteTop: tier.promoteTop,
    crownTop: tier.crownTop,
    demoteBottom: tier.demoteBottom,
    totalPlayers: entries.length
  };
}

/* ────────────────────────────────────────────────────────────────
 *  ۴) Week rollover + idempotent end-of-week settlement
 * ──────────────────────────────────────────────────────────────── */
function leagueSettle(store, prevKey) {
  const tierId = store.tier;
  const board = leagueComputeBoard({
    weekKey: prevKey, tier: tierId, playerPoints: store.weeklyPoints, fraction: 1
  });
  const outcome = board.outcome;
  const prize = leaguePrizeFor(tierId, outcome);
  const record = {
    weekKey: prevKey,
    tier: tierId,
    rank: board.playerRank,
    points: store.weeklyPoints,
    outcome,
    tierBefore: tierId,
    tierAfter: leagueTierAfter(tierId, outcome),
    coins: prize.coins,
    diamonds: prize.diamonds,
    claimed: false
  };
  store.settled[prevKey] = record;
  store.tier = record.tierAfter;
  return record;
}

/**
 * leagueEnsureWeek(now) → store
 * Rolls the league over to the current Persian week (Saturday 00:00 → Friday
 * 23:59, local time). A previous week that earned points is settled exactly
 * once — the settlement is locked by weekKey — and weeklyPoints resets to 0.
 */
function leagueEnsureWeek(now) {
  const date = now || new Date();
  const currentKey = royalWeekStartKey(date);
  const store = leagueLoadStore();
  if (store.weekKey === currentKey) return store;

  const prevKey = store.weekKey;
  if (prevKey && store.weeklyPoints > 0 && !store.settled[prevKey]) {
    leagueSettle(store, prevKey);
  }
  store.weekKey = currentKey;
  store.weeklyPoints = 0;
  leagueWriteStore(store);
  return store;
}

// Oldest locked-but-unclaimed settlement (FIFO: no week is ever skipped).
function leaguePendingSettlement(store) {
  const src = store || leagueLoadStore();
  const keys = Object.keys(src.settled)
    .filter(key => src.settled[key] && src.settled[key].claimed !== true)
    .sort();
  return keys.length ? src.settled[keys[0]] : null;
}

function leagueHasPendingSettlement() {
  return !!leaguePendingSettlement();
}

// Pays the oldest pending settlement exactly once; a second call credits nothing.
function leagueClaimSettlement() {
  const store = leagueLoadStore();
  const pending = leaguePendingSettlement(store);
  if (!pending || !pending.weekKey) return null;
  const record = store.settled[pending.weekKey];
  if (!record || record.claimed === true) return null;
  // Lock first: the claim marker must reach disk before any coin is minted.
  record.claimed = true;
  leagueWriteStore(store);
  const verify = leagueLoadStore();
  if (!verify.settled[pending.weekKey] || verify.settled[pending.weekKey].claimed !== true) return null;

  leagueCreditReward(record.coins, record.diamonds);
  return record;
}

function leagueCreditReward(coins, diamonds) {
  const safeCoins = Math.max(0, Math.floor(Number(coins) || 0));
  const safeDiamonds = Math.max(0, Math.floor(Number(diamonds) || 0));
  if (typeof royalCreditDailyReward === 'function') {
    royalCreditDailyReward(safeCoins, safeDiamonds);   // mirrors practiceSnapshot + diamond pill
  } else {
    if (typeof state !== 'undefined' && state) state.coins = (Number(state.coins) || 0) + safeCoins;
    if (typeof addDiamonds === 'function') addDiamonds(safeDiamonds);
  }
  // Cosmetic refresh only — a paid reward must never be lost to a HUD hiccup.
  try {
    if (typeof updateHUD === 'function') updateHUD();
    if (typeof syncMenuHUD === 'function') syncMenuHUD();
  } catch (error) { /* the balance is already on disk */ }
}

/* ────────────────────────────────────────────────────────────────
 *  ۵) Point sources — everything feeds the league
 * ──────────────────────────────────────────────────────────────── */
function leagueAddPoints(amount) {
  const delta = Math.floor(Number(amount));
  if (!Number.isFinite(delta) || delta <= 0) return leagueLoadStore().weeklyPoints;
  const store = leagueEnsureWeek(new Date());
  store.weeklyPoints += delta;
  leagueWriteStore(store);
  return store.weeklyPoints;
}

// Campaign level cleared (js/ui-input.js, real campaign only).
function onLeagueCampaignLevelComplete() {
  return leagueAddPoints(LEAGUE_POINTS_LEVEL);
}

// Bonus word discovered (js/board-engine.js). Practice boards never score.
function onLeagueBonusWord() {
  if (typeof state !== 'undefined' && state && state.practiceLevel != null) return 0;
  return leagueAddPoints(LEAGUE_POINTS_BONUS_WORD);
}

// Daily Challenge solved — generous, and locked to one payout per dateKey.
function onLeagueDailySolved(dateKey) {
  const key = String(dateKey || royalTodayKey());
  const store = leagueEnsureWeek(new Date());
  if (store.dailyAwarded[key] === true) return store.weeklyPoints;
  store.dailyAwarded[key] = true;
  store.weeklyPoints += LEAGUE_POINTS_DAILY;
  leagueWriteStore(store);
  return store.weeklyPoints;
}

/* ────────────────────────────────────────────────────────────────
 *  ۶) Modal painter — single unified view, no tabs
 * ──────────────────────────────────────────────────────────────── */
function leagueShieldSvg(tierId) {
  const style = LEAGUE_TIER_STYLE[tierId] || LEAGUE_TIER_STYLE.bronze;
  const gid = `lgShield-${tierId}`;
  let mark = '';
  if (style.mark === 'crown') {
    mark = '<path d="M7.2 16.6 6.2 9.4l3.2 2.3L12 7.6l2.6 4.1 3.2-2.3-1 7.2z" fill="#FFF6CF" fill-opacity=".92"/>';
  } else if (style.mark === 'gem') {
    mark = '<path d="M12 8.6l4 4.6-4 4.6-4-4.6z" fill="#EFFFFF" fill-opacity=".9"/>';
  } else {
    mark = '<path d="M12 8.4l1.5 3.3 3.5.4-2.6 2.4.7 3.5-3.1-1.8-3.1 1.8.7-3.5-2.6-2.4 3.5-.4z" fill="#FFFDF0" fill-opacity=".9"/>';
  }
  return `<svg class="lg-shield" viewBox="0 0 24 26" aria-hidden="true">`
    + `<defs><linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">`
    + `<stop offset="0%" stop-color="${style.fill[0]}"/><stop offset="52%" stop-color="${style.fill[1]}"/>`
    + `<stop offset="100%" stop-color="${style.fill[2]}"/></linearGradient></defs>`
    + `<path d="M12 1.4 21.4 4.2v8.2c0 5.9-3.9 10.2-9.4 12.2C6.5 22.6 2.6 18.300 2.6 12.400V4.2z" fill="url(#${gid})" stroke="${style.stroke}" stroke-width="1.3" stroke-linejoin="round"/>`
    + mark
    + `</svg>`;
}

function leagueStripHtml(activeTierId) {
  const activeIndex = leagueTierIndex(activeTierId);
  return LEAGUE_TIERS.map((tier, index) => {
    const state = index === activeIndex ? ' is-active' : (index > activeIndex ? ' is-locked' : ' is-passed');
    return `<span class="lg-emblem lg-emblem--${tier.id}${state}" role="listitem"`
      + ` aria-label="${tier.title}${index === activeIndex ? ' • لیگ فعلی' : ''}" title="${tier.title}">`
      + leagueShieldSvg(tier.id)
      + `</span>`;
  }).join('');
}

function leagueRowHtml(entry) {
  const me = entry.isPlayer ? ' is-me' : '';
  const tag = entry.isPlayer ? '<i>شما</i>' : '';
  return `<div class="lg-row${me}" role="listitem" aria-label="رتبه ${toPersianNum(entry.rank)}: ${entry.name} با ${toPersianNum(entry.score)} امتیاز">`
    + `<span class="lg-rank">${toPersianNum(entry.rank)}</span>`
    + `<span class="lg-avatar" aria-hidden="true">${entry.avatarInitial || '؟'}</span>`
    + `<span class="lg-name">${entry.name}${tag}</span>`
    + `<span class="lg-score"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icoStar"/></svg><b>${toPersianNum(entry.score)}</b></span>`
    + `</div>`;
}

function leagueZoneHtml(kind) {
  if (kind === 'crown') {
    return `<div class="lg-zone lg-zone--crown" role="separator">`
      + `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icoCrown"/></svg>`
      + `<span>منطقه‌ی تاجِ شاهنشاهی</span></div>`;
  }
  if (kind === 'demote') {
    return `<div class="lg-zone lg-zone--demote" role="separator"><span>▼ منطقه‌ی سقوط</span></div>`;
  }
  return `<div class="lg-zone lg-zone--promote" role="separator"><span>▲ منطقه‌ی صعود</span></div>`;
}

function leagueListHtml(board) {
  const html = [];
  const size = board.entries.length;
  const promoteTop = board.promoteTop;
  const crownTop = board.crownTop;
  const demoteFrom = board.demoteBottom ? size - board.demoteBottom : -1;
  board.entries.forEach((entry, index) => {
    if (index === demoteFrom) html.push(leagueZoneHtml('demote'));
    html.push(leagueRowHtml(entry));
    if (crownTop && index === crownTop - 1) html.push(leagueZoneHtml('crown'));
    else if (promoteTop && index === promoteTop - 1) html.push(leagueZoneHtml('promote'));
  });
  return html.join('');
}

// One-line motivational status for the player's current rank.
function leagueStatusText(board) {
  const tier = leagueTier(board.tier);
  const entries = board.entries;
  const player = board.player;
  if (!player) return '';
  const zone = board.outcome;
  if (zone === 'crown') return 'در منطقه‌ی تاجِ شاهنشاهی هستی — جایگاهت رو حفظ کن!';
  if (zone === 'promote') return 'در منطقه‌ی صعود هستی — جایگاهت رو حفظ کن!';
  if (zone === 'demote') {
    const safeIndex = entries.length - tier.demoteBottom - 1;
    const safe = entries[safeIndex];
    const need = Math.max(1, (safe ? safe.score : player.score) - player.score);
    return `در منطقه‌ی سقوط هستی — ${toPersianNum(need)} امتیاز تا نجات!`;
  }
  const cutoff = tier.crownTop ? entries[tier.crownTop - 1] : entries[tier.promoteTop - 1];
  const need = Math.max(1, (cutoff ? cutoff.score : player.score) - player.score);
  const target = tier.crownTop ? 'منطقه‌ی تاجِ شاهنشاهی' : 'منطقه‌ی صعود';
  return `فقط ${toPersianNum(need)} امتیاز تا ${target}!`;
}

function leagueSettlementHtml(record) {
  const tierBefore = leagueTier(record.tierBefore);
  const tierAfter = leagueTier(record.tierAfter);
  const moved = record.tierBefore !== record.tierAfter;
  const diamondRow = record.diamonds > 0
    ? `<span class="lg-reward-chip lg-reward-chip--diamond"><svg viewBox="0 0 40 40" aria-hidden="true"><use href="#icoRoyalDiamond"/></svg><b>+${toPersianNum(record.diamonds)}</b></span>`
    : '';
  return `<div class="lg-settle-body">`
    + `<p class="lg-settle-eyebrow">${tierBefore.title}</p>`
    + `<p class="lg-settle-rank">رتبه‌ی نهایی: <b>${toPersianNum(record.rank)}</b> از ${toPersianNum(LEAGUE_SIZE)}</p>`
    + `<p class="lg-settle-badge lg-settle-badge--${record.outcome}">${LEAGUE_OUTCOME_LABELS[record.outcome] || LEAGUE_OUTCOME_LABELS.safe}</p>`
    + `<p class="lg-settle-tier">${moved ? `${tierBefore.title} ← ${tierAfter.title}` : `${tierAfter.title} • جایگاهت حفظ شد`}</p>`
    + `<div class="lg-rewards">`
    + `<span class="lg-reward-chip lg-reward-chip--coin"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icoMintCoin"/></svg><b>+${toPersianNum(record.coins)}</b></span>`
    + diamondRow
    + `</div>`
    + `<button id="leagueClaimBtn" class="lg-claim-btn" type="button">دریافت جایزه و شروع هفته</button>`
    + `</div>`;
}

function leagueUpdateCountdown() {
  const el = document.getElementById('leagueCountdown');
  if (!el) return;
  const left = royalNextWeekReset(new Date()).getTime() - Date.now();
  el.textContent = `تا پایان هفته: ${royalFormatWeekLeft(left)}`;
}

function leaguePaint(options) {
  const opts = options || {};
  const store = leagueEnsureWeek(new Date());
  const board = leagueComputeBoard({
    weekKey: store.weekKey,
    tier: store.tier,
    playerPoints: store.weeklyPoints,
    fraction: leagueWeekFraction(new Date())
  });

  const strip = document.getElementById('leagueTierStrip');
  if (strip) strip.innerHTML = leagueStripHtml(store.tier);
  const nameEl = document.getElementById('leagueName');
  if (nameEl) nameEl.textContent = leagueTier(store.tier).title;
  const statusEl = document.getElementById('leagueStatus');
  if (statusEl) statusEl.textContent = leagueStatusText(board);
  const listEl = document.getElementById('leagueList');
  if (listEl) {
    // A periodic repaint must never yank the list back to the top mid-read.
    const keepScroll = opts.resetScroll ? 0 : listEl.scrollTop;
    listEl.innerHTML = leagueListHtml(board);
    listEl.scrollTop = keepScroll;
  }

  const settle = document.getElementById('leagueSettle');
  const card = document.getElementById('leagueCard');
  const pending = leaguePendingSettlement(store);
  const pendingKey = pending ? pending.weekKey : '';
  if (settle && pendingKey !== leaguePaintedSettlementKey) {
    settle.hidden = !pending;
    settle.innerHTML = pending
      ? `<h4 class="lg-settle-title">پایان هفته‌ی لیگ</h4>` + leagueSettlementHtml(pending)
      : '';
    leaguePaintedSettlementKey = pendingKey;
  }
  if (card) card.classList.toggle('is-settling', !!pending);
  leagueBindClaimButton();
  leagueUpdateCountdown();
  leagueSyncMedallion(store);
  return board;
}

function leagueBindClaimButton() {
  const btn = document.getElementById('leagueClaimBtn');
  if (!btn || btn.dataset.leagueBound === '1' || typeof btn.addEventListener !== 'function') return;
  btn.dataset.leagueBound = '1';
  btn.addEventListener('click', () => {
    const paid = leagueClaimSettlement();
    if (paid && typeof showToast === 'function') {
      showToast(`جایزه‌ی لیگ رسید: +${toPersianNum(paid.coins)}\u00a0سکه و +${toPersianNum(paid.diamonds)}\u00a0الماس`, 'gold');
    }
    leaguePaint();
  });
}

// Subtle notification dot + tier accent on the existing «رتبه‌بندی» medallion.
function leagueSyncMedallion(store) {
  const btn = document.getElementById('leaderboardMedallionBtn');
  if (!btn || !btn.classList) return;
  const state = store || leagueLoadStore();
  const pending = leaguePendingSettlement(state);
  LEAGUE_TIERS.forEach(tier => btn.classList.remove(`lg-tier-${tier.id}`));
  btn.classList.add(`lg-tier-${leagueTier(state.tier).id}`);
  btn.classList.toggle('has-league-reward', !!pending);
  const pip = typeof btn.querySelector === 'function' ? btn.querySelector('.medallion-pip--league') : null;
  if (pip) pip.hidden = !pending;
  if (typeof btn.setAttribute === 'function') {
    btn.setAttribute('aria-label', pending
      ? `رتبه‌بندی هفتگی • جایزه‌ی پایان هفته منتظر است`
      : `رتبه‌بندی هفتگی • ${leagueTier(state.tier).title}`);
  }
}

function leagueStartCountdown() {
  leagueStopCountdown();
  leagueCountdownId = setInterval(() => {
    const modal = document.getElementById('leaderboardModal');
    if (!modal || !modal.classList || !modal.classList.contains('is-open')) {
      leagueStopCountdown();
      return;
    }
    leaguePaint();
  }, 30000);
}

function leagueStopCountdown() {
  if (leagueCountdownId != null) {
    clearInterval(leagueCountdownId);
    leagueCountdownId = null;
  }
}

// Single entry point behind the existing «رتبه‌بندی» medallion.
function openWeeklyLeague() {
  leaguePaint({ resetScroll: true });
  openModalById('leaderboardModal');
  leagueStartCountdown();
  if (typeof sound !== 'undefined' && sound && typeof sound.playSnap === 'function') sound.playSnap();
}

function initWeeklyLeague() {
  if (leagueInitDone) return;
  leagueInitDone = true;
  const store = leagueEnsureWeek(new Date());
  leagueSyncMedallion(store);
}

/* ────────────────────────────────────────────────────────────────
 *  ۷) Public surface for QA / backend integration
 * ──────────────────────────────────────────────────────────────── */
if (typeof window !== 'undefined') {
  window.CharkhLeague = {
    tiers: LEAGUE_TIERS,
    prizes: LEAGUE_PRIZES,
    points: { level: LEAGUE_POINTS_LEVEL, daily: LEAGUE_POINTS_DAILY, bonusWord: LEAGUE_POINTS_BONUS_WORD },
    loadStore: leagueLoadStore,
    ensureWeek: leagueEnsureWeek,
    computeBoard: leagueComputeBoard,
    outcomeForRank: leagueOutcomeForRank,
    tierAfter: leagueTierAfter,
    prizeFor: leaguePrizeFor,
    rivalFinals: leagueRivalFinals,
    rivalScore: leagueRivalScore,
    statusText: leagueStatusText,
    pendingSettlement: leaguePendingSettlement,
    hasPendingSettlement: leagueHasPendingSettlement,
    claimSettlement: leagueClaimSettlement,
    addPoints: leagueAddPoints,
    open: openWeeklyLeague
  };
}
