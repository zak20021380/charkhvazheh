// Milestone «دانستنی تاریخی» (تاریخِ لقمه‌ای) bank, selection logic, share text,
// and Victory modal integration tests.
// Run with: node --test tests/historical-facts.test.cjs
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HistoricalFacts = require('../js/historical-facts.js');
const { html, words, script, ROOT } = require('./load-game.cjs');

const victoryCss = fs.readFileSync(path.join(ROOT, 'css/victory.css'), 'utf8');

const EXPECTED_ERA_NAMES = [
  'دوران مادها',
  'دوران هخامنشی',
  'دوران اشکانیان',
  'دوران ساسانی',
  'دوران صفاریان',
  'دوران سامانیان',
  'دوران سلجوقیان',
  'دوران صفویه',
  'دوران افشاریه',
  'دوران زندیه'
];

// ── Lightweight DOM harness (same conventions as economy.test.cjs) ────────────
function game(opts = {}) {
  const elements = new Map();
  const timers = new Map();
  const storage = new Map();
  let now = 100000;
  let timerId = 0;
  let document;
  const paint = new Proxy({}, { get: () => () => {} });

  class Element {
    constructor(id = '', classes = '') {
      this.id = id;
      this.dataset = {};
      this.children = [];
      this.parentNode = null;
      this.style = { setProperty() {} };
      this.attributes = {};
      this.isConnected = true;
      this.textContent = '';
      this._html = '';
      this.hidden = false;
      this.disabled = false;
      this.listeners = {};
      this.queries = new Map();
      this._classes = new Set(String(classes || '').split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...items) => items.forEach(item => this._classes.add(item)),
        remove: (...items) => items.forEach(item => this._classes.delete(item)),
        contains: item => this._classes.has(item),
        toggle: (item, force) => {
          const on = force === undefined ? !this._classes.has(item) : Boolean(force);
          if (on) this._classes.add(item); else this._classes.delete(item);
          return on;
        }
      };
    }
    get className() { return Array.from(this._classes).join(' '); }
    set className(value) {
      this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
    }
    set innerHTML(value) { this._html = String(value); if (value === '') this.children = []; }
    get innerHTML() { return this._html; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 80, height: 40, bottom: 140, right: 180 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
    removeAttribute(name) { delete this.attributes[name]; }
    appendChild(child) { this.children.push(child); if (child) child.parentNode = this; return child; }
    removeChild(child) { this.children = this.children.filter(c => c !== child); return child; }
    remove() { this.isConnected = false; }
    focus() { document.activeElement = this; }
    select() {}
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    removeEventListener(type, callback) {
      this.listeners[type] = (this.listeners[type] || []).filter(cb => cb !== callback);
    }
    click() {
      if (this.disabled) return;
      for (const fn of (this.listeners.click || []).slice()) {
        fn({ target: this, stopPropagation() {}, preventDefault() {} });
      }
    }
    querySelector(selector) {
      if (!this.queries.has(selector)) this.queries.set(selector, new Element());
      return this.queries.get(selector);
    }
    querySelectorAll(selector) {
      const classes = String(selector || '').split('.').filter(Boolean);
      if (!classes.length) return [];
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (classes.every(cls => child.classList.contains(cls))) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  for (const match of html.matchAll(/<\w+[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const tagMatch = match[0].match(/^<(\w+)/);
    const el = new Element(match[1], match[0].match(/class="([^"]*)"/)?.[1]);
    el.tagName = tagMatch ? tagMatch[1].toUpperCase() : 'DIV';
    elements.set(match[1], el);
  }

  const body = new Element('body');
  body.tagName = 'BODY';
  document = {
    hidden: false,
    visibilityState: 'visible',
    activeElement: null,
    body,
    documentElement: new Element('html'),
    getElementById: id => elements.get(id) || null,
    createElement: tag => new Element('', tag),
    createDocumentFragment: () => new Element('fragment'),
    querySelector(selector) {
      return elements.get(String(selector).replace(/^#/, '')) || null;
    },
    querySelectorAll(selector) {
      if (selector.startsWith('.q-modal')) {
        return [...elements.values()].filter(e =>
          e.classList.contains('q-modal') && (!selector.includes('.is-open') || e.classList.contains('is-open')));
      }
      return [];
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const schedule = (callback, delay, repeat) => {
    const id = ++timerId;
    timers.set(id, { callback, delay, at: now + delay, repeat });
    return id;
  };

  const sandbox = {
    console,
    document,
    innerWidth: 360,
    innerHeight: 740,
    devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay || 0, false),
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay || 0, true),
    clearInterval: id => timers.delete(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
      clear: () => storage.clear()
    }
  };
  if (opts.navigator !== undefined) sandbox.navigator = opts.navigator;
  sandbox.window = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  const run = code => vm.runInContext(code, context);
  run(`state.soundOn = false; buildObjectiveSlots = () => {}; resizeCanvas = () => {};
    pulseStageClearCard = () => {}; fxConfetti = () => {}; scheduleVictoryFinale = () => {};
    SFX.victoryFanfare = () => {}; updateHUD = () => {};`);

  return {
    run,
    json: code => JSON.parse(JSON.stringify(run(code))),
    sandbox,
    elements,
    storage,
    body,
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let nextId = null;
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.at <= end && (!next || timer.at < next.at)) { next = timer; nextId = id; }
        }
        if (!next) break;
        now = next.at;
        if (next.repeat) next.at += next.delay; else timers.delete(nextId);
        next.callback();
      }
      now = end;
    }
  };
}

function openCampaignVictory(g, level, extra = {}) {
  const summary = Object.assign({
    level,
    reward: 18,
    vipBoost: false,
    isMilestone: level % 5 === 0,
    solved: 4,
    total: 4,
    bonus: 0,
    score: 120
  }, extra);
  g.run(`pendingVictoryAssistance = 0; pendingVictory = ${JSON.stringify(summary)}; openVictoryModal();`);
  return summary;
}

// ── 1. Data bank integrity ───────────────────────────────────────────────────

test('FACTS has exactly 10 eras with 4 non-empty, concise (75–125 char), unique Persian facts each (40 total)', () => {
  assert.equal(HistoricalFacts.FACTS.length, 10);
  assert.deepEqual(HistoricalFacts.ERA_NAMES, EXPECTED_ERA_NAMES);

  const all = [];
  HistoricalFacts.FACTS.forEach((list, eraIndex) => {
    assert.ok(Array.isArray(list), `era ${eraIndex} fact list is an array`);
    assert.equal(list.length, 4, `era ${eraIndex} (${EXPECTED_ERA_NAMES[eraIndex]}) has exactly 4 facts`);
    list.forEach((text, factIndex) => {
      assert.equal(typeof text, 'string', `era ${eraIndex} fact ${factIndex} is a string`);
      assert.equal(text.trim(), text, 'fact has no stray leading/trailing whitespace');
      assert.ok(text.length >= 75 && text.length <= 125, `fact length ${text.length} is in [75,125]: ${text}`);
      assert.match(text, /[\u0621-\u06D3]/, 'contains Persian script');
      assert.doesNotMatch(text, /[يك]/, 'uses pure Persian ی/ک (no Arabic ي/ك)');
      assert.doesNotMatch(text, /[0-9]/, 'uses Persian numerals only (no ASCII digits)');
      assert.doesNotMatch(text, /[\n\r]/, 'single-line fact without embedded line breaks');
      all.push(text);
    });
  });

  assert.equal(all.length, 40);
  assert.equal(new Set(all).size, 40, 'all 40 facts are unique with zero duplicates');
  assert.equal(HistoricalFacts.BANK.length, 40);
  assert.equal(new Set(HistoricalFacts.BANK.map(item => item.id)).size, 40, 'all 40 fact IDs are unique');
});

// ── 2. Milestone selection logic ─────────────────────────────────────────────

test('milestone helper returns era-matched facts on level % 5 === 0 (L5..L200) and null on non-milestones', () => {
  // Spot-check non-milestone levels explicitly named in brief plus every non-multiple of 5.
  for (const lv of [1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 16, 19, 21, 99, 101, 199]) {
    assert.equal(HistoricalFacts.getMilestoneFact(lv), null, `level ${lv} returns null`);
  }
  for (let lv = 1; lv <= 200; lv++) {
    const fact = HistoricalFacts.getMilestoneFact(lv);
    if (lv % 5 !== 0) {
      assert.equal(fact, null, `level ${lv} (non-milestone) returns null`);
    } else {
      assert.ok(fact && typeof fact === 'object', `level ${lv} returns a fact object`);
    }
  }

  // Invalid / out-of-range levels return null.
  for (const bad of [0, -5, 201, 205, 500, NaN, Infinity, null, undefined, 'abc', '', 5.5]) {
    assert.equal(HistoricalFacts.getMilestoneFact(bad), null, `invalid level ${String(bad)} returns null`);
  }

  // All 40 milestones map deterministically to era index 0..9 and fact index 0..3 with zero repeats.
  const seenIds = new Set();
  const seenTexts = new Set();
  for (let milestone = 1; milestone <= 40; milestone++) {
    const lv = milestone * 5;
    const fact = HistoricalFacts.getMilestoneFact(lv);
    const expectedEra = Math.floor((lv - 1) / 20);
    const localStage = ((lv - 1) % 20) + 1; // 5, 10, 15, 20
    const expectedIndex = (localStage - 5) / 5; // 0, 1, 2, 3

    assert.equal(fact.level, lv);
    assert.equal(fact.eraIndex, expectedEra, `level ${lv} era index`);
    assert.equal(fact.eraName, EXPECTED_ERA_NAMES[expectedEra], `level ${lv} era name`);
    assert.equal(fact.localStage, localStage);
    assert.equal(fact.factIndex, expectedIndex, `level ${lv} fact index 0/1/2/3`);
    assert.equal(fact.text, HistoricalFacts.FACTS[expectedEra][expectedIndex], `level ${lv} exact bank text`);
    assert.equal(fact.badge, `دانستنی ${EXPECTED_ERA_NAMES[expectedEra]}`);
    assert.equal(fact.shareText, HistoricalFacts.formatShareText(fact.text));

    assert.ok(!seenIds.has(fact.id), `fact id ${fact.id} never repeats across 200 levels`);
    assert.ok(!seenTexts.has(fact.text), 'fact text never repeats across 200 levels');
    seenIds.add(fact.id);
    seenTexts.add(fact.text);
  }
  assert.equal(seenIds.size, 40);
  assert.equal(seenTexts.size, 40);
});

test('each era boundary gets its own Persian era facts (Medes L5, Achaemenid L25, ..., Zand L185)', () => {
  const spotChecks = [
    [5, 0, 0],
    [10, 0, 1],
    [15, 0, 2],
    [20, 0, 3],
    [25, 1, 0],
    [45, 2, 0],
    [65, 3, 0],
    [85, 4, 0],
    [105, 5, 0],
    [125, 6, 0],
    [145, 7, 0],
    [165, 8, 0],
    [185, 9, 0],
    [200, 9, 3]
  ];
  for (const [lv, eraIndex, factIndex] of spotChecks) {
    const fact = HistoricalFacts.getMilestoneFact(lv);
    assert.equal(fact.eraIndex, eraIndex, `level ${lv} belongs to era index ${eraIndex}`);
    assert.equal(fact.factIndex, factIndex);
    assert.equal(fact.eraName, EXPECTED_ERA_NAMES[eraIndex]);
  }
});

test('era alignment matches live ERAS and chapterIndexOf from game script via tests/load-game.cjs', () => {
  assert.ok(script.includes('charkhvazheh_seen_facts_v1'), 'load-game.cjs script bundle includes historical-facts.js');
  const g = game();
  const result = g.json(`({
    eras: ERAS.map(e => e.era),
    names: HistoricalFacts.ERA_NAMES,
    mismatches: Array.from({ length: 200 }, (_, i) => i + 1)
      .filter(lv => HistoricalFacts.chapterIndexForLevel(lv) !== chapterIndexOf(lv))
  })`);

  assert.deepEqual(result.eras, EXPECTED_ERA_NAMES);
  assert.deepEqual(result.names, result.eras, 'HistoricalFacts.ERA_NAMES matches live ERAS order verbatim');
  assert.deepEqual(result.mismatches, [], 'chapterIndexForLevel matches chapterIndexOf for all 200 levels');
});

// ── 3. Share text formatter ──────────────────────────────────────────────────

test('formatShareText includes fact text and game brand cleanly in the viral snippet format', () => {
  for (const item of HistoricalFacts.BANK) {
    const expected = `📜 می‌دونستی؟ ${item.text}\n👑 کشف‌شده در بازی چرخ‌واژه`;
    assert.equal(HistoricalFacts.formatShareText(item.text), expected);
    assert.equal(HistoricalFacts.formatShareText({ text: item.text }), expected);
    const lines = HistoricalFacts.formatShareText(item.text).split('\n');
    assert.equal(lines.length, 2, 'share snippet is exactly 2 lines');
    assert.ok(lines[0].includes(item.text), 'line 1 contains the fact text');
    assert.ok(lines[1].includes('چرخ‌واژه'), 'line 2 contains the game brand');
  }
  assert.equal(HistoricalFacts.formatShareText(''), '');
  assert.equal(HistoricalFacts.formatShareText(null), '');
});

// ── 4. Markup, script & CSS wiring + untouched victory structure ─────────────

test('index.html has hidden-by-default card inside #victoryModal before CTA and loads module before ui-input.js', () => {
  const modalStart = html.indexOf('id="victoryModal"');
  const nextBtnIdx = html.indexOf('id="nextLevelBtn"', modalStart);
  const cardIdx = html.indexOf('id="historicalFactCard"', modalStart);
  assert.ok(modalStart > 0 && cardIdx > modalStart && cardIdx < nextBtnIdx, 'card sits inside victory card before CTA');

  const cardTag = html.slice(html.lastIndexOf('<aside', cardIdx), html.indexOf('>', cardIdx) + 1);
  assert.match(cardTag, /class="[^"]*\bhidden\b[^"]*"/);
  assert.match(cardTag, /\bhidden\b/);

  // Classic victory hierarchy order remains unchanged.
  const order = ['victoryEyebrow', 'victoryRankBadge', 'victoryTitle', 'victoryPraise', 'milestoneChestRow', 'sumTargets', 'sumScore', 'nextLevelBtn']
    .map(id => html.indexOf(`id="${id}"`, modalStart));
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], 'classic victory element order preserved');

  const hfScript = html.indexOf('src="js/historical-facts.js"');
  const uiScript = html.indexOf('src="js/ui-input.js"');
  assert.ok(hfScript > 0 && hfScript < uiScript, 'historical-facts.js loads before ui-input.js');
  assert.ok(/<script\b[^>]*\bsrc\s*=\s*["']js\/historical-facts\.js["']/.test(html));

  // Styles are scoped under #victoryModal with hard hidden guard.
  assert.ok(victoryCss.includes('#victoryModal .historical-fact-card'));
  assert.match(victoryCss, /\.historical-fact-card\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
});

// ── 5. Game DOM behavior: show on milestones, hide on non-milestones & daily ──

test('openVictoryModal shows the era-matched fact card on milestones and keeps classic victory copy intact', () => {
  const g = game();
  openCampaignVictory(g, 5);

  const card = g.elements.get('historicalFactCard');
  assert.equal(card.hidden, false, 'card hidden property false on milestone');
  assert.equal(card.classList.contains('hidden'), false, 'card hidden class removed on milestone');
  assert.equal(g.elements.get('victoryModal').classList.contains('has-fact-card'), true);

  const expected = HistoricalFacts.getMilestoneFact(5);
  assert.equal(g.elements.get('historicalFactEra').textContent, 'دانستنی دوران مادها');
  assert.equal(g.elements.get('historicalFactText').textContent, expected.text);
  assert.equal(g.elements.get('victoryEyebrow').textContent, 'مرحله ۵');
  assert.equal(g.elements.get('victoryModal').dataset.category, 'milestone');

  // Milestone chest reward and stats still render verbatim as before.
  const chestRow = g.elements.get('milestoneChestRow');
  assert.equal(chestRow.classList.contains('hidden'), false);
  assert.equal(chestRow.querySelector('span:last-child').textContent, '+۵۰ سکه');
  assert.equal(g.elements.get('sumTargets').textContent, '۴ / ۴');

  // Praise comes verbatim from VictoryCopy handcrafted milestone pool (zero regression).
  const title = g.elements.get('victoryTitle').textContent;
  const sub = g.elements.get('victoryPraise').textContent;
  assert.ok(g.run('VictoryCopy.MILESTONE_POOL.some(e => e.title === ' + JSON.stringify(title) + ' && e.sub === ' + JSON.stringify(sub) + ')'));

  // Seen fact IDs tracked in their own tiny localStorage key, never bloating save state.
  const seenRaw = g.storage.get(HistoricalFacts.SEEN_STORAGE_KEY);
  assert.ok(seenRaw && JSON.parse(seenRaw).includes(expected.id));
});

test('openVictoryModal hides the card on non-milestone levels (L4, L6, L7) and Daily Challenge victories', () => {
  const g = game();
  const card = g.elements.get('historicalFactCard');
  const modal = g.elements.get('victoryModal');

  openCampaignVictory(g, 4, { isMilestone: false });
  assert.equal(card.hidden, true);
  assert.equal(card.classList.contains('hidden'), true);
  assert.equal(modal.classList.contains('has-fact-card'), false);
  assert.equal(g.elements.get('victoryEyebrow').textContent, 'مرحله ۴');
  assert.equal(g.elements.get('victoryModal').dataset.category, 'general');
  assert.equal(chestRowHidden(g), true, 'milestone chest row also hidden on L4 as before');

  // Transition milestone → non-milestone → milestone in one session updates cleanly.
  openCampaignVictory(g, 5);
  assert.equal(card.classList.contains('hidden'), false);
  openCampaignVictory(g, 6, { isMilestone: false });
  assert.equal(card.classList.contains('hidden'), true);
  assert.equal(card.hidden, true);
  assert.equal(modal.classList.contains('has-fact-card'), false);

  // Even with a manual isMilestone flag on a non-multiple-of-5 level, rule stays level % 5 === 0.
  openCampaignVictory(g, 7, { isMilestone: true });
  assert.equal(card.classList.contains('hidden'), true);

  // Daily helpers never return a card fact.
  assert.equal(g.run('getVictoryHistoricalFact({ level: 5, isDaily: true })'), null);
  g.run('isDailyMode = () => true;');
  assert.equal(g.run('getVictoryHistoricalFact({ level: 5 })'), null);

  // Daily mode normal flow routes to handleDailyVictory (campaign modal not opened).
  const dailyG = game();
  dailyG.run('handleDailyVictory = () => true;');
  openCampaignVictory(dailyG, 5);
  assert.equal(dailyG.elements.get('victoryModal').classList.contains('is-open'), false);
  assert.equal(dailyG.elements.get('historicalFactCard').classList.contains('hidden'), true);
});

function chestRowHidden(g) {
  return g.elements.get('milestoneChestRow').classList.contains('hidden');
}

test('era alignment in real Victory modal across all 10 eras (25, 45, ..., 185, 200)', () => {
  const g = game();
  const card = g.elements.get('historicalFactCard');
  for (const lv of [5, 20, 25, 45, 65, 85, 105, 125, 145, 165, 185, 200]) {
    openCampaignVictory(g, lv);
    const expected = HistoricalFacts.getMilestoneFact(lv);
    assert.equal(card.hidden, false, `level ${lv} visible`);
    assert.equal(g.elements.get('historicalFactText').textContent, expected.text, `level ${lv} text`);
    assert.equal(g.elements.get('historicalFactEra').textContent, `دانستنی ${expected.eraName}`, `level ${lv} era pill`);
  }
});

// ── 6. 1-Tap Share / Copy + feedback badge ───────────────────────────────────

test('shareHistoricalFact uses navigator.share when available with the viral snippet', async () => {
  const shared = [];
  const copied = [];
  const nav = {
    share: payload => { shared.push(payload); return Promise.resolve(); },
    clipboard: { writeText: text => { copied.push(text); return Promise.resolve(); } }
  };
  const g = game({ navigator: nav });
  openCampaignVictory(g, 25);
  const result = await g.run('shareHistoricalFact()');

  assert.equal(result, 'shared');
  assert.equal(shared.length, 1, 'navigator.share called once');
  assert.equal(copied.length, 0, 'clipboard fallback not used when share succeeds');
  assert.ok(shared[0].text.includes(HistoricalFacts.getMilestoneFact(25).text));
  assert.ok(shared[0].text.includes('چرخ‌واژه'));
  assert.equal(shared[0].text, HistoricalFacts.formatShareText(HistoricalFacts.getMilestoneFact(25).text));
});

test('share button click falls back to clipboard and shows transient «کپی شد!» feedback badge', async () => {
  const copied = [];
  const nav = { clipboard: { writeText: text => { copied.push(text); return Promise.resolve(); } } };
  const g = game({ navigator: nav });
  openCampaignVictory(g, 20);

  const btn = g.elements.get('historicalFactShareBtn');
  g.run('bindHistoricalFactEvents(); bindHistoricalFactEvents();');
  assert.equal((btn.listeners.click || []).length, 1, 'idempotent event binding (no double click handlers)');

  const badge = g.elements.get('historicalFactCopiedBadge');
  const label = g.elements.get('historicalFactShareLabel');
  assert.ok(html.includes('id="historicalFactCopiedBadge"') && html.includes('کپی شد!'), 'badge carries «کپی شد!» copy');
  assert.equal(badge.classList.contains('is-visible'), false);
  assert.equal(label.textContent, 'ارسال');

  btn.click();
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setImmediate(resolve));

  const expectedText = HistoricalFacts.formatShareText(HistoricalFacts.getMilestoneFact(20).text);
  assert.deepEqual(copied, [expectedText]);
  assert.equal(badge.classList.contains('is-visible'), true, 'copied badge appears');
  assert.equal(label.textContent, 'ارسال', 'button label stays «ارسال» so button width never jitters');

  // Auto-hides cleanly after the feedback duration without shifting layout.
  g.tick(1900);
  assert.equal(badge.classList.contains('is-visible'), false, 'copied badge hides after timeout');
  assert.equal(label.textContent, 'ارسال');
});

test('share abort by user does not write to clipboard, but technical share failure falls back to copy', async () => {
  const copied = [];
  const nav = {
    share: () => Promise.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })),
    clipboard: { writeText: text => { copied.push(text); return Promise.resolve(); } }
  };
  const gAbort = game({ navigator: nav });
  openCampaignVictory(gAbort, 5);
  const abortResult = await gAbort.run('shareHistoricalFact()');
  assert.equal(abortResult, null);
  assert.deepEqual(copied, [], 'AbortError never forces clipboard write');
  assert.equal(gAbort.elements.get('historicalFactCopiedBadge').classList.contains('is-visible'), false);

  const failNav = {
    share: () => Promise.reject(new Error('share target failed')),
    clipboard: { writeText: text => { copied.push(text); return Promise.resolve(); } }
  };
  const gFail = game({ navigator: failNav });
  openCampaignVictory(gFail, 5);
  const fallbackResult = await gFail.run('shareHistoricalFact()');
  assert.equal(fallbackResult, 'copied');
  assert.equal(copied.length, 1, 'technical failure falls back to clipboard');
  assert.equal(gFail.elements.get('historicalFactCopiedBadge').classList.contains('is-visible'), true);
});

test('shareHistoricalFact does nothing when the card is hidden on non-milestone levels', async () => {
  const shared = [];
  const copied = [];
  const nav = {
    share: p => { shared.push(p); return Promise.resolve(); },
    clipboard: { writeText: t => { copied.push(t); return Promise.resolve(); } }
  };
  const g = game({ navigator: nav });
  openCampaignVictory(g, 4);
  const result = await g.run('shareHistoricalFact()');
  assert.equal(result, null);
  assert.equal(shared.length, 0);
  assert.equal(copied.length, 0);
});

test('startNextLevel hides the fact card and resets copied feedback cleanly', () => {
  const g = game();
  openCampaignVictory(g, 10);
  g.run(`document.getElementById('historicalFactCopiedBadge').classList.add('is-visible');
    document.getElementById('historicalFactShareLabel').textContent = 'کپی شد!';`);
  g.run('startNextLevel()');
  assert.equal(g.elements.get('historicalFactCard').classList.contains('hidden'), true);
  assert.equal(g.elements.get('victoryModal').classList.contains('has-fact-card'), false);
  assert.equal(g.elements.get('historicalFactCopiedBadge').classList.contains('is-visible'), false);
  assert.equal(g.elements.get('historicalFactShareLabel').textContent, 'ارسال');
});
