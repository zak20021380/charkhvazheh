/* ============================================================================
 *  js/audio.js — procedural Web Audio SFX synthesizer + mute state
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: SoundEngine (snap / coin) · SFX procedural synthesizer
 *  (tick, targetChime, piggySparkle, victory, landTick, chainChime) · mute icons
 *  · setSoundEnabled / setHapticsEnabled · triggerHaptic (Telegram + Vibration API)
 * ==========================================================================*/

/********************************************************************
 * ۳. موتور صوتی سنتز شده با Web Audio API
 ********************************************************************/
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  // بافت صوتی مشترک با دستیار SFX (بدون ساخت AudioContext تکراری)
  init() {
    SFX.unlock();
    this.ctx = SFX.context();
  }
  // صدای قفل شدن کاشی در شبکه پس از رها کردن
  playSnap() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.055);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  // صدای سکه و جایزه
  playCoin() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;

    [987.77, 1318.51].forEach((freq, idx) => {
      const now = this.ctx.currentTime + idx * 0.08;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
    });
  }

}

const sound = new SoundEngine();

/********************************************************************
 * ۳.۱ — دستیار صوتی SFX (سنتز رویه‌ای با Web Audio، بدون هیچ فایل صوتی)
 *    همه‌ی صداها به وضعیت state.soundOn احترام می‌گذارند و بافت صوتی
 *    در نخستین لمس/کلیک کاربر به‌صورت ایمن باز می‌شود.
 ********************************************************************/
const SFX = (() => {
  let ctx = null;
  let master = null;

  /* ── بودجه‌ی صدا ────────────────────────────────────────────────────────
   * هر voice یک OscillatorNode + GainNode می‌سازد. در آبشارهای زنجیره‌ای
   * (chainChime + targetChime + landTick هم‌زمان) تعدادشان به چند ده می‌رسید
   * و روی گوشی ترک و افت فریم می‌ساخت. سه سقف اینجا گذاشته شده است:
   *   · تیک کشیدن حداکثر هر ۶۰ms (≈۱۶ در ثانیه)
   *   · سقف نوسان‌سازهای هم‌زمان در هر پنجره‌ی ۱۰۰ms
   *   · ساختِ بافت صوتی پیش از نخستین لمس (prewarm) تا اولین تیک
   *     هیچ ساختِ گران‌قیمتی روی main thread انجام ندهد
   * ====================================================================*/
  const TICK_MIN_GAP_MS = 60;
  const VOICE_WINDOW_MS = 100;
  const VOICE_WINDOW_MAX = 22;
  let lastTickAt = -1e9;
  let voiceWindowAt = -1e9;
  let voiceWindowCount = 0;

  function nowMs() {
    return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  }

  function takeVoiceBudget() {
    const t = nowMs();
    if (t - voiceWindowAt > VOICE_WINDOW_MS) {
      voiceWindowAt = t;
      voiceWindowCount = 0;
    }
    if (voiceWindowCount >= VOICE_WINDOW_MAX) return false;
    voiceWindowCount++;
    return true;
  }

  function ensure() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        ctx = new AudioCtx();
      } catch (e) {
        ctx = null;
        return null;
      }
      master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      const resumed = ctx.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
    return ctx;
  }

  /* ── باز کردن قفل پخش در WebView ─────────────────────────────────────────
   * iOS Safari و WebView تلگرام AudioContext را «suspended» می‌سازند و فقط با
   * یک ژست واقعی کاربر (pointerdown/touchstart/click/keydown) بیدارش می‌کنند.
   * resume() به‌تنهایی در برخی نسخه‌ها کافی نیست: یک بافر یک‌نمونه‌ایِ خاموش
   * هم پخش می‌شود تا مسیر صوتی واقعاً باز شود. هر چهار رویداد در فاز capture
   * شنیده می‌شوند، پس حتی اگر کدی stopPropagation بزند قفل باز می‌شود. */
  const UNLOCK_EVENTS = ['pointerdown', 'touchstart', 'mousedown', 'click', 'keydown'];
  let silentBuffer = null;
  let unlocked = false;

  function unlockAudio() {
    const c = ensure();
    if (!c) return;
    if (unlocked && c.state === 'running') return;
    try {
      if (!silentBuffer) {
        silentBuffer = c.createBuffer(1, 1, 22050);
      }
      const src = c.createBufferSource();
      src.buffer = silentBuffer;
      src.connect(c.destination);
      src.start(0);
      if (c.state === 'running') unlocked = true;
    } catch (e) {
      // ساخت/پخش بافر خاموش در برخی WebViewها ناموفق است؛ resume() کافی است
    }
  }

  // یک‌بار پس از هر تعلیق (تعویق برنامه در پس‌زمینه) قفل دوباره باز می‌شود
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) unlocked = false;
    });
  }

  // ساختِ زودهنگامِ بافت صوتی در زمان بیکاری: هنگام نخستین لمس فقط resume()
  // لازم است (نزدیک به صفر) و اولین تیک کشیدن هرگز استال نمی‌کند.
  function prewarm() {
    if (ctx) return;
    try { ensure(); } catch (e) {}
  }

  const isOn = () => state.soundOn === true;

  // یک نت منفرد با پوش (Envelope) نرم
  function voice(freq, opts) {
    const c = ensure();
    if (!c) return;
    if (!takeVoiceBudget()) return;
    const o = opts || {};
    const t0 = c.currentTime + (o.at || 0);
    const dur = o.dur || 0.3;
    const osc = c.createOscillator();
    const gain = c.createGain();

    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(o.gain || 0.2, t0 + (o.attack || 0.006));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(gain);
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  // صدای فلزی: نوسان‌ساز + فیلتر باندپس (برای کشیدن پیستون، کلیک قفل و زنگ برنجی)
  function metallicVoice(freq, opts) {
    const c = ensure();
    if (!c) return;
    if (!takeVoiceBudget()) return;
    const o = opts || {};
    const t0 = c.currentTime + (o.at || 0);
    const dur = o.dur || 0.2;
    const osc = c.createOscillator();
    const gain = c.createGain();

    osc.type = o.type || 'triangle';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(o.gain || 0.15, t0 + (o.attack || 0.004));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    if (o.filter && typeof c.createBiquadFilter === 'function') {
      const filter = c.createBiquadFilter();
      filter.type = o.filterType || 'bandpass';
      filter.frequency.setValueAtTime(o.filter, t0);
      if (o.filterTo) filter.frequency.exponentialRampToValueAtTime(o.filterTo, t0 + dur);
      filter.Q.value = o.q != null ? o.q : 1.2;
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  // صدای نویز فیلترشده (برای خش خش درِ سنگین و برخورد آهنی) — یک بافر مشترک
  let noiseBuffer = null;
  function noiseVoice(opts) {
    const c = ensure();
    if (!c) return;
    if (!takeVoiceBudget()) return;
    if (typeof c.createBuffer !== 'function' || typeof c.createBufferSource !== 'function') return;
    const o = opts || {};
    const t0 = c.currentTime + (o.at || 0);
    const dur = o.dur || 0.4;
    try {
      if (!noiseBuffer) {
        const len = Math.max(1, Math.floor(c.sampleRate * 1.2));
        noiseBuffer = c.createBuffer(1, len, c.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const gain = c.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(o.gain || 0.12, t0 + (o.attack || 0.02));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      if (typeof c.createBiquadFilter === 'function') {
        const filter = c.createBiquadFilter();
        filter.type = o.filterType || 'bandpass';
        filter.frequency.setValueAtTime(o.filter || 800, t0);
        if (o.filterTo) filter.frequency.exponentialRampToValueAtTime(o.filterTo, t0 + dur);
        filter.Q.value = o.q != null ? o.q : 0.8;
        src.connect(filter);
        filter.connect(gain);
      } else {
        src.connect(gain);
      }
      gain.connect(master);
      src.start(t0);
      src.stop(t0 + dur + 0.03);
    } catch (e) { /* بافر نویز در برخی WebViewها در دسترس نیست */ }
  }

  // ۱) تیک چوبی نرم برای هر قدم لغزش کاشی‌ها در حین کشیدن
  //    (حداکثر هر ۶۰ms: کشیدنِ سریع روی تخته‌ی ۵×۵ ده‌ها تیک پشت‌سرهم می‌ساخت)
  function tick() {
    if (!isOn()) return;
    const t = nowMs();
    if (t - lastTickAt < TICK_MIN_GAP_MS) return;
    lastTickAt = t;
    const jitter = 1 + (Math.random() - 0.5) * 0.07;
    voice(300 * jitter, { type: 'triangle', to: 118 * jitter, dur: 0.055, gain: 0.16, attack: 0.003 });
    voice(820 * jitter, { type: 'sine', to: 420 * jitter, dur: 0.022, gain: 0.05, attack: 0.002 });
  }

  // ۲) زنگوله/ماریمبای سه‌گانه‌ی صعودی برای واژه‌ی هدف (گام بالاتر با کمبو)
  function targetChime(combo = 1, at = 0) {
    if (!isOn()) return;
    const mult = Math.pow(2, Math.min(Math.max(combo - 1, 0), 7) / 12);
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const delay = at + i * 0.075;
      voice(freq * mult, { type: 'sine', dur: 0.42, gain: 0.2, at: delay });
      voice(freq * mult * 2, { type: 'triangle', dur: 0.16, gain: 0.07, at: delay });
      voice(freq * mult * 3.01, { type: 'sine', dur: 0.09, gain: 0.03, at: delay });
    });
  }

  // ۳) درخشش سکه‌ای روشن هنگام رسیدن واژه‌ی جایزه به قلک
  function piggySparkle() {
    if (!isOn()) return;
    [1318.51, 1975.53, 2637.02].forEach((freq, i) => {
      voice(freq, { type: 'sine', dur: 0.2 - i * 0.03, gain: 0.14, at: i * 0.055 });
    });
    voice(3951.07, { type: 'sine', dur: 0.09, gain: 0.05, at: 0.17 });
  }

  // ۴) فنفار چهارنتی و دلگرم‌کننده‌ی پیروزی مرحله
  function victory() {
    if (!isOn()) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const isLast = i === 3;
      voice(freq, { type: 'triangle', dur: isLast ? 0.75 : 0.32, gain: 0.2, at: i * 0.12 });
      voice(freq * 2, { type: 'sine', dur: isLast ? 0.5 : 0.18, gain: 0.07, at: i * 0.12 });
    });
  }

  // ۵) تیک چوبی/ماریمبای نرم هنگام نشستن کاشی‌های هر ستون (پله‌ای و ظریف)
  function landTick(step = 0) {
    if (!isOn()) return;
    const semis = Math.min(Math.max(step, 0), 7);
    const base = 329.63 * Math.pow(2, semis / 12); // E4 به بالا
    voice(base, { type: 'sine', dur: 0.12, gain: 0.085, attack: 0.002 });
    voice(base * 3.98, { type: 'sine', dur: 0.03, gain: 0.028, attack: 0.002 }); // هارمونیک ماریمبا
    voice(210, { type: 'triangle', to: 96, dur: 0.045, gain: 0.05, attack: 0.002 }); // ضربه‌ی چوب
  }

  // ۶) زنگوله‌ی آبشار زنجیره‌ای: هر پله‌ی آبشار یک گام بالاتر
  function chainChime(step = 1, at = 0) {
    if (!isOn()) return;
    const semis = Math.min(Math.max(step, 1), 10);
    const mult = Math.pow(2, semis / 12);
    [659.25, 880, 1174.66].forEach((freq, i) => {
      const delay = at + i * 0.06;
      voice(freq * mult, { type: 'sine', dur: 0.36, gain: 0.16, at: delay });
      voice(freq * mult * 2, { type: 'triangle', dur: 0.14, gain: 0.06, at: delay });
    });
  }

  // ۷) زنگوله‌ی صعودیِ دومینوی پایانی: هر کاشیِ حل‌شده یک پله بالاتر
  const FINALE_SCALE = [
    523.25, 587.33, 659.25, 783.99, 880, 1046.5,
    1174.66, 1318.51, 1567.98, 1760, 2093, 2349.32
  ];
  function finaleChime(step = 0, at = 0) {
    if (!isOn()) return;
    const index = Math.min(Math.max(step, 0), FINALE_SCALE.length - 1);
    const freq = FINALE_SCALE[index];
    voice(freq, { type: 'sine', dur: 0.26, gain: 0.16, at });
    voice(freq * 2, { type: 'triangle', dur: 0.12, gain: 0.06, at });
    voice(freq * 3.01, { type: 'sine', dur: 0.07, gain: 0.025, at });
  }

  // ۸) آکورد رزونانسیِ انفجار ابرنواختر: بمِ میرا + پنجم + خوشه‌ی زنگِ بالا
  function finaleBurstChord(at = 0) {
    if (!isOn()) return;
    voice(98, { type: 'sine', to: 55, dur: 0.7, gain: 0.32, at });
    voice(196, { type: 'triangle', to: 130, dur: 0.5, gain: 0.17, at });
    [523.25, 659.25, 783.99, 1046.5, 1567.98].forEach((freq, i) => {
      const delay = at + i * 0.018;
      voice(freq, { type: 'sine', dur: 0.62, gain: 0.13, at: delay });
      voice(freq * 2, { type: 'sine', dur: 0.3, gain: 0.045, at: delay });
    });
  }

  // ۹) ضربه‌ی کوبه‌ای-زنگوله‌ایِ شلیک واژه‌به‌واژه (هر واژه یک پله بالاتر)
  function finaleSalvo(step = 0, at = 0) {
    if (!isOn()) return;
    const semis = Math.min(Math.max(step, 0), 5);
    const base = 440 * Math.pow(2, semis / 12);
    voice(150, { type: 'triangle', to: 62, dur: 0.16, gain: 0.28, at, attack: 0.002 });   // کوبه‌ی سلطنتی
    voice(base, { type: 'sine', dur: 0.34, gain: 0.17, at });
    voice(base * 1.5, { type: 'sine', dur: 0.26, gain: 0.1, at: at + 0.03 });
    voice(base * 2, { type: 'triangle', dur: 0.14, gain: 0.055, at: at + 0.03 });
  }

  // ۱۰) گرداب مدالیون: گلیساندوی صعودی تا لحظه‌ی فرود + زنگِ تاج
  function finaleVortex(at = 0, flight = 0.72) {
    if (!isOn()) return;
    const dur = Math.max(0.2, flight);
    voice(392, { type: 'sine', to: 1567.98, dur, gain: 0.12, at });
    voice(587.33, { type: 'triangle', to: 2349.32, dur, gain: 0.06, at });
    [1318.51, 1975.53, 2637.02, 3951.07].forEach((freq, i) => {
      voice(freq, { type: 'sine', dur: 0.3 - i * 0.04, gain: 0.14, at: at + dur + i * 0.04 });
    });
  }

  // ۱۱) گاوصندوق شاهانه — عقب‌نشینی پیستون فلزی + کلیک چفت (روشن‌تر از ۱ تا ۳)
  function playVaultBoltUnlock(boltNum = 1) {
    if (!isOn()) return;
    const n = Math.min(3, Math.max(1, Math.floor(Number(boltNum) || 1)));
    const mult = [1, 1.122, 1.26][n - 1];   // ۰، +۲، +۴ نیم‌پرده
    // کشیدن سنگین پیستون فلزی
    metallicVoice(150 * mult, {
      type: 'sawtooth', to: 240 * mult, dur: 0.16, gain: 0.12,
      filter: 520 * mult, filterTo: 1100 * mult, q: 2.2, attack: 0.006
    });
    // کلیک تیز چفت مکانیکی
    metallicVoice(1900 * mult, {
      type: 'square', to: 1200 * mult, dur: 0.035, gain: 0.07,
      filter: 2400 * mult, q: 3, attack: 0.001, at: 0.11
    });
    // زنگ نشستن پیستون
    metallicVoice(880 * mult, {
      type: 'triangle', dur: 0.22, gain: 0.09, filter: 1400 * mult, q: 4, at: 0.12
    });
    metallicVoice(1320 * mult, { type: 'sine', dur: 0.18, gain: 0.05, at: 0.12 });
    if (n >= 2) {
      metallicVoice(1760 * mult, { type: 'sine', dur: 0.2, gain: 0.045, at: 0.16 });
    }
    if (n === 3) {
      [1318.51, 1661.22, 1975.53].forEach((freq, i) => {
        metallicVoice(freq, { type: 'sine', dur: 0.26, gain: 0.055, at: 0.18 + i * 0.05 });
      });
    }
  }

  // ۱۲) باز شدن درِ سنگین گاوصندوق: رهاسازی چفت برنجی + خش خش در + زنگ الماس
  function playVaultDoorOpen() {
    if (!isOn()) return;
    // رهاسازی رزونانسی چفت برنجی
    metallicVoice(110, { type: 'triangle', to: 58, dur: 0.55, gain: 0.24, attack: 0.004 });
    metallicVoice(220, {
      type: 'sawtooth', to: 130, dur: 0.32, gain: 0.08,
      filter: 420, filterTo: 180, q: 2.5
    });
    metallicVoice(1480, {
      type: 'square', to: 900, dur: 0.045, gain: 0.06,
      filter: 2200, q: 3, attack: 0.001, at: 0.02
    });
    // خش خش و ووش درِ سنگین
    noiseVoice({ filter: 260, filterTo: 720, q: 1.1, dur: 0.85, gain: 0.085, attack: 0.12, at: 0.08 });
    metallicVoice(92, {
      type: 'sawtooth', to: 128, dur: 0.8, gain: 0.055,
      filter: 300, filterTo: 520, q: 3.2, attack: 0.1, at: 0.08
    });
    // زنگ کریستالی الماس هنگام باز شدن گنجینه
    [1046.5, 1318.51, 1567.98, 2093, 2637.02].forEach((freq, i) => {
      const at = 0.31 + i * 0.075;
      metallicVoice(freq, { type: 'sine', dur: 0.55, gain: 0.11, at });
      metallicVoice(freq * 2, { type: 'triangle', dur: 0.24, gain: 0.035, at });
    });
    metallicVoice(3951.07, { type: 'sine', dur: 0.3, gain: 0.035, at: 0.82 });
  }

  // ۱۳) رهاسازی زبانه‌ها: «کلانک» سنگین فولادی + فسِ کوتاه هوای فشرده‌ی چفت
  function playVaultUnlatch() {
    if (!isOn()) return;
    metallicVoice(82, { type: 'sine', to: 41, dur: 0.26, gain: 0.3, attack: 0.002 });
    metallicVoice(196, { type: 'square', to: 88, dur: 0.09, gain: 0.09, filter: 640, q: 2, attack: 0.001 });
    metallicVoice(2350, { type: 'square', to: 1500, dur: 0.028, gain: 0.05, filter: 2600, q: 3, attack: 0.001 });
    metallicVoice(523, { type: 'triangle', dur: 0.2, gain: 0.05, filter: 900, q: 6, at: 0.012 });
    noiseVoice({ filter: 3400, filterTo: 900, q: 0.9, dur: 0.3, gain: 0.07, attack: 0.012, at: 0.13 });
  }

  // ۱۴) جرینگِ سکه هنگام نشستن در کپسول؛ هر سکه نیم‌پله زیرتر
  function playVaultCoinClink(step = 0) {
    if (!isOn()) return;
    const mult = Math.pow(2, Math.min(Math.max(step, 0), 11) / 24);
    metallicVoice(2093 * mult, { type: 'triangle', dur: 0.11, gain: 0.085, attack: 0.001 });
    metallicVoice(3135.96 * mult, { type: 'sine', dur: 0.16, gain: 0.055, attack: 0.001, at: 0.014 });
    metallicVoice(5274 * mult, { type: 'sine', dur: 0.05, gain: 0.022, attack: 0.001 });
  }

  // ۱۵) زنگ بلورین الماس‌ها
  function playVaultDiamondChime() {
    if (!isOn()) return;
    [1567.98, 2349.32, 3135.96, 3951.07].forEach((freq, i) => {
      const at = 0.08 + i * 0.065;
      metallicVoice(freq, { type: 'sine', dur: 0.5 - i * 0.06, gain: 0.085, at, attack: 0.002 });
      metallicVoice(freq * 1.006, { type: 'sine', dur: 0.34, gain: 0.03, at, attack: 0.002 });
    });
  }

  // باز کردن ایمن بافت صوتی در نخستین تعامل کاربر (و بازگردانی پس از تعلیق مرورگر)
  UNLOCK_EVENTS.forEach(type => {
    window.addEventListener(type, unlockAudio, { passive: true, capture: true });
  });

  // زنگ تأیید کوتاه و دلنشین هنگام روشن‌شدن صدا
  function confirmChime() {
    if (!isOn()) return;
    unlockAudio();
    [659.25, 987.77].forEach((freq, i) => {
      voice(freq, { type: 'sine', dur: 0.22, gain: 0.16, at: i * 0.07 });
      voice(freq * 2, { type: 'triangle', dur: 0.1, gain: 0.04, at: i * 0.07 });
    });
  }

  return {
    unlock: ensure,
    prewarm,
    context: () => ctx,
    isOn,
    unlockAudio,
    confirmChime,
    tick,
    targetChime,
    piggySparkle,
    victory,
    victoryFanfare: victory,
    landTick,
    chainChime,
    finaleChime,
    finaleBurstChord,
    finaleSalvo,
    finaleVortex,
    playVaultBoltUnlock,
    playVaultDoorOpen,
    playVaultUnlatch,
    playVaultCoinClink,
    playVaultDiamondChime,
    boardFinaleTick: (step = 0, at = 0) => {
      if (!isOn()) return;
      voice(440 * Math.pow(2, Math.max(0, step) / 24), { type: 'sine', dur: 0.09, gain: 0.055, at });
    },
    boardFinaleImpact: (step = 0, at = 0) => finaleSalvo(step, at),
    boardFinaleRise: () => finaleVortex(0, 0.72)
  };
})();


function syncSoundIcons() {
  document.getElementById('soundOnIcon').classList.toggle('hidden', !state.soundOn);
  document.getElementById('soundOffIcon').classList.toggle('hidden', state.soundOn);
}

/* ── وضعیت صدا و لرزش ─────────────────────────────────────────────────────
 *  هر دو پرچم فقط از این دو تابع تغییر می‌کنند تا همیشه یکسان ذخیره شوند:
 *  صدا => state.soundOn + sound.enabled؛ لرزش => state.hapticsEnabled.
 *  خاموش‌کردنِ صدا: همه‌ی صداها در لحظه‌ی پخش isOn() را می‌خوانند، پس هیچ صدای
 *  تازه‌ای آغاز نمی‌شود؛ صداهی که همین حالا در پخش است حداکثر ~۰.۸ ثانیه
 *  طول می‌کشد و خودش به پایان می‌رسد. */
function setSoundEnabled(on) {
  state.soundOn = on === true;
  sound.enabled = state.soundOn;
  syncSoundIcons();
  saveProgress();
  if (typeof syncSettingsUI === 'function') syncSettingsUI();
  return state.soundOn;
}

// روشن‌کردن لرزش: یک پالس تأیید فوری تا کاربر حس کند کار می‌کند
function setHapticsEnabled(on) {
  state.hapticsEnabled = on === true;
  saveProgress();
  if (typeof syncSettingsUI === 'function') syncSettingsUI();
  if (state.hapticsEnabled) triggerHaptic('medium');
  return state.hapticsEnabled;
}

/********************************************************************
 * ۳.۲ — لرزش یکپارچه: Telegram HapticFeedback + Vibration API
 *  اولویت با HapticFeedback بومی تلگرام است؛ در مرورگرهای معمول موبایل
 *  (اندروید) به navigator.vibrate برمی‌گردد. iOS Safari از Vibration API
 *  پشتیبانی نمی‌کند و در آنجا لرزش فقط داخل تلگرام در دسترس است.
 ********************************************************************/
const HAPTIC_PATTERNS = Object.freeze({
  light: [12],
  medium: [22],
  heavy: [40],
  success: [12, 40, 24],
  warning: [18, 50, 18],
  error: [40, 60, 40]
});

// نام‌های مجاز: light | medium | heavy (ضربه) · success | warning | error (اعلان) · selection
function triggerHaptic(kind = 'light') {
  if (!state.hapticsEnabled) return false;
  const name = HAPTIC_PATTERNS[kind] ? kind : (kind === 'selection' ? 'selection' : 'light');
  const tg = window.Telegram && window.Telegram.WebApp;
  const hf = tg && tg.HapticFeedback;
  if (hf) {
    try {
      if (name === 'selection') {
        hf.selectionChanged();
      } else if (name === 'light' || name === 'medium' || name === 'heavy') {
        hf.impactOccurred(name);
      } else {
        hf.notificationOccurred(name);
      }
      return true;
    } catch (e) { /* کلاینت ناسازگار: مسیر جایگزین مرورگر در ادامه */ }
  }
  // iOS Safari از Vibration API پشتیبانی نمی‌کند؛ در آنجا این شاخه بی‌صدا رد می‌شود
  if (typeof navigator !== 'undefined' && navigator && typeof navigator.vibrate === 'function') {
    try {
      const pattern = name === 'selection' ? HAPTIC_PATTERNS.light : HAPTIC_PATTERNS[name];
      navigator.vibrate(pattern);
    } catch (e) {}
  }
  return true;
}

