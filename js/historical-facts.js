/* ============================================================================
 *  js/historical-facts.js — «تاریخِ لقمه‌ای» / Historical Fact bank
 *  ----------------------------------------------------------------------------
 *  40 unique, curated Persian historical facts — 4 per era across the 10 Persian
 *  eras (20 levels each, 200-level campaign).
 *
 *  Selection rule (deterministic, zero repetition across all 200 levels):
 *    Only campaign milestone levels (level % 5 === 0 within 1..200) get a fact:
 *      local stage  5 → fact index 0
 *      local stage 10 → fact index 1
 *      local stage 15 → fact index 2
 *      local stage 20 → fact index 3   (also completes & unlocks the next era)
 *    Non-milestone levels (level % 5 !== 0) and Daily Challenge victories get null.
 *
 *  UMD module (browser global: window.HistoricalFacts, CommonJS: module.exports),
 *  identical in spirit to js/victory-copy.js so it runs from file://, HTTP, APK
 *  WebViews and the plain node:vm test harness with zero bundler involvement.
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HistoricalFacts = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CHAPTER_SIZE = 20;
  const CHAPTER_COUNT = 10;
  const MILESTONE_STEP = 5;
  const MAX_LEVEL = CHAPTER_SIZE * CHAPTER_COUNT; // 200
  const SEEN_STORAGE_KEY = 'charkhvazheh_seen_facts_v1';

  // نام دقیق ۱۰ دوران مطابق ترتیب تاریخی ERAS در js/ui-input.js
  // (مستقل از ERAS تعریف می‌شود تا ترتیب بارگذاری اسکریپت‌ها هرگز به بن‌بست نخورد؛
  //  تطابق ۱۰۰٪ با ERAS.map(e => e.era) در tests/historical-facts.test.cjs بررسی می‌شود)
  const ERA_NAMES = Object.freeze([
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
  ]);

  // ۴۰ دانستنی یکتا (۴ دانستنی برای هر دوران، هر کدام ۷۵ تا ۱۲۵ نویسه)
  const FACTS = Object.freeze([
    // ۰) دوران مادها — مراحل ۱ تا ۲۰
    Object.freeze([
      'به روایت هرودوت، هگمتانه پایتخت مادها هفت دیوار تو در تو داشت که برج‌های آن‌ها سفید، سیاه، ارغوانی و آبی رنگ شده بودند.',
      'هرودوت از شش تیره برای مادها نام می‌برد؛ یکی از آن‌ها «مغ‌ها» بودند که دینیان و آیین‌پژوهان ماد شمرده می‌شدند.',
      'نقش‌های آشور سواران ماد را با کلاه‌های گرد و نرم، کت‌های کوتاه و شلوار چین‌دار نشان می‌دهند؛ لباسی که هخامنشیان هم پذیرفتند.',
      'دژ نوشیجان در نزدیکی همدان از کهن‌ترین دژهای دوران مادهاست و تالار ستون‌دار و معبد آتش مرکزی آن را حفظ کرده است.'
    ]),
    // ۱) دوران هخامنشی — مراحل ۲۱ تا ۴۰
    Object.freeze([
      'چاپارهای هخامنشی در ایستگاه‌های راه شاهی اسب عوض می‌کردند؛ به روایت هرودوت نه برف و نه تاریکی شب مانع تندی آن‌ها می‌شد.',
      'استوانه‌ی کوروش در سال ۱۸۷۹ میلادی از خاک بابل کشف شد و متنش بر روی گل پخته به زبان اکدی و خط میخی نوشته شده است.',
      'راه شاهی از شوش تا سارد حدود ۲۵۰۰ کیلومتر بود؛ به گفته‌ی هرودوت نامه‌های پستی این مسیر را در حدود ۷ روز طی می‌کردند.',
      'لوح‌های گلی پرسپولیس نشان می‌دهند کارگران کاخ‌ها دستمزد و سهمیه‌ی غذایی می‌گرفتند و به مادران باردار هم رزق پرداخت می‌شد.'
    ]),
    // ۲) دوران اشکانیان — مراحل ۴۱ تا ۶۰
    Object.freeze([
      'کمانداران اشکانی در حین عقب‌نشینی اسب، کمان را برمی‌گرداندند و شلیک می‌کردند؛ به این شگرد مشهور «تیر اشکانی» می‌گویند.',
      'در نبرد کراته (۵۳ پیش از میلاد)، اشکانیان شترهایی همراه سپاه داشتند که کیسه‌های تیر حمل می‌کردند تا تیر کمانداران تمام نشود.',
      'کاخ کوه خواجه در سیستان از شاهکارهای اشکانی است که تالارهای طاق‌دار و نقاشی‌های دیواری رنگارنگ آن هنوز هم باقی مانده‌اند.',
      'پشت بسیاری از سکه‌های اشکانی تصویر یک کماندار نشسته با کمان دیده می‌شود؛ نمادی از قدرت سواره‌نظام و تیراندازی ایران.'
    ]),
    // ۳) دوران ساسانی — مراحل ۶۱ تا ۸۰
    Object.freeze([
      'پزشک «برزوئه» به فرمان انوشیروان کتاب «کلیله و دمنه» را از هند آورد و به پهلوی ترجمه کرد؛ شطرنج هم در همین عصر به ایران رسید.',
      'طاق کسری با شیوه‌ی «رگ‌چینی» (چیدن کج آجرهای پخته) ساخته شد؛ به همین دلیل این طاق عظیم بدون داربست چوبی مرکزی بنا شد.',
      'بازی چوگان روی اسب در دربار ساسانی بسیار رایج بود؛ این ورزش ایرانی بعدها به هند رفت و از آنجا به اروپا رسید.',
      'در مرکز دانش جندی‌شاپور، با حمایت انوشیروان ساسانی، آثار پزشکی یونانی، سریانی و هندی گرد آمد و به فارسی میانه ترجمه شد.'
    ]),
    // ۴) دوران صفاریان — مراحل ۸۱ تا ۱۰۰
    Object.freeze([
      'به روایت خواجه نظام‌الملک، یعقوب لیث عربی کم می‌دانست و شعر پارسی را دوست داشت؛ شاعران فارسی در دربارش رونق گرفتند.',
      'یعقوب لیث پیش از پادشاهی از مردم عادی سیستان بود؛ مورخان نام «صفّار» را به دلیل کار او در فلزکاری یا ساختن سپر می‌دانند.',
      'سیستان، سرزمین اصلی قیام یعقوب لیث و پایتخت اولیه‌ی او (زرنج)، همان دیار افسانه‌ای «رستم» در شاهنامه‌ی فردوسی است.',
      'در دوران عمرو لیث، قلمرو صفاریان از سیستان و افغانستان امروزی تا خراسان، فارس، کرمان و نواحی قفقاز گسترش یافت.'
    ]),
    // ۵) دوران سامانیان — مراحل ۱۰۱ تا ۱۲۰
    Object.freeze([
      'رودکی سمرقندی که از کودکی بینایی نداشت، «استاد شعر فارسی» شد؛ به روایت نظامی عروضی، دو خواننده‌ی مجلس شعرهایش را می‌خواندند.',
      'آرامگاه اسماعیل سامانی در بخارا فقط با خشت ساخته شده و نور آفتاب در ساعت‌های مختلف روز روی دیوارهایش نقش‌های تازه می‌سازد.',
      'ابوعلی سینا در ۱۸ سالگی به پاداش درمان امیر سامانی، اجازه یافت از کتابخانه‌ی بزرگ «خزانه‌ی دانش» بخارا کتاب بخواند.',
      'درهم‌های نقره‌ای سامانیان در گنجینه‌های وایکینگ‌ها در سوئد و حتی انگلستان کشف شده‌اند؛ نشان تجارت بسیار دوربرد در آن عصر.'
    ]),
    // ۶) دوران سلجوقیان — مراحل ۱۲۱ تا ۱۴۰
    Object.freeze([
      'تقویم جلالی را عمر خیام و همکارانش در سال ۱۰۷۹ میلادی دربار ملکشاه ساختند؛ این گاه‌شمار در دقت از تقویم گریگوری هم بهتر است.',
      'خواجه نظام‌الملک عمر خیام را به اصفهان دعوت کرد تا در کنار دانشمندان دیگر کار اصلاح گاه‌شماری و رصد ستارگان را پیش ببرند.',
      'مسجد جامع اصفهان از کهن‌ترین مسجدهای ایران است؛ در دوران سلجوقی به سبک چهارایوان توسعه یافت و قرن‌ها پیاپی کامل‌تر شد.',
      'مدارس نظامیه با درآمد زمین‌های وقفی اداره می‌شدند و شاگردان بی‌بضاعت در آن‌ها غذای رایگان و کمک‌هزینه‌ی تحصیلی می‌گرفتند.'
    ]),
    // ۷) دوران صفویه — مراحل ۱۴۱ تا ۱۶۰
    Object.freeze([
      'شاه عباس از بالای عالی‌قاپو بازی چوگان در میدان نقش جهان را تماشا می‌کرد و در اعیاد با دست خود سکه میان مردم پخش می‌کرد.',
      'پل سی‌وسه‌پل اصفهان به فرماندهی اللهوردی‌خان گرجی ساخته شد؛ این پل ۳۳ پایه دارد و ایوان‌هایش همیشه محل گردش مردم بوده است.',
      'شاه عباس شبکه‌ای عظیم از کاروانسراهای شاهی (عباسی) در ایران بنا کرد که در بسیاری از آن‌ها مهمان‌پذیری از مسافران رایگان بود.',
      'در معرق‌کاری صفوی هر تکه کاشی با رنگی جداگانه پخته و مثل پازل کنار هم چیده می‌شد؛ هنری که گنبدهای اصفهان را جاودانه کرد.'
    ]),
    // ۸) دوران افشاریه — مراحل ۱۶۱ تا ۱۸۰
    Object.freeze([
      'الماس «دریای نور» با ۱۸۲ قیراط وزن، از غنیمت‌های نادرشاه از هندوستان است و امروز در موزه‌ی جواهرات ملی ایران نگهداری می‌شود.',
      'در سال ۱۷۳۹ میلادی، نادرشاه در نبرد «کرنال» با مانورهای سریع سواره‌نظام، سپاه عظیم امپراتور مغول هند را در همان روز شکست داد.',
      'نادرشاه برای ساخت ناوگان جنگی در خلیج فارس، کشتی‌های بزرگ را از بندر سورت هند خرید و کشتی‌سازی را در بندر عباس راه انداخت.',
      'نادرشاه سکه‌ی طلایی «نادری» با وزن دقیق ضرب کرد؛ این سکه به قدری معتبر بود که در بازارهای هند هم پول رایج بود.'
    ]),
    // ۹) دوران زندیه — مراحل ۱۸۱ تا ۲۰۰
    Object.freeze([
      'کریم‌خان زند لقب «وکیل‌الرعایا» را برگزید و بر تخت ننشست؛ جهانگرد نایبور می‌گوید او در مجلس پادشاهی‌اش روی فرش می‌نشست.',
      'کریم‌خان زند در سال ۱۷۶۳ میلادی پیمان تجاری با شرکت هند شرقی بست و برای بازرگانان خارجی در بندر بوشهر امتیاز تجاری فراهم کرد.',
      'بازار وکیل شیراز با ملاط «ساروج» ساخته شده است؛ ترکیب آهک، خاک‌رس و خاکستری که سقف‌های آجری آن را در تابستان خنک نگه می‌دارد.',
      'ایوان شرقی مسجد وکیل شیراز ۴۸ ستون سنگی یکپارچه دارد که هر کدام از یک قطعه سنگ بزرگ تراشیده شده‌اند و شیارهای مارپیچ دارند.'
    ])
  ]);

  const ERA_FACTS = FACTS;

  // بانک تخت ۴۰ موردی با شناسه‌ی پایدار برای پیگیری اختیاری موارد دیده‌شده
  const BANK = Object.freeze(
    FACTS.reduce((acc, eraList, eraIndex) => {
      eraList.forEach((text, factIndex) => {
        acc.push(Object.freeze({
          id: 'hf-' + eraIndex + '-' + factIndex,
          eraIndex,
          eraName: ERA_NAMES[eraIndex],
          factIndex,
          text
        }));
      });
      return acc;
    }, [])
  );

  const KNOWN_IDS = new Set(BANK.map(item => item.id));

  function normalizeLevel(level) {
    if (typeof level === 'string' && level.trim() === '') return null;
    const n = Number(level);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LEVEL) return null;
    return n;
  }

  function isMilestoneLevel(level) {
    const lv = normalizeLevel(level);
    return lv !== null && lv % MILESTONE_STEP === 0;
  }

  function chapterIndexForLevel(level) {
    const lv = normalizeLevel(level);
    if (lv === null) return null;
    return Math.min(CHAPTER_COUNT - 1, Math.floor((lv - 1) / CHAPTER_SIZE));
  }

  function formatShareText(factOrText) {
    const raw = factOrText && typeof factOrText === 'object' ? factOrText.text : factOrText;
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return '';
    return '📜 می‌دونستی؟ ' + text + '\n👑 کشف‌شده در بازی چرخ‌واژه';
  }

  /**
   * Milestone helper: returns the era-matched fact for level % 5 === 0 within
   * 1..200, and null for every non-milestone or out-of-campaign level.
   */
  function getMilestoneFact(level) {
    const lv = normalizeLevel(level);
    if (lv === null || lv % MILESTONE_STEP !== 0) return null;
    const eraIndex = chapterIndexForLevel(lv);
    const localStage = ((lv - 1) % CHAPTER_SIZE) + 1; // 5, 10, 15, 20
    const factIndex = Math.floor((localStage - 1) / MILESTONE_STEP); // 0, 1, 2, 3
    const item = BANK[eraIndex * 4 + factIndex];
    if (!item) return null;
    const text = item.text;
    return Object.freeze({
      id: item.id,
      level: lv,
      localStage,
      eraIndex,
      eraName: ERA_NAMES[eraIndex],
      eraLabel: ERA_NAMES[eraIndex],
      factIndex,
      badge: 'دانستنی ' + ERA_NAMES[eraIndex],
      text,
      shareText: formatShareText(text)
    });
  }

  // ── پیگیری اختیاری دانستنی‌های دیده‌شده در localStorage جداگانه ─────────────
  // هیچ فیلدی به state یا charkhvazheh_cache اضافه نمی‌شود و سقف کلید فقط ۴۰ شناسه است.
  function readSeenSet() {
    try {
      const ls = typeof localStorage !== 'undefined' ? localStorage : null;
      if (!ls || typeof ls.getItem !== 'function') return new Set();
      const raw = ls.getItem(SEEN_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter(id => typeof id === 'string' && KNOWN_IDS.has(id)));
    } catch (err) {
      return new Set();
    }
  }

  function writeSeenSet(set) {
    const ids = Array.from(set).slice(-40);
    try {
      const ls = typeof localStorage !== 'undefined' ? localStorage : null;
      if (ls && typeof ls.setItem === 'function') {
        ls.setItem(SEEN_STORAGE_KEY, JSON.stringify(ids));
      }
    } catch (err) { /* حالت خصوصی یا عدم دسترسی ذخیره‌سازی: بی‌صدا نادیده گرفته می‌شود */ }
    return ids;
  }

  function getSeenFactIds() {
    return Array.from(readSeenSet());
  }

  function hasSeenFact(id) {
    return readSeenSet().has(String(id || ''));
  }

  function markFactSeen(id) {
    const key = String(id || '');
    const set = readSeenSet();
    if (KNOWN_IDS.has(key)) set.add(key);
    return writeSeenSet(set);
  }

  function resetSeenFacts() {
    try {
      const ls = typeof localStorage !== 'undefined' ? localStorage : null;
      if (ls && typeof ls.removeItem === 'function') ls.removeItem(SEEN_STORAGE_KEY);
    } catch (err) { /* no-op */ }
  }

  return Object.freeze({
    CHAPTER_SIZE,
    CHAPTER_COUNT,
    MILESTONE_STEP,
    MAX_LEVEL,
    SEEN_STORAGE_KEY,
    ERA_NAMES,
    FACTS,
    ERA_FACTS,
    BANK,
    isMilestoneLevel,
    chapterIndexForLevel,
    getMilestoneFact,
    getFactForLevel: getMilestoneFact,
    formatShareText,
    getSeenFactIds,
    hasSeenFact,
    markFactSeen,
    resetSeenFacts
  });
});
