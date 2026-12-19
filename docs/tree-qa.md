# Harbor Upgrade — Independent Tree + Theos/Models QA

QA date: 2026-12-17 (UTC). Scope: read-only source review plus live HTTP checks. No code edits, no user-data changes.

## Snapshot tested

- Source hashes (end of QA):
  - `public/index.html` `4b3212ce…`
  - `public/app.js` `9b1877de…`
  - `public/tree.js` `11f3ff73…` (note: tree.js was edited by other agents during QA; it passed through `31811dcd…` and `ecfce4f9…` before `11f3ff73…`. Line numbers below were re-checked against `11f3ff73…`; the last edit appended three lines at the end and did not shift the cited lines.)
  - `public/tree.css` `35abe097…`
  - `public/icons.js` `552ced73…`
  - `public/styles.css` `0b1a9fcd…`
  - `public/mobile.css` `f5a3b477…`
  - `server.mjs` `dd909dd2…`
  - `catalog.mjs` `5810196d…`
  - `collectors/deepai.mjs` `fb576d47…`
  - `collectors/deepai-theos.mjs` `66b216ce…`
- Syntax: `node --check` passed for `server.mjs`, `catalog.mjs`, `public/app.js`, `public/tree.js`, `public/icons.js`, `collectors/deepai.mjs`, `collectors/deepai-theos.mjs`.
- Live API: started a fresh server with `HARBOR_PORT=5591 node server.mjs` (stopped after QA). Verified `/api/state` snapshots at `2026-12-17T03:03:07Z`, `03:05:49Z`, `03:07:04Z`.
- Existing dev server on `127.0.0.1:5588` was initially running older in-memory code: its `/api/state` had only `deepai-usage` (no `deepai-theos`) and the old theos note, even though disk files were newer. It later stopped responding on its own. Restart the normal server before relying on 5588.
- No browser automation or screenshots were run; visual/mobile interaction findings below are from source/CSS inspection, not device testing.

## 1. Tree section — PASS (with responsive/mobile defects noted in section 4)

- Nav entry, stylesheet, and scripts exist: `public/index.html:14-17` loads `tree.css`, `icons.js`, `tree.js`; `public/index.html:42-46` has the `#tree` nav link (`data-section="tree"`).
- Mount path works: `public/app.js:1178-1203` builds `.tree-host#treeHost`, calls `window.HarborTree.mount(host, treeState(), treeOptions())`, and shows an empty state if the module is missing. `treeState()` (`public/app.js:1135-1138`) uses `sessionAgents()`, which filters out local process scans (`public/app.js:293-298`). Fresh live data had 8 raw agents, 3 session agents (C1, C2, Harbor A4), grouped into Freebuff (2) and DeepAI (1).
- `window.HarborTree` API exists: `public/tree.js:2160-2171` exports `{ version, mount, update, destroy }`; host replace/cleanup is in `initShell` (`tree.js:860-911`) and `destroy` (`tree.js:2108-2126`).
- Buffy root: `public/app.js:1140-1157` supplies name `Buffy`, role `Orchestrator`, runtime `Freebuff coding agent · Harbor local runtime`, host `window.location.host`, cwd, Freebuff icon, chat URL `freebuff://open`, code URL. `public/tree.js:1169-1221` renders the root button/icon; `addRootFacts` (`tree.js:1692-1712`) renders Status, Runtime, Host, Working dir, Agents; actions render Chat/Code (`tree.js:1665-1676`, `makeAction` at `tree.js:1812-1825`). `rootCopy` is now actually assigned (`tree.js:1210`).
- Agent nodes grouped by provider: `public/app.js:1152` sets `groupBy: "provider"`; `groupAgents` (`tree.js:600-680`) groups by provider; `buildGroupHead` (`tree.js:1231-1256`) and `buildNode` (`tree.js:1258-1318`) render provider icons via `iconBox("provider", …)` and `providerIcon` → `harborIconSvg` → sanitized inline SVG (`tree.js:409-534`). Freebuff/DeepAI icon markup is real inline SVG, not letter fallback.
- Hover/tap card: node `mouseenter`/`click` handlers are attached in `buildNode`/`buildRoot` (`tree.js:1202-1210`, `tree.js:1308-1314`); `renderCard` (`tree.js:1584-1705`) shows role, provider, model/effort, runtime/host, thread, task, and Chat/Code actions; hover opens, click pins, Escape/outside click closes (`bindDocument` around `tree.js:934-949`). Compact widths switch the card to a bottom sheet (`CARD_SHEET_WIDTH = 640`, `tree.js:11`, `tree.js:1630`, `tree.css:693-702`).
- Zoom controls: zoom out / zoom level / zoom in / fit buttons in `initShell` (`tree.js:869-889`) call `zoomBy` (`tree.js:1950`)/`fit`; wheel zoom and pointer drag/pinch are wired in `bindStage`/`beginPinch`/`movePinch` (`tree.js:1988-2098`). Wheel intentionally ignores events inside `.htree-card` and `.htree-controls`. Zoom level text updates in `applyTransform` (`tree.js:1908-1932`).

## 2. Models rows — PASS

- Models view builds provider groups and rows in `public/app.js:1553-1625`; each model row calls `providerMark(..., { providerId, modelId: model.id, modelLabel })` at `app.js:1603`.
- `providerMark` (`public/app.js:460-479`) resolves `model` first through `iconPathFor("model", model.id)` (`app.js:450-458`), then provider, then logo/initials fallback.
- `public/icons.js:70-113` contains the model map; `public/icons.js:33-68` contains provider map. Verified all 22 catalog models resolve to non-fallback icons in a Node VM run of `icons.js`, including:
  - DeepAI `deepseek-v4.1-flash*` → `/icons/deepseek.svg`
  - Codex GPT/Codex models → `/icons/openai.svg` / `/icons/codex.svg`
  - Freebuff DeepSeek models → `/icons/deepseek.svg`
  - OpenCode Big Pickle/Flint/HY4/Iceman/MiMo/Muse/Nemotron/SubQ/Tidepool → their specific SVGs.
- Extra models from live provider usage (`minimax-m3.1-flash`, `minimax-m4`, `muse-ember`, `qwen-3.8-flash`, `glm-5.3-flash`, `ergo-1.0`, `muse-spark-1.3`, `claude-*`) also resolve to real family icons (minimax/muse/qwen/zhipu/amazon/claude) via `families` fallback (`icons.js:126-151`).
- All 23 referenced `/icons/*.svg` files returned HTTP 200 from the fresh server; all files exist under `public/icons/`.

## 3. DeepAI Theos card and unlimited labeling — PASS on fresh server

Fresh `/api/state` (03:07:04Z) DeepAI limits:

- `deepai-theos`: `balance: 205`, `granted: 205`, `dailyAllowance: 205`, `remainingPercent: 100`, `usedPercent: 0`, `resetsAt`/`refreshAt`: `2026-12-18T02:09:34+00:00`, `checkoutUrl: https://deepai.org/account`, `unlimited: false`, `unlimitedUsage: true`, note: "Usage is unlimited. Theos is the daily allowance for usage tracking and new DeepSeek releases."
- `deepai-usage`: `label: "DeepAI usage"`, `unlimited: true`, note: "No DeepAI Code plan cap applies; usage is unlimited. Theos is the daily allowance for usage tracking and new DeepSeek releases."

Source matches live values:

- Collector fetches real account Theos endpoint and derives `balance`/`granted`/`purchased`/`remainingPercent`/`refreshAt`/`checkoutUrl` in `collectors/deepai-theos.mjs:51-102`; direct `collectTheos({force:true})` returned `balance:205`, `granted:205`, `dailyAllowance:205`, `remainingPercent:100`, `refreshAt:2026-12-18T02:09:34+00:00`, `checkoutUrl:https://deepai.org/account`.
- `collectors/deepai.mjs:224-258` maps that into the `kind:"theos"` limit (`dailyAllowance`, `resetsAt`/`refreshAt`, `checkoutUrl`, `unlimited:false`, `unlimitedUsage:true`, unlimited note) and `deepai.mjs:400-406` appends both the Theos limit and the unlimited `deepai-usage` limit.
- Card rendering: `public/app.js:933-989` renders "Remaining balance", `205 Theos left`, `Buy Theos` link (`checkoutUrl`), meter, `100% left`, `Daily allowance: 205 Theos`, reset countdown row, plan/account, and unlimited note. The limit dispatcher sends `kind:"theos"` to this card before the generic unlimited card (`app.js:1013-1015`).
- Unlimited labeling: Limits provider header shows "Unlimited usage · Theos daily allowance · local data" when both limits exist (`app.js:1658-1666`); generic unlimited card renders at `app.js:991-1009`; Usage view shows the `Unlimited usage` badge and `Theos 205 left` + reset countdown (`app.js:1396-1410`). Styling exists in `public/styles.css:1573-1649`.

## 4. Concrete findings and fix suggestions

### F1 — Compact Tree layout is not recomputed when stage width changes within the compact breakpoint (medium)

- Files: `public/tree.js:968-1004` (`onResize`), `public/tree.js:759-760` (`computeCompactLayout`), `public/tree.js:765` (`rootWidth`), `public/tree.js:1235` (group head width), `public/tree.js:1272` (node width).
- Problem: `onResize` only calls `render()` when `compact !== this.compact` (crossing 720px). But compact layout uses `stageWidth` for `worldW`, `rootWidth = worldW - 40`, node width `worldW - 108`, and group-head width `worldW - 104`. A resize/orientation change that stays under 720px (e.g. 390→700 or 700→390) does not rebuild the layout. On narrowing, `resetView()` also sets `autoFit = false`, so the stale wide world is clipped/scaled incorrectly until the next 12s poll or another breakpoint crossing.
- Fix: remember the last stage width in `onResize`; when `compact` is true and width changed (beyond a small threshold), rerun `render()` and `resetView()` (preserving focus/card like the compact-change branch). Alternatively make compact widths percentage/`inset` based instead of baking `stageWidth` into world geometry.

### F2 — Pinch zoom cannot start when either touch begins on a node/root (medium, mobile)

- Files: `public/tree.js:2001-2004` (stage `pointerdown` returns early for `.htree-node,.htree-root,.htree-card,.htree-controls`), `public/tree.js:2057-2098` (pinch logic), `public/tree.js:1272` (compact node width `layout.worldW - 108`), `public/tree.js:765` (compact root width `worldW - 40`).
- Problem: pointer tracking is skipped entirely when a touch starts on a node or root, not just drag start. In compact mode the nodes and root cover most of the tree width, so a normal two-finger pinch with one finger on a dot/root only registers one (or zero) pointers and never enters `beginPinch`. Native pinch is also disabled by `touch-action: none` (F3).
- Fix: register pointers for pinch even when target is a node/root (e.g. only suppress pan drag for interactive targets, or when `self.pointers.size > 0` / a second touch begins, add it and call `beginPinch()`). Keep click handling intact by not starting pan on interactive controls.

### F3 — `touch-action: none` on the whole stage traps page scroll and can interfere with card scrolling on touch devices (medium)

- Files: `public/tree.css:90-97` (`.htree-stage { touch-action: none; overflow: hidden; }`), `public/tree.css:669-684` (`.htree-card { overflow: auto; }`), `public/tree.css:693-702` (bottom sheet), `public/styles.css:1705` (`.tree-host .htree { height: min(72vh, 660px); min-height: 430px; }`).
- Problem: the stage covers the full Tree widget (up to 72vh/660px; minimum 430px on mobile) with `touch-action: none`. A vertical swipe starting anywhere in the tree (including card content) is consumed/blocked rather than scrolling the page; custom handlers only pan the tree. The details card relies on `overflow: auto` for long facts, and its ancestor stage disables native touch gestures, so sheet scrolling on a phone is at risk of being non-functional. Global `button, a { touch-action: manipulation; }` (`styles.css:1515`) does not help because effective touch behavior intersects ancestor `touch-action`.
- Fix: avoid `touch-action: none` on the whole stage; scope it to the pannable/zoomable background (`world`/stage background) and set `.htree-card { touch-action: pan-y; -webkit-overflow-scrolling: touch; }`, or explicitly allow `pan-y` and only intercept multi-touch/blank-area gestures. Verify page scroll and sheet scroll on a real touch device.

### F4 — Code action fallback and root paths are hardcoded to this machine (medium, portability)

- Files: `public/app.js:1147-1155` (`cwd: "C:/Users/flsyz/fdash"`, `codeUrl: "vscode://file/C:/Users/flsyz/fdash"`, `codeHref` fallback), also `server.mjs:406` and `server.mjs:440` (`'C:/Users/flsyz/fdash'` fallbacks), `collectors/deepai-theos.mjs:7-9` (hardcoded account paths).
- Problem: `treeOptions().codeHref` never returns empty for agents without links; it fabricates `vscode://file/C:/Users/flsyz/fdash`, so every agent's Code button points at the same hardcoded folder (and the tree's own "No code link reported" disabled state can never appear for agents). The root card also always claims that working dir/code link, even on another checkout or machine. `server.mjs` similarly invents that cwd for DeepAI/Freebuff entries missing one.
- Fix: derive the project root from `process.cwd()` or actual agent `cwd`/`codeUrl` state (or a configured Harbor constant), pass it into `treeOptions()`, and remove the synthetic `codeHref` fallback so missing links render disabled with the existing explanation. For the Theos collector, resolve the account directory from `os.homedir()`/env instead of a fixed user path.

### F5 — Exact Theos reset time is hidden behind a tooltip and is not keyboard/touch accessible (low)

- Files: `public/app.js:974-981` (Limits card `resetNode.title`, visible text is only `"↻ 23h 06m"`), `public/app.js:1403-1409` (Usage view shows only `"Resets in 23h 03m"`).
- Problem: the server supplies the real reset timestamp (`2026-12-18T02:09:34+00:00`), but the Limits card shows only an unlabeled countdown (`↻ 23h 06m`) plus the account; the actual reset time is in a `title` attribute on a non-focusable `<span>`, which touch and keyboard/screen-reader users cannot reliably reveal. The Usage badge countdown is clearer but still has no absolute time.
- Fix: render a visible `<time datetime="…">` (e.g. "Resets Dec 18, 02:09 UTC" or local formatted time) alongside the countdown, prefix the visible text with "Resets", and expose the full time in an accessible label/description. Update the countdown periodically or on poll (already refreshes on state update).

### F6 — Stale dev server served pre-upgrade Theos behavior (operational note, not a source bug)

- On first fetch (`http://127.0.0.1:5588/api/state` at ~03:00Z), DeepAI returned only `deepai-usage` (no `deepai-theos`) with the old note "Theos (usage tracking and new DeepSeek releases) is handled by its own collector." That contradicts the current disk code (`collectors/deepai.mjs:400-406`) and the fresh `5591` server, which returned the real Theos limit. The 5588 process was started before `collectors/deepai.mjs`/`server.mjs` were updated; 5588 later stopped responding.
- Fix/operation: restart the long-running Harbor server after collector/UI upgrades (or ensure the dev workflow reloads server modules). No code change needed for the fresh server behavior.

### F7 — Mobile tree CSS guards target class names that do not exist (low cleanup)

- Files: `public/mobile.css:92-97` and `public/mobile.css:154-160` list `.tree-shell`, `.tree-view`, `.tree-panel`, `.tree-toolbar`, `.tree-legend`; the actual Tree markup uses `.tree-intro`, `.tree-host`, `.view[data-view="tree"]`, and `.htree` (`public/app.js:1178-1191`, `public/tree.js:860-911`).
- Problem: the intended min-width/overflow guards for the Tree content do not match real elements. Current static check found no actual page overflow because `.view`/`.tree-host` already have `min-width: 0` (`public/styles.css:393`, `public/styles.css:1675`) and `.htree` has `overflow: hidden` (`public/tree.css:24`), but these rules are dead and could hide a future regression.
- Fix: replace/augment the selectors with `.tree-intro`, `.tree-host`, `[data-view="tree"]`, `.tree-meta` as needed and keep `min-width: 0` on the host.

## Quick matrix

| Requirement | Result | Evidence |
|---|---|---|
| Tree section, mount via `window.HarborTree` | Pass | `index.html:42-46`, `app.js:1178-1203`, `tree.js:2160-2171` |
| Buffy root with role/runtime/host/chat/code | Pass | `app.js:1140-1157`, `tree.js:1169-1221`, `1692-1712`; live session agents C1/C2/DeepAI verified |
| Agents grouped by provider, real icons | Pass | `app.js:1152`, `tree.js:1231-1314`, live groups Freebuff(2)/DeepAI(1), inline SVG confirmed |
| Hover/tap card, zoom controls, wheel/pinch | Pass in code; pinch/mobile defects F2/F3 | `tree.js:1584-1705`, `tree.js:869-889`, `tree.js:1988-2098` |
| Models rows per-model icons from `icons.js` | Pass | `app.js:1603`, `icons.js:70-113`; 22/22 catalog models resolved, 23 SVGs HTTP 200 |
| Theos balance 205, 100% left, daily allowance 205, Buy Theos, reset time | Pass on fresh server; reset-time accessibility F5 | fresh `/api/state`, `app.js:933-989`, `deepai-theos.mjs:78-102`, `deepai.mjs:224-258` |
| Unlimited-usage labeling | Pass | `deepai.mjs:248-250,404-406`, `app.js:991-1009,1396-1410,1658-1666` |
| Runtime/mobile bugs | Found F1–F5, F7; F6 operational | details above |
