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
const KHZ_START = '  /* KHZANEH_BANK_START */';
const KHZ_END = '  /* KHZANEH_BANK_END */';
const DENY_START = '  /* BONUS_DENY_START */';
const DENY_END = '  /* BONUS_DENY_END */';
const KHZ_SOURCE = 'words-khzaneh-clean.txt';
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

// ── «خزانه» bonus-only layer hard exclusions ────────────────────────────────
// Applied to words-khzaneh-clean.txt on every build; any hit fails the build so
// proper names, slang, clitics/conjugations and unsafe vocabulary can never
// enter KHZANEH_EXTENDED_SET even if a future edit adds them to the source.
const KHZANEH_SAFETY_WORDS = [
  'احمق', 'نادان', 'کور', 'لال', 'زشت', 'لوس', 'پست', 'خسیس', 'فضول', 'مزخرف', 'مسخره', 'ناسزا',
  'بدنام', 'بدبخت', 'ناپاک', 'ناچیز', 'تنبل', 'ترسو', 'مغرور', 'گستاخ', 'بیادب', 'بیشرم', 'بیفکر',
  'نامرد', 'بدخو', 'ظالم', 'فاسد', 'رسوا', 'بدشکل', 'بدقول', 'چاقی', 'کثیفی',
  'سیاست', 'سیاسی', 'وزیر', 'وزارت', 'حکومت', 'رهبر', 'رهبری', 'شورا', 'نظام', 'ارتش', 'سرباز', 'افسر',
  'پلیس', 'ژنرال', 'سردار', 'ستوان', 'سرهنگ', 'جاسوس', 'شهید', 'امام',
  'جنگ', 'نبرد', 'بمب', 'تفنگ', 'اسلحه', 'گلوله', 'شمشیر', 'مبارز', 'اسیر', 'حمله', 'دفاع', 'فرار',
  'جرم', 'دزد', 'قاتل', 'زندان', 'خون', 'زخم', 'مرگ', 'زهر', 'مسموم', 'وحشت', 'وحشی', 'سپر', 'تیغ',
  'چماق', 'مشت', 'موشک', 'لشکر', 'کمان', 'درنده',
  'الکل', 'سیگار', 'معتاد', 'برهنه', 'پستان', 'همجنس', 'ناموس',
  'شیطان', 'مذهب', 'مذهبی', 'اسلام', 'قرآن', 'رمضان', 'قبله', 'اذان', 'مسجد', 'معبد', 'منبر', 'تسبیح',
  'مقدس', 'عمامه', 'محراب', 'مزار', 'زیارت', 'حلال', 'نماز', 'روزه', 'افطار', 'ایمان', 'دین', 'حجاب',
  'پلیدی', 'مجنون', 'خدا', 'لعنت', 'جهنم', 'بهشت', 'گناه', 'ثواب', 'حرام',
  // 2026-12-31 strict family-friendly purge: grim/violent/medical/illness terms
  'کشتن', 'مردن', 'مرده', 'کشته', 'جنازه', 'سرطان', 'کشنده', 'شلیک', 'باروت', 'نفرین',
  'شورش', 'نفرت', 'تنفر', 'کتک', 'تلف', 'فلج', 'ننگ', 'نحس', 'رعب', 'توهم', 'چندش',
  'مطلقه', 'شرور', 'یاغی', 'مختل', 'عزا'
];
const KHZANEH_UNSAFE_ROOTS = [
  'سیاس', 'جاسوس', 'بمب', 'تفنگ', 'اسلحه', 'گلوله', 'شمشیر', 'الکل', 'سیگار', 'قمار', 'شراب', 'فحش',
  'ناسزا', 'مزخرف', 'مسخره', 'احمق', 'شیطان', 'شهید', 'مسجد', 'نماز', 'قرآن', 'قران', 'مذهب', 'برهنه',
  'پستان', 'ناموس', 'همجنس', 'وزارت', 'حکومت', 'سرباز', 'پلیس', 'ژنرال', 'زندان', 'قاتل', 'انقلاب',
  'تحریم', 'ترور', 'کشتار', 'جنایت', 'رهبری', 'ارتش', 'کور', 'لال', 'مرگ', 'خون', 'زخم', 'زهر',
  'وحشت', 'وحشی', 'دزد', 'جرم', 'حمله', 'دفاع', 'فرار', 'تیغ', 'چماق', 'مشت', 'موشک', 'لشکر', 'کمان',
  'درنده', 'جنگ', 'نبرد', 'اسیر', 'مبارز', 'سپر', 'معتاد',
  'کشتن', 'کشته', 'کشنده', 'جنازه', 'سرطان', 'شلیک', 'باروت', 'نفرین',
  'شورش', 'نفرت', 'تنفر', 'توهم', 'چندش', 'مطلقه', 'شرور', 'یاغی'
];
const KHZANEH_PROPER_NAMES = [
  'علی', 'سارا', 'رضا', 'آرش', 'ارش', 'تام', 'آنا', 'انا', 'تهران', 'ایران', 'شیراز', 'مشهد', 'تبریز',
  'اهواز', 'رشت', 'کیش', 'قشم', 'یزد', 'کرمان', 'گیلان', 'خزر', 'کارون', 'یلدا', 'پارس', 'آیت', 'ایت',
  'نیما', 'حسن', 'حسین', 'مریم', 'زهرا', 'فاطمه', 'محمد', 'مهدی', 'امیر', 'احمد', 'اکبر', 'اصغر',
  'امین', 'بهروز', 'بهزاد', 'بهرام', 'پرویز', 'فرهاد', 'کاوه', 'رستم', 'سهراب', 'بابک', 'آرمان',
  'ارمان', 'الناز', 'تارا', 'الهه', 'اروپا', 'آسیا', 'اسیا', 'ترکیه', 'افغان', 'بغداد', 'برلین',
  'لندن', 'پاریس', 'توکیو', 'مسکو', 'مصر', 'عراق', 'سوریه', 'لبنان', 'اردن', 'کویت', 'قطر', 'عمان',
  'یمن', 'چین', 'هند', 'ژاپن', 'آلمان', 'المان', 'فرانسه', 'ایتالیا', 'اسپانیا', 'روسیه', 'آمریکا',
  'امریکا', 'کانادا', 'برزیل'
];
const KHZANEH_SLANG = [
  'آروم', 'اروم', 'آسون', 'اسون', 'دونه', 'خونه', 'نون', 'برم', 'میرم', 'میگه', 'پاشو', 'چیه', 'اون',
  'اونا', 'اینا', 'باشه', 'بده', 'برو', 'بگو', 'ببین', 'بخور', 'بگیر', 'بخر', 'بپز', 'بشور', 'بذار',
  'بزن', 'بیا', 'میشه', 'نمیشه', 'داره', 'دارم', 'داری', 'دارن', 'کردم', 'کردی', 'کرده', 'رفتم',
  'رفتی', 'رفته', 'گفتم', 'گفتی', 'گفته', 'اومد', 'اومدم', 'اومدی', 'اومده', 'میدونم', 'میدونی',
  'دونم', 'دونی', 'چیکار', 'چطوری', 'توی', 'همون', 'یکم', 'مرسی', 'خوام', 'میخوام'
];
// Real non-plural ها-ending stems only: every other *ها token is a mechanical plural.
const KHZANEH_HA_STEMS = ['رها', 'بها', 'تنها', 'آنها', 'انتها'];
// Junk/proper/archaic tokens explicitly purged from the «خزانه» layer.
const KHZANEH_PURGED_WORDS = [
  'باهنر', 'جاهل', 'چید', 'گیر', 'تاک', 'بزم', 'کمپ', 'بیم', 'بکر', 'اژدها',
  'ترمه', 'بیرق', 'بذله', 'بوران', 'هنرور', 'دادگر', 'بیریا'
];
// List 1A English/Western loanwords purged from every layer (2026-12-31 pure-Persian
// upgrade). List 1B naturalized everyday words (بانک، پارک، مبل، لیوان، سماور...) and
// the standard Persian bird name «قناری» are intentionally NOT in this list.
const KHZANEH_LOANWORDS = [
  'اتاری', 'ارلن', 'استند', 'استیک', 'اسنپ', 'اسپرت', 'اسپری', 'اسکاچ', 'اسکن', 'اسکنر', 'اسکیت', 'انتن', 'انچوی', 'اپدیت', 'اپلود', 'اکانت',
  'اکتیو', 'ایفون', 'ایمیل', 'ایکون', 'بارکد', 'بالون', 'باگت', 'بایت', 'برگر', 'بوتیک', 'تاتو', 'تارت', 'تافی', 'تاکو', 'تایمر', 'ترام',
  'ترموس', 'تست', 'تمپو', 'تونر', 'تونیک', 'تیشرت', 'تیک', 'جوک', 'جین', 'جیپ', 'دارت', 'دانتل', 'دانگل', 'درام', 'دراور', 'دمبل',
  'دوبله', 'دومین', 'دونات', 'دکور', 'رامن', 'راک', 'رزومه', 'رسیور', 'رندر', 'روبیک', 'روتر', 'رژلب', 'ریسک', 'ریلز', 'ریمل', 'رینگ',
  'ریکال', 'زوم', 'زومبا', 'زونکن', 'سایبر', 'سایز', 'سایفر', 'سلفون', 'سنسور', 'سوتین', 'سوشی', 'سونار', 'سویچ', 'سوییچ', 'سکوتر', 'سینک',
  'شارژ', 'شارژر', 'شنیسل', 'شوت', 'شورت', 'فایل', 'فوم', 'فونت', 'فکس', 'لمینت', 'لنز', 'لگو', 'لینک', 'مافین', 'ماوس', 'ماگ',
  'مدرن', 'میکسر', 'نودل', 'نوقا', 'هارد', 'هاست', 'هاکی', 'هدست', 'هود', 'هودی', 'هورن', 'هیتر', 'وافل', 'وایبر', 'وبلاگ', 'وبکم',
  'وتو', 'ویدیو', 'ویزا', 'ویفر', 'وینچ', 'پارتی', 'پارکت', 'پاستا', 'پاستل', 'پالت', 'پاپ', 'پرتره', 'پرنسس', 'پرینت', 'پلیور', 'پنل',
  'پنکیک', 'پورت', 'پونز', 'پکیج', 'پیتزا', 'پیکسل', 'چاکلت', 'چکاپ', 'چیپس', 'ژتون', 'ژیلت', 'کاتر', 'کاور', 'کرپ', 'کلیپ', 'کلیک',
  'کمپوت', 'کمیک', 'کوکتل', 'کوکی', 'کپشن', 'کچاپ', 'کیوسک', 'گلف'
];
const KHZANEH_SAFETY_SET = new Set(KHZANEH_SAFETY_WORDS.map(normalize));
const KHZANEH_UNSAFE_ROOT_LIST = KHZANEH_UNSAFE_ROOTS.map(normalize);
const KHZANEH_PROPER_SET = new Set(KHZANEH_PROPER_NAMES.map(normalize));
const KHZANEH_SLANG_SET = new Set(KHZANEH_SLANG.map(normalize));
const KHZANEH_HA_STEM_SET = new Set(KHZANEH_HA_STEMS.map(normalize));
const KHZANEH_PURGED_SET = new Set(KHZANEH_PURGED_WORDS.map(normalize));
const KHZANEH_LOANWORD_SET = new Set(KHZANEH_LOANWORDS.map(normalize));

// Zero-verb rule (2026-12-31 cleanup): the «خزانه» layer is nouns, adjectives,
// adverbs and numbers ONLY. Every verb form — simple-past stems (رفت، آمد، گفت،
// کرد), present stems (خور، پوش، شکن), infinitives (دیدن، رفتن، کندن) and past
// participles (نوشته، دیده، ساخته، خورده) — is rejected by isCleanKhzanehWord,
// so a verb added to words-khzaneh-clean.txt fails the build instead of ever
// entering KHZANEH_EXTENDED_SET.
const KHZANEH_VERBS = [
  // Simple-past (3rd singular) forms and present stems
  'رفت', 'آمد', 'داد', 'کرد', 'دید', 'بود', 'گفت', 'خورد', 'ماند', 'نشست', 'خرید', 'ساخت',
  'نوشت', 'شنید', 'گشت', 'داشت', 'گرفت', 'خواست', 'بست', 'پرید', 'دوید', 'پخت', 'خواند', 'ریخت',
  'کشید', 'گذشت', 'یافت', 'شناخت', 'دانست', 'فروخت', 'آورد', 'شکست', 'سوخت', 'افتاد', 'دوخت', 'برید',
  'راند', 'برد', 'باخت', 'تاخت', 'فهمید', 'پرسید', 'بخشید', 'ترسید', 'پاشید', 'بوسید', 'خندید', 'پوشید',
  'رقصید', 'ترکید', 'چرخید', 'پیچید', 'لرزید', 'آفرید', 'کوبید', 'بارید', 'تابید', 'ورزید', 'وزید', 'دمید',
  'خزید', 'شمرد', 'رساند', 'نشاند', 'کشاند', 'گذارد', 'نواخت', 'شکافت', 'گریخت', 'چسبید',
  'پوش', 'خور', 'جست', 'شکن', 'باف', 'سوز', 'رست', 'نویس', 'سنج', 'بردار', 'خوان', 'ایست', 'خیز', 'غلت',
  'باید', 'نیست',
  // Infinitives
  'رفتن', 'آمدن', 'دادن', 'کردن', 'دیدن', 'بودن', 'گفتن', 'خوردن', 'بردن', 'ماندن', 'نشستن', 'خریدن',
  'ساختن', 'نوشتن', 'شنیدن', 'بستن', 'پختن', 'ریختن', 'کشیدن', 'گذشتن', 'یافتن', 'آوردن', 'شکستن', 'سوختن',
  'باختن', 'دویدن', 'پریدن', 'رسیدن', 'کاشتن', 'چیدن', 'شستن', 'دوختن', 'بریدن', 'بافتن', 'گشتن', 'داشتن',
  'گرفتن', 'شمردن', 'شکفتن', 'فشردن', 'دمیدن', 'کاستن', 'کندن', 'خزیدن', 'جستن', 'رستن', 'نمودن', 'زیستن',
  'ربودن', 'سرودن', 'جویدن', 'گزیدن', 'چکیدن', 'مکیدن', 'چشیدن', 'وزیدن', 'جهیدن', 'چریدن', 'تاختن', 'تنیدن',
  // Past participles (incl. negative participles)
  'دیده', 'آمده', 'گرفته', 'خورده', 'نوشته', 'آورده', 'ندیده', 'کشیده', 'نگفته', 'ریخته', 'شنیده', 'خریده',
  'زده', 'برده', 'زاده', 'گشته', 'شسته', 'چیده', 'رسته', 'داشته', 'ساخته', 'نشسته', 'مانده', 'باخته',
  'رانده', 'نموده', 'خزیده', 'کاسته', 'دویده', 'سروده', 'جویده', 'یافته', 'گشوده', 'چکیده', 'دوخته', 'بسنده',
  'خجسته', 'ستوده', 'گشاده', 'کاشته', 'پریده', 'آکنده', 'دمیده', 'چشیده', 'وزیده', 'نپخته', 'وارده', 'شیفته',
  'نهاده', 'زیسته'
];
// Non-verb words that merely end like a verb form: دن/تن nouns & adjectives
// (معادن، متمدن), ده/ته nouns/adverbs/numbers (وعده، البته، یازده، پدیده...)
// and ید nouns/adjectives/adverbs (تولید، شاید، پدید، تمجید، امید).
const KHZANEH_VERB_EXCEPTIONS = [
  'معادن', 'متمدن',
  'وعده', 'البته', 'یازده', 'سیزده', 'هفده', 'هجده', 'نوزده', 'آهسته', 'شعبده', 'پدیده', 'رده', 'قصیده',
  'تولید', 'شاید', 'پدید', 'تمجید', 'امید'
];
const KHZANEH_VERB_SET = new Set(KHZANEH_VERBS.map(normalize));
const KHZANEH_VERB_EXCEPTION_SET = new Set(KHZANEH_VERB_EXCEPTIONS.map(normalize));

function isKhzanehVerb(key) {
  if (KHZANEH_VERB_EXCEPTION_SET.has(key)) return false;
  if (KHZANEH_VERB_SET.has(key)) return true;
  if (/(دن|تن)$/.test(key)) return true; // infinitive: رفتن، دیدن، کندن، خوردن...
  if (/(ده|ته)$/.test(key)) return true; // past participle: نوشته، دیده، ساخته...
  if (/ید$/.test(key)) return true; // simple-past -ید verbs: خندید، رقصید، ترکید...
  return false;
}

function isCleanKhzanehWord(word) {
  const key = normalize(word);
  if (!/^[ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی]+$/.test(key)) return false;
  if (!lengths.includes(key.length)) return false;
  if (key.endsWith('ها') && !KHZANEH_HA_STEM_SET.has(key)) return false;
  if (KHZANEH_PURGED_SET.has(key)) return false;
  if (KHZANEH_LOANWORD_SET.has(key)) return false;
  if (isKhzanehVerb(key)) return false;
  if (KHZANEH_SAFETY_SET.has(key)) return false;
  if (KHZANEH_PROPER_SET.has(key)) return false;
  if (KHZANEH_SLANG_SET.has(key)) return false;
  if (KHZANEH_UNSAFE_ROOT_LIST.some(root => key.indexOf(root) !== -1)) return false;
  return true;
}

// ── Legacy Core junk blocked ONLY from player-slide bonus recognition ───────
// These words stay byte-identical inside Core DICT_SET (so 200/200 campaign
// boards never drift), but player-slide bonus scoring rejects them. Never
// consulted by buildLevelBoard, targets or Daily.
const BONUS_DENY_WORDS = [
  // Geographic proper names (non-target)
  'تهران', 'ایران', 'شیراز', 'مشهد', 'تبریز', 'اهواز', 'کرمان', 'یزد', 'رشت', 'همدان',
  'زنجان', 'قزوین', 'سنندج', 'گرگان', 'گیلان', 'یاسوج', 'ایلام', 'بوشهر', 'سمنان', 'کرج',
  'کاشان', 'دزفول', 'ساوه', 'بابل', 'آمل', 'رامسر', 'چالوس', 'ساری', 'انزلی', 'مراغه',
  'بوکان', 'سقز', 'خاش', 'طبس', 'قشم', 'نکا', 'اهر', 'تفت', 'املش', 'جلفا',
  'سهند', 'بزمان', 'توچال', 'تفتان',
  // Colloquial / slang (non-target)
  'خونه', 'نون', 'چایی', 'خانوم', 'داداش', 'آبجی', 'مامان',
  // Archaic / obscure non-target junk
  'خزف', 'ذیل', 'شغف', 'ضیا', 'علو', 'غنم', 'نمط', 'ابوا', 'احاله', 'ادخال',
  'افگار', 'امهات', 'اصوات', 'تبعات', 'تقاعد', 'شیاف', 'صخری', 'طیفی', 'فربه', 'دوبه',
  'دوسو', 'تنب', 'ثلث', 'مصب', 'نغز', 'نفی'
];

function main() {
  const check = process.argv.includes('--check');
  const code = fs.readFileSync(FILE, 'utf8');
  const current = load(code);
  const rejects = read('quality-rejects.txt');
  const blockText = fs.readFileSync(path.join(DIR, 'blocklist.txt'), 'utf8');
  const existingBlocked = new Set(tokens(blockText).map(normalize));
  const missingRejects = rejects.filter(word => !existingBlocked.has(normalize(word)));
  const reconciled = missingRejects.length
    ? blockText.trimEnd() + '\n\n# Modern-player quality exclusions\n' + missingRejects.join(' ') + '\n'
    : blockText;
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
  // The KHZANEH source is a separate bonus-only allowlist; never treat it as a
  // core words-*.txt source file (that would change Core DICT_SET).
  const sourceFiles = fs.readdirSync(DIR)
    .filter(name => /^words-.*\.txt$/.test(name) && name !== KHZ_SOURCE).sort();
  const rawBank = sourceFiles.flatMap(read).concat(bonusOnly, additions.flatMap(item => item.words));
  // Tiers rank real everyday familiarity (see targets-reviewed.txt), never letter rarity:
  // Tier 1 intentionally includes everyday words with ع ح ص ط ق غ (عسل، قاشق، اتاق، صابون...).
  for (const len of lengths) {
    tiers[len] = { 1: [], 2: [], 3: [] };
    const tierIndex = new Map();
    // Explicit additions may promote an already-tiered word to a different tier
    // (e.g. Chapter 1 family words کاج/شاه/زنگ moved into Tier 1). Existing tier
    // order is otherwise untouched so unrelated boards stay stable.
    const add = (tier, word, allowPromote) => {
      const key = normalize(word);
      if (key.length !== len || !valid(word) || moveKeys.has(key)) return;
      const prev = tierIndex.get(key);
      if (prev != null) {
        if (!allowPromote || prev === tier) return;
        const arr = tiers[len][prev];
        const at = arr.findIndex(item => normalize(item) === key);
        if (at !== -1) arr.splice(at, 1);
        tierIndex.set(key, tier);
        tiers[len][tier].push(word);
        return;
      }
      tierIndex.set(key, tier);
      tiers[len][tier].push(word);
    };
    for (const tier of [1, 2, 3]) (current.TARGET_TIERS[len][tier] || []).forEach(word => add(tier, word, false));
    for (const item of additions) item.words.forEach(word => add(item.tier, word, true));
    targets[len] = [1, 2, 3].flatMap(tier => tiers[len][tier]);
    const targetKeys = new Set(targets[len].map(normalize));
    banks[len] = unique(rawBank.filter(word => normalize(word).length === len))
      .filter(word => !targetKeys.has(normalize(word)))
      .sort((a, b) => normalize(a) < normalize(b) ? -1 : normalize(a) > normalize(b) ? 1 : 0);
  }

  // ── Strictly vetted «خزانه» bonus-only layer ──────────────────────────────
  const coreKeys = new Set();
  for (const len of lengths) {
    targets[len].forEach(word => coreKeys.add(normalize(word)));
    banks[len].forEach(word => coreKeys.add(normalize(word)));
  }
  const khzSource = read(KHZ_SOURCE);
  const khzBanks = { 3: [], 4: [], 5: [] };
  const khzSeen = new Set();
  const khzRejected = [];
  for (const word of khzSource) {
    const key = normalize(word);
    if (!isCleanKhzanehWord(word)) { khzRejected.push(word); continue; }
    if (khzSeen.has(key)) continue;
    khzSeen.add(key);
    if (coreKeys.has(key)) continue; // additive only: never duplicate Core DICT_SET
    khzBanks[key.length].push(word);
  }
  if (khzRejected.length) {
    throw new Error('KHZANEH source contains excluded words: ' + khzRejected.join(' '));
  }
  for (const len of lengths) {
    khzBanks[len].sort((a, b) => normalize(a) < normalize(b) ? -1 : normalize(a) > normalize(b) ? 1 : 0);
  }

  let next = code;
  for (const len of lengths) next = next.replace(new RegExp(`  var TARGET_${len} = \\[.*?\\n  \\];`, 's'), format('TARGET_' + len, targets[len]));
  const block = [START, '  // Generated from manually reviewed tools/wordbank sources.',
    ...lengths.map(len => format('BANK_' + len, banks[len])), END].join('\n');
  const start = next.indexOf(START), end = next.indexOf(END);
  if (start < 0 || end < start) throw new Error('Missing BONUS_BANK markers');
  next = next.slice(0, start) + block + next.slice(end + END.length);

  const khzBlock = [KHZ_START,
    '  // Bonus-only «خزانه» layer: strictly vetted standard Persian.',
    '  // Consulted ONLY for real player-slide bonus scoring; never targets, Core DICT_SET or Daily.',
    ...lengths.map(len => format('KHZANEH_BONUS_' + len, khzBanks[len])), KHZ_END].join('\n');
  const khzStart = next.indexOf(KHZ_START), khzEnd = next.indexOf(KHZ_END);
  if (khzStart >= 0 && khzEnd >= khzStart) {
    next = next.slice(0, khzStart) + khzBlock + next.slice(khzEnd + KHZ_END.length);
  } else {
    const bonusEnd = next.indexOf(END);
    if (bonusEnd < 0) throw new Error('Missing BONUS_BANK_END for KHZANEH insertion');
    next = next.slice(0, bonusEnd + END.length) + '\n\n' + khzBlock + next.slice(bonusEnd + END.length);
  }

  const tierBlock = '  var TARGET_TIERS = {\n' + lengths.map(len =>
    `    ${len}: { ` + [1, 2, 3].map(tier => `${tier}: ${JSON.stringify(tiers[len][tier])}`).join(', ') + ' }'
  ).join(',\n') + '\n  };';
  next = next.replace(/  var TARGET_TIERS = \{.*?\n  \};/s, tierBlock);
  next = next.replace('روزمره‌ی جایزه (جمع‌های «ها»، عددها، رنگ‌ها، صفت‌ها،', 'روزمره‌ی جایزه (اسم‌های آشنا، رنگ‌ها، صفت‌ها،')
    .replace('فعل‌های ساده و اسم‌های آشنا) برای پر کردن قلک.', 'بدون فعل و جمع‌های مکانیکی) برای پر کردن قلک.');

  const khzSection = [
    '  // لایه‌ی جایزه‌ی «خزانه»: فقط برای تشخیص واژه‌های جایزه روی لغزش واقعی بازیکن؛',
    '  // هرگز به TARGET_WORDS، BONUS_WORDS، DICT_SET یا چالش شبانه اضافه نمی‌شود.',
    '  var KHZANEH_EXTENDED_WORDS = mergeWordLists(KHZANEH_BONUS_3, KHZANEH_BONUS_4, KHZANEH_BONUS_5);',
    '  var KHZANEH_EXTENDED_SET = new Set(KHZANEH_EXTENDED_WORDS.map(bankKey));',
    ''
  ].join('\n');
  if (!next.includes('var KHZANEH_EXTENDED_WORDS')) {
    next = next.replace('  global.TARGET_WORDS = TARGET_WORDS;', khzSection + '  global.TARGET_WORDS = TARGET_WORDS;');
  }
  const khzExports = [
    '  global.KHZANEH_BONUS_3 = KHZANEH_BONUS_3;',
    '  global.KHZANEH_BONUS_4 = KHZANEH_BONUS_4;',
    '  global.KHZANEH_BONUS_5 = KHZANEH_BONUS_5;',
    '  global.KHZANEH_EXTENDED_WORDS = KHZANEH_EXTENDED_WORDS;',
    '  global.KHZANEH_EXTENDED_SET = KHZANEH_EXTENDED_SET;',
    '  global.KHZANEH_BANK_SIZE = KHZANEH_EXTENDED_WORDS.length;',
    ''
  ].join('\n');
  if (!next.includes('global.KHZANEH_EXTENDED_SET')) {
    next = next.replace('  global.WORD_BANK_SIZE = BONUS_WORDS[3].length + BONUS_WORDS[4].length + BONUS_WORDS[5].length;',
      '  global.WORD_BANK_SIZE = BONUS_WORDS[3].length + BONUS_WORDS[4].length + BONUS_WORDS[5].length;\n' + khzExports);
  }

  // ── BONUS_DENY_SET: legacy Core junk rejected ONLY in player-slide bonus scoring
  const denyRaw = BONUS_DENY_WORDS.filter((word, i, list) =>
    list.findIndex(other => normalize(other) === normalize(word)) === i);
  const denySet = new Set(denyRaw.map(normalize));
  const denyBlock = [DENY_START,
    '  // واژه‌های زائد/قدیمیِ هسته که فقط در تشخیص جایزه‌ی لغزش بازیکن رد می‌شوند؛',
    '  // هرگز در ساخت تخته، هدف‌ها، DICT_SET یا چالش شبانه اثری ندارند.',
    format('BONUS_DENY_WORDS', denyRaw),
    '  var BONUS_DENY_SET = new Set(BONUS_DENY_WORDS.map(bankKey));',
    DENY_END].join('\n');
  const denyStart = next.indexOf(DENY_START), denyEnd = next.indexOf(DENY_END);
  if (denyStart >= 0 && denyEnd >= denyStart) {
    next = next.slice(0, denyStart) + denyBlock + next.slice(denyEnd + DENY_END.length);
  } else {
    const khzSetLine = '  var KHZANEH_EXTENDED_SET = new Set(KHZANEH_EXTENDED_WORDS.map(bankKey));';
    if (!next.includes(khzSetLine)) throw new Error('Missing KHZANEH_EXTENDED_SET anchor for BONUS_DENY insertion');
    next = next.replace(khzSetLine, khzSetLine + '\n\n' + denyBlock);
  }
  const denyExports = [
    '  global.BONUS_DENY_WORDS = BONUS_DENY_WORDS;',
    '  global.BONUS_DENY_SET = BONUS_DENY_SET;',
    ''
  ].join('\n');
  if (!next.includes('global.BONUS_DENY_SET')) {
    next = next.replace('  global.KHZANEH_BANK_SIZE = KHZANEH_EXTENDED_WORDS.length;',
      '  global.KHZANEH_BANK_SIZE = KHZANEH_EXTENDED_WORDS.length;\n' + denyExports);
  }

  const result = load(next);
  for (const match of next.matchAll(/var (TARGET_[345]|EXTRA_[345]|BANK_[345]|KHZANEH_BONUS_[345]) = (\[[\s\S]*?\n  \]);/g)) {
    const list = vm.runInNewContext(match[2]);
    const isKhz = match[1].startsWith('KHZANEH_');
    const ok = word => (isKhz ? isCleanKhzanehWord(word) : valid(word)) && normalize(word).length === Number(match[1].slice(-1));
    if (list.some(word => !ok(word))) throw new Error('Invalid raw array: ' + match[1]);
  }
  for (const len of lengths) {
    for (const list of [result.TARGET_WORDS[len], result.BONUS_WORDS[len], ...Object.values(result.TARGET_TIERS[len])]) {
      if (list.some(word => !valid(word) || normalize(word).length !== len)) throw new Error('Invalid exported pool');
      if (new Set(list.map(normalize)).size !== list.length) throw new Error('Duplicate exported pool');
    }
    if (khzBanks[len].some(word => !isCleanKhzanehWord(word) || normalize(word).length !== len)) {
      throw new Error('Invalid KHZANEH pool');
    }
  }
  const khzSet = result.KHZANEH_EXTENDED_SET;
  if (!khzSet || typeof khzSet.has !== 'function' || typeof khzSet.size !== 'number') throw new Error('KHZANEH_EXTENDED_SET must be a Set');
  if (khzSet.size !== result.KHZANEH_EXTENDED_WORDS.length) throw new Error('KHZANEH_EXTENDED_SET size mismatch');
  const coreAfter = new Set([3, 4, 5].flatMap(len => result.BONUS_WORDS[len].map(normalize)));
  for (const key of khzSet) {
    if (coreAfter.has(key)) throw new Error('KHZANEH word leaked into Core DICT_SET: ' + key);
    if (!isCleanKhzanehWord(key)) throw new Error('Excluded word leaked into KHZANEH_EXTENDED_SET: ' + key);
  }
  const targetAfter = new Set([3, 4, 5].flatMap(len => result.TARGET_WORDS[len].map(normalize)));
  for (const word of denyRaw) {
    const key = normalize(word);
    if (!/^[ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی]+$/.test(key) || !lengths.includes(key.length)) {
      throw new Error('Invalid BONUS_DENY word: ' + word);
    }
    if (!coreAfter.has(key)) throw new Error('BONUS_DENY word is not a legacy Core entry: ' + key);
    if (targetAfter.has(key)) throw new Error('BONUS_DENY word must never be a target: ' + key);
  }
  const denyAfter = result.BONUS_DENY_SET;
  if (!denyAfter || typeof denyAfter.has !== 'function' || typeof denyAfter.size !== 'number') throw new Error('BONUS_DENY_SET must be a Set');
  if (denyAfter.size !== denySet.size) throw new Error('BONUS_DENY_SET size mismatch');
  for (const key of denySet) {
    if (!denyAfter.has(key)) throw new Error('BONUS_DENY_SET missing: ' + key);
    if (khzSet.has(key)) throw new Error('BONUS_DENY word leaked into KHZANEH_EXTENDED_SET: ' + key);
  }
  for (const len of lengths) {
    console.log(`Length ${len}: TARGET=${targets[len].length}, BONUS-exclusive=${banks[len].length}, BONUS-inclusive=${result.BONUS_WORDS[len].length}, tiers=${Object.values(tiers[len]).map(list => list.length).join('/')}, KHZANEH=${khzBanks[len].length}`);
  }
  console.log(`DICT=${result.WORD_BANK_SIZE}; BONUS-exclusive=${lengths.reduce((n, len) => n + banks[len].length, 0)}; KHZANEH=${khzSet.size}; BONUS_DENIED=${denyAfter.size}; TOTAL-RECOGNIZED=${result.WORD_BANK_SIZE + khzSet.size}`);

  if (check) {
    const mismatches = [];
    for (const len of lengths) {
      if (JSON.stringify(current.TARGET_WORDS[len]) !== JSON.stringify(result.TARGET_WORDS[len])) mismatches.push('TARGET_' + len);
      if (JSON.stringify(current.BONUS_WORDS[len]) !== JSON.stringify(result.BONUS_WORDS[len])) mismatches.push('BONUS_' + len);
      if (JSON.stringify(current.TARGET_TIERS[len]) !== JSON.stringify(result.TARGET_TIERS[len])) mismatches.push('TARGET_TIERS_' + len);
      if (JSON.stringify(current['KHZANEH_BONUS_' + len]) !== JSON.stringify(khzBanks[len])) mismatches.push('KHZANEH_BONUS_' + len);
    }
    if (current.WORD_BANK_SIZE !== result.WORD_BANK_SIZE) mismatches.push('WORD_BANK_SIZE');
    if (!current.KHZANEH_EXTENDED_SET || current.KHZANEH_EXTENDED_SET.size !== khzSet.size ||
        Array.from(current.KHZANEH_EXTENDED_SET).sort().join('|') !== Array.from(khzSet).sort().join('|')) {
      mismatches.push('KHZANEH_EXTENDED_SET');
    }
    if (JSON.stringify(current.BONUS_DENY_WORDS) !== JSON.stringify(denyRaw)) mismatches.push('BONUS_DENY_WORDS');
    if (!current.BONUS_DENY_SET || current.BONUS_DENY_SET.size !== denyAfter.size ||
        Array.from(current.BONUS_DENY_SET).sort().join('|') !== Array.from(denyAfter).sort().join('|')) {
      mismatches.push('BONUS_DENY_SET');
    }
    if (mismatches.length) {
      console.error('words.js is out of date with tools/wordbank sources: ' + mismatches.join(', '));
      process.exit(1);
    }
    console.log('words.js is up to date (--check clean).');
    return;
  }

  const blocklistPath = path.join(DIR, 'blocklist.txt');
  if (reconciled !== blockText) fs.writeFileSync(blocklistPath, reconciled, 'utf8');
  // Store only accepted, exclusive entries in the original three source files.
  for (const len of lengths) {
    const content = '# Reviewed bonus-exclusive words; generated by build-wordbank.cjs.\n' + banks[len].join(' ') + '\n';
    const filePath = path.join(DIR, `words-${len}.txt`);
    if (fs.readFileSync(filePath, 'utf8') !== content) fs.writeFileSync(filePath, content, 'utf8');
  }
  if (next !== code) fs.writeFileSync(FILE, next, 'utf8');
}
main();
