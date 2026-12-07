// Headless-Chrome verification for the #game-screen feedback corridors.
//   · bonus word  → orbs fly to #piggyBtn, ZERO praise banner
//   · 4+ target   → praise ribbon inside the gap above the board, ZERO bbox
//                   overlap against floating score / word preview / treasure toast
//   · toast       → royal gold + deep lapis, in the gap below the board
const path = require('node:path');
const { chromium } = require('C:/Users/zak/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright');

const CHROME = 'C:/Users/zak/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const ROOT = path.join(__dirname, '..', '..');
const URL = 'file://' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const SHOTS = path.join(__dirname, 'shots');

// file:// pages cannot read CSSOM, so declared values are asserted from source
const GAME_CSS = require('node:fs').readFileSync(path.join(ROOT, 'css', 'game.css'), 'utf8');
const ruleBody = selector => {
  const at = GAME_CSS.indexOf(`${selector} {`);
  if (at === -1) return null;
  const open = GAME_CSS.indexOf('{', at);
  return GAME_CSS.slice(open + 1, GAME_CSS.indexOf('}', open)).replace(/\s+/g, ' ').trim();
};
const TOAST_RULE = ruleBody('#game-screen .word-showcase.is-toast');
const CARD_RULE = ruleBody('#game-screen .objective-card');
const PRAISE_RULE = ruleBody('#game-screen .praise-ribbon');
const SCORE_RULE = ruleBody('#game-screen .fx-score-float');

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const overlaps = (a, b) =>
  a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });

  for (const [w, h] of [[390, 844], [360, 800]]) {
    const tag = `${w}x${h}`;
    console.log(`\n================ ${tag} ================`);
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto(URL);
    await page.waitForTimeout(900);
    await page.evaluate(() => showScreen('game'));
    await page.waitForTimeout(700);

    // ── instrument: record every orb destination + keep the app pristine ──
    await page.evaluate(() => {
      window.__orbs = [];
      const base = fxOrb;
      fxOrb = function (from, to, kind, onImpact, duration, opts) {
        window.__orbs.push({ x1: to.x, y1: to.y, kind, letter: opts && opts.letter || null });
        return base(from, to, kind, onImpact, duration, opts);
      };
    });

    const geo = () => page.evaluate(() => {
      const rect = el => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { left: +b.left.toFixed(1), top: +b.top.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) };
      };
      const q = s => document.querySelector(s);
      // visible text only — hidden children (display:none) must not leak in
      const visibleText = el => {
        if (!el) return '';
        if (el.nodeType === 3) return el.textContent;
        if (getComputedStyle(el).display === 'none') return '';
        return Array.from(el.childNodes).map(visibleText).join('');
      };
      // declared (not device-pixel-snapped) CSS for a selector
      const declared = selector => {
        for (const sheet of document.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch (e) { continue; }
          for (const rule of rules) {
            if (rule.selectorText === selector) return rule.style;
          }
        }
        return null;
      };
      return {
        objective: rect(q('#game-screen .objective-card')),
        frame: rect(q('#game-screen .board-frame')),
        plinth: rect(q('#game-screen .board-plinth')),
        praise: rect(q('#game-screen .praise-ribbon')),
        score: rect(q('#game-screen .fx-score-float')),
        slot: rect(q('#wordShowcase')),
        bonusPopup: rect(q('#bonusWordPopup')),
        piggy: rect(q('#piggyBtn')),
        scorePill: rect(q('#game-screen .obj-score')),
        goalSlots: rect(q('#hudGoalSlots')),
        slotText: visibleText(q('#wordShowcase')),
        toastDecl: (() => { const s = declared('#game-screen .word-showcase.is-toast'); return s ? { border: s.border, background: s.backgroundImage } : null; })()
      };
    });

    // ═══════════ 1) 3-letter BONUS word → orbs to piggy, ZERO praise ═══════════
    await page.evaluate(() => {
      loadLevel(1, 0);
      // rows are scanned right→left, so the word's first letter sits in the rightmost column
      const m = [['ا', 'ن', 'ش'], ['ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ']];
      state.targetWords = ['کوه'];
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set();
      state.claimedWords = new Set();
      state.scoredSignatures = new Set();
      state.stageBonusWords = [];
      state.piggyCount = 0;
      buildObjectiveSlots();
      positionFeedbackZones();
      window.__orbs.length = 0;
      resolveBoardScan();
    });
    await page.waitForTimeout(1150);   // through lock (750ms) into the shatter beat

    const bonus = await page.evaluate(() => ({
      orbs: window.__orbs.slice(),
      praiseOn: !!document.querySelector('#game-screen .praise-ribbon.is-on'),
      praiseExists: !!document.querySelector('#game-screen .praise-ribbon'),
      praiseText: (document.querySelector('#game-screen .praise-ribbon') || {}).textContent || '',
      slotOn: document.getElementById('wordShowcase').classList.contains('is-on'),
      slotText: document.getElementById('wordShowcase').textContent.trim(),
      bonusPopupOn: document.getElementById('bonusWordPopup').classList.contains('is-on'),
      piggyCount: state.piggyCount,
      stageBonus: state.stageBonusWords.slice()
    }));
    const g1 = await geo();

    check(`[${tag}] bonus word banks into the treasury`, bonus.piggyCount === 1 && bonus.stageBonus.length === 1,
      `piggyCount=${bonus.piggyCount}, bonus=${JSON.stringify(bonus.stageBonus)}`);
    check(`[${tag}] bonus orbs fly to #piggyBtn`, bonus.orbs.length === 3 && bonus.orbs.every(o =>
      Math.abs(o.x1 - (g1.piggy.left + g1.piggy.right) / 2) < 60 && Math.abs(o.y1 - (g1.piggy.top + g1.piggy.bottom) / 2) < 60),
      `${bonus.orbs.length} orbs → (${bonus.orbs[0] ? bonus.orbs[0].x1.toFixed(0) + ',' + bonus.orbs[0].y1.toFixed(0) : '-'})`);
    check(`[${tag}] bonus word renders ZERO praise banner`, !bonus.praiseOn && !bonus.praiseExists && bonus.praiseText === '',
      `praiseOn=${bonus.praiseOn} exists=${bonus.praiseExists} text="${bonus.praiseText}"`);
    check(`[${tag}] bonus word shows no word-preview / bonus popup`,
      !bonus.slotOn && bonus.slotText === '' && !bonus.bonusPopupOn,
      `slotOn=${bonus.slotOn} slotText="${bonus.slotText}" popupOn=${bonus.bonusPopupOn}`);

    await page.screenshot({ path: path.join(SHOTS, `${tag}-bonus.png`) });
    await page.waitForTimeout(2200);

    // ═══════════ 2) 4+ letter TARGET word → earned praise, zero overlap ═══════════
    await page.evaluate(() => {
      loadLevel(10, 0);
      // 4×4 board, «کاهو» planted RTL on row 0; its 3-letter substrings pre-claimed
      const row0 = ['و', 'ه', 'ا', 'ک'];
      const m = [row0.slice(), ['ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ']];
      state.targetWords = ['کاهو'];
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set();
      state.claimedWords = new Set(['کاه', 'اهو']);
      state.scoredSignatures = new Set();
      state.levelScore = 0;
      buildObjectiveSlots();
      positionFeedbackZones();
      window.__orbs.length = 0;
      resolveBoardScan();
    });
    await page.waitForTimeout(820);    // preview (0→950ms) and praise (750→1600ms) both live

    const earned = await page.evaluate(() => {
      const el = document.querySelector('#game-screen .praise-ribbon');
      const cs = el ? getComputedStyle(el) : null;
      const sf = document.querySelector('#game-screen .fx-score-float');
      const sfcs = sf ? getComputedStyle(sf) : null;
      const slot = document.getElementById('wordShowcase');
      return {
        praiseOn: !!el && el.classList.contains('is-on'),
        praiseText: el ? el.textContent : '',
        praisePointer: cs ? cs.pointerEvents : '',
        praiseAnim: cs ? cs.animationDuration : '',
        praiseBg: cs ? cs.backgroundImage : '',
        scoreOn: !!sf && sf.classList.contains('is-on'),
        scoreText: sf ? sf.textContent : '',
        scoreFont: sfcs ? sfcs.fontSize : '',
        scorePointer: sfcs ? sfcs.pointerEvents : '',
        scoreAnim: sfcs ? sfcs.animationDuration : '',
        slotOn: slot.classList.contains('is-on'),
        slotToast: slot.classList.contains('is-toast'),
        foundTargets: Array.from(state.foundTargets)
      };
    });
    const g2 = await geo();
    await page.screenshot({ path: path.join(SHOTS, `${tag}-earned-praise.png`) });

    check(`[${tag}] 4-letter target word triggers royal praise`, earned.praiseOn && earned.praiseText === '«درخشان!»',
      `text="${earned.praiseText}"`);
    check(`[${tag}] praise ribbon is a translucent lapis/gold ribbon, pointer-events:none, 850ms`,
      earned.praisePointer === 'none' && earned.praiseAnim === '0.85s' && /rgba\(22, 46, 107/.test(earned.praiseBg),
      `pointer=${earned.praisePointer} anim=${earned.praiseAnim} bg=${earned.praiseBg.slice(0, 60)}`);
    check(`[${tag}] praise sits inside the gap above the stone board`,
      g2.praise && g2.praise.top >= g2.objective.bottom - 0.5 && g2.praise.bottom <= g2.frame.top + 0.5,
      `tabletBottom=${g2.objective.bottom} praise=[${g2.praise.top},${g2.praise.bottom}] boardTop=${g2.frame.top}`);
    check(`[${tag}] floating score is compact forged-gold, 16px, pointer-events:none, 650ms`,
      earned.scoreOn && earned.scoreFont === '16px' && earned.scorePointer === 'none' && earned.scoreAnim === '0.65s',
      `text="${earned.scoreText}" font=${earned.scoreFont} pointer=${earned.scorePointer} anim=${earned.scoreAnim}`);
    check(`[${tag}] floating score never enters the stone grid`,
      g2.score && g2.score.bottom <= g2.frame.top,
      `score=[${g2.score.top},${g2.score.bottom}] boardTop=${g2.frame.top}`);
    check(`[${tag}] floating score stays off the objective slot tray`,
      g2.score && g2.score.bottom <= g2.goalSlots.top + 0.5,
      `score=[${g2.score.top},${g2.score.bottom}] slotsTop=${g2.goalSlots.top}`);
    check(`[${tag}] word preview sits inside the gap below the stone board`,
      earned.slotOn && !earned.slotToast && g2.slot && g2.slot.top >= g2.frame.bottom - 0.5 && g2.slot.bottom <= g2.plinth.top + 0.5,
      `slotOn=${earned.slotOn} toast=${earned.slotToast} boardBottom=${g2.frame.bottom} slot=[${g2.slot.top},${g2.slot.bottom}] plinthTop=${g2.plinth.top}`);

    check(`[${tag}] ZERO overlap: praise ↔ floating score`, !overlaps(g2.praise, g2.score),
      `praise=[${g2.praise.top},${g2.praise.bottom}] score=[${g2.score.top},${g2.score.bottom}]`);
    check(`[${tag}] ZERO overlap: praise ↔ word preview`, !overlaps(g2.praise, g2.slot),
      `praise=[${g2.praise.top},${g2.praise.bottom}] slot=[${g2.slot.top},${g2.slot.bottom}]`);

    // ═══════════ 3) treasure-full toast beside a live praise banner ═══════════
    await page.evaluate(() => {
      state.piggyCount = PIGGY_CAPACITY - 1;
      storePiggyBonusWord();                 // fills the bank → «خزانه پر شد! (+X سکه)»
      showPraiseCallout('«شاهکار!»');        // keep a praise banner on screen too
    });
    await page.waitForTimeout(220);

    const toast = await page.evaluate(() => {
      const slot = document.getElementById('wordShowcase');
      const cs = getComputedStyle(slot);
      return {
        on: slot.classList.contains('is-on'),
        isToast: slot.classList.contains('is-toast'),
        borderStyle: cs.borderTopStyle,
        borderColor: cs.borderTopColor,
        background: cs.backgroundImage,
        color: getComputedStyle(slot.querySelector('.ws-word')).color
      };
    });
    const g3 = await geo();
    await page.screenshot({ path: path.join(SHOTS, `${tag}-treasure-toast.png`) });

    check(`[${tag}] treasure toast reads «خزانه پر شد! (+X سکه)»`,
      toast.on && toast.isToast && g3.slotText.replace(/\s+/g, ' ').trim() === 'خزانه پر شد! (+۲۸۰ سکه)',
      `visibleText="${g3.slotText.replace(/\s+/g, ' ').trim()}"`);
    check(`[${tag}] treasure toast is royal forged-gold + deep lapis (not neon red)`,
      /border: 1\.5px solid #F7C952/.test(TOAST_RULE) &&
      /background: linear-gradient\(180deg, #162E6B 0%, #0A1638 100%\)/.test(TOAST_RULE) &&
      /linear-gradient\(rgb\(22, 46, 107\) 0%, rgb\(10, 22, 56\) 100%\)/.test(toast.background) &&
      toast.borderColor === 'rgb(247, 201, 82)' &&
      toast.color === 'rgb(255, 233, 163)',
      `declared=${TOAST_RULE ? TOAST_RULE.slice(0, 90) : 'MISSING'} | computed bg=${toast.background} color=${toast.color}`);
    check(`[${tag}] treasure toast sits in the gap below the board, above the gold divider`,
      g3.slot.top >= g3.frame.bottom - 0.5 && g3.slot.bottom <= g3.plinth.top + 0.5,
      `boardBottom=${g3.frame.bottom} toast=[${g3.slot.top},${g3.slot.bottom}] plinthTop=${g3.plinth.top}`);
    check(`[${tag}] ZERO overlap: praise ↔ treasure toast`, !overlaps(g3.praise, g3.slot),
      `praise=[${g3.praise.top},${g3.praise.bottom}] toast=[${g3.slot.top},${g3.slot.bottom}]`);
    check(`[${tag}] ZERO overlap: toast ↔ stone board`, !overlaps(g3.slot, g3.frame));

    // ═══════════ 4) 3-letter TARGET word, no combo → no praise ═══════════
    await page.waitForTimeout(1600);
    await page.evaluate(() => {
      loadLevel(1, 0);
      resetCombo();
      const m = [['ر', 'ب', 'ا'], ['ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ']];
      state.targetWords = ['ابر'];
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set();
      state.claimedWords = new Set();
      state.scoredSignatures = new Set();
      buildObjectiveSlots();
      positionFeedbackZones();
      resolveBoardScan();
    });
    await page.waitForTimeout(1050);
    const routine = await page.evaluate(() => {
      const el = document.querySelector('#game-screen .praise-ribbon');
      return {
        praiseOn: !!el && el.classList.contains('is-on'),
        praiseText: el ? el.textContent : '',
        combo: currentCombo,
        found: Array.from(state.foundTargets),
        scoreOn: !!document.querySelector('#game-screen .fx-score-float.is-on')
      };
    });
    check(`[${tag}] routine 3-letter target word gets NO praise banner`,
      routine.found.length === 1 && !routine.praiseOn && routine.praiseText === '',
      `found=${JSON.stringify(routine.found)} combo=${routine.combo} praiseOn=${routine.praiseOn}`);
    check(`[${tag}] routine 3-letter target still gets the score increment + orb`,
      routine.scoreOn, `scoreFloatOn=${routine.scoreOn}`);

    // ═══════════ 5) combo / 5-letter / long-bonus gating ═══════════
    // 5a) a 4+ letter BONUS word must stay silent even though it is "hard"
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      loadLevel(10, 0);
      const m = [['ک', 'د', 'ن', 'ف'], ['ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ']];
      state.targetWords = ['کاهو'];
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set();
      state.claimedWords = new Set();
      state.scoredSignatures = new Set();
      state.stageBonusWords = [];
      state.piggyCount = 0;
      buildObjectiveSlots();
      positionFeedbackZones();
      resolveBoardScan();
    });
    await page.waitForTimeout(820);
    const longBonus = await page.evaluate(() => ({
      praiseOn: !!document.querySelector('#game-screen .praise-ribbon.is-on'),
      praiseText: (document.querySelector('#game-screen .praise-ribbon') || {}).textContent || '',
      bonus: state.stageBonusWords.slice()
    }));
    check(`[${tag}] 4-letter BONUS word still gets ZERO praise banner`,
      longBonus.bonus.length === 1 && !longBonus.praiseOn && longBonus.praiseText === '',
      `bonus=${JSON.stringify(longBonus.bonus)} praiseOn=${longBonus.praiseOn} text="${longBonus.praiseText}"`);

    // 5b) 5-letter TARGET word → «شاهکار!»
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      loadLevel(30, 0);
      const m = [['ر', 'ا', 'ش', 'ب', 'ا'], ['ژ', 'ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ', 'ژ'],
                 ['ژ', 'ژ', 'ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ', 'ژ', 'ژ']];
      state.targetWords = ['ابشار'];
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set();
      state.claimedWords = new Set(['ابش', 'بشار', 'اش', 'بشا', 'شار']);
      state.scoredSignatures = new Set();
      buildObjectiveSlots();
      positionFeedbackZones();
      resolveBoardScan();
    });
    await page.waitForTimeout(820);
    const five = await page.evaluate(() => {
      const el = document.querySelector('#game-screen .praise-ribbon');
      return { on: !!el && el.classList.contains('is-on'), text: el ? el.textContent : '' };
    });
    check(`[${tag}] 5-letter target word earns «شاهکار!»`, five.on && five.text === '«شاهکار!»',
      `on=${five.on} text="${five.text}"`);

    // 5c) 3-letter TARGET word inside a chain combo (combo ≥ 2) → «آفرین!»
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      loadLevel(1, 0);
      const m = [['ر', 'ب', 'ا'], ['ژ', 'ژ', 'ژ'], ['ژ', 'ژ', 'ژ']];
      state.targetWords = ['ابر'];
      state.grid = m.map((row, r) => row.map((ch, c) => createTile(ch, r, c)));
      state.foundTargets = new Set();
      state.claimedWords = new Set();
      state.scoredSignatures = new Set();
      buildObjectiveSlots();
      positionFeedbackZones();
      resetCombo();
      registerWordDiscovery();      // prime the chain so the next word lands on combo 2
      resolveBoardScan();
    });
    await page.waitForTimeout(820);
    const combo = await page.evaluate(() => {
      const el = document.querySelector('#game-screen .praise-ribbon');
      return { on: !!el && el.classList.contains('is-on'), text: el ? el.textContent : '', combo: currentCombo };
    });
    check(`[${tag}] 3-letter target inside a chain combo earns «آفرین!»`,
      combo.combo >= 2 && combo.on && combo.text === '«آفرین!»',
      `combo=${combo.combo} on=${combo.on} text="${combo.text}"`);

    // ═══════════ 6) untouched surfaces ═══════════
    const untouched = await page.evaluate(() => {
      const card = document.querySelector('#game-screen .objective-card');
      const cs = getComputedStyle(card);
      const declared = selector => {
        for (const sheet of document.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch (e) { continue; }
          for (const rule of rules) if (rule.selectorText === selector) return rule.style;
        }
        return null;
      };
      const cardDecl = declared('#game-screen .objective-card');
      return {
        cardBackdrop: cs.backdropFilter || cs.webkitBackdropFilter,
        cardDeclaredBorder: cardDecl ? cardDecl.border : '',
        cardRadius: cs.borderRadius,
        stageNodes: document.querySelectorAll('.map-node').length,
        menuPresent: !!document.getElementById('menu-screen'),
        tileCanvas: !!document.getElementById('boardCanvas')
      };
    });
    check(`[${tag}] frosted-glass objective tablet unchanged`,
      /blur\(11px\)/.test(untouched.cardBackdrop) &&
      /border: 2\.5px solid #F7C952/.test(CARD_RULE) &&
      untouched.cardRadius === '18px',
      `backdrop=${untouched.cardBackdrop} declaredBorder=${(CARD_RULE.match(/border: [^;]+;/) || [''])[0]} radius=${untouched.cardRadius}`);
    check(`[${tag}] praise ribbon + floating score declarations`,
      /pointer-events: none/.test(PRAISE_RULE) && /font-size: 16px/.test(SCORE_RULE) &&
      /pointer-events: none/.test(SCORE_RULE),
      `praisePointer=${/pointer-events: none/.test(PRAISE_RULE)} scoreFont16=${/font-size: 16px/.test(SCORE_RULE)}`);
    check(`[${tag}] #menu-screen + 100-stage saga map intact`,
      untouched.menuPresent && untouched.stageNodes === 100, `nodes=${untouched.stageNodes}`);

    // pre-existing missing assets (king-3..5 / symbol-*.png) are not regressions
    const jsErrors = errors.filter(e => !/ERR_FILE_NOT_FOUND/.test(e));
    check(`[${tag}] no JS runtime errors`, jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));
    await page.close();
  }

  await browser.close();
  const failed = results.filter(r => !r.pass);
  console.log(`\n──────── ${results.length - failed.length}/${results.length} checks passed ────────`);
  if (failed.length) {
    console.log('FAILED:');
    failed.forEach(f => console.log('  ✗ ' + f.name + (f.detail ? '  — ' + f.detail : '')));
    process.exit(1);
  }
})();
