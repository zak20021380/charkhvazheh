#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(__dirname, 'wordbank');
const FILE = path.join(ROOT, 'words.js');
const START = '  /* BONUS_BANK_START */';
const END = '  /* BONUS_BANK_END */';
const lengths = [3, 4, 5];
const normalize = raw => String(raw).trim().replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/\u200c/g, '').replace(/آ/g, 'ا').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه');
const tokens = text => text.replace(/#.*$/gm, '').split(/[\s,،;؛]+/).filter(Boolean);
const read = name => tokens(fs.readFileSync(path.join(DIR, name), 'utf8'));
const load = code => {
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: 'words.js' });
  return sandbox.window;
};
const format = (name, list) => {
  const lines = [];
  for (let i = 0; i < list.length; i += 8) lines.push('    ' + list.slice(i, i + 8).map(JSON.stringify).join(', '));
  return `  var ${name} = [\n${lines.join(',\n')}\n  ];`;
};

function main() {
  const check = process.argv.includes('--check');
  const code = fs.readFileSync(FILE, 'utf8');
  const current = load(code);
  const rejects = read('quality-rejects.txt');
  const blockText = fs.readFileSync(path.join(DIR, 'blocklist.txt'), 'utf8');
  const existingBlocked = new Set(tokens(blockText).map(normalize));
  const missingRejects = rejects.filter(word => !existingBlocked.has(normalize(word)));
  const reconciled = blockText.trimEnd() + '\n' + (missingRejects.length
    ? '\n# Modern-player quality exclusions\n' + missingRejects.join(' ') + '\n' : '');
  const blocked = new Set(tokens(reconciled).map(normalize));
  const valid = word => {
    const key = normalize(word);
    return /^[ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی]+$/.test(key) && lengths.includes(key.length) &&
      !key.endsWith('ها') && !blocked.has(key);
  };
  const unique = list => {
    const seen = new Set();
    return list.filter(word => {
      const key = normalize(word);
      if (!valid(word) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const bonusOnly = read('bonus-only.txt');
  const moveKeys = new Set(bonusOnly.map(normalize));
  const targets = {}, tiers = {}, banks = {};
  const additions = fs.readFileSync(path.join(DIR, 'targets-reviewed.txt'), 'utf8')
    .split(/\r?\n/).filter(line => /^[123]\s/.test(line)).map(line => {
      const [tier, ...words] = line.split(/\s+/);
      return { tier: Number(tier), words };
    });
  const sourceFiles = fs.readdirSync(DIR).filter(name => /^words-.*\.txt$/.test(name)).sort();
  const rawBank = sourceFiles.flatMap(read).concat(bonusOnly, additions.flatMap(item => item.words));
  // Tiers rank real everyday familiarity (see targets-reviewed.txt), never letter rarity:
  // Tier 1 intentionally includes everyday words with ع ح ص ط ق غ (عسل، قاشق، اتاق، صابون...).
  for (const len of lengths) {
    tiers[len] = { 1: [], 2: [], 3: [] };
    const seen = new Set();
    const add = (tier, word) => {
      const key = normalize(word);
      if (key.length !== len || !valid(word) || seen.has(key) || moveKeys.has(key)) return;
      seen.add(key);
      tiers[len][tier].push(word);
    };
    for (const tier of [1, 2, 3]) (current.TARGET_TIERS[len][tier] || []).forEach(word => add(tier, word));
    for (const item of additions) item.words.forEach(word => add(item.tier, word));
    targets[len] = [1, 2, 3].flatMap(tier => tiers[len][tier]);
    banks[len] = unique(rawBank.filter(word => normalize(word).length === len))
      .filter(word => !seen.has(normalize(word)))
      .sort((a, b) => normalize(a) < normalize(b) ? -1 : normalize(a) > normalize(b) ? 1 : 0);
  }
  let next = code;
  for (const len of lengths) next = next.replace(new RegExp(`  var TARGET_${len} = \\[.*?\\n  \\];`, 's'), format('TARGET_' + len, targets[len]));
  const block = [START, '  // Generated from manually reviewed tools/wordbank sources.',
    ...lengths.map(len => format('BANK_' + len, banks[len])), END].join('\n');
  const start = next.indexOf(START), end = next.indexOf(END);
  if (start < 0 || end < start) throw new Error('Missing BONUS_BANK markers');
  next = next.slice(0, start) + block + next.slice(end + END.length);
  const tierBlock = '  var TARGET_TIERS = {\n' + lengths.map(len =>
    `    ${len}: { ` + [1, 2, 3].map(tier => `${tier}: ${JSON.stringify(tiers[len][tier])}`).join(', ') + ' }'
  ).join(',\n') + '\n  };';
  next = next.replace(/  var TARGET_TIERS = \{.*?\n  \};/s, tierBlock);
  next = next.replace('روزمره‌ی جایزه (جمع‌های «ها»، عددها، رنگ‌ها، صفت‌ها،', 'روزمره‌ی جایزه (اسم‌های آشنا، رنگ‌ها، صفت‌ها،')
    .replace('فعل‌های ساده و اسم‌های آشنا) برای پر کردن قلک.', 'بدون فعل و جمع‌های مکانیکی) برای پر کردن قلک.');
  const result = load(next);
  for (const match of next.matchAll(/var (TARGET_[345]|EXTRA_[345]|BANK_[345]) = (\[[\s\S]*?\n  \]);/g)) {
    const list = vm.runInNewContext(match[2]);
    if (list.some(word => !valid(word) || normalize(word).length !== Number(match[1].slice(-1)))) throw new Error('Invalid raw array: ' + match[1]);
  }
  for (const len of lengths) {
    for (const list of [result.TARGET_WORDS[len], result.BONUS_WORDS[len], ...Object.values(result.TARGET_TIERS[len])]) {
      if (list.some(word => !valid(word) || normalize(word).length !== len)) throw new Error('Invalid exported pool');
      if (new Set(list.map(normalize)).size !== list.length) throw new Error('Duplicate exported pool');
    }
    console.log(`Length ${len}: TARGET=${targets[len].length}, BONUS-exclusive=${banks[len].length}, BONUS-inclusive=${result.BONUS_WORDS[len].length}, tiers=${Object.values(tiers[len]).map(list => list.length).join('/')}`);
  }
  console.log(`DICT=${result.WORD_BANK_SIZE}; BONUS-exclusive=${lengths.reduce((n, len) => n + banks[len].length, 0)}`);
  if (!check) {
    fs.writeFileSync(path.join(DIR, 'blocklist.txt'), reconciled, 'utf8');
    // Store only accepted, exclusive entries in the original three source files.
    for (const len of lengths) fs.writeFileSync(path.join(DIR, `words-${len}.txt`),
      '# Reviewed bonus-exclusive words; generated by build-wordbank.cjs.\n' + banks[len].join(' ') + '\n', 'utf8');
    fs.writeFileSync(FILE, next, 'utf8');
  }
}
main();
