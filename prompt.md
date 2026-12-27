**STRICT SILENT-TESTING & AUDIO SAFETY RULE (READ FIRST!):**
- **DO NOT touch `js/audio.js` or change any sound effects, audio hooks, or default mute/volume settings in the actual game code!**
- Whenever running Chrome / headless Chrome for visual verification, you **MUST** pass `--mute-audio` and stub/remove `AudioContext` strictly inside temporary gitignored scripts under `tools/_verify/` so **100% ZERO audio ever plays**.

---

**LEVEL 1 TUTORIAL VISUAL & WORD POLISH: REPLACE `موز`/`فیل` WITH `سکه`/`گنج` + NATURAL 3D POINTER HAND + ZERO-OVERLAP VISUAL FIXES**

Polish the Level 1 interactive 2-step tutorial based on live screenshot review (`tools/_verify/`):

**FIRST INSPECT:**
- Read the Level 1 handcrafted board & tutorial files (`js/state.js`, `js/board-engine.js`, `js/ui-input.js`, `js/renderer.js`, `css/game.css`, `index.html`, and `tests/board-scan.test.cjs`).

---

### 1. Replace Tutorial Words: `موز` + `فیل` → `سکه` + `گنج`
- Update the Level 1 handcrafted `2×3` board to use **`سکه`** (Word 1 — vertical column slide) and **`گنج`** (Word 2 — horizontal row slide):
  - **Targets:** `['سکه', 'گنج']` (confirm both exist in `words.js`!).
  - **Turn-1 Board (RTL: `C0`=visual right, `C1`=middle, `C2`=visual left):**
    - **Row 0 (top, visual right → left):** `س`, `ک`, `گ`  *(reads `سکگ` — 0 matches!)*
    - **Row 1 (bottom, visual right → left):** `ن`, `ج`, `ه`  *(reads `نجه` — 0 matches!)*
  - **Step 1 (Vertical slide on `C2`, up OR down):**
    - `ه` moves to Row 0 (`س ک ه` → **`سکه`** solves!), `گ` moves to Row 1 (`ن ج گ` — 0 matches!).
  - **Deterministic Clean Refill on Row 0:**
    - Row 1 stays 100% intact as `ن ج گ`; Row 0 refills with 3 quiet everyday letters (e.g., `ب`, `د`, `م` — verify **0 horizontal or vertical dictionary matches** on the resulting `2×3` board and no confusing duplicates of `گ/ن/ج`!).
  - **Step 2 (Horizontal slide LEFT on Row 1):**
    - Verify programmatically that sliding Row 1 left transforms `C0=ن, C1=ج, C2=گ` into `C0=گ, C1=ن, C2=ج` = **`گنج`**!
- **Warm, Natural Colloquial Coach Pill Copy (keeping target word highlighted in gold!):**
  - Step 1: **`ستون چپ رو بالا بکش تا «سکه» ساخته شه!`**
  - Step 2: **`حالا ردیف پایین رو به چپ بکش تا «گنج» ساخته شه!`**

---

### 2. Upgrade the Animated Pointer Hand (Natural, Pro Mobile-Game Style — ZERO Overlap!)
Replace the current flat white cartoon hand + cyan wristband (which clashes with the royal Persian art style and overlaps the ornamental divider bar below the board):
- **Natural Illustrated 3D-Shaded Hand SVG:**
  - Design a sleek, clean, natural-looking **tilted pointing hand** (~18–22° natural ergonomic angle, warm soft-shaded skin tone with subtle highlight & soft dark drop shadow, clean tapered wrist — **NO thick black cartoon outlines and NO flat cyan cuff!**) matching top mobile puzzle games (Royal Match / Gardenscapes style).
  - Add a subtle realistic **touch-press micro-animation** (gently dips/scales down slightly with a soft golden touch-ripple ring at the fingertip at the start of the slide, glides smoothly along the slide path, then lifts/fades out cleanly before looping!).
- **STRICT ZERO-OVERLAP BOUNDARY:**
  - Anchor the hand's fingertip cleanly near the lower-center/edge of the active tile (NOT hanging far below the board!) and enforce bounding bounds so the hand SVG **NEVER touches or overlaps the ornamental divider bar** underneath the board (minimum ≥ 4px clearance above the divider on `320×568`, `360×640`, `390×844`, and `412×915`!).

---

### 3. Fix the Arrow Trail, Inactive Tile Dimming & Active Row/Column Spotlight
1. **Clean, Unobstructed Directional Trail (No Letter Clipping!):**
   - Replace the short stubby orange `< < <` bar (which currently collides with the bottom of the letter `ل` and gets covered by the fingertip).
   - Render a sleek, translucent **golden light-trail + crisp animated chevron wave** that glides along the active slide axis with smart positioning (running cleanly along the track gap/edge or subtly beneath the tile surface behind the letter glyph so it **NEVER overlaps or clips any Persian letter glyph** and stays clearly visible ahead of the moving fingertip!).
2. **Sleek Warm Dimming Instead of Muddy Grey:**
   - Replace the flat opaque-looking grey wash over inactive tiles (`Row 0` during Step 2, `C0/C1` during Step 1) with a **refined warm dark-amber/sepia dim** (e.g., subtle `brightness(0.72) saturate(0.78)` or a warm low-opacity vignette tint) so inactive tiles stay crisp, royal, and legible while the active slide line clearly pops!
3. **Luxurious Golden Spotlight Halo:**
   - Upgrade the thin wireframe double-line highlight around the active column/row into a **soft, glowing metallic-gold halo frame** with a gentle breathing glow that matches the royal HUD and victory modal aesthetic.

---

### 4. Verification & Zero-Regression Checks (100% SILENT!)
1. **Headless Chrome Visual Proof (`--mute-audio` + stubbed `AudioContext` under `tools/_verify/`):**
   - Test across **`320×568`, `360×640`, `390×844`, `412×915`**:
     - Verify Step 1 (`سکه`) and Step 2 (`گنج`) end-to-end with real pointer drags, wrong-move bounce lock, clean refill, and victory trigger.
     - **Programmatically assert ZERO overlap** between the animated hand SVG and the bottom ornamental divider bar (≥4px clearance across all keyframes/positions!), AND zero overlap with top word slots or coach pill.
     - Capture fresh crisp screenshots under `tools/_verify/` (`tutorial-v2-step1-390x844.png`, `tutorial-v2-step2-390x844.png`, `tutorial-v2-step2-320x568.png`) so we can inspect the upgraded hand, trail, dimming, and `سکه`/`گنج` flow.
2. **Unit Tests & Safety:**
   - Update Level 1 tutorial unit tests in `tests/board-scan.test.cjs` for `سکه` + `گنج`.
   - Confirm **`js/audio.js` is untouched**, **Daily Challenge** is 100% unchanged, and **all other screens** have 0 pixel regression.
   - Run `node --test tests/board-scan.test.cjs tests/economy.test.cjs` — **ALL tests MUST pass 100%**! Report `git diff --stat` and updated screenshot paths.