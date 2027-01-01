// Chapter 4 (L101–L150) — ultra-slow 4-wave curve, concrete pools, smart tier
// caps, seamless 4-mode rotating Amirza cohesion, Band-3 live ease floor,
// zero starter clues and L1–L100 byte-identical immutability + L151 anchor.
// Runs the real page scripts in a browser-less VM (same harness as Chapter 3).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { html, words, script } = require('./load-game.cjs');

function game() {
  const elements = new Map(), timers = new Map(), storage = new Map(), frames = [];
  let now = 100000, timerId = 0, document;
  const paint = new Proxy({}, { get: () => () => {} });
  class Element {
    constructor(id = '', classes = '', hidden = false) {
      this.id = id; this.dataset = {}; this.children = [];
      this.style = { setProperty() {} };
      this.attributes = {}; this.isConnected = true; this.textContent = ''; this._html = '';
      this.listeners = {}; this.queries = new Map();
      this.hidden = hidden;
      this._classes = new Set(classes.split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...items) => items.forEach(item => this._classes.add(item)),
        remove: (...items) => items.forEach(item => this._classes.delete(item)),
        contains: item => this._classes.has(item),
        toggle: (item, force = !this._classes.has(item)) => {
          if (force) this._classes.add(item); else this._classes.delete(item);
          return force;
        }
      };
    }
    get className() { return Array.from(this._classes).join(' '); }
    set className(value) {
      this._classes.clear();
      String(value || '').split(/\s+/).filter(Boolean).forEach(item => this._classes.add(item));
    }
    set innerHTML(value) { this._html = String(value); this.children = []; }
    get innerHTML() { return this._html; }
    get offsetWidth() { return 320; }
    getContext() { return paint; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 320, height: 72, bottom: 172 }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
    remove() {
      this.isConnected = false;
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
    }
    contains(node) { return node === this || this.children.some(child => child.contains && child.contains(node)); }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    querySelector(selector) {
      if (!this.queries.has(selector)) this.queries.set(selector, new Element());
      return this.queries.get(selector);
    }
    querySelectorAll(selector) {
      const classes = String(selector || '').split('.').filter(Boolean);
      if (!classes.length) return [];
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (classes.every(cls => child.classList.contains(cls))) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    click() {
      (this.listeners.click || []).forEach(cb => cb({ stopPropagation() {}, preventDefault() {}, target: this }));
    }
  }
  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)) {
    elements.set(match[2], new Element(match[2], (match[0].match(/class="([^"]*)"/) || [])[1] || '', /\bhidden\b/.test(match[3])));
  }
  document = {
    hidden: false, visibilityState: 'visible', activeElement: null, listeners: {},
    getElementById: id => elements.get(id),
    createElement: () => new Element(), createDocumentFragment: () => new Element(),
    addEventListener(type, cb) { (this.listeners[type] ||= []).push(cb); },
    querySelector(selector) {
      if (selector.startsWith('#')) return elements.get(selector.slice(1)) || new Element();
      return elements.get(selector.replace(/^\./, '')) || new Element();
    },
    querySelectorAll() { return []; }
  };
  const schedule = (callback, delay, repeat) => {
    const id = ++timerId; timers.set(id, { callback, delay, at: now + delay, repeat }); return id;
  };
  const sandbox = {
    console, document, innerWidth: 390, innerHeight: 780, devicePixelRatio: 1,
    Date: class extends Date { static now() { return now; } }, performance: { now: () => now },
    setTimeout: (fn, delay) => schedule(fn, delay, false),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
    requestAnimationFrame: callback => { frames.push(callback); return frames.length; },
    cancelAnimationFrame() {}, addEventListener() {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  const run = code => vm.runInContext(code, context);
  vm.runInContext(words, context);
  vm.runInContext(script, context);
  run(`state.soundOn = false; loadSave(); buildMapNodes();
    buildObjectiveSlots = () => {}; resizeCanvas = () => {}; positionFeedbackZones = () => {};
    syncMenuHUD = () => {}; hideRewardedBoosterPill = () => {};
    updateHUD = () => {}; saveProgress = () => {};
    addDiscoveredWordPill = () => {}; registerWordDiscovery = () => 1;
    storePiggyBonusWord = () => {}; onLeagueBonusWord = () => {};
    noteVictoryAssistance = () => {}; offerRewardedBooster = () => false; showToast = () => {};
    applyGoalSlotLayout = () => {};`);
  return { run, sandbox, elements, storage, json: code => JSON.parse(JSON.stringify(run(code))) };
}

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const norm = s => String(s).trim().replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه').replace(/\u200c/g, '');

const EXPECTED_PLANS = {"101":[4,5,[3,4,4,4,5],1,2],"102":[4,5,[3,3,4,4,5],1,2],"103":[4,5,[3,3,4,4,4,5],1,2],"104":[5,5,[3,4,4,4,5],1,2],"105":[4,5,[3,3,4,4,4],1,2],"106":[5,5,[3,3,4,4,4,5],1,2],"107":[4,5,[3,4,4,4,5,5],1,2],"108":[5,5,[3,4,4,4,5,5],1,2],"109":[4,5,[3,3,4,4,5],1,2],"110":[5,5,[3,4,4,4,5,5],1,2],"111":[4,5,[3,3,4,4,4,5],1,2],"112":[5,5,[3,4,4,4,5,5],1,2],"113":[4,5,[3,4,4,4,5],1,2],"114":[5,5,[3,3,4,4,5,5],1,2],"115":[5,5,[4,4,4,4,5,5],1,2],"116":[4,5,[3,3,4,4,5,5],1,2],"117":[5,5,[3,4,4,4,5,5],1,2],"118":[4,5,[3,3,4,4,5],1,2],"119":[5,5,[3,4,4,5,5,5],1,2],"120":[5,5,[3,3,4,4,4,5,5],2,2],"121":[4,5,[3,4,4,4,5],1,2],"122":[4,5,[3,3,4,4,5,5],1,2],"123":[5,5,[3,4,4,4,5,5],1,2],"124":[4,5,[3,4,4,4,5,5],1,2],"125":[5,5,[3,3,4,4,4,5,5],2,2],"126":[4,5,[3,3,4,4,5],1,2],"127":[5,5,[3,4,4,5,5,5],1,2],"128":[4,5,[3,4,4,4,5],1,2],"129":[5,5,[3,3,4,4,5,5],1,2],"130":[4,5,[3,3,3,4,4,4,5],2,2],"131":[5,5,[3,4,4,4,5],1,2],"132":[5,5,[3,4,4,5,5,5],1,2],"133":[4,5,[3,3,4,4,5,5],1,2],"134":[5,5,[3,3,4,4,5,5,5],2,2],"135":[4,5,[3,4,4,4,5,5],1,2],"136":[5,5,[3,4,4,5,5,5],1,2],"137":[5,5,[3,3,4,4,4,5,5],2,2],"138":[4,5,[3,3,4,4,5],1,2],"139":[5,5,[4,4,4,4,5,5],1,2],"140":[5,5,[3,3,4,4,5,5,5],2,2],"141":[4,5,[3,4,4,4,5],1,2],"142":[5,5,[3,4,4,5,5,5],1,2],"143":[4,5,[3,3,4,4,5],1,2],"144":[5,5,[3,3,4,4,4,5,5],2,2],"145":[4,5,[3,4,4,4,5,5],1,2],"146":[5,5,[3,3,4,4,5,5,5],2,2],"147":[4,5,[3,4,4,4,5],1,2],"148":[5,5,[4,4,4,5,5,5],2,2],"149":[5,5,[3,3,4,4,5],1,2],"150":[5,5,[3,4,4,4,5,5,5],2,2]};
const PRE_PHASE4_L1_100_HASHES = ["9c963a91231fce10e214903e993f008182d161fd9527bfeb93c990f6e2d3f2a8","b6646951c6cb036101ccf70476f4b5f3e03704bd9a56ec4140817e2d51c63716","ca68ed804fe116bdd67bbb3009abe0930f4628d62adee2f8efcf12529176d131","ab9ee4688bb88d1dcaad7530c47b339abe849c72caeecb2fd37d701c5a3306ad","02aacc2421996a580778f4788fda49fc8242987b8c8315ed35a55d31e8d6ccb1","aa7d3b384ea069cfdc6cdc668ed075ea41946c432a36002f9911386b9133c41c","b0795b8a86e752a860f08f903458d159a728a92fe8872b702a0a840376292e43","76ba691fb363f6e463a4f42d55bafae7008b1b4283f7e8f5d223c47aeeeac7f0","dc2d26a673bf1c0969af0f8cbed505ec4602e33928c145455aebd84b70dd5db3","e15184f0a47638049b5bc23b08da35ea34b907308ab9bd7a6225b837109dc28b","ea180f09e34a0c99fd3dc956342c74da7386e149917bc479e631e53737ec12ae","47dc4ea8c7ab8b1cccebcbcc9872e59a27fd367ffba5b6c3ca5263d81dd85c20","91d4433471a594d8b79fd239660380fd35922b45b7cd2a6c05f501efe2fd690b","b3f84817f416a3910d539d871eaee81dc595ea291d955672336eaa78c8591512","7afc2be7fb23ac11776ac63012ba09799337dfe4c7933e55bb86ae6acb798c5a","3852309eed0774dba69f0ee5aa4e7e72205303e8df01ad591aef90cfaca44357","eb7f4bc6738a2654f5c279bddb5f11bc718ca30a3d15bb53f7c170282f21b8cb","815441721135da258dc196bd37e1346b405b04b27b1f5e4e063d0e6297d8ba12","a24d658a1ca9fff5005cc149f2fb3b732fd13205101ae7eaf6097a3d0582677f","522ed70c22bf0356cb7648c84e72df20aef16eea94b21adbdb0225aa178bc9ed","0590c8dc6ba32fc18df7fd8a0242fdfc3e0fcddb30ae557f68ec983477e3abf3","bd8ae2d53d5fe717e7fd185045028652fe7e5a7ee22429d5b6d1c2e4dfa04d6e","79e1c5b2eeb371c4d4cb2d821ab7ce8e8c85ff5a40b4f7622d4058e7f2c84b3b","bd8f06381a8c8760a13fda1836b1b5305912fd9dcc6891655967013534e03d01","fd532fb40bc25605146c32d3efab4ed56c4662ef1d0a604fa7484d945aea5e2a","535ae8ca831ceff9cdff200c5d97040df80204a2800be02483951e0d10467d60","5ac1f8f9ef725fbd9abc7e02fe1a861a91efffd8b19edfdcaf29c86e1d93a099","6c1f1dfe843c6bee0b54fa83efe09503efb6e508ee2d90262a8b82df3ba56fcd","bec5e4c9542c1adea0d5e50f37bc8a20f3ba1b81302ef23de0df9156ebf7a373","9d20b512542b463d08d2b1a19f260e9f45759c940e5054aad08a7624c928173b","113b65bfa518284a3feff97322c9faadbd1d50eb3e2485d4cb9e6006e567e363","83bebfb5a1d32e02b59f6b271cec218905cd39f53354cb6a6ed0f80ca23bcc31","82ee81992e8a890724e9368dac5d7a28d7f43c6ad40d57a29f7a0d89690aa177","a32fb274c589210eab51106ff9e88e51570fbb9fbb4b16763a3ea39b46ed3e36","c2c2255e4a0c569dacd30f78ecace9dd01e5d86853ccf952dbc0461a38366499","9a57f16eaca0b62843892e722a01f6b12cbe747c058e134064078011b3f0c120","21947a3c49600f3da736afb3c172fc39bcfb4c8b9da101cee4c6417e9d4962bf","9590c60cbf4b68611b24a7fd843687801f77d3b799f3b931cd43ecf351fa53a6","f41990df9383edf0162c047406ea8674825664ef5949c6ca6016a96df165b147","cfdc0f9e219ca581f61a0fe78d42734ac559eb29e6881b75c7ebbeaa96531a64","446164cf35950a7eef73f918ba934fb0d2a68888c53a8f65db5318130b2d5700","9ae23b38df91792ed73c0dedd194804afae40d760f42ab6bc7e5e41b43b528b5","d08cf831d4478d05ff1a3c58cc64a1fa014851096f6232b4e9cabce1016599f2","7f32229e33efe64f0cbd48180a1701710412d47e25661a61e5fddcae80c6a100","ad36cf22dd26d19c0c1dabd2e6b5d23a55131cb93a96179b2a184407f5ed0d1e","49db7bfeda694ddbf22a68e33e1fbfe617b6622f6a3c281c6671b7d22d8167bc","67af31b9c1d57758e31284275747a73487a6e972a79f67d369e7a74534e4418f","35f00aec15149a2e3d0909ce86d17186fa058f07e01df8902373c09dfe699b9e","498c17a4ba2291ca0b9b7be2a742ce03c5d54629fa019e371701a12fdf77def7","1d7d4fa22a21d57ea46c3f1f077b51bf60d618b941562315a76b5dbe6bfe65ad","8d6ea10788cfedc5be064b837d957cfb8a39647aa82bfcb3681632b62564aece","3020393f7e756d3d03fd802c50cc99ae00c066d7efe83eb15368f220f6ecf491","f0e0601c7cbb14f2ad256c8783072047a2a95e6adcdc4a36d6bedf4028c32ad5","c4aa41ba04552d16ab960e221087c832687d96711eef3bb9679790057e211ab4","f04b0a6da5c2537f83e7eb715a6c1deeaf3e2679ee60af63d751a6e1f5a8cb88","16362f17a4b3a816f117cfdcfe24c37e00845826b581f145f2bff0298bc7daa1","f2b5e464d39cb83cb491b66412f0d582023db23619d1fce05a3d332ceb2a26b0","7f45c4d1a35dd17a0a3e1a0a377227ccf6b61453fb7fe32af5d4cf056cf54f0d","6c4c62d95304c485573929e8c3772156eafa2c3f006104a1d0cfc19ef4ef44a5","0e8a803015434fbbc9a1b3549c67b544a59893962ed48d4e99ce9b9ee7bc69c4","735f94f04d980556c34f13eb1577738c1dd3f597b4bc8a960cead4e1b23ae5bd","3199eeeee829d095ccda22452fb2afc761db048b7f8b1309ed78cad307454543","409911012c64fb5ba5073afe669b65210b65711311a583e782be79bb912f3e6f","70616aca8858b82e5b79239b41875110e825b522bc8ef70799725d50f8766ac2","1bb749d7dac1be48b32c32e37a8b9de8e0bb73d1e30693c4f26b19dc0b85c501","a3c02f97480c2b9101ba1b6f4c2a9a706ddef83fc9aff1ef3d8d6a3c2fee36ab","001aff9dfbba98c0c8e051b0339a878ea493f5664e30fc7670346843a845c167","8173034cae642bb19e8e1a730b0c5f836fd7bf437640a51fd762b6d86cb53dbf","a42547938916b2a22756760878e3ffc4a98910a8e5abc47590527165c00d0bcb","fc41db9a761a2eaa42b18dd5400543555b425d72af84c90bf2304387c231891a","8a98a6ce02a79744f7286ff352a11fb5d2d27e23640bcc16f88ed9024bbba027","f2a4fc9afc2a91e2f3f749d8f14f27a331809e5c72cb5a616bfe4b693c3a7146","365b31a3eac4faf3ff48852b4039a1e6e27e7aaa6a1c77d927697bdf31026dbf","ce7858e58de381cd1cca1c29c2bae17ffba8addb40e669922f4e0fd3acd9d50f","fdfa43159c600bf10ad625452e1eb14a5deb3b72a9d55926e216d860a74e063e","86034416d91d9052323c4f8a620b31ad970fe20e4254bdf1e5e1e639a431ae21","a300dad2f8618c29d93ab7ecd7b5b1996f85ed6b15564488e1aee1869bc3b5c7","b39c536814eb17b1d3266ac45a38d436626c9f616e7abcd489b2b5daf266b3d1","b01c410e912391a05cad5c6602b954533926bcc12da1a8d14e6e1b4376c88227","9fb046dddbfddddefe754d781626f7e365acfc7db0349da89930efc95847c45b","c018cf146f11b443e857b7118f8409068b9b79621bd506f820b95e5ee2ff6333","aaece52fedfcd728ea6f89218127f1db7d0db9b009e013110292c753fefc68a7","5512e8eeec5558255692b630a9e4ede23293f813848070a923e9691dad213dc3","e45e53bd19acc0e0afbdd9fe78d742eb4ade78b78c5dfe80a7e19c2f935acb4c","27c285899d9dc61495ac66bf1aa73cf97cca9b69fe990565861a8e98140a60c1","1d43358f79ac43458a5bf095ab89c5b3db5227b96ccffb1cd04eb8212dded893","f50a0449fb95d7f31d07aaebd55cfd6b579785175d8461eae34670c5b0320e7d","89fb69e1c34e6e39fc57e88d4c8f4cd9382ec508b1a8e475149d924a45e43ff0","d409d5fad16851ba0cb37f5a5c167774c6c2b9e67627f06270a3a2b3c4070c0a","8ff4c864066115cc24ef6a3c64a9fded8fa31232e28329cb8daeb20ab5191ebb","9731361cbb3762515a5a4eafc4d74decd73b4235916342936abc80e7f9de014b","4a693eaa65b7d37ab94dbd9b6174a3b686ee939821cae8a38d554dc5c5cb5a81","37957e894e4ea12056f3b48d3d87ee674a371c85804f39fadc8c687df3874098","81be24a9e9bfac78a401358f774d28e7a73d38e5bfd66079925713a6906e7c5c","1468041df95d0a86c1e48e17d219e39d8b03b5b704f1acac95f11254ee915649","eac31449468a654c84f05543feb7ce1c1d0d2350b83cfa2fbef03ac5059bc9d0","261cd772fdca90848dab8b7fcf4ee037a02fa81edd57b1f66fdfff0060a90d7a","e2ca26d0511add34a9b8e023e57e8887aee904ed85d0363c8affb030560c75fb","c78c89d8d80849551610f25d915fb01950d783c005a61771de8718764bce0182","f994fa7e4e5b80b7c60d8298790e432bf5461b3cb73bc7c13819dff8c03fa9fb"];
const PRE_PHASE4_L1_100_COMBINED = 'fa04696dae8c960eacf4d9b39fcf70ae201a70aad3c192fa243614e9e3812102';

const AUDIT_BANNED_5 = [
  'آرامش', 'آرایش', 'آزادی', 'آسایش', 'آسوده', 'آشکار', 'آگاهی', 'آینده', 'اسباب', 'استان',
  'اخلاق', 'اداره', 'اراده', 'امنیت', 'آموزش', 'احساس', 'انصاف', 'انسان', 'مرحله', 'فاصله',
  'منطقه', 'مقدار', 'هزینه', 'کنترل', 'کابوس', 'تصویر', 'اتصال', 'اتفاق', 'ارتقا', 'ارسال',
  'اساسی', 'اشاره', 'اصلاح', 'اضافه', 'اطلاع', 'اعلام', 'اقدام', 'امانت', 'انجمن', 'اهمیت',
  'ایمنی', 'استرس', 'افسوس', 'افکار', 'بودجه', 'تعطیل', 'تخفیف', 'شماره', 'دایره', 'اندام',
  'ژنتیک', 'آلرژی', 'رطوبت', 'تراکت', 'اسکلت', 'فینال', 'استیل'
];

const ENDLESS_CYCLE = [
  [4, 5, '3445344', 2, 2], [5, 5, '4454445', 2, 2],
  [4, 5, '4454445', 2, 3], [5, 5, '4545454', 2, 3],
  [4, 5, '4445444', 2, 3], [5, 5, '4454544', 2, 3]
];

let cached = null;
function collect() {
  if (cached) return cached;
  const g = game();
  g.run("activeScreen = 'game';");
  const rows = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 160; lv++) {
      state.restoredStage = null;
      loadLevel(lv, 0);
      const matrix = boardLetterMatrix();
      const targets = state.targetWords.slice();
      const planted = targets.slice(0, Math.min(targets.length, state.rows));
      const coh = evaluateAmirzaCohesion(targets);
      const floor = evaluateEarlyLiveEaseFloor(matrix, planted, lv);
      const starter = starterClueTargetForLevel(lv, targets);
      out.push({
        level: lv, rows: state.rows, cols: state.cols,
        targets: targets, lengths: targets.map(w => w.length),
        grid: state.grid.map(r => r.map(t => t.letter)),
        targetTiles: state.grid.map(r => r.map(t => !!t.isTarget)),
        plan: getLevelPlan(lv),
        tiers: targets.map(w => wordDifficultyTier(w)),
        concreteOk: targets.every(w => {
          const tier = wordDifficultyTier(w);
          if (tier === 1) {
            if (CONCRETE_DEMOTED_SET.has(w)) return false;
            if (w.length === 5 && CONCRETE_DEMOTED_5_SET.has(w)) return false;
            return true;
          }
          if (tier === 2) {
            const pool = w.length === 5 ? PHASE3_CONCRETE_TIER2_BY_LEN[5] : CONCRETE_TIER2_BY_LEN[w.length];
            return pool.indexOf(w) !== -1;
          }
          return PHASE3_CONCRETE_TIER3_BY_LEN[w.length].indexOf(w) !== -1;
        }),
        demoted: targets.filter(w => CONCRETE_DEMOTED_SET.has(w) || CONCRETE_DEMOTED_5_SET.has(w)),
        cohesion: {
          ok: coh.ok, rule: coh.rule, score: coh.score, dominantStart: coh.dominantStart,
          sameStartMax: coh.sameStartMax, dualPairs: coh.dualPairs,
          rhymeFamily: coh.rhymeFamily, themeFamily: coh.themeFamily
        },
        floor: {
          ok: floor.ok, band: floor.band, quiet: floor.quiet, oneSlide: floor.oneSlide,
          nonWrapOneSlide: floor.nonWrapOneSlide, withinTwo: floor.withinTwo, beyondTwo: floor.beyondTwo
        },
        matches: scanLetterMatrix(matrix).length,
        plantedCount: planted.length,
        clues: JSON.parse(JSON.stringify(state.revealedClues)),
        starter: starter, longest: targets.reduce((best, w) => w.length > best.length ? w : best, targets[0]),
        freeShuffleAvailable: state.freeShuffleAvailable,
        nudge: idleNudgeDelayForLevel(lv)
      });
    }
    return out;
  })()`);
  cached = { g, rows };
  return cached;
}

test('Chapter 4: L1–L100 live boards remain 100% byte-identical to pre-Phase-4', () => {
  const { rows } = collect();
  const boards = rows.slice(0, 100).map(r => ({
    level: r.level, rows: r.rows, cols: r.cols, targets: r.targets,
    grid: r.grid, targetTiles: r.targetTiles
  }));
  assert.equal(boards.length, 100);
  assert.equal(sha(JSON.stringify(boards)), PRE_PHASE4_L1_100_COMBINED,
    'L1–L100 combined live-board hash equals the pre-Phase-4 hash');
  for (let i = 0; i < 100; i++) {
    assert.equal(sha(JSON.stringify(boards[i])), PRE_PHASE4_L1_100_HASHES[i],
      `L${i + 1} live board is byte-identical to pre-Phase-4`);
  }
});

test('Chapter 4: L101–L150 exact 4-wave curve, milestones, breathers, tier mixes and L151+ endless anchor', () => {
  const { g, rows } = collect();
  for (let lv = 101; lv <= 150; lv++) {
    const row = rows[lv - 1];
    const exp = EXPECTED_PLANS[lv];
    const [er, ec, elens, emin, emax] = exp;
    const label = `L${lv}`;
    assert.deepEqual(row.plan, {
      rows: er, cols: ec, gridSize: Math.max(er, ec), lengths: elens.slice(), minShifts: emin, maxShifts: emax
    }, `${label}: exact stage plan`);
    assert.equal(row.rows, er, `${label}: rows`);
    assert.equal(row.cols, ec, `${label}: cols`);
    assert.deepEqual(row.lengths, elens, `${label}: live target lengths match plan`);
    assert.equal(row.lengths.length, elens.length, `${label}: word count`);
    assert.ok(row.lengths.every(len => len >= 3 && len <= 5 && len <= ec), `${label}: lengths fit`);
    assert.equal(new Set(row.targets).size, row.targets.length, `${label}: unique targets`);
    assert.equal(row.plan.lengths.slice().sort((a, b) => a - b).join(','), elens.slice().sort((a, b) => a - b).join(','),
      `${label}: ascending-length cushion plan`);
  }

  const byLv = lv => rows[lv - 1];
  // Wave 1 (L101–L110): refreshing drop right after L100 finale, zero-5 breather L105.
  assert.deepEqual([byLv(101).rows, byLv(101).cols, byLv(101).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L101 refreshing 5w drop after L100 finale');
  assert.deepEqual(byLv(105).lengths, [3, 3, 4, 4, 4], 'L105 zero-5-letter breather milestone');
  assert.ok(byLv(105).lengths.every(len => len < 5), 'L105 has zero 5-letter words');
  assert.deepEqual([byLv(109).rows, byLv(109).cols, byLv(109).lengths], [4, 5, [3, 3, 4, 4, 5]], 'L109 breather');
  assert.deepEqual([byLv(110).rows, byLv(110).cols, byLv(110).lengths], [5, 5, [3, 4, 4, 4, 5, 5]], 'L110 major milestone 5×5');
  // Wave 2 (L111–L120): L120 first Phase-4 7w climax (2–2), cushioned.
  assert.deepEqual([byLv(120).rows, byLv(120).cols, byLv(120).lengths], [5, 5, [3, 3, 4, 4, 4, 5, 5]], 'L120 first 7w climax');
  assert.deepEqual([byLv(120).plan.minShifts, byLv(120).plan.maxShifts], [2, 2], 'L120 2–2 peak');
  assert.ok(rows.slice(100, 119).every(r => r.lengths.length < 7), 'no 7-word stage before L120');
  // Wave 3 (L121–L135): immediate breather L121, cushioned 4×5 7w mirror at L130.
  assert.deepEqual([byLv(121).rows, byLv(121).cols, byLv(121).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L121 immediate breather');
  assert.deepEqual([byLv(125).rows, byLv(125).cols, byLv(125).lengths], [5, 5, [3, 3, 4, 4, 4, 5, 5]], 'L125 milestone 7w');
  assert.deepEqual([byLv(130).rows, byLv(130).cols, byLv(130).lengths], [4, 5, [3, 3, 3, 4, 4, 4, 5]], 'L130 cushioned 4×5 7w mirroring L87');
  assert.deepEqual([byLv(131).rows, byLv(131).cols, byLv(131).lengths], [5, 5, [3, 4, 4, 4, 5]], 'L131 spacious 5×5 breather');
  assert.deepEqual([byLv(134).rows, byLv(134).cols, byLv(134).lengths], [5, 5, [3, 3, 4, 4, 5, 5, 5]], 'L134 7w peak');
  // Wave 4 (L136–L150): grand finale bookends L100.
  assert.deepEqual([byLv(148).rows, byLv(148).cols, byLv(148).lengths], [5, 5, [4, 4, 4, 5, 5, 5]], 'L148 2–2 5×5 six-word peak');
  assert.deepEqual([byLv(149).rows, byLv(149).cols, byLv(149).lengths], [5, 5, [3, 3, 4, 4, 5]], 'L149 breather before finale');
  assert.deepEqual([byLv(150).rows, byLv(150).cols, byLv(150).lengths], [5, 5, [3, 4, 4, 4, 5, 5, 5]], 'L150 grand finale 7w bookending L100');
  assert.deepEqual([byLv(150).plan.minShifts, byLv(150).plan.maxShifts], [2, 2], 'L150 2–2 finale');

  // 5×5 stages always carry >= 5 words (keeps Band-3 2-letter prefix pair active).
  for (let lv = 101; lv <= 150; lv++) {
    if (byLv(lv).rows === 5 && byLv(lv).cols === 5) {
      assert.ok(byLv(lv).lengths.length >= 5, `L${lv}: 5×5 carries >=5 words`);
    }
  }
  // Climax peaks are 2–2, every other stage is 1–2.
  const peaks = new Set([120, 125, 130, 134, 137, 140, 144, 146, 148, 150]);
  for (let lv = 101; lv <= 150; lv++) {
    const p = byLv(lv).plan;
    if (peaks.has(lv)) assert.deepEqual([p.minShifts, p.maxShifts], [2, 2], `L${lv}: climax 2–2`);
    else assert.deepEqual([p.minShifts, p.maxShifts], [1, 2], `L${lv}: default 1–2 shifts`);
  }
  // Breathers (5-word stages) intact.
  const breathers = [101, 102, 104, 105, 109, 113, 118, 121, 126, 128, 131, 138, 141, 143, 147, 149];
  for (const lv of breathers) assert.equal(byLv(lv).lengths.length, 5, `L${lv}: 5-word breather`);
  // Tier mixes: L101–L115, L116–L150, and L151 legacy untouched.
  const mixes = g.json(`[100,101,115,116,150,151].map(lv => tierMixForLevel(lv))`);
  assert.deepEqual(mixes, [
    [0.45, 0.35, 0.20], [0.55, 0.35, 0.10], [0.55, 0.35, 0.10],
    [0.45, 0.35, 0.20], [0.45, 0.35, 0.20], [0.25, 0.4, 0.35]
  ], 'Phase-4 tier mixes + legacy L151 mix');
  // L151+ still maps to the untouched ENDLESS_CURVE[(lv - 101) % 6] anchor.
  for (let lv = 151; lv <= 160; lv++) {
    const p = byLv(lv).plan;
    const [er, ec, elens, emin, emax] = ENDLESS_CYCLE[(lv - 101) % 6];
    assert.deepEqual(p, {
      rows: er, cols: ec, gridSize: Math.max(er, ec), lengths: [...elens].map(Number), minShifts: emin, maxShifts: emax
    }, `L${lv}: untouched endless anchor`);
  }
  assert.deepEqual([byLv(151).rows, byLv(151).cols, byLv(151).lengths.join(''), byLv(151).plan.minShifts, byLv(151).plan.maxShifts],
    [4, 5, '4454445', 2, 3], 'L151 = ENDLESS_CURVE[2] 4×5 4454445 2–3');
  assert.equal(byLv(151).lengths.length, 7, 'L151 still 7 words');
});

test('Chapter 4: 100% concrete vocabulary, banned filter and strict tier caps (L151 legacy mix untouched)', () => {
  const { g, rows } = collect();
  const caps = g.json('Array.from({ length: 50 }, (_, i) => phase4TierCaps(i + 101))');
  for (let i = 0; i < 50; i++) {
    const lv = i + 101;
    const row = rows[lv - 1];
    const label = `L${lv}`;
    const maxT3 = lv <= 115 ? 1 : 2;
    assert.deepEqual(caps[i], { maxTier2: 2, maxTier3: maxT3, minTier1: 2 }, `${label}: phase4TierCaps`);
    const t1 = row.tiers.filter(t => t === 1).length;
    const t2 = row.tiers.filter(t => t === 2).length;
    const t3 = row.tiers.filter(t => t === 3).length;
    assert.ok(t1 >= 2, `${label}: always >=2 Tier-1 words (got ${t1})`);
    assert.ok(t2 <= 2, `${label}: max 2 Tier-2 words (got ${t2})`);
    assert.ok(t3 <= maxT3, `${label}: Tier-3 cap ${maxT3} (got ${t3})`);
    assert.ok(t1 + t2 + t3 === row.targets.length, `${label}: tier counts cover all targets`);
    assert.equal(row.concreteOk, true, `${label}: 100% concrete vocabulary (Tier-1/2/3 pools)`);
    assert.deepEqual(row.demoted, [], `${label}: zero demoted dry/abstract words`);
    assert.ok(row.targets.every(w => !AUDIT_BANNED_5.map(norm).includes(w)), `${label}: zero audit-banned 5-letter words`);
  }
  assert.deepEqual(g.json('[phase4TierCaps(100), phase4TierCaps(151), phase3TierCaps(101), isPhase4CampaignLevel(100), isPhase4CampaignLevel(101), isPhase4CampaignLevel(150), isPhase4CampaignLevel(151)]'),
    [null, null, null, false, true, true, false], 'Phase-4 gates are strictly L101–L150');
  assert.deepEqual(g.json('tierMixForLevel(151)'), [0.25, 0.4, 0.35], 'L151 legacy tier mix untouched');
  assert.deepEqual(g.json('tierMixForLevel(100)'), [0.45, 0.35, 0.2], 'L100 tier mix untouched');
  // Concrete pools reused: 910 words across 3/4/5 with zero demoted/abstract leaks.
  const pools = g.json(`(() => { ensureConcretePools(); return {
    t1: [3,4,5].map(l => PHASE3_CONCRETE_TIER1_BY_LEN[l].length),
    t2: [3,4,5].map(l => PHASE3_CONCRETE_TIER2_BY_LEN[l].length),
    t3: [3,4,5].map(l => PHASE3_CONCRETE_TIER3_BY_LEN[l].length),
    demoted: [3,4,5].flatMap(l => PHASE3_CONCRETE_TIER1_BY_LEN[l].concat(PHASE3_CONCRETE_TIER2_BY_LEN[l], PHASE3_CONCRETE_TIER3_BY_LEN[l]))
      .filter(w => CONCRETE_DEMOTED_SET.has(w) || (w.length === 5 && CONCRETE_DEMOTED_5_SET.has(w)))
  }; })()`);
  assert.equal(pools.t1.reduce((a, b) => a + b, 0) + pools.t2.reduce((a, b) => a + b, 0) + pools.t3.reduce((a, b) => a + b, 0), 910,
    'Phase-4 reuses the 910-word concrete pools');
  assert.deepEqual(pools.demoted, [], 'concrete pools contain zero demoted words');
  // L151 legacy mix is really untouched (no Phase-4 tier cap).
  assert.deepEqual(g.json('tierMixForLevel(151)'), [0.25, 0.4, 0.35]);
});

test('Chapter 4: 100% Amirza cohesion with genuinely varied rules (0 NONE, >=3 types, max <=60%)', () => {
  const { rows } = collect();
  const allowed = new Set(['all-same-start', 'three-same-start', 'dual-same-start-pairs', 'rhyme-family', 'semantic-theme']);
  const counts = {};
  for (let lv = 101; lv <= 150; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    assert.equal(row.cohesion.ok, true, `${label}: cohesion passes (rule ${row.cohesion.rule})`);
    assert.notEqual(row.cohesion.rule, 'none', `${label}: never a disconnected NONE stage`);
    assert.ok(allowed.has(row.cohesion.rule), `${label}: verifiable cohesion rule (${row.cohesion.rule})`);
    counts[row.cohesion.rule] = (counts[row.cohesion.rule] || 0) + 1;
  }
  const distinct = Object.keys(counts).length;
  assert.ok(distinct >= 3, `at least 3 distinct cohesion types across L101–L150 (got ${distinct}: ${JSON.stringify(counts)})`);
  const maxCount = Math.max(...Object.values(counts));
  assert.ok(maxCount <= 30, `no single cohesion rule exceeds 60% of L101–L150 (max ${maxCount}/50: ${JSON.stringify(counts)})`);
});

test('Chapter 4: 100% of L101–L150 live boards are quiet with >=1 live 1-slide target and zero >2-slide targets', () => {
  const { rows } = collect();
  for (let lv = 101; lv <= 150; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    assert.equal(row.matches, 0, `${label}: live board quiet (0 preformed words)`);
    assert.equal(row.floor.quiet, true, `${label}: ease floor sees a quiet board`);
    assert.equal(row.floor.band, 3, `${label}: Band-3 ease evaluator active`);
    assert.equal(row.floor.ok, true, `${label}: live ease floor passes`);
    assert.ok(row.floor.oneSlide >= 1, `${label}: >=1 live 1-slide planted target (${row.floor.oneSlide})`);
    assert.equal(row.floor.beyondTwo, 0, `${label}: ZERO planted targets need >2 slides`);
    assert.equal(row.floor.withinTwo, row.plantedCount, `${label}: every planted target solvable within 2 slides`);
  }
});

test('Chapter 4: zero starter clues in L101–L150, nudge 24000ms, 1 free shuffle per stage works cleanly', () => {
  const { g, rows } = collect();
  for (let lv = 101; lv <= 150; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    assert.equal(row.starter, null, `${label}: no starter clue target`);
    assert.deepEqual(row.clues, {}, `${label}: zero revealed clues on fresh stage`);
    assert.equal(row.nudge, 24000, `${label}: idle nudge stays 24000ms`);
    assert.equal(row.freeShuffleAvailable, true, `${label}: fresh stage grants the one free shuffle`);
  }
  // L101–L150 never chain a clue after a solved target.
  g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
    state.coins = 50; loadLevel(120, 0);`);
  const t120 = g.json('state.targetWords');
  const domino = g.json(`scoreMatch({ word: ${JSON.stringify(t120[0])}, length: ${t120[0].length}, cells: [] }, 0).dominoClue`);
  assert.equal(domino, null, 'L101–L150 has no chain reveal after a solved target');
  // 1 free shuffle per stage works across the band (first free, second paid 15).
  for (const lv of [101, 120, 150]) {
    g.run(`state.coins = 50; state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
      loadLevel(${lv}, 0);`);
    assert.equal(g.run('state.freeShuffleAvailable'), true, `L${lv}: fresh stage free shuffle available`);
    const first = g.json('triggerShuffle()');
    assert.equal(first.usedFreeStage, true, `L${lv}: first shuffle is free`);
    assert.equal(g.run('state.coins'), 50, `L${lv}: free shuffle deducts 0 coins`);
    const second = g.json('triggerShuffle()');
    assert.equal(second.usedFreeStage, false, `L${lv}: second shuffle is paid`);
    assert.equal(g.run('state.coins'), 35, `L${lv}: second shuffle charges 15 coins`);
  }
});
