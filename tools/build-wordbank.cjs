#!/usr/bin/env node
/* ============================================================================
 *  tools/build-wordbank.cjs — واژه‌نامه‌ی گسترده را از فایل‌های متنی می‌سازد
 *  ----------------------------------------------------------------------------
 *  ورودی : tools/wordbank/words-*.txt  (واژه‌ها با فاصله/خط جدید جدا شده‌اند)
 *  خروجی : بلوک BANK_3 / BANK_4 / BANK_5 درون words.js
 *
 *  هر واژه پیش از نوشتن از همان نرمال‌سازی موتور بازی می‌گذرد:
 *    آ→ا ، ي→ی ، ك→ک ، ة→ه ، حذف نیم‌فاصله، حذف اعراب و کشیده
 *  سپس فقط طول ۳ تا ۵ پذیرفته و بر اساس شکل نرمال‌شده یکتا می‌شود.
 *  املای اصلی (مثلاً «آبشار») برای نمایش در رابط کاربری حفظ می‌شود.
 *
 *  اجرا: node tools/build-wordbank.cjs [--check]
 *    --check  فقط گزارش می‌دهد و words.js را تغییر نمی‌دهد.
 * ==========================================================================*/
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const BANK_DIR = path.join(__dirname, 'wordbank');
const BLOCKLIST = path.join(BANK_DIR, 'blocklist.txt');
const WORDS_JS = path.join(ROOT, 'words.js');
const START = '  /* BONUS_BANK_START */';
const END = '  /* BONUS_BANK_END */';

const PERSIAN_LETTERS = new Set(
  'اآبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی'.split('')
);

// همان زنجیره‌ی normalizeWord در js/state.js به‌همراه حذف اعراب/کشیده
function normalize(raw) {
  return String(raw)
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\u200c/g, '')
    .replace(/آ/g, 'ا')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه');
}

// فهرست حذف: واژه‌هایی که به‌عنوان اسم خاص، غلط املایی یا واژه‌ی نامناسب
// کنار گذاشته می‌شوند. کلید نرمال‌شده مقایسه می‌شود.
function readBlocklist() {
  if (!fs.existsSync(BLOCKLIST)) return new Set();
  const blocked = new Set();
  const text = fs.readFileSync(BLOCKLIST, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const body = line.replace(/#.*$/, '').trim();
    if (!body) continue;
    for (const token of body.split(/[\s,،;؛]+/)) {
      const key = normalize(token);
      if (key) blocked.add(key);
    }
  }
  return blocked;
}

function readSources() {
  const files = fs.readdirSync(BANK_DIR)
    .filter(name => /^words-.*\.txt$/.test(name))
    .sort();

  const blocked = readBlocklist();
  const entries = [];
  const rejected = [];
  const pruned = [];

  for (const file of files) {
    const text = fs.readFileSync(path.join(BANK_DIR, file), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const body = line.replace(/#.*$/, '').trim();
      if (!body) continue;
      for (const token of body.split(/[\s,،;؛]+/)) {
        const word = token.trim();
        if (!word) continue;

        const key = normalize(word);
        const bad = [...key].filter(ch => !PERSIAN_LETTERS.has(ch));

        if (bad.length || key.length < 3 || key.length > 5) {
          rejected.push({ word, key, file, reason: bad.length ? `حرف نامعتبر: ${bad.join('')}` : `طول ${key.length}` });
          continue;
        }
        if (blocked.has(key)) {
          pruned.push({ word, key, file });
          continue;
        }
        entries.push({ word, key, file });
      }
    }
  }

  return { files, entries, rejected, pruned };
}

function dedupe(entries, length) {
  const seen = new Set();
  const kept = [];
  const duplicates = [];

  for (const entry of entries) {
    if (entry.key.length !== length) continue;
    if (seen.has(entry.key)) {
      duplicates.push(entry);
      continue;
    }
    seen.add(entry.key);
    kept.push(entry);
  }

  kept.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { kept, duplicates };
}

function formatArray(name, list) {
  const lines = [];
  for (let i = 0; i < list.length; i += 8) {
    lines.push('    ' + list.slice(i, i + 8).map(w => `'${w}'`).join(', '));
  }
  return `  var ${name} = [\n${lines.join(',\n')}\n  ];`;
}

function readCurrentCounts() {
  const code = fs.readFileSync(WORDS_JS, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: 'words.js' });
  const targets = sandbox.window.TARGET_WORDS || {};
  return {
    3: (targets[3] || []).length,
    4: (targets[4] || []).length,
    5: (targets[5] || []).length
  };
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const targetCountsBefore = readCurrentCounts();

  const { files, entries, rejected, pruned } = readSources();
  const banks = { 3: dedupe(entries, 3), 4: dedupe(entries, 4), 5: dedupe(entries, 5) };

  const total = [3, 4, 5].reduce((sum, len) => sum + banks[len].kept.length, 0);

  console.log(`منابع: ${files.join(', ')}`);
  console.log(`واژه‌های خام: ${entries.length}`);
  for (const len of [3, 4, 5]) {
    console.log(`  ${len} حرفی: ${banks[len].kept.length} یکتا` +
      (banks[len].duplicates.length ? ` (${banks[len].duplicates.length} تکراری)` : ''));
  }
  console.log(`جمع یکتا: ${total}`);
  if (pruned.length) console.log(`حذف‌شده با فهرست حذف: ${pruned.length}`);
  if (rejected.length) {
    console.log(`ردشده: ${rejected.length}`);
    rejected.slice(0, 12).forEach(item => console.log(`  - «${item.word}» → ${item.reason}`));
  }

  if (checkOnly) return;

  const block = [
    START,
    '  // این سه آرایه از tools/wordbank ساخته می‌شوند؛ دستی ویرایش نکنید.',
    '  // اجرای دوباره: node tools/build-wordbank.cjs',
    formatArray('BANK_3', banks[3].kept.map(item => item.word)),
    formatArray('BANK_4', banks[4].kept.map(item => item.word)),
    formatArray('BANK_5', banks[5].kept.map(item => item.word)),
    END
  ].join('\n');

  const code = fs.readFileSync(WORDS_JS, 'utf8');
  const start = code.indexOf(START);
  const end = code.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error('نشانگرهای BONUS_BANK در words.js پیدا نشد.');
  }
  const next = code.slice(0, start) + block + code.slice(end + END.length);
  fs.writeFileSync(WORDS_JS, next, 'utf8');

  // بازبینی پس از نوشتن: TARGET_WORDS دست‌نخورده و بانک یکتا/درست‌طول
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(WORDS_JS, 'utf8'), sandbox, { filename: 'words.js' });
  const targets = sandbox.window.TARGET_WORDS || {};
  const bonus = sandbox.window.BONUS_WORDS || {};

  for (const len of [3, 4, 5]) {
    if ((targets[len] || []).length !== targetCountsBefore[len]) {
      throw new Error(`TARGET_WORDS[${len}] تغییر کرد!`);
    }
  }

  let bonusTotal = 0;
  for (const len of [3, 4, 5]) {
    const list = bonus[len] || [];
    const keys = list.map(normalize);
    const unique = new Set(keys);
    if (unique.size !== list.length) throw new Error(`BONUS_WORDS[${len}] تکراری دارد.`);
    if (keys.some(key => key.length !== len)) throw new Error(`BONUS_WORDS[${len}] طول نادرست دارد.`);
    bonusTotal += list.length;
    console.log(`BONUS_WORDS[${len}] = ${list.length}`);
  }
  console.log(`BONUS_WORDS مجموع = ${bonusTotal}`);
}

main();
