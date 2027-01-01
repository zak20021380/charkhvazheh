// Word Reels (ریلز واژه) — content bank, infinite generator, anti-repeat deck,
// balanced coin economy + daily cap, 4-tab bottom dock, leave-stage shortcut and
// full-screen #screenReels lifecycle tests.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { html, words, script, ROOT } = require('./load-game.cjs');
const {
  REELS_EMOJI_PUZZLES,
  REELS_ODD_CATEGORIES,
  REELS_PROVERBS
} = require('../js/reels-data.js');
const WordReels = require('../js/word-reels.js');
const HistoricalFacts = require('../js/historical-facts.js');

// Load words.js globals (TARGET_TIERS / TARGET_WORDS) + daily riddles into globalThis
// so headless engine instances read the exact same pools as the browser.
(function loadDictionaryGlobals() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(words, ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'daily-riddles.js'), 'utf8'), ctx);
  globalThis.TARGET_TIERS = ctx.TARGET_TIERS;
  globalThis.TARGET_WORDS = ctx.TARGET_WORDS;
  globalThis.CharkhDailyRiddles = ctx.CharkhDailyRiddles;
  globalThis.HistoricalFacts = HistoricalFacts;
})();

function makeStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(String(key), String(value)); },
    removeItem: key => { map.delete(String(key)); }
  };
}

const norm = s => String(s == null ? '' : s).trim().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, '');
const normLetter = ch => norm(ch).replace(/آ/g, 'ا');

function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── 1. Content bank invariants ─────────────────────────────────────────────

test('REELS_EMOJI_PUZZLES has >=120 clean, unique entries with distinct 3-distractor options', () => {
  assert.ok(Array.isArray(REELS_EMOJI_PUZZLES));
  assert.ok(REELS_EMOJI_PUZZLES.length >= 120, `expected >=120, got ${REELS_EMOJI_PUZZLES.length}`);

  const ids = new Set();
  const answers = new Set();
  for (const entry of REELS_EMOJI_PUZZLES) {
    assert.equal(typeof entry.id, 'string');
    assert.ok(entry.id.length > 0);
    assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`);
    ids.add(entry.id);

    assert.equal(typeof entry.emojis, 'string');
    assert.match(entry.emojis, /\p{Extended_Pictographic}/u);

    assert.equal(typeof entry.answer, 'string');
    assert.ok(entry.answer.trim().length >= 2);
    assert.match(entry.answer, /^[\u0621-\u06CC\s\u200c]+$/u, `Persian answer: ${entry.answer}`);
    assert.ok(!answers.has(norm(entry.answer)), `repeated answer ${entry.answer}`);
    answers.add(norm(entry.answer));

    assert.ok(Array.isArray(entry.distractors) && entry.distractors.length === 3);
    for (const d of entry.distractors) {
      assert.equal(typeof d, 'string');
      assert.ok(d.trim().length > 0);
      assert.match(d, /^[\u0621-\u06CC\s\u200c]+$/u, `Persian distractor: ${d}`);
    }
    assert.equal(new Set(entry.distractors.map(norm)).size, 3, `distinct distractors for ${entry.id}`);
    assert.ok(!entry.distractors.some(d => norm(d) === norm(entry.answer)), `answer not in distractors for ${entry.id}`);
    if (entry.hint != null) assert.equal(typeof entry.hint, 'string');
  }
});

test('REELS_ODD_CATEGORIES has >=12 categories x >=12 concrete words with disjoint membership', () => {
  assert.ok(REELS_ODD_CATEGORIES && typeof REELS_ODD_CATEGORIES === 'object');
  const entries = Object.entries(REELS_ODD_CATEGORIES);
  assert.ok(entries.length >= 12, `expected >=12 categories, got ${entries.length}`);

  const required = ['میوه‌ها', 'حیوانات', 'شهرهای ایران', 'پوشاک', 'وسایل خانه', 'طبیعت', 'رنگ‌ها', 'اعضای بدن', 'غذاها', 'ورزش‌ها', 'مدرسه و کتاب', 'آسمان و فضا'];
  for (const name of required) assert.ok(Array.isArray(REELS_ODD_CATEGORIES[name]), `missing category ${name}`);

  const seenWords = new Map();
  for (const [category, wordsList] of entries) {
    assert.ok(Array.isArray(wordsList) && wordsList.length >= 12, `${category} has >=12 words`);
    assert.equal(new Set(wordsList).size, wordsList.length, `no duplicates inside ${category}`);
    for (const w of wordsList) {
      assert.equal(typeof w, 'string');
      assert.ok(w.trim().length >= 2);
      assert.ok(!seenWords.has(w), `ambiguous cross-category overlap: «${w}» in ${seenWords.get(w)} and ${category}`);
      seenWords.set(w, category);
    }
  }
});

test('REELS_PROVERBS has >=40 classic entries with ____ blanks and plausible distinct distractors', () => {
  assert.ok(Array.isArray(REELS_PROVERBS) && REELS_PROVERBS.length >= 40);
  const ids = new Set();
  const answers = new Set();
  for (const p of REELS_PROVERBS) {
    assert.ok(typeof p.id === 'string' && p.id && !ids.has(p.id));
    ids.add(p.id);
    assert.equal(typeof p.prompt, 'string');
    assert.ok(p.prompt.includes('____'), `blank present in ${p.id}`);
    assert.equal(p.prompt.indexOf('____'), p.prompt.lastIndexOf('____'), `single blank in ${p.id}`);
    assert.ok(typeof p.answer === 'string' && p.answer.trim().length > 0);
    assert.ok(!answers.has(norm(p.answer)), `distinct proverb answer ${p.answer}`);
    answers.add(norm(p.answer));
    assert.ok(Array.isArray(p.distractors) && p.distractors.length >= 2 && p.distractors.length <= 3);
    assert.ok(!p.distractors.some(d => norm(d) === norm(p.answer)));
    assert.equal(new Set(p.distractors.map(norm)).size, p.distractors.length);
  }
});

// ── 2. Generator types, smart interleaver and chest cadence ─────────────────

test('all 6 card types generate valid cards with 4 unique options (answer included)', () => {
  const engine = WordReels.createEngine({ storage: makeStorage(), random: makeRng(12345) });

  for (const type of WordReels.CARD_TYPES) {
    const batch = engine.generateBatch(16, type);
    assert.equal(batch.length, 16);
    for (const card of batch) {
      assert.equal(card.type, type);
      assert.ok(typeof card.title === 'string' && card.title.length > 0);

      if (type === 'chest') {
        assert.equal(card.reward, WordReels.CHEST_REWARD);
        assert.equal(card.reward, 10);
        continue;
      }

      assert.equal(card.options.length, 4, `${type} has 4 options`);
      assert.equal(new Set(card.options).size, 4, `${type} options unique`);
      assert.ok(card.options.includes(card.answer), `${type} answer in options`);
      assert.ok(!card.distractors.includes(card.answer));

      if (type === 'emoji') {
        assert.ok(REELS_EMOJI_PUZZLES.some(p => p.id === card.curatedId && p.answer === card.answer));
      } else if (type === 'missing') {
        assert.ok(card.word.length >= 3 && card.word.length <= 5);
        assert.ok(globalThis.TARGET_TIERS[card.word.length][1].includes(card.word), 'Tier-1 familiar pool word');
        assert.ok(card.masked.includes('_'), 'masked prompt shows _');
        assert.equal(card.word[card.hideIndex], card.answer, 'answer is the hidden letter');
        assert.equal(new Set(card.options.map(normLetter)).size, 4, 'letters distinct after Persian normalization');
      } else if (type === 'rhyme') {
        assert.notEqual(card.baseWord, card.answer);
        assert.equal(card.baseWord.length, card.answer.length);
        assert.equal(card.baseWord.slice(-2), card.answer.slice(-2), 'rhyme shares 2-letter ending');
        for (const d of card.distractors) {
          assert.equal(d.length, card.baseWord.length, 'same-length rhyme distractor');
          assert.notEqual(d.slice(-2), card.baseWord.slice(-2), 'non-rhyming distractor');
        }
      } else if (type === 'odd') {
        const groupA = REELS_ODD_CATEGORIES[card.categoryName];
        const groupB = REELS_ODD_CATEGORIES[card.intruderCategory];
        assert.ok(Array.isArray(groupA) && Array.isArray(groupB));
        assert.notEqual(card.categoryName, card.intruderCategory);
        assert.equal(card.trio.length, 3);
        for (const w of card.trio) assert.ok(groupA.includes(w));
        assert.ok(groupB.includes(card.intruder));
        assert.equal(card.answer, card.intruder);
      } else if (type === 'proverb_or_fact') {
        if (card.subtype === 'proverb') {
          assert.ok(REELS_PROVERBS.some(p => p.id === card.curatedId && p.prompt === card.prompt));
          assert.ok(card.prompt.includes('____'));
        } else {
          assert.ok(card.subtype === 'riddle' || card.subtype === 'fact');
          assert.ok(card.prompt.length >= 8);
        }
      }
    }
  }
});

test('smart interleaver never places identical types back-to-back and inserts chest every 8–10 cards', () => {
  for (const seed of [1, 7, 42, 999, 2027]) {
    const engine = WordReels.createEngine({ storage: makeStorage(), random: makeRng(seed) });
    const stream = engine.generateBatch(300);
    assert.equal(stream.length, 300);

    for (let i = 1; i < stream.length; i++) {
      assert.notEqual(stream[i].type, stream[i - 1].type, `seed ${seed}: repeat at ${i}`);
    }

    const positions = stream.map((c, i) => (c.type === 'chest' ? i + 1 : null)).filter(Boolean);
    assert.ok(positions.length >= 20, 'plenty of reward stops');
    assert.ok(positions[0] >= 8 && positions[0] <= 10, `first chest at ${positions[0]} (within 8–10)`);
    for (let i = 1; i < positions.length; i++) {
      const gap = positions[i] - positions[i - 1];
      assert.ok(gap >= 8 && gap <= 10, `chest position gap ${gap} outside 8–10`);
    }
  }
});

test('proverb_or_fact alternates curated proverbs with read-only riddle/fact adaptations and has safe fallback', () => {
  const storage = makeStorage();
  const engine = WordReels.createEngine({ storage, random: makeRng(77) });
  const beforeFactsSeen = storage.getItem('charkhvazheh_seen_facts_v1');
  const pf = engine.generateBatch(24, 'proverb_or_fact');
  for (let i = 1; i < pf.length; i++) {
    assert.notEqual(pf[i].subtype === 'proverb', pf[i - 1].subtype === 'proverb', `alternates at ${i}`);
  }
  assert.ok(pf.some(c => c.subtype === 'proverb'));
  assert.ok(pf.some(c => c.subtype === 'riddle'));
  assert.ok(pf.some(c => c.subtype === 'fact'));
  assert.equal(storage.getItem('charkhvazheh_seen_facts_v1'), beforeFactsSeen, 'never mutates HistoricalFacts seen store');

  // Safe fallback when external globals are absent
  const savedRiddles = globalThis.CharkhDailyRiddles;
  const savedHF = globalThis.HistoricalFacts;
  try {
    globalThis.CharkhDailyRiddles = undefined;
    globalThis.HistoricalFacts = undefined;
    const fbEngine = WordReels.createEngine({ storage: makeStorage(), random: makeRng(5) });
    const fallbackCards = fbEngine.generateBatch(12, 'proverb_or_fact');
    assert.equal(fallbackCards.length, 12);
    for (const c of fallbackCards) {
      assert.equal(c.options.length, 4);
      assert.ok(c.options.includes(c.answer));
    }
  } finally {
    globalThis.CharkhDailyRiddles = savedRiddles;
    globalThis.HistoricalFacts = savedHF;
  }
});

// ── 3. Persistent anti-repetition deck ──────────────────────────────────────

test('curated anti-repetition persists 0 duplicate emoji IDs across a full pass (incl. reload), then reshuffles', () => {
  const storage = makeStorage();
  const total = REELS_EMOJI_PUZZLES.length;
  const firstHalf = 87;

  const e1 = WordReels.createEngine({ storage, random: makeRng(11) });
  const passPart1 = e1.generateBatch(firstHalf, 'emoji');

  // Simulate page reload / brand-new engine sharing the same localStorage
  const e2 = WordReels.createEngine({ storage, random: makeRng(99) });
  const passPart2 = e2.generateBatch(total - firstHalf, 'emoji');

  const fullPassIds = passPart1.concat(passPart2).map(c => c.curatedId);
  assert.equal(fullPassIds.length, total);
  assert.equal(new Set(fullPassIds).size, total, '0 duplicate curated emoji IDs across a full pass');
  assert.deepEqual([...new Set(fullPassIds)].sort(), REELS_EMOJI_PUZZLES.map(p => p.id).sort());

  const persisted = JSON.parse(storage.getItem(WordReels.STORAGE_KEY));
  assert.equal(persisted.seenEmojiIds.length, total, 'all seen IDs persisted under charkhvazheh_reels_v1');

  // Next pass automatically resets/reshuffles with no duplicates inside itself
  const secondPass = e2.generateBatch(total, 'emoji').map(c => c.curatedId);
  assert.equal(secondPass.length, total);
  assert.equal(new Set(secondPass).size, total, 'reshuffled pass also has 0 duplicates');
});

test('proverbs do not repeat within a full deck pass; ring buffer stays bounded and visited flag persists', () => {
  const storage = makeStorage();
  const engine = WordReels.createEngine({ storage, random: makeRng(31) });

  const proverbIds = [];
  for (let i = 0; i < 300 && proverbIds.length < REELS_PROVERBS.length; i++) {
    const c = engine.createCardOfType('proverb_or_fact');
    if (c.subtype === 'proverb') proverbIds.push(c.curatedId);
  }
  assert.equal(proverbIds.length, REELS_PROVERBS.length);
  assert.equal(new Set(proverbIds).size, REELS_PROVERBS.length, '0 duplicate proverbs before reshuffle');

  // Heavy dynamic generation keeps ring buffer bounded
  for (let i = 0; i < 900; i++) engine.createCardOfType('missing');
  engine.saveState();
  const saved = JSON.parse(storage.getItem(WordReels.STORAGE_KEY));
  assert.ok(saved.recentDynamic.length <= 260, `ring buffer bounded, got ${saved.recentDynamic.length}`);
  assert.ok(saved.recentDynamic.length >= 100);

  assert.equal(engine.isVisited(), false);
  engine.markVisited();
  const reloaded = WordReels.createEngine({ storage });
  assert.equal(reloaded.isVisited(), true, 'visitedReels survives reload');
});

// ── 4. Balanced economy, streak, daily cap and SFX mute ─────────────────────

test('correct grants +2 real coins and increments streak; chest grants +10; wrong deducts 0 and resets streak', () => {
  const store = makeStorage();
  const gameState = { coins: 200, soundOn: true };
  const sfxEvents = [];
  const engine = WordReels.createEngine({ storage: store, state: gameState, random: makeRng(8), sfx: (kind) => sfxEvents.push(kind) });

  const card = engine.createCardOfType('emoji');
  const r1 = engine.answer(card, card.answer);
  assert.equal(r1.ok, true);
  assert.equal(r1.correct, true);
  assert.equal(r1.granted, 2);
  assert.equal(gameState.coins, 202);
  assert.equal(r1.streak, 1);
  assert.ok(sfxEvents.includes('win'));

  // Idempotent against double taps
  const rAgain = engine.answer(card, card.answer);
  assert.equal(rAgain.ok, false);
  assert.equal(rAgain.alreadyAnswered, true);
  assert.equal(gameState.coins, 202);

  const c2 = engine.createCardOfType('rhyme');
  engine.answer(c2, c2.answer);
  assert.equal(engine.getStreak(), 2);

  const chest = engine.createCardOfType('chest');
  const cr = engine.answer(chest, 'chest');
  assert.equal(cr.correct, true);
  assert.equal(cr.reward, 10);
  assert.equal(cr.granted, 10);
  assert.equal(gameState.coins, 214);
  assert.equal(cr.streak, 2, 'chest keeps streak intact');

  // Wrong answer: zero penalty, resets streak to 0, keeps bestStreak
  const wrongCard = engine.createCardOfType('missing');
  const wrongChoice = wrongCard.options.find(o => o !== wrongCard.answer);
  const wr = engine.answer(wrongCard, wrongChoice);
  assert.equal(wr.correct, false);
  assert.equal(wr.granted, 0);
  assert.equal(gameState.coins, 214);
  assert.equal(wr.streak, 0);
  assert.equal(wr.bestStreak, 2);
  assert.ok(sfxEvents.includes('wrong'));

  // Even at zero balance, wrong answers never make coins negative
  gameState.coins = 0;
  const wrong2 = engine.createCardOfType('odd');
  engine.answer(wrong2, '__never_an_answer__');
  assert.equal(gameState.coins, 0);

  // Global SFX mute toggle suppresses SFX callbacks without blocking play
  gameState.soundOn = false;
  const beforeEvents = sfxEvents.length;
  const mutedCard = engine.createCardOfType('emoji');
  const mr = engine.answer(mutedCard, mutedCard.answer);
  assert.equal(mr.correct, true);
  assert.equal(sfxEvents.length, beforeEvents, 'muted SFX never plays');
});

test('daily 120-coin cap caps +2 and chest +10 rewards by local dateKey, allows infinite play/streak, and resets next day', () => {
  const storage = makeStorage();
  let clock = new Date(2027, 4, 10, 9, 0, 0).getTime();
  const gameState = { coins: 100, soundOn: false };
  const engine = WordReels.createEngine({ storage, state: gameState, now: () => clock, random: makeRng(17), sfx: () => {} });

  // 60 correct cards * 2 = 120 coins -> exact cap
  for (let i = 0; i < 60; i++) {
    const c = engine.createCardOfType('emoji');
    const r = engine.answer(c, c.answer);
    assert.equal(r.granted, 2, `reward ${i} under cap`);
  }
  assert.equal(engine.getDailyInfo().earned, 120);
  assert.equal(engine.getDailyInfo().remaining, 0);
  assert.equal(engine.getDailyInfo().capped, true);
  assert.equal(gameState.coins, 220);
  assert.equal(engine.getStreak(), 60);

  // Beyond cap: still playable, streak keeps climbing, zero extra coins from regular OR chest
  for (let i = 0; i < 10; i++) {
    const c = engine.createCardOfType('proverb_or_fact');
    const r = engine.answer(c, c.answer);
    assert.equal(r.correct, true);
    assert.equal(r.granted, 0);
    assert.equal(r.capped, true);
    assert.equal(r.streak, 61 + i);
  }
  const chest = engine.createCardOfType('chest');
  const cr = engine.answer(chest, 'chest');
  assert.equal(cr.granted, 0);
  assert.equal(cr.chest, true);
  assert.equal(gameState.coins, 220, 'coins never exceed +120 daily cap');
  assert.equal(engine.getStreak(), 70);

  // Rollover to next local calendar day resets cap automatically
  clock = new Date(2027, 4, 11, 0, 5, 0).getTime();
  assert.equal(engine.getDailyInfo().earned, 0);
  assert.equal(engine.getDailyInfo().capped, false);
  const nextDayCard = engine.createCardOfType('emoji');
  const nd = engine.answer(nextDayCard, nextDayCard.answer);
  assert.equal(nd.granted, 2);
  assert.equal(gameState.coins, 222);

  // Persisted dateKey + earnedToday round-trip in localStorage
  const saved = JSON.parse(storage.getItem(WordReels.STORAGE_KEY));
  assert.equal(saved.earnedToday, 2);
  assert.equal(saved.dateKey, engine.getDailyInfo().dateKey);
});

// ── 5. Full-page VM integration: dock, screen, lazy DOM, modal shortcut, back/Escape ──

function gameVm() {
  const elements = new Map(), timers = new Map(), storageMap = new Map();
  const windowListeners = new Map();
  const documentListeners = new Map();
  let timerId = 0, document;

  const on = (map, type, cb) => { if (!map.has(type)) map.set(type, []); map.get(type).push(cb); };
  const emit = (map, type, event) => {
    for (const fn of (map.get(type) || []).slice()) fn(event || {});
  };

  function matches(node, selector) {
    if (!node || !selector) return false;
    const sel = String(selector).trim();
    if (!sel || sel.startsWith('[')) return false;
    if (sel.startsWith('#')) return node.id === sel.slice(1);
    if (sel === 'button') return node.tagName === 'BUTTON';
    if (sel === 'button:not(:disabled)') return node.tagName === 'BUTTON' && !node.disabled;
    const classes = sel.split('.').filter(Boolean);
    if (!classes.length) return false;
    return classes.every(cls => node.classList.contains(cls));
  }

  class MockAudio {
    constructor(src) {
      this.src = String(src || ''); this.currentSrc = this.src; this.loop = false;
      this.volume = 1; this.currentTime = 0; this.paused = true;
    }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    addEventListener() {}
    removeEventListener() {}
  }

  class Element {
    constructor(tag = '', id = '', classes = '') {
      this.tagName = String(tag || 'div').toUpperCase();
      this.id = id; this.dataset = {}; this.children = []; this.parentNode = null;
      this.style = { setProperty() {}, removeProperty() {} };
      this.attributes = {}; this.isConnected = true; this.textContent = ''; this._html = '';
      this.listeners = {}; this.disabled = false; this.hidden = false; this.scrollTop = 0;
      this.clientHeight = 0; this.clientWidth = 360; this.offsetHeight = 0; this.returnFocus = null;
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
      this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
    }
    get innerHTML() { return this._html; }
    set innerHTML(value) { this._html = String(value); if (value === '') this.children = []; }
    getContext() { return new Proxy({}, { get: () => () => {} }); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 360, height: 780, bottom: 780 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'hidden') this.hidden = true; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; if (name === 'hidden') this.hidden = false; }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
      if (this.children.indexOf(child) === -1) this.children.push(child);
      child.parentNode = this;
      return child;
    }
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i !== -1) this.children.splice(i, 1);
      child.parentNode = null;
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
      this.isConnected = false;
    }
    contains(other) {
      if (other === this) return true;
      return this.children.some(child => child && typeof child.contains === 'function' && child.contains(other));
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matches(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    focus() { document.activeElement = this; }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    removeEventListener(type, callback) {
      this.listeners[type] = (this.listeners[type] || []).filter(cb => cb !== callback);
    }
    click() {
      if (this.disabled) return;
      for (const fn of (this.listeners.click || []).slice()) {
        fn({ target: this, currentTarget: this, stopPropagation() {}, preventDefault() {} });
      }
    }
    scrollTo(opts) {
      if (typeof opts === 'number') this.scrollTop = opts;
      else if (opts && typeof opts.top === 'number') this.scrollTop = opts.top;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    querySelectorAll(selector) {
      const list = String(selector || '').split(',').map(s => s.trim()).filter(Boolean);
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (list.some(sel => matches(child, sel))) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[2], new Element(match[1], match[2], match[0].match(/class="([^"]*)"/)?.[1]));
  }
  // Preserve parent relationships for static nav -> dock buttons so closest() works realistically
  const dockStart = html.indexOf('<nav class="menu-dock"');
  const dockEnd = html.indexOf('</nav>', dockStart);
  const dockMatch = html.slice(dockStart, dockEnd).match(/<nav[^>]*id="([^"]+)"/);
  void dockMatch;
  const dockOwner = new Element('nav', '', 'menu-dock');
  ['dockSettingsBtn', 'dockKingsBtn', 'dockReelsBtn', 'dockShopBtn'].forEach(id => dockOwner.appendChild(elements.get(id)));
  const screenEl = elements.get('screenReels');
  screenEl.clientHeight = 780;
  ['reelsBackBtn', 'reelsHud', 'reelsCoinPill'].forEach(id => { if (elements.get(id)) elements.get(id).parentNode = screenEl; });

  document = {
    hidden: false, visibilityState: 'visible', activeElement: null, body: new Element('body'),
    getElementById: id => elements.get(id) || null,
    createElement: tag => new Element(tag),
    createDocumentFragment: () => new Element('fragment'),
    addEventListener: (type, cb) => on(documentListeners, type, cb),
    removeEventListener: (type, cb) => {
      documentListeners.set(type, (documentListeners.get(type) || []).filter(fn => fn !== cb));
    },
    querySelector(selector) { return document.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const sel = String(selector || '');
      if (sel === '.q-modal' || sel === '.q-modal.is-open') {
        return [...elements.values()].filter(e =>
          e.classList.contains('q-modal') && (sel !== '.q-modal.is-open' || e.classList.contains('is-open')));
      }
      const out = [];
      for (const el of elements.values()) {
        if (sel.split(',').some(s => matches(el, s.trim()))) out.push(el);
      }
      return out;
    }
  };

  let now = 100000;
  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 360, innerHeight: 780, devicePixelRatio: 1,
    performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay || 0, false),
    setInterval: (fn, delay) => schedule(fn, delay || 16, true),
    clearTimeout: id => timers.delete(id),
    clearInterval: id => timers.delete(id),
    requestAnimationFrame: cb => schedule(cb, 16, false),
    cancelAnimationFrame: id => timers.delete(id),
    addEventListener: (type, cb) => on(windowListeners, type, cb),
    removeEventListener: (type, cb) => {
      windowListeners.set(type, (windowListeners.get(type) || []).filter(fn => fn !== cb));
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    localStorage: {
      getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(String(k), String(v)),
      removeItem: k => storageMap.delete(String(k))
    },
    Audio: MockAudio
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  vm.runInContext(`
    state.soundOn = false;
    loadSave();
    buildMapNodes();
    applyGoalSlotLayout = () => {};
    fitBoardFrame = () => {};
    resizeCanvas = () => {};
    invalidateFeedbackGeometry = () => {};
    positionToastLayer = () => {};
    positionFeedbackZones = () => {};
    wakeBoardLoop = () => {};
    updateComboUI = () => {};
    syncTutorial = () => {};
    clearBonusWordFlights = () => {};
    buildEraDots();
    syncMenuHUD();
    bindEvents();
  `, context);

  return {
    run: code => vm.runInContext(code, context),
    elements,
    storage: storageMap,
    json: code => JSON.parse(JSON.stringify(vm.runInContext(code, context))),
    fireWindow(type, event) { emit(windowListeners, type, event || {}); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let nextId, next;
        for (const [id, timer] of timers) {
          if (timer.at <= end && (!next || timer.at < next.at)) { nextId = id; next = timer; }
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

const menuCss = fs.readFileSync(path.join(ROOT, 'css', 'menu.css'), 'utf8');
const modalsCss = fs.readFileSync(path.join(ROOT, 'css', 'modals.css'), 'utf8');
const reelsCss = fs.readFileSync(path.join(ROOT, 'css', 'word-reels.css'), 'utf8');

test('markup & cache-bust locks: 4 RTL tabs inside menu-dock only, custom SVG icon, literal script paths', () => {
  const navStart = html.indexOf('<nav class="menu-dock"');
  const navEnd = html.indexOf('</nav>', navStart);
  assert.ok(navStart > 0 && navEnd > navStart);
  const navHtml = html.slice(navStart, navEnd);

  const labels = [...navHtml.matchAll(/<span class="dock-label">([^<]+)<\/span>/g)].map(m => m[1].trim());
  assert.deepEqual(labels, ['تنظیمات', 'تالار پادشاهان', 'ریلز واژه', 'فروشگاه']);
  assert.equal((html.match(/id="dockReelsBtn"/g) || []).length, 1, 'single Reels entry button (inside dock only)');
  assert.ok(navHtml.includes('id="dockReelsBtn"'), 'Reels button directly inside bottom nav');
  assert.match(navHtml, /#icoDockReels/, 'custom golden vector SVG reels/play-sparkle icon');
  assert.match(navHtml, /id="dockReelsDot"/, 'first-visit dot badge');
  assert.doesNotMatch(navHtml, /reels-float|floating-reels/, 'no floating button above/below CTA');

  assert.match(menuCss, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(reelsCss, /#screenReels\s*\{[^}]*scroll-snap-type:\s*y mandatory/);
  assert.match(reelsCss, /#screenReels\s*\{[^}]*height:\s*100vh;[^}]*height:\s*100dvh/);
  assert.match(reelsCss, /\.reel-card\s*\{[^}]*scroll-snap-align:\s*start;[^}]*scroll-snap-stop:\s*always/);
  assert.match(reelsCss, /prefers-reduced-motion:\s*reduce/);

  // Required literal script srcs stay untouched
  assert.ok(html.includes('src="js/ui-input.js"'));
  assert.ok(html.includes('src="js/historical-facts.js"'));
  assert.ok(html.includes('src="js/daily-riddles.js"'));

  // Cache-busting on versioned CSS and new JS modules
  for (const asset of ['css/word-reels.css', 'css/menu.css', 'css/modals.css', 'js/reels-data.js', 'js/word-reels.js']) {
    assert.ok(html.includes(`href="${asset}?v=`) || html.includes(`src="${asset}?v=`), `cache-bust on ${asset}`);
  }
  const dataIdx = html.indexOf('src="js/reels-data.js?v=');
  const reelsIdx = html.indexOf('src="js/word-reels.js?v=');
  const uiIdx = html.indexOf('src="js/ui-input.js"');
  assert.ok(uiIdx < dataIdx && dataIdx < reelsIdx, 'data and engine load after ui-input in safe order');
});

test('bottom nav Reels tab opens #screenReels (6 initial cards, dot cleared, visited persisted), DOM answers & coins sync', () => {
  const g = gameVm();
  assert.equal(g.run('activeScreen'), 'menu');
  const dot = g.elements.get('dockReelsDot');
  assert.equal(dot.hidden, false, 'new dot visible before first visit');

  g.elements.get('dockReelsBtn').click();
  assert.equal(g.run('activeScreen'), 'reels');
  assert.equal(g.elements.get('screenReels').classList.contains('is-active'), true);
  assert.equal(g.elements.get('menu-screen').classList.contains('is-active'), true, 'transition class present initially');
  g.tick(400);
  assert.equal(g.elements.get('menu-screen').classList.contains('is-active'), false, 'menu hidden after transition');

  const savedReels = JSON.parse(g.storage.get('charkhvazheh_reels_v1'));
  assert.equal(savedReels.visitedReels, true);
  assert.equal(dot.hidden, true, 'dot cleared cleanly on first visit');

  assert.equal(g.run('WordReels.getRenderedCardCount()'), 6, 'initial batch is ~6 cards');
  assert.equal(g.elements.get('screenReels').querySelectorAll('.reel-card').length, 6);

  // Find a rendered non-chest card and click its real DOM option button
  const pick = g.json(`(() => {
    const cards = WordReels.getRenderedCards();
    const idx = cards.findIndex(c => c.type !== 'chest');
    return { idx, uid: cards[idx].uid, type: cards[idx].type, answer: cards[idx].answer, options: cards[idx].options };
  })()`);
  assert.ok(pick.idx >= 0);

  const beforeCoins = g.run('state.coins');
  // Locate DOM article with matching uid and click its correct button
  const clicked = g.run(`(() => {
    const screen = document.getElementById('screenReels');
    const cards = screen.querySelectorAll('.reel-card');
    let target = null;
    for (let i = 0; i < cards.length; i++) if (cards[i].dataset.uid === '${pick.uid}') target = cards[i];
    if (!target) return false;
    const opts = target.querySelectorAll('.reel-option');
    for (let i = 0; i < opts.length; i++) {
      if (opts[i].dataset.value === ${JSON.stringify(pick.answer)}) { opts[i].click(); return true; }
    }
    return false;
  })()`);
  assert.equal(clicked, true, 'real DOM option button clicked');
  assert.equal(g.run('state.coins'), beforeCoins + 2, '+2 real player coins');
  assert.equal(g.run('WordReels.engine.getStreak()'), 1);
  assert.equal(g.elements.get('reelsCoinCount').textContent, g.run('toPersianNum(state.coins)'), 'HUD coins synced');
  assert.equal(g.elements.get('reelsStreakCount').textContent, '۱');
  assert.equal(g.elements.get('hudCoins').textContent, g.run('toPersianNum(state.coins)'), 'game HUD coins synced');
  assert.equal(g.run('JSON.parse(localStorage.getItem("charkhvazheh_cache")).coins === state.coins'), true, 'coins persisted via flushProgress');

  // Escape returns to Main Menu with synced menu coins & menu music scene
  g.fireWindow('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(g.run('activeScreen'), 'menu');
  g.tick(400);
  assert.equal(g.elements.get('screenReels').classList.contains('is-active'), false);
  assert.equal(g.elements.get('menu-screen').classList.contains('is-active'), true);
  assert.equal(g.elements.get('menuCoinCount').textContent, g.run('toPersianNum(state.coins)'), 'menu coin HUD synced on return');
  assert.equal(g.run('MusicController.getScene()'), 'menu');

  // Re-open and use Back arrow button
  g.elements.get('dockReelsBtn').click();
  assert.equal(g.run('activeScreen'), 'reels');
  g.elements.get('reelsBackBtn').click();
  assert.equal(g.run('activeScreen'), 'menu');
  assert.equal(g.elements.get('menuCoinCount').textContent, g.run('toPersianNum(state.coins)'));
});

test('lazy append, ArrowUp/ArrowDown keyboard navigation and bounded DOM memory window work', () => {
  const g = gameVm();
  g.elements.get('dockReelsBtn').click();
  const screen = g.elements.get('screenReels');
  screen.clientHeight = 780;

  assert.equal(g.run('WordReels.getRenderedCardCount()'), 6);

  // Scrolling within 2 cards of the end appends exactly 4 new cards
  screen.scrollTop = 3 * 780; // index 3 -> 2 cards after it -> within 2 of end
  g.run('WordReels.handleScroll()');
  assert.equal(g.run('WordReels.getRenderedCardCount()'), 10, '4 cards appended when within 2 of end');
  assert.equal(g.run('WordReels.getCurrentIndex()'), 3);

  // Keyboard ArrowDown / ArrowUp
  g.fireWindow('keydown', { key: 'ArrowDown', preventDefault() {} });
  assert.equal(g.run('WordReels.getCurrentIndex()'), 4);
  assert.equal(screen.scrollTop, 4 * 780, 'ArrowDown scrolls one full card');
  g.fireWindow('keydown', { key: 'ArrowUp', preventDefault() {} });
  assert.equal(g.run('WordReels.getCurrentIndex()'), 3);
  assert.equal(screen.scrollTop, 3 * 780, 'ArrowUp scrolls one card up');

  // Simulate deep infinite scrolling across >120 cards: DOM never bloats
  g.run(`(() => {
    for (let step = 0; step < 32; step++) {
      const s = document.getElementById('screenReels');
      const cur = WordReels.getCurrentIndex();
      WordReels.scrollToIndex(cur + 4);
      WordReels.handleScroll();
    }
  })()`);
  const summary = g.json('WordReels.getFeedSummary()');
  assert.ok(summary.currentIndex > 100, `deep scroll reached ${summary.currentIndex}`);
  assert.ok(summary.domCount <= 36, `DOM window bounded, got ${summary.domCount} nodes`);
  assert.equal(screen.querySelectorAll('.reel-card').length, summary.domCount, 'detached DOM nodes removed from screen');
});

test('leaveStageModal Reels shortcut closes modal, cleans drag/hint, switches audio & opens Reels; CTA returns to stage', () => {
  const g = gameVm();
  g.run(`showScreen('game');`);
  g.run(`
    state.drag.active = true;
    state.drag.axis = 'ROW';
    state.drag.offsetPx = 14;
    state.mode = 'DRAGGING';
    state.hint = { word: 'تاج' };
    openLeaveStageModal();
  `);
  assert.equal(g.elements.get('leaveStageModal').classList.contains('is-open'), true);

  // Shortcut markup + accessible label + CSS clapper emoji (kept out of raw HTML for zero-emoji lock)
  assert.ok(html.includes('id="leaveStageReelsBtn"'));
  assert.ok(html.includes('خسته شدی؟ برو ریلز واژه'));
  assert.match(modalsCss, /#leaveStageModal \.leave-stage-reels-link/);
  assert.match(modalsCss, /#leaveStageModal \.leave-stage-reels-film::after\s*\{\s*content:\s*"🎬"/);

  g.elements.get('leaveStageReelsBtn').click();
  assert.equal(g.elements.get('leaveStageModal').classList.contains('is-open'), false, 'leave modal closed');
  assert.equal(g.run('activeScreen'), 'reels');
  assert.equal(g.elements.get('screenReels').classList.contains('is-active'), true);
  assert.equal(g.run('state.drag.active'), false, 'drag cleaned');
  assert.equal(g.run('state.drag.axis'), null);
  assert.equal(g.run('state.mode'), 'IDLE');
  assert.equal(g.run('state.hint'), null, 'hint cleaned');
  assert.equal(g.run('MusicController.getScene()'), 'gameplay', 'audio scene switched cleanly');
  assert.equal(g.run('WordReels.engine.isVisited()'), true);

  // Chest glossy CTA «برگرد به مرحله‌ی اصلی 🚀» returns to main gameplay stage
  const ctaText = g.run(`(() => {
    // Append until a chest card exists in feed
    while (!WordReels.getRenderedCards().some(c => c.type === 'chest')) WordReels.appendMore(4);
    const screen = document.getElementById('screenReels');
    const ctas = screen.querySelectorAll('.reel-chest-cta');
    const label = ctas.length ? ctas[0].textContent : '';
    if (ctas.length) ctas[0].click();
    return label;
  })()`);
  assert.equal(ctaText, 'برگرد به مرحله‌ی اصلی 🚀');
  assert.equal(g.run('activeScreen'), 'game', 'chest CTA returns to main campaign stage');
  assert.equal(g.elements.get('game-screen').classList.contains('is-active'), true);
});

test('locked files untouched by Word Reels changes (spot-check parity & dictionary integrity)', () => {
  // Verify LEVEL_ONE_LESSON and board dictionary remain intact in loaded VM
  const g = gameVm();
  assert.equal(g.json('LEVEL_ONE_LESSON.targets.join(",")'), 'موز,فیل');
  assert.equal(g.run('state.level >= 1'), true);
  // Daily riddles & historical facts banks untouched in shape
  assert.equal(Object.keys(globalThis.CharkhDailyRiddles).length >= 4, true);
  assert.equal(HistoricalFacts.BANK.length, 40);
});
