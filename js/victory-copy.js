/* ============================================================================
 *  js/victory-copy.js — handcrafted colloquial Persian praise for the victory
 *  celebration. Pure, dependency-free UMD module (browser global: VictoryCopy).
 *
 *  Copy pools are intentionally verbatim. Do not "improve" or paraphrase them:
 *  every line below was written by hand for this game.
 *
 *  Selection priority for campaign wins:
 *    Level 1 tutorial  → SPECIAL_COPY.tutorial
 *    Milestone / chest → MILESTONE_POOL (5-stage chest or L10/L20/L30/L40…)
 *    Bonus words found → BONUS_POOL
 *    Everything else   → GENERAL_POOL
 *
 *  Each praise pool and the mood-chip row use an independent shuffle-bag:
 *  every entry appears once per bag, then the bag reshuffles when empty.
 *  The 16-entry general pool also keeps a 12-draw recency window: before a
 *  draw, any recently seen entry sitting at the front of the bag is swapped
 *  with a safe entry further back. Every item is still used once per bag,
 *  and the same phrase never reappears within the next 12 wins (minimum
 *  gap: 13 wins). The 6-entry pools and the 6 mood chips never repeat
 *  back-to-back.
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VictoryCopy = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function freezeEntries(entries) {
    return Object.freeze(entries.map(entry => Object.freeze({
      title: entry.title,
      sub: entry.sub
    })));
  }

  // ── A. General / Standard Win Pool — 16 entries ───────────────────────────
  const GENERAL_POOL = freezeEntries([
    { title: 'ایول، دمت گرم!', sub: 'این مرحله رو راحت رد کردی.' },
    { title: 'آفرین، چه تمیز!', sub: 'عجب ذهن تیزی داری رفیق.' },
    { title: 'باریکلا!', sub: 'خیلی شیک و مجلسی جمعش کردی.' },
    { title: 'ای‌ول بابا!', sub: 'اصلاً معطلش نکردی، رفتی بعدی.' },
    { title: 'ترکوندی!', sub: 'حروف رو رو هوا شکار کردی.' },
    { title: 'حرف نداری!', sub: 'یه ذره هم گیر نکردی.' },
    { title: 'چه خوب رفتی!', sub: 'مرحله بعدی ببینیم چی کار می‌کنی.' },
    { title: 'دست‌مریزاد!', sub: 'دقیق زدی وسط خال.' },
    { title: 'به به، عالی!', sub: 'کلمه‌ها خودشون تسلیم شدن.' },
    { title: 'عجب سرعتی!', sub: 'چشم بهم زدی تموم شد.' },
    { title: 'خوب اومدی!', sub: 'همین‌جوری پیش بری رکورد می‌زنی.' },
    { title: 'ماشالا به این هوش!', sub: 'همه کلمه‌ها رو دونه دونه پیدا کردی.' },
    { title: 'جمعش کردی!', sub: 'این یکی که برات کاری نداشت.' },
    { title: 'قشنگ بود!', sub: 'روون و بی‌دردسر ردش کردی.' },
    { title: 'خیلی خوب بود!', sub: 'بیا بریم سراغ چالش بعدی.' },
    { title: 'هوشت بیسته!', sub: 'حسابی دستت گرم شده ها.' }
  ]);

  // ── B. Bonus Words Found Pool — 6 entries ────────────────────────────────
  const BONUS_POOL = freezeEntries([
    { title: 'تیزبینِ واقعی!', sub: 'حتی کلمه‌های قایم‌شده رو هم ول نکردی!' },
    { title: 'دایرةالمعارف کی بودی تو؟', sub: 'کلمه‌های اضافه رو هم ردیف کردی!' },
    { title: 'هیچی از دستت در نمیره!', sub: 'با کلمه‌های اضافه حسابت پرپیمون‌تر شد.' },
    { title: 'چشمت عقابه!', sub: 'اون کلمه‌های اضافه رو چجوری دیدی؟' },
    { title: 'دمت گرم، چه دقتی!', sub: 'هم اصلیا رو زدی هم اضافه‌ها رو.' },
    { title: 'شکارچی کلمه‌ای!', sub: 'صندوقچه‌ت با این کلمه‌ها تپل شد.' }
  ]);

  // ── C. 5-Stage Chest / Milestone Pool — 6 entries ────────────────────────
  const MILESTONE_POOL = freezeEntries([
    { title: 'صندوقچه باز شد!', sub: 'حقت بود، اینم جایزه‌ی ویژه‌ی این مرحله.' },
    { title: 'یه پله دیگه رفتی بالا!', sub: 'به این مرحله هم رسیدی، ایول داری!' },
    { title: 'جایزه‌ی تپل گرفتی!', sub: 'صندوقچه‌ی ۵ مرحله‌ای نصیبت شد.' },
    { title: 'رسیدی به گنج!', sub: 'این سکه‌های اضافه نوش جونت.' },
    { title: 'تا اینجا عالی اومدی!', sub: 'کم‌کم داری استاد این بازی می‌شی.' },
    { title: 'پنج تا دیگه رفت تو کیسه!', sub: 'حسابی افتادی روی دورِ برد.' }
  ]);

  // ── D. Compact natural mood chips — 6 chips ───────────────────────────────
  const MOOD_CHIPS = Object.freeze([
    '⚡ سریع و تمیز',
    '🎯 دقیق و بی‌خطا',
    '🧠 ذهنِ تیز',
    '🔥 روی دورِ برد',
    '💎 شکارچی واژه',
    '👑 استادِ جدول'
  ]);

  // ── Special one-off victories (kept alongside, not part of the 28 pool) ───
  const SPECIAL_COPY = Object.freeze({
    tutorial: Object.freeze({
      title: 'ایول، یادش گرفتی!',
      sub: 'حالا دیگه آماده‌ی مراحل اصلی هستی!'
    }),
    daily: Object.freeze({
      title: 'گاوصندوقِ امروز باز شد!',
      sub: 'چالش امروز رو با موفقیت رد کردی!'
    })
  });

  const ALL_PRAISE = Object.freeze([...GENERAL_POOL, ...BONUS_POOL, ...MILESTONE_POOL]);

  /**
   * Shuffle-bag with a recency guard.
   * @param {readonly any[]} items
   * @param {() => number} random
   * @param {number} minGap minimum number of wins between two uses of the
   *   same item. 13 = the last 12 wins can never contain a repeat.
   */
  function createShuffleBag(items, random, minGap) {
    const gap = Math.max(2, Math.floor(Number(minGap) || 2));
    const recentLimit = Math.min(gap - 1, Math.max(0, items.length - 1));
    let bag = [];
    let recent = [];

    function shuffled() {
      const arr = items.slice();
      for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        const swap = arr[i];
        arr[i] = arr[j];
        arr[j] = swap;
      }
      return arr;
    }

    return {
      next() {
        if (!bag.length) bag = shuffled();
        // The front of the bag may be an item seen in the recency window
        // (only possible around a bag boundary). Swap it with the first safe
        // item further back. For the 16-entry pool at most 12 items are ever
        // recent, so a safe item always exists; bag membership is unchanged
        // and every entry is still drawn exactly once before a repeat.
        if (recent.indexOf(bag[0]) !== -1) {
          for (let i = 1; i < bag.length; i += 1) {
            if (recent.indexOf(bag[i]) === -1) {
              const unsafe = bag[0];
              bag[0] = bag[i];
              bag[i] = unsafe;
              break;
            }
          }
        }
        const item = bag.shift();
        recent.push(item);
        if (recent.length > recentLimit) recent.shift();
        return item;
      },
      reset() {
        bag = [];
        recent = [];
      }
    };
  }

  function normalizeSummary(summary) {
    const source = summary && typeof summary === 'object' ? summary : {};
    const level = Math.max(1, Math.floor(Number(source.level) || 1));
    const rawBonus = source.bonusWordsFound != null ? source.bonusWordsFound : source.bonus;
    const bonusWordsFound = Math.max(0, Math.floor(Number(rawBonus) || 0));
    const rawMilestone = source.isChestMilestone != null ? source.isChestMilestone : source.isMilestone;
    return {
      level,
      bonusWordsFound,
      isChestMilestone: !!rawMilestone,
      isMajorMilestone: level >= 10 && level % 10 === 0
    };
  }

  function createSelector(random) {
    const rng = typeof random === 'function' ? random : Math.random;
    const bags = {
      // 13-win gap = the previous 12 wins can never contain the same phrase.
      general: createShuffleBag(GENERAL_POOL, rng, 13),
      bonus: createShuffleBag(BONUS_POOL, rng, 2),
      milestone: createShuffleBag(MILESTONE_POOL, rng, 2)
    };
    const moodBag = createShuffleBag(MOOD_CHIPS, rng, 2);

    function pickPraise(facts) {
      if (facts.level === 1) {
        return { category: 'tutorial', ...SPECIAL_COPY.tutorial };
      }
      if (facts.isChestMilestone || facts.isMajorMilestone) {
        return { category: 'milestone', ...bags.milestone.next() };
      }
      if (facts.bonusWordsFound > 0) {
        return { category: 'bonus', ...bags.bonus.next() };
      }
      return { category: 'general', ...bags.general.next() };
    }

    return {
      /**
       * @param {{ level?: number, bonus?: number, bonusWordsFound?: number,
       *           isMilestone?: boolean, isChestMilestone?: boolean }} summary
       * @returns {{ category: string, title: string, sub: string, chip: string }}
       */
      select(summary) {
        const facts = normalizeSummary(summary);
        const praise = pickPraise(facts);
        return { ...praise, chip: moodBag.next() };
      },
      selectDaily() {
        return { category: 'daily', ...SPECIAL_COPY.daily };
      },
      reset() {
        Object.keys(bags).forEach(key => bags[key].reset());
        moodBag.reset();
      }
    };
  }

  const defaultSelector = createSelector();

  return Object.freeze({
    GENERAL_POOL,
    BONUS_POOL,
    MILESTONE_POOL,
    MOOD_CHIPS,
    SPECIAL_COPY,
    ALL_PRAISE,
    createSelector,
    selectVictoryCopy(summary) {
      return defaultSelector.select(summary);
    },
    selectDailyVictoryCopy() {
      return defaultSelector.selectDaily();
    },
    resetVictoryCopy() {
      defaultSelector.reset();
    }
  });
});
