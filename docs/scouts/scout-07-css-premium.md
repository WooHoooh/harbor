# Scout 07: CSS, layout, motion and PWA polish audit

Area: `public/styles.css`, `public/mobile.css`, `public/tree.css`, `public/upgrade.css`, `public/index.html`, plus `public/app.js` markup only (and `manifest.webmanifest` / `sw.js` for 3.10).

I did not modify any app file. I only wrote this report and appended to `data/swarm-board.md`.

## How this was verified

- **Live app:** `http://127.0.0.1:5573` (server pid 36240, started 22:28:29).
- **Engine:** headless Chromium `Chrome/159.0.8154.6` from `%LOCALAPPDATA%\ms-playwright\chromium-1255`, driven over the DevTools protocol with plain Node 26 (built-in `WebSocket`; no packages installed). I did not restart or kill anything except my own headless Chrome.
- **Measurement:** layout boxes and `getComputedStyle` values at 1440x900, 900x900 and 390x844; screenshots; DOM dumps per route.
- **Revision drift (important):** other agents rewrote `public/*` while I audited (app.js 2926 → 3378 lines, `upgrade.css` appeared, `tree.css` changed twice). **Every finding below was re-confirmed against these exact revisions:**

```
styles.css   60353B  sha256:0B1A9FCD78358D5E  22:46:10
mobile.css   27194B  sha256:1ACA0EAD84EE603B  22:11:29
upgrade.css  24871B  sha256:783206A3B942CB37  22:49:37
tree.css     23801B  sha256:E2879E9004FE57B8  22:50:38
index.html    9245B  sha256:7A2E64302F53EC8A  22:46:35
app.js      152779B  sha256:5D14E8F19D442B71  22:49:37
```

Line numbers refer to these revisions. Re-check anything that has moved.

---

## 1. Severity table

| # | Sev | Title | Where |
|---|---|---|---|
| 2.1 | **High** | All of light theme renders dark: a second `:root,[data-theme=dark]` token block wins the cascade | styles.css:1389-1398 |
| 2.2 | **High** | Token-breakdown bars have no colour ramp: `!important` styles a class app.js never emits (`.token-segment` vs `.token-seg`) | styles.css:1446-1451 |
| 2.3 | Med-High | Topbar blur + page glow gradients (spec says no blur/glow/gradients); most expensive paint on mobile | upgrade.css:10-33 |
| 2.4 | Med | Sticky 100dvh sidebar makes the whole document the scroller; two independent sticky contexts | styles.css:155-165, 281-292 |
| 2.5 | Med | Three overlapping breakpoint systems; at ~900px the hamburger shows but is disabled | styles.css:1245-1373 + 1521-1542, mobile.css:173-1166 |
| 2.6 | Med | Icons are px-locked and re-patched per breakpoint instead of tracking text size | styles.css:136-144 |
| 2.7 | Med | Focus: inputs ring on mouse, chat inputs use a third ring style, chip ring is low-contrast | styles.css:948, 1220; upgrade.css:389, 581 |
| 2.8 | Med | Uppercase 9.5px micro-labels (an explicitly rejected style) + 146 sub-12px nodes in Usage | upgrade.css:176-182, 309, 481, 521, 552 |
| 2.9 | Med | No single global reduce-motion block: hover motion escapes it; tree's `.htree *` reduce still emits transitionend per element | styles.css:1518 vs 1692-1711, tree.css:1015 |
| 2.10 | Med | Focus/selection loss on the 12 s state poll (JS re-mount; CSS symptom) | app.js `renderAll` → `renderContent` |
| 2.11 | Low | ~60 dead/overridden selectors (full list) | styles.css, mobile.css |
| 3.x | Low-Med | Light-theme logo, stroke widths, hex literals, tab-bar overflow, safe area, PWA cache | section 3 |
| 4.x | Low | Motion opportunities + mobile budget (no current per-second flash bug; see note) | section 4 |

---

## 2. Confirmed bugs

### 2.1 [High] Light theme is unusable

**Symptom.** After switching to Light the page still looks dark but the text nearly disappears.

**Measured** (headless CDP, `#overview`, after Light was clicked; `localStorage.harbor.theme === "light"`):

```
data-theme      = "light"
body background = rgb(8, 8, 8)     <- should be #f3f3f3
body color      = rgb(17, 17, 17)  <- #111111 on #080808
.agent-card bg  = rgb(16, 16, 16)
```

Only the topbar turns light, because it uses `--topbar-bg`, which has no duplicate. Screenshots: `light-overview2.png`, `live-1440-chat.png` (black panels holding near-black text).

**Root cause.** The "Harbor interface pass" block re-declares the **dark** tokens at equal specificity *later* in the cascade:

```
styles.css:1388  /* Harbor interface pass */
styles.css:1389  :root, [data-theme="dark"] {
styles.css:1390    --sans: ...;  --mono: ...;      (both already defined elsewhere)
styles.css:1392    --bg: #080808;
styles.css:1393    --panel: #101010;  ...  --rail: #080808;
styles.css:1398  }
```

`:root` and `[data-theme="light"]` both match `<html>` at specificity (0,1,0), so source order decides. This later dark block always wins for whatever it declares, so `--bg`, `--panel`, `--panel-soft`, `--panel-raised`, `--control` and `--rail` are frozen dark in light mode. `--text` is *not* re-declared there, which is exactly why the text flips to `#111111` while the panels stay black.

**Proof (live page, via CSSOM):**

- Removing only the `--bg` declaration from the second `:root, [data-theme="dark"]` rule (rule index 341) flips the computed `--bg` under `data-theme="light"` from `#080808` to `#f3f3f3`. Restoring it returns `#080808`.
- Rewriting that rule's selector to `[data-theme="dark"]` alone also yields `#f3f3f3`.

**Not the cause (do not "fix" these):**

- `upgrade.css:3-8`: it only sets `--sans`/`--mono`, which no dark block re-declares. An in-page repro of `:root,[data-theme=dark]` followed by `[data-theme=light]` resolves `#f3f3f3` as expected.
- A specificity tie between `:root` and `[data-theme="light"]` is harmless; the same repro proves it.

**Fix:**

1. Delete `styles.css:1389-1398`. Every value there duplicates something else: `--sans/--mono` are in `upgrade.css:3-8`, and the six colours are in the real token block at `styles.css:4-9`.
2. Delete `styles.css:1399` (re-states fonts for light; redundant with 1390) and `styles.css:1401` (re-states `color-scheme: light`, already at `styles.css:41`).
3. Guard against a repeat: one owner for tokens (`tokens.css`, or the top of `styles.css`) and a comment: `/* theme tokens are defined ONCE. Never re-declare --bg/--panel below. */`. Smoke: with `data-theme="light"`, assert `getComputedStyle(body).backgroundColor === "rgb(243, 243, 243)"`.

**Follow-on that must be fixed in the same pass:** once light mode works, provider logos become half-blank tiles.

| Selector | Specificity | Effect under light |
|---|---|---|
| `styles.css:1421` `.provider-logo { background:#171717; color:#f3f3f3 }` | (0,1,0) | **wins** |
| `styles.css:1386` `[data-theme="light"] .provider-logo svg { filter:… }` | (0,2,1) | **dead**: the icon is `<span class="provider-icon">` (CSS mask), not an `svg` |

Result: a near-white masked glyph on a `#171717` chip on a white page. Measured today (dark): `provider-icon color = rgb(243,243,243)`, tile `rgb(23,23,23)`, `filter: none`.

**Fix:** make 1421 token-based (`background: var(--panel-raised); color: var(--text);`) and replace the dead 1386 with `[data-theme="light"] .provider-logo { background: var(--panel-raised); color: var(--text); }`. No `filter` is needed: the mask already paints from `currentColor`.

### 2.2 [High] Token bars have no colour ramp

- app.js emits `class="token-seg seg-<key>"`.
- `styles.css` colours `.token-seg.seg-*` at 723-727, then re-styles `.token-segment` at 1446-1451 (`background: #ededed !important`, `:nth-child(2..5)` greys).
- `.token-segment` is **never emitted** (0 hits in app.js; it is on the dead-selector list).
- The only part of 1446 that matches is `.token-bar { border-radius: 2px }`, while the segments keep 3px (`718`), so the bar corners clash with the segments.

**Effect:** the `!important` ramp can never apply. Segments fall back to 723-727: input `#eee` (`--accent`), output `#c7c7c7` (`--info`), reasoning `#d5d5d5` (`--ok`), cache `#888` (`--cache`). Input and reasoning differ by ~5% luminance, so a 10px bar reads as one grey smear. `nth-child` could never be right anyway: providers emit 3 or 4 segments and the overall bar 4, so DOM position is not the key.

**Measured** (`#overview`): `.token-seg` backgrounds resolve to `rgb(238,238,238), rgb(199,199,199), rgb(213,213,213), rgb(136,136,136)`. The bar is 365x10 in the overview panel and 532x7 in Usage cards.

**Fix:** delete `styles.css:1446-1451`. Apply a deliberate 4-step ramp to `.token-seg.seg-*` (dark: input `#f2f2f2`, output `#c9c9c9`, reasoning `#9a9a9a`, cache `#5c5c5c`; invert for light). Give `.token-bar` and `.token-seg` the same radius. Keep `min-width: 1px` on segments (already at `722`). Add a comment: `/* keys come from createTokenBar(): token-seg seg-<key> */`.

### 2.3 [Med-High] Frosted topbar and page glow (spec violations, mobile cost)

- `upgrade.css:24-32`: `backdrop-filter: blur(14px) saturate(1.1)` over `color-mix(… 86%, transparent)`.
- `upgrade.css:10-22`: two radial "glow" gradients behind `body`.

`harbor-design` bans blur, glow and gradients: "No blur, glow, gradients, drop shadows, gloss, sheen". Blur also forces a backdrop read-back every scroll frame on a page polling at 1 Hz.

**Fix:** delete both blocks. Use `background: var(--topbar-bg); border-bottom: 1px solid var(--line);` and no topbar transitions.

### 2.4 [Med] Sticky 100dvh sidebar and a second sticky context

`.sidebar { position: sticky; top: 0; height: 100dvh }` (155-165) while `.topbar` is *also* sticky inside `.main` (281-292). Measured at 1440: `document.scrollingElement === "html"`, `sidebarTop 0` at `scrollY 700`, so both stick today.

This is fragile:

- A 100dvh sticky aside only works while `html` is the scroller. One `overflow: auto|hidden` on `body` or `.app` (a common "fix" for horizontal overflow; line 84 already sets `overflow-x: hidden`) kills the sticky rail silently.
- The topbar's stickiness depends on `.main` *never* becoming a scroll container. Any future `overflow: auto` on `.main` makes the topbar scroll away.

**Fix (single scroller):**

```css
.app { display: grid; grid-template-columns: 216px minmax(0, 1fr); }
.sidebar { position: fixed; inset: 0 auto 0 0; width: 216px; overflow-y: auto; }
.main { grid-column: 2; }
```

On phones, `.sidebar` must stay `position: sticky; top: 0` (`mobile.css:192-206`).

### 2.5 [Med] Three breakpoint systems; a disabled hamburger at ~900px

`styles.css` carries two full shells (1240-1373: 1200/980/700/560/430, and 1521-1542: another 980/560), and `mobile.css` adds 820/600/430/landscape/coarse on top.

**Measured at 900px** (from the earlier snapshot, whose 981-1366 rules are unchanged): `#navToggle` computes `display: flex` from `styles.css:1264`, but `mobile.css:229` forces `.sidebar .nav-toggle { display: none }`. The result is a hamburger that cannot be clicked, with the nav rendering `900x361` in the *desktop* dropdown layout instead of the 820px tab bar.

**Fix:** keep one shell owner. Delete `styles.css:1245-1373` and its `1521-1542` duplicates (keep the non-shell rules from the interface pass), and keep `mobile.css` for the responsive shell. Also delete the dead `styles.css:1399-1401` (2.1). Smoke-assert at 979 and 981: if the tab bar is active, `getComputedStyle(#navToggle).display === "none"` and `#primaryNav` is not `position: fixed`.

### 2.6 [Med] Icons don't track text size

`styles.css:136-144` fixes `.icon` at `16px`, then each breakpoint re-patches in px (`mobile.css:282-285` nav 18px, `537-546` logos 32px). Measured: `.topbar h1` is 30px at 1440 but 23px at 390, while its icon buttons stay 34px and 44px. A larger text size never moves the icons with the labels.

**Fix:** `:root { font-size: 100% }`, then `.icon { width: 1.14em; height: 1.14em }` (and `1em` inside a 26px `.provider-logo`). Keep px only for fixed tap-target geometry.

### 2.7 [Med] Focus rings are inconsistent

- `.search-input:focus` (948) and `.form-field input:focus` (1220) apply the 2px ring on **mouse** focus too, on top of a `border-color` change (double border).
- `upgrade.css:389` `.chat-search:focus` drops the outline and only changes the border.
- `upgrade.css:581` `.chat-input:focus` invents a third style, `box-shadow: 0 0 0 3px var(--accent-soft)` (8% white: effectively invisible).
- `.chip[aria-pressed="true"]` (966) gets the white ring on an `--accent-soft` fill through the global `:focus-visible` rule; low contrast.

**Fix:** one ring, `:focus-visible` only:

```css
.search-input:focus-visible, .form-field input:focus-visible,
.chat-search:focus-visible, .chat-input:focus-visible {
  outline: 2px solid var(--focus); outline-offset: 2px;
  border-color: var(--line-strong);   /* today they use --info-line, 948 and 1220 */
}
.chip[aria-pressed="true"]:focus-visible { background: var(--panel-raised); }
```

Then delete `styles.css:948/1220` and `upgrade.css:389/581`.

### 2.8 [Med] Typography: rejected uppercase micro-labels, sub-12px text

`grep "text-transform: uppercase" public/*.css` returns exactly **five** hits, all `upgrade.css`, all 9.5px: `176-182` `.agent-last-label`, `309` `.usage-stat-label`, `481` `.chat-msg-head`, `521` `.chat-code[data-lang]::before`, `552` `.chat-side-title`.

Sub-12px text nodes (text-bearing; lettermark tiles excluded), measured at 1440:

| View | Nodes < 12px | Offenders |
|---|---|---|
| #usage | **146** | `usage-summary-label`/`breakdown-*`/`source-*` 10.5, `session-*` 10.5-11, `usage-stat-label` 9.5 |
| #tree | **65** | `htree-node-meta` 11.5, `htree-hint`/`htree-zoom-level`/`htree-root-count` 10.5 |
| #limits | 20 | `limit-provider-meta`/`theos-plan` 10.5-11 |
| #models | 8 | `model-row-id` 11 (mono ids: legitimate) |
| #overview | 2 | `quiet-link` 10.5 |

**Fix:** sentence case with a 12px floor.

```css
.agent-last-label, .usage-stat-label, .chat-side-title, .chat-msg-head {
  font-size: 12px; letter-spacing: 0; text-transform: none;
}
```

Lift Usage's 10.5px labels and 9.5px stats to 12px. Keep mono tabular numerals (correct today).

### 2.9 [Med] `prefers-reduced-motion` is only partly covered

| Motion | Under reduce today | Correct? |
|---|---|---|
| `htree` node/card/draw/flow | `.01ms`, 1 iteration; flow + rings hidden (`tree.css:1015-1033`) | yes |
| `.view`, `.tree-intro`, `.theos-bar-fill`, `.status-dot.is-live` | `animation: none` (`styles.css:1709-1711`) | yes |
| `.nav-link .icon` translateX (`1696-1697`) | still animates | **no** (last global block ends at 1518-1520) |
| `#refreshBtn:hover .icon` 24° (`1698-1699`) | still animates | **no** |
| `.agent-card`, `.usage-bar`, `.chat-typing-dot` | `animation: none` (`upgrade.css:637-639`) | yes |
| `.agent-card`, `.usage-breakdown-fill`, `.topbar` transitions | disabled (`upgrade.css:639`) | yes |
| other `upgrade.css` transitions | **not** disabled | **no** |

There are six partial blocks (`styles.css:1375`, `1518`, `1709`; `tree.css:1015`, `1293`; `upgrade.css:637`), each scoped differently, and none is the last word except 1709.

**Fix:** exactly one block at the end of the last-loaded sheet:

```css
/* last rules in upgrade.css */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: .01ms !important;
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
  }
}
```

Then delete the partial copies. Keep only the explicit `display: none` rules for `.htree-edge-flow` and the pulse rings, which must not appear at all.

**Tree-specific (tree.css:1015-1023, `.htree *`):** reducing `transition-duration` still fires a `transitionend` for every one of those elements. Scope it to the animated classes (`.htree-root`, `.htree-node`, `.htree-node-dot`, `.htree-card`, `.htree-action`), as the `1293-1298` block already does. If the theme switcher is ever wired to `transitionend` on the root, this is what makes it fire dozens of times per toggle.

**Ring offset:** `tree.css:85-88` uses a 3px `:focus-visible` offset while `styles.css:101-104` uses 2px. Use 2px in both.

### 2.10 [Med] The 12 s state poll destroys focus, search text and re-mounts the view

Not a CSS bug, but it is why the app feels broken while typing, and it makes any appear-animation replay.

- `loadState` → `renderAll({ preserveScroll: true })` → `renderContent()` → `dom.content.replaceChildren()` with a **new** `.view` node.
- **Measured** on Models: focus the search field, type `deep`, wait 14 s. Result: `document.activeElement` becomes `BODY`, the input's value is `""`, `sameViewNode === false`, and `.view` replays `harbor-view-in` (1 `animationstart` in that window).
- The 1 s live loop is already correct: `fetchLive` patches `[data-live-*]` in place via `updateLiveDom` (`app.js:3375-3393`); there is **no** per-second re-mount today.

**Fix (app.js owner):** in `renderContent()`, if `app.section` and a cheap data signature are unchanged, call `updateLiveDom()` instead of rebuilding. If a rebuild is unavoidable, snapshot `activeElement.id` + `selectionStart`/`selectionEnd` and restore them after `replaceChildren`. There is no CSS-only workaround; the animation will replay.

### 2.11 [Low] Dead and overridden selectors

Dead (never emitted; scanned against `app.js`/`tree.js`/`icons.js`/`index.html`, composition rules excluded):

```
.mono(146) .nav-label(211) .foot-label(260) .foot-product(266) .foot-note(274)
.kpi-grid(396-400) .kpi-card*(401-432)          -> overview uses .summary-strip (1424-1428)
.panel-footer(461-466) .usage-total-row(676) .usage-total*(677-690)
.token-legend(692-707) .legend-item .legend-swatch*   (and mobile.css mirrors 704-714)
.limits-grid(731-735) .group-rule(906)
.model-controls(922) .chip-count(967) .model-controls-meta(969)
.model-grid(970) .model-card(971-979) .model-head(980) .model-head-copy(981) .model-name(982)
.model-provider(983) .model-id-row(984-994) .model-id(995) .model-badges(1013) .model-specs(1014) .model-notes(1016)
.models-empty(1017-1018) .drawer-kicker(1098) .connection-head-side(1153)
.connection-status(1154-1172) .local-note(1222) .refresh-btn(1698)
.agent-row--compact .agent-task(523-528)        (compact=true still says plain "agent-row")
```

Semi-dead (valid in a state today's JS never enters; prune with the branch): `.token-seg.seg-unknown(727)` / `.legend-swatch.seg-unknown(706)` (no `unknown` key today), `.group-count(905)` (the card Agents view drops the group head), `.is-warn`/`.is-info` on `.status-pill(597-604)` and `.connection-status(1166-1172)`.

The Models page is now `.model-groups/.model-group/.model-row` (1466-1475). **All of 912-1019 is a previous card-grid design**, and every `:where()` mirror for it in `mobile.css` (59-100) is dead weight. Also dead: `mobile.css:155-167` (`tree-shell/tree-view/tree-panel/tree-toolbar/tree-legend` are never emitted) and `mobile.css:146-153` (`.table-wrap/table-scroll`).

Overridden in place (both copies ship): `.nav-toggle` `inline-flex`(1264) → `none`(1410), and `mobile.css:229` `none` as well, so the hamburger is unreachable at every width; `.provider-logo svg` filter (2.1); `.token-segment` vs `.token-seg` (2.2).

**Fix:** delete the dead blocks and keep one reduce block (2.9). That is roughly 700 lines lighter and makes the next rewrite tractable.

---

## 3. Other concrete findings

- **3.1 [Med] Stroke widths don't agree.** `makeIcon()` defaults to `stroke-width: 1.6`; tiles are 1px CSS borders (`styles.css:550`, `tree.css:734`). Between 23 and 28px glyphs and 1px circles, the eye reads "uneven". **Fix:** one token `--stroke: 1.5` for ≥20px graphics and `1.75` for ≤16px, applied via a single `.icon svg` rule rather than per-call attributes.
- **3.2 [Low] `body { overflow-x: hidden }` (styles.css:84) hides real overflow from CI.** Every overflow probe then reads "none" except fixed drawers. Add `body.audit { overflow-x: visible }` and assert `document.documentElement.scrollWidth === innerWidth` at 360/390/768/1024/1440. I verified it holds at 390 and 1440 today.
- **3.3 [Low] Phone tab bar overflows with no affordance.** At 390, `.sidebar > .nav` scrolls horizontally (`mobile.css:245-257`; `scrollbar-width: none`, webkit scrollbar hidden). Measured: one `.nav-link` occupies x 366-457 and the next 461-544, both past the 390px viewport, and nothing hints that Chat/Usage/Models continue to the right. **Fix:** a right-edge fade when scrollable (`mask-image: linear-gradient(90deg, #000 85%, transparent)`), plus `scrollIntoView({ inline: "nearest" })` for the active link on route change (inside `requestAnimationFrame`, no smooth scroll).
- **3.4 [Low] `viewport-fit=cover` is missing** (`index.html:5`). `mobile.css` pads with `env(safe-area-inset-*)` (202, 212, 387, 981), but those resolve to 0 without the flag, so on notched phones the sticky nav sits under the status bar. **Fix:** `content="width=device-width, initial-scale=1, viewport-fit=cover"`.
- **3.5 [Low] `.provider-logo { transition: transform, border-color, background }` (1561)** lists the non-interpolable `background`; use `background-color`.
- **3.6 [Low] Rows only respond to hover.** `.model-row:hover` (1567) sets `--hover` but there is no `:focus-within`, and each row holds a copy button. **Fix:** `.model-row:focus-within { background: var(--hover) }`.
- **3.7 [Low] Hex literals outside the token system:** `styles.css:1421` (`#171717`, `#f3f3f3`), `1440-1441` (`#666`, `#e2e2e2`), `1447-1451` (2.2), `upgrade.css:117` (`rgba(0,0,0,.2)`, goes away with 2.3). `.agent-status .status-dot` (1440) also ignores light tokens entirely.
- **3.8 [Low] `scroll-margin-top` is unset on focusable sections** (`#main`, `.panel`). `mobile.css:174` sets `scroll-padding-top` on `html`, but `focus()` and `:target` use the element's `scroll-margin`. **Fix:** `[id] { scroll-margin-top: 96px }` (112px under 820px).
- **3.9 [Low] The live pulse animates `box-shadow`** (`styles.css:1688-1695`), a non-composited property, `infinite`, on 12+ dots. Rebuild it as an `::after` ring (`transform` + `opacity`), matching the tree's `htree-pulse`.
- **3.10 [Low] PWA plumbing exists and is mostly right.** `manifest.webmanifest` is correct (standalone, `#080808`, 192/512 + maskable 512; all three PNGs exist in `public/icons/pwa/`). `sw.js` keeps `/api/*` and `/sw.js` uncached and uses network-first for the shell. Two gaps: (a) `CACHE = 'harbor-shell-v1'` is static, so bump it whenever shell *filenames* change (network-first covers content); (b) `SHELL` includes `/pwa.js`, and the install loop silently skips misses, so make sure that file always exists or an offline first run will be missing it.

---

## 4. Premium, restrained, monochrome motion

The spec caps motion at **100-140 ms ease-out**, and that is the right default for this product. "Premium" here means fewer, better motions, not longer ones. Use entrance motion only on first paint and on route change; keep state motion (live dots, chart draw) to 1.6-2.4 s loops. Everything goes behind the single reduce block from 2.9.

`--ease: cubic-bezier(.2,.7,.2,1)` already exists (`styles.css:37`). Add `--dur-1: 120ms; --dur-2: 180ms; --dur-3: 260ms;`. Animate only `opacity`, `transform`, `background-color`, `border-color` and `color`.

1. **Page transition:** `.view` already animates (`harbor-view-in`, `1692`) at 230 ms; trim to 180 ms, `opacity` + `translateY(4px)` only. Do not add an outgoing fade: route changes are instant in JS, and the content swap would fight it. Fix 2.10 first or it replays every 12 s.
2. **Card/row hover:** `.agent-card:hover` (`upgrade.css:113-119`) lifts 2px *and* adds a 40px drop shadow. Remove the shadow (banned), keep a 1px lift at 140 ms plus `border-color: var(--line-strong)`. For table rows, use a 2px left hairline (`transform: scaleY()` on `::before`) rather than recolouring the full-width row.
3. **Live pulse (composited ring):**

```css
.status-dot.is-live { position: relative; }
.status-dot.is-live::after {
  content: ""; position: absolute; inset: -3px; border-radius: 50%;
  border: 1px solid var(--text-2); opacity: 0;
  animation: harbor-live-pulse 2s ease-out infinite;
}
@keyframes harbor-live-pulse { 0% { transform: scale(.6); opacity: .6 } 100% { transform: scale(2.2); opacity: 0 } }
```

   The tree's `htree-pulse` / `htree-halo` are already built this way; reuse them as the pattern.
4. **Chart draw:** bars already rise with `scaleY(.02) → 1` (`harbor-bar-rise`, `upgrade.css:317-324`). Add a capped stagger: `animation-delay: calc(min(var(--i), 8) * 22ms)`. For sparklines, use the tree's dash trick (`pathLength="1"`, `stroke-dasharray: 1`, `stroke-dashoffset: 1 → 0`; `tree.css:985-987`, `155-159`). No shimmer; a gradient is banned.
5. **Loading:** keep the spinner for a cold load (`styles.css:650-658`). For the poll "updating" state use a 3-line skeleton at `opacity: .35 → .7`, 1.6 s; never show a skeleton on the 1 s live patch.
6. **Nav indicator:** `.nav-tick` (`247-256`) already marks the active item. Animate it as a shared element on route change:

```css
.nav-link .nav-tick { view-transition-name: nav-indicator; }
::view-transition-old(nav-indicator), ::view-transition-new(nav-indicator) { animation-duration: 160ms; }
```

   Guard with `typeof document.startViewTransition === "function"` and reduced-motion. This is a local Chromium app, so view transitions are available.

**Mobile budget:**

- Cap card entrance at the first 8 cards (`:nth-child(n+9) { animation: none }`).
- Kill hover lifts on touch: `@media (hover: none) { .agent-card:hover { transform: none } }`.
- Removing the `body` gradient (2.3) is the single biggest scroll win.
- Chat composer: `interactive-widget=resizes-content` can push the send row under the keyboard; let the chat owner check on a 390x844 device emulation.

**Not a current bug (checked):** the 1 s live loop patches in place, so cards are not flashed every second. If someone re-introduces `renderAll()` on the live tick, `harbor-card-in` (320 ms, `fill-mode: both`, `translateY(8px)`) would replay and make cards visibly overlap during the transition. That is the regression to watch for.

---

## 5. Verification snippets

```js
// 1. theme (after 2.1): with data-theme="light" these must hold
document.documentElement.dataset.theme = "light";
getComputedStyle(document.body).backgroundColor;                                  // rgb(243, 243, 243)
getComputedStyle(document.querySelector(".provider-logo")).backgroundColor;       // token, not #171717
// 2. one ramp for every segment key
[...new Set([...document.querySelectorAll(".token-seg")].map(s => getComputedStyle(s).backgroundColor))];
// 3. no horizontal overflow (with body.audit removing overflow-x: hidden)
document.documentElement.scrollWidth === innerWidth;
// 4. focus: tab through every control; each stop needs a visible outline
// 5. reduce: emulate prefers-reduced-motion, hover a card and a nav link; nothing may move
```

My captures are in `%TEMP%\harbor-css`: `shot-1440-*`, `shot-390-*`, `agents-1440.png`, `light-overview2.png`, `live-1440-{chat,usage}.png`.

---

## Summary

- **High:** light theme is 100% dark because `styles.css:1389-1398` re-declares the dark tokens later at equal specificity; I proved it by toggling that one rule's `--bg` in the CSSOM. The provider logo goes half-blank right after the fix (dead `… svg` selector at 1386 + hex tile at 1421).
- **High:** `.token-seg` has no colour ramp; the `!important` ramp at 1446-1451 targets `.token-segment`, which app.js never emits.
- **Med:** frosted/glowing topbar (2.3), duplicate sticky contexts (2.4), three breakpoint systems with a disabled hamburger at ~900px (2.5), inconsistent focus rings (2.7), uppercase 9.5px labels (2.8), no single global reduce block (2.9); the 12 s poll re-mounts `#content` and drops focus (2.10, JS).
- **Motion:** keep the 100-140 ms budget; the genuine opportunities are a composited live ring, staggered bar draw, a first-paint skeleton and a nav-indicator view transition, all behind one reduce block.
