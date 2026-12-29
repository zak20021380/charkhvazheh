/* ============================================================================
 *  tools/admin/admin.js — Standalone RTL Persian Admin & Stage Inspector
 *  ----------------------------------------------------------------------------
 *  Reads the REAL game engine (words.js → js/state.js → js/board-engine.js)
 *  in read-only mode. Never writes the player's save, never loads audio.js,
 *  never touches any production file. Everything is local & offline.
 * ==========================================================================*/
(function () {
  'use strict';

  /* ==========================================================================
   *  0) Constants, tiny DOM & formatting helpers
   * ========================================================================*/
  const FLAG_STORAGE_KEY = 'charkhvazhe_admin_flags_v1';
  const SPIKE_LETTER_DELTA = 4;
  const MAX_LEVEL = 300;
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  const MILESTONE_BONUS_FALLBACK = 50;
  const CHEST_BONUS_FALLBACK = 75;

  const $ = function (id) { return document.getElementById(id); };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toFa(value) {
    return String(value == null ? '' : value).replace(/\d/g, function (d) { return FA_DIGITS[+d]; });
  }

  function faInt(n) {
    const num = Math.round(Number(n) || 0);
    return toFa(String(num)).replace('-', '−');
  }

  function faNum(n, digits) {
    const num = Number(n) || 0;
    let s;
    if (digits == null) {
      s = String(Math.round(num));
    } else {
      s = num.toFixed(digits);
      if (s.indexOf('.') !== -1) s = s.replace(/\.?0+$/, '');
      if (s === '' || s === '-0') s = '0';
    }
    // Keep the ASCII dot as decimal separator (Persian digits + «.») so the
    // values stay readable for humans and trivially parseable for tooling.
    return toFa(s);
  }

  function clampInt(value, min, max, fallback) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function debounce(fn, wait) {
    let timer = null;
    return function () {
      const args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(null, args); }, wait);
    };
  }

  /* Display spelling of a normalized dictionary word (falls back safely). */
  function disp(word) {
    const key = String(word || '');
    try {
      if (typeof displayWord === 'function') {
        const pretty = displayWord(key);
        if (pretty) return pretty;
      }
      if (typeof DISPLAY_MAP !== 'undefined' && DISPLAY_MAP.has(key)) return DISPLAY_MAP.get(key);
    } catch (e) { /* ignore */ }
    return key;
  }

  /* ==========================================================================
   *  1) Central admin state
   * ========================================================================*/
  const ADMIN = {
    nonce: 0,
    rangeFrom: 1,
    rangeTo: 200,
    levels: [],                 // records for levels 1..generatedUpTo (continuous campaign)
    wordUsage: new Map(),       // normalized target word -> [levels]
    flags: new Map(),           // normalized key -> display word
    dict: null,                 // dictionary metadata
    bands: [],
    summary: null,
    filters: { grid: 'all', count: 'all', tier: 'all', search: '' },
    dictFilters: { pool: 'target', len: 'all', tier: 'all', search: '' },
    activeTab: 'stages',
    openDetails: new Set(),
    genToken: 0,
    generating: false,
    lastExport: null,
    toastTimer: null
  };

  function buildDebugSnapshot() {
    const snap = {
      nonce: ADMIN.nonce,
      rangeFrom: ADMIN.rangeFrom,
      rangeTo: ADMIN.rangeTo,
      generatedUpTo: ADMIN.levels.length,
      flags: Array.from(ADMIN.flags.values()),
      levels: ADMIN.levels,
      bands: ADMIN.bands,
      summary: ADMIN.summary,
      dict: ADMIN.dict ? {
        dictSetTotal: ADMIN.dict.dictSetTotal,
        targetTotal: ADMIN.dict.targetTotal,
        bonusOnlyTotal: ADMIN.dict.bonusOnlyTotal,
        targetByLen: ADMIN.dict.targetByLen,
        tierTotals: ADMIN.dict.tierTotals,
        bonusOnlyCountByLen: ADMIN.dict.bonusOnlyCountByLen
      } : null
    };
    window.__ADMIN_STATE__ = snap;
    return snap;
  }
  window.__ADMIN_DEBUG__ = function () { return buildDebugSnapshot(); };

  /* ==========================================================================
   *  2) Dictionary metadata (computed from the real engine buckets)
   * ========================================================================*/
  function buildDictionaryMeta() {
    const targetSet = new Set();
    const targetByLen = { 3: 0, 4: 0, 5: 0 };
    const tierMatrix = { 3: { 1: 0, 2: 0, 3: 0 }, 4: { 1: 0, 2: 0, 3: 0 }, 5: { 1: 0, 2: 0, 3: 0 } };

    [3, 4, 5].forEach(function (len) {
      (TARGET_BY_LEN[len] || []).forEach(function (w) {
        targetSet.add(w);
        targetByLen[len] += 1;
        tierMatrix[len][wordDifficultyTier(w)] += 1;
      });
    });

    const targetWords = [];
    const targetSeen = new Set();
    let order = 0;
    for (let len = 3; len <= 5; len++) {
      for (let tier = 1; tier <= 3; tier++) {
        const list = (TARGET_TIER_POOLS[len] && TARGET_TIER_POOLS[len][tier]) || [];
        list.forEach(function (w) {
          if (!targetSet.has(w) || targetSeen.has(w)) return;
          targetSeen.add(w);
          targetWords.push({ norm: w, display: disp(w), len: len, tier: tier, pool: 'target', order: order++ });
        });
      }
    }
    // Safety net: any target not listed in TARGET_TIER_POOLS (never expected)
    for (let len = 3; len <= 5; len++) {
      (TARGET_BY_LEN[len] || []).forEach(function (w) {
        if (targetSeen.has(w)) return;
        targetSeen.add(w);
        const tier = wordDifficultyTier(w);
        targetWords.push({ norm: w, display: disp(w), len: len, tier: tier, pool: 'target', order: order++ });
      });
    }

    const bonusOnlyByLen = { 3: [], 4: [], 5: [] };
    const bonusOnlyWords = [];
    const bonusSeen = new Set();
    let bOrder = 0;
    for (let len = 3; len <= 5; len++) {
      (BONUS_BY_LEN[len] || []).forEach(function (w) {
        if (targetSet.has(w) || bonusSeen.has(w)) return;
        bonusSeen.add(w);
        bonusOnlyByLen[len].push(w);
        bonusOnlyWords.push({ norm: w, display: disp(w), len: len, tier: null, pool: 'bonus', order: bOrder++ });
      });
    }

    const dictByLen = { 3: DICT_BY_LEN[3].length, 4: DICT_BY_LEN[4].length, 5: DICT_BY_LEN[5].length };
    const bonusBucketByLen = { 3: BONUS_BY_LEN[3].length, 4: BONUS_BY_LEN[4].length, 5: BONUS_BY_LEN[5].length };
    const bonusOnlyCountByLen = {
      3: bonusOnlyByLen[3].length,
      4: bonusOnlyByLen[4].length,
      5: bonusOnlyByLen[5].length
    };
    const targetTotal = targetByLen[3] + targetByLen[4] + targetByLen[5];
    const tierTotals = {
      1: tierMatrix[3][1] + tierMatrix[4][1] + tierMatrix[5][1],
      2: tierMatrix[3][2] + tierMatrix[4][2] + tierMatrix[5][2],
      3: tierMatrix[3][3] + tierMatrix[4][3] + tierMatrix[5][3]
    };

    ADMIN.dict = {
      dictSetTotal: DICT_SET.size,
      dictByLen: dictByLen,
      targetTotal: targetTotal,
      targetByLen: targetByLen,
      tierMatrix: tierMatrix,
      tierTotals: tierTotals,
      bonusOnlyTotal: bonusOnlyWords.length,
      bonusOnlyCountByLen: bonusOnlyCountByLen,
      bonusBucketByLen: bonusBucketByLen,
      bonusOnlyByLen: bonusOnlyByLen,
      targetWords: targetWords,
      bonusOnlyWords: bonusOnlyWords,
      targetSet: targetSet
    };
  }

  /* ==========================================================================
   *  3) Real engine campaign generation (exact oracle rule)
   *     reset lastBuiltLevelNum=null, lastBuiltTargetWords=[], state.recentTargetWords=[]
   *     for lv=1..N: built=buildLevelBoard(lv,nonce); rememberTargetWords(built.targets)
   * ========================================================================*/
  function resetEngineCampaign() {
    lastBuiltLevelNum = null;
    lastBuiltTargetWords = [];
    state.recentTargetWords = [];
    state.practiceLevel = null;
    state.soundOn = false;
  }

  function milestoneBonus() {
    return (typeof MILESTONE_STAGE_REWARD === 'number') ? MILESTONE_STAGE_REWARD : MILESTONE_BONUS_FALLBACK;
  }
  function chestBonus() {
    return (typeof CHEST_REWARD === 'number') ? CHEST_REWARD : CHEST_BONUS_FALLBACK;
  }

  function buildRecord(level, nonce) {
    const built = buildLevelBoard(level, nonce);
    // چیدمان آغازین با «پرایمینگ فضایی»: دقیقاً همان پاس موتور بازی (loadLevel) با
    // همان seed، تا شبکه‌ی «جزئیات مرحله» مو‌به‌مو همان تخته‌ی آغازین بازیکن باشد.
    let priming = null;
    if (level >= 2 && !built.handcrafted && typeof arrangeInitialGridWithPriming === 'function') {
      const arranged = arrangeInitialGridWithPriming(built.cells, built.targets, { levelNum: level, nonce: nonce });
      if (arranged && arranged.applied) {
        built.cells = arranged.cells;
        priming = { band: arranged.band, primed: arranged.primed, prefixPair: arranged.prefixPair };
      }
    }
    const targets = built.targets.slice();
    const displayTargets = targets.map(disp);
    const tiers = targets.map(function (w) { return wordDifficultyTier(w); });
    const tierCounts = { 1: 0, 2: 0, 3: 0 };
    const lengths = targets.map(function (w) { return w.length; });
    const lengthCounts = { 3: 0, 4: 0, 5: 0 };
    let totalLetters = 0;
    targets.forEach(function (w, i) {
      tierCounts[tiers[i]] += 1;
      lengthCounts[lengths[i]] += 1;
      totalLetters += lengths[i];
    });

    const plantedRaw = Array.isArray(built.plantedTargets)
      ? built.plantedTargets
      : targets.slice(0, Math.min(targets.length, built.rows));
    const plantedTargets = plantedRaw.slice();
    const plantedSet = new Set(plantedTargets);
    const deferredTargets = targets.filter(function (w) { return !plantedSet.has(w); });
    // Static-board rule: every level uses ONE persistent grid (no tile removal, no
    // Wave 2+ refill), so there is always exactly one board per stage.
    const waves = targets.length ? 1 : 0;

    const cells = built.cells.map(function (row) {
      return row.map(function (c) { return { letter: c.letter, isTarget: !!c.isTarget }; });
    });
    const movesCount = Array.isArray(built.moves) ? built.moves.length : 0;
    const handcrafted = !!built.handcrafted;

    const rewardBase = 15 + Math.min(Math.floor(level / 4), 15);
    const milestone = level % 5 === 0;
    const chest = level % 10 === 0 && level <= 200;
    const rewardBonus = milestone ? milestoneBonus() : 0;
    const rewardTotal = rewardBase + rewardBonus;
    const chestReward = chest ? chestBonus() : 0;
    const tutorial = level === 1;

    // ---- Deadlock audit (same invariants as the campaign oracle) ----
    const deadlockReasons = [];
    if (!targets.length) deadlockReasons.push('no-targets');
    if (new Set(targets).size !== targets.length) deadlockReasons.push('duplicate-targets');
    if (!plantedTargets.length) deadlockReasons.push('nothing-planted');
    const letterCounts = {};
    cells.forEach(function (row) {
      row.forEach(function (c) { letterCounts[c.letter] = (letterCounts[c.letter] || 0) + 1; });
    });
    // Static-board rule: EVERY target word (planted or not) must be constructible
    // from the single initial board's letter multiset: count(L, board) >= max count(L, word).
    let staticCovered = true;
    for (let i = 0; i < targets.length; i++) {
      const w = targets[i];
      const need = {};
      for (let k = 0; k < w.length; k++) need[w[k]] = (need[w[k]] || 0) + 1;
      let missing = false;
      Object.keys(need).forEach(function (ch) {
        if ((letterCounts[ch] || 0) < need[ch]) missing = true;
      });
      if (missing) { staticCovered = false; deadlockReasons.push('missing-letters:' + w); }
    }
    try {
      // The initial static board must also be quiet (zero pre-formed dictionary words).
      if (scanLetterMatrix(cellsToLetterMatrix(cells)).length) deadlockReasons.push('preformed-words');
      let productive = hasProductiveTargetMove(cells, targets, 2);
      // تخته‌ی پرایم‌شده عمداً غیرخطی است؛ مسیر حلِ ۲–۳ لغزشیِ خودِ الگوی آغازگر هم
      // «حرکت بازتولیدکننده» است و مرحله را بن‌بست‌شده نشان نمی‌دهد.
      if (!productive && priming && priming.primed && priming.primed.length &&
          typeof initialBoardHasPrimedSolvePath === 'function') {
        productive = priming.primed.some(function (entry) {
          return initialBoardHasPrimedSolvePath(cells, entry, 3);
        });
      }
      if (!productive) deadlockReasons.push('no-productive-move');
    } catch (e) {
      deadlockReasons.push('audit-error:' + (e && e.message ? e.message : e));
    }

    // ---- Difficulty deltas vs previous level in the continuous campaign ----
    const prev = level > 1 && ADMIN.levels.length === level - 1 ? ADMIN.levels[level - 2] : null;
    const deltaLetters = prev ? totalLetters - prev.totalLetters : 0;
    const deltaCount = prev ? targets.length - prev.targets.length : 0;
    const spikeReasons = [];
    if (prev) {
      if (deltaCount > 0) spikeReasons.push('target-count');
      if (deltaLetters >= SPIKE_LETTER_DELTA) spikeReasons.push('letters+' + deltaLetters);
    }
    const deadlock = deadlockReasons.length > 0;
    const spike = !deadlock && spikeReasons.length > 0;

    const mix = tierMixForLevel(level);
    const tierPlan = Array.isArray(mix) ? mix.slice() : [1, 0, 0];

    return {
      level: level,
      nonce: nonce,
      rows: built.rows,
      cols: built.cols,
      gridSize: built.gridSize,
      gridKey: built.rows + 'x' + built.cols,
      targets: targets,
      displayTargets: displayTargets,
      tiers: tiers,
      lengths: lengths,
      lengthCounts: lengthCounts,
      tierCounts: tierCounts,
      tierPlan: tierPlan,
      totalLetters: totalLetters,
      plantedTargets: plantedTargets,
      deferredTargets: deferredTargets,
      waves: waves,
      staticBoard: {
        covered: staticCovered,
        capacity: built.rows * built.cols,
        targetLetters: targets.length
      },
      cells: cells,
      movesCount: movesCount,
      handcrafted: handcrafted,
      priming: priming,
      rewardBase: rewardBase,
      rewardBonus: rewardBonus,
      rewardTotal: rewardTotal,
      milestone: milestone,
      chest: chest,
      chestReward: chestReward,
      tutorial: tutorial,
      deadlock: deadlock,
      deadlockReasons: deadlockReasons,
      spike: spike,
      spikeReasons: spikeReasons,
      deltaLetters: deltaLetters,
      deltaCount: deltaCount
    };
  }

  function showLoading(show) {
    const overlay = $('loadingOverlay');
    if (overlay) overlay.hidden = !show;
  }

  function updateLoadingProgress(done, total) {
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    const pctEl = $('loadingPct');
    if (pctEl) pctEl.textContent = faInt(pct) + '٪';
    const bar = $('loadingBar');
    if (bar) bar.style.width = pct + '%';
    const detail = $('loadingDetail');
    if (detail) {
      detail.textContent = done < total
        ? 'مرحله ' + faInt(done) + ' از ' + faInt(total) + ' · ساخت با موتور واقعی بازی (نانس ' + faInt(ADMIN.nonce) + ')'
        : 'رندر جدول‌ها، نمودارها و ممیزی کلمات…';
    }
  }

  function startGeneration(options) {
    const opts = options || {};
    const token = ++ADMIN.genToken;
    ADMIN.generating = true;
    window.__ADMIN_READY__ = false;
    const titleEl = $('loadingTitle');
    if (titleEl) titleEl.textContent = opts.reset ? 'در حال ساخت مراحل با موتور واقعی بازی…' : 'در حال تکمیل مراحل تا محدوده‌ی جدید…';

    if (opts.reset) {
      ADMIN.levels = [];
      ADMIN.wordUsage = new Map();
      resetEngineCampaign();
    }
    const target = Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(opts.target) || 150)));
    let next = ADMIN.levels.length + 1;
    showLoading(true);
    updateLoadingProgress(Math.min(next - 1, target), target);
    const startedAt = performance.now();

    function step() {
      if (token !== ADMIN.genToken) return;
      const tickStart = performance.now();
      let builtThisTick = 0;
      try {
        while (next <= target && builtThisTick < 16 && (builtThisTick === 0 || performance.now() - tickStart < 36)) {
          const rec = buildRecord(next, ADMIN.nonce);
          ADMIN.levels.push(rec);
          for (let i = 0; i < rec.targets.length; i++) {
            const w = rec.targets[i];
            let arr = ADMIN.wordUsage.get(w);
            if (!arr) { arr = []; ADMIN.wordUsage.set(w, arr); }
            arr.push(next);
          }
          rememberTargetWords(rec.targets);
          next += 1;
          builtThisTick += 1;
        }
      } catch (err) {
        failFatal(err);
        return;
      }
      updateLoadingProgress(Math.min(next - 1, target), target);
      if (next <= target) {
        setTimeout(step, 0);
      } else {
        finishGeneration(token, performance.now() - startedAt);
      }
    }
    setTimeout(step, 0);
  }

  function finishGeneration(token, elapsedMs) {
    if (token !== ADMIN.genToken) return;
    ADMIN.generating = false;
    recomputeDerived();
    renderAll();
    showLoading(false);
    window.__ADMIN_READY__ = true;
    const statusEl = $('engineStatus');
    if (statusEl) {
      const lastSpan = statusEl.querySelector('span:last-child');
      if (lastSpan) {
        lastSpan.textContent = 'موتور واقعی بازی متصل است · ' + faInt(ADMIN.levels.length) + ' مرحله با موتور ساخته شد (' + faInt(Math.round(elapsedMs)) + ' میلی‌ثانیه) · فقط‌خواندنی و آفلاین';
      }
    }
    updateDebugState();
  }

  /* ==========================================================================
   *  4) Derived analytics: bands + range summary
   * ========================================================================*/
  function computeBands(levels, from, to) {
    const raw = [];
    let cur = null;
    for (let lv = from; lv <= to; lv++) {
      const rec = levels[lv - 1];
      if (!rec) continue;
      const counts = { 3: 0, 4: 0, 5: 0 };
      rec.lengths.forEach(function (len) { counts[len] += 1; });
      const mix = tierMixForLevel(lv);
      const mixArr = Array.isArray(mix) ? mix : [1, 0, 0];
      const handcrafted = rec.handcrafted ? 1 : 0;
      const key = [rec.rows + 'x' + rec.cols, counts[3] + '-' + counts[4] + '-' + counts[5], mixArr.join(','), handcrafted].join('|');
      if (!cur || cur.key !== key) {
        cur = {
          key: key,
          from: lv,
          to: lv,
          rows: rec.rows,
          cols: rec.cols,
          targetCount: rec.targets.length,
          lengthCounts: counts,
          tierPlan: mixArr.slice(),
          handcrafted: !!handcrafted,
          count: 0,
          sumTargets: 0,
          sumLetters: 0,
          sumTier: { 1: 0, 2: 0, 3: 0 }
        };
        raw.push(cur);
      }
      cur.to = lv;
      cur.count += 1;
      cur.sumTargets += rec.targets.length;
      cur.sumLetters += rec.totalLetters;
      cur.sumTier[1] += rec.tierCounts[1];
      cur.sumTier[2] += rec.tierCounts[2];
      cur.sumTier[3] += rec.tierCounts[3];
    }
    return raw.map(function (b) {
      return {
        from: b.from,
        to: b.to,
        rows: b.rows,
        cols: b.cols,
        targetCount: b.targetCount,
        lengthCounts: b.lengthCounts,
        tierPlan: b.tierPlan,
        handcrafted: b.handcrafted,
        levels: b.count,
        count: b.count,
        avgTargets: +(b.sumTargets / b.count).toFixed(4),
        avgLetters: +(b.sumLetters / b.count).toFixed(4),
        avgTiers: {
          1: +(b.sumTier[1] / b.count).toFixed(4),
          2: +(b.sumTier[2] / b.count).toFixed(4),
          3: +(b.sumTier[3] / b.count).toFixed(4)
        }
      };
    });
  }

  function computeSummary(from, to) {
    const bands = computeBands(ADMIN.levels, from, to);
    const slice = ADMIN.levels.filter(function (r) { return r.level >= from && r.level <= to; });
    const unique = new Set();
    let sumLetters = 0, maxLetters = 0, maxLettersLevel = null, sumTargets = 0, maxTargets = 0;
    let t1 = 0, t2 = 0, t3 = 0;
    slice.forEach(function (r) {
      r.targets.forEach(function (w) { unique.add(w); });
      sumLetters += r.totalLetters;
      sumTargets += r.targets.length;
      t1 += r.tierCounts[1];
      t2 += r.tierCounts[2];
      t3 += r.tierCounts[3];
      if (r.totalLetters > maxLetters) { maxLetters = r.totalLetters; maxLettersLevel = r.level; }
      if (r.targets.length > maxTargets) maxTargets = r.targets.length;
    });
    const spikes = slice.filter(function (r) { return r.spike; }).map(function (r) { return r.level; });
    const deadlocks = slice.filter(function (r) { return r.deadlock; }).map(function (r) { return r.level; });
    const sumBandTargets = bands.reduce(function (s, b) { return s + b.targetCount; }, 0);
    return {
      from: from,
      to: to,
      stages: slice.length,
      bands: bands.length,
      avgTargetsPerBand: +(sumBandTargets / (bands.length || 1)).toFixed(4),
      avgTargetsPerStage: +(sumTargets / (slice.length || 1)).toFixed(4),
      avgLettersPerStage: +(sumLetters / (slice.length || 1)).toFixed(4),
      maxLetters: maxLetters,
      maxLettersLevel: maxLettersLevel,
      maxTargets: maxTargets,
      uniqueTargets: unique.size,
      tierTotalsInRange: { 1: t1, 2: t2, 3: t3 },
      spikes: spikes,
      deadlocks: deadlocks
    };
  }

  function recomputeDerived() {
    ADMIN.bands = computeBands(ADMIN.levels, ADMIN.rangeFrom, ADMIN.rangeTo);
    ADMIN.summary = computeSummary(ADMIN.rangeFrom, ADMIN.rangeTo);
  }

  function updateDebugState() {
    buildDebugSnapshot();
  }

  /* ==========================================================================
   *  5) Render: summary stats bar
   * ========================================================================*/
  function setStatValue(id, text, rawValue) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    if (rawValue != null) el.setAttribute('data-value', String(rawValue));
  }

  function renderSummary() {
    const d = ADMIN.dict;
    const s = ADMIN.summary;
    if (!d || !s) return;

    setStatValue('statDictTotal', faInt(d.dictSetTotal), d.dictSetTotal);
    const dictNote = $('statDictNote');
    if (dictNote) {
      dictNote.textContent = '۳ حرفی: ' + faInt(d.dictByLen[3]) + ' · ۴ حرفی: ' + faInt(d.dictByLen[4]) + ' · ۵ حرفی: ' + faInt(d.dictByLen[5]);
    }

    setStatValue('statTargetTotal', faInt(d.targetTotal), d.targetTotal);
    const matrix = $('statTargetMatrix');
    if (matrix) {
      const rowHtml = function (len, label) {
        const m = d.tierMatrix[len];
        return '<div class="tm-row">' +
          '<span class="tm-len">' + label + '</span>' +
          '<span class="tm-count">' + faInt(d.targetByLen[len]) + '</span>' +
          '<span class="tm-tiers"><i class="t1">T1 ' + faInt(m[1]) + '</i><i class="t2">T2 ' + faInt(m[2]) + '</i><i class="t3">T3 ' + faInt(m[3]) + '</i></span>' +
          '</div>';
      };
      matrix.innerHTML =
        rowHtml(3, '۳ حرفی') + rowHtml(4, '۴ حرفی') + rowHtml(5, '۵ حرفی') +
        '<div class="tm-row tm-total"><span class="tm-len">جمع</span><span class="tm-count">' + faInt(d.targetTotal) + '</span>' +
        '<span class="tm-tiers"><i class="t1">T1 ' + faInt(d.tierTotals[1]) + '</i><i class="t2">T2 ' + faInt(d.tierTotals[2]) + '</i><i class="t3">T3 ' + faInt(d.tierTotals[3]) + '</i></span></div>';
    }

    setStatValue('statBonusTotal', faInt(d.bonusOnlyTotal), d.bonusOnlyTotal);
    const bonusNote = $('statBonusNote');
    if (bonusNote) {
      const bucketTotal = d.bonusBucketByLen[3] + d.bonusBucketByLen[4] + d.bonusBucketByLen[5];
      bonusNote.textContent = 'کل بانک BONUS (با هدف‌ها): ' + faInt(bucketTotal) +
        ' · ۳L: ' + faInt(d.bonusOnlyCountByLen[3]) +
        ' · ۴L: ' + faInt(d.bonusOnlyCountByLen[4]) +
        ' · ۵L: ' + faInt(d.bonusOnlyCountByLen[5]);
    }

    setStatValue('statAvgTargets', faNum(s.avgTargetsPerBand, 2), s.avgTargetsPerBand);
    const avgEl = $('statAvgTargets');
    if (avgEl) avgEl.title = 'میانگین دقیق: ' + s.avgTargetsPerBand;
    const avgNote = $('statAvgNote');
    if (avgNote) {
      avgNote.textContent = faInt(s.bands) + ' باند یکتا در بازه · میانگین هر مرحله: ' + faNum(s.avgTargetsPerStage, 2) +
        ' کلمه · میانگین حروف هر مرحله: ' + faNum(s.avgLettersPerStage, 2);
    }

    setStatValue('statUniqueTargets', faInt(s.uniqueTargets), s.uniqueTargets);
    const uniqueNote = $('statUniqueNote');
    if (uniqueNote) {
      uniqueNote.textContent = 'از ' + faInt(d.targetTotal) + ' کلمه هدف · ' +
        faInt(Math.max(0, d.targetTotal - s.uniqueTargets)) + ' کلمه در این بازه استفاده نشده';
    }

    setStatValue('statSpikes', faInt(s.spikes.length), s.spikes.length);
    const spikeEl = $('statSpikes');
    if (spikeEl) spikeEl.classList.toggle('has-spikes', s.spikes.length > 0);
    setStatValue('statDeadlocks', faInt(s.deadlocks.length), s.deadlocks.length);
    const deadlockEl = $('statDeadlocks');
    if (deadlockEl) deadlockEl.classList.toggle('has-deadlocks', s.deadlocks.length > 0);

    const spikesNote = $('statSpikesNote');
    if (spikesNote) {
      spikesNote.textContent = s.spikes.length
        ? 'مراحل دارای جهش سختی: ' + s.spikes.map(faInt).join('، ')
        : 'هیچ جهش سختی در این بازه نیست';
    }
    const healthNote = $('statHealthNote');
    if (healthNote) {
      healthNote.textContent = s.deadlocks.length
        ? 'مراحل دارای بن‌بست: ' + s.deadlocks.map(faInt).join('، ')
        : 'سلامت کامل — هیچ بن‌بستی تشخیص داده نشد (۰ مورد)';
    }
  }

  /* ==========================================================================
   *  6) Render: Stage Explorer (Tab 1)
   * ========================================================================*/
  function flagBtnHtml(word) {
    const display = disp(word);
    const flagged = ADMIN.flags.has(word);
    return '<button type="button" class="flag-btn' + (flagged ? ' is-flagged' : '') + '"' +
      ' data-action="flag" data-flag-word="' + escapeHtml(display) + '" data-norm="' + escapeHtml(word) + '"' +
      ' aria-pressed="' + (flagged ? 'true' : 'false') + '"' +
      ' aria-label="نشان‌گذاری کلمه ' + escapeHtml(display) + '" title="نشان‌گذاری کلمه نامناسب">🚩</button>';
  }

  function chipHtml(word, opts) {
    const o = opts || {};
    const display = disp(word);
    const tier = wordDifficultyTier(word);
    const flagged = ADMIN.flags.has(word);
    const hit = !!o.hit;
    return '<span class="word-chip tier-' + tier + (flagged ? ' is-flagged' : '') + (hit ? ' search-hit' : '') + '"' +
      ' data-word="' + escapeHtml(word) + '" data-display="' + escapeHtml(display) + '" data-norm="' + escapeHtml(word) + '"' +
      ' data-tier="' + tier + '" data-len="' + word.length + '">' +
      '<span class="tier-badge t' + tier + '">T' + tier + '</span>' +
      '<span class="word-text">' + escapeHtml(display) + '</span>' +
      '<span class="len-badge">' + faInt(word.length) + ' حرفی</span>' +
      flagBtnHtml(word) +
      '</span>';
  }

  function tierDistHtml(r) {
    return '<span class="tier-stat t1">T1: <b>' + faInt(r.tierCounts[1]) + '</b></span>' +
      '<span class="tier-sep">·</span>' +
      '<span class="tier-stat t2">T2: <b>' + faInt(r.tierCounts[2]) + '</b></span>' +
      '<span class="tier-sep">·</span>' +
      '<span class="tier-stat t3">T3: <b>' + faInt(r.tierCounts[3]) + '</b></span>';
  }

  function spikeReasonsFa(r) {
    const parts = [];
    if (r.spikeReasons.indexOf('target-count') !== -1) parts.push('افزایش تعداد کلمه');
    r.spikeReasons.forEach(function (reason) {
      if (reason.indexOf('letters+') === 0) parts.push('+' + faInt(reason.slice(8)) + ' حرف نسبت به مرحله قبل');
    });
    return parts.join(' · ');
  }

  function stageRowHtml(r, q) {
    const gridFa = faInt(r.rows) + '×' + faInt(r.cols);
    const c = r.targets.length;
    const countClass = c >= 7 ? 'c-max' : c >= 6 ? 'c-heavy' : c >= 4 ? 'c-mid' : 'c-low';
    const badges = [];
    if (r.tutorial) badges.push('<span class="badge badge-tutorial">آموزش</span>');
    if (r.milestone) badges.push('<span class="badge badge-milestone">نقطه عطف</span>');
    if (r.chest) badges.push('<span class="badge badge-chest">صندوقچه</span>');
    if (r.spike) badges.push('<span class="badge badge-spike" title="' + escapeHtml(spikeReasonsFa(r)) + '">جهش سختی</span>');
    if (r.deadlock) badges.push('<span class="badge badge-deadlock">بن‌بست!</span>');

    const chips = r.targets.map(function (w) {
      const hit = q && (w.indexOf(q) !== -1 || disp(w).indexOf(q) !== -1);
      return chipHtml(w, { hit: hit });
    }).join('');

    const isOpen = ADMIN.openDetails.has(r.level);
    return '<tr class="stage-row' + (r.spike ? ' is-spike' : '') + (r.deadlock ? ' is-deadlock' : '') + (q ? ' search-match' : '') + '"' +
      ' data-level="' + r.level + '" data-grid="' + r.rows + 'x' + r.cols + '" data-count="' + c + '" data-waves="' + r.waves + '">' +
      '<td class="col-level"><div class="level-cell"><span class="level-num">' + faInt(r.level) + '</span>' +
      (badges.length ? '<div class="level-badges">' + badges.join('') + '</div>' : '') + '</div></td>' +
      '<td class="col-grid"><span class="grid-pill">' + gridFa + '</span></td>' +
      '<td class="col-count"><span class="count-pill ' + countClass + '">' + faInt(c) + ' کلمه</span></td>' +
      '<td class="col-targets"><div class="chips-wrap">' + chips + '</div></td>' +
      '<td class="col-waves"><span class="wave-pill" title="تخته‌ی ثابت: بدون حذف کاشی و بدون موج بازکاشت">تخته‌ی ثابت</span></td>' +
      '<td class="col-tiers"><div class="tier-dist">' + tierDistHtml(r) + '</div></td>' +
      '<td class="col-details"><button type="button" class="btn-details' + (isOpen ? ' open' : '') + '" data-action="details" data-level="' + r.level + '" aria-expanded="' + (isOpen ? 'true' : 'false') + '">' +
      '<span>جزئیات</span><svg class="chev" viewBox="0 0 12 8" width="10" height="7" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></td>' +
      '</tr>';
  }

  function detailRowHtml(r, q) {
    const cols = r.cols;
    // خانه‌های «پرایم‌شده» (حروف ۱–۲ واژه‌ی آغازگر) برای نمایش در شبکه‌ی جزئیات
    const primedCellRoles = {};
    const primedList = r.priming && Array.isArray(r.priming.primed) ? r.priming.primed : [];
    primedList.forEach(function (entry) {
      (entry.cells || []).forEach(function (p) {
        const key = p.r + '.' + p.c;
        const label = entry.role === 'hook' ? 'قلاب' : 'پژواک';
        if (!primedCellRoles[key]) primedCellRoles[key] = label + ' «' + disp(entry.word) + '»';
      });
    });
    if (r.priming && r.priming.prefixPair) {
      (r.priming.prefixPair.cells || []).forEach(function (p) {
        const key = p.r + '.' + p.c;
        if (!primedCellRoles[key]) primedCellRoles[key] = 'جفت پیشوندی «' + disp(r.priming.prefixPair.letters) + '»';
      });
    }
    let cellsHtml = '';
    r.cells.forEach(function (row, ri) {
      row.forEach(function (c, ci) {
        const isTarget = !!c.isTarget;
        const primedRole = primedCellRoles[ri + '.' + ci] || '';
        cellsHtml += '<div class="board-cell ' + (isTarget ? 'is-target' : 'filler') + (primedRole ? ' is-primed' : '') + '" data-r="' + ri + '" data-c="' + ci + '"' +
          ' title="ردیف ' + faInt(ri + 1) + ' · ستون ' + faInt(ci + 1) + (isTarget ? ' · حرف هدف' : ' · حرف پرکننده') +
          (primedRole ? ' · ' + escapeHtml(primedRole) : '') + '">' +
          escapeHtml(c.letter) + '</div>';
      });
    });

    const hitFor = function (w) { return q && (w.indexOf(q) !== -1 || disp(w).indexOf(q) !== -1); };
    const wave1Chips = r.plantedTargets.map(function (w) { return chipHtml(w, { hit: hitFor(w) }); }).join('');
    const deferredChips = r.deferredTargets.length
      ? r.deferredTargets.map(function (w) { return chipHtml(w, { hit: hitFor(w) }); }).join('')
      : '<span class="muted">همه‌ی کلمات این مرحله روی تخته‌ی ثابت اولیه کاشته شده‌اند.</span>';

    const rewardExtra = r.rewardBonus
      ? ' <small>(پایه ' + faInt(r.rewardBase) + ' + پاداش نقطه عطف ' + faInt(r.rewardBonus) + ')</small>'
      : '';

    const metaItems = [
      '<div class="meta-item"><div class="meta-label">جایزه سکه مرحله</div><div class="meta-value gold">' + faInt(r.rewardTotal) + ' سکه' + rewardExtra + '</div></div>'
    ];
    if (r.chest) {
      metaItems.push('<div class="meta-item"><div class="meta-label">صندوقچه مرحله</div><div class="meta-value gold">+' + faInt(r.chestReward) + ' سکه <small>(جمع با صندوقچه: ' + faInt(r.rewardTotal + r.chestReward) + ' سکه)</small></div></div>');
    }
    metaItems.push('<div class="meta-item"><div class="meta-label">قاعده‌ی تخته‌ی ثابت</div><div class="meta-value">۱ تخته <small>(' + faInt(r.plantedTargets.length) + ' کلمه کاشته‌شده · ' + faInt(r.deferredTargets.length) + ' کلمه با حروفِ ذخیره روی همان تخته · بدون حذف کاشی و بدون موج بازکاشت)</small></div></div>');
    metaItems.push('<div class="meta-item"><div class="meta-label">لغزش‌های برهم‌زنی</div><div class="meta-value">' + faInt(r.movesCount) + ' لغزش</div></div>');
    metaItems.push('<div class="meta-item"><div class="meta-label">مجموع حروف هدف</div><div class="meta-value">' + faInt(r.totalLetters) + ' حرف</div></div>');
    metaItems.push('<div class="meta-item"><div class="meta-label">نوع تولید</div><div class="meta-value">' + (r.handcrafted ? 'دست‌ساز آموزشی' : 'مولد خودکار موتور') + '</div></div>');
    if (primedList.length) {
      const kindLabels = {
        rtl_l_bend: 'خم L راست‌به‌چپ', rtl_z_step: 'پله Z', diagonal_rtl: 'جریان مورب',
        rtl_gap: 'نفس‌گیر یک‌خانه‌ای', cluster_2x2: 'خوشه ۲×۲', soft_cluster: 'خوشه نرم ۲×۲/۲×۳'
      };
      const primedText = primedList.map(function (entry) {
        return disp(entry.word) + ' (' + (kindLabels[entry.kind] || entry.kind) + ')';
      });
      if (r.priming.prefixPair) {
        primedText.push('جفت پیشوندی «' + disp(r.priming.prefixPair.letters) + '» از ' + disp(r.priming.prefixPair.word));
      }
      metaItems.push('<div class="meta-item"><div class="meta-label">پرایمینگ فضایی (باند ' + faInt(r.priming.band) + ')</div>' +
        '<div class="meta-value">' + escapeHtml(primedText.join(' · ')) + '</div></div>');
    }

    return '<tr class="detail-row" data-detail-for="' + r.level + '" data-for="' + r.level + '">' +
      '<td colspan="7"><div class="detail-wrap"><div class="detail-grid">' +
      '<div class="detail-board-box">' +
      '<div class="detail-box-title"><span>🧩</span><span>جدول اولیه‌ی دقیق مرحله (خروجی موتور واقعی)</span></div>' +
      '<div class="board-grid" dir="ltr" style="--cols:' + cols + '">' + cellsHtml + '</div>' +
      '<div class="board-legend-row">' +
      '<span class="board-legend"><i class="lg-target"></i>حرف هدف (روی تخته‌ی ثابت)</span>' +
      '<span class="board-legend"><i class="lg-filler"></i>حرف پرکننده</span>' +
      (primedList.length ? '<span class="board-legend"><i class="lg-primed"></i>حرف آغازگرِ پرایم‌شده</span>' : '') +
      '<span>خوانش ردیف‌ها: راست‌به‌چپ · ستون‌ها: بالا‌به‌پایین</span>' +
      '</div></div>' +
      '<div class="detail-info">' +
      (r.handcrafted ? '<div class="handcrafted-note">مرحله ۱ تخته‌ی دست‌ساز آموزشی است: ابعاد ۲×۳، واژه‌های «موز» و «فیل» با دو لغزش مشخص.</div>' : '') +
      '<div class="detail-meta">' + metaItems.join('') + '</div>' +
      '<div class="wave-lists">' +
      '<div class="wave-box wave-planted"><div class="wave-title"><span>کاشته‌شده روی تخته‌ی ثابت اولیه</span><span class="wave-hint">(' + faInt(r.plantedTargets.length) + ' کلمه)</span></div><div class="chips-wrap">' + wave1Chips + '</div></div>' +
      '<div class="wave-box wave-deferred"><div class="wave-title"><span>غیرکاشته — حروفشان روی همان تخته‌ی ثابت نشسته</span><span class="wave-hint">(' + faInt(r.deferredTargets.length) + ' کلمه)</span></div><div class="chips-wrap">' + deferredChips + '</div></div>' +
      '</div></div></div></div></td></tr>';
  }

  function hasActiveStageFilters() {
    const f = ADMIN.filters;
    return f.grid !== 'all' || f.count !== 'all' || f.tier !== 'all' || !!String(f.search || '').trim();
  }

  function getFilteredLevels() {
    const from = ADMIN.rangeFrom;
    const to = ADMIN.rangeTo;
    const f = ADMIN.filters;
    const rawSearch = String(f.search || '').trim();
    const q = rawSearch ? normalizeWord(rawSearch) : '';
    return ADMIN.levels.filter(function (r) {
      if (r.level < from || r.level > to) return false;
      if (f.grid !== 'all' && r.gridKey !== f.grid) return false;
      if (f.count !== 'all' && r.targets.length !== Number(f.count)) return false;
      if (f.tier === 't2' && !(r.tierCounts[2] > 0)) return false;
      if (f.tier === 't3' && !(r.tierCounts[3] > 0)) return false;
      if (f.tier === 't2or3' && !(r.tierCounts[2] > 0 || r.tierCounts[3] > 0)) return false;
      if (f.tier === 'only1' && !(r.tierCounts[2] === 0 && r.tierCounts[3] === 0)) return false;
      if (f.tier === 'all3' && !(r.tierCounts[1] > 0 && r.tierCounts[2] > 0 && r.tierCounts[3] > 0)) return false;
      if (q) {
        const hit = r.targets.some(function (w) {
          return w.indexOf(q) !== -1 || disp(w).indexOf(rawSearch) !== -1;
        });
        if (!hit) return false;
      }
      return true;
    });
  }

  function tierFilterLabel(value) {
    switch (value) {
      case 't2': return 'دارای T2';
      case 't3': return 'دارای T3';
      case 't2or3': return 'دارای T2/T3';
      case 'only1': return 'فقط T1';
      case 'all3': return 'دارای هر سه سطح';
      default: return '';
    }
  }

  function updateFilterSummary(filteredCount) {
    const el = $('filterSummary');
    if (!el) return;
    const totalInRange = Math.max(0, ADMIN.rangeTo - ADMIN.rangeFrom + 1);
    const f = ADMIN.filters;
    const parts = [
      'نمایش <b>' + faInt(filteredCount) + '</b> از <b>' + faInt(totalInRange) + '</b> مرحله',
      'بازه ' + faInt(ADMIN.rangeFrom) + ' تا ' + faInt(ADMIN.rangeTo),
      'نانس ' + faInt(ADMIN.nonce)
    ];
    const active = [];
    if (f.grid !== 'all') {
      const gp = f.grid.split('x');
      active.push('ابعاد ' + faInt(gp[0]) + '×' + faInt(gp[1]));
    }
    if (f.count !== 'all') active.push(faInt(f.count) + ' کلمه');
    if (f.tier !== 'all') active.push(tierFilterLabel(f.tier));
    const rawSearch = String(f.search || '').trim();
    if (rawSearch) active.push('جستجو: «' + escapeHtml(rawSearch) + '»');
    let html = parts.join(' · ');
    if (active.length) html += ' · فیلترها: ' + active.join(' · ');
    if (rawSearch && filteredCount === 0) {
      const q = normalizeWord(rawSearch);
      if (ADMIN.dict && ADMIN.dict.bonusOnlyWords && !ADMIN.dict.targetSet.has(q) && DICT_SET.has(q)) {
        html += ' · این کلمه در بانک ذخیره (BONUS) موجود است اما هدف هیچ مرحله‌ای نیست';
      } else if (!DICT_SET.has(q)) {
        html += ' · این کلمه در دیکشنری بازی موجود نیست';
      }
    }
    el.innerHTML = html;
  }

  function renderStageTable() {
    const tbody = $('stageTableBody');
    if (!tbody) return;
    const filtered = getFilteredLevels();
    const rawSearch = String(ADMIN.filters.search || '').trim();
    const q = rawSearch ? normalizeWord(rawSearch) : '';
    let html = '';
    filtered.forEach(function (r) {
      html += stageRowHtml(r, q);
      if (ADMIN.openDetails.has(r.level)) html += detailRowHtml(r, q);
    });
    if (!filtered.length) {
      html = '<tr class="empty-row"><td colspan="7">هیچ مرحله‌ای با این فیلترها پیدا نشد. بازه یا فیلترها را تغییر دهید.</td></tr>';
    }
    tbody.innerHTML = html;

    const totalInRange = Math.max(0, ADMIN.rangeTo - ADMIN.rangeFrom + 1);
    const badge = $('tabStagesBadge');
    if (badge) {
      badge.textContent = hasActiveStageFilters()
        ? faInt(filtered.length) + ' / ' + faInt(totalInRange)
        : faInt(filtered.length);
    }
    updateFilterSummary(filtered.length);
    const clearBtn = $('clearSearchBtn');
    if (clearBtn) clearBtn.hidden = !String(ADMIN.filters.search || '').length;
  }

  /* ==========================================================================
   *  7) Render: Difficulty & Progression Curve (Tab 2)
   * ========================================================================*/
  const CW = 1000, CH = 290;
  const CM = { l: 48, r: 18, t: 28, b: 36 };
  const CPW = CW - CM.l - CM.r;
  const CPH = CH - CM.t - CM.b;

  function xCenter(i, n) { return CM.l + (i + 0.5) * (CPW / n); }
  function yPos(val, yMax) { return CM.t + CPH * (1 - (val / yMax)); }

  function niceXTicks(from, to) {
    const n = to - from + 1;
    const steps = [1, 2, 5, 10, 20, 25, 50, 100];
    let step = 100;
    for (let i = 0; i < steps.length; i++) {
      if (n / steps[i] <= 10) { step = steps[i]; break; }
    }
    const set = new Set([from, to]);
    const start = Math.ceil(from / step) * step;
    for (let v = start; v <= to; v += step) set.add(v);
    return Array.from(set).sort(function (a, b) { return a - b; });
  }

  function xTickMarkup(from, to) {
    const n = to - from + 1;
    const ticks = niceXTicks(from, to);
    return ticks.map(function (lv) {
      const x = CM.l + (lv - from + 0.5) * (CPW / n);
      return '<line x1="' + x.toFixed(1) + '" y1="' + (CM.t + CPH) + '" x2="' + x.toFixed(1) + '" y2="' + (CM.t + CPH + 5) + '" stroke="rgba(148,163,184,.35)" stroke-width="1"/>' +
        '<text x="' + x.toFixed(1) + '" y="' + (CM.t + CPH + 21) + '" text-anchor="middle" class="chart-axis-label">' + faInt(lv) + '</text>';
    }).join('');
  }

  function yGridMarkup(yTicks, yMax, fmt) {
    return yTicks.map(function (v) {
      const y = yPos(v, yMax);
      return '<line x1="' + CM.l + '" y1="' + y.toFixed(1) + '" x2="' + (CM.l + CPW) + '" y2="' + y.toFixed(1) + '" stroke="rgba(148,163,184,.12)" stroke-width="1"' + (v === 0 ? '' : ' stroke-dasharray="3 5"') + '/>' +
        '<text x="' + (CM.l - 10) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" class="chart-axis-label">' + (fmt ? fmt(v) : faInt(v)) + '</text>';
    }).join('');
  }

  function hitRectsMarkup(type, levels) {
    const n = levels.length;
    const step = CPW / n;
    return levels.map(function (r, i) {
      return '<rect class="chart-hit" data-chart-point="' + type + '" data-level="' + r.level + '" x="' + (CM.l + i * step).toFixed(2) + '" y="' + CM.t + '" width="' + step.toFixed(2) + '" height="' + CPH + '" fill="transparent"/>';
    }).join('');
  }

  function levelsInRange() {
    return ADMIN.levels.filter(function (r) { return r.level >= ADMIN.rangeFrom && r.level <= ADMIN.rangeTo; });
  }

  function renderChartTargets(levels) {
    const box = $('chartTargets');
    if (!box) return;
    if (!levels.length) { box.innerHTML = '<div class="chart-empty">مرحله‌ای در این بازه نیست.</div>'; return; }
    const n = levels.length;
    const step = CPW / n;
    const from = levels[0].level, to = levels[n - 1].level;
    const yMax = 8;
    const yTicks = [0, 2, 4, 6, 8];
    let bars = '';
    let markers = '';
    levels.forEach(function (r, i) {
      const c = r.targets.length;
      const x = CM.l + i * step + step * 0.16;
      const w = Math.max(1.4, step * 0.68);
      const y = yPos(c, yMax);
      const h = CM.t + CPH - y;
      const fill = c >= 7 ? '#f87171' : c >= 6 ? '#fbbf24' : c >= 4 ? '#2dd4bf' : '#60a5fa';
      bars += '<rect class="bar" x="' + x.toFixed(2) + '" y="' + y.toFixed(2) + '" width="' + w.toFixed(2) + '" height="' + h.toFixed(2) + '" rx="' + Math.min(2.4, w / 2).toFixed(2) + '" fill="' + fill + '" fill-opacity="0.88"><title>مرحله ' + faInt(r.level) + ' — ' + faInt(c) + ' کلمه</title></rect>';
      if (r.spike) {
        const cx = x + w / 2;
        markers += '<line x1="' + cx.toFixed(1) + '" y1="' + CM.t + '" x2="' + cx.toFixed(1) + '" y2="' + (CM.t + CPH) + '" stroke="#f87171" stroke-opacity="0.26" stroke-width="1" stroke-dasharray="4 5"/>';
        markers += '<path d="M ' + cx.toFixed(1) + ' ' + (y - 9).toFixed(1) + ' l 3.8 6.2 h -7.6 z" fill="#f87171" stroke="#fecaca" stroke-width="0.8"/>';
        if (n <= 160) {
          markers += '<text x="' + cx.toFixed(1) + '" y="' + (y - 13).toFixed(1) + '" text-anchor="middle" class="chart-annot spike">' + faInt(r.level) + '</text>';
        }
      }
    });
    box.innerHTML = '<svg viewBox="0 0 ' + CW + ' ' + CH + '" role="img" aria-label="نمودار تعداد کلمات هدف در هر مرحله">' +
      yGridMarkup(yTicks, yMax) + xTickMarkup(from, to) + bars + markers + hitRectsMarkup('targets', levels) + '</svg>';
  }

  function renderChartLetters(levels) {
    const box = $('chartLetters');
    if (!box) return;
    if (!levels.length) { box.innerHTML = '<div class="chart-empty">مرحله‌ای در این بازه نیست.</div>'; return; }
    const n = levels.length;
    const from = levels[0].level, to = levels[n - 1].level;
    const maxVal = Math.max.apply(null, levels.map(function (r) { return r.totalLetters; }));
    const yMax = Math.max(12, Math.ceil((maxVal + 2) / 5) * 5);
    const yStep = yMax > 24 ? 10 : 5;
    const yTicks = [];
    for (let v = 0; v < yMax; v += yStep) yTicks.push(v);

    const pts = levels.map(function (r, i) {
      return { r: r, x: xCenter(i, n), y: yPos(r.totalLetters, yMax) };
    });
    const linePath = pts.map(function (p, i) {
      return (i ? 'L ' : 'M ') + p.x.toFixed(2) + ' ' + p.y.toFixed(2);
    }).join(' ');
    const baseline = CM.t + CPH;
    const areaPath = linePath + ' L ' + pts[pts.length - 1].x.toFixed(2) + ' ' + baseline.toFixed(2) +
      ' L ' + pts[0].x.toFixed(2) + ' ' + baseline.toFixed(2) + ' Z';

    const summary = ADMIN.summary;
    let dots = '';
    let marks = '';
    pts.forEach(function (p) {
      const spikeLetters = p.r.spikeReasons.some(function (x) { return x.indexOf('letters+') === 0; });
      const isMax = p.r.level === summary.maxLettersLevel && p.r.totalLetters === summary.maxLetters;
      const rad = n <= 160 ? 2.2 : 1.4;
      const rDot = (spikeLetters || isMax) ? rad + 0.9 : rad;
      const fill = spikeLetters ? '#fbbf24' : isMax ? '#f5c45b' : '#2dd4bf';
      dots += '<circle class="letter-dot" cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="' + rDot + '" fill="' + fill + '" stroke="' + ((spikeLetters || isMax) ? '#fff7e0' : 'rgba(7,11,22,.65)') + '" stroke-width="' + ((spikeLetters || isMax) ? 1 : 0.6) + '"/>';
      if (spikeLetters) {
        marks += '<text x="' + p.x.toFixed(1) + '" y="' + (p.y - 10).toFixed(1) + '" text-anchor="middle" class="chart-annot spike">+' + faInt(p.r.deltaLetters) + '</text>';
      }
    });

    const maxPt = pts.find(function (p) { return p.r.level === summary.maxLettersLevel; }) || pts[0];
    if (maxPt) {
      const anchor = maxPt.x > CW - 190 ? 'end' : maxPt.x < 170 ? 'start' : 'middle';
      const tx = anchor === 'end' ? maxPt.x + 6 : anchor === 'start' ? maxPt.x - 6 : maxPt.x;
      const ty = Math.max(CM.t + 11, maxPt.y - 16);
      marks += '<text x="' + tx.toFixed(1) + '" y="' + ty.toFixed(1) + '" text-anchor="' + anchor + '" class="chart-annot max">بیشترین: ' + faInt(summary.maxLetters) + ' حرف (مرحله ' + faInt(summary.maxLettersLevel) + ')</text>';
    }

    box.innerHTML = '<svg viewBox="0 0 ' + CW + ' ' + CH + '" role="img" aria-label="نمودار مجموع حروف هدف در هر مرحله">' +
      '<defs><linearGradient id="lettersFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.34"/><stop offset="100%" stop-color="#2dd4bf" stop-opacity="0.02"/></linearGradient></defs>' +
      yGridMarkup(yTicks, yMax) + xTickMarkup(from, to) +
      '<path d="' + areaPath + '" fill="url(#lettersFill)"/>' +
      '<path d="' + linePath + '" fill="none" stroke="#2dd4bf" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      dots + marks + hitRectsMarkup('letters', levels) + '</svg>';
  }

  function renderChartTiers(levels) {
    const box = $('chartTiers');
    if (!box) return;
    if (!levels.length) { box.innerHTML = '<div class="chart-empty">مرحله‌ای در این بازه نیست.</div>'; return; }
    const n = levels.length;
    const step = CPW / n;
    const from = levels[0].level, to = levels[n - 1].level;
    const yMax = 100;
    const yTicks = [0, 25, 50, 75, 100];
    const colors = { 1: '#34d399', 2: '#fbbf24', 3: '#c084fc' };
    let bars = '';
    levels.forEach(function (r, i) {
      const total = r.targets.length || 1;
      const x = CM.l + i * step + step * 0.12;
      const w = Math.max(1.4, step * 0.76);
      let yBottom = CM.t + CPH;
      [1, 2, 3].forEach(function (t) {
        const c = r.tierCounts[t];
        if (!c) return;
        const h = CPH * c / total;
        yBottom -= h;
        bars += '<rect class="tier-bar t' + t + '" x="' + x.toFixed(2) + '" y="' + yBottom.toFixed(2) + '" width="' + w.toFixed(2) + '" height="' + Math.max(0.5, h).toFixed(2) + '" fill="' + colors[t] + '" fill-opacity="0.9"/>';
      });
    });

    let unlock = '';
    [[26, 'شروع T2'], [56, 'شروع T3']].forEach(function (pair) {
      const lv = pair[0], label = pair[1];
      if (lv >= from && lv <= to) {
        const x = CM.l + (lv - from + 0.5) * step;
        const anchor = x > CW - 110 ? 'end' : 'start';
        const tx = anchor === 'end' ? x - 4 : x + 4;
        unlock += '<line x1="' + x.toFixed(1) + '" y1="' + CM.t + '" x2="' + x.toFixed(1) + '" y2="' + (CM.t + CPH) + '" stroke="rgba(245,196,91,.55)" stroke-width="1" stroke-dasharray="4 4"/>' +
          '<text x="' + tx.toFixed(1) + '" y="' + (CM.t + 12) + '" text-anchor="' + anchor + '" class="chart-annot unlock">' + label + '</text>';
      }
    });

    box.innerHTML = '<svg viewBox="0 0 ' + CW + ' ' + CH + '" role="img" aria-label="نمودار ترکیب سطح کلمات در هر مرحله">' +
      yGridMarkup(yTicks, yMax, function (v) { return faInt(v) + '٪'; }) +
      xTickMarkup(from, to) + bars + unlock + hitRectsMarkup('tiers', levels) + '</svg>';
  }

  function renderBands() {
    const tbody = $('bandTableBody');
    if (!tbody) return;
    const bands = ADMIN.bands;
    const countEl = $('bandCount');
    if (countEl) countEl.textContent = faInt(bands.length) + ' باند در بازه ' + faInt(ADMIN.rangeFrom) + ' تا ' + faInt(ADMIN.rangeTo);
    if (!bands.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="8">باندی در این بازه نیست.</td></tr>';
      return;
    }
    const html = bands.map(function (b) {
      const rangeLabel = b.from === b.to ? faInt(b.from) : faInt(b.from) + ' – ' + faInt(b.to);
      const lc = b.lengthCounts;
      const lenMix = '<span class="len-pill l3">3L: ' + faInt(lc[3]) + '</span>' +
        '<span class="len-pill l4">4L: ' + faInt(lc[4]) + '</span>' +
        '<span class="len-pill l5">5L: ' + faInt(lc[5]) + '</span>';
      const tierMix = '<span class="tier-stat t1">T1: ' + faNum(b.avgTiers[1], 1) + '</span>' +
        '<span class="tier-stat t2">T2: ' + faNum(b.avgTiers[2], 1) + '</span>' +
        '<span class="tier-stat t3">T3: ' + faNum(b.avgTiers[3], 1) + '</span>' +
        '<span class="tier-plan">طرح: ' + b.tierPlan.map(function (p) { return faInt(Math.round(p * 100)) + '٪'; }).join(' / ') + '</span>';
      return '<tr data-band-from="' + b.from + '" data-band-to="' + b.to + '">' +
        '<td><button type="button" class="band-range-btn" data-action="filter-band" data-from="' + b.from + '" data-to="' + b.to + '" title="نمایش مراحل این باند در جدول بررسی مراحل">' + rangeLabel + '</button>' +
        (b.handcrafted ? ' <span class="badge badge-tutorial">آموزش</span>' : '') + '</td>' +
        '<td><span class="grid-pill">' + faInt(b.rows) + '×' + faInt(b.cols) + '</span></td>' +
        '<td><span class="band-num">' + faInt(b.targetCount) + '</span></td>' +
        '<td><div class="len-mix">' + lenMix + '</div></td>' +
        '<td><div class="tier-mix">' + tierMix + '</div></td>' +
        '<td>' + faNum(b.avgTargets, 2) + '</td>' +
        '<td>' + faNum(b.avgLetters, 2) + '</td>' +
        '<td><span class="band-levels">' + faInt(b.levels) + ' مرحله</span></td>' +
        '</tr>';
    }).join('');
    tbody.innerHTML = html;
  }

  function renderCurveTab() {
    const s = ADMIN.summary;
    if (!s) return;
    const levels = levelsInRange();

    // Pacing highlight chips
    const strip = $('pacingStrip');
    if (strip) {
      const chips = [];
      const jumps = levels.filter(function (r) { return r.level > 1 && r.deltaCount > 0; });
      jumps.forEach(function (r) {
        const prevCount = r.targets.length - r.deltaCount;
        chips.push('<span class="pace-chip pace-warn"><span class="pace-label">پرش تعداد در مرحله ' + faInt(r.level) + '</span><span class="pace-val">' + faInt(prevCount) + ' به ' + faInt(r.targets.length) + ' کلمه</span></span>');
      });
      if (s.maxLettersLevel) {
        chips.push('<span class="pace-chip pace-gold"><span class="pace-label">سنگین‌ترین مرحله</span><span class="pace-val">مرحله ' + faInt(s.maxLettersLevel) + ' · ' + faInt(s.maxLetters) + ' حرف</span></span>');
      }
      chips.push('<span class="pace-chip"><span class="pace-label">میانگین هر باند</span><span class="pace-val">' + faNum(s.avgTargetsPerBand, 2) + ' کلمه</span></span>');
      chips.push('<span class="pace-chip"><span class="pace-label">میانگین حروف هر مرحله</span><span class="pace-val">' + faNum(s.avgLettersPerStage, 2) + '</span></span>');
      chips.push(s.spikes.length
        ? '<span class="pace-chip pace-warn"><span class="pace-label">جهش‌های سختی</span><span class="pace-val">' + faInt(s.spikes.length) + ' مورد (' + s.spikes.map(faInt).join('، ') + ')</span></span>'
        : '<span class="pace-chip pace-ok"><span class="pace-label">جهش سختی</span><span class="pace-val">۰ مورد</span></span>');
      chips.push(s.deadlocks.length
        ? '<span class="pace-chip pace-warn"><span class="pace-label">بن‌بست</span><span class="pace-val">' + faInt(s.deadlocks.length) + ' مرحله</span></span>'
        : '<span class="pace-chip pace-ok"><span class="pace-label">بن‌بست</span><span class="pace-val">۰ مورد</span></span>');
      chips.push('<span class="pace-chip"><span class="pace-label">طرح سطح</span><span class="pace-val">T2 از مرحله ۲۶ · T3 از مرحله ۵۶</span></span>');
      strip.innerHTML = chips.join('');
    }

    renderChartTargets(levels);
    renderChartLetters(levels);
    renderChartTiers(levels);

    const l1 = $('legendT1Count'), l2 = $('legendT2Count'), l3 = $('legendT3Count');
    if (l1) l1.textContent = faInt(s.tierTotalsInRange[1]);
    if (l2) l2.textContent = faInt(s.tierTotalsInRange[2]);
    if (l3) l3.textContent = faInt(s.tierTotalsInRange[3]);

    renderBands();
  }

  /* ---- Chart tooltip ---- */
  function hideChartTooltip() {
    const tip = $('chartTooltip');
    if (tip) tip.hidden = true;
  }

  function chartTooltipHtml(r) {
    const badges = [];
    if (r.tutorial) badges.push('آموزش');
    if (r.milestone) badges.push('نقطه عطف');
    if (r.chest) badges.push('صندوقچه');
    if (r.spike) badges.push('جهش سختی: ' + spikeReasonsFa(r));
    if (r.deadlock) badges.push('بن‌بست!');
    return '<div class="tt-head"><b>مرحله ' + faInt(r.level) + '</b><span class="tt-grid">' + faInt(r.rows) + '×' + faInt(r.cols) + '</span></div>' +
      '<div class="tt-row">کلمات هدف: <b>' + faInt(r.targets.length) + '</b> · مجموع حروف: <b>' + faInt(r.totalLetters) + '</b> · تخته: <b>ثابت</b></div>' +
      '<div class="tt-row"><span class="tt-t1">T1: ' + faInt(r.tierCounts[1]) + '</span> · <span class="tt-t2">T2: ' + faInt(r.tierCounts[2]) + '</span> · <span class="tt-t3">T3: ' + faInt(r.tierCounts[3]) + '</span></div>' +
      '<div class="tt-words">' + r.displayTargets.map(escapeHtml).join(' · ') + '</div>' +
      (badges.length ? '<div class="tt-badges">' + badges.join(' · ') + '</div>' : '');
  }

  function bindChartTooltips() {
    document.addEventListener('mousemove', function (evt) {
      const target = evt.target;
      const hit = target && target.closest ? target.closest('.chart-hit') : null;
      if (!hit) { hideChartTooltip(); return; }
      const level = Number(hit.getAttribute('data-level'));
      const rec = ADMIN.levels[level - 1];
      if (!rec) { hideChartTooltip(); return; }
      const tip = $('chartTooltip');
      if (!tip) return;
      tip.innerHTML = chartTooltipHtml(rec);
      tip.hidden = false;
      const pad = 14;
      const tw = tip.offsetWidth || 220;
      const th = tip.offsetHeight || 110;
      let left = evt.clientX + pad;
      let top = evt.clientY + pad;
      if (left + tw > window.innerWidth - 8) left = evt.clientX - tw - pad;
      if (top + th > window.innerHeight - 8) top = evt.clientY - th - pad;
      tip.style.left = Math.max(8, left) + 'px';
      tip.style.top = Math.max(8, top) + 'px';
    });
    window.addEventListener('scroll', hideChartTooltip, true);
    document.addEventListener('mouseleave', hideChartTooltip);
  }

  /* ==========================================================================
   *  8) Render: Dictionary & Wordbank Auditor (Tab 3)
   * ========================================================================*/
  function getDictFilteredWords() {
    const f = ADMIN.dictFilters;
    const q = String(f.search || '').trim() ? normalizeWord(String(f.search).trim()) : '';
    const d = ADMIN.dict;
    const wantTarget = f.pool === 'target' || f.pool === 'all';
    const wantBonus = f.pool === 'bonus' || f.pool === 'all';
    const out = [];

    if (wantTarget) {
      d.targetWords.forEach(function (item) {
        if (f.len !== 'all' && item.len !== Number(f.len)) return;
        if (f.tier !== 'all' && item.tier !== Number(f.tier)) return;
        if (q && item.norm.indexOf(q) === -1) return;
        out.push(item);
      });
    }
    if (wantBonus) {
      d.bonusOnlyWords.forEach(function (item) {
        if (f.len !== 'all' && item.len !== Number(f.len)) return;
        if (f.tier !== 'all') return; // bonus-only words have no tier
        if (q && item.norm.indexOf(q) === -1) return;
        out.push(item);
      });
    }
    if (f.pool === 'all') {
      out.sort(function (a, b) {
        if (a.len !== b.len) return a.len - b.len;
        if (a.pool !== b.pool) return a.pool === 'target' ? -1 : 1;
        return a.order - b.order;
      });
    }
    return out;
  }

  function renderDictList() {
    const box = $('dictWordList');
    const countEl = $('dictListCount');
    if (!box || !ADMIN.dict) return;
    const words = getDictFilteredWords();
    if (countEl) {
      const lc = { 3: 0, 4: 0, 5: 0 };
      words.forEach(function (w) { lc[w.len] += 1; });
      countEl.textContent = 'نمایش ' + faInt(words.length) + ' کلمه · ۳ حرفی: ' + faInt(lc[3]) + ' · ۴ حرفی: ' + faInt(lc[4]) + ' · ۵ حرفی: ' + faInt(lc[5]);
    }
    if (!words.length) {
      const f = ADMIN.dictFilters;
      let msg = 'کلمه‌ای با این فیلترها پیدا نشد.';
      if (f.pool === 'bonus' && f.tier !== 'all') {
        msg = 'کلمات ذخیره (BONUS-only) سطح‌بندی T1/T2/T3 ندارند؛ برای فیلتر سطح، استخر «کلمات اصلی (TARGET)» یا «همه» را انتخاب کنید.';
      }
      box.innerHTML = '<div class="empty-note">' + msg + '</div>';
      return;
    }
    const html = words.map(function (item) {
      const isTarget = item.pool === 'target';
      const flagged = isTarget && ADMIN.flags.has(item.norm);
      const useCount = isTarget ? ((ADMIN.wordUsage.get(item.norm) || []).length) : 0;
      const badge = isTarget
        ? '<span class="tier-badge t' + item.tier + '">T' + item.tier + '</span>'
        : '<span class="pool-badge bonus">ذخیره</span>';
      const useHtml = isTarget
        ? '<span class="dict-use' + (useCount ? '' : ' zero') + '" title="' + (useCount ? 'در ' + faInt(useCount) + ' مرحله به‌عنوان هدف استفاده شده' : 'در مراحل تولیدشده استفاده نشده') + '">×' + faInt(useCount) + '</span>' + flagBtnHtml(item.norm)
        : '<span class="dict-use bonus-tag" title="فقط در قلک جایزه معتبر است">فقط جایزه</span>';
      return '<div class="dict-item ' + (isTarget ? 'tier-' + item.tier : 'bonus') + (flagged ? ' is-flagged' : '') + '"' +
        ' data-word="' + escapeHtml(item.norm) + '" data-display="' + escapeHtml(item.display) + '" data-norm="' + escapeHtml(item.norm) + '"' +
        ' data-pool="' + item.pool + '" data-len="' + item.len + '" data-tier="' + (isTarget ? item.tier : '') + '">' +
        badge +
        '<button type="button" class="dict-word-btn" data-action="lookup-word" data-lookup="' + escapeHtml(item.display) + '" title="نمایش جزئیات «' + escapeHtml(item.display) + '»">' + escapeHtml(item.display) + '</button>' +
        '<span class="dict-len">' + faInt(item.len) + ' حرفی</span>' +
        useHtml +
        '</div>';
    }).join('');
    box.innerHTML = html;
  }

  function renderLookup() {
    const input = $('dictLookupInput');
    const box = $('dictLookupResult');
    const clearBtn = $('clearLookupBtn');
    if (!input || !box) return;
    const raw = input.value;
    if (clearBtn) clearBtn.hidden = !raw.length;
    const trimmed = raw.trim();
    if (!trimmed) {
      box.innerHTML = '<div class="lookup-empty">' +
        '<div class="lookup-empty-icon" aria-hidden="true">🔎</div>' +
        '<div>هر کلمه فارسی ۳ تا ۵ حرفی را تایپ کنید تا وضعیت آن در دیکشنری و فهرست مراحل استفاده مشخص شود.</div>' +
        '<div class="lookup-legend">' +
        '<span class="status-pill status-target">TARGET (T1 / T2 / T3)</span>' +
        '<span class="status-pill status-bonus">BONUS-only</span>' +
        '<span class="status-pill status-missing">موجود نیست</span>' +
        '</div></div>';
      return;
    }

    const norm = normalizeWord(trimmed);
    const len = norm.length;
    const totalGenerated = ADMIN.levels.length;
    const isTarget = ADMIN.dict.targetSet.has(norm);
    const inDict = DICT_SET.has(norm);

    if (isTarget) {
      const tier = wordDifficultyTier(norm);
      const stages = ADMIN.wordUsage.get(norm) || [];
      const tierDesc = tier === 1 ? 'بسیار روزمره (هسته اصلی)' : tier === 2 ? 'آشنا و روزمره' : 'چالش‌برانگیز اما آشنا';
      const usageChips = stages.length
        ? stages.slice(0, 40).map(function (lv) {
            return '<button type="button" class="stage-link" data-action="jump-stage" data-level="' + lv + '" title="رفتن به مرحله ' + faInt(lv) + ' و باز کردن جزئیات">مرحله ' + faInt(lv) + '</button>';
          }).join('') + (stages.length > 40 ? '<span class="stage-more">+' + faInt(stages.length - 40) + ' مرحله دیگر</span>' : '')
        : '<span class="muted">هنوز در هیچ مرحله‌ای از کمپین ' + faInt(1) + ' تا ' + faInt(totalGenerated) + ' به‌عنوان کلمه هدف استفاده نشده است.</span>';
      box.innerHTML = '<div class="lookup-card-inner status-target">' +
        '<div class="lookup-main">' +
        '<div class="lookup-word-big">' + escapeHtml(disp(norm)) + '</div>' +
        '<div class="lookup-pills">' +
        '<span class="status-pill status-target">TARGET · T' + tier + '</span>' +
        '<span class="tier-badge t' + tier + '">T' + tier + '</span>' +
        '<span class="meta-pill">' + faInt(len) + ' حرفی</span>' +
        '<span class="meta-pill">' + tierDesc + '</span>' +
        '<span class="meta-pill">' + (stages.length ? faInt(stages.length) + ' بار هدف شده' : 'در مراحل تولیدشده هدف نشده') + '</span>' +
        '</div>' +
        (norm !== trimmed ? '<div class="lookup-norm-note">شکل نرمال‌شده برای جستجو: ' + escapeHtml(norm) + '</div>' : '') +
        '<div class="lookup-flag-row">' + flagBtnHtml(norm) + '<span>نشان‌گذاری این کلمه به‌عنوان نامناسب (🚩)</span></div>' +
        '</div>' +
        '<div class="lookup-usage">' +
        '<div class="usage-title">مراحل استفاده‌شده به‌عنوان کلمه هدف (' + faInt(stages.length) + ' مرحله در کمپین ۱ تا ' + faInt(totalGenerated) + '):</div>' +
        '<div class="usage-chips">' + usageChips + '</div>' +
        '</div></div>';
      return;
    }

    if (inDict) {
      box.innerHTML = '<div class="lookup-card-inner status-bonus">' +
        '<div class="lookup-main">' +
        '<div class="lookup-word-big">' + escapeHtml(disp(norm)) + '</div>' +
        '<div class="lookup-pills">' +
        '<span class="status-pill status-bonus">BONUS-only</span>' +
        '<span class="pool-badge bonus">ذخیره (قلک)</span>' +
        '<span class="meta-pill">' + faInt(len) + ' حرفی</span>' +
        '<span class="meta-pill">بدون سطح T1/T2/T3</span>' +
        '</div>' +
        (norm !== trimmed ? '<div class="lookup-norm-note">شکل نرمال‌شده برای جستجو: ' + escapeHtml(norm) + '</div>' : '') +
        '<div class="lookup-norm-note">این کلمه در دیکشنری معتبر است و در قلک جایزه (BONUS) شمرده می‌شود، اما هدف هیچ مرحله‌ای نیست.</div>' +
        '</div>' +
        '<div class="lookup-usage">' +
        '<div class="usage-title">مراحل استفاده‌شده به‌عنوان کلمه هدف:</div>' +
        '<div class="usage-chips"><span class="muted">در هیچ مرحله‌ای از کمپین ' + faInt(1) + ' تا ' + faInt(totalGenerated) + ' به‌عنوان کلمه هدف استفاده نمی‌شود.</span></div>' +
        '</div></div>';
      return;
    }

    let reason = 'این کلمه در دیکشنری ' + faInt(ADMIN.dict.dictSetTotal) + ' کلمه‌ای بازی وجود ندارد.';
    if (len < 3 || len > 5) {
      reason = 'طول کلمه باید بین ۳ تا ۵ حرف باشد (طول فعلی: ' + faInt(len) + ' حرف).';
    } else if (/[a-zA-Z0-9]/.test(trimmed)) {
      reason = 'فقط کلمات فارسی ۳ تا ۵ حرفی در دیکشنری بازی وجود دارند.';
    }
    box.innerHTML = '<div class="lookup-card-inner status-missing">' +
      '<div class="lookup-main">' +
      '<div class="lookup-word-big">' + escapeHtml(trimmed) + '</div>' +
      '<div class="lookup-pills">' +
      '<span class="status-pill status-missing">موجود نیست</span>' +
      '<span class="meta-pill">' + faInt(len) + ' حرف</span>' +
      '</div>' +
      (norm && norm !== trimmed ? '<div class="lookup-norm-note">شکل نرمال‌شده برای جستجو: ' + escapeHtml(norm) + '</div>' : '') +
      '<div class="lookup-norm-note">' + reason + '</div>' +
      '</div>' +
      '<div class="lookup-usage">' +
      '<div class="usage-title">راهنما:</div>' +
      '<div class="usage-chips"><span class="muted">اگر فکر می‌کنید این کلمه باید در بازی باشد، می‌توانید آن را در فهرست کلمات بررسی و برای بازبینی یادداشت کنید.</span></div>' +
      '</div></div>';
  }

  /* ==========================================================================
   *  9) Flag tray & persistence (real localStorage, isolated key)
   * ========================================================================*/
  function loadFlags() {
    try {
      const real = window.__ADMIN_REAL_STORAGE__;
      if (!real) return;
      const raw = real.getItem(FLAG_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      let list = [];
      if (Array.isArray(parsed)) list = parsed;
      else if (parsed && Array.isArray(parsed.words)) list = parsed.words;
      else if (parsed && Array.isArray(parsed.flags)) list = parsed.flags;
      else if (parsed && typeof parsed === 'object') list = Object.keys(parsed).filter(function (k) { return parsed[k]; });
      list.forEach(function (item) {
        let word = '';
        if (typeof item === 'string') word = item;
        else if (item && typeof item === 'object') word = item.word || item.w || item.display || '';
        word = String(word || '').trim();
        if (!word) return;
        const norm = normalizeWord(word);
        if (!norm) return;
        // Preserve the exact spelling found in storage (works for both display
        // spellings like «آجیل» and normalized keys like «اجیل»).
        ADMIN.flags.set(norm, word);
      });
    } catch (e) { /* corrupted flags storage — ignore safely */ }
  }

  function saveFlags() {
    try {
      const real = window.__ADMIN_REAL_STORAGE__;
      if (real && typeof real.setItem === 'function') {
        real.setItem(FLAG_STORAGE_KEY, JSON.stringify(Array.from(ADMIN.flags.values())));
      }
    } catch (e) { /* storage unavailable — flags stay in memory for this session */ }
  }

  function updateFlagTray() {
    const tray = $('flagTray');
    const chips = $('flagChips');
    const count = $('flagCount');
    if (!tray || !chips) return;
    const entries = Array.from(ADMIN.flags.entries());
    if (count) count.textContent = faInt(entries.length);
    if (!entries.length) {
      tray.hidden = true;
      chips.innerHTML = '';
      return;
    }
    chips.innerHTML = entries.map(function (pair) {
      const norm = pair[0], display = pair[1];
      return '<span class="flag-chip" data-flag-word="' + escapeHtml(display) + '" data-norm="' + escapeHtml(norm) + '">' +
        '<span>' + escapeHtml(display) + '</span>' +
        '<button type="button" class="flag-chip-remove" data-action="unflag" data-remove-word="' + escapeHtml(norm) + '" aria-label="حذف ' + escapeHtml(display) + ' از فهرست نشان‌دارها" title="حذف از فهرست"></button>' +
        '</span>';
    }).join('');
    tray.hidden = false;
  }

  function syncFlagUI(norm) {
    const buttons = document.querySelectorAll('button[data-action="flag"]');
    const flagged = ADMIN.flags.has(norm);
    buttons.forEach(function (btn) {
      if (btn.getAttribute('data-norm') !== norm) return;
      btn.classList.toggle('is-flagged', flagged);
      btn.setAttribute('aria-pressed', flagged ? 'true' : 'false');
      const chip = btn.closest ? btn.closest('.word-chip') : null;
      if (chip) chip.classList.toggle('is-flagged', flagged);
      const item = btn.closest ? btn.closest('.dict-item') : null;
      if (item) item.classList.toggle('is-flagged', flagged);
    });
  }

  function toggleFlag(normInput) {
    const norm = normalizeWord(String(normInput || ''));
    if (!norm) return;
    if (ADMIN.flags.has(norm)) {
      ADMIN.flags.delete(norm);
      saveFlags();
      updateFlagTray();
      syncFlagUI(norm);
      showToast('نشان «' + disp(norm) + '» برداشته شد');
    } else {
      ADMIN.flags.set(norm, disp(norm));
      saveFlags();
      updateFlagTray();
      syncFlagUI(norm);
      showToast('«' + disp(norm) + '» به فهرست کلمات نشان‌دار اضافه شد');
    }
    updateDebugState();
  }

  function removeFlag(normInput) {
    const norm = normalizeWord(String(normInput || ''));
    if (!norm || !ADMIN.flags.has(norm)) return;
    const display = ADMIN.flags.get(norm) || disp(norm);
    ADMIN.flags.delete(norm);
    saveFlags();
    updateFlagTray();
    syncFlagUI(norm);
    showToast('«' + display + '» از فهرست نشان‌دارها حذف شد');
    updateDebugState();
  }

  function clearFlags() {
    if (!ADMIN.flags.size) return;
    const norms = Array.from(ADMIN.flags.keys());
    ADMIN.flags.clear();
    saveFlags();
    updateFlagTray();
    norms.forEach(syncFlagUI);
    showToast('فهرست کلمات نشان‌دار پاک شد');
    updateDebugState();
  }

  function copyFlags() {
    const words = Array.from(ADMIN.flags.values());
    if (!words.length) {
      showToast('هیچ کلمه‌ای نشان‌دار نشده است');
      return;
    }
    const text = words.join('، ');
    window.__ADMIN_LAST_COPIED__ = text;
    let done = false;
    const fallbackCopy = function () {
      let ok = false;
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.left = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = !!(document.execCommand && document.execCommand('copy'));
        ta.remove();
      } catch (e) { ok = false; }
      showToast(ok
        ? 'لیست ' + faInt(words.length) + ' کلمه نشان‌دار کپی شد'
        : 'کپی خودکار ممکن نشد؛ متن لیست: ' + text);
    };
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(function () {
          showToast('لیست ' + faInt(words.length) + ' کلمه نشان‌دار کپی شد');
        }).catch(function () { fallbackCopy(); });
        done = true;
      }
    } catch (e) { done = false; }
    if (!done) fallbackCopy();
  }

  /* ==========================================================================
   *  10) Exports (CSV / JSON) — filtered stage report
   * ========================================================================*/
  function csvCell(value) {
    return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  }

  function gridAsText(r) {
    return r.cells.map(function (row) {
      return row.map(function (c) { return c.letter; }).join(' ');
    }).join(' / ');
  }

  function exportCsv() {
    const rows = getFilteredLevels();
    const header = [
      'مرحله', 'ابعاد', 'تعداد کلمه', 'کلمات هدف (نمایش)', 'کلمات هدف (کلید نرمال‌شده)', 'سطح‌ها', 'طول‌ها',
      'تخته‌ی ثابت', 'مجموع حروف', 'توزیع سطح', 'جایزه پایه', 'پاداش نقطه عطف', 'جایزه کل', 'صندوقچه',
      'جهش سختی', 'دلایل جهش', 'بن‌بست', 'دلایل بن‌بست', 'تعداد لغزش', 'کلمات کاشته‌شده', 'کلمات غیرکاشته (روی همان تخته)', 'جدول اولیه'
    ];
    const lines = [header.map(csvCell).join(',')];
    rows.forEach(function (r) {
      const line = [
        r.level,
        r.rows + 'x' + r.cols,
        r.targets.length,
        r.displayTargets.join(' | '),
        r.targets.join(' | '),
        r.tiers.map(function (t) { return 'T' + t; }).join(' | '),
        r.lengths.join(' | '),
        r.waves,
        r.totalLetters,
        'T1:' + r.tierCounts[1] + ' T2:' + r.tierCounts[2] + ' T3:' + r.tierCounts[3],
        r.rewardBase,
        r.rewardBonus,
        r.rewardTotal,
        r.chestReward,
        r.spike ? 'بله' : 'خیر',
        r.spikeReasons.join(' | '),
        r.deadlock ? 'بله' : 'خیر',
        r.deadlockReasons.join(' | '),
        r.movesCount,
        r.plantedTargets.map(disp).join(' | '),
        r.deferredTargets.map(disp).join(' | '),
        gridAsText(r)
      ];
      lines.push(line.map(csvCell).join(','));
    });
    const content = '\uFEFF' + lines.join('\r\n');
    const filename = 'charkhvazhe-stages_' + ADMIN.rangeFrom + '-' + ADMIN.rangeTo + '_nonce' + ADMIN.nonce + '.csv';
    downloadFile(filename, content, 'text/csv;charset=utf-8');
    ADMIN.lastExport = { format: 'csv', filename: filename, count: rows.length, bytes: content.length, content: content };
    window.__ADMIN_LAST_EXPORT__ = ADMIN.lastExport;
    showToast('خروجی CSV با ' + faInt(rows.length) + ' مرحله آماده شد');
  }

  function exportJson() {
    const rows = getFilteredLevels();
    const payload = {
      meta: {
        app: 'چرخ‌واژه — داشبورد مدیریت و بررسی مراحل',
        generatedAt: new Date().toISOString(),
        rangeFrom: ADMIN.rangeFrom,
        rangeTo: ADMIN.rangeTo,
        nonce: ADMIN.nonce,
        generatedUpTo: ADMIN.levels.length,
        count: rows.length,
        filters: {
          grid: ADMIN.filters.grid,
          count: ADMIN.filters.count,
          tier: ADMIN.filters.tier,
          search: ADMIN.filters.search
        },
        summary: ADMIN.summary
      },
      stages: rows.map(function (r) {
        return {
          level: r.level, nonce: r.nonce, rows: r.rows, cols: r.cols, gridSize: r.gridSize,
          targets: r.targets, displayTargets: r.displayTargets, tiers: r.tiers, lengths: r.lengths,
          tierCounts: r.tierCounts, lengthCounts: r.lengthCounts, totalLetters: r.totalLetters,
          plantedTargets: r.plantedTargets, deferredTargets: r.deferredTargets, waves: r.waves, staticBoard: r.staticBoard,
          cells: r.cells, movesCount: r.movesCount, handcrafted: r.handcrafted,
          rewardBase: r.rewardBase, rewardBonus: r.rewardBonus, rewardTotal: r.rewardTotal,
          milestone: r.milestone, chest: r.chest, chestReward: r.chestReward, tutorial: r.tutorial,
          deadlock: r.deadlock, deadlockReasons: r.deadlockReasons,
          spike: r.spike, spikeReasons: r.spikeReasons, deltaLetters: r.deltaLetters, deltaCount: r.deltaCount
        };
      })
    };
    const content = JSON.stringify(payload, null, 2);
    const filename = 'charkhvazhe-stages_' + ADMIN.rangeFrom + '-' + ADMIN.rangeTo + '_nonce' + ADMIN.nonce + '.json';
    downloadFile(filename, content, 'application/json;charset=utf-8');
    ADMIN.lastExport = { format: 'json', filename: filename, count: rows.length, bytes: content.length, content: content };
    window.__ADMIN_LAST_EXPORT__ = ADMIN.lastExport;
    showToast('خروجی JSON با ' + faInt(rows.length) + ' مرحله آماده شد');
  }

  function downloadFile(filename, content, mime) {
    try {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 1600);
    } catch (e) { /* ignore in restricted environments */ }
  }

  /* ==========================================================================
   *  11) UI actions: tabs, range/nonce, filters, details, lookup, jump
   * ========================================================================*/
  let toastTimer = null;
  function showToast(message) {
    const el = $('adminToast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function switchTab(tab) {
    if (['stages', 'curve', 'dict'].indexOf(tab) === -1) return;
    ADMIN.activeTab = tab;
    document.querySelectorAll('.tab-btn').forEach(function (b) {
      const active = b.getAttribute('data-tab') === tab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'tab-' + tab);
    });
    hideChartTooltip();
  }

  function syncRangeInputs() {
    const fromEl = $('rangeFrom');
    const toEl = $('rangeTo');
    if (fromEl) fromEl.value = String(ADMIN.rangeFrom);
    if (toEl) toEl.value = String(ADMIN.rangeTo);
    document.querySelectorAll('.preset-btn').forEach(function (b) {
      const f = Number(b.getAttribute('data-preset-from'));
      const t = Number(b.getAttribute('data-preset-to'));
      b.classList.toggle('active', f === ADMIN.rangeFrom && t === ADMIN.rangeTo);
    });
  }

  function readRangeInputs() {
    const fromEl = $('rangeFrom');
    const toEl = $('rangeTo');
    let from = clampInt(fromEl ? fromEl.value : ADMIN.rangeFrom, 1, MAX_LEVEL, ADMIN.rangeFrom);
    let to = clampInt(toEl ? toEl.value : ADMIN.rangeTo, 1, MAX_LEVEL, ADMIN.rangeTo);
    if (from > to) to = from;
    return { from: from, to: to };
  }

  function renderAll() {
    renderSummary();
    renderStageTable();
    renderCurveTab();
    renderDictList();
    renderLookup();
    updateDebugState();
  }

  function recomputeAndRender() {
    // cancel any in-flight generation when the requested range is already cached
    ADMIN.genToken += 1;
    ADMIN.generating = false;
    recomputeDerived();
    renderAll();
    showLoading(false);
    window.__ADMIN_READY__ = true;
    updateDebugState();
  }

  function applyRange(fromValue, toValue) {
    let from = clampInt(fromValue, 1, MAX_LEVEL, ADMIN.rangeFrom);
    let to = clampInt(toValue, 1, MAX_LEVEL, ADMIN.rangeTo);
    if (from > to) to = from;
    ADMIN.rangeFrom = from;
    ADMIN.rangeTo = to;
    syncRangeInputs();
    if (ADMIN.levels.length < to) {
      // extend the existing prefix (or start fresh if cache is empty)
      startGeneration({ reset: ADMIN.levels.length === 0, target: to });
    } else {
      recomputeAndRender();
    }
  }

  function applyRangeFromInputs() {
    const r = readRangeInputs();
    applyRange(r.from, r.to);
  }

  function applyNonce(value) {
    const nonce = Math.max(0, Math.floor(Number(value) || 0));
    const r = readRangeInputs();
    ADMIN.nonce = nonce;
    ADMIN.rangeFrom = r.from;
    ADMIN.rangeTo = r.to;
    syncRangeInputs();
    const sel = $('nonceSelect');
    if (sel && String(nonce) !== sel.value) {
      // keep selector in sync for custom values if ever set programmatically
      let found = false;
      for (let i = 0; i < sel.options.length; i++) if (sel.options[i].value === String(nonce)) found = true;
      if (found) sel.value = String(nonce);
    }
    startGeneration({ reset: true, target: ADMIN.rangeTo });
  }

  function syncStageFilterInputs() {
    const f = ADMIN.filters;
    const gridEl = $('filterGrid'), countEl = $('filterCount'), tierEl = $('filterTier'), searchEl = $('searchWord');
    if (gridEl) gridEl.value = f.grid;
    if (countEl) countEl.value = f.count;
    if (tierEl) tierEl.value = f.tier;
    if (searchEl) searchEl.value = f.search;
  }

  function resetStageFilters() {
    ADMIN.filters = { grid: 'all', count: 'all', tier: 'all', search: '' };
    syncStageFilterInputs();
    renderStageTable();
  }

  function resetDictFilters() {
    ADMIN.dictFilters = { pool: 'target', len: 'all', tier: 'all', search: '' };
    const poolEl = $('dictPool'), lenEl = $('dictLen'), tierEl = $('dictTier'), searchEl = $('dictListSearch');
    if (poolEl) poolEl.value = 'target';
    if (lenEl) lenEl.value = 'all';
    if (tierEl) tierEl.value = 'all';
    if (searchEl) searchEl.value = '';
    renderDictList();
  }

  function toggleDetails(level) {
    if (!Number.isFinite(level)) return;
    if (ADMIN.openDetails.has(level)) ADMIN.openDetails.delete(level);
    else ADMIN.openDetails.add(level);
    renderStageTable();
    if (ADMIN.openDetails.has(level)) {
      const dr = document.querySelector('#stageTableBody tr[data-detail-for="' + level + '"]');
      if (dr && dr.scrollIntoView) {
        try { dr.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    }
  }

  function jumpToStage(level) {
    if (!Number.isFinite(level) || level < 1 || level > MAX_LEVEL) return;
    let from = ADMIN.rangeFrom, to = ADMIN.rangeTo;
    let needRange = false;
    if (level < from) { from = level; needRange = true; }
    if (level > to) { to = Math.min(MAX_LEVEL, level); needRange = true; }
    ADMIN.openDetails.add(level);
    switchTab('stages');
    if (needRange) {
      applyRange(from, to);
    } else {
      renderStageTable();
    }
    setTimeout(function () {
      const row = document.querySelector('#stageTableBody tr[data-level="' + level + '"]');
      if (row && row.scrollIntoView) {
        try { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
      }
    }, 80);
  }

  function filterByBand(from, to) {
    const f = clampInt(from, 1, MAX_LEVEL, ADMIN.rangeFrom);
    const t = clampInt(to, 1, MAX_LEVEL, ADMIN.rangeTo);
    ADMIN.filters = { grid: 'all', count: 'all', tier: 'all', search: '' };
    syncStageFilterInputs();
    switchTab('stages');
    applyRange(f, Math.max(f, t));
    setTimeout(function () {
      const bar = document.querySelector('.tabs-bar');
      if (bar && bar.scrollIntoView) {
        try { bar.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ }
      }
    }, 60);
  }

  function doLookupWord(word) {
    const input = $('dictLookupInput');
    if (!input) return;
    input.value = word;
    renderLookup();
    const card = document.querySelector('.lookup-card');
    if (card && card.scrollIntoView) {
      try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ }
    }
  }

  /* ==========================================================================
   *  12) Event wiring
   * ========================================================================*/
  function onClick(evt) {
    const target = evt.target;
    if (!target || !target.closest) return;
    const actionEl = target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');

    switch (action) {
      case 'tab':
        switchTab(actionEl.getAttribute('data-tab'));
        break;
      case 'apply-range':
        applyRangeFromInputs();
        break;
      case 'preset-range': {
        const f = Number(actionEl.getAttribute('data-preset-from'));
        const t = Number(actionEl.getAttribute('data-preset-to'));
        applyRange(f, t);
        break;
      }
      case 'reset-filters':
        resetStageFilters();
        break;
      case 'clear-search': {
        const s = $('searchWord');
        if (s) s.value = '';
        ADMIN.filters.search = '';
        renderStageTable();
        if (s) s.focus();
        break;
      }
      case 'export-csv':
        exportCsv();
        break;
      case 'export-json':
        exportJson();
        break;
      case 'details':
        toggleDetails(Number(actionEl.getAttribute('data-level')));
        break;
      case 'flag':
        evt.preventDefault();
        toggleFlag(actionEl.getAttribute('data-norm') || actionEl.getAttribute('data-flag-word'));
        break;
      case 'unflag':
        evt.preventDefault();
        removeFlag(actionEl.getAttribute('data-remove-word'));
        break;
      case 'copy-flags':
        copyFlags();
        break;
      case 'clear-flags':
        clearFlags();
        break;
      case 'lookup-word':
        doLookupWord(actionEl.getAttribute('data-lookup') || actionEl.textContent);
        break;
      case 'lookup-example': {
        const word = actionEl.getAttribute('data-lookup-example') || actionEl.textContent;
        const input = $('dictLookupInput');
        if (input) { input.value = word; renderLookup(); input.focus(); }
        break;
      }
      case 'clear-lookup': {
        const input = $('dictLookupInput');
        if (input) { input.value = ''; renderLookup(); input.focus(); }
        break;
      }
      case 'reset-dict-filters':
        resetDictFilters();
        break;
      case 'jump-stage':
        jumpToStage(Number(actionEl.getAttribute('data-level')));
        break;
      case 'filter-band':
        filterByBand(Number(actionEl.getAttribute('data-from')), Number(actionEl.getAttribute('data-to')));
        break;
      default:
        break;
    }
  }

  function bindEvents() {
    document.addEventListener('click', onClick);

    const nonceSel = $('nonceSelect');
    if (nonceSel) {
      nonceSel.addEventListener('change', function () { applyNonce(nonceSel.value); });
    }

    ['rangeFrom', 'rangeTo'].forEach(function (id) {
      const el = $(id);
      if (!el) return;
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); applyRangeFromInputs(); }
      });
    });

    const searchEl = $('searchWord');
    if (searchEl) {
      const applySearch = debounce(function () {
        ADMIN.filters.search = searchEl.value;
        renderStageTable();
      }, 110);
      searchEl.addEventListener('input', applySearch);
    }

    const gridEl = $('filterGrid');
    if (gridEl) gridEl.addEventListener('change', function () { ADMIN.filters.grid = gridEl.value; renderStageTable(); });
    const countEl = $('filterCount');
    if (countEl) countEl.addEventListener('change', function () { ADMIN.filters.count = countEl.value; renderStageTable(); });
    const tierEl = $('filterTier');
    if (tierEl) tierEl.addEventListener('change', function () { ADMIN.filters.tier = tierEl.value; renderStageTable(); });

    const lookupEl = $('dictLookupInput');
    if (lookupEl) lookupEl.addEventListener('input', renderLookup);

    const poolEl = $('dictPool');
    if (poolEl) {
      poolEl.addEventListener('change', function () {
        ADMIN.dictFilters.pool = poolEl.value;
        if (poolEl.value === 'bonus' && ADMIN.dictFilters.tier !== 'all') {
          ADMIN.dictFilters.tier = 'all';
          const tierSelect = $('dictTier');
          if (tierSelect) tierSelect.value = 'all';
        }
        renderDictList();
      });
    }
    const dictLenEl = $('dictLen');
    if (dictLenEl) dictLenEl.addEventListener('change', function () { ADMIN.dictFilters.len = dictLenEl.value; renderDictList(); });
    const dictTierEl = $('dictTier');
    if (dictTierEl) dictTierEl.addEventListener('change', function () { ADMIN.dictFilters.tier = dictTierEl.value; renderDictList(); });
    const dictSearchEl = $('dictListSearch');
    if (dictSearchEl) {
      const applyDictSearch = debounce(function () {
        ADMIN.dictFilters.search = dictSearchEl.value;
        renderDictList();
      }, 110);
      dictSearchEl.addEventListener('input', applyDictSearch);
    }
  }

  /* ==========================================================================
   *  13) Fatal error + init
   * ========================================================================*/
  function failFatal(err) {
    ADMIN.generating = false;
    window.__ADMIN_READY__ = false;
    const box = $('fatalError');
    const detail = $('fatalErrorDetail');
    if (box && detail) {
      detail.textContent = String((err && err.stack) || err || 'خطای ناشناخته');
      box.hidden = false;
    }
    showLoading(false);
    if (window.console && console.error) console.error(err);
  }

  function init() {
    try {
      if (typeof buildLevelBoard !== 'function' || typeof DICT_SET === 'undefined' || typeof TARGET_BY_LEN === 'undefined') {
        throw new Error('موتور واقعی بازی بارگذاری نشد (words.js / js/state.js / js/board-engine.js).');
      }
      window.__ADMIN_READY__ = false;
      buildDictionaryMeta();
      loadFlags();
      updateFlagTray();
      bindEvents();
      bindChartTooltips();

      const nonceSel = $('nonceSelect');
      ADMIN.nonce = nonceSel ? Math.max(0, Math.floor(Number(nonceSel.value) || 0)) : 0;
      const fromEl = $('rangeFrom'), toEl = $('rangeTo');
      let from = clampInt(fromEl ? fromEl.value : 1, 1, MAX_LEVEL, 1);
      let to = clampInt(toEl ? toEl.value : 200, 1, MAX_LEVEL, 200);
      if (from > to) from = 1;
      ADMIN.rangeFrom = from;
      ADMIN.rangeTo = to;
      syncRangeInputs();
      renderLookup();
      startGeneration({ reset: true, target: ADMIN.rangeTo });
    } catch (err) {
      failFatal(err);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
