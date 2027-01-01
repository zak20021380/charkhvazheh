// Campaign expansion verification: 10 chronological Persian chapters (200 levels, 20 each).
// Covers ERAS order & metadata, dynamic #eraDots + click listeners, 10 Hall of Kings rows,
// per-era data-era="1".."10" luxury CSS themes + motifs + lotus + bronze locked variants +
// era-accurate bottom filigree + embossed portrait fallback medallions, 20 chests in loadSave,
// admin/leaderboard caps, and levels 1-200 static-board coverage, deadlock-free and priming checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { html, words, script, ROOT } = require('./load-game.cjs');

const menuCss = fs.readFileSync(path.join(ROOT, 'css/menu.css'), 'utf8');
const chaptersCss = fs.readFileSync(path.join(ROOT, 'css/chapters-modal.css'), 'utf8');
const dailyJs = fs.readFileSync(path.join(ROOT, 'js/daily-leaderboard.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'tools/admin/admin.js'), 'utf8');
const adminHtml = fs.readFileSync(path.join(ROOT, 'tools/admin/index.html'), 'utf8');

const EXPECTED_ERAS = [
  { label: 'فصل اول • دوران مادها', era: 'دوران مادها', title: 'دیاکو', trait: 'نماد سلحشوری و عدالت' },
  { label: 'فصل دوم • دوران هخامنشی', era: 'دوران هخامنشی', title: 'کوروش بزرگ', trait: 'نماد تدبیر و شکوه' },
  { label: 'فصل سوم • دوران اشکانیان', era: 'دوران اشکانیان', title: 'مهرداد بزرگ', trait: 'نماد استقامت و همبستگی' },
  { label: 'فصل چهارم • دوران ساسانی', era: 'دوران ساسانی', title: 'انوشیروان دادگر', trait: 'نماد دانش و معماری' },
  { label: 'فصل پنجم • دوران صفاریان', era: 'دوران صفاریان', title: 'یعقوب لیث صفاری', trait: 'نماد شجاعت و پاسدار پارسی' },
  { label: 'فصل ششم • دوران سامانیان', era: 'دوران سامانیان', title: 'اسماعیل سامانی', trait: 'نماد ادب و عصر زرین' },
  { label: 'فصل هفتم • دوران سلجوقیان', era: 'دوران سلجوقیان', title: 'ملکشاه سلجوقی', trait: 'نماد دانش، نجوم و شکوفایی' },
  { label: 'فصل هشتم • دوران صفویه', era: 'دوران صفویه', title: 'شاه عباس بزرگ', trait: 'نماد هنر و شکوه اصفهان' },
  { label: 'فصل نهم • دوران افشاریه', era: 'دوران افشاریه', title: 'نادرشاه افشار', trait: 'نماد قدرت و صلابت' },
  { label: 'فصل دهم • دوران زندیه', era: 'دوران زندیه', title: 'کریم‌خان زند', trait: 'نماد هوش، هنر و مردم‌داری' }
];

function toPersianDigits(n) {
  return String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
}

// Lightweight DOM harness with real descendant class matching for menu selectors.
function game() {
  const elements = new Map();
  const timers = new Map();
  const storage = new Map();
  let now = 100000, timerId = 0, document;

  const paint = new Proxy(function () {}, {
    get: (_t, prop) => (prop === 'width' ? 10 : paint),
    apply: () => paint
  });

  class MiniElement {
    constructor(tag = 'div', id = '', classes = '') {
      this.tagName = String(tag).toUpperCase();
      this.id = id || '';
      this.dataset = {};
      this.children = [];
      this.parentNode = null;
      this.attributes = {};
      this.style = { setProperty() {}, removeProperty() {} };
      this.listeners = {};
      this._queries = new Map();
      this._classes = new Set(String(classes || '').split(/\s+/).filter(Boolean));
      this._text = '';
      this._html = '';
      this.disabled = false;
      this.src = '';
      this.alt = '';
      this.isConnected = true;
      this.clientWidth = 400;
      this.clientHeight = 600;
      this.classList = {
        add: (...items) => items.forEach(item => this._classes.add(item)),
        remove: (...items) => items.forEach(item => this._classes.delete(item)),
        contains: item => this._classes.has(item),
        toggle: (item, force) => {
          const on = force === undefined ? !this._classes.has(item) : Boolean(force);
          if (on) this._classes.add(item); else this._classes.delete(item);
          return on;
        }
      };
    }
    get className() { return Array.from(this._classes).join(' '); }
    set className(value) {
      this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
    }
    get textContent() { return this._text; }
    set textContent(value) { this._text = String(value); this.children = []; }
    get innerHTML() { return this._html; }
    set innerHTML(value) {
      this._html = String(value);
      if (value === '') this.children = [];
    }
    appendChild(child) {
      if (!child) return child;
      if (child.tagName === '#FRAGMENT' || (child.id === '' && child._isFragment)) {
        for (const c of child.children.slice()) this.appendChild(c);
        child.children = [];
        return child;
      }
      child.parentNode = this;
      if (!this.children.includes(child)) this.children.push(child);
      return child;
    }
    removeChild(child) {
      this.children = this.children.filter(c => c !== child);
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
      this.isConnected = false;
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'class') this.className = value;
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_m, ch) => ch.toUpperCase());
        this.dataset[key] = String(value);
      }
    }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) {
      this.listeners[type] = (this.listeners[type] || []).filter(cb => cb !== fn);
    }
    click() {
      if (this.disabled) return;
      for (const fn of (this.listeners.click || []).slice()) fn({ target: this, stopPropagation() {}, preventDefault() {} });
    }
    focus() { document.activeElement = this; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 360, height: 360, right: 360, bottom: 360 }; }
    querySelector(selector) {
      const found = this.querySelectorAll(selector);
      if (found.length) return found[0];
      // Inner HTML fragments built via innerHTML strings (e.g. .king-row inner parts)
      if (!this._queries.has(selector)) {
        const stub = new MiniElement('span');
        this._queries.set(selector, stub);
      }
      return this._queries.get(selector);
    }
    querySelectorAll(selector) {
      const sel = String(selector || '').trim();
      const compound = sel.match(/^\.([\w-]+(?:\.[\w-]+)*)$/);
      const classes = compound ? compound[1].split('.') : null;
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (classes && classes.every(cls => child.classList.contains(cls))) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }
  // Tag DocumentFragment instances explicitly so appendChild unwraps them like a browser.
  const origFragment = () => {
    const frag = new MiniElement('#fragment', '', '');
    frag._isFragment = true;
    return frag;
  };

  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const cls = (match[0].match(/\sclass="([^"]*)"/) || [])[1] || '';
    elements.set(match[2], new MiniElement(match[1], match[2], cls));
  }

  // Seed static #eraDots buttons from index.html (buildEraDots must rebuild them cleanly from ERAS).
  const eraDotsHtml = (html.match(/<div id="eraDots"[\s\S]*?<\/div>/) || [''])[0];
  const eraDotsHost = elements.get('eraDots');
  if (eraDotsHost) {
    for (const m of eraDotsHtml.matchAll(/<button([^>]*class="[^"]*era-dot[^"]*"[^>]*)><\/button>/g)) {
      const dot = new MiniElement('button');
      dot.className = (m[1].match(/class="([^"]*)"/) || [])[1] || '';
      const eraAttr = (m[1].match(/data-era="([^"]+)"/) || [])[1];
      if (eraAttr !== undefined) dot.dataset.era = eraAttr;
      eraDotsHost.appendChild(dot);
    }
  }

  // Portrait fallback inner numeral node, mirroring index.html structure.
  const portraitFallback = elements.get('eraPortraitFallback');
  if (portraitFallback) {
    const num = new MiniElement('span', '', 'portrait-fallback-num');
    num.textContent = '۱';
    portraitFallback.appendChild(num);
  }

  const walkAll = () => Array.from(elements.values());
  document = {
    hidden: false,
    activeElement: null,
    fonts: null,
    getElementById: id => elements.get(id) || null,
    createElement: tag => new MiniElement(tag),
    createDocumentFragment: origFragment,
    addEventListener() {},
    removeEventListener() {},
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const sel = String(selector || '').trim();
      const combo = sel.match(/^#([\w-]+)\s+\.([\w-]+)$/);
      if (combo) {
        const root = elements.get(combo[1]);
        return root ? root.querySelectorAll('.' + combo[2]) : [];
      }
      if (sel.startsWith('.q-modal')) {
        const needsOpen = sel.includes('.is-open');
        return walkAll().filter(e => e.classList.contains('q-modal') && (!needsOpen || e.classList.contains('is-open')));
      }
      return [];
    }
  };

  const schedule = (fn, delay, repeat) => {
    const id = ++timerId;
    timers.set(id, { fn, delay, repeat, at: now + delay });
    return id;
  };

  const sandbox = {
    console, document, innerWidth: 360, innerHeight: 740, devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay || 0, false),
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay || 0, true),
    clearInterval: id => timers.delete(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
      clear: () => storage.clear()
    }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  const run = code => vm.runInContext(code, context);
  run(`buildObjectiveSlots = () => {}; resizeCanvas = () => {}; updateHUD = () => {}; saveProgress = () => {};
    positionFeedbackZones = () => {}; invalidateFeedbackGeometry = () => {}; refreshBoardRect = () => {};
    state.soundOn = false;`);
  return {
    run,
    json: code => JSON.parse(JSON.stringify(run(code))),
    elements,
    storage
  };
}

// Extract a CSS rule body for an exact selector string (first plain top-level match outside @media).
function cssRuleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)\\s*' + escaped + '\\s*\\{([^}]*)\\}');
  const m = css.match(re);
  return m ? m[1] : null;
}

test('ERAS, MAP_TOTAL, CHAPTER_SIZE, CHAPTER_COUNT and CHRONICLE_EVENTS define exact 10 chronological chapters (200 levels)', () => {
  const g = game();
  const info = g.json(`({
    mapTotal: MAP_TOTAL,
    chapterSize: CHAPTER_SIZE,
    chapterCount: CHAPTER_COUNT,
    erasLength: ERAS.length,
    eras: ERAS.map(e => ({ label: e.label, era: e.era, title: e.title, trait: e.trait })),
    chronicleLength: CHRONICLE_EVENTS.length,
    chronicleOk: CHRONICLE_EVENTS.every(list => Array.isArray(list) && list.length === 4)
  })`);
  assert.equal(info.mapTotal, 200);
  assert.equal(info.chapterSize, 20);
  assert.equal(info.chapterCount, 10);
  assert.equal(info.erasLength, 10);
  assert.deepEqual(info.eras, EXPECTED_ERAS);
  assert.equal(info.chronicleLength, 10);
  assert.equal(info.chronicleOk, true);

  // Level boundaries map to exact chapter indices 0..9, including 101-120 and 181-200.
  const boundaries = g.json(`[[1,0],[20,0],[21,1],[40,1],[41,2],[60,2],[61,3],[80,3],[81,4],[100,4],[101,5],[120,5],[121,6],[140,6],[141,7],[160,7],[161,8],[180,8],[181,9],[200,9]].map(([lv, expected]) => ({ lv, expected, actual: chapterIndexOf(lv) }))`);
  for (const b of boundaries) assert.equal(b.actual, b.expected, `level ${b.lv} belongs to chapter index ${b.expected}`);
});

test('Hall of Kings has 10 rows, #eraDots dynamically renders 10 clickable dots with active pill, and data-era 1..10 themes apply', () => {
  const g = game();
  g.run(`initMenuScreen();`);

  const kings = g.elements.get('kingsList');
  assert.equal(kings.children.length, 10, 'Hall of Kings renders exactly 10 .king-row rows');
  kings.children.forEach((row, i) => {
    assert.equal(row.dataset.era, String(i), `king row ${i} has data-era="${i}"`);
    assert.equal(row.dataset.kingEra, String(i + 1), `king row ${i} carries kingEra="${i + 1}" palette key`);
    assert.match(row.innerHTML, /class="king-thumb-fallback"/);
    assert.match(row.innerHTML, /king-fallback-emblem/);
    assert.match(row.innerHTML, new RegExp(`src="assets/king-${i + 1}\\.jpg"`));
  });

  const stageGrid = g.elements.get('stageGrid');
  const stageNodes = stageGrid.querySelectorAll('.map-node');
  assert.equal(stageNodes.length, 200, 'map builds 200 stage nodes');
  assert.equal(g.run('mapChests.length'), 20, '20 chest stages (every 10 levels up to 200)');
  assert.equal(g.run('mapChests[mapChests.length - 1].dataset.level'), '200');

  const dotsHost = g.elements.get('eraDots');
  assert.equal(dotsHost.querySelectorAll('.era-dot').length, 10, '#eraDots has 10 .era-dot buttons');
  // Static HTML also has 10 fallback dots with chronological labels (no stale Sasanian label on dot 3).
  const staticEraDotsBlock = (html.match(/<div id="eraDots"[\s\S]*?<\/div>/) || [''])[0];
  assert.equal((staticEraDotsBlock.match(/class="era-dot(?:\s[^"]*)?"/g) || []).length, 10);
  assert.match(staticEraDotsBlock, /فصل سوم • دوران اشکانیان/);
  assert.match(staticEraDotsBlock, /فصل دهم • دوران زندیه/);
  assert.doesNotMatch(staticEraDotsBlock, /data-era="2"[^>]*>[^<]*ساسانی/);

  const dots = dotsHost.querySelectorAll('.era-dot');
  dots.forEach((dot, i) => {
    assert.equal(dot.tagName, 'BUTTON');
    assert.equal(dot.dataset.era, String(i));
    assert.equal(dot.getAttribute('role'), 'tab');
    assert.equal(dot.getAttribute('aria-label'), EXPECTED_ERAS[i].label);
    assert.equal(dot.getAttribute('aria-selected'), String(i === 0));
  });

  // Clicking dot 4 (Parthian era index 4 -> chapter 5) switches active card theme & pill to data-era="5".
  dots[4].click();
  let card = g.elements.get('eraCard');
  assert.equal(card.dataset.era, '5');
  assert.equal(card.classList.contains('is-locked'), true, 'chapter 5 is locked for a fresh level-1 save');
  assert.equal(g.elements.get('eraPill').textContent, 'فصل پنجم • دوران صفاریان');
  assert.equal(g.elements.get('eraTitle').textContent, 'یعقوب لیث صفاری');
  assert.equal(g.elements.get('eraTrait').textContent, 'نماد شجاعت و پاسدار پارسی');
  assert.equal(g.elements.get('eraPortraitImg').src, 'assets/king-5.jpg');
  assert.equal(dotsHost.querySelectorAll('.era-dot.is-active').length, 1);
  assert.equal(dots[4].classList.contains('is-active'), true);
  assert.equal(dots[0].classList.contains('is-active'), false);

  // Cycle through all 10 eras and verify data-era="1".."10", king slots and fallback numeral.
  for (let i = 0; i < 10; i++) {
    const snap = g.json(`(() => { setViewEra(${i}); return {
      era: document.getElementById('eraCard').dataset.era,
      pill: document.getElementById('eraPill').textContent,
      title: document.getElementById('eraTitle').textContent,
      trait: document.getElementById('eraTrait').textContent,
      src: document.getElementById('eraPortraitImg').src,
      fallbackNum: document.querySelector ? document.getElementById('eraPortraitFallback').querySelector('.portrait-fallback-num').textContent : ''
    }; })()`);
    assert.equal(snap.era, String(i + 1), `era ${i + 1} sets data-era="${i + 1}"`);
    assert.equal(snap.pill, EXPECTED_ERAS[i].label);
    assert.equal(snap.title, EXPECTED_ERAS[i].title);
    assert.equal(snap.trait, EXPECTED_ERAS[i].trait);
    assert.equal(snap.src, `assets/king-${i + 1}.jpg`);
    assert.equal(snap.fallbackNum, toPersianDigits(i + 1));
  }

  // king-1.jpg and king-2.jpg stay in slots 1 and 2.
  assert.ok(html.includes('src="assets/king-1.jpg"'), 'index.html keeps king-1.jpg in slot 1 default');
  fs.accessSync(path.join(ROOT, 'assets/king-1.jpg'));
  fs.accessSync(path.join(ROOT, 'assets/king-2.jpg'));

  // Journey counter uses / ۲۰۰.
  g.run('state.level = 1; syncMenuHUD();');
  assert.equal(g.elements.get('kingsJourneyNum').textContent, '۰ / ۲۰۰');
  g.run('state.level = 151; syncMenuHUD();');
  assert.equal(g.elements.get('kingsJourneyNum').textContent, '۱۵۰ / ۲۰۰');
});

test('loadSave() allows all 20 claimed chests (10..200) and filters invalid entries', () => {
  const g = game();
  const allChests = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
  const savedChests = [...allChests, 110, 210, 5, 15];
  const loaded = g.json(`(() => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 5, level: 200, coins: 500, claimedChests: ${JSON.stringify(savedChests)} }));
    loadSave();
    return state.claimedChests.slice().sort((a, b) => a - b);
  })()`);
  assert.deepEqual(loaded, allChests, 'all 20 chapter chests survive save/load (210 and non-multiples dropped)');

  // At level 200 every one of the 20 chests becomes claimable on the map.
  const claimableCount = g.run(`(() => {
    buildMapNodes();
    state.level = 200;
    updateMapStates();
    return mapChests.filter(c => c.classList.contains('is-claimable') || c.classList.contains('is-open')).length;
  })()`);
  assert.equal(claimableCount, 20);
});

test('per-era CSS themes data-era="1".."10", bespoke SVG motifs, locked bronze variants, lotus colors and filigree rules are valid', () => {
  // Palette expectations from the spec (rim, ring, bg top/bottom, motif class).
  const expectedThemes = {
    1: { rim: '#E2A84E', ring: '#F0A848', bgTop: '#2b1512', motif: 'lattice' },
    2: { rim: '#F5C249', ring: '#17B8C9', bgTop: '#132A63', motif: null },
    3: { rim: '#D8C39E', ring: '#7FA6D6', bgTop: '#141d33', motif: 'parthian' },
    4: { rim: '#DCC38C', ring: '#B57EDC', bgTop: '#241236', motif: 'roundel' },
    5: { rim: '#E8A856', ring: '#D97736', bgTop: '#2e1b10', motif: 'saffarid' },
    6: { rim: '#F0C46B', ring: '#38B2AC', bgTop: '#2a1912', motif: 'samanid' },
    7: { rim: '#F2C96B', ring: '#38BDF8', bgTop: '#0f1e3a', motif: 'seljuk' },
    8: { rim: '#F8CE5E', ring: '#22D3EE', bgTop: '#0b2936', motif: 'safavid' },
    9: { rim: '#F0B44C', ring: '#E05263', bgTop: '#2c1016', motif: 'sunburst' },
    10: { rim: '#FFCF5C', ring: '#34D399', bgTop: '#0e2b24', motif: 'arabesque' }
  };
  const newBgBottom = { 3: '#0a0f1c', 5: '#1a0f08', 6: '#170d09', 7: '#071022', 8: '#06161f' };

  for (let era = 1; era <= 10; era++) {
    const body = cssRuleBody(menuCss, `.era-card[data-era="${era}"]`);
    assert.ok(body, `missing theme block for .era-card[data-era="${era}"]`);
    const exp = expectedThemes[era];
    assert.ok(body.includes(`--era-rim: ${exp.rim}`), `era ${era} rim ${exp.rim}`);
    assert.ok(body.includes(`--era-ring: ${exp.ring}`), `era ${era} ring ${exp.ring}`);
    assert.ok(body.includes(`--era-bg-top: ${exp.bgTop}`), `era ${era} bg-top ${exp.bgTop}`);
    if (newBgBottom[era]) assert.ok(body.includes(`--era-bg-bottom: ${newBgBottom[era]}`), `era ${era} bg-bottom`);
    if (exp.motif) {
      assert.ok(body.includes('--era-lotus-hi:'), `era ${era} has lotus hi color`);
      assert.ok(body.includes('--era-lotus-lo:'), `era ${era} has lotus lo color`);
      const motifSel = `.era-card[data-era="${era}"] .era-motif--${exp.motif}`;
      const motifGroup = menuCss.match(/\.era-card\[data-era="1"\] \.era-motif--lattice[\s\S]*?\{([^}]*)\}/);
      assert.ok(motifGroup && motifGroup[0].includes(motifSel), `era ${era} activates .era-motif--${exp.motif}`);
      assert.match(motifGroup[1], /opacity:\s*var\(--era-motif-opacity\)/);
      assert.ok(html.includes(`class="era-motif era-motif--${exp.motif}"`), `index.html has inline .era-motif--${exp.motif}`);
      assert.ok(body.includes(`--era-motif-opacity: 0.1`), `era ${era} motif is visible`);
      // Themed lotus layer enabled and base lotus layer disabled for non-Achaemenid eras.
      assert.ok(new RegExp(`\\.era-card\\[data-era="${era}"\\] \\.era-lotus-themed`).test(menuCss), `era ${era} themed lotus enabled`);
      assert.ok(new RegExp(`\\.era-card\\[data-era="${era}"\\] \\.era-lotus-base`).test(menuCss), `era ${era} base lotus hidden`);
      // Cuneiform bottom filigree must be hidden on eras 3..10 (and also check era 1 stays ancient).
      if (era >= 3) {
        assert.ok(new RegExp(`\\.era-card\\[data-era="${era}"\\] \\.era-filigree-cunei`).test(menuCss), `era ${era} cunei hidden selector`);
        assert.ok(new RegExp(`\\.era-card\\[data-era="${era}"\\] \\.era-filigree-geom`).test(menuCss), `era ${era} geometric filigree selector`);
      }
    } else {
      // Era 2 keeps base Achaemenid theme: no motif overlay and original lotus/cuneiform.
      assert.match(body, /--era-motif-opacity:\s*0/);
      assert.ok(!new RegExp(`\\.era-card\\[data-era="2"\\] \\.era-lotus-themed`).test(menuCss), 'era 2 keeps base lotus');
      assert.ok(!new RegExp(`\\.era-card\\[data-era="2"\\] \\.era-filigree-cunei\\s*\\{[^}]*display:\\s*none`).test(menuCss), 'era 2 keeps cuneiform');
    }

    // Locked bronze variants for all 10 eras.
    const lockedBody = cssRuleBody(menuCss, `.era-card[data-era="${era}"].is-locked`);
    assert.ok(lockedBody, `missing .is-locked bronze variant for era ${era}`);
    assert.ok(lockedBody.includes('--era-motif-color:'), `locked era ${era} sets motif bronze tint`);
  }

  // Era 1 cuneiform also stays visible.
  assert.ok(!/\.era-card\[data-era="1"\]\s+\.era-filigree-cunei\s*\{[^}]*display:\s*none/.test(menuCss), 'era 1 keeps cuneiform');
  // Cuneiform groups 3..10 explicitly use display: none in the shared rule.
  const cuneiHideRule = menuCss.match(/((?:\.era-card\[data-era="\d+"\] \.era-filigree-cunei[,\s\n]+)+)\{\s*display:\s*none;\s*\}/);
  assert.ok(cuneiHideRule, 'shared cuneiform hiding rule exists');
  for (let era = 3; era <= 10; era++) assert.ok(cuneiHideRule[1].includes(`[data-era="${era}"]`), `era ${era} in cunei hide rule`);
  assert.ok(!cuneiHideRule[1].includes('[data-era="1"]') && !cuneiHideRule[1].includes('[data-era="2"]'));

  // Static HTML: era-appropriate filigree groups and Persian Journeys defaults.
  assert.ok(html.includes('class="era-filigree-cunei"'));
  assert.ok(html.includes('class="era-filigree-geom"'));
  assert.ok(html.includes('<b id="kingsJourneyNum" class="kings-journey-num">۰ / ۲۰۰</b>'));
  assert.ok(html.includes('تالار پادشاهان: گاه‌شماری ده دوران ایران'));

  // Compact 10-dot layout rules + embossed medallion fallback styles.
  const dotRule = cssRuleBody(menuCss, '.era-dot');
  assert.ok(dotRule && /width:\s*8px/.test(dotRule));
  const activeDotRule = cssRuleBody(menuCss, '.era-dot.is-active');
  assert.ok(activeDotRule && /width:\s*20px/.test(activeDotRule));

  const fallbackBody = cssRuleBody(menuCss, '.portrait-fallback');
  assert.ok(fallbackBody && fallbackBody.includes('var(--era-bg-top)'), 'portrait fallback tinted by era palette');
  assert.ok(menuCss.includes('.portrait-fallback-art .fb-crown-fill'));
  assert.ok(menuCss.includes('.portrait-fallback-num'));
  for (let era = 1; era <= 10; era++) {
    assert.ok(chaptersCss.includes(`#kingsModal .king-row[data-king-era="${era}"] .king-thumb-fallback`), `king thumb palette ${era}`);
  }
  assert.ok(chaptersCss.includes('#kingsModal .king-fallback-emblem .fb-crown-body'));

  // Leaderboard + admin caps.
  assert.ok(dailyJs.includes("(typeof MAP_TOTAL === 'number' && MAP_TOTAL) ? MAP_TOTAL : 200"));
  assert.ok(adminJs.includes('const chest = level % 10 === 0 && level <= 200;'));
  assert.ok(adminHtml.includes('data-preset-from="1" data-preset-to="200"'));
  assert.match(adminHtml, /id="rangeTo"[^>]*value="200"/);
});

test('LEVEL_CURVE (1-100), ENDLESS_CURVE and level plan boundaries stay intact', () => {
  const g = game();
  const check = g.json(`(() => {
    const plans = Array.from({ length: 200 }, (_, i) => getLevelPlan(i + 1));
    const curveMatch = LEVEL_CURVE.every(row => true) && LEVEL_CURVE[LEVEL_CURVE.length - 1][0] === 100;
    return {
      curveMatch,
      lastCurveLevel: LEVEL_CURVE[LEVEL_CURVE.length - 1][0],
      endlessLength: ENDLESS_CURVE.length,
      p1: [plans[0].rows, plans[0].cols],
      p100: [plans[99].rows, plans[99].cols, plans[99].lengths.join('')],
      p101: [plans[100].rows, plans[100].cols, plans[100].lengths.join('')],
      p120: [plans[119].rows, plans[119].cols, plans[119].lengths.join('')],
      p150: [plans[149].rows, plans[149].cols, plans[149].lengths.join('')],
      p151: [plans[150].rows, plans[150].cols, plans[150].lengths.join('')],
      p200Lengths: plans[199].lengths.length,
      p200: [plans[199].rows, plans[199].cols],
      allValid: plans.every(p => p.rows >= 2 && p.cols >= 3 && p.lengths.length >= 2 && p.lengths.every(n => n >= 3 && n <= 5))
    };
  })()`);
  assert.equal(check.lastCurveLevel, 100);
  assert.equal(check.endlessLength, 6);
  assert.deepEqual(check.p1, [2, 3]);
  assert.deepEqual(check.p100, [5, 5, '3444555']);
  assert.deepEqual(check.p101, [4, 5, '34445'], 'L101 uses the Phase-4 4×5 plan');
  assert.deepEqual(check.p120, [5, 5, '3344455'], 'L120 first Phase-4 7-word climax');
  assert.deepEqual(check.p150, [5, 5, '3444555'], 'L150 grand finale bookends L100');
  assert.deepEqual(check.p151, [4, 5, '4454445'], 'L151 uses ENDLESS_CURVE[2] 4x5 plan');
  assert.equal(check.allValid, true);
});

test('levels 1-200 all generate cleanly in sequential campaign play with static-board coverage and zero deadlocks', () => {
  const g = game();
  const result = g.json(`(() => {
    const issues = [];
    let checkedTargets = 0;
    const dims = {};
    for (let level = 1; level <= 200; level++) {
      state.restoredStage = null;
      state.foundTargets = new Set();
      loadLevel(level, 0);
      const grid = boardLetterMatrix();
      const targets = state.targetWords.slice();
      const plan = getLevelPlan(level);
      const counts = {};
      grid.flat().forEach(ch => { counts[ch] = (counts[ch] || 0) + 1; });
      const letterPlan = staticBoardLetterPlan(targets, Math.min(targets.length, grid.length));
      const maxCountsOk = Object.keys(letterPlan.maxNeed).every(ch => (counts[ch] || 0) >= planLen(letterPlan, ch));
      function planLen(p, ch) { return p.maxNeed[ch]; }
      const full = grid.length === plan.rows && grid.every(r => r.length === plan.cols && r.every(ch => typeof ch === 'string' && ch.length === 1));
      const uniqueTargets = targets.length > 0 && new Set(targets).size === targets.length;
      const formable = targets.map(w => canFormWordFromGrid(state.grid, w));
      const missing = targets.filter((w, i) => !formable[i]);
      const quiet = scanLetterMatrix(grid).length === 0;
      const unsolvedOk = hasFormableUnsolvedTarget(grid, targets, new Set());
      const solverUntouched = ensureBoardSolvable({ source: 'campaign-200-test' }) === false;

      if (state.level !== level || !full || !maxCountsOk || !uniqueTargets || missing.length || !quiet || !unsolvedOk || !solverUntouched) {
        issues.push({ level, stateLevel: state.level, full, maxCountsOk, uniqueTargets, missing, quiet, unsolvedOk, solverUntouched });
      }
      dims[plan.rows + 'x' + plan.cols] = (dims[plan.rows + 'x' + plan.cols] || 0) + 1;
      checkedTargets += targets.length;
    }
    return { issues, checkedTargets, dims };
  })()`);

  assert.deepEqual(result.issues, [], 'all 200 sequential stages pass static coverage, quiet board and zero-deadlock checks');
  assert.ok(result.checkedTargets >= 900, `audited ${result.checkedTargets} target words across 200 levels`);
  assert.ok(Object.keys(result.dims).length >= 4, `campaign visits multiple board shapes: ${JSON.stringify(result.dims)}`);
});

test('levels 1-200 deterministic priming pass preserves multiset, stays solvable (zero deadlocks) and matches loadLevel', () => {
  const g = game();
  const result = g.json(`(() => {
    const issues = [];
    for (let level = 1; level <= 200; level++) {
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      const raw = buildLevelBoard(level, 0);
      const a = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: level, nonce: 0 });
      const a2 = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: level, nonce: 0 });
      lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
      loadLevel(level, 0);

      const liveMatrix = boardLetterMatrix();
      const expectedMatrix = a.cells.map(r => r.map(c => c.letter));
      const liveMatchesPrimed = JSON.stringify(liveMatrix) === JSON.stringify(expectedMatrix);
      const multisetOk = primingMultisetKey(a.cells) === primingMultisetKey(raw.cells);
      const deterministic = JSON.stringify(a) === JSON.stringify(a2);
      const bandOk = initialPrimingBand(level) === (level === 1 ? 0 : level <= 20 ? 1 : level <= 60 ? 2 : 3) && a.band === initialPrimingBand(level);

      let primingIntact = true;
      if (level === 1) {
        primingIntact = a.band === 0 && JSON.stringify(state.targetWords) === JSON.stringify(LEVEL_ONE_LESSON.targets);
      } else {
        primingIntact = a.applied === true && Array.isArray(a.primed) && a.primed.length >= 1 &&
          a.primed.every(p => raw.targets.includes(p.word)) &&
          a.primed.some(entry => initialBoardHasPrimedSolvePath(a.cells, entry, 3));
      }

      const hasDirectProductive = hasProductiveTargetMove(a.cells, a.targets || raw.targets, 2);
      const hasPrimedSolve = level >= 2 && a.primed.some(entry => initialBoardHasPrimedSolvePath(a.cells, entry, 3));
      const deadlockFree = hasDirectProductive || hasPrimedSolve || level === 1;

      if (!liveMatchesPrimed || !multisetOk || !deterministic || !bandOk || !primingIntact || !deadlockFree) {
        issues.push({ level, liveMatchesPrimed, multisetOk, deterministic, bandOk, primingIntact, deadlockFree });
      }
    }
    return { issues };
  })()`);
  assert.deepEqual(result.issues, [], 'every level 1-200 keeps priming intact, deterministic multiset, and a real solve path');

  // Chapter boundary levels 21..200 also hold under alternate nonces (seed variety).
  const alt = g.json(`(() => {
    const bad = [];
    const sample = [41, 61, 81, 100, 101, 110, 120, 121, 140, 141, 160, 161, 180, 181, 200];
    for (const nonce of [7, 42]) {
      for (const level of sample) {
        lastBuiltLevelNum = null; lastBuiltTargetWords = []; state.recentTargetWords = [];
        const raw = buildLevelBoard(level, nonce);
        const a = arrangeInitialGridWithPriming(raw.cells, raw.targets, { levelNum: level, nonce });
        const matrix = a.cells.map(r => r.map(c => c.letter));
        const counts = {};
        matrix.flat().forEach(ch => { counts[ch] = (counts[ch] || 0) + 1; });
        const lp = staticBoardLetterPlan(raw.targets, Math.min(raw.targets.length, matrix.length));
        const maxOk = Object.keys(lp.maxNeed).every(ch => (counts[ch] || 0) >= lp.maxNeed[ch]);
        const quiet = scanLetterMatrix(matrix).length === 0;
        const solve = hasProductiveTargetMove(a.cells, raw.targets, 2) || a.primed.some(e => initialBoardHasPrimedSolvePath(a.cells, e, 3));
        if (!maxOk || !quiet || !solve || !a.applied) bad.push({ level, nonce, maxOk, quiet, solve, applied: a.applied });
      }
    }
    return bad;
  })()`);
  assert.deepEqual(alt, [], 'chapter boundaries (41..200) hold under nonces 7 and 42 as well');
});
