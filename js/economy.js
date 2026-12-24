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
 * ترتیب نمایش در داک پایین: [چینش مجدد ۱۵] — [راهنما ۲۰] — [کشف واژه ۴۰]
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

/* ── نوار قلک: مقیاسِ transform به‌جای width ─────────────────────────────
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
  document.getElementById('modalPiggyCoins').textContent = `${toPersianNum(state.piggyCount * PIGGY_COIN_VALUE)} سکه`;
  document.getElementById('modalPiggyGauge').setAttribute('aria-valuenow', state.piggyCount);
  const full = state.piggyCount >= PIGGY_CAPACITY;
  document.getElementById('breakPiggyBtn').disabled = !full;
  document.getElementById('modalPiggyRemaining').textContent = full
    ? 'قلک پر شده! وقت باران سکه‌هاست.'
    : `فقط ${toPersianNum(PIGGY_CAPACITY - state.piggyCount)} کلمه اضافه دیگر تا پر شدن قلک!`;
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
  grantEconomyCoins(coins, origin, `قلک شکسته شد! +${toPersianNum(coins)} سکه`, true);
  document.getElementById('hudPiggyText').textContent = `۰/${toPersianNum(PIGGY_CAPACITY)}`;
  document.getElementById('piggyFill').style.transform = piggyFillTransform(0);
  fxShards(origin.x, origin.y, 54);
  if (icon.animate) icon.animate([
    { transform: 'rotate(0) scale(1)', opacity: 1 },
    { transform: 'rotate(-16deg) scale(1.2)', opacity: 1, offset: 0.25 },
    { transform: 'rotate(18deg) scale(0.3)', opacity: 0, offset: 0.55 },
    { transform: 'rotate(0) scale(1)', opacity: 1 }
  ], { duration: 850 });
}


let monetizationSDK = window.GameMonetizationSDK || window.GameMonetization || null;
let adPending = false;
let purchasePending = false;
let cancelAdPreview = null;
let shopCooldownTimer = null;

function syncShopUI() {
  const seconds = Math.max(0, Math.ceil((state.rewardedAdReadyAt - Date.now()) / 1000));
  const busy = adPending || purchasePending;
  const adButton = document.getElementById('rewardedAdBtn');
  adButton.disabled = busy || seconds > 0;
  adButton.setAttribute('aria-busy', String(adPending));
  document.getElementById('rewardedAdBadge').textContent = adPending ? 'در حال پخش…'
    : seconds ? `${toPersianNum(seconds)} ثانیه` : '+۶۰ سکه';
  document.querySelectorAll('#shopModal [data-sku]').forEach(button => {
    button.disabled = busy;
    button.setAttribute('aria-busy', String(purchasePending));
  });
  document.querySelectorAll('[data-purchase-tag]').forEach(tag => {
    tag.textContent = purchasePending ? 'در حال دریافت…' : monetizationSDK ? 'خرید بسته' : 'دریافت آزمایشی';
  });
  document.getElementById('shopModeNote').textContent = monetizationSDK
    ? 'سکه‌ها پس از تأیید خرید به موجودی شما اضافه می‌شوند.'
    : 'خریدها در حالت آزمایشی رایگان هستند.';
  clearTimeout(shopCooldownTimer);
  if (seconds && document.getElementById('shopModal').classList.contains('is-open')) {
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
  if (!Object.prototype.hasOwnProperty.call(COIN_PRODUCTS, sku) || COIN_PRODUCTS[sku] !== coins || purchasePending || adPending) return false;
  purchasePending = true;
  const testMode = !monetizationSDK;
  syncShopUI();
  try {
    const confirmed = testMode || await runNativeMonetization(() => monetizationSDK.purchaseProduct(sku, coins));
    if (!confirmed) {
      showToast('خرید تأیید نشد؛ می‌توانید دوباره امتحان کنید.', 'info');
      return false;
    }
    grantEconomyCoins(coins, economyOrigin(document.querySelector(`#shopModal [data-sku="${sku}"]`)),
      `${testMode ? 'خرید آزمایشی انجام شد!' : 'خرید موفق!'} +${toPersianNum(coins)} سکه`);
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
