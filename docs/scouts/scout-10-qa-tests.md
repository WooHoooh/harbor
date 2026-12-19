# Scout 10 — QA, live-app audit and missing test coverage

QA date: 2026-12-17, 03:36–03:58 UTC. Read-only audit: no app source was edited. The only writes are this report, my probe scripts in `qa-tmp/` (outside `public/`, not served), and appends to `data/swarm-board.md`.

## Snapshot tested (the files moved under me; read this first)

- While I audited, `public/index.html`, `public/app.js`, `server.mjs`, `public/tree.js`, `public/tree.css`, `public/upgrade.css`, `public/pwa.js`, `public/sw.js` and `public/manifest.webmanifest` were rewritten by other agents. Line numbers in Part A are verified at the timestamp shown.
- **Live instance:** the server that owns 5573 (pid 36240, started 2026-12-16 22:28:29) was started from code that predates `/api/live`, `/api/conversations`, `/api/chat`, `#chat`, the charts and the PWA. The fresh instance on **5588** (pid 41968, started 22:41:28) serves the upgraded code. I probed both; browser evidence for new features comes from 5588.
- Static baselines where line cites apply: `public/app.js` sha256 `c5cf36d7` (22:42:50), `public/tree.js` `b51fc77f` (22:13:30), `public/tree.css` `c7e52568` (22:11:29), `server.mjs` `f1db8e01` (22:41:23), `smoke.mjs` `60d4af4c` (22:27:27), `check.mjs` `130d0ae2` (22:04:43). `public/styles.css` `0b1a9fcd` never changed during the audit.

### Evidence commands

```powershell
node check.mjs            # PASS: 20 .mjs files, 35 checks, exit 0
node smoke.mjs            # PASS 81/81 required, 0 warnings (before AND after the upgrade landed)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Select ProcessId,CreationDate | Format-Table
Get-NetTCPConnection -State Listen | Where LocalPort -in 5573,5588
```

Browser: `chrome-headless-shell.exe` (ms-playwright 1255) driven over `--remote-debugging-pipe` by `qa-tmp/cdp-probe.mjs` (temp profile, 1440×900 and 390×844). Script: viewport emulation, hash navigation across sections, full DOM audit (horizontal overflow, off-viewport elements, clipped text, nameless buttons, unlabeled images, heading outline, <11px text), Log/Runtime console capture, Network capture, wheel events and clicks. Screenshots in `qa-tmp/out*/`.

---

## Part A — Bugs found in the live app

### A1 — Live merge can permanently duplicate and mislabel agents (HIGH; intermittent, writer-dependent)

- **Observed (22:47–22:48 local, `app.js` `c5cf36d7`, screenshots `qa-tmp/out5588b/1440-tree.png` + `1440-agents.png`).** On 5588 the tree header read `24 running · 31 agents · 2 providers` and the tree drew 31 nodes while `/api/state` had 24 agents (12 running). The same agent appeared twice: "Scout 01: Server API + browser chat" at y≈388 and y≈450, "Harbor F1: Bug finder + reporter" twice, and F1 again as raw `2026-12-17T03-36-07.905Z`; `.htree-group-count` said `25 agents · 20 running` for DeepAI. The Agents view printed the same `24 Running` beside 31 cards.
- **Re-check at 23:02 (same browser script, live disk `app.js` 152 779 B):** 19 nodes for 12 state agents, no duplicate — because `/api/live` had shrunk to 5 rows at that moment. The defect therefore depends on writer/live behaviour and is not a guaranteed steady state. It is still real: it occurred in a plain session with no test instrumentation.
- **Cause.** `liveAgentKey` (`public/app.js:3388-3392`) uses `provider::conversationId||threadId||id`; `fetchLive` (`:3394-3433`) then builds a `Map` from **the previous merged array** (`:3402-3403`, which may already contain duplicates) and pushes live rows into it (`:3415`), replacing `data.agents` wholesale (`:3419`). Three concrete ways to duplicate:
  1. Live rows key on `conversationId` while state rows carry only `threadId`. Both `/api/state` and `/api/live` currently emit the same value in `threadId` for every agent, so the keys match *today*; any writer that emits `conversationId` only, or a different id per endpoint (e.g. a Freebuff registry UUID vs a chat folder id — exactly the mismatch recorded on the swarm board by Freebuff F1), appends a second row.
  2. **Id churn duplicates permanently.** The live pipeline renames rows: C1/C2 first appeared as `2026-12-17T03-36-07.905Z` and later as titles; the C1 state row kept the raw id while `/api/conversations` had C1 as "Harbor C1: Freebuff usage collector". A raw id and a renamed id produce two keys, two rows, and the old row is never removed.
  3. Nothing ever removes a row that disappears from live, so any transient duplicate is sticky until a full `/api/state` load (12 s) and then re-adds on the next tick.
- **Why the counts disagree.** `updateTreeMeta` (`app.js:1161-1178`) re-derives counts from `treeState().agents`, i.e. the same merged array, so the chip and the drawn nodes agreed at 31 while `/api/state` said 24 — the mismatch is between the merged UI array and the server truth, not inside the UI.
- **Fix.**
  1. Build the key from a canonical value on **both** sides: `provider + '::' + (conversationId || threadId || id)`, and have `server.mjs` emit `conversationId` on every state agent (one-line, next to `threadId`).
  2. Never mutate a merged array in place across polls. Each `fetchLive` tick should start from the last **server** `/api/state` snapshot (`app.stateAgents` captured in `loadState`, `app.js:3141+`), apply the whole live array, and replace `data.agents` wholesale. Live-only agents that disappear should disappear.
  3. Dedupe defensively in `sessionAgents()` (`app.js:350-355`) by the same key before rendering.
- **Test:** `assert(stateAgents.length === live.agents.length when every state agent has a live row)` and browser `tree nodes === sessionAgents().length` after 5 s.

### A2 — `/api/chat` returns a synthetic 200 for conversations that do not exist (HIGH)

- **Observed.** `GET /api/chat?provider=deepai&id=nope` → `200`, body `{"id":"nope","provider":"deepai","title":"Untitled DeepAI session","model":"deepseek-v4.1-flash","messageCount":0,"messages":[],"status":"completed","link":"t3-thread://v1/nope",...}`. `GET /api/chat?provider=bogus&id=x` correctly returns 404. The empty id returns 400.
- **Cause.** `deepAiConversation` (`conversations.mjs:350-398`) returns a row for any id: `deepAiThreadRow` misses, `messages` defaults to `[]`, and the function builds a default object whose title falls back to `'Untitled DeepAI session'`. Just below, `freebuffConversation` (`conversations.mjs:854-863`) correctly returns `null`.
- **Fix:** after the thread/message lookup, `if (!thread && !messages.length && !latest) return null;`. Keep a separate "empty but existing" path only if a real thread row exists.
- **Test:** id that does not exist → 404 with `{ok:false,error:'Conversation not found'}`; DeepAI live id → 200 with `id` echoed; provider case variants (`DeepAI`, `DEEPAI`) → 200.

### A3 — `POST /api/chat/send` can silently duplicate a user's message (MEDIUM-HIGH, data mutation)

- **Observed (code path, not exercised against the live CLI):** `sendFreebuff` (`conversations.mjs:1061-1119`) reads exactly one line from the helper's stdout. If that line lacks `ok`, it rejects with the helper's error even though a later `{ok:true}` line may arrive; the user sees "Freebuff rejected the message", retries, and the same text is queued twice. `child.on('exit')` only fires after the pipes close, and the 45 s timer kills a helper mid-send.
- **Also:** `sendDeepAi` (`:1041`) is not shown to be idempotent for retries; the server has no request id, so a client retry (or double Enter) is a second real message.
- **Fix:** parse stdout line-by-line until `ok`/`error` or for a bounded number of lines; accept a `requestId` from the client and dedupe in the module for N seconds; return the queue position; never treat "no line yet" as rejection.
- **Test:** helper fixture that prints two lines (`{"ok":true}` twice) → one message; helper that exits 0 without output → 502 with a clear message; `message.length > 8000` → 400; provider `codex` → 400 "Only DeepAI and Freebuff chats can receive messages."

### A4 — Chat is not deep-linkable; conversation state dies on reload (MEDIUM, requirement gap)

- **Observed.** Opening `http://127.0.0.1:5588/#chat?provider=deepai&id=d93e992d-…` (a real 410-message thread) shows "Pick a conversation". Selecting an item changes nothing in the URL (`hashOriginal` stayed `#chat`), and `location.reload()` loses the selection. `openConversation` (`app.js:2571-2583`) only sets in-memory state.
- **Fix:** encode `#chat/<provider>/<id>` (or `?provider=&id=`) in `navigateTo`/`openConversation`, restore it in `sectionFromHash`/`applyHashRoute` (`app.js:3229-3239`), and call `openConversation` when the parsed route includes an id.
- **Test:** navigate to a deep link → message list renders; click an item → hash contains both ids; reload → same conversation.

### A5 — Every ~12 s full re-render loses Tree/Chat/Agents inner scroll, focus and the selected row (MEDIUM)

- **Observed.** `renderAll` (`app.js:1365-1372`) saves only `window.scrollY`; `renderContent` (`:1313-1356`) does `dom.content.replaceChildren()` for every non-tree section. Chat keeps its list scroll (`chat-list`), the message pane (`chat-messages`) and keyboard focus inside the newly replaced DOM. I set `.chat-list` `scrollTop=120` and the probe confirmed nothing preserves it; clicking a chat item left `document.activeElement` on `main-content` (no roving focus or retained selection announced).
- **Fix:** cache `{list scrollTop, messages scrollTop, focused element data-* selector}` before `renderContent` and restore it after (the drawer already does this for `dom.drawerScroll`, `app.js` `loadProviders`), or diff-render the chat list/agents grid.
- **Test (browser):** open Chat, scroll list to 50 %, wait 13 s, assert `scrollTop` unchanged and the active item still visible; open Tree, hover a node, wait for two `/api/live` ticks, assert the details card is still open.

### A6 — Install button does nothing visible in browsers without `beforeinstallprompt` (MEDIUM)

- **Observed.** The topbar Install button (`index.html:104`, hidden until `beforeinstallprompt`) is wired in `public/pwa.js`. In Chromium without the event (or Safari/Firefox), the click handler hides the button and returns silently.
- **Fix:** on click, with no `deferredPrompt`, open a small instructions sheet ("Install Harbor → browser menu → Install app" plus the iOS Share → Add to Home Screen copy). Only hide the button after an accepted prompt.
- **Test:** dispatch a synthetic `beforeinstallprompt` → button visible; click → `prompt()` called once; `userChoice` rejected → `harbor.install.dismissed` set and button hidden; standalone emulation (`Emulation.setEmulatedMedia display-mode: standalone`) → button never shows.

### A7 — Tree node secondary text is truncated with no way to read it on touch (LOW-MED)

- **Observed.** At 390 px `span.htree-node-model` is 172 px client / 196 px scroll ("DeepSeek V4.1 Flash 1017 · max effort" clipped) on all 19 nodes; at 1440 px node names up to 289 px scroll / 249 px client. `tree.css:541-546` ellipsises the model span with no `title`; only the button carries `title = agent.name` (`tree.js:1271`). Same pattern for `.chat-item-title` (8 rows clipped at 1440).
- **Fix:** set `title` (and a visually-hidden full string) on the model span or include the full model/effort in `button.title`/`aria-label`; for chat items, put the full title in `aria-label`.

### A8 — Usage range selector hides 90D and shifts buttons when a range is chosen (LOW-MED, layout shift)

- **Observed (390 px screenshot `qa-tmp/out5588m/390-usage.png`).** The segmented control showed `1D 7D Months 90D Years`. The probe clicked the `90d` button to measure it; because only `aria-pressed` changes and no width is reserved for the selected state, the control re-wrapped and in the screenshot `90D` disappeared and the chip moved to the far left with a gap ("1D" then a gap then "7D"). Any user selecting 90D will see the same reflow. Cause: `.segmented` (`public/upgrade.css:276+`) has no fixed per-chip width and sits in a wrapping flex row on narrow screens.
- **Fix:** give each chip a `min-width` sized for "Months" and `flex: none`, or fall back to a `<select>` under 480 px. No button may change its wrap position on selection.
- **Test (browser):** for every range and every viewport width in {390, 760, 1100, 1440}: count button rects before and after `click` and assert identical `top/left` plus `aria-pressed===true` on exactly one chip.

### A9 — Chart wraps in a horizontal scroller at 390 px (LOW)

- **Observed.** `.usage-chart { min-width: 520px }` overridden to `520px` at ≤760 px (`upgrade.css:635`), inside `.usage-chart-wrap { overflow-x: auto }` (`:312`). At 390 px the 7D chart is 520 px wide and its x-labels sit half off-screen. Page itself has no horizontal overflow (good), but the chart scrolls sideways.
- **Fix:** at ≤480 px drop to a 7-bucket unlabeled axis with tap-to-inspect, or `min-width: 100%` with reduced labels.

### A10 — First-load console error on 5588 (LOW, one-time)

- **Observed.** The first probe run at 5588 logged `A bad HTTP response code (404) was received when fetching the script.` (service-worker registration `'scriptURL'` failed) because `sw.js` was not yet written. Gone after `sw.js` landed. Flagging because `pwa.js` swallows the rejection, so nothing surfaces to the user.
- **Fix:** `pwa.js` catch should `console.warn('[harbor] service worker unavailable:', error)` once.

### A11 — Stale server on 5573 (HIGH, operational)

- **Observed.** `GET 5573/api/live`, `/api/conversations`, `/api/chat` → 404; `/manifest.webmanifest`, `/sw.js`, `/icons/pwa-192.png` → 404, yet `index.html` already links `manifest.webmanifest`. `GET 5573/sw.js` 404 once. A user opening 5573 gets the new HTML with a broken manifest/SW and the Chat panel that always says "No conversations match." (probed with old `app.js` on 5573, `#chat` view rendered empty list).
- **Fix/op:** restart 5573 after the sprint (I was told not to restart it). Add a startup guard: `server.mjs` already refuses stale `public/`? No — add `GET /` build stamp: serve `generatedAt` + `sw.js` hash in a `<meta name="harbor-build">` and have `pwa.js` warn when `/sw.js` 404s on a page that references a manifest.

### A12 — Accessibility gaps (LOW each)

- 10.5 px text on counts/chips (`.htree-root-count`, `.htree-zoom-level`, `tree-meta-*` 24 px high) — below any comfortable touch target;
- Agents cards are `<article>` (`cursor: auto`, `tabIndex -1`) with only "Open chat"/"Open app" buttons inside — clicking the card body does nothing and the card is not keyboard-selectable;
- `.chat-main` "Pick a conversation" empty state says "on the left", which is wrong at ≤760 px where the list is stacked above (`upgrade.css:623-625`);
- drawer `#settingsDrawer` keeps `aria-modal` and the drawer layer `aria-hidden="true"` on the Settings heading `<h2>` while closed — fine, but the `<h2>Settings</h2>` sits in the heading outline of every view (headings list above shows `H2:Settings` under Tree/Agents/Usage/Models/Limits).
- No `<h2>` section heading on Limits/Codex grouping (only `H1:Limits`), unlike other views.

---

## Part B — `check.mjs`, `smoke.mjs` and `docs/tree-qa.md` audit

### B1 — smoke.mjs does not test any new feature, and still passes 81/81 (HIGH)

`node smoke.mjs` before the upgrade and after it returned `PASS: 81/81 required checks passed`. It never touches `#chat`, `/api/live`, `/api/conversations`, `/api/chat`, charts, the 1 s loop, `manifest.webmanifest`, `sw.js`, PWA icons or the new CSS (`public/upgrade.css`). Grep of `smoke.mjs` for `HarborTree|chat|manifest|serviceWorker|tree.css` shows only the asset-links loop (`smoke.mjs:586-595`) and the `HarborTree` string check (`:599-604`). A green suite therefore says nothing about this sprint.

### B2 — `node --check` target list omits new client files (HIGH)

`smoke.mjs:118`: `['server.mjs','connections.mjs','catalog.mjs','detect.mjs', ...collectorFiles, 'public/app.js','public/icons.js','public/tree.js']`. Missing: `conversations.mjs` (new, imported by `server.mjs:19-20`), `public/sw.js`, `public/pwa.js`. `node --check public/sw.js` passes today (`exit 0`), but a syntax error there would ship undetected.

### B3 — `check.mjs` never validates `conversations.mjs` (MEDIUM)

`check.mjs:11-16` requires only `server.mjs`, `catalog.mjs`, `detect.mjs` + 6 collectors. A server whose import graph is broken (`./conversations.mjs` missing) still passes syntax (16 ms import is not attempted) and only fails at `node smoke.mjs`'s server step. Fix: add `conversations.mjs` to `REQUIRED` and a runtime check that imports it and asserts `listConversations()` returns `{conversations: [], counts}` within 5 s using a fixture `HARBOR_*` env (mirroring the `checkConnectionStore` temp-dir pattern at `check.mjs:366-424`).

### B4 — Golden values and machine-specific assertions make the suite fragile and hide regressions (MEDIUM)

- `smoke.mjs:518` `EXPECTED_CATALOG_MODELS = 22`, `:543` `codex 81_792_113`, `opencode 49_346_496`, `copilot 90_471`, `:534` `deepai total > 1e9`: these expose the *auditor's local transcripts*. They will fail for any other machine and hide real changes on this one (e.g. freebuff went 982 951 → 33 070 994 during the sprint, unremarked because it is not pinned).
- `:636-639` asserts the legacy fixture key `legacy-smoke-key-…` is in the test store, then `:704` asserts it was deleted. Fine in isolation, but a developer running two suites in parallel on port 5588 gets "port in use, skipped live checks" → `server: live checks` passes as non-fatal? No: `:429` records a **required** failure. Document `SMOKE_PORT` in the README and make the suite pick the first free port in 5600-5699 by default.
- `docs/tree-qa.md:20-22` describes a state that no longer exists: "Existing dev server on 5588… only deepai-usage… 5588 later stopped responding"; today 5588 is the *new* server and 5573 is stale. `:92-95` (F6) says to restart after upgrades — exactly what 5573 shows as unfixed. Rewrite the header with a date + hash snapshot block and mark F1/F2/F3 as re-checked (Scout 02 confirmed `tree.css` now uses `touch-action: pan-y`, see swarm board).

### B5 — Docs assertions that tests should pin (not bugs in tests, but observable drift)

`docs/tree-qa.md:83` (F4) claims `treeOptions().codeHref` fabricates `vscode://file/C:/Users/flsyz/fdash`. At `app.js:1263` later snapshot this is now `codeHref: function (agent) { … || ""; }` (no fabrication), but `treeOptions.root.cwd` still hardcodes `"C:/Users/flsyz/fdash"` at `app.js:1142` (older hash `c5cf36d7`) / `:1249-1252` (22:42 snapshot). A unit test can settle it: export `treeOptions` to a test harness, feed `{cwd:'/tmp/x'}`, assert both root cwd and code links.

---

## Part C — Exact test cases to add

### C1. `smoke.mjs` §5 — chat + live API (server on `SMOKE_PORT`, temp `HARBOR_DATA_DIR`)

| # | Request | Expect |
|---|---|---|
| 1 | `GET /api/health` | 200 `{ok,service:'harbor',version}` (exists) |
| 2 | `GET /api/live` | 200 JSON `{generatedAt: ISO, agents: []}`; every agent has `provider`, `id`, `title`, `status`; `< 300 KB` |
| 3 | `GET /api/live?includeCompleted=1` | 200; superset or equal count |
| 4 | `POST /api/live`, `PUT /api/live` | 405, `Allow: GET, POST` **or** `GET` (pick one and pin it; current value `GET, POST` is misleading for a GET-only route) |
| 5 | `HEAD /api/live` | 200, empty body |
| 6 | `GET /api/conversations` | 200 `{counts:{total,deepai,freebuff,running}}`, every row has `id`,`provider`,`title`,`updatedAt`; sorted desc by `updatedAt` |
| 7 | `GET /api/chat` (no params) | 400 `{ok:false,error:/provider and id/}` |
| 8 | `GET /api/chat?provider=bogus&id=x` | 404 |
| 9 | `GET /api/chat?provider=deepai&id=00000000-0000-0000-0000-000000000000` | **404** (A2) |
| 10 | `GET /api/chat?provider=DEEPAI&id=<id from #6 with provider deepai>` | 200, `id` echoed, `messages.length <= 200` (assert against `MAX_MESSAGES`) |
| 11 | `POST /api/chat/send` body `{}` | 400 `A chat message is required` |
| 12 | `POST /api/chat/send` `{provider:'codex',threadId:'x',message:'hi'}` | 400 `/only deepai/i` (never sends) |
| 13 | `POST /api/chat/send` `{provider:'deepai',threadId:'x',message:''}` | 400 `Write a message first` |
| 14 | `POST /api/chat/send` 8001 chars | 400 `/too long/` |
| 15 | `POST /api/chat/send` valid | **not** tested against live CLIs unless `HARBOR_SMOKE_SEND=1`; when set, assert one queued turn via the fixture helper |
| 16 | All of 2–10 | response bodies contain none of `SECRET_PATTERNS` and no `apiKey` field |
| 17 | `GET /api/state` twice, diff `agents[].id` sets | identical (no A1 growth when live id is stable — covered fully in the unit test below) |

### C2. Node unit test (`node:test`) for the live merge — no browser needed

Extract `mergeLiveAgents(stateAgents, liveAgents)` (A1) as a pure function; export for tests from `app.js` when `typeof process !== 'undefined'` or move it to `public/merge.js` loaded by both app and test.

```js
test('merges by provider+threadId even when live has conversationId', () => {
  const state = [{ id:'a', provider:'freebuff', threadId:'T1', name:'C1' }];
  const live  = [{ id:'a', provider:'freebuff', threadId:'T1', conversationId:'T1', title:'C1' }];
  assert.equal(merge(state, live).length, 1);
});
test('does not accumulate across ticks', () => {
  let out = state; for (let i=0;i<5;i++) out = merge(out, live); assert.equal(out.length, state.length);
});
test('live-only ids appear once and leave when gone', () => { /* tick1 adds id L, tick2 without L removes it */ });
test('state rows keep changedFiles from /api/state, live fields override status/lastMessage/activity', () => {});
```

### C3. Browser tests (Playwright, `page.route` fixtures — never real agents)

1. **1 s live loop:** route `/api/live` with a fixture agent; load `#agents`; in 5 s expect 4–6 live requests (±1 for jitter), 0 `/api/state` in that window beyond the initial one; `document.hidden=true` (CDP `Emulation.setPageVisibilityOverride`) ⇒ live count stops. Route `/api/live` with a 5 s delay ⇒ no request pile-up (`inFlight` ≤ 1).
2. **Agent count invariant:** after 3 fixture ticks with a renamed agent, `document.querySelectorAll('.htree-node').length === expected` and `.tree-meta` chips agree.
3. **Chat:** click `.chat-item` → `.chat-msg` appears; list scroll 200 px retained after 13 s; new message appended scrolls `.chat-messages` to bottom only when at bottom; `#chat/deepai/<id>` deep link (A4) renders the thread; composer `Enter` disabled while `send` in flight.
4. **Tree:** wheel 12× in ⇒ zoom label increases, 24× out ⇒ decreases; click node ⇒ `aria-expanded="true"` and `.htree-card` visible inside `.htree-stage` bounds (assert card rect ⊂ stage rect, the overlap bug); Escape closes; at 390 px `resize` from 700 → 390 keeps nodes inside the stage (tree-qa F1).
5. **Charts:** for each range × each provider chip × widths {390,760,1100,1440}: (a) no horizontal page overflow `scrollWidth === clientWidth`; (b) chip rects don't move on select (A8); (c) `Total in range` equals `sum(state.usageSeries.providers[*].daily)` filtered to the range (C4); (d) selecting a provider with no tokens in range shows the empty state, not an all-zero chart with a "0" peak.
6. **PWA:** `GET /manifest.webmanifest` parses; `icons[]` all 200; `start_url==='/'`, `display==='standalone'`; `sw.js` `node --check`; SW registration `controller` set after second load; `/api/state` never served from cache (assert response `Cache-Control: no-store` and SW bypass); install button hidden in standalone emulation; synthetic `beforeinstallprompt` → visible → click prompts once (A6).
7. **Console:** zero `error`-level console messages, zero `Runtime.exceptionThrown`, zero failed requests on every section at both widths.

### C4. Chart math test (pure)

`buildUsageBuckets(range, provider)` (`app.js:1680-1785`) with a fixture `usageSeries`: for `7d`/`90d`, sum of buckets must equal the sum of the provider daily rows whose UTC date ∈ window; boundary rows (exactly 7 days ago 00:00 UTC) counted once; `1d` with a session at `now - 90 min` lands in the correct hour bucket; `years` creates one bucket per distinct year. Currently the probe showed 7D total 1.269 B on 5588 vs 1.191 B on the same page minutes earlier — confirm that's just live data changing and pin the window math.

### C5. `check.mjs` additions

- `REQUIRED += 'conversations.mjs'`, `'public/sw.js'`, `'public/manifest.webmanifest'`, `'public/upgrade.css'`, `'public/pwa.js'`.
- Parse `manifest.webmanifest`; assert every `icons[].src` resolves to a file in `public/` with size > 0.
- `node --check public/sw.js` and `public/pwa.js`.
- Cross-file contract: every `href="…"`/`src="…"` in `public/index.html` exists in `public/` (catch the `manifest.webmanifest`/`upgrade.css` class of breakage before a browser hits it).
- Grep contract: `server.mjs` route list literal at `server.mjs:1030-1035` covers every `/api/` path that `public/app.js` fetches (drive from `const *_URL = "/api/…"`), and every route returns 405 with `Allow` for a wrong method.

### C6. Swarm-ready one-liners for the implementers

- A1: `server.mjs` — emit `conversationId` beside `threadId` for every agent (`textField(entry.threadId)`); `app.js fetchLive` — merge from `app.lastServerAgents` (new field, set in `loadState` after `/api/state` 200).
- A2: `conversations.mjs:350` — `if (!thread && !messages.length) return null;` **after** fetching `latest`.
- A4: `app.js openConversation` — `history.replaceState(null,'','#chat/'+provider+'/'+encodeURIComponent(id))`; extend `sectionFromHash` to split on `/`.
- A5: `renderAll` — save/restore `chat-list`/`chat-messages`/`agents-grid` scroll plus `document.activeElement`'s `data-*` key.
- A8: `upgrade.css .segmented button { min-width: 64px; flex: 0 0 auto; }`.
- B2/B3: one-line list edits.

---

## Quick matrix (priority order)

| # | Sev | Area | One-line |
|---|---|---|---|
| A1 | High (intermittent) | Agents/Tree/Chat | Live merge can append sticky duplicates and stale rows (saw 24→31); keys/map across ticks are the cause |
| A2 | High | Chat API | `/api/chat` fabricates a 200 for unknown ids |
| A11 | High | Ops | 5573 runs pre-upgrade server: new APIs + manifest + SW all 404 |
| B1 | High | Tests | smoke 81/81 green before and after the whole upgrade |
| B2/B3 | High/Med | Tests | `conversations.mjs`, `sw.js`, `pwa.js` outside syntax/runtime checks |
| A3 | Med-High | Chat send | One-line read of helper stdout; retry duplicates messages |
| A4 | Med | Chat | No deep link, reload loses the conversation |
| A5 | Med | All views | 12 s re-render drops inner scroll/focus |
| A6 | Med | PWA | Install button no-ops without `beforeinstallprompt` |
| B4 | Med | Tests | Golden token counts + fixed port make the suite machine-bound |
| A8/A9 | Low-Med | Usage | 90D chip shifts/hides when selected; 520 px chart at 390 px |
| A7/A12 | Low | Tree/Agents | Ellipsised model text has no title; 10.5 px chips; "on the left" copy |
| A10 | Low | PWA | One-time SW 404 console error, swallowed |

**Verified good:** no horizontal overflow or nameless buttons on any section at 1440/390 (5588, all sections); heading order H1→H2→H3 sane; Tree zoom/pan, node pin and card work with wheel + click (38%→240%→25%, card inside stage); charts sum exactly to `/api/state` provider totals (`2,626,797,772` = sum of 5 daily series); `/api/state` and `/api/chat` are `no-store`; SW bypasses `/api/`; drawer focus starts on Close and traps Tab; `prefers-reduced-motion` block exists (`upgrade.css:637`).
