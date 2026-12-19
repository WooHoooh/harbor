# Scout 02 — Tree: vertical layout, card placement, last AI message

Date: 2026-12-17. Mode: read-only. I edited no app source, data file, or server. I only read files, made GET requests to `http://127.0.0.1:5573`, and appended to `data/swarm-board.md` with `fs.appendFileSync`.

Files read: `public/tree.js` (2197 L), `public/tree.css` (1067 L), `public/app.js` (2338 L), `public/index.html`, `public/styles.css:1651-1711`, `public/mobile.css:85-168`, `server.mjs:405-507`, `collectors/deepai.mjs:1-60`, `docs/tree-qa.md`, `docs/live-agents.md`.
Live evidence: `GET /api/state` at 2026-12-17T03:36:28Z → 200, 164 405 bytes. Parsed it in Node.

I never ran a browser. All pixel math below comes from the layout constants in `tree.js` and `tree.css` plus live agent data.

---

## 0. Where the Tree code lives

| Piece | Location |
|---|---|
| Script/style load | `public/index.html:14` (`tree.css`), `:16` (`tree.js`, deferred, before `app.js` `:17`) |
| Mount | `public/app.js:1180-1205` `buildTreeView` → `window.HarborTree.mount(host, treeState(), treeOptions())` at `:1199` |
| Update on poll | `public/app.js:1207-1211` `updateTreeView` → `treeController.update(treeState(), treeOptions())` at `:1209` |
| Options / Buffy root | `public/app.js:1141-1159` `treeOptions()`. It hardcodes `cwd: "C:/Users/flsyz/fdash"` (`:1142`), `chatUrl: "freebuff://open"`, `codeUrl: "vscode://file/" + cwd`. |
| Data | `public/app.js:1136-1139` `treeState()` → `sessionAgents()` (`:293-298`) drops local-process rows |
| Layout math | `public/tree.js:699-808` `computeWideLayout`, `computeCompactLayout`, `computeLayout`. Hardcoded constants at `:700-705`, `:760-770`. |
| Node build | `public/tree.js:1234-1259` `buildGroupHead`, `:1261-1321` `buildNode` |
| Card build | `public/tree.js:1587-1693` `renderCard`, `:1726-1769` `addAgentFacts`, `:1839-1893` `positionCard` |
| Render | `public/tree.js:1131-1170` `render` (full `replaceChildren` every call) |
| Stage size | `public/styles.css:1676` `.tree-host .htree { height: clamp(520px,68vh,780px) }`, `:1705` mobile `min(72vh,660px)` |

The Node key is `<provider>:<suffix>` (`server.mjs:418,452`). An example from the live data: `deepai:mcp:fbf4eb4c-ecfa-4b98-8cd9-49eb29b97e38`.

---

## 1. What is actually wrong today (evidence)

### L1 — The layout is horizontal, so it always shrinks and scrolls (severity: high)

`computeWideLayout` (`tree.js:699-757`) stacks *groups vertically* (`groupTop = lastY + 56`, `:726`) while *agents stack vertically inside a group* (`index * nodeGap`, `:711`). The root sits in the middle-left (`rootX 176`, `rootY = worldH/2`, `:747-748`). So the "tree" is a column of stacked runs, not a top-down tree.

The `fit()` scale is `min((w-32)/worldW, (h-32)/worldH)` clamped to `[0.25, 1.2]` (`tree.js:1923-1926`). Since `worldH` grows with the agent count, more agents means a smaller scale. Live simulation, Node script over the live state:
```
providers 2 agents 19
  DeepAI   n=15  row0 y=0..1114
  Freebuff n=4   row0 y=1144..1444
contentH 1444 | worldH 1524 | worldW 1040 | fitScale 0.438
```
**Result: the 19 real agents render at 44 % zoom.** Text at 13.5 px becomes about 5.9 px, which is why facts look cramped. The `nodeGap` of 74 is also oversized for compact rows.

The faint "branch" curves (`:1435-1437`) all originate at `railX 436` and terminate at `nodeX-23 = 583`, and each one is drawn as a separate curved trunk from the root. That is the picture in the user's screenshot: a right-hand column of labels with curves crossing empty space. The header (`:1234-1259`) sits at `railX-10 = 426`, and the node spans 584→1032 (`:1279`). **No two elements share an x-axis** (board note: "Column misalignment").

### L2 — The card overlaps nodes (severity: high)

`positionCard` (`tree.js:1839-1893`) works in *scale-independent screen pixels* (the card lives in `.htree-stage`, not inside `.world`, and `tree.css:669-693` places it with `position:absolute`). Meanwhile `anchorRect` and the obstacle scan (`:1850`, `:1864-1879`) come from scaled `.htree-node-copy` rects. Four concrete holes:

1. **The obstacle scan only considers "copies"** (`.htree-node-copy`, the root copy). It ignores `.htree-node-dot` (44 px circles, `tree.css:402-415`), group headers and edges. Nodes are x 584→1032 in wide mode. A card opened at the right edge lands at `xRight = anchorRight + 18` clamped to `stageWidth - w - 12` (`:1856-1862`), which is **on top of the node column**, and it overlays nodes within ±172 px vertically (344 wide / 2).
2. **The "obstacle" maths cannot prevent overlap** (`:1874-1883`). `obstacle` = the nearest copy *below* the anchor. Then `y = min(y, obstacle-8-cardH)`, and if the card does not fit above, `y = obstacle+8`. Both clauses place the card directly adjacent to the obstacle it was meant to avoid, and nothing stops it covering the node while that node is still under the cursor.
3. **The tallest-overlap path uses `cardHeight` from `offsetHeight`**, but the card is `overflow:auto` with `max-height`. When it is clipped, `:1882` uses the clipped height.
4. **Zoom changes free**: `applyTransform` (`:1911-1917`) calls `positionCard` on every pan and zoom step. So panning slides cards over whichever nodes the user is moving.
5. **Pin does not stop the card from moving.** `update()` (`:1103`) re-renders the card every poll, and `:1117-1119` `applyTransform()` re-positions it on every pan/zoom, so a pinned card slides over other nodes while the user pans.

I could not produce a screenshot (no browser tool), but the geometry above is exact and reproducible: at 1440 px stage width, a card for a mid-column node at y≈0.44·y_world sits over its neighbours.

### L3 — Cramped facts (severity: medium)

- The card facts grid is `grid-template-columns: 78px minmax(0,1fr)` inside a 344 px card (`tree.css:669-672`, `:817`), and mobile is 72 px (`tree.css:1055-1057`). Facts like "Last active", "Working dir", "Thread" get a 3-line wrapped value.
- The mono sub-lines have no line clamp (`tree.css:890-903`). A `cwd` of `C:\Users\flsyz\fdash` is fine, but a transcript path from `app.js:1138` / `server.mjs` (e.g. `--C-Users-flsyz-afterflow--/…/session.v4.jsonl.zstd`) becomes 3-4 wrapped lines.
- In the node row, `htree-node-meta` is `white-space:nowrap; overflow:hidden` (`tree.css:517-527`) with no `text-overflow` on the container. The visible meta is `running · DeepSeek V4.1 Flash 1017 · max effort`, which is 47-49 chars (measured by script), but the copy column is ~320 px wide at scale 1 and 0.438 at today's fit. It **clips with no ellipsis and effectively disappears.**
- The crate `htree-group-head` has `max-width:170px` on the name (`tree.css:360-368`) with count after it, so "1 agent · 1 running" wraps for long provider names.

### L4 — Whole subtree is rebuilt every poll (severity: high with the 1 s refresh)

`updateTreeView` (`app.js:1207-1211`) calls `update()` on every `renderAll`. `update()` (`tree.js:1036-1120`) runs `this.render()` (`:1082`), which does `world.replaceChildren(edges.svg, layer)` (`:1165`) after building fresh node/head/SVG elements. `POLL_MS = 12000` today (`app.js:4`). **At 1 s this means 19 nodes + 2 headers + ~40 edge paths rebuilt every second**, with `htree-node-in` animation replaying on new ids only (`tree.css:548-550`), so stable, but a 60 ms CPU spike per second and loss of focus/hover (`:1080`).

### L5 — Hover card dropped by the poll (severity: medium)

`update()` forces `this.hoverId = null` (`:1080`) and only restores it if `hoverButton.matches(":hover")` in the same frame (`:1092-1097`). If the pointer is on the card (not the node) at poll time, the card is restored only because `:1100-1104` falls back to `previousCardId`. That fallback pulls the card back even after the pointer left, until the next hide timer. Result: flicker at 1 s, and a stale card in some orderings.

### L6 — Hardcoded machine paths and an always-present Code link (severity: medium, portability)

- `app.js:1142` `const cwd = textValue(dataRecord().cwd) || "C:/Users/flsyz/fdash";` and `:1152` `codeUrl: "vscode://file/" + cwd`. These run even when `/api/state` has no `cwd` (today it does: `"cwd":"C:/Users/flsyz/fdash"`).
- `server.mjs:435,469,502` sets `codeUrl: vscode://file/${cwd}` on **every** session agent. `app.js:1157` `codeHref` returns it, so the tree's disabled "No code link reported" state can never appear, and every Code button points at the same folder.
- `treeOptions()` builds a new object every poll containing a *new DOM SVG node* (`window.harborIconSvg(...)`, `:1150`). `mergeOptions` (`tree.js:680-697`) copies it. This invalidates the card signature (`JSON.stringify` at `:1596-1601`) semantically but not structurally, so it only wastes allocations.

### L7 — Dead / contradictory state

- `docs/tree-qa.md` F2/F3 claim `touch-action:none` and no pinch from nodes. **Stale**: `tree.css:95` is now `touch-action: pan-y`, and `tree.js:1991-2003` tracks touches that start on nodes.
- `docs/tree-qa.md` F1 (compact re-layout on width change): **fixed** at `tree.js:973-989`.
- `mobile.css:92-100,157-167` still list non-existent `.tree-shell/.tree-view/.tree-panel/.tree-toolbar/.tree-legend` (low, cleanup only).
- `tree.js:1236` reads `this.layout.compact` inside `buildGroupHead` while `render()` already passes `layout`. Harmless today, risky when layout gets split into two passes.

### L8 — Live data has no "last AI message" field (severity: high for the feature)

A live session row (`Scout 02`, from `/api/state`):
```
{"id":"deepai:mcp:fbf4eb4c-…","name":"Scout 02: Vertical Tree + formatting","provider":"deepai",
 "model":"deepseek-v4.1-flash","modelName":"DeepSeek V4.1 Flash 1017","effort":"max",
 "status":"running","task":"Scout 02: Vertical Tree + formatting","role":"Swarm agent",
 "cwd":"C:\\Users\\flsyz\\fdash","runtime":"DeepAI Code desktop (local)","startedAt":"2026-12-17T03:35:24.878Z",
 "threadId":"mcp:fbf4eb4c-…","chatUrl":"t3-thread://v1/mcp:fbf4eb4c-…","codeUrl":"vscode://file/C:/Users/flsyz/fdash"}
```
No message, preview, `updatedAt`, or `lastAi` field exists. `server.mjs` and `collectors/*.mjs` expose **no** text (`grep` for `lastText|assistantText|lastAssistant` → 0 matches; `collectors/deepai.mjs:5-6` says "no message text is exposed"). Also note `server.mjs:431` **omits `updatedAt`** for DeepAI agents, so `tree.js:549` falls back to `startedAt` → every DeepAI row shows "N m ago" since start, not since last activity.

**Source that exists and is cheap to read** (verified by Node script):
- DSH: `~/.deepai-code/userdata/deepai/dsh/sessions/<proj>/<thread>/session.v4.jsonl.zstd` → 106 files, 77.6 MB. Records `{"type":"assistant/message","time":<ms>,"data":{"message":{"content":[{"type":"text","text":…},{"type":"tool-call",…}]}}}`. The last *text* block of the newest record is what the user sees as the last AI message. Example from a live Scout transcript: `"I'll start by reading the swarm board and orienting in the codebase."` Variant in other sessions: `content: []` with `data.meta.blocks`/`replayState.response.blocks` (tool-only turn), so handle `content` missing text.
- Timing: `zstdDecompressSync` of the largest DSH file (7.8 MB → 18 534 lines) takes **71 ms**. The largest pi file is 89.9 MB (126 ms). A naive 1 s rescan of all 149 files is **not** viable; it needs caching (below).

---

## 2. Target design: vertical top-down tree

### 2.1 Structure

```
                       ┌───────────────┐
                       │  ◐  Buffy     │   root, centered, top
                       │  Orchestrator │
                       │  19 · 19 run  │
                       └───────┬───────┘
                               │ trunk (class htree-trunk)
              ┌────────────────┼────────────────┐
        ┌─────┴─────┐                    ┌─────┴─────┐
        │ ◇ DeepAI  │   band 1           │ f Freebuff│   band 2 (beside, not below)
        │ 15 agents │                    │ 4 agents  │
        └─────┬─────┘                    └─────┬─────┘
         ┌────┴────┐                       ┌───┴───┐
         │● Scout 02│──(bus rail)──────    │● F1   │
         │ …title   │                       │ …     │
         └────┬────┘                       └───┬───┘
              │ last AI text (2 lines)          │
         │● Scout 01│                           │● F2
```

- **Root** at the top, horizontally centered in the content column.
- **Bands** of provider groups below it, in `groupAgents` order (`tree.js:643-652`, already provider-ranked then alphabetical). A band holds up to `bandMax` groups *side by side*. The agent rows keep the current behaviour: agents stacked **vertically under the group header**.
- A **shared vertical bus** per band at `band.left + HEADER_W/2` feeds each group header; each group has its own **vertical rail** for its agent rows.
- **Horizontal-first** (bands side by side) beats one giant vertical column: one column of 21 rows (19 agents + 2 headers) needs 21·70 + spacing ≈ 1 450 px (see §2.3), which still forces ~0.45 scale at 700 px. Two bands put DeepAI (15 rows) and Freebuff (4 rows) side by side, so the world is about 1 216×1 190 and fits at ~0.56. On phones (compact) the design falls back to one column, which is what phones already do.

### 2.2 Layout model (replacement for `computeWideLayout` / `computeCompactLayout`, `tree.js:699-808`)

New `computeVerticalLayout(groups, stageW, stageH)` returns:
```js
{
  compact, worldW, worldH,
  root: { cx, top, width, height },
  bands: [{ x, y, w, h, groups: [{
      key, headerY, headerX, headerW, railX, firstY, lastY, centerY,
      rows: [{ agent, y, height, left, width }]
  }] }]
}
```
Constants (all in one block so they are tunable):

| Const | Value | Why |
|---|---|---|
| `ROOT_H` | 96 | 56 dot + 2 text lines + padding |
| `ROOT_TO_BAND` | 44 | room for the trunk fork |
| `BAND_GAP` | 56 | vertical space between bands |
| `GROUP_GAP` | 32 | space between group headers in a band |
| `HEADER_H` | 26 | group label |
| `HEADER_TO_FIRST` | 18 | stub to first dot |
| `ROW_MIN` | 56 | 40 dot + 2 text lines (title + meta) |
| `ROW_WITH_PREVIEW` | 84 | adds 2 preview lines under the title |
| `ROW_BASE_GAP` | 8 | dark space between cards (see risk R1) |
| `ROW_GAP` | max(ROW_BASE_GAP, dot+halo − min(rowHprev,rowHnext)) | enough clearance for the 58 px live halo |
| `MIN_COL` | 312 | node column incl. text; 4-word titles at 13.5 px ≈ 280 px |
| `RAIL_W` | 28 | header mark + gap |
| `NODE_X_OFF` | 1 | see R3 (CSS half-pixel) |

**Row stack (mandatory rule):** each group's cursor starts at `firstY = headerY + HEADER_H + HEADER_TO_FIRST`. For each agent: `rowH = hasPreview ? ROW_WITH_PREVIEW : ROW_MIN`. Then `y_i = cursor + rowH/2` (the **dot center**, matching `buildNode`'s `y-22` convention, `tree.js:1278`), and `cursor = y_i + rowH/2 + gapTo(i, i+1)`. This is the only place heights are decided; `buildNode` and `buildEdges` both consume `rowH`/`y_i` from here, so they cannot disagree.

**Banding:** pick `bandMax` = the largest k in 1..groups.length such that both hold:
`bandWidth(k) = k·(RAIL_W + MIN_COL) + (k-1)·GROUP_GAP ≤ stageW/scaleTarget - 2·PAD` and `bandHeight(k) ≤ BAND_MAX_H` (0.92 × stage height).
- For today's data: `bandWidth(2) = 2·(28+312) + 32 = 712 ≤ 1440/0.8 - 64 = 1736`, so 2 groups per band. The DeepAI band is `26+18+15·64+8 ≈ 1 010` tall, above `0.92·700 = 644`, so `BAND_MAX_H` drops it to 1 group per band on a 700 px stage. That is the R4 scroll case, not a bug: the user pans or scrolls instead of reading 5 px text. `BAND_MAX_H` only gates *legibility*.
- Rows are never reordered by band (the order is `normalizeAgents`' sort at `tree.js:592-596`: running first, then newest).

**Vertical routing** (`buildEdges`, `tree.js:1350-1450`, wide branch):
- Root bottom `(root.cx, root.top+root.height)` → `V` to `root.bottom + 22`.
- That point → horizontal bus to each band center → `V` down to `band.y` → each group header: `M bandCenterX busY V headerY`.
- Group header → per-group rail `M railX headerY+8 V lastY`.
- Rail → row: `M railX y H nodeLeft-1`.
- Use **sharp orthogonal paths** (`V … H …`), not the current cubic `C` (`:1425-1427`, `:1435-1437`). Rounded corners via `stroke-linejoin: round`. This reads like a real org chart and removes the crossing curves in the screenshot.
- Compact (single band): root → trunk → each header like the current compact code (`:1396-1420`), which is already top-down and aligned (rail 88, header left 88, node left 92). Keep it.

### 2.3 Fit and scroll policy (risk-laden, so spell it out)

- **Wide mode** stays `fit()` (pan/zoom canvas), but with a **minimum readable scale** `MIN_READABLE = 0.8`. If `fitScale < MIN_READABLE` and the content fits vertically at `MIN_READABLE`, fit to *width only* (`scale = min(1, (w-32)/worldW)`), anchor the root at the top (`y = -8`) and let the user pan down a **vertically scrollable** tree instead of a 6 px unreadable one.
- **Compact mode**: no world scaling at all (`s = 1`). Set `.htree { height: auto }` (override `styles.css:1676,1705` with `.tree-host .htree.is-compact`) and let `.htree-stage` grow to `worldH`, with page scroll. This kills the "max(0.7)" zoom coupling in `resetView` (`tree.js:1939-1947`) and the 72 vh page trap on phones.
- Fit target becomes `(w-32)/worldW` only when the world *fits* by height; otherwise width-fit. Never auto-fit to below 0.8 while content is readable at 0.8+.

### 2.4 Card placement that cannot overlap a node

Replace `positionCard` (`tree.js:1839-1893`) with a **dock**, not a floating overlay:

1. **Wide + stage ≥ 1 200 px**: place the card in a *reserved right gutter*. `PAD_RIGHT = 360` is subtracted from `stageW` inside the layout (`availableW = stageW - 360`), so the tree compacts *before* the card opens. The card is `position: sticky`-like at `top: pad` in the gutter. Because layout width already excludes it, no node can be under it.
2. **Wide + stage < 1 200 px**: the card becomes a **right sheet that shrinks the stage**. `render()` already knows the card is open (`this.cardActiveId`), so pass `gutter = this.cardActiveId ? 344 : 0` into `computeVerticalLayout` and re-layout on open/close (cheap because the layout is pure math). The card never floats over the world.
3. **Compact / < 640 px** (already `CARD_SHEET_WIDTH`, `tree.js:11,1842`): keep the bottom sheet (`tree.css:695-703`), which is the current correct behaviour. Add `.htree-stage { padding-bottom: 60vh }` while open so the selected row can scroll above the sheet. Today it can be hidden behind it.
4. Delete the obstacle heuristics `:1864-1883` entirely; they cause misplacement (L2) and become dead code once the gutter exists.

### 2.5 Last AI message beneath the title

**Data contract (for server owners — I did not change it):** add to each agent record:
```
lastAi: { text: string, at: ISO, kind: "text" | "tool", tool?: string } | null
```
Example: `lastAi: { text: "Now I'll write the report.", at: "2026-12-17T03:38:55.600Z", kind: "text" }`.

**Extraction** (server side, cached as required):
- DSH `session.v4.jsonl.zstd`: the last record with `type === "assistant/message"` whose `data.message.content` has a `type === "text"` block gives `text`. If the newest assistant record has only `tool-call` blocks, fall back to the last assistant text in that file and set `kind:"tool"` with `tool = last call name`.
- pi `.jsonl`: same shape through the usage scanner (`collectors/deepai-usage.mjs` already walks these files). Bounded tail: read only the last ~256 KB of each file and scan backwards, so 90 MB files never get decompressed whole.
- Freebuff: prefer the CLI's `log.jsonl` last assistant event (the board warns that `03-36-02.637`/`03-36-05.343` folders only have `log.jsonl`; the real chat folders are `03-36-07.905Z`/`.907Z`), other providers return `null`.

**Caching:** a 15-30 s `lastAiCache` keyed by (file path, mtime, size), refreshed off the request path like `live.mjs` is. Do **not** rescan on the 1 s poll: 71-126 ms per large file × 149 files is > 1 s (measured).

**Rendering in `buildNode`** (`tree.js:1261-1321`, build-only change):
```js
if (agent.running && agent.lastAi && agent.lastAi.text) {
  copy.appendChild(el("span", "htree-node-last",
    oneLine(agent.lastAi.text, 120)));            // single line, CSS -webkit-line-clamp: 2
}
```
- Place it **after `.htree-node-name`, before `.htree-node-meta`**. The title is the primary line; the last message is the secondary. Put it between title and meta so the design reads "name / what it last said / status · model".
- CSS: `display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; font-size:11.5px; color:var(--htree-text-2); line-height:1.4`. Use that rather than `white-space:nowrap`, because the user asked for an AI message, not a token.
- **Normalize** before clamping: collapse whitespace (`/\s+/g→" "`), strip markdown fences/backticks, cap at 240 chars, so a `read`-tool preview or a JSON dump (271 chars for my own `pwsh` command, measured) never dominates.
- Use `ROW_WITH_PREVIEW` height from §2.2 *only* for rows that will render a preview. This keeps existing 56 px rows unchanged and avoids a whole-tree reflow when one message arrives.
- **Stale marker:** prefix with `el("span","htree-node-last-age", relativeTime(agent.lastAi.at))` using `tree.js:173-188`; the 1 s refresh makes it live for free.
- **Card fact:** add `Last message` to `addAgentFacts` (`tree.js:1726-1769`) as a full-width fact (span both grid columns: `tree.css` `.htree-fact-value.is-wide { grid-column: 1 / -1 }`), with the full text and `<time>`.

**Compact:** same element; the clamp is shortened to 1 line and the age is hidden (see §2.6).

### 2.6 Compact/mobile behaviour

- **One column**, `s = 1`, no wheel-zoom. Fit by width only if `worldW > stageW`. Full-page vertical scroll (§2.3).
- **Rows**: dot 36, title 13 px 1-line, meta **reduced** to `status · model` (drop `effort`, `tree.js:1300-1307`) with `text-overflow: ellipsis` on `.htree-node-model` (`tree.css:541-546`) *and* `min-width:0` on `.htree-node-state` so the state never gets squeezed.
- **Preview**: 1 line, hidden below 360 px.
- **Group header** becomes a *sticky* label: `position: sticky; top: 0` inside the scrolling stage so long DeepAI runs keep their context.
- **Controls**: move the zoom cluster (`tree.js:870-889`, `tree.css:607-619`) to a 2-button row (Fit + a "N running" chip). Wheel and pinch zoom are unnecessary when scale is 1 and scroll is native.
- Keep `touch-action: pan-y` (`tree.css:95`) and the existing pointer tracking for nodes (`tree.js:1991-2003`). No custom pinch in compact mode.

---

## 3. Exact edit map

| # | File:line | Change |
|---|---|---|
| 1 | `public/tree.js:699-808` | Replace `computeWideLayout` + `computeCompactLayout` + `computeLayout` with `computeVerticalLayout(groups, stageW, stageH, opts{gutter, compact})`. Same return surface plus `bands`, `rows[i].height`, `root {cx,top,w,h}`, `railX(s)`. |
| 2 | `tree.js:1135-1137` | Pass `gutter = this.cardActiveId && stageW>=1200 ? 344 : 0`; also call `render()` from `togglePin`/`hideCard` when the gutter changes (2 layout passes only). |
| 3 | `tree.js:1234-1259` | `buildGroupHead` uses `item.headerX/headerW` (not `railX-10` / `320`), and `layout` param (drop `this.layout`). |
| 4 | `tree.js:1261-1321` | Node `left/top/width` from `placed.left/top/width` in BOTH modes. Add `htree-node-last` (§2.5). Compact meta pruning. |
| 5 | `tree.js:1350-1450` | Rewrite wide-edge branch as orthogonal paths from layout (`bands→headers→rails→rows`); keep compact branch, add `band` bus. |
| 6 | `tree.js:1587-1693`, `1726-1769` | Card: `Last message` fact; `is-wide` fact row; clamp sub-values; move Chat/Code to primary row (they are already). |
| 7 | `tree.js:1839-1893` | Replace `positionCard` with gutter/sheet docking; delete obstacle scan `:1864-1883`. |
| 8 | `tree.js:1919-1951` | `fit()` → width-fit when height does not fit; `resetView` compact → `s=1`, `y=0`, no zoom. |
| 9 | `tree.js:1987-2026` | Compact: ignore wheel zoom; drag only from blank stage area. |
| 10 | `tree.js:1080-1104`, `render` `1131-1170` | Persist `hoverId`/`pinId` across updates; diff nodes by `agent.raw` JSON and update in place instead of `replaceChildren` (shared with Scout 08's perf work). |
| 11 | `tree.css:166-299` (root), `324-546` (group/node), `305-322` | Root centered full-width top block (compact leftover rules `:270-299` must match). Node row grid: `.htree-node { display:grid; grid-template-columns:40px minmax(0,1fr); align-items:start }`. Add `.htree-node-last`. Ellipsis on `.htree-node-meta`. |
| 12 | `tree.css:669-703` | Card dock: `.htree-card.is-docked { top: 12px; right: 12px; bottom: 12px; width: 344px; max-height: none }`; sheet rule for compact with stage padding. |
| 13 | `tree.css:815-847` | Facts: `grid-template-columns: 92px minmax(0,1fr)`; `.htree-fact-value.is-wide { grid-column: 1/-1 }`; clamp `.htree-fact-mono`/`.htree-fact-sub` to 2 lines with `title` for the full value. |
| 14 | `tree.css:1035-1067` | Mobile: sticky `.htree-group-head`, 36 px dots, hide effort, 1-line preview. |
| 15 | `public/app.js:1141-1159` | `cwd` from `dataRecord().cwd` only (no fallback constant, or derive from `location`/server-provided `PROJECT_CWD`); drop the fabricated `codeHref` so missing links render disabled. Reuse one root icon node (memoize) instead of building SVG every poll. |
| 16 | `public/app.js:1207-1211` | Keep calling `update()` but tree.js must be diff-based (#10). Do not remount. |
| 17 | `public/styles.css:1676,1705` | Add `.tree-host .htree.is-compact { height: auto; min-height: 0; }` so phones page-scroll the tree. |
| 18 | `public/mobile.css:92-100,157-167` | Remove dead `.tree-*` selectors. |

Server `lastAi` is #16's dependency; the server owners (Scout 01/03) should ship it behind the `lastAi` key so tree.js can render it when present and degrade silently when null.

---

## 4. Layout-math risks (and how to test them)

- **R1 — Live halo clearance.** `.htree-node.is-live .htree-node-dot::after` is `inset:-7px` on a 44/40 px dot (`tree.css:465-473`): the halo is up to 58 px tall vs a 56 px row. With `pointer-events:none` it cannot *block* clicks, but it overdraws neighbouring rows. Keep `ROW_BASE_GAP ≥ 8` and reduce the halo to `inset:-4px` for rows < 64 high.
- **R2 — Half-pixel row/node convention.** Node top is `placed.y-22` (`tree.js:1278`) with the dot's visual center exactly at `placed.y`. If any branch uses the node's top edge for the rail target, the join is offset by 22 px — the current wide code's branch ends at the **center** (y), not the box edge, while the header starts at `headerY`. New layout must define one edge convention (`top = y - rowH/2`) and use it in `buildNode`, `buildEdges`, and `firstY` alike.
- **R3 — Edges emit at x = rail but the card starts at x+1.** The node's left is `nodeX-22 = 584`, but the branch ends at `nodeX-23 = 583` (`tree.js:1437`); 1 px gap is invisible today and stays invisible. Safe. Keep `nodeLeft - 1`.
- **R4 — One provider with 15+ agents.** DeepAI has 15 rows. `HEADER + 15·(64+8) ≈ 1 124 px` for that band. At 700 px viewport, height-fit forces scale ~0.62. Use the vertical scroll policy (§2.3) instead of shrinking; a 5 px font is worse than a scroll.
- **R5 — Group count × band width.** `bandMax` uses `stageW`, so a 900 px stage gets `bandMax=2` only if `712 ≤ 900-2·32+PAD` → true at scale 1 (712 ≤ 836). Re-check on resize: `onResize` (`tree.js:969-1000`) must re-`render()` when `bandMax` changes, not just when `compact` flips. This is F1 in wide mode; the current code **does not** re-render on wide width changes.
- **R6 — Sort flapping.** `normalizeAgents` sorts by `running`, then `updatedMs`, then name (`tree.js:592-596`). If `lastAi.at` becomes the `updated` source (`tree.js:549`), rows will reorder whenever an agent streams. Reorder should be **deferred**: keep node positions stable while `.htree.is-streaming` for a 2 s quiescence window, or sort by `startedAt` only and show `lastActive` as text. Otherwise rows swap every second and the preview jumps.
- **R7 — Preview text with newlines/HTML.** `el(..., text)` uses `textContent` (`tree.js:115-120`), so HTML is safe; but a preview containing `\n\n\n` breaks the clamp into a blank block. Normalize whitespace in `normalizeAgents` (`tree.js:537-598`), not in CSS.
- **R8 — Card gutter + fit double-shrink.** When the gutter opens the stage narrows *and* the card reserves 344 px; if `fit()` also runs, the tree can shrink twice. Compute `availableW` once in `render()`, then `fit()` against it, and never re-fit inside `applyTransform`.
- **R9 — `worldHeight` clamp vs `.htree` height.** `computeWideLayout` uses `Math.max(620, stageHeight, contentH+80)` (`tree.js:730`). With auto height in compact (`styles.css:1705`) `stageHeight` becomes `0` on first render (no layout yet), so compact must compute `worldH` from content only (`:793` already does). Keep that branch.

---

## 5. Recommended sequencing

1. Layout replacement (#1-#5) — biggest visual win; fixes column misalignment and 44 % zoom.
2. Card docking (#7, #12) — removes overlap permanently; delete the obstacle heuristics.
3. Facts/formatting (#4, #6, #13) — cramped card and clipped meta.
4. Preview plumbing: server `lastAi` + cache (Scout 01/03), then tree #4 rendering.
5. Diff-based render (#10) before the 1 s poll lands, else the poll fights every hover and animation.
6. Compact polish (#14, #17) last, on a real narrow viewport.

## 6. Quick matrix

| Item | Status today | Evidence |
|---|---|---|
| Vertical top-down tree (root top, provider bands, agents stacked) | Not implemented (horizontal stack, root mid-left) | `tree.js:699-757`, `:747-748` |
| Readable scale with 19 agents | 0.438× fit | Node sim over live `/api/state` |
| Card never over nodes | Violated (side-clamp lands on the column; obstacle logic nearby) | `tree.js:1856-1883` |
| Compact aligned | Already aligned (rail 88/left 92/header 88) — keep | `tree.js:759-808`, `:1273,1236` |
| Facts cramped | 78 px label col, no clamp, meta clips without ellipsis | `tree.css:817,890-903,517-527` |
| Last AI message under title | No data today, but cheap per-session source exists | live `/api/state`; DSH transcript probe (71 ms/full file) |
| 1 s poll compatibility | Full rebuild every update + hover drop | `tree.js:1082,1165,1080-1097` |
| Mobile page scroll | Possible (pan-y) but 72 vh cap + 0.7 zoom floor | `tree.css:95`, `tree.js:1939-1947`, `styles.css:1705` |
