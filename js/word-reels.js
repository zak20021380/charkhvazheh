/* ============================================================================
 *  js/word-reels.js — «ریلز واژه» موتور کارت، ضدتکرار و نوار عمودی بی‌نهایت
 *  ----------------------------------------------------------------------------
 *  • ۱۰۰٪ آفلاین و بدون وابستگی بیرونی (اسکریپت کلاسیک / file:// / WebView / UMD).
 *  • ۶ نوع کارت با اینترلیور هوشمند (هرگز دو نوع یکسان پشت سر هم نیست) و صندوقچه
 *    در ریتم ۸ تا ۱۰ کارت.
 *  • کوله‌ی ضدتکرار ماندگار در localStorage (`charkhvazheh_reels_v1`).
 *  • اقتصاد متوازن: +۲ سکه و +۱۰ صندوقچه با سقف روزانه‌ی ۱۲۰ سکه (تقویم محلی)؛
 *    پاسخ نادرست هرگز سکه کم نمی‌کند و استریک را صفر می‌کند.
 * ==========================================================================*/
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    try {
      if (!root.REELS_EMOJI_PUZZLES || !root.REELS_PROVERBS || !root.REELS_ODD_CATEGORIES) {
        const data = require('./reels-data.js');
        if (data) {
          root.REELS_EMOJI_PUZZLES = data.REELS_EMOJI_PUZZLES;
          root.REELS_ODD_CATEGORIES = data.REELS_ODD_CATEGORIES;
          root.REELS_PROVERBS = data.REELS_PROVERBS;
        }
      }
    } catch (e) { /* بدون داده‌ی بیرونی از فالبک امن استفاده می‌شود */ }
  }
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.WordReels = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const STORAGE_KEY = 'charkhvazheh_reels_v1';
  const DAILY_COIN_CAP = 120;
  const COIN_REWARD = 2;
  const CHEST_REWARD = 10;
  const INITIAL_BATCH = 6;
  const APPEND_BATCH = 4;
  const NEAR_END_CARDS = 2;
  const MAX_DOM_CARDS = 36;
  const KEEP_BEHIND_CARDS = 6;
  const TRIM_ABOVE_INDEX_GAP = 18;
  const RECENT_DYNAMIC_CAP = 260;
  const MAX_TRACKED_CARDS = 420;
  const CHEST_MIN_GAP = 8;
  const CHEST_MAX_GAP = 10;

  const REGULAR_TYPES = Object.freeze(['emoji', 'missing', 'rhyme', 'odd', 'proverb_or_fact']);
  const CARD_TYPES = Object.freeze(['emoji', 'missing', 'rhyme', 'odd', 'proverb_or_fact', 'chest']);
  const TYPE_TITLES = Object.freeze({
    emoji: 'حدس اموجی',
    missing: 'جاخالیِ سریع',
    rhyme: 'شکارِ قافیه',
    odd: 'کدوم غریبه‌ست؟',
    proverb_or_fact: 'ضرب‌المثل و معما',
    chest: 'صندوقچه‌ی شانسی'
  });

  const COMMON_LETTERS = Object.freeze([
    'ا', 'ن', 'ر', 'ی', 'و', 'م', 'د', 'س', 'ت', 'ب', 'ک', 'ه', 'ل', 'ش', 'پ',
    'گ', 'ف', 'ز', 'خ', 'ق', 'ع', 'ج', 'چ', 'ح', 'ط', 'ص', 'غ', 'ض', 'ث', 'ژ'
  ]);

  const FALLBACK_WORDS = Object.freeze({
    3: Object.freeze(['آتش', 'باد', 'برف', 'کوه', 'ماه', 'نان', 'سیب', 'تاج', 'کاج', 'باغ', 'دست', 'چای', 'شیر', 'عسل']),
    4: Object.freeze(['باران', 'ستاره', 'کتاب', 'آینه', 'سفره', 'گلدان', 'پنجره', 'دریاچه', 'آسمان', 'بادام']),
    5: Object.freeze(['ستارگان', 'کتابخانه', 'رنگین‌کمان', 'آفتاب', 'گلبرگ', 'چراغ', 'پرستو', 'ساعت'])
  });

  const FALLBACK_EMOJI = Object.freeze([
    Object.freeze({ id: 'fb-1', emojis: '🌹💧', answer: 'گلاب', distractors: Object.freeze(['گلدان', 'گلبرگ', 'گلخانه']) }),
    Object.freeze({ id: 'fb-2', emojis: '🌙🐟', answer: 'ماهی', distractors: Object.freeze(['دلفین', 'ماهور', 'صدف']) }),
    Object.freeze({ id: 'fb-3', emojis: '📖🏠', answer: 'کتابخانه', distractors: Object.freeze(['چاپخانه', 'قفسه', 'دفتر']) })
  ]);

  const FALLBACK_PROVERBS = Object.freeze([
    Object.freeze({ id: 'fp-1', prompt: 'از این ستون به آن ____ فرج است', answer: 'ستون', distractors: Object.freeze(['دیوار', 'سقف', 'پنجره']) }),
    Object.freeze({ id: 'fp-2', prompt: 'یک دست ____ ندارد', answer: 'صدا', distractors: Object.freeze(['سخن', 'نغمه', 'شکل']) })
  ]);

  const FALLBACK_ODD = Object.freeze({
    'میوه‌ها': Object.freeze(['سیب', 'موز', 'هلو', 'انار']),
    'حیوانات': Object.freeze(['شیر', 'فیل', 'خرس', 'اسب']),
    'رنگ‌ها': Object.freeze(['قرمز', 'آبی', 'سبز', 'زرد'])
  });

  const FALLBACK_RIDDLES = Object.freeze([
    Object.freeze({ id: 'fr-1', answer: 'آینه', prompt: 'هر چه رو به من کنی، همان را بازمی‌تابانم' }),
    Object.freeze({ id: 'fr-2', answer: 'آوا', prompt: 'صدایی که در هوا می‌پیچد و به گوش می‌رسد' }),
    Object.freeze({ id: 'fr-3', answer: 'آذر', prompt: 'آتش جاودان و ماه نهم سال' }),
    Object.freeze({ id: 'fr-4', answer: 'چراغ', prompt: 'در تاریکی شب راه را روشن می‌کند' })
  ]);

  const FALLBACK_FACTS = Object.freeze([
    Object.freeze({ id: 'ff-1', eraIndex: 0, eraName: 'دوران مادها', prompt: 'هگمتانه، پایتخت مادها، با هفت دیوار رنگارنگ شناخته می‌شد.' }),
    Object.freeze({ id: 'ff-2', eraIndex: 1, eraName: 'دوران هخامنشی', prompt: 'استوانه‌ی کوروش بر روی گل پخته و به خط میخی نوشته شده است.' }),
    Object.freeze({ id: 'ff-3', eraIndex: 5, eraName: 'دوران سامانیان', prompt: 'آرامگاه اسماعیل سامانی در بخارا از خشت ساخته شده است.' }),
    Object.freeze({ id: 'ff-4', eraIndex: 9, eraName: 'دوران زندیه', prompt: 'بازار وکیل شیراز یادگار معماری دوران زندیه است.' })
  ]);

  const ERA_NAMES_FALLBACK = Object.freeze([
    'دوران مادها', 'دوران هخامنشی', 'دوران اشکانیان', 'دوران ساسانی', 'دوران صفاریان',
    'دوران سامانیان', 'دوران سلجوقیان', 'دوران صفویه', 'دوران افشاریه', 'دوران زندیه'
  ]);

  const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  function toFa(n) {
    const num = Number(n);
    const safe = Number.isFinite(num) ? Math.floor(num) : 0;
    return String(safe).replace(/\d/g, d => FA_DIGITS[Number(d)]);
  }

  function normText(value) {
    return String(value == null ? '' : value)
      .trim()
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/\u200c/g, '')
      .replace(/\s+/g, ' ');
  }

  function normLetter(ch) {
    return String(ch || '').trim().replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  }

  function isCleanPersianWord(w) {
    if (typeof w !== 'string' || w.length < 3 || w.length > 5) return false;
    return /^[\u0622-\u064A\u06A9\u06CC]+$/.test(w);
  }

  function shuffle(list, rng) {
    const arr = list.slice();
    const rand = typeof rng === 'function' ? rng : Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function dateKeyFromDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function safeInt(value, fallback = 0, min = 0, max = Number.MAX_SAFE_INTEGER) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function stringArray(raw, maxLen = 1000) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      if (typeof item !== 'string' || !item) continue;
      if (seen.has(item)) continue;
      seen.add(item);
      out.push(item);
      if (out.length >= maxLen) break;
    }
    return out;
  }

  /* ======================================================================
   *  موتور داده، مولد کارت، کوله‌ی ضدتکرار و اقتصاد
   * ====================================================================*/
  function createEngine(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const random = typeof opts.random === 'function' ? opts.random : Math.random;
    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
    const instancePrefix = 'rc' + Math.floor(random() * 1e9).toString(36) + '-';
    let cardSeq = 0;
    let typeBag = [];
    let lastScheduledType = null;
    let wordPoolsCache = null;
    let rhymeGroupsCache = null;
    let auxPoolCache = null;
    const tracked = new Map(); // uid -> { card, answered, correct }

    const memoryStore = { value: null };

    function storage() {
      if (opts.storage) return opts.storage;
      try {
        if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
      } catch (e) { /* حالت امن */ }
      return root && root.localStorage ? root.localStorage : null;
    }

    function localDayKeyNow() {
      const d = new Date(nowFn());
      try {
        if (typeof localDayKey === 'function') return localDayKey(d);
      } catch (e) { /* fallback محلی */ }
      return dateKeyFromDate(d);
    }

    function defaultNextChestAt(emitted) {
      const base = Math.floor(Number(emitted) || 0);
      return base + randInt(CHEST_MIN_GAP, CHEST_MAX_GAP);
    }

    function freshDeck() {
      const firstGap = randInt(CHEST_MIN_GAP, CHEST_MAX_GAP);
      return {
        v: 1,
        visitedReels: false,
        seenEmojiIds: [],
        seenProverbIds: [],
        seenAuxIds: [],
        seenRiddleIds: [],
        seenFactIds: [],
        lastEmojiId: '',
        lastProverbId: '',
        lastAuxId: '',
        recentDynamic: [],
        dateKey: localDayKeyNow(),
        earnedToday: 0,
        streak: 0,
        bestStreak: 0,
        pfTurn: 0,
        auxTurn: 0,
        emittedCount: 0,
        nextChestAt: firstGap
      };
    }

    function sanitizeDeck(raw) {
      const base = freshDeck();
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
      base.visitedReels = raw.visitedReels === true;
      base.seenEmojiIds = stringArray(raw.seenEmojiIds, 5000);
      base.seenProverbIds = stringArray(raw.seenProverbIds, 2000);
      base.seenAuxIds = stringArray(raw.seenAuxIds, 5000);
      base.seenRiddleIds = stringArray(raw.seenRiddleIds, 2000);
      base.seenFactIds = stringArray(raw.seenFactIds, 2000);
      base.lastEmojiId = typeof raw.lastEmojiId === 'string' ? raw.lastEmojiId : '';
      base.lastProverbId = typeof raw.lastProverbId === 'string' ? raw.lastProverbId : '';
      base.lastAuxId = typeof raw.lastAuxId === 'string' ? raw.lastAuxId : '';
      base.recentDynamic = stringArray(raw.recentDynamic, RECENT_DYNAMIC_CAP).slice(-RECENT_DYNAMIC_CAP);
      base.dateKey = typeof raw.dateKey === 'string' && raw.dateKey ? raw.dateKey : base.dateKey;
      base.earnedToday = safeInt(raw.earnedToday, 0, 0, DAILY_COIN_CAP);
      base.streak = safeInt(raw.streak, 0, 0, 1000000);
      base.bestStreak = safeInt(raw.bestStreak, 0, 0, 1000000);
      base.pfTurn = safeInt(raw.pfTurn, 0, 0, 1000000000);
      base.auxTurn = safeInt(raw.auxTurn, 0, 0, 1000000000);
      base.emittedCount = safeInt(raw.emittedCount, 0, 0, 1000000000);
      base.nextChestAt = safeInt(raw.nextChestAt, defaultNextChestAt(base.emittedCount), 1, 2000000000);
      if (base.nextChestAt <= base.emittedCount) {
        base.nextChestAt = base.emittedCount + randInt(CHEST_MIN_GAP, CHEST_MAX_GAP);
      }
      if (base.dateKey !== localDayKeyNow()) {
        base.dateKey = localDayKeyNow();
        base.earnedToday = 0;
      }
      return base;
    }

    function loadDeck() {
      let parsed = null;
      try {
        const st = storage();
        if (st && typeof st.getItem === 'function') {
          const raw = st.getItem(STORAGE_KEY);
          if (raw) parsed = JSON.parse(raw);
        } else if (memoryStore.value) {
          parsed = JSON.parse(memoryStore.value);
        }
      } catch (e) { parsed = null; }
      return sanitizeDeck(parsed);
    }

    let deck = loadDeck();

    function saveDeck() {
      let serialized = '';
      try { serialized = JSON.stringify(deck); } catch (e) { return false; }
      memoryStore.value = serialized;
      try {
        const st = storage();
        if (st && typeof st.setItem === 'function') {
          st.setItem(STORAGE_KEY, serialized);
          return true;
        }
      } catch (e) { /* حافظه‌ی درون‌حافظه‌ای جایگزین می‌شود */ }
      return false;
    }

    function randInt(min, max) {
      const lo = Math.floor(Number(min));
      const hi = Math.floor(Number(max));
      if (!(hi >= lo)) return lo;
      const r = random();
      const unit = Number.isFinite(r) ? Math.min(0.9999999999, Math.max(0, r)) : 0;
      return lo + Math.floor(unit * (hi - lo + 1));
    }

    function pickRandom(arr) {
      if (!Array.isArray(arr) || !arr.length) return null;
      return arr[randInt(0, arr.length - 1)];
    }

    function emojiPool() {
      const list = root && root.REELS_EMOJI_PUZZLES;
      return Array.isArray(list) && list.length ? list : FALLBACK_EMOJI;
    }

    function proverbPool() {
      const list = root && root.REELS_PROVERBS;
      return Array.isArray(list) && list.length ? list : FALLBACK_PROVERBS;
    }

    function oddCategoryEntries() {
      const src = (root && root.REELS_ODD_CATEGORIES && typeof root.REELS_ODD_CATEGORIES === 'object')
        ? root.REELS_ODD_CATEGORIES
        : FALLBACK_ODD;
      return Object.entries(src).filter(([, words]) => Array.isArray(words) && words.length >= 4);
    }

    function cleanWordList(list) {
      const seen = new Set();
      const out = [];
      (Array.isArray(list) ? list : []).forEach(raw => {
        const w = String(raw || '').trim();
        if (!isCleanPersianWord(w)) return;
        const key = normText(w);
        if (seen.has(key)) return;
        seen.add(key);
        out.push(w);
      });
      return out;
    }

    function getWordPools() {
      if (wordPoolsCache) return wordPoolsCache;
      const byLen = { 3: [], 4: [], 5: [] };
      const tiers = root && root.TARGET_TIERS;
      const targets = root && root.TARGET_WORDS;
      [3, 4, 5].forEach(len => {
        let list = [];
        if (tiers && tiers[len] && Array.isArray(tiers[len][1]) && tiers[len][1].length) {
          list = tiers[len][1];
        } else if (tiers && tiers[len]) {
          [1, 2, 3].forEach(t => { if (Array.isArray(tiers[len][t])) list = list.concat(tiers[len][t]); });
        } else if (targets && Array.isArray(targets[len])) {
          list = targets[len];
        }
        byLen[len] = cleanWordList(list);
        if (!byLen[len].length) byLen[len] = cleanWordList(FALLBACK_WORDS[len]);
      });
      wordPoolsCache = byLen;
      return wordPoolsCache;
    }

    function getAllRhymeWordsByLen() {
      const pools = getWordPools();
      const tiers = root && root.TARGET_TIERS;
      const targets = root && root.TARGET_WORDS;
      const out = { 3: new Set(), 4: new Set(), 5: new Set() };
      [3, 4, 5].forEach(len => {
        pools[len].forEach(w => out[len].add(w));
        if (tiers && tiers[len]) {
          [1, 2].forEach(t => cleanWordList(tiers[len][t]).forEach(w => out[len].add(w)));
        }
        if (targets && Array.isArray(targets[len])) cleanWordList(targets[len]).forEach(w => out[len].add(w));
      });
      return {
        3: Array.from(out[3]),
        4: Array.from(out[4]),
        5: Array.from(out[5])
      };
    }

    function getRhymeGroups() {
      if (rhymeGroupsCache) return rhymeGroupsCache;
      const all = getAllRhymeWordsByLen();
      const groups = [];
      [3, 4, 5].forEach(len => {
        const map = new Map();
        all[len].forEach(w => {
          const end = w.slice(-2);
          if (!map.has(end)) map.set(end, []);
          map.get(end).push(w);
        });
        map.forEach((members, end) => {
          if (members.length >= 2) groups.push({ len, end, members });
        });
      });
      if (!groups.length) {
        const fb = getWordPools();
        [3, 4, 5].forEach(len => {
          const map = new Map();
          fb[len].forEach(w => {
            const end = w.slice(-2);
            if (!map.has(end)) map.set(end, []);
            map.get(end).push(w);
          });
          map.forEach((members, end) => {
            if (members.length >= 2) groups.push({ len, end, members });
          });
        });
      }
      rhymeGroupsCache = groups;
      return groups;
    }

    function rememberDynamic(key) {
      if (!key) return;
      const next = deck.recentDynamic.filter(k => k !== key);
      next.push(key);
      deck.recentDynamic = next.slice(-RECENT_DYNAMIC_CAP);
    }

    function drawCurated(items, seenField, lastField) {
      if (!Array.isArray(items) || !items.length) return null;
      let seenSet = new Set(deck[seenField]);
      let remaining = items.filter(item => item && !seenSet.has(item.id));
      let resetPass = false;
      if (!remaining.length) {
        deck[seenField] = [];
        remaining = items.slice();
        resetPass = true;
      }
      // جلوگیری از تکرار مرزی: آخرین کارت دور قبلی، اولین کارت دور تازه نمی‌شود
      if (resetPass && deck[lastField] && remaining.length > 1) {
        const filtered = remaining.filter(item => item.id !== deck[lastField]);
        if (filtered.length) remaining = filtered;
      }
      const chosen = pickRandom(remaining);
      if (!chosen) return null;
      if (deck[seenField].indexOf(chosen.id) === -1) deck[seenField].push(chosen.id);
      deck[lastField] = chosen.id;
      saveDeck();
      return chosen;
    }

    function getExternalAuxCandidates() {
      if (auxPoolCache) return auxPoolCache;
      const list = [];
      const riddles = root && root.CharkhDailyRiddles;
      if (riddles && typeof riddles === 'object' && !Array.isArray(riddles)) {
        Object.entries(riddles).forEach(([word, text]) => {
          const answer = String(word || '').trim();
          const prompt = String(text || '').trim();
          if (!answer || answer.length < 2 || answer.length > 6 || !prompt) return;
          list.push({ id: 'r:' + answer, subtype: 'riddle', prompt, answer, answerPool: null });
        });
      }
      if (list.length < 4) {
        FALLBACK_RIDDLES.forEach(item => {
          if (!list.some(existing => existing.answer === item.answer)) {
            list.push({ id: item.id, subtype: 'riddle', prompt: item.prompt, answer: item.answer, answerPool: null });
          }
        });
      }
      const riddlesCount = list.length;

      const hf = root && root.HistoricalFacts;
      const eraNames = (hf && Array.isArray(hf.ERA_NAMES) && hf.ERA_NAMES.length >= 4) ? hf.ERA_NAMES.slice() : ERA_NAMES_FALLBACK;
      const bank = (hf && Array.isArray(hf.BANK) && hf.BANK.length) ? hf.BANK : null;
      const factsToUse = bank || FALLBACK_FACTS.map(f => ({
        id: f.id,
        eraIndex: f.eraIndex,
        eraName: f.eraName,
        text: f.prompt
      }));
      factsToUse.forEach(f => {
        if (!f || !f.text) return;
        const idx = Number.isInteger(f.eraIndex) ? f.eraIndex : eraNames.indexOf(f.eraName);
        const eraName = f.eraName || eraNames[idx] || eraNames[0];
        if (!eraName || eraNames.indexOf(eraName) === -1) return;
        list.push({
          id: 'f:' + String(f.id || list.length),
          subtype: 'fact',
          prompt: String(f.text).trim(),
          answer: eraName,
          eraNames,
          eraIndex: eraNames.indexOf(eraName)
        });
      });

      // فهرست پاسخ‌های ممکن چیستان برای ساخت گزینه‌های انحرافی هم‌اندازه
      const riddleAnswers = list.filter(item => item.subtype === 'riddle').map(item => item.answer);
      list.forEach(item => {
        if (item.subtype === 'riddle') item.answerPool = riddleAnswers.slice();
      });
      void riddlesCount;
      auxPoolCache = list;
      return list;
    }

    function pickLetterDistractors(answerLetter) {
      const key = normLetter(answerLetter);
      const pool = COMMON_LETTERS.filter(ch => normLetter(ch) !== key);
      return shuffle(pool, random).slice(0, 3);
    }

    function pickWordDistractors(answer, count, pool) {
      const ansNorm = normText(answer);
      const source = Array.isArray(pool) ? pool : [];
      const candidates = [];
      const seen = new Set([ansNorm]);
      shuffle(source, random).forEach(w => {
        const key = normText(w);
        if (!key || seen.has(key)) return;
        seen.add(key);
        candidates.push(String(w));
      });
      return candidates.slice(0, count);
    }

    function baseCard(type, fields) {
      cardSeq += 1;
      const uid = instancePrefix + cardSeq;
      const card = Object.assign({
        id: uid,
        uid,
        type,
        kind: type,
        title: TYPE_TITLES[type] || 'ریلز واژه',
        reward: type === 'chest' ? CHEST_REWARD : COIN_REWARD,
        themeIndex: (cardSeq - 1) % 5,
        options: [],
        choices: [],
        distractors: [],
        answer: null
      }, fields || {});
      card.id = uid;
      card.type = type;
      card.kind = type;
      if (!Array.isArray(card.options)) card.options = [];
      card.choices = card.options.slice();
      return card;
    }

    function trackCard(card) {
      tracked.set(card.uid, { card, answered: false, correct: false });
      while (tracked.size > MAX_TRACKED_CARDS) {
        const oldestKey = tracked.keys().next().value;
        tracked.delete(oldestKey);
      }
      return card;
    }

    function makeEmojiCard() {
      const item = drawCurated(emojiPool(), 'seenEmojiIds', 'lastEmojiId') || emojiPool()[0];
      const answer = String(item.answer);
      const rawD = Array.isArray(item.distractors) ? item.distractors.map(String) : [];
      const distractors = rawD.filter(d => normText(d) !== normText(answer)).slice(0, 3);
      const options = shuffle([answer].concat(distractors), random);
      return baseCard('emoji', {
        curatedId: item.id,
        emojis: item.emojis,
        prompt: item.emojis,
        instruction: 'با این اموجی‌ها کدام واژه ساخته می‌شود؟',
        answer,
        correctAnswer: answer,
        distractors,
        options,
        hint: item.hint || ''
      });
    }

    function makeMissingCard() {
      const pools = getWordPools();
      const lengths = [3, 4, 5].filter(len => pools[len] && pools[len].length);
      const recent = new Set(deck.recentDynamic);
      let word = null;
      for (let attempt = 0; attempt < 32; attempt++) {
        const len = lengths.length ? pickRandom(lengths) : 3;
        const pool = pools[len] && pools[len].length ? pools[len] : pools[3];
        const candidate = pickRandom(pool);
        if (candidate && !recent.has('m:' + candidate)) { word = candidate; break; }
      }
      if (!word) word = pickRandom(pools[3]) || 'تاج';
      const chars = word.split('');
      const hideIndex = randInt(0, chars.length - 1);
      const answer = chars[hideIndex];
      const distractors = pickLetterDistractors(answer);
      const maskedLetters = chars.map((ch, i) => (i === hideIndex ? '_' : ch));
      const masked = maskedLetters.join(' ');
      rememberDynamic('m:' + word);
      saveDeck();
      return baseCard('missing', {
        prompt: masked,
        masked,
        pattern: masked,
        maskedLetters,
        word,
        fullWord: word,
        hideIndex,
        instruction: 'حرف جاافتاده کدام است؟',
        answer,
        correctAnswer: answer,
        distractors,
        options: shuffle([answer].concat(distractors), random),
        deckKey: 'm:' + word
      });
    }

    function makeRhymeCard() {
      const groups = getRhymeGroups();
      const recent = new Set(deck.recentDynamic);
      let group = null;
      let base = null;
      let answer = null;
      for (let attempt = 0; attempt < 40; attempt++) {
        const g = pickRandom(groups);
        if (!g || g.members.length < 2) continue;
        const b = pickRandom(g.members);
        const others = g.members.filter(w => w !== b && normText(w) !== normText(b));
        if (!others.length) continue;
        const a = pickRandom(others);
        if (recent.has('rh:' + b + ':' + a)) continue;
        group = g; base = b; answer = a;
        break;
      }
      if (!group) {
        group = groups[0] || { len: 3, end: 'اج', members: ['تاج', 'کاج'] };
        const b = group.members[0];
        group.members.forEach(m => { if (m !== b) answer = m; });
        base = b;
        answer = answer || b;
      }
      const all = getAllRhymeWordsByLen();
      const sameLen = all[group.len] && all[group.len].length ? all[group.len] : getWordPools()[group.len];
      const lastChar = base.slice(-1);
      const strictPool = sameLen.filter(w => {
        if (normText(w) === normText(base) || normText(w) === normText(answer)) return false;
        return w.slice(-2) !== group.end && w.slice(-1) !== lastChar;
      });
      const loosePool = sameLen.filter(w => {
        if (normText(w) === normText(base) || normText(w) === normText(answer)) return false;
        return w.slice(-2) !== group.end;
      });
      const distractors = pickWordDistractors(base, 3, strictPool.length >= 3 ? strictPool : loosePool);
      while (distractors.length < 3) {
        const filler = pickRandom(['آسمان', 'کتاب', 'سیب', 'چرخ', 'درخت', 'موج']) || 'سیب';
        if (normText(filler) !== normText(answer) && normText(filler) !== normText(base) && distractors.indexOf(filler) === -1) {
          distractors.push(filler);
        } else {
          break;
        }
      }
      rememberDynamic('rh:' + base + ':' + answer);
      saveDeck();
      return baseCard('rhyme', {
        prompt: `کدام واژه با «${base}» هم‌قافیه است؟`,
        instruction: 'هم‌قافیه با این واژه را بزن',
        baseWord: base,
        word: base,
        rhymeEnding: group.end,
        answer,
        correctAnswer: answer,
        distractors,
        options: shuffle([answer].concat(distractors), random),
        deckKey: 'rh:' + base + ':' + answer
      });
    }

    function makeOddCard() {
      const entries = oddCategoryEntries();
      let idxA = randInt(0, Math.max(0, entries.length - 1));
      let idxB = (idxA + 1 + randInt(0, Math.max(0, entries.length - 2))) % Math.max(1, entries.length);
      if (entries.length < 2) idxB = idxA;
      const pair = [entries[idxA], entries[idxB]];
      const recent = new Set(deck.recentDynamic);
      let catA = pair[0];
      let catB = pair[1];
      for (let attempt = 0; attempt < 16; attempt++) {
        const shuffled = shuffle(entries, random);
        catA = shuffled[0] || catA;
        catB = shuffled[1] || catB;
        if (!catB) catB = catA;
        const t = shuffle(catA[1], random).slice(0, 3);
        const intr = catB[1].find(w => t.indexOf(w) === -1) || catB[1][0];
        const key = 'odd:' + intr + ':' + t.slice().sort().join('|');
        if (!recent.has(key)) {
          const options = shuffle(t.concat([intr]), random);
          rememberDynamic(key);
          saveDeck();
          return baseCard('odd', {
            prompt: 'کدوم غریبه‌ست؟',
            instruction: 'سه تا هم‌دسته‌اند؛ کدام یک با بقیه فرق دارد؟',
            options,
            words: options.slice(),
            trio: t.slice(),
            answer: intr,
            correctAnswer: intr,
            intruder: intr,
            categoryName: catA[0],
            intruderCategory: catB[0],
            deckKey: key
          });
        }
      }
      const t = shuffle(catA[1], random).slice(0, 3);
      const intr = catB[1].find(w => t.indexOf(w) === -1) || catB[1][0];
      return baseCard('odd', {
        prompt: 'کدوم غریبه‌ست؟',
        instruction: 'سه تا هم‌دسته‌اند؛ کدام یک با بقیه فرق دارد؟',
        options: shuffle(t.concat([intr]), random),
        trio: t.slice(),
        answer: intr,
        correctAnswer: intr,
        intruder: intr,
        categoryName: catA[0],
        intruderCategory: catB ? catB[0] : ''
      });
    }

    function makeProverbCard() {
      const item = drawCurated(proverbPool(), 'seenProverbIds', 'lastProverbId') || proverbPool()[0];
      const answer = String(item.answer);
      const distractors = (Array.isArray(item.distractors) ? item.distractors : [])
        .map(String)
        .filter(d => normText(d) !== normText(answer))
        .slice(0, 3);
      return baseCard('proverb_or_fact', {
        subtype: 'proverb',
        variant: 'proverb',
        source: 'REELS_PROVERBS',
        title: 'ضرب‌المثل',
        curatedId: item.id,
        prompt: item.prompt,
        instruction: 'جای خالی ضرب‌المثل را کامل کن',
        answer,
        correctAnswer: answer,
        distractors,
        options: shuffle([answer].concat(distractors), random)
      });
    }

    function makeExternalAuxCard(preferRiddle) {
      const pool = getExternalAuxCandidates();
      const riddles = pool.filter(c => c.subtype === 'riddle');
      const facts = pool.filter(c => c.subtype === 'fact');
      let candidates = preferRiddle ? (riddles.length ? riddles : facts) : (facts.length ? facts : riddles);
      if (!candidates.length) candidates = pool;
      const isRiddlePick = candidates[0] && candidates[0].subtype === 'riddle';
      const seenField = isRiddlePick ? 'seenRiddleIds' : 'seenFactIds';

      // کوله‌ی غیرتکراری مستقل برای چیستان‌ها و دانستنی‌ها تا تناوب ضرب‌المثل/معما-دانستنی حفظ شود
      const item = drawCurated(candidates, seenField, 'lastAuxId') || candidates[0] || pool[0];
      deck.seenAuxIds = (deck.seenRiddleIds || []).concat(deck.seenFactIds || []).slice(-300);

      let distractors = [];
      let prompt = item.prompt;
      let instruction = 'کدام واژه است؟';
      let title = 'معما';
      if (item.subtype === 'fact') {
        const eraNames = Array.isArray(item.eraNames) && item.eraNames.length >= 4 ? item.eraNames : ERA_NAMES_FALLBACK;
        const others = eraNames.filter(name => normText(name) !== normText(item.answer));
        distractors = shuffle(others, random).slice(0, 3);
        instruction = 'این دانستنی به کدام دوران تاریخی مربوط است؟';
        title = 'دانستنی تاریخی';
      } else {
        const answersPool = Array.isArray(item.answerPool) && item.answerPool.length
          ? item.answerPool
          : pool.filter(c => c.subtype === 'riddle').map(c => c.answer);
        const similar = answersPool.filter(w =>
          normText(w) !== normText(item.answer) && Math.abs(String(w).length - String(item.answer).length) <= 1
        );
        distractors = pickWordDistractors(item.answer, 3, similar.length >= 3 ? similar : answersPool);
        if (distractors.length < 3) {
          const extra = pickWordDistractors(item.answer, 3, ['آینه', 'چراغ', 'باران', 'سفره', 'گلدان', 'کتاب']);
          extra.forEach(w => {
            if (distractors.length < 3 && normText(w) !== normText(item.answer) && distractors.indexOf(w) === -1) {
              distractors.push(w);
            }
          });
        }
        instruction = 'چیستان کدام واژه است؟';
        title = 'معما';
      }
      const answer = String(item.answer);
      distractors = distractors.filter(d => normText(d) !== normText(answer)).slice(0, 3);
      return baseCard('proverb_or_fact', {
        subtype: item.subtype,
        variant: item.subtype,
        source: item.subtype === 'fact' ? 'HistoricalFacts' : 'CharkhDailyRiddles',
        title,
        curatedId: item.id,
        prompt,
        instruction,
        answer,
        correctAnswer: answer,
        distractors,
        options: shuffle([answer].concat(distractors), random)
      });
    }

    function makeChestCard() {
      return baseCard('chest', {
        title: TYPE_TITLES.chest,
        prompt: 'توقف طلایی! صندوقچه را لمس کن و جایزه بگیر',
        instruction: 'صندوقچه را لمس کن',
        reward: CHEST_REWARD,
        answer: null,
        options: [],
        choices: [],
        distractors: []
      });
    }

    function createCardOfType(type) {
      let card;
      switch (type) {
        case 'emoji': card = makeEmojiCard(); break;
        case 'missing': card = makeMissingCard(); break;
        case 'rhyme': card = makeRhymeCard(); break;
        case 'odd': card = makeOddCard(); break;
        case 'proverb_or_fact': {
          deck.pfTurn = safeInt(deck.pfTurn, 0) + 1;
          const preferProverb = deck.pfTurn % 2 === 1; // جفت = ضرب‌المثل، فرد = معما/دانستنی
          if (preferProverb) {
            card = makeProverbCard();
          } else {
            deck.auxTurn = safeInt(deck.auxTurn, 0) + 1;
            card = makeExternalAuxCard(deck.auxTurn % 2 === 1);
            saveDeck();
          }
          break;
        }
        case 'chest': card = makeChestCard(); break;
        default: card = makeEmojiCard(); break;
      }
      return trackCard(card);
    }

    function nextCard() {
      deck.emittedCount = safeInt(deck.emittedCount, 0) + 1;
      if (deck.emittedCount >= deck.nextChestAt) {
        const chest = createCardOfType('chest');
        deck.nextChestAt = deck.emittedCount + randInt(CHEST_MIN_GAP, CHEST_MAX_GAP);
        lastScheduledType = 'chest';
        saveDeck();
        return chest;
      }

      let candidates = typeBag.filter(t => t !== lastScheduledType);
      if (!typeBag.length || !candidates.length) {
        const fresh = shuffle(REGULAR_TYPES, random);
        candidates = fresh.filter(t => t !== lastScheduledType);
        const chosenType = candidates[0];
        typeBag = fresh.filter(t => t !== chosenType);
        lastScheduledType = chosenType;
        saveDeck();
        return createCardOfType(chosenType);
      }

      const chosen = pickRandom(candidates);
      const idx = typeBag.indexOf(chosen);
      if (idx >= 0) typeBag.splice(idx, 1);
      lastScheduledType = chosen;
      saveDeck();
      return createCardOfType(chosen);
    }

    function generateBatch(count, forceType) {
      const n = safeInt(count, 0, 0, 100000);
      const out = [];
      for (let i = 0; i < n; i++) {
        if (forceType) out.push(createCardOfType(forceType));
        else out.push(nextCard());
      }
      return out;
    }

    function getPlayerState() {
      if (opts.state && typeof opts.state === 'object') return opts.state;
      try {
        if (typeof state !== 'undefined' && state && typeof state === 'object') return state;
      } catch (e) { /* بدون state سراسری */ }
      if (root && root.state && typeof root.state === 'object') return root.state;
      return null;
    }

    function playerCoins() {
      const st = getPlayerState();
      if (!st) return null;
      const n = Number(st.coins);
      return Number.isFinite(n) ? Math.floor(n) : 0;
    }

    function getDateKey() {
      return localDayKeyNow();
    }

    function ensureToday() {
      const today = localDayKeyNow();
      if (deck.dateKey !== today) {
        deck.dateKey = today;
        deck.earnedToday = 0;
        saveDeck();
        return true;
      }
      return false;
    }

    function getDailyInfo() {
      const dayChanged = ensureToday();
      const earned = safeInt(deck.earnedToday, 0, 0, DAILY_COIN_CAP);
      return {
        dateKey: deck.dateKey,
        earned,
        earnedToday: earned,
        cap: DAILY_COIN_CAP,
        dailyCap: DAILY_COIN_CAP,
        remaining: Math.max(0, DAILY_COIN_CAP - earned),
        capped: earned >= DAILY_COIN_CAP,
        isCapped: earned >= DAILY_COIN_CAP,
        reset: dayChanged
      };
    }

    function commitRealCoins(amount) {
      const delta = Math.floor(Number(amount) || 0);
      const st = getPlayerState();
      if (delta <= 0 || !st) return playerCoins();
      st.coins = (Number(st.coins) || 0) + delta;
      if (st.practiceSnapshot && typeof st.practiceSnapshot === 'object' && !opts.state) {
        st.practiceSnapshot.coins = (Number(st.practiceSnapshot.coins) || 0) + delta;
      }
      if (!opts.state) {
        try {
          if (typeof flushProgress === 'function') flushProgress();
        } catch (e) { /* ذخیره اختیاری نباید جریان را ببندد */ }
        try {
          if (typeof syncMenuHUD === 'function') syncMenuHUD();
        } catch (e) { /* sync HUD اختیاری */ }
        try {
          if (typeof updatePowerStates === 'function') updatePowerStates();
        } catch (e) { /* اختیاری */ }
      }
      syncCoinDom(st.coins);
      return playerCoins();
    }

    function syncCoinDom(coinsValue) {
      try {
        const docRef = typeof document !== 'undefined' ? document : (root && root.document);
        if (!docRef || typeof docRef.getElementById !== 'function') return;
        const value = typeof coinsValue === 'number' ? coinsValue : (playerCoins() || 0);
        ['hudCoins', 'menuCoinCount', 'reelsCoinCount', 'shopCoinBalance'].forEach(id => {
          const el = docRef.getElementById(id);
          if (el) el.textContent = toFa(value);
        });
      } catch (e) { /* بدون DOM */ }
    }

    function sfxAllowed() {
      const st = getPlayerState();
      if (st && st.soundOn === false) return false;
      try {
        if (typeof sound !== 'undefined' && sound && sound.enabled === false) return false;
      } catch (e) { /* ignore */ }
      return true;
    }

    function emitSfx(kind, streak) {
      if (typeof opts.sfx === 'function') {
        if (sfxAllowed()) {
          try { opts.sfx(kind, streak || 0); } catch (e) { /* ignore */ }
        }
        return;
      }
      if (!sfxAllowed()) return;
      try {
        if (kind === 'win') {
          let played = false;
          if (root && typeof root.playWin === 'function') {
            try { root.playWin(); played = true; } catch (e) { /* ignore */ }
          }
          if (!played && typeof SFX !== 'undefined' && SFX) {
            if (typeof SFX.targetChime === 'function') SFX.targetChime(Math.min(Math.max(streak || 1, 1), 8));
          } else if (!played && root.SFX && typeof root.SFX.targetChime === 'function') {
            root.SFX.targetChime(Math.min(Math.max(streak || 1, 1), 8));
          }
          if (typeof sound !== 'undefined' && sound && typeof sound.playCoin === 'function') sound.playCoin();
          else if (root.sound && typeof root.sound.playCoin === 'function') root.sound.playCoin();
        } else if (kind === 'chest') {
          if (typeof SFX !== 'undefined' && SFX && typeof SFX.piggySparkle === 'function') SFX.piggySparkle();
          else if (root.SFX && typeof root.SFX.piggySparkle === 'function') root.SFX.piggySparkle();
          if (typeof sound !== 'undefined' && sound && typeof sound.playCoin === 'function') sound.playCoin();
          else if (root.sound && typeof root.sound.playCoin === 'function') root.sound.playCoin();
        } else if (kind === 'wrong') {
          if (typeof SFX !== 'undefined' && SFX && typeof SFX.landTick === 'function') SFX.landTick(0);
          else if (root.SFX && typeof root.SFX.landTick === 'function') root.SFX.landTick(0);
          else if (typeof SFX !== 'undefined' && SFX && typeof SFX.tick === 'function') SFX.tick();
        } else {
          if (root && typeof root.playClick === 'function') {
            try { root.playClick(); return; } catch (e) { /* fallback */ }
          }
          if (typeof sound !== 'undefined' && sound && typeof sound.playSnap === 'function') sound.playSnap();
          else if (root.sound && typeof root.sound.playSnap === 'function') root.sound.playSnap();
          else if (typeof SFX !== 'undefined' && SFX && typeof SFX.tick === 'function') SFX.tick();
        }
      } catch (e) { /* صدا هرگز بازی را متوقف نمی‌کند */ }
      if (!opts.state) {
        try {
          if (typeof triggerHaptic === 'function') {
            triggerHaptic(kind === 'win' || kind === 'chest' ? 'success' : (kind === 'wrong' ? 'warning' : 'light'));
          }
        } catch (e) { /* ignore */ }
      }
    }

    function resolveTracked(ref) {
      if (!ref) return null;
      if (typeof ref === 'string') {
        const found = tracked.get(ref);
        return found || null;
      }
      if (typeof ref === 'object' && ref.type) {
        if (ref.uid && tracked.has(ref.uid)) return tracked.get(ref.uid);
        const entry = { card: ref, answered: ref.answered === true, correct: ref.correct === true };
        if (!ref.uid) ref.uid = instancePrefix + (++cardSeq);
        tracked.set(ref.uid, entry);
        return entry;
      }
      return null;
    }

    function summaryState(entry, extra) {
      const info = getDailyInfo();
      return Object.assign({
        streak: deck.streak,
        bestStreak: deck.bestStreak,
        coins: playerCoins(),
        dailyEarned: info.earned,
        earnedToday: info.earned,
        dailyCap: DAILY_COIN_CAP,
        dailyRemaining: info.remaining,
        capReached: info.capped
      }, extra || {}, entry && entry.card ? { answer: entry.card.answer, correctAnswer: entry.card.answer } : {});
    }

    function answer(ref, selected) {
      const entry = resolveTracked(ref);
      if (!entry) return { ok: false, error: 'card_not_found', granted: 0 };
      ensureToday();

      if (entry.answered) {
        return summaryState(entry, {
          ok: false,
          alreadyAnswered: true,
          correct: entry.correct,
          isCorrect: entry.correct,
          chest: entry.card.type === 'chest',
          granted: 0,
          reward: 0,
          capped: false
        });
      }

      if (entry.card.type === 'chest') {
        entry.answered = true;
        entry.correct = true;
        entry.card.answered = true;
        const reward = CHEST_REWARD;
        const remaining = Math.max(0, DAILY_COIN_CAP - deck.earnedToday);
        const granted = Math.min(reward, remaining);
        if (granted > 0) {
          deck.earnedToday += granted;
          commitRealCoins(granted);
        }
        saveDeck();
        emitSfx('chest', deck.streak);
        return summaryState(entry, {
          ok: true,
          alreadyAnswered: false,
          correct: true,
          isCorrect: true,
          chest: true,
          opened: true,
          selected: selected == null ? 'chest' : selected,
          reward,
          granted,
          capped: granted < reward
        });
      }

      const answerText = String(entry.card.answer == null ? '' : entry.card.answer);
      const isCorrect = selected != null && String(selected).trim() === answerText.trim();
      entry.answered = true;
      entry.correct = isCorrect;
      entry.card.answered = true;
      entry.card.correct = isCorrect;

      if (isCorrect) {
        deck.streak = safeInt(deck.streak, 0) + 1;
        if (deck.streak > deck.bestStreak) deck.bestStreak = deck.streak;
        const reward = COIN_REWARD;
        const remaining = Math.max(0, DAILY_COIN_CAP - deck.earnedToday);
        const granted = Math.min(reward, remaining);
        if (granted > 0) {
          deck.earnedToday += granted;
          commitRealCoins(granted);
        }
        saveDeck();
        emitSfx('win', deck.streak);
        return summaryState(entry, {
          ok: true,
          alreadyAnswered: false,
          correct: true,
          isCorrect: true,
          chest: false,
          selected,
          reward,
          granted,
          capped: granted < reward
        });
      }

      deck.streak = 0;
      saveDeck();
      emitSfx('wrong', 0);
      return summaryState(entry, {
        ok: true,
        alreadyAnswered: false,
        correct: false,
        isCorrect: false,
        chest: false,
        selected,
        reward: 0,
        granted: 0,
        capped: false
      });
    }

    return {
      storageKey: STORAGE_KEY,
      dailyCoinCap: DAILY_COIN_CAP,
      coinReward: COIN_REWARD,
      chestReward: CHEST_REWARD,
      nextCard,
      next: nextCard,
      createCardOfType: (type) => createCardOfType(type),
      generateBatch,
      generate: generateBatch,
      answer,
      answerCard: answer,
      openChest: (ref) => answer(ref, 'chest'),
      claimChest: (ref) => answer(ref, 'chest'),
      getDailyInfo,
      getStreak: () => deck.streak,
      getBestStreak: () => deck.bestStreak,
      isVisited: () => deck.visitedReels === true,
      markVisited: () => {
        if (!deck.visitedReels) {
          deck.visitedReels = true;
          saveDeck();
        }
        return true;
      },
      getDeckState: () => JSON.parse(JSON.stringify(deck)),
      saveState: saveDeck,
      reloadState: () => {
        deck = loadDeck();
        return deck;
      },
      resetProgress: (optsReset) => {
        const keepVisited = !!(optsReset && optsReset.keepVisited);
        const visited = deck.visitedReels;
        deck = freshDeck();
        if (keepVisited) deck.visitedReels = visited;
        tracked.clear();
        typeBag = [];
        lastScheduledType = null;
        saveDeck();
        return deck;
      }
    };
  }

  /* ======================================================================
   *  لایه‌ی DOM و نوار عمودی (همه‌ی دسترسی‌ها محافظت‌شده برای VM و مرورگر)
   * ====================================================================*/
  const sharedEngine = createEngine({});

  const ui = {
    bound: false,
    keyBound: false,
    records: [],
    totalAppended: 0,
    currentIndex: 0,
    scrollGuard: false
  };

  function docRef() {
    try {
      if (typeof document !== 'undefined' && document) return document;
    } catch (e) { /* ignore */ }
    return root && root.document ? root.document : null;
  }

  function byId(id) {
    try {
      const d = docRef();
      return d && typeof d.getElementById === 'function' ? d.getElementById(id) : null;
    } catch (e) {
      return null;
    }
  }

  function onEvent(el, type, fn, optsArg) {
    try {
      if (el && typeof el.addEventListener === 'function') {
        el.addEventListener(type, fn, optsArg);
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function addCls(el, cls) {
    try { if (el && el.classList && typeof el.classList.add === 'function') el.classList.add(cls); } catch (e) { /* ignore */ }
  }

  function removeCls(el, cls) {
    try { if (el && el.classList && typeof el.classList.remove === 'function') el.classList.remove(cls); } catch (e) { /* ignore */ }
  }

  function toggleCls(el, cls, force) {
    try {
      if (el && el.classList && typeof el.classList.toggle === 'function') el.classList.toggle(cls, !!force);
    } catch (e) { /* ignore */ }
  }

  function hasCls(el, cls) {
    try { return !!(el && el.classList && el.classList.contains(cls)); } catch (e) { return false; }
  }

  function setAttr(el, name, value) {
    try { if (el && typeof el.setAttribute === 'function') el.setAttribute(name, String(value)); } catch (e) { /* ignore */ }
  }

  function setData(el, key, value) {
    try { if (el && el.dataset) el.dataset[key] = String(value); } catch (e) { /* ignore */ }
  }

  function getData(el, key) {
    try { return el && el.dataset ? el.dataset[key] : undefined; } catch (e) { return undefined; }
  }

  function setText(el, value) {
    try { if (el) el.textContent = String(value == null ? '' : value); } catch (e) { /* ignore */ }
  }

  function makeEl(tag, className, text) {
    const d = docRef();
    if (!d || typeof d.createElement !== 'function') return null;
    let el = null;
    try { el = d.createElement(tag); } catch (e) { return null; }
    if (!el) return null;
    if (className) {
      try { el.className = className; } catch (e) { addCls(el, className); }
    }
    if (text != null) setText(el, text);
    return el;
  }

  function appendSafe(parent, child) {
    try {
      if (parent && child && typeof parent.appendChild === 'function') parent.appendChild(child);
    } catch (e) { /* ignore */ }
  }

  function prefersReducedMotionSafe() {
    try {
      if (typeof window !== 'undefined' && window && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
      }
      if (root && typeof root.matchMedia === 'function') {
        return root.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function getActiveScreenName() {
    try {
      if (typeof activeScreen !== 'undefined' && typeof activeScreen === 'string') return activeScreen;
    } catch (e) { /* ignore */ }
    try { if (typeof root.activeScreen === 'string') return root.activeScreen; } catch (e) { /* ignore */ }
    const screen = byId('screenReels');
    if (hasCls(screen, 'is-active')) return 'reels';
    return '';
  }

  function callShowScreen(name) {
    try {
      if (typeof showScreen === 'function') {
        showScreen(name);
        return true;
      }
    } catch (e) { /* fallback */ }
    try {
      if (root && typeof root.showScreen === 'function') {
        root.showScreen(name);
        return true;
      }
    } catch (e) { /* fallback */ }

    // جایگزین مستقل برای محیط‌های تست بدون ui-input.js
    try {
      const d = docRef();
      if (d && typeof d.getElementById === 'function') {
        ['menu-screen', 'game-screen', 'screenReels'].forEach(id => {
          const el = d.getElementById(id);
          if (!el) return;
          const on = (name === 'menu' && id === 'menu-screen') ||
            (name === 'game' && id === 'game-screen') ||
            (name === 'reels' && id === 'screenReels');
          toggleCls(el, 'is-active', on);
        });
      }
    } catch (e) { /* ignore */ }
    try {
      if (root) {
        try { root.activeScreen = name; } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
    try {
      if (typeof activeScreen !== 'undefined') {
        // eslint-disable-next-line no-undef
        activeScreen = name;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function isSfxGloballyOn() {
    try {
      if (typeof state !== 'undefined' && state && state.soundOn === false) return false;
    } catch (e) { /* ignore */ }
    try {
      if (typeof sound !== 'undefined' && sound && sound.enabled === false) return false;
    } catch (e) { /* ignore */ }
    return true;
  }

  function playUiClick() {
    if (!isSfxGloballyOn()) return;
    try { sharedEngineClickSfx(); } catch (e) { /* ignore */ }
  }

  function sharedEngineClickSfx() {
    try {
      if (root && typeof root.playClick === 'function') { root.playClick(); return; }
    } catch (e) { /* ignore */ }
    try {
      if (typeof sound !== 'undefined' && sound && typeof sound.playSnap === 'function') { sound.playSnap(); return; }
    } catch (e) { /* ignore */ }
    try {
      if (root.sound && typeof root.sound.playSnap === 'function') root.sound.playSnap();
    } catch (e) { /* ignore */ }
  }

  function syncCoinDisplays() {
    try {
      const st = typeof state !== 'undefined' && state ? state : root.state;
      if (st && typeof st.coins === 'number') {
        const value = toFa(st.coins);
        ['hudCoins', 'menuCoinCount', 'reelsCoinCount', 'shopCoinBalance'].forEach(id => {
          const el = byId(id);
          if (el) setText(el, value);
        });
      }
    } catch (e) { /* ignore */ }
  }

  function syncDockBadge() {
    try {
      const visited = sharedEngine.isVisited();
      const dot = byId('dockReelsDot');
      if (dot) {
        try { dot.hidden = visited; } catch (e) { /* ignore */ }
        toggleCls(dot, 'hidden', visited);
        toggleCls(dot, 'is-cleared', visited);
      }
      const btn = byId('dockReelsBtn');
      if (btn) toggleCls(btn, 'has-new', !visited);
      return !visited;
    } catch (e) {
      return false;
    }
  }

  function syncHud() {
    try {
      const streakEl = byId('reelsStreakCount');
      if (streakEl) setText(streakEl, toFa(sharedEngine.getStreak()));
      const streakWrap = byId('reelsStreakPill') || byId('reelsStreakBadge');
      if (streakWrap) {
        toggleCls(streakWrap, 'is-hot', sharedEngine.getStreak() >= 3);
        setAttr(streakWrap, 'aria-label', `استریک ${toFa(sharedEngine.getStreak())}، بهترین رکورد ${toFa(sharedEngine.getBestStreak())}`);
      }
      const bestEl = byId('reelsBestStreak');
      if (bestEl) setText(bestEl, toFa(sharedEngine.getBestStreak()));

      syncCoinDisplays();

      const info = sharedEngine.getDailyInfo();
      const capPill = byId('reelsCapPill');
      const screen = byId('screenReels');
      if (screen) toggleCls(screen, 'is-capped', info.capped);
      if (capPill) {
        capPill.hidden = !info.capped;
        toggleCls(capPill, 'hidden', !info.capped);
        toggleCls(capPill, 'is-visible', info.capped);
      }
      const progressEl = byId('reelsDailyCoins');
      if (progressEl) setText(progressEl, `${toFa(info.earned)}/${toFa(DAILY_COIN_CAP)}`);
      return info;
    } catch (e) {
      return null;
    }
  }

  function setFeedback(rec, message, answerToHighlight) {
    const box = rec && rec.feedbackEl;
    if (!box) return;
    try { box.textContent = ''; } catch (e) { setText(box, message); }
    toggleCls(box, 'is-win', answerToHighlight == null && rec.lastCorrect === true);
    toggleCls(box, 'is-reveal', answerToHighlight != null);
    if (answerToHighlight != null) {
      const prefix = makeEl('span', 'reel-feedback-label', message);
      appendSafe(box, prefix);
      const strong = makeEl('b', 'reel-answer-emerald', answerToHighlight);
      appendSafe(box, strong);
      setAttr(box, 'aria-label', message + ' ' + answerToHighlight);
    } else {
      setText(box, message);
    }
  }

  function buildOptionButton(rec, value) {
    const btn = makeEl('button', 'reel-option', value);
    if (!btn) return null;
    try { btn.type = 'button'; } catch (e) { setAttr(btn, 'type', 'button'); }
    setAttr(btn, 'type', 'button');
    setData(btn, 'value', value);
    setData(btn, 'uid', rec.card.uid);
    addCls(btn, value === rec.card.answer ? 'reel-option--answer' : 'reel-option--alt');
    onEvent(btn, 'click', (ev) => {
      try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch (e) { /* ignore */ }
      handleRecordAnswer(rec, value, btn);
    });
    return btn;
  }

  function buildCardDom(card, logicalIndex) {
    const article = makeEl('article', 'reel-card reel-theme-' + (logicalIndex % 5));
    if (!article) return null;
    setAttr(article, 'data-type', card.type);
    setData(article, 'type', card.type);
    setData(article, 'uid', card.uid);
    setData(article, 'index', logicalIndex);
    setData(article, 'answered', '0');

    const bg = makeEl('div', 'reel-card-bg');
    setAttr(bg, 'aria-hidden', 'true');
    appendSafe(article, bg);

    const frame = makeEl('div', 'reel-card-frame');
    appendSafe(article, frame);

    const topline = makeEl('div', 'reel-card-topline');
    const typePill = makeEl('span', 'reel-type-pill', card.title || TYPE_TITLES[card.type] || '');
    appendSafe(topline, typePill);
    const rewardText = card.type === 'chest' ? `+${toFa(CHEST_REWARD)} سکه هدیه` : `+${toFa(COIN_REWARD)} سکه`;
    const rewardPill = makeEl('span', 'reel-reward-pill', rewardText);
    appendSafe(topline, rewardPill);
    appendSafe(frame, topline);

    const stage = makeEl('div', 'reel-stage reel-stage--' + card.type);
    const instruction = makeEl('p', 'reel-instruction', card.instruction || '');
    appendSafe(stage, instruction);

    const rec = {
      index: logicalIndex,
      card,
      el: article,
      frameEl: frame,
      stageEl: stage,
      optionButtons: [],
      optionsEl: null,
      feedbackEl: null,
      nextBtn: null,
      hintBtn: null,
      hintEl: null,
      chestBtn: null,
      ctaBtn: null,
      answered: false,
      lastCorrect: false
    };

    if (card.type === 'emoji') {
      const emojiBox = makeEl('div', 'reel-emojis', card.emojis || '');
      setAttr(emojiBox, 'dir', 'ltr');
      appendSafe(stage, emojiBox);
      if (card.hint) {
        const hintBtn = makeEl('button', 'reel-hint-toggle', 'راهنمای کوچک');
        try { hintBtn.type = 'button'; } catch (e) { /* ignore */ }
        setAttr(hintBtn, 'type', 'button');
        const hintEl = makeEl('p', 'reel-hint-text', card.hint);
        hintEl.hidden = true;
        addCls(hintEl, 'hidden');
        onEvent(hintBtn, 'click', (ev) => {
          try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch (e) { /* ignore */ }
          const nextHidden = !hintEl.hidden;
          hintEl.hidden = nextHidden;
          toggleCls(hintEl, 'hidden', nextHidden);
        });
        appendSafe(stage, hintBtn);
        appendSafe(stage, hintEl);
        rec.hintBtn = hintBtn;
        rec.hintEl = hintEl;
      }
    } else if (card.type === 'missing') {
      const row = makeEl('div', 'reel-letter-tiles');
      const letters = Array.isArray(card.maskedLetters) ? card.maskedLetters : String(card.pattern || '').split(' ');
      letters.forEach(ch => {
        const tile = makeEl('span', ch === '_' ? 'reel-letter-tile is-blank' : 'reel-letter-tile', ch === '_' ? '_' : ch);
        appendSafe(row, tile);
      });
      appendSafe(stage, row);
    } else if (card.type === 'rhyme') {
      const wordCard = makeEl('div', 'reel-word-showcase');
      const base = makeEl('span', 'reel-base-word', card.baseWord || card.word || '');
      appendSafe(wordCard, base);
      appendSafe(stage, wordCard);
    } else if (card.type === 'proverb_or_fact') {
      if (card.subtype === 'proverb') {
        const box = makeEl('blockquote', 'reel-proverb-box');
        const text = String(card.prompt || '');
        const marker = '____';
        const idx = text.indexOf(marker);
        if (idx !== -1) {
          const before = makeEl('span', '', text.slice(0, idx));
          const blank = makeEl('span', 'reel-blank', marker);
          const after = makeEl('span', '', text.slice(idx + marker.length));
          appendSafe(box, before);
          appendSafe(box, blank);
          appendSafe(box, after);
        } else {
          setText(box, text);
        }
        appendSafe(stage, box);
      } else {
        const box = makeEl('blockquote', card.subtype === 'fact' ? 'reel-fact-box' : 'reel-riddle-box', card.prompt || '');
        appendSafe(stage, box);
        if (card.instruction) {
          // برای معما/دانستنی خطوط راهنما جداگانه و خوانا دیده شوند
          removeCls(instruction, 'reel-instruction');
          addCls(instruction, 'reel-sub-question');
        }
      }
      appendSafe(frame, stage);
    } else if (card.type === 'odd') {
      const oddBadge = makeEl('div', 'reel-odd-hero', '؟');
      setAttr(oddBadge, 'aria-hidden', 'true');
      appendSafe(stage, oddBadge);
      appendSafe(frame, stage);
    } else if (card.type === 'chest') {
      const chestArt = makeEl('div', 'reel-chest-art');
      setAttr(chestArt, 'aria-hidden', 'true');
      try {
        chestArt.innerHTML =
          '<svg viewBox="0 0 48 48" focusable="false" aria-hidden="true"><use href="#icoChestTurq"></use></svg>';
      } catch (e) { setText(chestArt, '👑'); }
      appendSafe(stage, chestArt);
      const chestBtn = makeEl('button', 'reel-chest-open-btn', `باز کردن صندوقچه (+${toFa(CHEST_REWARD)} سکه)`);
      try { chestBtn.type = 'button'; } catch (e) { /* ignore */ }
      setAttr(chestBtn, 'type', 'button');
      onEvent(chestBtn, 'click', (ev) => {
        try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch (e) { /* ignore */ }
        handleRecordAnswer(rec, 'chest', chestBtn);
      });
      appendSafe(stage, chestBtn);
      rec.chestBtn = chestBtn;
      appendSafe(frame, stage);

      const ctaBtn = makeEl('button', 'reel-chest-cta', 'برگرد به مرحله‌ی اصلی 🚀');
      try { ctaBtn.type = 'button'; } catch (e) { /* ignore */ }
      setAttr(ctaBtn, 'type', 'button');
      onEvent(ctaBtn, 'click', (ev) => {
        try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch (e) { /* ignore */ }
        playUiClick();
        returnToStage();
      });
      appendSafe(frame, ctaBtn);
      rec.ctaBtn = ctaBtn;
    }

    if (card.type !== 'chest') {
      if (card.type !== 'proverb_or_fact') appendSafe(frame, stage);
      const options = Array.isArray(card.options) && card.options.length
        ? card.options
        : [card.answer].concat(card.distractors || []);
      const maxLen = options.reduce((m, item) => Math.max(m, String(item || '').length), 0);
      const layoutCls = maxLen > 12 ? 'reel-options reel-options--list' : 'reel-options reel-options--grid';
      const optionsWrap = makeEl('div', layoutCls);
      const optionButtons = [];
      options.forEach(value => {
        const btn = buildOptionButton(rec, value);
        if (btn) {
          optionButtons.push({ el: btn, value: String(value) });
          appendSafe(optionsWrap, btn);
        }
      });
      rec.optionButtons = optionButtons;
      rec.optionsEl = optionsWrap;
      appendSafe(frame, optionsWrap);
    }

    const feedbackEl = makeEl('div', 'reel-feedback', '');
    setAttr(feedbackEl, 'role', 'status');
    setAttr(feedbackEl, 'aria-live', 'polite');
    appendSafe(frame, feedbackEl);
    rec.feedbackEl = feedbackEl;

    const nextBtn = makeEl('button', 'reel-next-hint', 'بکش بالا برای بعدی ↑');
    try { nextBtn.type = 'button'; } catch (e) { /* ignore */ }
    setAttr(nextBtn, 'type', 'button');
    onEvent(nextBtn, 'click', (ev) => {
      try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch (e) { /* ignore */ }
      playUiClick();
      scrollToIndex(ui.currentIndex + 1);
    });
    appendSafe(frame, nextBtn);
    rec.nextBtn = nextBtn;

    return rec;
  }

  function handleRecordAnswer(rec, selected, sourceBtn) {
    if (!rec || rec.answered) {
      return { ok: false, alreadyAnswered: true, granted: 0 };
    }
    const result = sharedEngine.answer(rec.card, selected);
    if (!result || !result.ok) return result;

    rec.answered = true;
    rec.lastCorrect = result.correct === true;
    setData(rec.el, 'answered', '1');
    setData(rec.el, 'correct', String(result.correct));
    addCls(rec.el, 'is-answered');
    addCls(rec.el, result.correct ? 'is-correct-card' : 'is-wrong-card');

    if (rec.card.type === 'chest') {
      if (rec.chestBtn) {
        try { rec.chestBtn.disabled = true; } catch (e) { /* ignore */ }
        setAttr(rec.chestBtn, 'disabled', 'true');
        addCls(rec.chestBtn, 'is-opened');
        setText(rec.chestBtn, 'صندوقچه باز شد ✓');
      }
      const art = rec.stageEl ? rec.stageEl.querySelector('.reel-chest-art') : null;
      addCls(art || rec.stageEl, 'is-opened');
      if (result.granted > 0) {
        const extra = result.capped ? ' • سقف سکه‌ی امروز تکمیل شد' : '';
        setFeedback(rec, `+${toFa(result.granted)} سکه گرفتی!${extra}`, null);
      } else {
        setFeedback(rec, 'صندوقچه باز شد! سقف سکه‌ی امروز کامل است • فردا دوباره', null);
      }
      addCls(rec.ctaBtn, 'is-emphasized');
    } else {
      const answerText = String(rec.card.answer);
      rec.optionButtons.forEach(item => {
        const btn = item.el;
        try { btn.disabled = true; } catch (e) { /* ignore */ }
        setAttr(btn, 'aria-disabled', 'true');
        const isAnswerOption = item.value === answerText;
        if (isAnswerOption) {
          addCls(btn, 'is-correct');
          if (!result.correct) addCls(btn, 'is-revealed');
        } else if (btn === sourceBtn || item.value === String(selected)) {
          addCls(btn, 'is-wrong');
          addCls(btn, 'is-shake');
        } else {
          addCls(btn, 'is-dimmed');
        }
      });
      if (result.correct) {
        if (result.granted > 0) {
          const partialNote = result.capped ? ' • سقف سکه‌ی امروز تکمیل شد' : '';
          setFeedback(rec, `درست بود! +${toFa(result.granted)} سکه${partialNote}`, null);
        } else {
          setFeedback(rec, 'درست بود! سقف سکه‌ی امروز کامل شد • فردا دوباره', null);
        }
      } else {
        setFeedback(rec, 'پاسخ درست: ', answerText);
        if (rec.hintEl && rec.card.hint) {
          try { rec.hintEl.hidden = false; } catch (e) { /* ignore */ }
          removeCls(rec.hintEl, 'hidden');
        }
      }
      // لرزش نرم کارت در پاسخ نادرست (CSS با prefers-reduced-motion غیرفعال می‌شود)
      if (!result.correct && !prefersReducedMotionSafe()) {
        addCls(rec.stageEl, 'reel-soft-shake');
      }
    }

    if (rec.nextBtn) addCls(rec.nextBtn, 'is-highlighted');
    addCls(rec.el, 'has-highlighted-next');
    syncHud();
    syncCoinDisplays();
    return result;
  }

  function appendCards(count) {
    const feed = byId('screenReels');
    if (!feed) return [];
    const cards = sharedEngine.generateBatch(count);
    const created = [];
    cards.forEach(card => {
      const logicalIndex = ui.totalAppended;
      const rec = buildCardDom(card, logicalIndex);
      if (!rec) return;
      appendSafe(feed, rec.el);
      ui.records.push(rec);
      ui.totalAppended += 1;
      created.push(rec);
    });
    return created;
  }

  function getCardHeight() {
    const feed = byId('screenReels');
    let h = feed ? Number(feed.clientHeight) || 0 : 0;
    if (!(h > 0) && ui.records.length && ui.records[0].el) {
      const el = ui.records[0].el;
      h = Number(el.offsetHeight) || 0;
      if (!(h > 0) && typeof el.getBoundingClientRect === 'function') {
        try {
          const r = el.getBoundingClientRect();
          h = r && Number(r.height) || 0;
        } catch (e) { h = 0; }
      }
    }
    if (!(h > 0)) {
      try {
        if (typeof window !== 'undefined' && window.innerHeight) h = Number(window.innerHeight) || 0;
      } catch (e) { h = 0; }
    }
    if (!(h > 0) && root && root.innerHeight) h = Number(root.innerHeight) || 0;
    return h > 0 ? h : 800;
  }

  function removeDomNode(node) {
    if (!node) return;
    try {
      if (typeof node.remove === 'function') {
        node.remove();
        return;
      }
    } catch (e) { /* fallback */ }
    try {
      if (node.parentNode && typeof node.parentNode.removeChild === 'function') node.parentNode.removeChild(node);
    } catch (e) { /* ignore */ }
  }

  function trimOldCards() {
    if (!ui.records.length) return 0;
    const firstIndex = ui.records[0].index;
    const gap = ui.currentIndex - firstIndex;
    if (gap <= TRIM_ABOVE_INDEX_GAP || ui.records.length <= MAX_DOM_CARDS) return 0;
    const drop = Math.min(ui.records.length - 12, ui.currentIndex - firstIndex - KEEP_BEHIND_CARDS);
    if (drop <= 0) return 0;

    const removed = ui.records.splice(0, drop);
    removed.forEach(rec => removeDomNode(rec.el));

    const feed = byId('screenReels');
    const cardH = getCardHeight();
    if (feed && cardH > 0) {
      ui.scrollGuard = true;
      try {
        const currentScroll = Number(feed.scrollTop) || 0;
        feed.scrollTop = Math.max(0, currentScroll - drop * cardH);
      } catch (e) { /* ignore */ }
      ui.scrollGuard = false;
    }
    return drop;
  }

  function ensureNearEndBuffer() {
    if (!ui.records.length) return 0;
    const remainingAfter = ui.totalAppended - 1 - ui.currentIndex;
    if (remainingAfter <= NEAR_END_CARDS) {
      const added = appendCards(APPEND_BATCH);
      return added.length;
    }
    return 0;
  }

  function processScroll() {
    if (ui.scrollGuard) return;
    const feed = byId('screenReels');
    if (!feed || !ui.records.length) return;
    const cardH = getCardHeight();
    const scrollTop = Number(feed.scrollTop) || 0;
    const domIndex = Math.max(0, Math.round(scrollTop / (cardH || 1)));
    const firstLogical = ui.records[0].index;
    const maxLogical = ui.totalAppended - 1;
    const logical = Math.max(firstLogical, Math.min(maxLogical, firstLogical + domIndex));
    ui.currentIndex = logical;
    ensureNearEndBuffer();
    trimOldCards();
  }

  function scrollToIndex(index) {
    const target = Math.max(0, Math.floor(Number(index) || 0));
    let guard = 0;
    while (target >= ui.totalAppended && guard < 50) {
      appendCards(APPEND_BATCH);
      guard += 1;
    }
    ui.currentIndex = target;
    const feed = byId('screenReels');
    const firstLogical = ui.records.length ? ui.records[0].index : 0;
    const domOffset = Math.max(0, target - firstLogical);
    const top = domOffset * getCardHeight();
    if (feed) {
      ui.scrollGuard = true;
      try {
        if (typeof feed.scrollTo === 'function') {
          try {
            // snap لحظه‌ای و دقیق: جلوگیری از تداخل اسکرول نرم پشت‌سرهم با scroll-snap
            feed.scrollTo({ top, left: 0, behavior: 'auto' });
          } catch (e) {
            try { feed.scrollTo(top); } catch (err) { feed.scrollTop = top; }
          }
        } else {
          feed.scrollTop = top;
        }
      } catch (e) {
        try { feed.scrollTop = top; } catch (err) { /* ignore */ }
      }
      ui.scrollGuard = false;
    }
    ensureNearEndBuffer();
    trimOldCards();
    return ui.currentIndex;
  }

  function handleKeydown(e) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (getActiveScreenName() !== 'reels') return false;

    const d = docRef();
    if (d && typeof d.querySelector === 'function') {
      try {
        const openModal = d.querySelector('.q-modal.is-open');
        if (openModal) return false;
      } catch (err) { /* fake DOM بدون querySelector پیشرفته */ }
    }

    const key = e.key;
    if (key === 'Escape' || key === 'Esc') {
      try { if (typeof e.preventDefault === 'function') e.preventDefault(); } catch (err) { /* ignore */ }
      close('menu');
      return true;
    }
    if (key === 'ArrowDown' || key === 'PageDown') {
      try { if (typeof e.preventDefault === 'function') e.preventDefault(); } catch (err) { /* ignore */ }
      scrollToIndex(ui.currentIndex + 1);
      return true;
    }
    if (key === 'ArrowUp' || key === 'PageUp') {
      try { if (typeof e.preventDefault === 'function') e.preventDefault(); } catch (err) { /* ignore */ }
      scrollToIndex(Math.max(0, ui.currentIndex - 1));
      return true;
    }
    return false;
  }

  function ensureBound() {
    if (ui.bound) return true;
    const screen = byId('screenReels');
    if (!screen) return false;
    ui.bound = true;

    const backBtn = byId('reelsBackBtn');
    onEvent(backBtn, 'click', (ev) => {
      try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch (e) { /* ignore */ }
      playUiClick();
      close('menu');
    });

    onEvent(screen, 'scroll', () => { processScroll(); }, { passive: true });

    // پشتیبان چرخ ماوس برای محیط‌هایی که scroll-snap روی wheel ملایم نیست
    onEvent(screen, 'wheel', (ev) => {
      if (!ev || Math.abs(Number(ev.deltaY) || 0) < 28) return;
      // اسکرول بومی CSS snap را اجازه می‌دهیم؛ lazy append در رویداد scroll انجام می‌شود
      processScroll();
    }, { passive: true });

    if (!ui.keyBound) {
      const target = root && typeof root.addEventListener === 'function'
        ? root
        : (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function' ? window : null);
      if (target) {
        onEvent(target, 'keydown', (ev) => { handleKeydown(ev); });
        ui.keyBound = true;
      }
    }
    return true;
  }

  function onScreenEnter() {
    ensureBound();
    sharedEngine.markVisited();
    syncDockBadge();
    const screen = byId('screenReels');
    if (!ui.records.length && screen) {
      ui.currentIndex = 0;
      ui.scrollGuard = true;
      try { screen.scrollTop = 0; } catch (e) { /* ignore */ }
      ui.scrollGuard = false;
      appendCards(INITIAL_BATCH);
    } else if (ui.records.length) {
      ensureNearEndBuffer();
    }
    if (screen && typeof screen.focus === 'function') {
      try { screen.focus({ preventScroll: true }); } catch (e) { try { screen.focus(); } catch (err) { /* ignore */ } }
    }
    syncHud();
    syncCoinDisplays();
    return getFeedSummary();
  }

  function onScreenExit() {
    try { sharedEngine.saveState(); } catch (e) { /* ignore */ }
  }

  function open() {
    callShowScreen('reels');
    return onScreenEnter();
  }

  function openFromLeaveStage() {
    const modal = byId('leaveStageModal');
    if (modal) {
      try {
        if (typeof closeModal === 'function') closeModal(modal);
        else {
          removeCls(modal, 'is-open');
          addCls(modal, 'hidden');
        }
      } catch (e) {
        removeCls(modal, 'is-open');
      }
    }
    callShowScreen('reels');
    return onScreenEnter();
  }

  function close(target) {
    const dest = target === 'game' ? 'game' : 'menu';
    if (dest === 'menu') playUiClick();
    callShowScreen(dest);
    onScreenExit();
    return true;
  }

  function returnToStage() {
    callShowScreen('game');
    onScreenExit();
    return true;
  }

  function answerCard(ref, selected) {
    const rec = ui.records.find(r => r.card === ref || (ref && (r.card.uid === ref || r.card === ref.card)));
    if (rec) {
      let btn = null;
      if (rec.optionButtons) {
        const found = rec.optionButtons.find(item => item.value === String(selected));
        if (found) btn = found.el;
      }
      return handleRecordAnswer(rec, selected, btn);
    }
    const result = sharedEngine.answer(ref, selected);
    syncHud();
    syncCoinDisplays();
    return result;
  }

  function getFeedSummary() {
    return {
      currentIndex: ui.currentIndex,
      domCount: ui.records.length,
      totalAppended: ui.totalAppended,
      firstDomIndex: ui.records.length ? ui.records[0].index : ui.totalAppended,
      types: ui.records.map(r => r.card.type)
    };
  }

  const WordReelsApi = {
    STORAGE_KEY,
    storageKey: STORAGE_KEY,
    DAILY_COIN_CAP,
    dailyCoinCap: DAILY_COIN_CAP,
    COIN_REWARD,
    CHEST_REWARD,
    INITIAL_BATCH,
    APPEND_BATCH,
    NEAR_END_CARDS,
    CARD_TYPES,
    REGULAR_TYPES,
    createEngine,
    createDeck: createEngine,
    createReelsDeck: createEngine,
    engine: sharedEngine,
    deck: sharedEngine,
    getEngine: () => sharedEngine,
    nextCard: () => sharedEngine.nextCard(),
    generateBatch: (count, forceType) => sharedEngine.generateBatch(count, forceType),
    generate: (count, forceType) => sharedEngine.generateBatch(count, forceType),
    createCardOfType: (type) => sharedEngine.createCardOfType(type),
    answer: (ref, selected) => answerCard(ref, selected),
    answerCard,
    open,
    openFromLeaveStage,
    close,
    closeReels: close,
    returnToStage,
    onScreenEnter,
    onScreenExit,
    handleKeydown,
    handleScroll: processScroll,
    processScroll,
    scrollToIndex,
    appendCards,
    appendMore: (count) => appendCards(count || APPEND_BATCH),
    getFeedSummary,
    getRenderedCards: () => ui.records.map(r => r.card),
    getRenderedCardCount: () => ui.records.length,
    getCurrentIndex: () => ui.currentIndex,
    syncHud,
    syncCoinDisplays,
    syncDockBadge
  };

  return WordReelsApi;
});
