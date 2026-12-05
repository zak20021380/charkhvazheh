/* ============================================================================
 *  js/audio.js — procedural Web Audio SFX synthesizer + mute state
 *  ----------------------------------------------------------------------------
 *  Classic script on purpose (no type="module"): the game must keep running from
 *  file:// , plain HTTP and a Capacitor APK with zero CORS issues.
 *  Top-level declarations live in the shared global lexical scope, exactly like
 *  the single inline <script> they came from — load order in index.html matters.
 *  Contents: SoundEngine (snap / bomb / coin) · SFX procedural synthesizer
 *  (tick, targetChime, piggySparkle, victory, landTick, chainChime) · mute icons.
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

  // صدای انفجار بمب
  playBombBlast() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.38);

    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.42);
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

  const isOn = () => state.soundOn === true;

  // یک نت منفرد با پوش (Envelope) نرم
  function voice(freq, opts) {
    const c = ensure();
    if (!c) return;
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

  // ۱) تیک چوبی نرم برای هر قدم لغزش کاشی‌ها در حین کشیدن
  function tick() {
    if (!isOn()) return;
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

  // باز کردن ایمن بافت صوتی در نخستین تعامل کاربر (و بازگردانی پس از تعلیق مرورگر)
  ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach(type => {
    window.addEventListener(type, () => { ensure(); }, { passive: true, capture: true });
  });

  return {
    unlock: ensure,
    context: () => ctx,
    isOn,
    tick,
    targetChime,
    piggySparkle,
    victory,
    victoryFanfare: victory,
    landTick,
    chainChime
  };
})();


function syncSoundIcons() {
  document.getElementById('soundOnIcon').classList.toggle('hidden', !state.soundOn);
  document.getElementById('soundOffIcon').classList.toggle('hidden', state.soundOn);
}
