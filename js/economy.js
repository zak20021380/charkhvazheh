/* ============================================================================
 *  js/economy.js — piggy bank, Royal Shop (Toman catalog · VIP), rewarded ads, milestone chests
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: power-up cost table + coin spending · piggy bank modal + shatter
 *  reward · bonus-word banking · coin grants with FX · SHOP_CATALOG (Cafe Bazaar /
 *  Myket SKUs priced in Toman) · VIP subscription state + real perks · free
 *  letter reveals · rewarded-ad bridge (50 coins, 3/day, SDK adapter, 120s
 *  timeout) · milestone chest claims.
 * ==========================================================================*/

/* ── هزینه‌ی قدرت‌های کمکی: منبع یگانه برای موتور بازی، HUD و دکمه‌ها ─────
 * ترتیب نمایش در داک پایین: [چینش مجدد ۱۵] — [راهنما ۲۰] — [کشف حرف ۴۰]
 * ======================================================================*/
const POWER_UP_COSTS = Object.freeze({
  shuffle: 15,
  hint: 20,
  reveal: 40
});

// برداشت اتمی سکه برای قدرت‌های کمکی: موجودی و ذخیره‌ی بی‌درنگ هم‌زمان
// به‌روز می‌شوند و اگر موجودی کافی نباشد هیچ تغییری رخ نمی‌دهد.
function spendEconomyCoins(cost) {
  const amount = Math.max(0, Math.floor(Number(cost) || 0));
  if (state.coins < amount) return false;
  state.coins -= amount;
  flushProgress();   // تراکنش اقتصادی هرگز به تعویق نمی‌افتد
  return true;
}

/* ── نوار خزانه: مقیاسِ transform به‌جای width ───────────────────────────
 * transition روی width هر فریم چیدمان و رنگ‌آمیزی مجدد نوار را تحمیل می‌کرد.
 * scaleX روی لایه‌ی کامپوزیت‌شده اجرا می‌شود و ظاهر پرشدن دقیقاً همان است
 * (گرادیان هم مثل قبل فقط در بخشِ پرشده دیده می‌شود).
 * جهت پرشدن با transform-origin در CSS تعیین می‌شود.
 * ======================================================================*/
function piggyFillTransform(count) {
  const ratio = Math.max(0, Math.min(1, count / PIGGY_CAPACITY));
  return `scaleX(${ratio.toFixed(4)})`;
}

function syncPiggyModal() {
  const count = document.getElementById('modalPiggyCount');
  if (count) count.textContent = `${toPersianNum(state.piggyCount)}/${toPersianNum(PIGGY_CAPACITY)}`;
  const fill = document.getElementById('modalPiggyFill');
  if (fill) fill.style.transform = piggyFillTransform(state.piggyCount);
  const reward = document.getElementById('modalPiggyCoins');
  if (reward) reward.textContent = `${toPersianNum(PIGGY_CAPACITY * PIGGY_COIN_VALUE)} سکه`;
  const banked = document.getElementById('modalPiggyBanked');
  if (banked) banked.textContent = `${toPersianNum(state.piggyCount * PIGGY_COIN_VALUE)} سکه`;
  const gauge = document.getElementById('modalPiggyGauge');
  if (gauge) gauge.setAttribute('aria-valuenow', state.piggyCount);
  const full = state.piggyCount >= PIGGY_CAPACITY;
  const remaining = Math.max(0, PIGGY_CAPACITY - state.piggyCount);
  const modal = document.getElementById('piggyModal');
  if (modal) {
    modal.classList.toggle('is-ready', full);
    const card = modal.querySelector('.piggy-card');
    if (card) card.classList.toggle('is-ready', full);
  }
  const button = document.getElementById('breakPiggyBtn');
  if (button) {
    button.disabled = !full;
    button.textContent = full
      ? 'گشودن خزانه و دریافت سکه'
      : `تکمیل خزانه (${toPersianNum(remaining)} واژه باقی‌مانده)`;
  }
  const status = document.getElementById('modalPiggyRemaining');
  if (status) status.textContent = full
    ? 'خزانه پر شده! آماده‌ی دریافت گنج هستید.'
    : `فقط ${toPersianNum(remaining)} واژه‌ی اضافه دیگر تا تکمیل خزانه!`;
  const note = document.getElementById('modalPiggyNote');
  if (note) note.textContent = `هر واژه‌ی اضافه، ${toPersianNum(PIGGY_COIN_VALUE)} سکه در خزانه ذخیره می‌کند؛ پس از تکمیل، گنج خود را دریافت کنید.`;
}

// Presentation reservations never delay or mutate the persisted bank balance.
const pendingPiggyFlights = new Set();
function syncPiggyPresentation() {
  const count = Math.max(0, state.piggyCount - pendingPiggyFlights.size);
  document.getElementById('hudPiggyText').textContent = `${toPersianNum(count)}/${toPersianNum(PIGGY_CAPACITY)}`;
  document.getElementById('piggyFill').style.transform = piggyFillTransform(count);
}
function installPiggyPresentation() {
  const renderHUD = updateHUD;
  updateHUD = function () {
    renderHUD();
    syncPiggyPresentation();
  };
}
function reservePiggyFlight(info) {
  if (!info.piggyGain) return null;
  const ticket = {};
  pendingPiggyFlights.add(ticket);
  return ticket;
}
function landPiggyFlight(ticket) {
  if (!ticket || !pendingPiggyFlights.delete(ticket)) return false;
  syncPiggyPresentation();
  return true;
}

function storePiggyBonusWord() {
  if (state.piggyCount >= PIGGY_CAPACITY) return;
  state.piggyCount++;
  flushProgress();   // تراکنش قلک: بی‌درنگ
  if (state.piggyCount === PIGGY_CAPACITY) {
    // بنر خزانه: «خزانه پر شد! (+X سکه)» — هم‌نام با کپسول خزانه‌ی پارسی در سربرگ
    showToast(`خزانه پر شد! (+${toPersianNum(PIGGY_CAPACITY * PIGGY_COIN_VALUE)} سکه)`, 'treasure');
  }
}

function economyOrigin(element) {
  const rect = element && element.getBoundingClientRect();
  return rect && rect.width && rect.height
    ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

// Commit the balance and claim marker together, before any presentation work.
// `toastType` only restyles the message ('royal' for Royal Shop successes).
function grantEconomyCoins(coins, origin, message, celebration = false, toastType = 'gold') {
  state.coins += coins;
  flushProgress();   // تراکنش اقتصادی هرگز به تعویق نمی‌افتد
  document.getElementById('hudCoins').textContent = toPersianNum(state.coins);
  syncMenuHUD();
  updatePowerStates();
  fxCoinBurst(origin);
  if (celebration) {
    fxConfetti(origin);
    SFX.victoryFanfare();
  } else {
    SFX.piggySparkle();
  }
  showToast(message, toastType);
}

function breakPiggyBank() {
  if (state.piggyCount < PIGGY_CAPACITY) return;
  const coins = state.piggyCount * PIGGY_COIN_VALUE;
  const icon = document.getElementById('modalPiggyIcon');
  const origin = economyOrigin(icon);
  state.piggyCount = 0;
  pendingPiggyFlights.clear();
  grantEconomyCoins(coins, origin, `خزانه گشوده شد! +${toPersianNum(coins)} سکه`, true);
  triggerHaptic('success');
  document.getElementById('hudPiggyText').textContent = `۰/${toPersianNum(PIGGY_CAPACITY)}`;
  document.getElementById('piggyFill').style.transform = piggyFillTransform(0);
  syncPiggyModal();
  fxShards(origin.x, origin.y, 54);
  if (icon.animate) icon.animate([
    { transform: 'rotate(0) scale(1)', opacity: 1 },
    { transform: 'rotate(-16deg) scale(1.2)', opacity: 1, offset: 0.25 },
    { transform: 'rotate(18deg) scale(0.3)', opacity: 0, offset: 0.55 },
    { transform: 'rotate(0) scale(1)', opacity: 1 }
  ], { duration: 850 });
}


/* ── فروشگاه زرّین: کاتالوگ یگانه‌ی محصول‌ها (تومان) ──────────────────────
 * همه‌ی پیشنهادها در یک ساختار: SHOP_CATALOG. `sku`ها با کافه‌بازار/مایکت
 * سازگارند و قیمت‌ها به تومان است؛ کارت‌ها، برچسب قیمت و منطق خرید همه از
 * همین جدول خوانده می‌شوند. SHOP_SANDBOX_MODE فقط وقتی فعال است که SDK
 * پرداخت متصل نباشد؛ در حالت اتصال SDK، خرید واقعی همیشه از مسیر تأیید
 * SDK عبور می‌کند.
 * ======================================================================*/
const SHOP_SANDBOX_MODE = true;

// kind: 'vip' (اشتراک) · 'starter' (یک‌باره) · 'coins' (بسته‌ی سکه)
const SHOP_CATALOG = Object.freeze([
  Object.freeze({ sku: 'vip_1m', kind: 'vip', days: 30, toman: 59000, title: '۱ ماهه' }),
  Object.freeze({ sku: 'vip_3m', kind: 'vip', days: 90, toman: 129000, title: '۳ ماهه', badge: '۲۷٪ تخفیف' }),
  Object.freeze({
    sku: 'starter_pack',
    kind: 'starter',
    toman: 29000,
    coins: 750,
    freeReveals: 3,
    title: 'گنجینه‌ی آغازین',
    oneTime: true
  }),
  Object.freeze({ sku: 'coins_400', kind: 'coins', toman: 29000, coins: 400, title: 'کیسه طلا' }),
  Object.freeze({
    sku: 'coins_1200',
    kind: 'coins',
    toman: 69000,
    coins: 1200,
    title: 'صندوقچه محبوب',
    badge: 'پرطرفدارترین',
    bonus: '+۲۰٪ هدیه',
    featured: true
  }),
  Object.freeze({
    sku: 'coins_3500',
    kind: 'coins',
    toman: 149000,
    coins: 3500,
    title: 'خزانه‌ی زرّین',
    badge: 'بهترین ارزش',
    bonus: '+۵۰٪ هدیه'
  })
]);

const SHOP_PRODUCT_MAP = Object.freeze(SHOP_CATALOG.reduce((map, item) => { map[item.sku] = item; return map; }, {}));
const VIP_PLANS = Object.freeze(SHOP_CATALOG.filter(item => item.kind === 'vip'));
// تأیید فروشگاه: تنها بسته‌های سکه (sku ← تعداد سکه)
const COIN_PRODUCTS = Object.freeze(SHOP_CATALOG.reduce((map, item) => {
  if (item.kind === 'coins') map[item.sku] = item.coins;
  return map;
}, {}));

function getShopProduct(sku) {
  return SHOP_PRODUCT_MAP[sku] || null;
}

// عدد با ارقام فارسی و جداکننده‌ی هزارگان (سکه و تومان)
function formatPersianAmount(n) {
  const digits = String(Math.max(0, Math.floor(Number(n) || 0)));
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',').replace(/\d/g, d => PERSIAN_DIGITS[d]);
}

// قیمت تومان: همیشه یک واحد کامل («۵۹,۰۰۰ تومان») — هرگز وسط عدد نمی‌شکند
function formatTomanPrice(toman) {
  return `${formatPersianAmount(toman)} تومان`;
}

/* ── اشتراک زرّین (VIP): وضعیت پایدار + امتیازهای واقعی ──────────────────
 * همه‌ی وعده‌های کارت VIP از همین‌جا عمل می‌شوند: ۱.۵× سکه‌ی مراحل کمپین،
 * حذف تبلیغ میان‌صفحه‌ای، تاج زرین در جدول برترین‌ها و جیره‌ی روزانه.
 * ======================================================================*/
const DAY_MS = 86400000;
const VIP_STAGE_COIN_MULTIPLIER = 1.5;
const VIP_DAILY_RATION = Object.freeze({ coins: 50, freeReveals: 1 });

function getVipExpiry() {
  const at = Number(state.vipExpiresAt);
  return Number.isFinite(at) && at > 0 ? at : 0;
}

function isVipActive(now = Date.now()) {
  return getVipExpiry() > now;
}

function getVipDaysRemaining(now = Date.now()) {
  const left = getVipExpiry() - now;
  return left > 0 ? Math.ceil(left / DAY_MS) : 0;
}

// تمدید روی روزهای باقی‌مانده‌ی اشتراک جاری انباشته می‌شود
function activateVip(days, now = Date.now()) {
  const span = Math.max(1, Math.floor(Number(days) || 0));
  state.vipExpiresAt = Math.max(Number(now) || 0, getVipExpiry()) + span * DAY_MS;
  flushProgress();   // خرید اشتراک هرگز به تعویق نمی‌افتد
  return state.vipExpiresAt;
}

function canClaimVipDailyRation(now = Date.now()) {
  return isVipActive(now) && state.vipLastClaimDate !== localDayKey(new Date(now));
}

// جیره‌ی روزانه: فقط یک‌بار در هر روزِ تقویم محلی (۵۰ سکه + ۱ کشف حرف)
function claimVipDailyRation(now = Date.now()) {
  if (!canClaimVipDailyRation(now)) return null;
  const day = localDayKey(new Date(now));
  state.vipLastClaimDate = day;
  state.coins += VIP_DAILY_RATION.coins;
  state.freeReveals = getFreeReveals() + VIP_DAILY_RATION.freeReveals;
  flushProgress();   // نشانگر دریافت + جایزه با هم روی دیسک می‌نشینند
  return { coins: VIP_DAILY_RATION.coins, freeReveals: VIP_DAILY_RATION.freeReveals, day };
}

// پاداش سکه‌ی پایان مرحله‌ی کمپین: با اشتراک فعال ۱.۵× (گرد‌شده به عدد صحیح)
function getVipStageCoins(baseReward, now = Date.now()) {
  const base = Math.max(0, Math.floor(Number(baseReward) || 0));
  return isVipActive(now) ? Math.round(base * VIP_STAGE_COIN_MULTIPLIER) : base;
}

// قلاب آماده‌ی Tapsell/کافه‌بازار: با اشتراک فعال هیچ تبلیغ میان‌صفحه‌ای پخش نمی‌شود
function areInterstitialAdsDisabled() {
  return isVipActive();
}

// موجودی «کشف حرف» رایگان: گنجینه‌ی آغازین و جیره‌ی روزانه اضافه می‌کنند…
function grantFreeReveals(count) {
  const delta = Math.floor(Number(count));
  if (!Number.isFinite(delta) || delta <= 0) return getFreeReveals();
  state.freeReveals = getFreeReveals() + delta;
  flushProgress();   // تراکنش اقتصادی هرگز به تعویق نمی‌افتد
  return getFreeReveals();
}

// …و «کشف حرف» پیش از خرج ۴۰ سکه، یکی از همین موجودی مصرف می‌کند
function consumeFreeReveal() {
  if (getFreeReveals() <= 0) return false;
  state.freeReveals = getFreeReveals() - 1;
  flushProgress();   // تراکنش اقتصادی هرگز به تعویق نمی‌افتد
  return true;
}

// ویدیوی جایزه‌دار: سقف روزانه بر پایه‌ی تقویم محلی
function getRewardedAdUsesLeft(now = Date.now()) {
  const day = localDayKey(new Date(now));
  const used = state.rewardedAdDay === day ? Math.max(0, Math.floor(Number(state.rewardedAdCount) || 0)) : 0;
  return Math.max(0, REWARDED_AD_DAILY_CAP - used);
}

function countRewardedAdUse(now = Date.now()) {
  const day = localDayKey(new Date(now));
  const used = state.rewardedAdDay === day ? Math.max(0, Math.floor(Number(state.rewardedAdCount) || 0)) : 0;
  state.rewardedAdDay = day;
  state.rewardedAdCount = Math.min(REWARDED_AD_DAILY_CAP, used + 1);
}

let monetizationSDK = window.GameMonetizationSDK || window.GameMonetization || null;
let adPending = false;
let purchasePending = false;
let cancelAdPreview = null;
let shopBalanceAnimating = false;
let shopBalanceFallback = null;
let shopBalanceAnimToken = 0;
// طرح اشتراکِ انتخاب‌شده در سوییچ ۱ ماهه/۳ ماهه و حالت «تمدید»ی کارت VIP فعال
let selectedVipPlan = VIP_PLANS[0].sku;
let vipRenewing = false;

function syncShopBalance() {
  const el = document.getElementById('shopCoinBalance');
  if (!el || shopBalanceAnimating) return;
  el.textContent = toPersianNum(state.coins);
}

// شمارنده‌ی موجودی سربرگ: از مقدار قبلی تا مقدار تازه بالا می‌رود؛ اگر rAF
// در دسترس نباشد یا تب پنهان باشد، تایمر پشتیبان عدد نهایی را تضمین می‌کند.
function animateShopBalance(from, to) {
  const el = document.getElementById('shopCoinBalance');
  if (!el) return;
  const token = ++shopBalanceAnimToken;
  if (shopBalanceFallback) { clearTimeout(shopBalanceFallback); shopBalanceFallback = null; }
  const start = Math.max(0, Math.floor(Number(from) || 0));
  const end = Math.max(0, Math.floor(Number(to) || 0));
  const reduceMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (start === end || reduceMotion || typeof requestAnimationFrame !== 'function') {
    shopBalanceAnimating = false;
    el.textContent = toPersianNum(state.coins);
    return;
  }
  shopBalanceAnimating = true;
  el.textContent = toPersianNum(end);
  const pill = document.getElementById('shopBalancePill');
  if (pill && pill.classList) {
    pill.classList.remove('is-ticking');
    void pill.offsetWidth;
    pill.classList.add('is-ticking');
    setTimeout(() => pill.classList.remove('is-ticking'), 560);
  }
  const t0 = performance.now();
  const duration = 520;
  const finish = () => {
    if (token !== shopBalanceAnimToken) return;
    shopBalanceAnimating = false;
    if (shopBalanceFallback) { clearTimeout(shopBalanceFallback); shopBalanceFallback = null; }
    el.textContent = toPersianNum(state.coins);
  };
  const step = now => {
    if (token !== shopBalanceAnimToken) return;
    const t = Math.min(1, Math.max(0, (now - t0) / duration));
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = toPersianNum(Math.round(start + (end - start) * eased));
    if (t < 1) requestAnimationFrame(step);
    else finish();
  };
  requestAnimationFrame(step);
  shopBalanceFallback = setTimeout(finish, duration + 80);
}

function syncStarterPackUI() {
  const card = document.getElementById('shopStarterCard');
  if (!card) return;
  const claimed = state.starterPackPurchased === true;
  card.classList.toggle('is-claimed', claimed);
  if (claimed) {
    card.setAttribute('aria-hidden', 'true');
    if (!card.classList.contains('is-claiming')) card.hidden = true;
  } else {
    card.hidden = false;
    card.setAttribute('aria-hidden', 'false');
  }
}

function pulseShopCard(button) {
  if (!button || !button.classList) return;
  button.classList.remove('is-burst');
  void button.offsetWidth;
  button.classList.add('is-burst');
  setTimeout(() => button.classList.remove('is-burst'), 760);
}

function playStarterClaimed(card) {
  if (!card || !card.classList) return;
  card.classList.add('is-claimed', 'is-claiming');
  setTimeout(() => {
    card.classList.remove('is-claiming');
    card.hidden = true;
  }, 520);
}

// انیمیشن جایزه‌ی خرید (فقط بصری): بارش سکه‌های زرین از دل کارت + برقِ گذرا
// روی آن؛ تنها transform/opacity — بدون فیلتر سنگین و بدون هیچ صدا.
function playShopReward(host) {
  const mount = document.getElementById('shopScroll');
  if (!host || !mount || typeof document.createElement !== 'function' || !mount.appendChild) return;
  const hostRect = typeof host.getBoundingClientRect === 'function' ? host.getBoundingClientRect() : null;
  const mountRect = typeof mount.getBoundingClientRect === 'function' ? mount.getBoundingClientRect() : null;
  const cx = hostRect && mountRect ? hostRect.left - mountRect.left + hostRect.width / 2 : 120;
  const cy = hostRect && mountRect ? hostRect.top - mountRect.top + hostRect.height / 2 : 120;
  host.classList.remove('is-gleam');
  void host.offsetWidth;
  host.classList.add('is-gleam');
  setTimeout(() => host.classList.remove('is-gleam'), 820);
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 12; i++) {
    const spark = document.createElement('i');
    spark.className = 'shop-spark';
    spark.setAttribute('aria-hidden', 'true');
    spark.style.setProperty('--sx', `${cx}px`);
    spark.style.setProperty('--sy', `${cy}px`);
    spark.style.setProperty('--tx', `${(i % 2 ? 1 : -1) * (26 + (i % 5) * 14)}px`);
    spark.style.setProperty('--ty', `${-34 - (i % 4) * 16}px`);
    spark.style.setProperty('--rot', `${(i % 2 ? 1 : -1) * (120 + i * 30)}deg`);
    spark.style.setProperty('--delay', `${(i % 6) * 28}ms`);
    frag.appendChild(spark);
  }
  mount.appendChild(frag);
  setTimeout(() => {
    // فهرست را پیش از حذف کپی می‌کنیم تا جابه‌جایی اندیس‌ها چیزی را جا نگذارد
    Array.from(mount.children).forEach(child => {
      if (child && child.classList && child.classList.contains('shop-spark')) child.remove();
    });
  }, 1100);
}

// کارت VIP: «پیشنهاد» یا «فعال» (+ حالت تمدید). همه‌ی مقادیر از کاتالوگ خوانده می‌شوند.
function syncVipCardUI(busy) {
  const card = document.getElementById('shopVipCard');
  if (!card) return;
  const active = isVipActive();
  if (!active) vipRenewing = false;
  card.dataset.vip = active ? 'active' : 'offer';
  card.classList.toggle('is-renewing', vipRenewing);

  const titleEl = document.getElementById('shopVipTitle');
  if (titleEl) titleEl.textContent = active ? 'اشتراک زرّین فعال' : 'اشتراک زرّین';

  const plan = getShopProduct(selectedVipPlan) || VIP_PLANS[0];
  document.querySelectorAll('#shopModal [data-plan]').forEach(tab => {
    const tabPlan = getShopProduct(tab.dataset.plan);
    const on = !!tabPlan && tabPlan.sku === plan.sku;
    tab.setAttribute('aria-selected', String(on));
    tab.classList.toggle('is-active', on);
    tab.disabled = busy;
    const badge = tab.querySelector('[data-plan-badge]');
    if (badge) badge.textContent = (tabPlan && tabPlan.badge) || '';   // «۲۷٪ تخفیف» روی طرح ۳ ماهه
  });

  const cta = document.getElementById('shopVipCta');
  if (cta) {
    cta.dataset.sku = plan.sku;
    const ctaText = active ? 'تمدید اشتراک زرّین' : 'فعال‌سازی اشتراک زرّین';
    const label = cta.querySelector('[data-cta-label]');
    if (label) label.textContent = ctaText;
    cta.setAttribute('aria-label', `${ctaText} • ${formatTomanPrice(plan.toman)}`);
  }

  const days = document.getElementById('shopVipDays');
  if (days) days.textContent = `${toPersianNum(getVipDaysRemaining())} روز باقی‌مانده`;

  const claimable = canClaimVipDailyRation();
  const claim = document.getElementById('shopVipClaimBtn');
  if (claim) {
    claim.disabled = busy || !claimable;
    claim.classList.toggle('is-claimed', active && !claimable);
    claim.setAttribute('aria-disabled', String(!claimable));
    // متن ثابت: دکمه‌ی دریافت و قرصِ جایزه هر دو در یک خطِ نشکن کنار هم می‌نشینند
    const label = document.getElementById('shopVipClaimLabel');
    if (label) {
      label.innerHTML = active && !claimable
        ? 'جیره‌ی امروز دریافت شد'
        : `<span class="shop-nowrap">دریافت جیره‌ی امروز</span> <span class="shop-nowrap shop-claim-chip">${toPersianNum(VIP_DAILY_RATION.coins)} سکه • ${toPersianNum(VIP_DAILY_RATION.freeReveals)} کشف</span>`;
    }
  }

  const renew = document.getElementById('shopVipRenewBtn');
  if (renew) {
    renew.disabled = busy;
    renew.textContent = vipRenewing ? 'بازگشت' : 'تمدید اشتراک';
    renew.setAttribute('aria-expanded', String(vipRenewing));
  }
}

function selectVipPlan(sku) {
  const plan = getShopProduct(sku);
  if (!plan || plan.kind !== 'vip' || purchasePending || adPending) return false;
  selectedVipPlan = plan.sku;
  syncShopUI();
  return true;
}

function toggleVipRenewal() {
  if (!isVipActive() || purchasePending || adPending) return false;
  vipRenewing = !vipRenewing;
  syncShopUI();
  return vipRenewing;
}

// جیره‌ی روزانه از کارت VIP: سکه و «کشف حرف» رایگان با هم اعمال می‌شوند
function claimVipRationFromShop() {
  if (purchasePending || adPending) return false;
  const granted = claimVipDailyRation();
  if (!granted) {
    showToast('جیره‌ی امروز را قبلاً دریافت کرده‌اید.', 'info');
    syncShopUI();
    return false;
  }
  const button = document.getElementById('shopVipClaimBtn');
  const before = state.coins - granted.coins;
  // همان هم‌گام‌سازی‌های HUD در grantEconomyCoins — بدون افکت صوتی تازه
  document.getElementById('hudCoins').textContent = toPersianNum(state.coins);
  syncMenuHUD();
  updatePowerStates();
  syncShopUI();
  animateShopBalance(before, state.coins);
  playShopReward(button);
  triggerHaptic('success');
  showToast(`جیره‌ی روزانه دریافت شد! +${toPersianNum(granted.coins)} سکه و ${toPersianNum(granted.freeReveals)} کشف حرف رایگان`, 'royal');
  return true;
}

function syncShopUI() {
  const busy = adPending || purchasePending;
  syncVipCardUI(busy);

  const usesLeft = getRewardedAdUsesLeft();
  const adDone = usesLeft <= 0 && !adPending;
  const adButton = document.getElementById('rewardedAdBtn');
  if (adButton) {
    adButton.disabled = busy || usesLeft <= 0;
    adButton.setAttribute('aria-busy', String(adPending));
    adButton.classList.toggle('is-done', adDone);
  }
  const adBadge = document.getElementById('rewardedAdBadge');
  if (adBadge) {
    adBadge.textContent = adPending ? 'در حال پخش…'
      : usesLeft > 0 ? `+${toPersianNum(REWARDED_AD_COINS)} سکه` : 'تکمیل شد';
  }
  const adLeft = document.getElementById('rewardedAdLeft');
  if (adLeft) {
    adLeft.textContent = `باقی‌مانده امروز: ${toPersianNum(usesLeft)} از ${toPersianNum(REWARDED_AD_DAILY_CAP)}`;
    adLeft.classList.toggle('is-done', adDone);
    const note = document.getElementById('rewardedAdNote');
    if (note) note.textContent = adDone ? '• فردا دوباره فعال می‌شود' : '';
  }

  const starterPurchased = state.starterPackPurchased === true;
  document.querySelectorAll('#shopModal [data-sku]').forEach(button => {
    const product = getShopProduct(button.dataset.sku);
    if (!product) return;
    const claimed = !!product.oneTime && starterPurchased;
    button.disabled = busy || claimed;
    button.setAttribute('aria-busy', String(purchasePending));
    if (product.coins != null) button.dataset.coins = String(product.coins);
    const price = button.querySelector('[data-product-price]');
    if (price) price.textContent = formatTomanPrice(product.toman);
    const coins = button.querySelector('[data-pack-coins]');
    if (coins) coins.textContent = formatPersianAmount(product.coins);
  });
  syncStarterPackUI();
  syncShopBalance();
  const modeNote = document.getElementById('shopModeNote');
  if (modeNote) {
    modeNote.textContent = monetizationSDK
      ? 'پرداخت امن از طریق کافه‌بازار / مایکت'
      : SHOP_SANDBOX_MODE
        ? 'حالت پیش‌نمایش فعال است • خرید بدون کسر هزینه'
        : 'فروشگاه در حال حاضر در دسترس نیست.';
  }
}

function previewRewardedAd() {
  return new Promise(resolve => {
    let elapsed = 0;
    let last = performance.now();
    const finish = earned => {
      clearInterval(timer);
      cancelAdPreview = null;
      closeModal(document.getElementById('rewardedAdModal'));
      resolve(earned);
    };
    document.getElementById('adCountdown').textContent = toPersianNum(3);
    document.getElementById('adProgress').value = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      if (!document.hidden) elapsed += Math.min(now - last, 250);
      last = now;
      document.getElementById('adCountdown').textContent = toPersianNum(Math.max(0, Math.ceil((3000 - elapsed) / 1000)));
      document.getElementById('adProgress').value = Math.min(3, elapsed / 1000);
      if (elapsed >= 3000) finish(true);
    }, 100);
    cancelAdPreview = () => finish(false);
    openModalById('rewardedAdModal');
  });
}

// SDK adapter contract (Cafe Bazaar / Myket billing · Tapsell ads):
// showRewardedAd(onEarned, onClosedWithoutReward): invoke exactly one callback,
// or return Promise<boolean>. purchaseProduct(sku, coins): return Promise<boolean>
// (true only after the native store verifies the purchase; false on cancellation).
// Attach before load as window.GameMonetizationSDK, or later with attachSDK(adapter).
// The bridge credits the purchase itself; onReward is a notification, not a credit handler.
function runNativeMonetization(start) {
  return new Promise(resolve => {
    let settled = false;
    const finish = success => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(success === true);
    };
    const timeout = setTimeout(() => finish(false), 120000);
    try {
      const result = start(() => finish(true), () => finish(false));
      if (result && typeof result.then === 'function') {
        result.then(value => { if (typeof value === 'boolean') finish(value); }, () => finish(false));
      } else if (typeof result === 'boolean') finish(result);
    } catch (error) { finish(false); }
  });
}

// ویدیوی جایزه‌دار: ۵۰ سکه، حداکثر ۳ بار در هر روزِ تقویم محلی
async function showRewardedAd(onReward) {
  if (adPending || purchasePending || getRewardedAdUsesLeft() <= 0) return false;
  adPending = true;
  SFX.unlock();
  syncShopUI();
  try {
    const earned = monetizationSDK
      ? await runNativeMonetization((reward, cancel) => monetizationSDK.showRewardedAd(reward, cancel))
      : await previewRewardedAd();
    if (!earned) {
      showToast('ویدیو کامل نشد؛ هر وقت خواستید دوباره امتحان کنید.', 'info');
      return false;
    }
    countRewardedAdUse();
    grantEconomyCoins(REWARDED_AD_COINS, economyOrigin(document.getElementById('rewardedAdBtn')), `+${toPersianNum(REWARDED_AD_COINS)} سکه هدیه تماشای ویدیو!`);
    if (typeof onReward === 'function') {
      try { onReward(REWARDED_AD_COINS); } catch (error) { console.error('Reward notification failed', error); }
    }
    return true;
  } finally {
    adPending = false;
    syncShopUI();
  }
}

// اعمال خرید تأییدشده: هر نوع محصول جایزه‌ی خودش را می‌دهد و پرچم‌ها با موجودی
// در همان نوشتن روی دیسک می‌نشینند (flush داخل grantEconomyCoins/activateVip)
function grantShopProduct(product, button, sandbox) {
  const origin = economyOrigin(button);
  if (product.kind === 'vip') {
    activateVip(product.days);
    showToast(`اشتراک زرّین فعال شد! (${toPersianNum(product.days)} روز)`, 'royal');
  } else {
    const before = state.coins;
    if (product.oneTime) state.starterPackPurchased = true;
    if (product.freeReveals > 0) state.freeReveals = getFreeReveals() + product.freeReveals;
    const message = product.oneTime
      ? `گنجینه‌ی آغازین گشوده شد! +${toPersianNum(product.coins)} سکه و ${toPersianNum(product.freeReveals)} کشف حرف`
      : sandbox
        ? `بسته گشوده شد! +${toPersianNum(product.coins)} سکه`
        : `خرید موفق! +${toPersianNum(product.coins)} سکه`;
    grantEconomyCoins(product.coins, origin, message, false, 'royal');
    sound.playCoin();
    animateShopBalance(before, state.coins);
  }
  triggerHaptic('success');
  pulseShopCard(button);
  playShopReward(button);
  if (product.oneTime) playStarterClaimed(document.getElementById('shopStarterCard'));
}

async function purchaseProduct(sku, coins) {
  const product = getShopProduct(sku);
  if (!product || purchasePending || adPending) return false;
  // بسته‌ی سکه فقط با همان تعداد سکه‌ی کاتالوگ تأیید می‌شود
  if (coins != null && product.kind === 'coins' && product.coins !== coins) return false;
  if (product.oneTime && state.starterPackPurchased === true) {
    showToast('گنجینه‌ی آغازین قبلاً دریافت شده است.', 'info');
    return false;
  }
  const sandbox = !monetizationSDK && SHOP_SANDBOX_MODE === true;
  if (!monetizationSDK && !sandbox) {
    showToast('فروشگاه در حال حاضر در دسترس نیست.', 'info');
    return false;
  }
  purchasePending = true;
  syncShopUI();
  try {
    const confirmed = sandbox || await runNativeMonetization(() => monetizationSDK.purchaseProduct(sku, coins));
    if (!confirmed) {
      showToast('خرید تأیید نشد؛ می‌توانید دوباره امتحان کنید.', 'info');
      return false;
    }
    grantShopProduct(product, document.querySelector(`#shopModal [data-sku="${sku}"]`), sandbox);
    return true;
  } finally {
    purchasePending = false;
    syncShopUI();
  }
}

window.GameMonetization = {
  showRewardedAd,
  purchaseProduct,
  // قلاب آماده‌ی میزبان (Tapsell/کافه‌بازار/مایکت): پیش از هر تبلیغ میان‌صفحه‌ای پرسیده می‌شود
  areInterstitialAdsDisabled,
  attachSDK(adapter) {
    if (adPending || purchasePending) return false;
    if (adapter !== null && (!adapter || typeof adapter.showRewardedAd !== 'function' || typeof adapter.purchaseProduct !== 'function')) return false;
    monetizationSDK = adapter;
    syncShopUI();
    return true;
  }
};


function onMapClick(e) {
  const chest = e.target.closest('.map-chest');
  if (chest) {
    const chestLevel = Number(chest.dataset.level);
    if (state.claimedChests.includes(chestLevel)) {
      showToast('جایزه این صندوقچه را قبلاً دریافت کرده‌اید.', 'info');
    } else if (chestLevel <= state.level) {
      const origin = economyOrigin(chest);
      state.claimedChests.push(chestLevel);
      grantEconomyCoins(CHEST_REWARD, origin, `صندوقچه مرحله ${toPersianNum(chestLevel)}! +${toPersianNum(CHEST_REWARD)} سکه`, true);
      // درپوشِ صندوقچه با یک پاپِ کوتاه باز می‌شود
      chest.classList.add('is-just-claimed');
      setTimeout(() => chest.classList.remove('is-just-claimed'), 700);
    } else {
      showToast(`با رسیدن به مرحله ${toPersianNum(chestLevel)} این صندوقچه باز می‌شود.`, 'info');
    }
    return;
  }

  const node = e.target.closest('.map-node');
  if (!node) return;
  const level = Number(node.dataset.level);

  if (level < state.level) {
    showToast(`مرحله ${toPersianNum(level)} تکمیل شده است`, 'gold');
  } else if (level === state.level) {
    showScreen('game');
  } else {
    const chapter = ERAS[chapterIndexOf(level)];
    showToast(`ابتدا مراحل قبلی را کامل کن! (${chapter.label})`, 'warn');
  }
}
