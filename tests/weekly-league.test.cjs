// 5-Tier Weekly League behavioral checks: node --test tests/weekly-league.test.cjs
// Runs the real page scripts (state → … → daily-leaderboard → weekly-league)
// with a small DOM, then exercises the league engine end to end.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { html, words, script } = require('./load-game.cjs');

const LEAGUE_KEY = 'charkhvazheh_weekly_league_v1';

function game() {
  const elements = new Map(), timers = new Map(), storage = new Map(), animationFrames = [];
  let now = 100000, timerId = 0, document;
  const paint = new Proxy({}, { get: () => () => {} });

  class Element {
    constructor(id = '', classes = '') {
      this.id = id; this.dataset = {}; this.children = [];
      this.style = { setProperty() {}, removeProperty() {} };
      this.attributes = {}; this.isConnected = true; this.textContent = ''; this._html = '';
      this.listeners = {}; this.queries = new Map(); this.hidden = false;
      this._classes = new Set(String(classes || '').split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...items) => items.forEach(item => this._classes.add(item)),
        remove: (...items) => items.forEach(item => this._classes.delete(item)),
        contains: item => this._classes.has(item),
        toggle: (item, force = !this._classes.has(item)) => {
          if (force) this._classes.add(item); else this._classes.delete(item);
          return force;
        }
      };
    }
    get className() { return Array.from(this._classes).join(' '); }
    set className(value) {
      this._classes.clear();
      String(value || '').split(/\s+/).filter(Boolean).forEach(item => this._classes.add(item));
    }
    set innerHTML(value) { this._html = String(value); this.children = []; }
    get innerHTML() { return this._html; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 80, height: 40, bottom: 140 }; }
    getClientRects() { return [{}]; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    appendChild(child) { this.children.push(child); return child; }
    remove() { this.isConnected = false; }
    focus() { document.activeElement = this; }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    removeEventListener(type, callback) {
      this.listeners[type] = (this.listeners[type] || []).filter(cb => cb !== callback);
    }
    querySelector(selector) {
      if (!this.queries.has(selector)) this.queries.set(selector, new Element());
      return this.queries.get(selector);
    }
    querySelectorAll() { return []; }
  }

  for (const match of html.matchAll(/<\w+[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[1], new Element(match[1], match[0].match(/class="([^"]*)"/)?.[1]));
  }

  document = {
    hidden: false, activeElement: null, body: new Element('body'),
    getElementById: id => elements.get(id),
    createElement: () => new Element(), createDocumentFragment: () => new Element(),
    querySelector: selector => elements.get(String(selector).replace(/^#/, '')) || new Element(),
    querySelectorAll: () => [],
    addEventListener() {}
  };

  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 390, innerHeight: 844, devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } }, performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
    requestAnimationFrame: callback => { animationFrames.push(callback); return animationFrames.length; },
    cancelAnimationFrame() {}, addEventListener() {},
    matchMedia: () => ({ matches: true }),
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value))
    }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(words, context);
  vm.runInContext(script, context);

  return {
    run: code => vm.runInContext(code, context),
    json: code => JSON.parse(JSON.stringify(vm.runInContext(code, context))),
    elements,
    register(id, classes = '') {
      const el = new Element(id, classes);
      elements.set(id, el);
      return el;
    },
    seed(store) { storage.set(LEAGUE_KEY, JSON.stringify(store)); },
    stored: () => JSON.parse(storage.get(LEAGUE_KEY) || 'null')
  };
}

/* ── Zone boundaries ────────────────────────────────────────────────────── */

test('league tiers expose the exact promote/demote/crown cutoffs', () => {
  const g = game();
  assert.deepEqual(g.json('LEAGUE_TIERS.map(t => [t.id, t.promoteTop, t.demoteBottom, t.crownTop])'), [
    ['bronze', 5, 0, 0],
    ['silver', 5, 3, 0],
    ['gold', 4, 3, 0],
    ['turquoise', 3, 4, 0],
    ['imperial', 0, 4, 3]
  ]);
});

test('promotion / safe / demotion boundaries hold for every rank in all 5 tiers', () => {
  const g = game();
  const outcomes = g.json(`
    LEAGUE_TIERS.map(tier => ({
      id: tier.id,
      ranks: Array.from({ length: 15 }, (_, i) => leagueOutcomeForRank(tier.id, i + 1))
    }))
  `);
  const byId = Object.fromEntries(outcomes.map(row => [row.id, row.ranks]));

  // Bronze: top 5 promote, never demotes.
  assert.deepEqual(byId.bronze.slice(0, 5), Array(5).fill('promote'));
  assert.deepEqual(byId.bronze.slice(5), Array(10).fill('safe'));

  // Silver: top 5 promote, bottom 3 demote.
  assert.deepEqual(byId.silver.slice(0, 5), Array(5).fill('promote'));
  assert.deepEqual(byId.silver.slice(5, 12), Array(7).fill('safe'));
  assert.deepEqual(byId.silver.slice(12), Array(3).fill('demote'));

  // Gold: top 4 promote, bottom 3 demote.
  assert.deepEqual(byId.gold.slice(0, 4), Array(4).fill('promote'));
  assert.deepEqual(byId.gold.slice(4, 12), Array(8).fill('safe'));
  assert.deepEqual(byId.gold.slice(12), Array(3).fill('demote'));

  // Turquoise: top 3 promote, bottom 4 demote.
  assert.deepEqual(byId.turquoise.slice(0, 3), Array(3).fill('promote'));
  assert.deepEqual(byId.turquoise.slice(3, 11), Array(8).fill('safe'));
  assert.deepEqual(byId.turquoise.slice(11), Array(4).fill('demote'));

  // Imperial: top tier — no promotion above, top 3 take the Royal Crown, bottom 4 demote.
  assert.deepEqual(byId.imperial.slice(0, 3), Array(3).fill('crown'));
  assert.deepEqual(byId.imperial.slice(3, 11), Array(8).fill('safe'));
  assert.deepEqual(byId.imperial.slice(11), Array(4).fill('demote'));
  assert.ok(!byId.imperial.includes('promote'), 'imperial never promotes');
});

test('tier movement is clamped: bronze never demotes, imperial never promotes', () => {
  const g = game();
  assert.equal(g.run("leagueTierAfter('bronze', 'promote')"), 'silver');
  assert.equal(g.run("leagueTierAfter('bronze', 'demote')"), 'bronze');
  assert.equal(g.run("leagueTierAfter('imperial', 'promote')"), 'imperial');
  assert.equal(g.run("leagueTierAfter('imperial', 'crown')"), 'imperial');
  assert.equal(g.run("leagueTierAfter('imperial', 'demote')"), 'turquoise');
  assert.equal(g.run("leagueTierAfter('gold', 'safe')"), 'gold');
});

test('every outcome pays a tiered coin + diamond prize', () => {
  const g = game();
  const rows = g.json(`
    LEAGUE_TIERS.map(tier => ({
      id: tier.id,
      promote: leaguePrizeFor(tier.id, 'promote'),
      safe: leaguePrizeFor(tier.id, 'safe'),
      demote: leaguePrizeFor(tier.id, 'demote'),
      crown: leaguePrizeFor(tier.id, 'crown')
    }))
  `);
  rows.forEach(row => {
    ['promote', 'safe', 'demote'].forEach(outcome => {
      assert.ok(row[outcome].coins > 0, `${row.id}/${outcome} pays coins`);
      assert.ok(Number.isInteger(row[outcome].diamonds) && row[outcome].diamonds >= 0);
    });
  });
  // Promotion prizes climb tier by tier (Imperial has no promotion — it pays the crown instead).
  const promoteCoins = rows.slice(0, 4).map(row => row.promote.coins);
  assert.deepEqual(promoteCoins, promoteCoins.slice().sort((a, b) => a - b));
  assert.ok(promoteCoins[3] > promoteCoins[0]);
  assert.equal(g.run("leaguePrizeFor('imperial', 'crown').diamonds"), 15);
  assert.ok(g.run("leaguePrizeFor('imperial', 'crown').coins") > g.run("leaguePrizeFor('turquoise', 'promote').coins"));
});

/* ── Deterministic rival progression ────────────────────────────────────── */

test('the bracket is 14 deterministic Persian-named rivals per (weekKey, tier)', () => {
  const g = game();
  const first = g.json("leagueRivalFinals('2026-12-26', 'gold')");
  const again = g.json("leagueRivalFinals('2026-12-26', 'gold')");
  assert.equal(first.length, 14);
  assert.deepEqual(first, again, 'same week + tier ⇒ identical bracket');
  assert.equal(new Set(first.map(r => r.name)).size, 14, 'no duplicate names');
  first.forEach(rival => {
    assert.ok(typeof rival.name === 'string' && rival.name.length > 0);
    assert.ok(/^[؀-ۿ]/.test(rival.name), 'Persian name');
  });
  const otherWeek = g.json("leagueRivalFinals('2027-01-02', 'gold')");
  assert.notDeepEqual(otherWeek.map(r => r.final), first.map(r => r.final));
});

test('rival scores progress monotonically 0% → 50% → 100% of the week', () => {
  const g = game();
  const rows = g.json(`
    LEAGUE_TIERS.map(tier => {
      const rivals = leagueRivalFinals('2026-12-26', tier.id);
      return rivals.map(rival => ({
        final: rival.final,
        start: leagueRivalScore(rival, 0),
        mid: leagueRivalScore(rival, 0.5),
        end: leagueRivalScore(rival, 1)
      }));
    })
  `);
  rows.forEach(tierRows => {
    tierRows.forEach(row => {
      assert.ok(row.start <= row.mid, '0% ≤ 50%');
      assert.ok(row.mid <= row.end, '50% ≤ 100%');
      assert.equal(row.end, row.final, 'a full week reaches the final score');
      assert.ok(row.start >= 0);
    });
  });
});

test('higher tiers field a harder bracket', () => {
  const g = game();
  const tops = g.json(`
    LEAGUE_TIERS.map(tier => Math.max.apply(null,
      leagueRivalFinals('2026-12-26', tier.id).map(r => r.final)))
  `);
  assert.deepEqual(tops, tops.slice().sort((a, b) => a - b));
  assert.ok(tops[4] > tops[0] * 2, 'imperial ladder dwarfs bronze');
});

test('the board ranks 15 players with the player inside the ladder', () => {
  const g = game();
  const board = g.json("leagueComputeBoard({ weekKey: '2026-12-26', tier: 'bronze', playerPoints: 1200, fraction: 0.5 })");
  assert.equal(board.entries.length, 15);
  assert.deepEqual(board.entries.map(e => e.rank), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.equal(board.entries.filter(e => e.isPlayer).length, 1);
  assert.equal(board.player.score, 1200);
  assert.equal(board.playerRank, board.player.rank);
  const scores = board.entries.map(e => e.score);
  assert.deepEqual(scores, scores.slice().sort((a, b) => b - a), 'sorted by score');
});

test('the same inputs always paint the same board', () => {
  const g = game();
  const a = g.json("leagueComputeBoard({ weekKey: '2026-12-26', tier: 'turquoise', playerPoints: 2400, fraction: 0.37 })");
  const b = g.json("leagueComputeBoard({ weekKey: '2026-12-26', tier: 'turquoise', playerPoints: 2400, fraction: 0.37 })");
  assert.deepEqual(a, b);
});

/* ── Point sources ──────────────────────────────────────────────────────── */

test('campaign levels, the daily challenge and bonus words all feed the league', () => {
  const g = game();
  assert.deepEqual(g.json('CharkhLeague.points'), { level: 120, daily: 400, bonusWord: 25 });

  g.run('onLeagueCampaignLevelComplete(1)');
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 120);

  g.run('onLeagueBonusWord("سفر")');
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 145);

  g.run("onLeagueDailySolved('2026-12-28')");
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 545);

  // The daily bonus is locked to one payout per dateKey.
  g.run("onLeagueDailySolved('2026-12-28')");
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 545);
  g.run("onLeagueDailySolved('2026-12-29')");
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 945);
});

test('practice boards never score league points', () => {
  const g = game();
  g.run('state.practiceLevel = 7');
  g.run('onLeagueBonusWord("سفر")');
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 0);
  g.run('state.practiceLevel = null');
  g.run('onLeagueBonusWord("سفر")');
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 25);
});

test('the league writes only its own storage key', () => {
  const g = game();
  g.run('onLeagueCampaignLevelComplete(3)');
  const stored = g.stored();
  assert.equal(stored.weeklyPoints, 120);
  assert.equal(typeof stored.weekKey, 'string');
  assert.equal(stored.tier, 'bronze');
  // League points never touch the campaign save.
  assert.equal(g.run('localStorage.getItem("charkhvazheh_cache")'), null);
});

/* ── End-of-week settlement ─────────────────────────────────────────────── */

function seedPastWeek(g, { tier, points }) {
  const prevKey = g.run('royalWeekStartKey(new Date(Date.now() - 14 * 86400000))');
  g.seed({ version: 1, tier, weekKey: prevKey, weeklyPoints: points, settled: {}, dailyAwarded: {} });
  return prevKey;
}

test('a new week settles the previous one: promotion, prize and a reset to zero', () => {
  const g = game();
  const prevKey = seedPastWeek(g, { tier: 'bronze', points: 100000 });

  const store = g.json('leagueEnsureWeek(new Date())');
  assert.equal(store.weeklyPoints, 0, 'points reset for the new week');
  assert.notEqual(store.weekKey, prevKey);
  assert.equal(store.tier, 'silver', 'top-5 in bronze promotes to silver');

  const record = store.settled[prevKey];
  assert.equal(record.weekKey, prevKey);
  assert.equal(record.rank, 1);
  assert.equal(record.outcome, 'promote');
  assert.equal(record.tierBefore, 'bronze');
  assert.equal(record.tierAfter, 'silver');
  assert.equal(record.claimed, false);
  assert.deepEqual({ coins: record.coins, diamonds: record.diamonds },
    g.json("getTierRankReward('bronze', 1)"), 'Rank #1 settlement pays the tiered champion prize');

  assert.equal(g.run('leagueHasPendingSettlement()'), true);
});

test('a demotion settles one tier down and the bottom zone is respected', () => {
  const g = game();
  const prevKey = seedPastWeek(g, { tier: 'gold', points: 1 });
  const store = g.json('leagueEnsureWeek(new Date())');
  const record = store.settled[prevKey];
  assert.equal(record.rank, 15);
  assert.equal(record.outcome, 'demote');
  assert.equal(store.tier, 'silver');
  assert.deepEqual({ coins: record.coins, diamonds: record.diamonds },
    g.json("leaguePrizeFor('gold', 'demote')"));
});

test('the imperial crown is awarded to the top 3 and never promotes further', () => {
  const g = game();
  const prevKey = seedPastWeek(g, { tier: 'imperial', points: 100000 });
  const store = g.json('leagueEnsureWeek(new Date())');
  const record = store.settled[prevKey];
  assert.equal(record.outcome, 'crown');
  assert.equal(record.tierAfter, 'imperial');
  assert.equal(store.tier, 'imperial');
  assert.deepEqual({ coins: record.coins, diamonds: record.diamonds },
    g.json("getTierRankReward('imperial', 1)"), 'Rank #1 crown pays the tiered champion prize above the base crown');
});

test('a week with no points settles nothing and pays nothing', () => {
  const g = game();
  const prevKey = seedPastWeek(g, { tier: 'gold', points: 0 });
  const store = g.json('leagueEnsureWeek(new Date())');
  assert.deepEqual(Object.keys(store.settled), []);
  assert.equal(store.tier, 'gold');
  assert.equal(g.run('leagueHasPendingSettlement()'), false);
  assert.equal(g.run('leagueClaimSettlement()'), null);
});

test('settlement is locked per weekKey — rewards can never be claimed twice', () => {
  const g = game();
  seedPastWeek(g, { tier: 'bronze', points: 100000 });
  g.run('leagueEnsureWeek(new Date())');

  const coinsBefore = g.json('state.coins');
  const diamondsBefore = g.json('getDiamonds()');
  const expected = g.json("getTierRankReward('bronze', 1)");

  const paid = g.json('leagueClaimSettlement()');
  assert.equal(paid.outcome, 'promote');
  assert.equal(g.json('state.coins'), coinsBefore + expected.coins);
  assert.equal(g.json('getDiamonds()'), diamondsBefore + expected.diamonds);

  // Second claim: nothing is paid and no pending settlement remains.
  assert.equal(g.run('leagueClaimSettlement()'), null);
  assert.equal(g.json('state.coins'), coinsBefore + expected.coins);
  assert.equal(g.json('getDiamonds()'), diamondsBefore + expected.diamonds);
  assert.equal(g.run('leagueHasPendingSettlement()'), false);

  // A reload cannot re-open the locked week either.
  const reloaded = g.json('leagueLoadStore()');
  assert.equal(reloaded.settled[paid.weekKey].claimed, true);
  assert.equal(g.run('leagueClaimSettlement()'), null);
});

test('a settled week is never settled again on a later rollover', () => {
  const g = game();
  const prevKey = seedPastWeek(g, { tier: 'bronze', points: 100000 });
  g.run('leagueEnsureWeek(new Date())');
  const first = g.json('leagueLoadStore()');

  // Earn points in the new week, then roll over once more.
  g.run('onLeagueCampaignLevelComplete(2)');
  const later = g.run('royalWeekStartKey(new Date(Date.now() + 7 * 86400000))');
  g.run('leagueEnsureWeek(new Date(Date.now() + 7 * 86400000))');
  const second = g.json('leagueLoadStore()');

  // The first week keeps its locked record — same rank, same prize, still claimable.
  assert.deepEqual(second.settled[prevKey], first.settled[prevKey]);
  assert.equal(second.settled[prevKey].claimed, false);
  assert.equal(second.weekKey, later);
  assert.equal(second.weeklyPoints, 0);
  assert.equal(Object.keys(second.settled).length, 2, 'one locked record per played week');
});

/* ── Status line + painting ─────────────────────────────────────────────── */

/* Synthetic board for goal-copy checks (leagueGoal is pure over board shape). */
function goalBoard(g, tierId, { playerRank, scores, names }) {
  const entries = scores.map((score, i) => ({
    id: i + 1 === playerRank ? 'player' : `rival-${i + 1}`,
    name: i + 1 === playerRank ? 'شما' : (names && names[i]) || `رقیب ${i + 1}`,
    score,
    rank: i + 1,
    isPlayer: i + 1 === playerRank
  }));
  const board = {
    tier: tierId,
    weekKey: '2026-12-26',
    entries,
    player: entries[playerRank - 1],
    playerRank,
    outcome: g.run(`leagueOutcomeForRank(${JSON.stringify(tierId)}, ${playerRank})`),
    crownTop: g.run(`leagueTier(${JSON.stringify(tierId)}).crownTop`),
    promoteTop: g.run(`leagueTier(${JSON.stringify(tierId)}).promoteTop`),
    demoteBottom: g.run(`leagueTier(${JSON.stringify(tierId)}).demoteBottom`)
  };
  return g.json(`leagueGoal(${JSON.stringify(board)})`);
}

test('promotion gap targets the true cutoff (#5 in bronze), never #6, with exact tie-break', () => {
  const g = game();
  // Tie-break: the player wins ties in leagueCompareEntries, so reaching the
  // target score is enough — gap is target − mine clamped at 0 (no +1).
  assert.equal(g.run('leagueGapToScore(500, 500)'), 0);
  assert.equal(g.run('leagueGapToScore(500, 499)'), 1);
  assert.equal(g.run('leagueGapToScore(500, 600)'), 0);

  // Bronze cutoff is rank 5 (score 500); player sits at rank 6 with 450.
  const scores = [900, 800, 700, 600, 500, 450, 400, 350, 300, 250, 200, 150, 100, 50, 0];
  const goal = goalBoard(g, 'bronze', { playerRank: 6, scores });
  assert.equal(goal.cutoffRank, 5);
  assert.equal(goal.gap, 50, 'gap measured against rank #5 score (500 − 450), not #6');
  assert.equal(goal.cutoffGap, 50);

  // Same invariant on a real computed board for every tier.
  const checks = g.json(`
    LEAGUE_TIERS.map(tier => {
      const board = leagueComputeBoard({ weekKey: '2026-12-26', tier: tier.id, playerPoints: 0, fraction: 1 });
      const goal = leagueGoal(board);
      const cutoff = leagueCutoffRank(board);
      return {
        id: tier.id, cutoff, goalCutoffRank: goal.cutoffRank, cutoffGap: goal.cutoffGap,
        expectedGap: Math.max(0, board.entries[cutoff - 1].score - board.player.score)
      };
    })
  `);
  checks.forEach(row => {
    assert.equal(row.goalCutoffRank, row.cutoff, `${row.id}: goal uses the true cutoff rank`);
    assert.equal(row.cutoffGap, row.expectedGap, `${row.id}: cutoff gap equals cutoff-entry score minus player score`);
  });
});

test('motivational micro-goal copy adapts: #1, in-zone, near promotion, and next-rival', () => {
  const g = game();
  const scores = [900, 800, 700, 600, 500, 450, 400, 350, 300, 250, 200, 150, 100, 50, 0];

  const first = goalBoard(g, 'bronze', { playerRank: 1, scores });
  assert.equal(first.kind, 'crown-first');
  assert.equal(first.text, '👑 صدرنشین لیگ! جایگاهت رو تا پایان هفته حفظ کن');

  const inZone = goalBoard(g, 'bronze', { playerRank: 3, scores });
  assert.equal(inZone.kind, 'in-zone');
  assert.equal(inZone.text, '🔥 در منطقه‌ی صعودی! فقط ۱۰۰ امتیاز تا رتبه‌ی ۲');

  const near = goalBoard(g, 'bronze', { playerRank: 6, scores });
  assert.equal(near.kind, 'near-cutoff');
  assert.equal(near.text, '⚡ خیلی نزدیکی! فقط ۵۰ امتیاز تا صعود به لیگ نقره‌ای');

  const near2 = goalBoard(g, 'bronze', { playerRank: 7, scores });
  assert.equal(near2.kind, 'near-cutoff', 'two ranks below the zone is still "near"');

  const names = scores.map((_, i) => `رقیب ${i + 1}`);
  names[8] = 'آیدا نیک‌پی';
  const far = goalBoard(g, 'bronze', { playerRank: 10, scores, names });
  assert.equal(far.kind, 'next-rival');
  assert.equal(far.text, '🎯 فقط ۵۰ امتیاز تا سبقت از آیدا نیک‌پی!');
  assert.equal(far.targetName, 'آیدا نیک‌پی');
  assert.equal(far.cutoffGap, 250, 'far players still get a compact secondary cutoff chip (900→500 zone math)');

  const demoted = goalBoard(g, 'gold', { playerRank: 15, scores });
  assert.equal(demoted.kind, 'demote-escape');
  assert.match(demoted.text, /^⚠️ در منطقه‌ی سقوطی! فقط [۰-۹]+ امتیاز تا نجات از سقوط!$/);
});

test('the status line renders through leagueStatusText and surfaces the real promotion prize', () => {
  const g = game();
  const board = g.json("leagueComputeBoard({ weekKey: '2026-12-26', tier: 'bronze', playerPoints: 100000, fraction: 1 })");
  assert.equal(g.run(`leagueStatusText(${JSON.stringify(board)})`),
    '👑 صدرنشین لیگ! جایگاهت رو تا پایان هفته حفظ کن');
  const prize = g.json("leaguePrizeFor('bronze', 'promote')");
  const champion = g.json("getTierRankReward('bronze', 1)");
  const line = g.run(`leaguePrizeLine(${JSON.stringify(board)})`);
  assert.match(line, /جایزه‌ی صعود/);
  const fa = n => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  assert.ok(line.includes(fa(prize.coins)), 'header shows the base promotion coins');
  assert.ok(line.includes('نفر اول') && line.includes(fa(champion.coins)), 'header shows the Rank #1 prize');
  assert.equal(line, '🏆 جایزه‌ی صعود: از ۱۵۰ سکه + ۲ الماس (نفر اول: ۳۰۰ سکه + ۴ الماس)');
});

test('painting fills the strip, list and countdown without touching other modals', () => {
  const g = game();
  g.run('onLeagueCampaignLevelComplete(1)');
  const board = g.json('leaguePaint()');

  const strip = g.elements.get('leagueTierStrip');
  assert.match(strip.innerHTML, /lg-emblem--bronze is-active/);
  assert.match(strip.innerHTML, /lg-emblem--imperial is-locked/);
  assert.equal(g.elements.get('leagueName').textContent, 'لیگ برنزی');
  assert.equal(g.elements.get('leagueStatus').textContent.length > 0, true);
  assert.match(g.elements.get('leagueCountdown').textContent, /^تا پایان هفته: /);

  const list = g.elements.get('leagueList');
  // Top-3 live on the podium; the scrollable list carries ranks #4–#15 only.
  assert.equal((list.innerHTML.match(/class="lg-row/g) || []).length, 12);
  assert.match(list.innerHTML, /▲ منطقه‌ی صعود \(۵ نفر برتر\)/);
  assert.ok(!/منطقه‌ی سقوط/.test(list.innerHTML), 'bronze has no demotion zone');
  assert.equal(g.elements.get('leagueSettle').hidden, true);
  assert.equal(board.entries.length, 15);

  const podium = g.elements.get('leaguePodium');
  assert.equal((podium.innerHTML.match(/lg-podium-card--/g) || []).length, 3);
  assert.match(podium.innerHTML, /lg-podium-card--1/);
  assert.match(podium.innerHTML, /lg-podium-card--2/);
  assert.match(podium.innerHTML, /lg-podium-card--3/);

  const dock = g.elements.get('leagueDockSummary');
  assert.match(dock.innerHTML, /رتبه‌ی [۰-۹]+/);
  assert.match(dock.innerHTML, /lg-dock-progress/);
  assert.match(dock.innerHTML, /شما/);
});

test('the Top-3 podium renders ranks 1–3 separately from the #4+ list with real reward chips', () => {
  const g = game();
  const weekKey = g.run('royalWeekStartKey(new Date())');
  g.seed({ version: 1, tier: 'bronze', weekKey, weeklyPoints: 100000, settled: {}, dailyAwarded: {} });
  const board = g.json('leaguePaint()');
  assert.equal(board.playerRank, 1);

  const podium = g.elements.get('leaguePodium');
  assert.match(podium.innerHTML, /lg-podium-card--1 is-me/, 'player-topped podium card is highlighted');
  assert.match(podium.innerHTML, /lg-podium-you">شما/, 'podium shows the شما badge');
  // Every podium card carries its own tiered prize: #1 > #2 > #3 (= base promotion).
  const fa = n => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  assert.equal((podium.innerHTML.match(/lg-podium-prize--coin/g) || []).length, 3);
  [1, 2, 3].forEach(rank => {
    const prize = g.json(`getTierRankReward('bronze', ${rank})`);
    assert.ok(podium.innerHTML.includes(`+${fa(prize.coins)}`), `podium shows Rank #${rank} coins`);
    assert.ok(podium.innerHTML.includes(`+${fa(prize.diamonds)}`), `podium shows Rank #${rank} diamonds`);
  });
  assert.ok(podium.innerHTML.includes('+۳۰۰') && podium.innerHTML.includes('+۲۲۵') && podium.innerHTML.includes('+۱۸۰'),
    'bronze podium is visibly tiered (300 / 225 / 180)');

  const list = g.elements.get('leagueList');
  assert.ok(!/lg-podium-card/.test(list.innerHTML), 'podium stays out of the scrollable list');
  assert.equal((list.innerHTML.match(/class="lg-row/g) || []).length, 12);
  assert.equal((list.innerHTML.match(/lg-row is-me/g) || []).length, 0, 'the #1 player has no list row (they are on the podium)');
});

test('the sticky dock renders rank/score/progress and its CTA closes the modal into gameplay', () => {
  const g = game();
  g.run('royalOpenLeaderboard()');
  const modal = g.elements.get('leaderboardModal');
  assert.equal(modal.classList.contains('is-open'), true);

  const dock = g.elements.get('leagueDockSummary');
  assert.match(dock.innerHTML, /رتبه‌ی [۰-۹]+/);
  assert.match(dock.innerHTML, /lg-dock-score/);
  assert.match(dock.innerHTML, /lg-dock-progress/);
  assert.match(dock.innerHTML, /width:\d+%/);
  assert.match(dock.innerHTML, /شما/);
  // Player starts at 0 points (far from the zone): the dock targets the next
  // rival but still carries the compact promotion-cutoff chip.
  assert.match(dock.innerHTML, /lg-dock-cutoff/);
  assert.match(dock.innerHTML, /🎯 فقط [۰-۹]+ امتیاز تا سبقت از/);

  const btn = g.elements.get('leaguePlayBtn');
  assert.equal(btn.listeners.click.length, 1, 'play CTA is bound once');
  btn.listeners.click[0]();

  assert.equal(modal.classList.contains('is-open'), false, 'CTA closes the league modal');
  assert.equal(g.run('activeScreen'), 'game', 'CTA lands on the gameplay screen');
});

test('the settlement overlay appears once a week has been settled and pays on click', () => {
  const g = game();
  seedPastWeek(g, { tier: 'bronze', points: 100000 });
  const btn = g.register('leagueClaimBtn');   // the overlay renders it into the card
  g.run('leaguePaint()');

  const settle = g.elements.get('leagueSettle');
  assert.equal(settle.hidden, false);
  assert.match(settle.innerHTML, /پایان هفته‌ی لیگ/);
  assert.match(settle.innerHTML, /دریافت جایزه و شروع هفته/);
  assert.match(settle.innerHTML, /رتبه‌ی نهایی/);

  const coinsBefore = g.json('state.coins');
  const expected = g.json("getTierRankReward('bronze', 1)");
  assert.equal(btn.listeners.click.length, 1, 'the claim button is bound');
  btn.listeners.click[0]();

  assert.equal(g.json('state.coins'), coinsBefore + expected.coins);
  assert.equal(g.elements.get('leagueSettle').hidden, true);
  assert.equal(g.run('leagueHasPendingSettlement()'), false);
});

test('the medallion shows a reward dot only while a settlement is unclaimed', () => {
  const g = game();
  g.run('leagueSyncMedallion(leagueLoadStore())');
  const btn = g.elements.get('leaderboardMedallionBtn');
  assert.equal(btn.classList.contains('has-league-reward'), false);

  seedPastWeek(g, { tier: 'bronze', points: 100000 });
  g.run('leagueEnsureWeek(new Date())');
  g.run('leagueSyncMedallion(leagueLoadStore())');
  assert.equal(btn.classList.contains('has-league-reward'), true);
  assert.equal(btn.classList.contains('lg-tier-silver'), true);

  g.run('leagueClaimSettlement()');
  g.run('leagueSyncMedallion(leagueLoadStore())');
  assert.equal(btn.classList.contains('has-league-reward'), false);
});

test('the «رتبه‌بندی» medallion opens the league through the existing entry point', () => {
  const g = game();
  g.run('royalOpenLeaderboard()');
  const modal = g.elements.get('leaderboardModal');
  assert.equal(modal.classList.contains('is-open'), true);
  assert.equal(g.elements.get('leagueName').textContent, 'لیگ برنزی');
});

/* ── Tiered podium rewards (single source of truth) ───────────────────────── */

test('getTierRankReward strictly tiers every podium above its promotion base', () => {
  const g = game();
  const rows = g.json(`
    LEAGUE_TIERS.map((tier, tierIndex) => ({
      id: tier.id,
      base: leaguePrizeFor(tier.id, tier.crownTop ? 'crown' : 'promote'),
      safe: leaguePrizeFor(tier.id, 'safe'),
      r1: getTierRankReward(tier.id, 1),
      r2: getTierRankReward(tier.id, 2),
      r3: getTierRankReward(tier.id, 3),
      r5: getTierRankReward(tier.id, 5),
      byIndex: getTierRankReward(tierIndex, 1),
      exposed: CharkhLeague.getTierRankReward(tier.id, 1)
    }))
  `);
  rows.forEach(row => {
    assert.ok(row.r1.coins > row.r2.coins, `${row.id}: #1 coins > #2`);
    assert.ok(row.r2.coins > row.r3.coins, `${row.id}: #2 coins > #3`);
    assert.ok(row.r3.coins >= row.base.coins, `${row.id}: #3 coins >= promotion base`);
    assert.equal(row.r1.diamonds, row.base.diamonds + 2, `${row.id}: #1 gems = base + 2`);
    assert.equal(row.r2.diamonds, row.base.diamonds + 1, `${row.id}: #2 gems = base + 1`);
    assert.equal(row.r3.diamonds, row.base.diamonds, `${row.id}: #3 gems = base`);
    assert.ok(row.r1.diamonds > row.r2.diamonds && row.r2.diamonds >= row.r3.diamonds,
      `${row.id}: podium gems are tiered too`);
    assert.deepEqual(row.byIndex, row.r1, `${row.id}: tier-index lookup matches tier-id lookup`);
    assert.deepEqual(row.exposed, row.r1, `${row.id}: CharkhLeague exposes the same helper`);
    if (row.id === 'bronze' || row.id === 'silver') {
      assert.deepEqual(row.r5, row.base, `${row.id}: #5 keeps the exact base promotion prize`);
      assert.ok(row.r3.coins > row.r5.coins, `${row.id}: #3 beats the #5 promotion payout`);
    } else {
      assert.deepEqual(row.r5, row.safe, `${row.id}: #5 is outside the promotion zone and pays the safe prize`);
    }
  });
  assert.deepEqual(g.json("getTierRankReward('bronze', 1)"), { coins: 300, diamonds: 4 });
  assert.deepEqual(g.json("getTierRankReward('bronze', 2)"), { coins: 225, diamonds: 3 });
  assert.deepEqual(g.json("getTierRankReward('bronze', 3)"), { coins: 180, diamonds: 2 });
});

test('weekly settlement pays the exact tiered amount for Rank #1 vs #2 vs #3 vs #5', () => {
  const g = game();
  const rows = g.json(`
    LEAGUE_TIERS.flatMap(tier => [1, 2, 3, 5].map(rank => {
      const finals = leagueRivalFinals('2026-12-26', tier.id).map(r => r.final).sort((a, b) => b - a);
      const candidates = [finals[0] + 5000, ...finals,
        ...finals.map((v, i) => (i + 1 < finals.length ? Math.round((v + finals[i + 1]) / 2) : v - 500))];
      let points = null;
      for (const candidate of candidates) {
        const board = leagueComputeBoard({ weekKey: '2026-12-26', tier: tier.id, playerPoints: candidate, fraction: 1 });
        if (board.playerRank === rank) { points = candidate; break; }
      }
      const store = { tier: tier.id, weeklyPoints: points, settled: {} };
      const record = leagueSettle(store, '2026-12-26');
      return {
        tier: tier.id, rank, recordRank: record.rank,
        paid: { coins: record.coins, diamonds: record.diamonds },
        expected: getTierRankReward(tier.id, rank)
      };
    }))
  `);
  assert.equal(rows.length, 20);
  rows.forEach(row => {
    assert.equal(row.recordRank, row.rank, `${row.tier} settlement lands on Rank #${row.rank}`);
    assert.deepEqual(row.paid, row.expected, `${row.tier} Rank #${row.rank} settlement pays the displayed prize`);
  });
  const byTierRank = (tier, rank) => rows.find(r => r.tier === tier && r.rank === rank).paid;
  [...new Set(rows.map(r => r.tier))].forEach(tier => {
    assert.ok(byTierRank(tier, 1).coins > byTierRank(tier, 2).coins, `${tier}: settlement #1 > #2`);
    assert.ok(byTierRank(tier, 2).coins > byTierRank(tier, 3).coins, `${tier}: settlement #2 > #3`);
  });
  assert.deepEqual(byTierRank('bronze', 5), g.json("leaguePrizeFor('bronze', 'promote')"),
    'bronze #5 settlement still pays the exact base promotion prize');
});

/* ── ★ scoring legend + live league chips ─────────────────────────────────── */

test('the ★ scoring legend renders the dynamic 120 / 400 / 25 constants', () => {
  const g = game();
  g.run('leaguePaint()');
  const legend = g.elements.get('leagueScoringLegend');
  assert.ok(legend, 'legend element exists in the league modal');
  const expected = g.run(
    `'★ امتیاز لیگ: مرحله +' + toPersianNum(LEAGUE_POINTS_LEVEL) +
     ' • روزانه +' + toPersianNum(LEAGUE_POINTS_DAILY) +
     ' • واژه‌ی اضافی +' + toPersianNum(LEAGUE_POINTS_BONUS_WORD)`);
  assert.equal(g.run('leagueScoringLegendText()'), expected);
  assert.equal(legend.textContent, expected);
  ['۱۲۰', '۴۰۰', '۲۵'].forEach(digits =>
    assert.ok(legend.textContent.includes(digits), `legend shows ${digits}`));
});

test('campaign victory shows the +۱۲۰ league chip and practice victories hide it', () => {
  const g = game();
  const win = reward => `
    pendingVictoryAssistance = 0;
    pendingVictory = { level: 4, reward: ${reward}, vipBoost: false, isMilestone: false, solved: 2, total: 2, bonus: 0, score: 250 };
    openVictoryModal();`;
  const chip = g.elements.get('victoryLeagueChip');
  assert.ok(chip, 'victory league chip exists');

  g.run(win(16));
  assert.equal(chip.hidden, false);
  assert.equal(chip.classList.contains('hidden'), false);
  assert.equal(chip.textContent, '★ +۱۲۰ امتیاز لیگ');

  g.run(win(0));
  assert.equal(chip.hidden, true, 'zero-reward practice win hides the league chip');
  assert.equal(chip.classList.contains('hidden'), true);

  g.run('state.practiceLevel = 7;');
  g.run(win(16));
  assert.equal(chip.hidden, true, 'practice mode hides the league chip');

  g.run('state.practiceLevel = null;');
  g.run(win(16));
  assert.equal(chip.hidden, false);
  assert.equal(chip.textContent, '★ +۱۲۰ امتیاز لیگ');
});

test('daily 3/3 win shows the +۴۰۰ league chip only when the daily bonus is granted', () => {
  const g = game();
  g.run('leagueEnsureWeek(new Date());');
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 0);
  g.run(`
    dailyRuntime.active = true;
    dailyRuntime.finished = false;
    dailyRuntime.status = 'playing';
    dailyRuntime.dateKey = royalTodayKey();
    dailyRuntime.targetWords = ['ابر', 'باد', 'خاک'];
    dailyRuntime.foundTargets = ['ابر', 'باد', 'خاک'];
    state.foundTargets = new Set(['ابر', 'باد', 'خاک']);
    dailyRuntime.movesUsed = 5;
    dailyRuntime.moveLog = ['hit', 'hit', 'step', 'hit', 'hit'];
    dailyRuntime.firstMoveAt = Date.now();
    dailyRuntime.leaguePoints = 0;
    state.grid = [];
  `);
  g.run('goldenFinishDay(); goldenOpenResultModal();');
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 400);
  const chip = g.elements.get('dailyRecordLeagueChip');
  assert.ok(chip, 'daily league chip exists');
  assert.equal(chip.hidden, false);
  assert.equal(chip.textContent, '★ +۴۰۰ امتیاز لیگ');

  // The daily bonus is granted once per dateKey — a repeat call awards nothing.
  assert.equal(g.run('onLeagueDailyComplete(royalTodayKey())'), 0);
  assert.equal(g.json('leagueLoadStore().weeklyPoints'), 400);
  g.run('dailyRuntime.leaguePoints = 0; goldenOpenResultModal();');
  assert.equal(chip.hidden, true, 'no fresh daily award means no league chip');
  assert.equal(chip.classList.contains('hidden'), true);
});
