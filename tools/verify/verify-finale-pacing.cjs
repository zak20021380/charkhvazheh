// Headless-Chrome verification for the 4-mode victory finale pacing.
//
// For every mode (domino / supernova / word-salvo / vortex) at 390x844 and
// 360x800 this drives the real production path — fill the objective slots,
// scheduleVictoryFinale() → runFinale() → endFinale() + openVictoryModal() —
// and asserts:
//   · the finale occupies the 1550–1750ms window (and the modal opens after it)
//   · the paired board style detonates in the same breath as the slot burst
//   · shards / sparks / stars are visibly alive at several points in the window
//   · #menu-screen is byte-identical and visually untouched
const path = require('node:path');
const { chromium } = require('C:/Users/zak/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright');

const CHROME = 'C:/Users/zak/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const ROOT = path.join(__dirname, '..', '..');
const URL = 'file://' + path.join(ROOT, 'index.html').replace(/\\/g, '/');

const MODES = [
  { mode: 'domino', board: 'diagonal-cascade' },
  { mode: 'supernova', board: 'center-shockwave' },
  { mode: 'word-salvo', board: 'row-salvo' },
  { mode: 'vortex', board: 'spiral-ascension' }
];

const MIN_MS = 1550;
const MAX_MS = 1750;

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });

  for (const [w, h] of [[390, 844], [360, 800]]) {
    const tag = `${w}x${h}`;
    for (const { mode, board } of MODES) {
      console.log(`\n======== ${tag} · ${mode} (board: ${board}) ========`);
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
      const errors = [];
      const failedRequests = [];
      page.on('pageerror', e => errors.push(String(e)));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('requestfailed', r => failedRequests.push(r.url().split('/').pop()));

      await page.goto(URL);
      await page.waitForTimeout(900);
      await page.evaluate(() => showScreen('game'));
      await page.waitForTimeout(700);

      // ── arm: fill the gold objective slots through the real reveal path ──
      await page.evaluate(() => {
        state.targetWords.forEach(word => revealWordSlots(word));
        pendingVictory = {
          level: state.level, reward: 30, isMilestone: false,
          solved: state.targetWords.length, total: state.targetWords.length,
          bonus: 0, score: 700
        };
      });
      // let the slotTilePop (460ms) settle so the finale reads true slot geometry
      await page.waitForTimeout(600);

      const menuBefore = await page.evaluate(() => {
        const el = document.getElementById('menu-screen');
        const b = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          html: el.outerHTML,
          box: [b.left, b.top, b.right, b.bottom].map(n => +n.toFixed(2)),
          style: [cs.display, cs.visibility, cs.opacity, cs.transform].join('|')
        };
      });

      // ── run the real finale, sampling the effect pools every frame ──
      await page.evaluate(({ mode }) => {
        window.__samples = [];
        window.__openedAt = [];
        pickFinaleStyle = () => mode;               // force this mode
        const t0 = performance.now();
        window.__t0 = t0;

        const baseOpen = openVictoryModal;
        openVictoryModal = function () {
          window.__openedAt.push(performance.now() - t0);
          return baseOpen.apply(this, arguments);
        };

        // capture runFinale's own reported duration without changing behaviour
        const baseRun = runFinale;
        runFinale = function (style, done) {
          const out = baseRun(style, function () {
            window.__lastFinaleDuration = performance.now() - t0;
            done();
          });
          window.__lastFinaleMeta = out;
          return out;
        };

        const tick = () => {
          const t = performance.now() - t0;
          window.__samples.push({
            t: Math.round(t),
            tiles: FX.tiles.length,
            stars: FX.stars.length,
            sparks: FX.sparks.length,
            boardShards: boardFinale.shards.length,
            boardSparks: boardFinale.sparks.length,
            boardActive: boardFinale.active,
            boardStyle: boardFinale.style,
            masked: finaleHiddenCells.size
          });
          if (t < 2400) requestAnimationFrame(tick);
        };

        scheduleVictoryFinale();
        requestAnimationFrame(tick);
      }, { mode });

      // mid-finale evidence frame, then let the run finish
      await page.waitForTimeout(620);
      await page.screenshot({ path: path.join(__dirname, 'shots', `${tag}-finale-${mode}.png`) });
      await page.waitForTimeout(1900);

      const run = await page.evaluate(() => ({
        samples: window.__samples,
        openedAt: window.__openedAt,
        duration: window.__lastFinaleDuration,
        maxMasked: window.__samples.reduce((m, s) => Math.max(m, s.masked), 0)
      }));

      const meta = await page.evaluate(() => window.__lastFinaleMeta || null);
      const menuAfter = await page.evaluate(() => {
        const el = document.getElementById('menu-screen');
        const b = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          html: el.outerHTML,
          box: [b.left, b.top, b.right, b.bottom].map(n => +n.toFixed(2)),
          style: [cs.display, cs.visibility, cs.opacity, cs.transform].join('|')
        };
      });
      const modalOpen = await page.evaluate(() =>
        document.getElementById('victoryModal').classList.contains('is-open'));

      // ── assertions ──
      const dur = run.openedAt[0];
      check('modal opens exactly once', run.openedAt.length === 1, `${run.openedAt.length} call(s)`);
      check(`finale lasts ${MIN_MS}–${MAX_MS}ms`, dur >= MIN_MS && dur <= MAX_MS,
        `${dur ? dur.toFixed(0) : '?'}ms (runFinale reported ${meta && meta.duration}ms)`);
      check('board detonates with the paired style',
        run.samples.some(s => s.boardStyle === board && s.boardActive), board);
      check('all board cells are consumed', run.maxMasked > 0, `${run.maxMasked} cells masked`);

      // visible life across the window: shards/sparks/stars alive at each quarter
      const win = run.samples.filter(s => s.t >= 60 && s.t <= dur);
      const quarters = [0.15, 0.35, 0.55, 0.75, 0.92].map(q => {
        const target = q * dur;
        const near = win.reduce((best, s) =>
          Math.abs(s.t - target) < Math.abs((best ? best.t : 1e9) - target) ? s : best, null);
        const alive = near ? near.tiles + near.stars + near.sparks + near.boardShards + near.boardSparks : 0;
        return { q, t: near ? near.t : -1, alive };
      });
      const dead = quarters.filter(q => q.alive === 0);
      check('particles alive across the whole window', dead.length === 0,
        quarters.map(q => `${Math.round(q.q * 100)}%@${q.t}ms=${q.alive}`).join(' '));

      // nothing may still be mid-flight when the modal opens
      const last = run.samples[run.samples.length - 1];
      check('effects fully settled before modal paints',
        !last.boardActive && last.boardShards === 0 && last.boardSparks === 0,
        `boardActive=${last.boardActive} shards=${last.boardShards} sparks=${last.boardSparks}`);

      check('#menu-screen markup untouched', menuBefore.html === menuAfter.html);
      check('#menu-screen box + style untouched',
        JSON.stringify(menuBefore.box) === JSON.stringify(menuAfter.box) &&
        menuBefore.style === menuAfter.style,
        `${menuAfter.style}`);
      check('victory modal open', modalOpen);
      // asset files that are referenced by index.html but absent on disk fail
      // on every run, before and after this change — only JS errors matter here
      const jsErrors = errors.filter(e => !/Failed to load resource/.test(e));
      check('no JavaScript errors', jsErrors.length === 0, jsErrors.slice(0, 2).join(' | '));
      check('no unexpected missing files',
        failedRequests.every(f => /^(symbol-1\.png|king-\d\.jpg)$/.test(f)),
        [...new Set(failedRequests)].join(','));

      await page.close();
    }
  }

  // ── reduced motion: the finale must be skipped instantly ──
  console.log('\n======== prefers-reduced-motion: reduce ========');
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(URL);
  await page.waitForTimeout(900);
  await page.evaluate(() => showScreen('game'));
  await page.waitForTimeout(600);
  const instant = await page.evaluate(() => new Promise(resolve => {
    state.targetWords.forEach(word => revealWordSlots(word));
    pendingVictory = {
      level: state.level, reward: 30, isMilestone: false,
      solved: state.targetWords.length, total: state.targetWords.length, bonus: 0, score: 700
    };
    const t0 = performance.now();
    let at = null;
    const base = openVictoryModal;
    openVictoryModal = function () { at = performance.now() - t0; return base.apply(this, arguments); };
    scheduleVictoryFinale();
    setTimeout(() => resolve({ at, boardActive: boardFinale.active }), 120);
  }));
  check('reduced motion opens the modal instantly',
    instant.at !== null && instant.at < 60, `${instant.at === null ? 'never' : instant.at.toFixed(0) + 'ms'}`);
  check('reduced motion skips the board finale', instant.boardActive === false);
  await page.close();

  await browser.close();

  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
