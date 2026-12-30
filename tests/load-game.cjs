// Shared test loader: resolves the page's ordered classic <script> tags into
// plain source strings, the same way the browser executes them. No browser and
// no bundler involved — `index.html` stays the single source of truth.
//
// The page loads `words.js` first and then the split game modules under `js/`
// (state → audio → board-engine → renderer → economy → ui-input). Both are
// returned separately so callers can run the dictionary before the engine.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// The author-editable riddle template is collected from index.html in order,
// right before js/daily-leaderboard.js, so the test sandbox sees it too.
if (!/<script\b[^>]*\bsrc\s*=\s*["']js\/daily-riddles\.js["']/.test(html)) {
  throw new Error('index.html must load js/daily-riddles.js before js/daily-leaderboard.js');
}

// Milestone «دانستنی تاریخی» data bank must load before ui-input.js consumes it.
const hfIdx = html.indexOf('src="js/historical-facts.js"');
const uiIdx = html.indexOf('src="js/ui-input.js"');
if (hfIdx === -1 || uiIdx === -1 || hfIdx > uiIdx) {
  throw new Error('index.html must load js/historical-facts.js before js/ui-input.js');
}

function collect() {
  const words = [];
  const game = [];

  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const srcMatch = match[1].match(/\bsrc\s*=\s*["']([^"']+)["']/);
    if (!srcMatch) {
      game.push(match[2]);
      continue;
    }
    const src = srcMatch[1];
    if (/^(?:[a-z]+:)?\/\//i.test(src)) continue; // CDN scripts are browser-only
    const cleanSrc = src.split(/[?#]/)[0];
    const code = fs.readFileSync(path.join(ROOT, cleanSrc), 'utf8');
    (path.basename(cleanSrc) === 'words.js' ? words : game).push(code);
  }

  return { words: words.join('\n'), script: game.join('\n') };
}

const { words, script } = collect();

module.exports = { html, words, script, ROOT };
