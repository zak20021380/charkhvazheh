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
    const code = fs.readFileSync(path.join(ROOT, src), 'utf8');
    (path.basename(src) === 'words.js' ? words : game).push(code);
  }

  return { words: words.join('\n'), script: game.join('\n') };
}

const { words, script } = collect();

module.exports = { html, words, script, ROOT };
