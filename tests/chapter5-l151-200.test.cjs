// Chapter 5 (L151–L200) — frozen 4-wave Grand Finale curve, permanent concrete
// pools, smart tier caps, seamless 4-mode rotating Amirza cohesion, Band-3 live
// ease floor and Endless (L201+) protection, with L1–L150 byte-identical
// immutability. Runs the real page scripts in a browser-less VM.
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

const EXPECTED_PLANS = {"151":[4,5,[3,4,4,4,5],1,2],"152":[4,5,[3,3,4,4,5],1,2],"153":[4,5,[3,3,4,4,4,5],1,2],"154":[5,5,[3,4,4,4,5],1,2],"155":[4,5,[3,3,4,4,4],1,2],"156":[5,5,[3,3,4,4,4,5],1,2],"157":[4,5,[3,4,4,4,5,5],1,2],"158":[5,5,[3,4,4,4,5,5],1,2],"159":[4,5,[3,3,4,4,5],1,2],"160":[5,5,[3,4,4,4,5,5],1,2],"161":[4,5,[3,3,4,4,4,5],1,2],"162":[5,5,[3,4,4,4,5,5],1,2],"163":[4,5,[3,4,4,4,5],1,2],"164":[5,5,[3,3,4,4,5,5],1,2],"165":[5,5,[4,4,4,4,5,5],1,2],"166":[4,5,[3,3,4,4,5,5],1,2],"167":[5,5,[3,4,4,4,5,5],1,2],"168":[4,5,[3,3,4,4,5],1,2],"169":[5,5,[3,4,4,5,5,5],1,2],"170":[5,5,[3,4,4,4,5,5],1,2],"171":[4,5,[3,3,4,4,5,5],1,2],"172":[5,5,[3,4,4,5,5,5],1,2],"173":[4,5,[3,4,4,4,5],1,2],"174":[5,5,[3,3,4,4,5,5],1,2],"175":[5,5,[4,4,4,4,5,5],1,2],"176":[4,5,[3,3,4,4,5,5],1,2],"177":[5,5,[3,4,4,5,5,5],1,2],"178":[4,5,[3,3,4,4,5],1,2],"179":[5,5,[3,4,4,5,5,5],1,2],"180":[5,5,[3,3,4,4,4,5,5],2,2],"181":[4,5,[3,4,4,4,5],1,2],"182":[4,5,[3,3,4,4,5,5],1,2],"183":[5,5,[3,4,4,4,5,5],1,2],"184":[4,5,[3,4,4,4,5,5],1,2],"185":[5,5,[3,3,4,4,4,5,5],2,2],"186":[4,5,[3,3,4,4,5],1,2],"187":[5,5,[3,4,4,5,5,5],1,2],"188":[4,5,[3,4,4,4,5],1,2],"189":[5,5,[3,3,4,4,5,5],1,2],"190":[4,5,[3,3,3,4,4,4,5],2,2],"191":[5,5,[3,4,4,4,5],1,2],"192":[5,5,[3,4,4,5,5,5],1,2],"193":[4,5,[3,3,4,4,5,5],1,2],"194":[4,5,[3,4,4,4,5],1,2],"195":[5,5,[3,3,4,4,5,5,5],2,2],"196":[4,5,[3,4,4,4,5,5],1,2],"197":[5,5,[3,4,4,5,5,5],1,2],"198":[5,5,[3,3,4,4,5,5,5],2,2],"199":[5,5,[3,3,4,4,5],1,2],"200":[5,5,[3,4,4,4,5,5,5],2,2]};
const PRE_PHASE5_L1_150_HASHES = ["9c963a91231fce10e214903e993f008182d161fd9527bfeb93c990f6e2d3f2a8","b6646951c6cb036101ccf70476f4b5f3e03704bd9a56ec4140817e2d51c63716","ca68ed804fe116bdd67bbb3009abe0930f4628d62adee2f8efcf12529176d131","ab9ee4688bb88d1dcaad7530c47b339abe849c72caeecb2fd37d701c5a3306ad","02aacc2421996a580778f4788fda49fc8242987b8c8315ed35a55d31e8d6ccb1","aa7d3b384ea069cfdc6cdc668ed075ea41946c432a36002f9911386b9133c41c","b0795b8a86e752a860f08f903458d159a728a92fe8872b702a0a840376292e43","76ba691fb363f6e463a4f42d55bafae7008b1b4283f7e8f5d223c47aeeeac7f0","dc2d26a673bf1c0969af0f8cbed505ec4602e33928c145455aebd84b70dd5db3","e15184f0a47638049b5bc23b08da35ea34b907308ab9bd7a6225b837109dc28b","ea180f09e34a0c99fd3dc956342c74da7386e149917bc479e631e53737ec12ae","47dc4ea8c7ab8b1cccebcbcc9872e59a27fd367ffba5b6c3ca5263d81dd85c20","91d4433471a594d8b79fd239660380fd35922b45b7cd2a6c05f501efe2fd690b","b3f84817f416a3910d539d871eaee81dc595ea291d955672336eaa78c8591512","7afc2be7fb23ac11776ac63012ba09799337dfe4c7933e55bb86ae6acb798c5a","3852309eed0774dba69f0ee5aa4e7e72205303e8df01ad591aef90cfaca44357","eb7f4bc6738a2654f5c279bddb5f11bc718ca30a3d15bb53f7c170282f21b8cb","815441721135da258dc196bd37e1346b405b04b27b1f5e4e063d0e6297d8ba12","a24d658a1ca9fff5005cc149f2fb3b732fd13205101ae7eaf6097a3d0582677f","522ed70c22bf0356cb7648c84e72df20aef16eea94b21adbdb0225aa178bc9ed","0590c8dc6ba32fc18df7fd8a0242fdfc3e0fcddb30ae557f68ec983477e3abf3","bd8ae2d53d5fe717e7fd185045028652fe7e5a7ee22429d5b6d1c2e4dfa04d6e","79e1c5b2eeb371c4d4cb2d821ab7ce8e8c85ff5a40b4f7622d4058e7f2c84b3b","bd8f06381a8c8760a13fda1836b1b5305912fd9dcc6891655967013534e03d01","fd532fb40bc25605146c32d3efab4ed56c4662ef1d0a604fa7484d945aea5e2a","535ae8ca831ceff9cdff200c5d97040df80204a2800be02483951e0d10467d60","5ac1f8f9ef725fbd9abc7e02fe1a861a91efffd8b19edfdcaf29c86e1d93a099","6c1f1dfe843c6bee0b54fa83efe09503efb6e508ee2d90262a8b82df3ba56fcd","bec5e4c9542c1adea0d5e50f37bc8a20f3ba1b81302ef23de0df9156ebf7a373","9d20b512542b463d08d2b1a19f260e9f45759c940e5054aad08a7624c928173b","113b65bfa518284a3feff97322c9faadbd1d50eb3e2485d4cb9e6006e567e363","83bebfb5a1d32e02b59f6b271cec218905cd39f53354cb6a6ed0f80ca23bcc31","82ee81992e8a890724e9368dac5d7a28d7f43c6ad40d57a29f7a0d89690aa177","a32fb274c589210eab51106ff9e88e51570fbb9fbb4b16763a3ea39b46ed3e36","c2c2255e4a0c569dacd30f78ecace9dd01e5d86853ccf952dbc0461a38366499","9a57f16eaca0b62843892e722a01f6b12cbe747c058e134064078011b3f0c120","21947a3c49600f3da736afb3c172fc39bcfb4c8b9da101cee4c6417e9d4962bf","9590c60cbf4b68611b24a7fd843687801f77d3b799f3b931cd43ecf351fa53a6","f41990df9383edf0162c047406ea8674825664ef5949c6ca6016a96df165b147","cfdc0f9e219ca581f61a0fe78d42734ac559eb29e6881b75c7ebbeaa96531a64","446164cf35950a7eef73f918ba934fb0d2a68888c53a8f65db5318130b2d5700","9ae23b38df91792ed73c0dedd194804afae40d760f42ab6bc7e5e41b43b528b5","d08cf831d4478d05ff1a3c58cc64a1fa014851096f6232b4e9cabce1016599f2","7f32229e33efe64f0cbd48180a1701710412d47e25661a61e5fddcae80c6a100","ad36cf22dd26d19c0c1dabd2e6b5d23a55131cb93a96179b2a184407f5ed0d1e","49db7bfeda694ddbf22a68e33e1fbfe617b6622f6a3c281c6671b7d22d8167bc","67af31b9c1d57758e31284275747a73487a6e972a79f67d369e7a74534e4418f","35f00aec15149a2e3d0909ce86d17186fa058f07e01df8902373c09dfe699b9e","498c17a4ba2291ca0b9b7be2a742ce03c5d54629fa019e371701a12fdf77def7","1d7d4fa22a21d57ea46c3f1f077b51bf60d618b941562315a76b5dbe6bfe65ad","8d6ea10788cfedc5be064b837d957cfb8a39647aa82bfcb3681632b62564aece","3020393f7e756d3d03fd802c50cc99ae00c066d7efe83eb15368f220f6ecf491","f0e0601c7cbb14f2ad256c8783072047a2a95e6adcdc4a36d6bedf4028c32ad5","c4aa41ba04552d16ab960e221087c832687d96711eef3bb9679790057e211ab4","f04b0a6da5c2537f83e7eb715a6c1deeaf3e2679ee60af63d751a6e1f5a8cb88","16362f17a4b3a816f117cfdcfe24c37e00845826b581f145f2bff0298bc7daa1","f2b5e464d39cb83cb491b66412f0d582023db23619d1fce05a3d332ceb2a26b0","7f45c4d1a35dd17a0a3e1a0a377227ccf6b61453fb7fe32af5d4cf056cf54f0d","6c4c62d95304c485573929e8c3772156eafa2c3f006104a1d0cfc19ef4ef44a5","0e8a803015434fbbc9a1b3549c67b544a59893962ed48d4e99ce9b9ee7bc69c4","735f94f04d980556c34f13eb1577738c1dd3f597b4bc8a960cead4e1b23ae5bd","3199eeeee829d095ccda22452fb2afc761db048b7f8b1309ed78cad307454543","409911012c64fb5ba5073afe669b65210b65711311a583e782be79bb912f3e6f","70616aca8858b82e5b79239b41875110e825b522bc8ef70799725d50f8766ac2","1bb749d7dac1be48b32c32e37a8b9de8e0bb73d1e30693c4f26b19dc0b85c501","a3c02f97480c2b9101ba1b6f4c2a9a706ddef83fc9aff1ef3d8d6a3c2fee36ab","001aff9dfbba98c0c8e051b0339a878ea493f5664e30fc7670346843a845c167","8173034cae642bb19e8e1a730b0c5f836fd7bf437640a51fd762b6d86cb53dbf","a42547938916b2a22756760878e3ffc4a98910a8e5abc47590527165c00d0bcb","fc41db9a761a2eaa42b18dd5400543555b425d72af84c90bf2304387c231891a","8a98a6ce02a79744f7286ff352a11fb5d2d27e23640bcc16f88ed9024bbba027","f2a4fc9afc2a91e2f3f749d8f14f27a331809e5c72cb5a616bfe4b693c3a7146","365b31a3eac4faf3ff48852b4039a1e6e27e7aaa6a1c77d927697bdf31026dbf","ce7858e58de381cd1cca1c29c2bae17ffba8addb40e669922f4e0fd3acd9d50f","fdfa43159c600bf10ad625452e1eb14a5deb3b72a9d55926e216d860a74e063e","86034416d91d9052323c4f8a620b31ad970fe20e4254bdf1e5e1e639a431ae21","a300dad2f8618c29d93ab7ecd7b5b1996f85ed6b15564488e1aee1869bc3b5c7","b39c536814eb17b1d3266ac45a38d436626c9f616e7abcd489b2b5daf266b3d1","b01c410e912391a05cad5c6602b954533926bcc12da1a8d14e6e1b4376c88227","9fb046dddbfddddefe754d781626f7e365acfc7db0349da89930efc95847c45b","c018cf146f11b443e857b7118f8409068b9b79621bd506f820b95e5ee2ff6333","aaece52fedfcd728ea6f89218127f1db7d0db9b009e013110292c753fefc68a7","5512e8eeec5558255692b630a9e4ede23293f813848070a923e9691dad213dc3","e45e53bd19acc0e0afbdd9fe78d742eb4ade78b78c5dfe80a7e19c2f935acb4c","27c285899d9dc61495ac66bf1aa73cf97cca9b69fe990565861a8e98140a60c1","1d43358f79ac43458a5bf095ab89c5b3db5227b96ccffb1cd04eb8212dded893","f50a0449fb95d7f31d07aaebd55cfd6b579785175d8461eae34670c5b0320e7d","89fb69e1c34e6e39fc57e88d4c8f4cd9382ec508b1a8e475149d924a45e43ff0","d409d5fad16851ba0cb37f5a5c167774c6c2b9e67627f06270a3a2b3c4070c0a","8ff4c864066115cc24ef6a3c64a9fded8fa31232e28329cb8daeb20ab5191ebb","9731361cbb3762515a5a4eafc4d74decd73b4235916342936abc80e7f9de014b","4a693eaa65b7d37ab94dbd9b6174a3b686ee939821cae8a38d554dc5c5cb5a81","37957e894e4ea12056f3b48d3d87ee674a371c85804f39fadc8c687df3874098","81be24a9e9bfac78a401358f774d28e7a73d38e5bfd66079925713a6906e7c5c","1468041df95d0a86c1e48e17d219e39d8b03b5b704f1acac95f11254ee915649","eac31449468a654c84f05543feb7ce1c1d0d2350b83cfa2fbef03ac5059bc9d0","261cd772fdca90848dab8b7fcf4ee037a02fa81edd57b1f66fdfff0060a90d7a","e2ca26d0511add34a9b8e023e57e8887aee904ed85d0363c8affb030560c75fb","c78c89d8d80849551610f25d915fb01950d783c005a61771de8718764bce0182","f994fa7e4e5b80b7c60d8298790e432bf5461b3cb73bc7c13819dff8c03fa9fb","2e9823af90bf848ec8f06771a242315b89569556ea96e5a4bcb6a2d23490d47c","afa6321445c9762735731b4436e2de116290fc20df5654f39902a0a266a79958","0d45174f6da523495e8c4b1c4709bd2d19fe6e06e0f312cd3c598eda61428f74","c29b291b45915484605555544700e5327133799fbf21aa9f00e53ec3ba424258","1f0f5799751ed769f071085d2bb951b44d80248504416933f87e43d8e8f70dca","d40572184071c0246212c3d505bface2e6ef9a68a240aa04345f3458d50a3822","8631445854e760972000cf790c8bcd730d1fa1c7ab01612588dc0c7250056079","c89fdead88b84f476604264b1cc35cf734017ed13bbf29a3449642afcec0efdc","b41e73458cc1d7bae453a775f61ada7183e762c42c63f50748bc3b8e8f74cc01","de2cec270a969eacbfdabd2a012466d563b33df36569bd5e7da82c14890ae974","a7309b5c38f66b9990205606052c18f0be2f69a6b7ce7b0c6cc866e341ec22c6","c72434ed8d7cc2e34c31d8c762cc8311c7f7ad925fc87cb3f26645e4cb14d89d","b33aa4845f7df141ef20c4fb57aa270917c5954c5d0e8de35f9cb9157c689deb","ffc7d0735517ff85c1cd33deb6efe2b99e2dcfc2a0b68243f652f296b1a34d15","5d5bfb6f1ab3f43b6af927b81984e9336301bab4023179c18d16c2ca5837826d","77a9854107e62f4a92f34e29522546b84e9a58dac30d27723871648684bbbddd","f6596fa271170eafd57d78f567e8bf7d1b40081bd713ab17bbf7d58f5ab18289","b04e5790f7e9d7dbf7da8e5645e9800da73b8f6a8b024d2a7dbaed33e61a04d6","bfb5d4abb8d20bfc2290b1ebe2a5e16da756d3b2a08c11413bec2b0c20056a9b","6aef6502b6eff34983b9305b877aef71347b1d0c34024401c20d1e2fd51338d3","f5c79a1bc7eb42283ab93c0a4d0e0fdcd8c0637254457e4e1fa9be20e012a053","48e9fdc5614711cd32c10d8eaa3841c9acb187a29ef819d80896d4d416b48fb5","5934ad172edfbdec2167bb2e598334406c25e7abc7d79243e126d84107350464","d7a5ac6a4340d68c87cb66936dce9e1a94ef900eaf82bc3581efe1a1dd1a8c76","83214c1afd31682a07b46cd00d4db25318cad7d46133a764880d752d1896a915","c6a4b5f5e3892dea28927a27efb0078fdcfdaad970226c79bb92ae921edf375f","9da506e115a94c26c2b37065c3b2c0aa69adc03955c4f5c01c7ca4d7d163547f","668cd132d884f37759f45f2831d52ddb7c4829ce6845d5038dc50f5306745866","d0c998493c2798ecee2a0f453d42468631310c1e279612cf5c86480a1a73df2d","7783a918046a7cae1f7b577a3c6b735cf0390a52bf45db645328a583d22433da","282b6f283de9b7825337e8cb6bf1bb7d52044ebbaa00eb4156ab98f523bdf907","d19c8bb6ea73c7e5143c63bf655e44bef8bdd6ccaabed23b976839998160a9b8","69f7659db088a88ac2a9f866e40d88dc97fc2588379ff75974236ab6ccfba84f","03d9da93c424ed1f5f06ab9e10ed2b738216bb284127aec4bf6e82b76d526377","149ecd36484fad21f24617575f6977a1f01ee29c9f8de7785c695655d210f6a3","03d342cb48d9495d24b8fe63821edddb5e89e0539feec177771312530fac8057","37216b57800ecf316fa0ac9d46dead3950888c946286d1bb5b319f945830ea44","7b0a6b37d28863484573e00a006a222f10054d73c5e34e96d9e94688905ba4cc","4f3503b218c480d39bf56a8ba698cd89a8e90bf0ce88c42c6faba8985a994a51","c270dc5e9185b7a4b75fe810516209cd77aca1a2767cc6b81fc1db757dd8afda","2448af2215e270498af273241da206b2f6de23c2eef4a0c08daecabda585ef05","8756b741ae2049ee6f49dd268ea419514a849a73dd84b4a7da9ff6bd6c186de4","9cb2b3656ce482bda9bd655016d567f9f410542873b404ede4e24ef78628e0de","380b69ea2e3f62b91044f378b34524ebaa8da6602969948498d6b25a79203b2b","d1e5398417377e433ed21dfb337da63afdb102ae97f95c75f878643affcc8927","190b29d106d258c90e117a3d18a69f9920ca94b15f121bf2af63295d8110cce2","9eb2bf1a2e1d9abb2c0fac2f6c70b52a194fc5d770f20bdcd33efe69aa664a71","ea8cdc4353bc829ec8075d7f7c8ed8858be293f9aa6bcd811d3eb65f8299a199","650deb57782360447cffb8ae80d9bb55b963989c84104ec7528505cc1c397c2f","aa462314e702386ec3447e09ed1209c71af3fa3aeba61a20dea5e4b20e6ed95f"];
const PRE_PHASE5_L1_150_COMBINED = '89166fddcd6f3235c803b1205f334a4f69de58cb06ba3aa6ff92f6f0d0a42d57';

const ENDLESS_CYCLE = [
  [4, 5, '3445344', 2, 2], [5, 5, '4454445', 2, 2],
  [4, 5, '4454445', 2, 3], [5, 5, '4545454', 2, 3],
  [4, 5, '4445444', 2, 3], [5, 5, '4454544', 2, 3]
];

const AUDIT_BANNED_5 = [
  'آرامش', 'آرایش', 'آزادی', 'آسایش', 'آسوده', 'آشکار', 'آگاهی', 'آینده', 'اسباب', 'استان',
  'اخلاق', 'اداره', 'اراده', 'امنیت', 'آموزش', 'احساس', 'انصاف', 'انسان', 'مرحله', 'فاصله',
  'منطقه', 'مقدار', 'هزینه', 'کنترل', 'کابوس', 'تصویر', 'اتصال', 'اتفاق', 'ارتقا', 'ارسال',
  'اساسی', 'اشاره', 'اصلاح', 'اضافه', 'اطلاع', 'اعلام', 'اقدام', 'امانت', 'انجمن', 'اهمیت',
  'ایمنی', 'استرس', 'افسوس', 'افکار', 'بودجه', 'تعطیل', 'تخفیف', 'شماره', 'دایره', 'اندام',
  'ژنتیک', 'آلرژی', 'رطوبت', 'تراکت', 'اسکلت', 'فینال', 'استیل'
];

let cached = null;
function collect() {
  if (cached) return cached;
  const g = game();
  g.run("activeScreen = 'game';");
  const rows = g.json(`(() => {
    const out = [];
    for (let lv = 1; lv <= 212; lv++) {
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
        starter: starter,
        freeShuffleAvailable: state.freeShuffleAvailable,
        nudge: idleNudgeDelayForLevel(lv)
      });
    }
    return out;
  })()`);
  cached = { g, rows };
  return cached;
}

test('Chapter 5: L1–L150 live boards remain 100% byte-identical to pre-Phase-5', () => {
  const { rows } = collect();
  const boards = rows.slice(0, 150).map(r => ({
    level: r.level, rows: r.rows, cols: r.cols, targets: r.targets,
    grid: r.grid, targetTiles: r.targetTiles
  }));
  assert.equal(boards.length, 150);
  assert.equal(sha(JSON.stringify(boards)), PRE_PHASE5_L1_150_COMBINED,
    'L1–L150 combined live-board hash equals the pre-Phase-5 hash');
  for (let i = 0; i < 150; i++) {
    assert.equal(sha(JSON.stringify(boards[i])), PRE_PHASE5_L1_150_HASHES[i],
      `L${i + 1} live board is byte-identical to pre-Phase-5`);
  }
});

test('Chapter 5: L151–L200 exact 4-wave Grand Finale curve, milestones, breathers and Endless L201–L212 anchor', () => {
  const { g, rows } = collect();
  for (let lv = 151; lv <= 200; lv++) {
    const row = rows[lv - 1];
    const exp = EXPECTED_PLANS[lv];
    const [er, ec, elens, emin, emax] = exp;
    const label = `L${lv}`;
    assert.deepEqual(row.plan, {
      rows: er, cols: ec, gridSize: Math.max(er, ec), lengths: elens.slice(), minShifts: emin, maxShifts: emax
    }, `${label}: exact Chapter-5 stage plan`);
    assert.equal(row.rows, er, `${label}: rows`);
    assert.equal(row.cols, ec, `${label}: cols`);
    assert.deepEqual(row.lengths, elens, `${label}: live target lengths match plan`);
    assert.equal(row.lengths.length, elens.length, `${label}: word count`);
    assert.ok(row.lengths.every(len => len >= 3 && len <= 5 && len <= ec), `${label}: lengths fit`);
    assert.equal(new Set(row.targets).size, row.targets.length, `${label}: unique targets`);
    assert.equal(elens.slice().sort((a, b) => a - b).join(','), elens.join(','), `${label}: ascending-length cushion plan`);
  }
  const byLv = lv => rows[lv - 1];
  // Wave 1 (L151–L165): refreshing drop right after L150 finale, zero-5 breather L155.
  assert.deepEqual([byLv(151).rows, byLv(151).cols, byLv(151).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L151 refreshing 5w drop after L150 finale');
  assert.deepEqual([byLv(152).rows, byLv(152).cols, byLv(152).lengths], [4, 5, [3, 3, 4, 4, 5]], 'L152');
  assert.deepEqual([byLv(153).rows, byLv(153).cols, byLv(153).lengths], [4, 5, [3, 3, 4, 4, 4, 5]], 'L153');
  assert.deepEqual([byLv(154).rows, byLv(154).cols, byLv(154).lengths], [5, 5, [3, 4, 4, 4, 5]], 'L154');
  assert.deepEqual([byLv(155).rows, byLv(155).cols, byLv(155).lengths], [4, 5, [3, 3, 4, 4, 4]], 'L155 zero-5-letter breather milestone');
  assert.ok(byLv(155).lengths.every(len => len < 5), 'L155 has zero 5-letter words');
  assert.deepEqual([byLv(159).rows, byLv(159).cols, byLv(159).lengths], [4, 5, [3, 3, 4, 4, 5]], 'L159 breather');
  assert.deepEqual([byLv(160).rows, byLv(160).cols, byLv(160).lengths], [5, 5, [3, 4, 4, 4, 5, 5]], 'L160 major milestone 5×5');
  assert.deepEqual([byLv(163).rows, byLv(163).cols, byLv(163).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L163 breather');
  assert.deepEqual([byLv(165).rows, byLv(165).cols, byLv(165).lengths], [5, 5, [4, 4, 4, 4, 5, 5]], 'L165 milestone');
  // Wave 2 (L166–L180): L180 first Phase-5 7w climax (2–2), cushioned.
  assert.deepEqual([byLv(180).rows, byLv(180).cols, byLv(180).lengths], [5, 5, [3, 3, 4, 4, 4, 5, 5]], 'L180 first Phase-5 7w climax');
  assert.deepEqual([byLv(180).plan.minShifts, byLv(180).plan.maxShifts], [2, 2], 'L180 2–2 peak');
  assert.ok(rows.slice(150, 179).every(r => r.lengths.length < 7), 'no 7-word stage before L180');
  for (const lv of [168, 173, 178]) {
    assert.deepEqual([byLv(lv).rows, byLv(lv).cols], [4, 5], `L${lv} breather 4×5`);
    assert.equal(byLv(lv).lengths.length, 5, `L${lv} breather 5 words`);
  }
  // Wave 3 (L181–L195): immediate breather L181, cushioned 4×5 7w mirror at L190.
  assert.deepEqual([byLv(181).rows, byLv(181).cols, byLv(181).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L181 immediate breather');
  assert.deepEqual([byLv(185).rows, byLv(185).cols, byLv(185).lengths], [5, 5, [3, 3, 4, 4, 4, 5, 5]], 'L185 milestone 7w');
  assert.deepEqual([byLv(186).rows, byLv(186).cols, byLv(186).lengths], [4, 5, [3, 3, 4, 4, 5]], 'L186 breather');
  assert.deepEqual([byLv(188).rows, byLv(188).cols, byLv(188).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L188 breather');
  assert.deepEqual([byLv(190).rows, byLv(190).cols, byLv(190).lengths], [4, 5, [3, 3, 3, 4, 4, 4, 5]], 'L190 cushioned 4×5 7w mirroring L87 & L130');
  assert.deepEqual([byLv(191).rows, byLv(191).cols, byLv(191).lengths], [5, 5, [3, 4, 4, 4, 5]], 'L191 spacious 5×5 breather');
  assert.deepEqual([byLv(194).rows, byLv(194).cols, byLv(194).lengths], [4, 5, [3, 4, 4, 4, 5]], 'L194 breather');
  assert.deepEqual([byLv(195).rows, byLv(195).cols, byLv(195).lengths], [5, 5, [3, 3, 4, 4, 5, 5, 5]], 'L195 7w peak');
  // Wave 4 (L196–L200): grand finale bookends L100 & L150.
  assert.deepEqual([byLv(198).rows, byLv(198).cols, byLv(198).lengths], [5, 5, [3, 3, 4, 4, 5, 5, 5]], 'L198 2–2 7w peak');
  assert.deepEqual([byLv(199).rows, byLv(199).cols, byLv(199).lengths], [5, 5, [3, 3, 4, 4, 5]], 'L199 calm breather before finale');
  assert.deepEqual([byLv(200).rows, byLv(200).cols, byLv(200).lengths], [5, 5, [3, 4, 4, 4, 5, 5, 5]], 'L200 Grand Campaign Finale bookends L100 & L150');
  assert.deepEqual([byLv(200).plan.minShifts, byLv(200).plan.maxShifts], [2, 2], 'L200 2–2 finale');

  // 5×5 stages always carry >= 5 words (keeps Band-3 2-letter prefix pair active).
  for (let lv = 151; lv <= 200; lv++) {
    if (byLv(lv).rows === 5 && byLv(lv).cols === 5) {
      assert.ok(byLv(lv).lengths.length >= 5, `L${lv}: 5×5 carries >=5 words`);
    }
  }
  // Climax peaks are 2–2, every other stage is 1–2.
  const peaks = new Set([180, 185, 190, 195, 198, 200]);
  for (let lv = 151; lv <= 200; lv++) {
    const p = byLv(lv).plan;
    if (peaks.has(lv)) assert.deepEqual([p.minShifts, p.maxShifts], [2, 2], `L${lv}: climax 2–2`);
    else assert.deepEqual([p.minShifts, p.maxShifts], [1, 2], `L${lv}: default 1–2 shifts`);
  }
  // Breathers (5-word stages) intact.
  const breathers = [151, 152, 154, 155, 159, 163, 168, 173, 178, 181, 186, 188, 191, 194, 199];
  for (const lv of breathers) assert.equal(byLv(lv).lengths.length, 5, `L${lv}: 5-word breather`);

  // Endless L201–L212 stays on the byte-identical ENDLESS_CURVE[(lv - 101) % 6] anchor.
  for (let lv = 201; lv <= 212; lv++) {
    const p = byLv(lv).plan;
    const [er, ec, elens, emin, emax] = ENDLESS_CYCLE[(lv - 101) % 6];
    assert.deepEqual(p, {
      rows: er, cols: ec, gridSize: Math.max(er, ec), lengths: [...elens].map(Number), minShifts: emin, maxShifts: emax
    }, `L${lv}: Endless ENDLESS_CURVE[(lv - 101) % 6] anchor`);
    assert.equal(byLv(lv).lengths.length, 7, `L${lv}: Endless always 7 words`);
    assert.deepEqual(byLv(lv).lengths, [...elens].map(Number), `L${lv}: live target lengths match Endless anchor`);
  }
  assert.deepEqual([byLv(201).rows, byLv(201).cols, byLv(201).lengths.join(''), byLv(201).plan.minShifts, byLv(201).plan.maxShifts],
    [4, 5, '4445444', 2, 3], 'L201 = ENDLESS_CURVE[4] 4×5 4445444 2–3');
  assert.deepEqual([byLv(202).rows, byLv(202).cols, byLv(202).lengths.join(''), byLv(202).plan.minShifts, byLv(202).plan.maxShifts],
    [5, 5, '4454544', 2, 3], 'L202 = ENDLESS_CURVE[5] 5×5 4454544 2–3');
  assert.equal(g.run('MAP_TOTAL'), 200, 'MAP_TOTAL stays 200');
});

test('Chapter 5: 100% concrete vocabulary, banned filter and strict tier caps (L151–L170 / L171+ & Endless)', () => {
  const { g, rows } = collect();
  const caps = g.json('Array.from({ length: 62 }, (_, i) => phase5TierCaps(i + 151))');
  for (let i = 0; i < 62; i++) {
    const lv = i + 151;
    const row = rows[lv - 1];
    const label = `L${lv}`;
    const maxT3 = lv <= 170 ? 1 : 2;
    assert.deepEqual(caps[i], { maxTier2: 2, maxTier3: maxT3, minTier1: 2 }, `${label}: phase5TierCaps`);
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
  assert.deepEqual(g.json('[phase5TierCaps(150), phase5TierCaps(151), phase5TierCaps(170), phase5TierCaps(171), phase5TierCaps(201), isPhase5CampaignLevel(150), isPhase5CampaignLevel(151), isPhase5CampaignLevel(200), isPhase5CampaignLevel(201)]'),
    [null, { maxTier2: 2, maxTier3: 1, minTier1: 2 }, { maxTier2: 2, maxTier3: 1, minTier1: 2 },
      { maxTier2: 2, maxTier3: 2, minTier1: 2 }, { maxTier2: 2, maxTier3: 2, minTier1: 2 },
      false, true, true, true], 'Phase-5 gates cover lv >= 151 permanently');
  assert.deepEqual(g.json('[150,151,170,171,200,201].map(lv => tierMixForLevel(lv))'), [
    [0.45, 0.35, 0.20], [0.55, 0.35, 0.10], [0.55, 0.35, 0.10],
    [0.45, 0.35, 0.20], [0.45, 0.35, 0.20], [0.45, 0.35, 0.20]
  ], 'Phase-5 tier mixes + L150 untouched');
  // Seamless (lv - 51) % 4 rotation continues with zero boundary repeats.
  assert.deepEqual(g.json('[150,151,200,201].map(lv => [phase5PreferredMode(lv), phase5PreferredRule(lv)])'), [
    ['theme', 'semantic-theme'], ['start', 'three-same-start'],
    ['dual', 'dual-same-start-pairs'], ['rhyme', 'rhyme-family']
  ], 'Phase-5 mode/rule rotation has zero boundary repeat');
  // Concrete pools reused: 910 words across 3/4/5 with zero demoted/abstract leaks.
  const pools = g.json(`(() => { ensureConcretePools(); return {
    t1: [3,4,5].map(l => PHASE3_CONCRETE_TIER1_BY_LEN[l].length),
    t2: [3,4,5].map(l => PHASE3_CONCRETE_TIER2_BY_LEN[l].length),
    t3: [3,4,5].map(l => PHASE3_CONCRETE_TIER3_BY_LEN[l].length),
    demoted: [3,4,5].flatMap(l => PHASE3_CONCRETE_TIER1_BY_LEN[l].concat(PHASE3_CONCRETE_TIER2_BY_LEN[l], PHASE3_CONCRETE_TIER3_BY_LEN[l]))
      .filter(w => CONCRETE_DEMOTED_SET.has(w) || (w.length === 5 && CONCRETE_DEMOTED_5_SET.has(w)))
  }; })()`);
  assert.equal(pools.t1.reduce((a, b) => a + b, 0) + pools.t2.reduce((a, b) => a + b, 0) + pools.t3.reduce((a, b) => a + b, 0), 910,
    'Phase-5 reuses the 910-word concrete pools');
  assert.deepEqual(pools.demoted, [], 'concrete pools contain zero demoted words');
});

test('Chapter 5: 100% Amirza cohesion across L151–L200 and Endless L201–L212 with genuine variety', () => {
  const { rows } = collect();
  const allowed = new Set(['all-same-start', 'three-same-start', 'dual-same-start-pairs', 'rhyme-family', 'semantic-theme']);
  const counts = {};
  for (let lv = 151; lv <= 212; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    assert.equal(row.cohesion.ok, true, `${label}: cohesion passes (rule ${row.cohesion.rule})`);
    assert.notEqual(row.cohesion.rule, 'none', `${label}: never a disconnected NONE stage`);
    assert.ok(allowed.has(row.cohesion.rule), `${label}: verifiable cohesion rule (${row.cohesion.rule})`);
    if (lv <= 200) counts[row.cohesion.rule] = (counts[row.cohesion.rule] || 0) + 1;
  }
  const distinct = Object.keys(counts).length;
  assert.ok(distinct >= 3, `at least 3 distinct cohesion types across L151–L200 (got ${distinct}: ${JSON.stringify(counts)})`);
  const maxCount = Math.max(...Object.values(counts));
  assert.ok(maxCount <= 30, `no single cohesion rule exceeds 60% of L151–L200 (max ${maxCount}/50: ${JSON.stringify(counts)})`);
});

test('Chapter 5: 100% of L151–L200 and Endless L201–L212 live boards are quiet with >=1 live 1-slide target and zero >2-slide targets', () => {
  const { rows } = collect();
  for (let lv = 151; lv <= 212; lv++) {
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

test('Chapter 5: zero starter clues in L151+, nudge 24000ms, 1 free shuffle per stage works cleanly', () => {
  const { g, rows } = collect();
  for (let lv = 151; lv <= 212; lv++) {
    const row = rows[lv - 1];
    const label = `L${lv}`;
    assert.equal(row.starter, null, `${label}: no starter clue target`);
    assert.deepEqual(row.clues, {}, `${label}: zero revealed clues on fresh stage`);
    assert.equal(row.nudge, 24000, `${label}: idle nudge stays 24000ms`);
    assert.equal(row.freeShuffleAvailable, true, `${label}: fresh stage grants the one free shuffle`);
  }
  // L151+ never chain a clue after a solved target.
  g.run(`state.recentTargetWords = []; lastBuiltLevelNum = null; lastBuiltTargetWords = [];
    state.coins = 50; loadLevel(180, 0);`);
  const t180 = g.json('state.targetWords');
  const domino = g.json(`scoreMatch({ word: ${JSON.stringify(t180[0])}, length: ${t180[0].length}, cells: [] }, 0).dominoClue`);
  assert.equal(domino, null, 'L151+ has no chain reveal after a solved target');
  // 1 free shuffle per stage works across the band and Endless (first free, second paid 15).
  for (const lv of [151, 180, 200, 201]) {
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
