# Scout 06 — PWA support audit (index.html, static serving, headers)

Agent: scout-06 · Date: 2026-12-16 22:5x local (17 Dec 2026 ~03:5x UTC) · Scope: read-only on app source;
the only writes were the new PWA files listed in §1, my report, and appends to `data/swarm-board.md`.

## TL;DR

- **Before my audit, Harbor was not installable at all**: there was no manifest, no service worker, no
  Apple/iOS meta tags, no install UI, and no PNG icons. The only icons were SVG (`public/harbor-mark.svg`,
  `public/icons/*.svg`).
- **This scout implemented PWA support** (see §1 status): manifest, service worker, icon generator,
  PNG icon set, `public/pwa.js` glue. It did not touch `server.mjs`, `index.html`, or `app.js`.
  **The orchestrator (lead) must add the HTML wiring in §2** — `index.html` was changed concurrently by
  other agents during this audit, so I left it to the integrator.
- **Verified end to end on the live server (http://127.0.0.1:5573) and in headless Chromium** (§5):
  manifest served, all 3 icons 200/`image/png`, SW `activated` at scope `/`, `beforeinstallprompt`
  fired and made the Install button visible, and a real page reload with the server **killed** still
  renders the full Harbor shell from cache while `/api/*` is never cached.
- **Server MIME/cache headers are already correct for PWA** (`.webmanifest`, `.png`, JS as
  `text/javascript`) and need **no server change**, with one hardening item (§4-4).
- **Tooling reality check**: ImageMagick `magick`, sharp, rsvg-convert, Inkscape, cairo — none usable;
  Python **Pillow 13.0.0 is installed**; the only usable rasterizer is the headless **Playwright
  Chromium** at `%LOCALAPPDATA%\ms-playwright\chromium-1255\chrome-win64\chrome.exe`. The generator
  script (§3) uses exactly these two and is already run and proven.

## 1. Status matrix (evidence-backed)

| Requirement | Before (audited) | Now (this scout) | Evidence |
|---|---|---|---|
| `manifest.webmanifest` | Missing, `GET`/`HEAD` → 404 | Created, served 200 `application/manifest+json; charset=utf-8`, 630 bytes | `Invoke-WebRequest /manifest.webmanifest` |
| `<link rel="manifest">` | Missing in `public/index.html` head (audit read, head lines 3-18) | **Added by another agent** at `public/index.html:14` (`href="manifest.webmanifest"`, relative) | `read public/index.html` after concurrent edit |
| Service worker | No `/sw.js`, no `navigator.serviceWorker` anywhere in `public/*.js` (grep) | `public/sw.js` created, served 200 `text/javascript; charset=utf-8`, `no-cache`; registers, activates | live CDP: `registration: activated @ http://127.0.0.1:5573/` |
| Icons 192/512/maskable | Only SVG icons exist; no PNG/ICO anywhere in the repo | `public/icons/pwa/{icon-192,icon-512,maskable-512,apple-touch-icon}.png` + generator | live fetch all 200 `image/png`; PNG headers checked 192x192/512x512 |
| Install prompt UI | No `beforeinstallprompt`/`appinstalled` listeners (grep: 0 hits) | Glue in `public/pwa.js`; button `#installBtn` exists in topbar (added by another agent, `index.html:104-107`) | live CDP: `installBtn present hidden=false disabled=false` (prompt event fired) |
| iOS meta tags | Missing | **Other agent added** (`index.html:9-12`: `mobile-web-app-capable`, `apple-mobile-web-app-capable`, `-status-bar-style=black-translucent`, `-title`) | `read` + live `--dump-dom` |
| `apple-touch-icon` link | Missing | **Other agent added** `index.html:17` → `icons/apple-touch-icon.png` (I created that compatibility copy; see §1a) | live DOM dump |
| theme-color (light/dark) | Present: `index.html:7` `#080808`, updated at runtime by `app.js:272-273` to `#f3f3f3` in light | Unchanged, no manifest media query | `app.js:272` |
| `viewport-fit=cover` | Missing: `index.html:5` is `width=device-width, initial-scale=1` (no `viewport-fit=cover`) | Not changed | read `index.html:5` |
| Server MIME | Correct: `.png`, `.webmanifest`, `.js`, `.woff2` all mapped (`server.mjs:33-54`) | No change needed | live HEAD probes |

Note: `--dump-dom` + `--virtual-time-budget` showed `apple-mobile-web-app-capable` (inserted before the
parser reaches `app.js`) but not `rel="manifest"` — that is a dump artifact of the deferred
`app.js` work; the CDP audit shows the link present in the live DOM.

### 1a. Path coupling with another agent's edits (must read before integrating)

- `public/index.html:16` links `<link rel="icon" type="image/png" sizes="192x192" href="icons/pwa-192.png">`.
  I created `public/icons/pwa-192.png` as a copy of `icons/pwa/icon-192.png` so that path 404s nowhere
  (live: 200, `image/png`, 4355 bytes, identical hash). Delete the copy and repoint the link to
  `icons/pwa/icon-192.png` if you prefer one location; **do not leave the link dangling**.
- `public/index.html:17` links `icons/apple-touch-icon.png`; created as a copy of
  `icons/pwa/apple-touch-icon.png` (live: 200, `image/png`, 2908 bytes).
- Final layout I recommend: keep only `public/icons/pwa/*.png` and set the links to
  `icons/pwa/icon-192.png` and `icons/pwa/apple-touch-icon.png`; then delete the two copies.

## 2. Remaining required changes (owner: lead / index.html + app.js integrator)

1. **Register the SW + install glue**: add `<script src="pwa.js" defer></script>` to
   `public/index.html` head next to the other deferred scripts (currently `icons.js`, `tree.js`,
   `app.js` at `index.html:22-24`). `public/pwa.js` already registers `/sw.js` and wires
   `#installBtn`, so no app.js change is needed for install.
2. **Add `viewport-fit=cover`** — change `index.html:5` to
   `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`.
   `public/mobile.css` already uses `env(safe-area-inset-*)` in 30 places (e.g. `mobile.css:202`,
   `:387`, `:959`), but without `viewport-fit=cover` those insets are always 0 in an installed
   standalone iOS window, so the new **black-translucent** status bar (`index.html:11`) would overlap
   the sticky sidebar (`mobile.css:192-206`). Applies to the futures iOS standalone mode.
3. **Injected CSS in `app.js`**: at `app.js:2331` (`applyTheme(app.theme, false)`) the live page has a
   4th-5th stylesheet with 178 rules and a 0-rule sheet (`[..., 524, 11, 178, 0]` from
   `document.styleSheets`), i.e. some agent writes CSS via JS. With `index.html` unchanged that means
   new `.install-btn` / mobile topbar rules exist only as injected CSS. Move them into `mobile.css` /
   `styles.css` so a future CSS-in-SW or CSP change does not drop them; also note `.topbar-tools` is a
   3-column grid at `mobile.css:330` (`minmax(0,1fr) auto auto`) and `mobile.css:1390`
   (`minmax(0,1fr) 44px 44px`) — the new Install button is a 4th grid child, so one of these columns
   needs to absorb it or the Sync label will be squeezed.
4. **iOS manual-install hint (optional, recommended)**: Chrome never fires `beforeinstallprompt` on
   iOS Safari. If `#installBtn` should do something on iOS, detect
   `navigator.userAgent` / `!('onbeforeinstallprompt' in window)` and show a one-line note
   (Share → Add to Home Screen) instead of leaving a dead button. Current `pwa.js` hides the button
   after a declined/failed prompt and remembers it in `localStorage['harbor.install.dismissed']`.

## 3. Files created by this scout

| File | Purpose | Verified |
|---|---|---|
| `public/manifest.webmanifest` | `id:/`, `name/short_name: Harbor`, `start_url:/`, `scope:/`, `display:standalone`, `background_color/theme_color:#080808`, 3 icons (192 any, 512 any, 512 maskable) | parses as BOM-less JSON (`node JSON.parse`), served with correct MIME |
| `public/sw.js` (2976 B) | versioned cache `harbor-shell-v1`; precaches 12 shell URLs; navigation network-first with cached `index.html` fallback; static network-first + cache fallback; **`/api/*` and `/sw.js` are never intercepted** | `node --check`; **live offline test passed** (§5) |
| `public/pwa.js` (2129 B) | registers `/sw.js` (`scope:'/'`, `updateViaCache:'none'`), defers `beforeinstallprompt`, shows/hides `#installBtn`, `appinstalled` cleanup, dismissal memory | `node --check`; live CDP: button visible only after the event |
| `scripts/make-pwa-icons.mjs` | deterministic icon generator (headless Chromium renders `harbor-mark.svg` at 1024 px, Pillow LANCZOS downscale to 192/512/512/180; falls back to Chromium resize if Pillow is absent; validates PNG IHDR size + signature) | ran successfully in the repo (`node scripts/make-pwa-icons.mjs`) |
| `public/icons/pwa/icon-192.png` (4355 B), `icon-512.png` (12596 B), `maskable-512.png` (7798 B, glyph at 62 % → inside the 80 % maskable safe circle), `apple-touch-icon.png` (2908 B, 180 px, **opaque** `#f2f2f2` so iOS does not render a black tile) | icon set | visually inspected; served 200 |
| `public/icons/pwa-192.png`, `public/icons/apple-touch-icon.png` | compatibility copies for the paths another agent already linked (`index.html:16-17`) | byte-identical, live 200 |

Note: `scripts/` is a new directory in the root. `check.mjs` only touches `.mjs` outside `data/` and
`node_modules/` — `node check.mjs` syntax-checks `scripts/make-pwa-icons.mjs` as well (it is valid).

## 4. Server / header findings (`server.mjs`)

1. **No PWA gaps remain in `serveStatic`** — `server.mjs:926-1011`.
   - `.webmanifest → application/manifest+json; charset=utf-8` (`server.mjs:52`), `.png → image/png`
     (`server.mjs:41`), JS `.mjs/.js → text/javascript; charset=utf-8` (`server.mjs:36-37`),
     `.woff2 → font/woff2` (`server.mjs:48`). Live: `/sw.js` → `text/javascript`, `/manifest.webmanifest`
     → `application/manifest+json`, icons → `image/png`.
   - `NO_CACHE_EXTENSIONS = {.html,.htm,.js,.mjs,.css}` (`server.mjs:55`) → `Cache-Control: no-cache`
     (`server.mjs:988`). This is what makes SW updates safe: a new `sw.js` is revalidated on every load.
   - HEAD works for PNG/SVG/manifest (`Content-Length` set, stream skipped) — required by
     `cache.addAll`/manifest icon probes.
2. **`sw.js` is treated as JS** → `no-cache`, correct. **Do not** add it to a long-lived cache rule.
3. **Manifest & icons get `public, max-age=300`** (`server.mjs:988`). With `start_url:'/'`, a manifest
   edit can take up to 5 min to reach the browser install UI. Acceptable; if you want it instant, add
   `.webmanifest` and the PWA icon paths to the `no-cache` set. **No change required for correctness.**
4. **Hardening (Low)**: `GET /` (and `/api/*`) send no security headers beyond `nosniff`
   (`server.mjs:990-995`). Suggested static-response additions: `Cross-Origin-Opener-Policy: same-origin`,
   `Cross-Origin-Resource-Policy: same-origin`, `Content-Security-Policy: default-src 'self';
   img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self';
   font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'`. **`script-src 'self'`
   breaks the page today** because of inline markup in `public/index.html`/`app.js` (verify before
   shipping; `'unsafe-inline'` needed only for the current injected CSS from §2-3).
5. **Info (by design, no fix)**: `server.listen(PORT, '127.0.0.1')` (`server.mjs:1058`, README) means the
   installed PWA only works on this machine. Chromium requires a secure context; `127.0.0.1`/`localhost`
   counts as one (verified: `window.isSecureContext === true`, SW registered). If Harbor is ever opened
   as `http://<lan-ip>:5573`, SW registration is refused and the page is not installable — document that.
6. **Info (not my area)**: at audit time `app.js:4` had `POLL_MS = 12000` (the request asks for 1 s
   refresh) and `app.js:2313` `window.setInterval(autoLoad, POLL_MS)`. Re-check after the poll change:
   a 1 s poll means ~3 `GET /api/state`+`/api/connections` per second with the current double fetch in
   `loadState` (`app.js:2045-2052`). The SW deliberately never caches these, so it adds no load.

## 5. Test evidence (commands actually run)

Live header probe (PowerShell):

```powershell
Invoke-WebRequest http://127.0.0.1:5573/manifest.webmanifest    # 200 application/manifest+json; charset=utf-8, 630 B
Invoke-WebRequest http://127.0.0.1:5573/sw.js                   # 200 text/javascript; charset=utf-8, no-cache, 2976 B
Invoke-WebRequest http://127.0.0.1:5573/icons/pwa/icon-512.png  # 200 image/png, 12596 B
```

Browser audit (headless Playwright Chromium + CDP, live server, real `index.html`):

```
manifest link:    http://127.0.0.1:5573/manifest.webmanifest
manifest fields:  Harbor | / | standalone | 192x192/any image/png; 512x512/any image/png; 512x512/maskable image/png
icons reachable:  200 image/png, 200 image/png, 200 image/png
sw registered:    activated @ http://127.0.0.1:5573/
install button:   present hidden=false disabled=false text=Install
display-mode:     false
theme-color:      #080808
```

Offline test (throwaway fixture server on 5712 serving the **real** `public/` tree, then killed;
profile fresh per run):

```
ONLINE  h1: Overview | title: Harbor | controller: true | registration: activated
ONLINE  cached shell count: 12 | api cached: false
OFFLINE h1: Overview | title: Harbor | controller: true | registration: activated
OFFLINE cached shell count: 12 | api cached: false      (stylesheet rules still applied: 524 …)
```

## 6. Manual test steps for the lead / user

1. Open http://127.0.0.1:5573 in Chrome/Edge → address bar shows the install icon; the **Install**
   button is visible in the topbar without a reload-required banner.
2. Click Install → Harbor opens as a standalone window; the button disappears (`appinstalled`).
3. `chrome://serviceworker-internals` or DevTools → Application → Service workers: `sw.js` is
   `activated`, scope `/`; Cache Storage contains `harbor-shell-v1` with ~12 entries and **no** `/api/*`.
4. Application → Manifest: name, icons (no warnings, no maskable warning), `standalone`.
5. Stop the server (`Ctrl+C` in its console), reload the installed/first window → the full shell still
   renders ("Harbor" + sidebar) with the error banner from app.js ("No response from the local server");
   start the server again → reload → data returns without a SW update cycle.
6. After editing `public/app.js`, reload once → the new file is used (network-first); `curl -I` shows
   `Cache-Control: no-cache`.
7. iOS Safari (if reachable): Share → Add to Home Screen → icon shows `apple-touch-icon.png` (no black
   tile); once `viewport-fit=cover` is added, the header sits under the status bar without overlap.

## 7. Bug notes for other scouts (also on the board)

- `server.mjs:988` static cache policy is `no-cache` for JS/CSS and `max-age=300` for PNG/`.webmanifest` —
  any agent adding a build step (e.g. a CSS bundle) must extend `NO_CACHE_EXTENSIONS`.
- `app.js` injects a 178-rule stylesheet at runtime (observed via `document.styleSheets` on the live
  page). If that sheet's `.install-btn` / mobile grid rules are CSS-in-JS only, they are invisible to
  `mobile.css`/`styles.css` reviewers and to the SW precache.
