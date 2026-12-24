/* ============================================================================
 *  js/economy.js — piggy bank, shop packs, rewarded ads, milestone chests
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: power-up cost table + coin spending · piggy bank modal + shatter
 *  reward · bonus-word banking · coin grants with FX · shop packs ·
 *  window.GameMonetization rewarded-ad bridge (30s cooldown, SDK adapter, 120s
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
function grantEconomyCoins(coins, origin, message, celebration = false) {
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
  showToast(message, 'gold');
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


/* ── فروشگاه شاهانه: منبع یگانه‌ی بسته‌های سکه ─────────────────────────────
 * قیمت‌ها به استارز تلگرام (⭐) هستند و ستون فقرات فروشگاه از همین جدول
 * خوانده می‌شود: COIN_PRODUCTS، برچسب قیمت دکمه‌ها و منطق خرید.
 * SHOP_SANDBOX_MODE فقط وقتی فعال است که SDK پرداخت متصل نباشد؛ در حالت
 * اتصال SDK، خرید واقعی همیشه از مسیر تأیید SDK عبور می‌کند.
 * ======================================================================*/
const SHOP_SANDBOX_MODE = true;

const SHOP_PACKS = Object.freeze([
  Object.freeze({
    id: 'starter_750',
    coins: 750,
    stars: 35,
    title: 'گنجینه‌ی آغازین',
    ribbon: '۲× ارزش • فقط یک‌بار',
    note: 'معادل ۱۸ کشف واژه',
    oneTime: true
  }),
  Object.freeze({ id: 'pack_300', coins: 300, stars: 25, title: 'کیسه طلا' }),
  Object.freeze({
    id: 'pack_1000',
    coins: 1000,
    stars: 65,
    title: 'صندوقچه محبوب',
    badge: 'پرطرفدارترین',
    bonus: '+۱۵٪ هدیه',
    featured: true
  }),
  Object.freeze({
    id: 'pack_2500',
    coins: 2500,
    stars: 125,
    title: 'گنج سلطنتی',
    badge: 'بهترین ارزش',
    bonus: '+۴۰٪ هدیه'
  }),
  Object.freeze({
    id: 'pack_6000',
    coins: 6000,
    stars: 250,
    title: 'خزانه شاهنشاهی',
    bonus: '+۶۵٪ هدیه'
  })
]);

const COIN_PRODUCTS = Object.freeze(
  SHOP_PACKS.reduce((map, pack) => { map[pack.id] = pack.coins; return map; }, {})
);

function getShopPack(sku) {
  return SHOP_PACKS.find(pack => pack.id === sku) || null;
}

function formatShopCoins(n) {
  const digits = String(Math.max(0, Math.floor(Number(n) || 0)));
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '٬').replace(/\d/g, d => PERSIAN_DIGITS[d]);
}

let monetizationSDK = window.GameMonetizationSDK || window.GameMonetization || null;
let adPending = false;
let purchasePending = false;
let cancelAdPreview = null;
let shopCooldownTimer = null;
let shopBalanceAnimating = false;
let shopBalanceFallback = null;
let shopBalanceAnimToken = 0;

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
  const claimed = state.starterPackClaimed === true;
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

function syncShopUI() {
  const seconds = Math.max(0, Math.ceil((state.rewardedAdReadyAt - Date.now()) / 1000));
  const busy = adPending || purchasePending;
  const adButton = document.getElementById('rewardedAdBtn');
  if (adButton) {
    adButton.disabled = busy || seconds > 0;
    adButton.setAttribute('aria-busy', String(adPending));
  }
  const adBadge = document.getElementById('rewardedAdBadge');
  if (adBadge) {
    adBadge.textContent = adPending ? 'در حال پخش…'
      : seconds ? `${toPersianNum(seconds)} ثانیه` : '+۶۰ سکه';
  }
  const starterClaimed = state.starterPackClaimed === true;
  document.querySelectorAll('#shopModal [data-sku]').forEach(button => {
    const pack = getShopPack(button.dataset.sku);
    const claimed = !!(pack && pack.oneTime && starterClaimed);
    button.disabled = busy || claimed;
    button.setAttribute('aria-busy', String(purchasePending));
    if (pack) {
      button.dataset.coins = String(pack.coins);
      const price = button.querySelector('[data-pack-price]');
      if (price) price.textContent = toPersianNum(pack.stars);
      const coins = button.querySelector('[data-pack-coins]');
      if (coins) coins.textContent = formatShopCoins(pack.coins);
    }
  });
  syncStarterPackUI();
  syncShopBalance();
  const modeNote = document.getElementById('shopModeNote');
  if (modeNote) {
    modeNote.textContent = monetizationSDK
      ? 'سکه‌ها پس از تأیید خرید به موجودی شما اضافه می‌شوند.'
      : SHOP_SANDBOX_MODE
        ? 'حالت پیش‌نمایش فعال است • خرید بدون کسر هزینه'
        : 'فروشگاه در حال حاضر در دسترس نیست.';
  }
  clearTimeout(shopCooldownTimer);
  const shopModal = document.getElementById('shopModal');
  if (seconds && shopModal && shopModal.classList.contains('is-open')) {
    shopCooldownTimer = setTimeout(syncShopUI, 250);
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

// SDK adapter contract:
// showRewardedAd(onEarned, onClosedWithoutReward): invoke exactly one callback,
// or return Promise<boolean>. purchaseProduct(sku, coins): return Promise<boolean>
// (true only after the native store verifies the purchase; false on cancellation).
// Attach before load as window.GameMonetizationSDK, or later with attachSDK(adapter).
// The bridge credits coins itself; onReward is a notification, not a credit handler.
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

async function showRewardedAd(onReward) {
  if (adPending || purchasePending || Date.now() < state.rewardedAdReadyAt) return false;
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
    state.rewardedAdReadyAt = Date.now() + AD_COOLDOWN_MS;
    grantEconomyCoins(AD_REWARD, economyOrigin(document.getElementById('rewardedAdBtn')), '+۶۰ سکه هدیه تماشای ویدیو!');
    if (typeof onReward === 'function') {
      try { onReward(AD_REWARD); } catch (error) { console.error('Reward notification failed', error); }
    }
    return true;
  } finally {
    adPending = false;
    syncShopUI();
  }
}

async function purchaseProduct(sku, coins) {
  const pack = getShopPack(sku);
  if (!pack || pack.coins !== coins || purchasePending || adPending) return false;
  if (pack.oneTime && state.starterPackClaimed === true) {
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
    const before = state.coins;
    const button = document.querySelector(`#shopModal [data-sku="${sku}"]`);
    if (pack.oneTime) state.starterPackClaimed = true;
    const message = pack.oneTime
      ? `گنجینه‌ی آغازین گشوده شد! +${toPersianNum(pack.coins)} سکه`
      : sandbox
        ? `بسته گشوده شد! +${toPersianNum(pack.coins)} سکه`
        : `خرید موفق! +${toPersianNum(pack.coins)} سکه`;
    grantEconomyCoins(pack.coins, economyOrigin(button), message);
    sound.playCoin();
    triggerHaptic('success');
    pulseShopCard(button);
    if (pack.oneTime) playStarterClaimed(document.getElementById('shopStarterCard'));
    animateShopBalance(before, state.coins);
    return true;
  } finally {
    purchasePending = false;
    syncShopUI();
  }
}

window.GameMonetization = {
  showRewardedAd,
  purchaseProduct,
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
