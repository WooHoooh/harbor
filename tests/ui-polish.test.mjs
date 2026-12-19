#!/usr/bin/env node
// Checks for the polish pass: token bars, screenshot-stable views, visualizer
// stacking, media widget resilience, cover art wiring and the test PIN.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (name) => readFileSync(join(ROOT, name), 'utf8');
const app = read('public/app.js');
const styles = read('public/styles.css');
const upgrade = read('public/upgrade.css');
const uiRefresh = read('public/ui-refresh.css');
const analyticsCss = read('public/overview-analytics.css');
const polish = read('public/polish.css');
const vantaCss = read('public/vanta-bg.css');
const audioCss = read('public/audio-bg.css');
const index = read('public/index.html');
const server = read('server.mjs');

function block(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'));
  assert.ok(match, `expected CSS block ${selector}`);
  return match[1];
}

test('provider token bars are scaled to their share of all tokens', () => {
  const make = app.slice(app.indexOf('function makeTokenBar'), app.indexOf('function breakdownValue'));
  assert.match(make, /function makeTokenBar\(parts, ariaLabel, wide, share\)/);
  assert.match(make, /token-bar-fill/, 'segments must sit in a sized fill wrapper');
  assert.match(make, /fill\.style\.width\s*=/, 'fill width must carry the provider share');
  assert.match(make, /clamp\(share,\s*0,\s*1\)/);

  const overview = app.slice(app.indexOf('const usage = createPanel({ title: "Token usage"'), app.indexOf('function changedFileList'));
  assert.match(overview, /const grandTotal = Math\.max\(0, toNumber\(tokenTotals\.total\) \|\| 0\)/);
  assert.match(overview, /const share = grandTotal > 0 && item\.total !== null \? clamp\(item\.total \/ grandTotal, 0, 1\) : 1/);
  assert.match(overview, /shareText/);
  assert.match(overview, /makeTokenBar\([^;]*ariaLabel, false, share\)/, 'provider bars must receive the share');
  assert.match(overview, /makeTokenBar\(parts, "Overall token breakdown", true\)/, 'overall bar still fills the track');

  const fill = block(styles, '.token-bar-fill');
  assert.match(fill, /display:\s*flex/);
  assert.match(fill, /min-width:/);
  assert.doesNotMatch(block(styles, '.token-bar'), /\bgap:/, 'the gap belongs inside the fill, not the empty track');
});

test('views, cards, bars and trend lines render without entrance animations', () => {
  assert.doesNotMatch(styles, /\.view\s*\{\s*animation:\s*harbor-view-in/);
  assert.doesNotMatch(styles, /\.tree-intro\s*\{\s*animation:\s*harbor-view-in/);
  assert.match(styles, /\.view,\s*\.tree-intro\s*\{\s*animation:\s*none;/);
  assert.doesNotMatch(styles, /animation:\s*harbor-bar-in/);
  assert.doesNotMatch(upgrade, /animation:\s*harbor-(?:card-in|bar-rise)/);
  assert.doesNotMatch(uiRefresh, /animation:\s*(?:harbor-bar-rise|usage-trend-fade(?:-area)?)/);
  assert.doesNotMatch(analyticsCss, /transition:\s*width/);
  assert.doesNotMatch(upgrade, /transition:\s*width/);
});

test('the audio visualizer and dot field always paint behind the app shell', () => {
  const appRule = block(vantaCss, 'body > .app');
  const appZ = Number((appRule.match(/z-index:\s*(-?\d+)/) || [])[1]);
  const vantaZ = Number((block(vantaCss, '#vantaBg.vanta-bg').match(/z-index:\s*(-?\d+)/) || [])[1]);
  const audioZ = Number((block(audioCss, '#audioBg.audio-bg').match(/z-index:\s*(-?\d+)/) || [])[1]);
  assert.ok(Number.isFinite(appZ) && appZ > 0, 'app shell needs a positive z-index stacking context');
  assert.equal(vantaZ, 0);
  assert.equal(audioZ, 0);
  assert.ok(appZ > vantaZ && appZ > audioZ, 'app content must stack above both background layers');
  assert.match(appRule, /position:\s*relative/);
  assert.match(block(vantaCss, '#vantaBg.vanta-bg'), /pointer-events:\s*none/);
  assert.match(block(audioCss, '#audioBg.audio-bg'), /pointer-events:\s*none/);
  assert.match(audioCss, /#audioBg\s+\.audio-bg-canvas[\s\S]*?pointer-events:\s*none/);
});

test('music widget keeps the last track through gaps and fetches inline cover art', () => {
  assert.match(app, /const MEDIA_ART_URL = "\/api\/media\/art"/);
  assert.match(app, /const MEDIA_STALE_GRACE_MS = 12000/);
  const poll = app.slice(app.indexOf('async function pollMedia'), app.indexOf('async function triggerMediaAction'));
  assert.match(poll, /keepLast/, 'poll failures during a track gap must keep the last track');
  assert.match(poll, /Date\.now\(\) - app\.media\.lastGoodAt >= MEDIA_STALE_GRACE_MS/);
  assert.match(poll, /nextStatus\.held/);
  assert.match(poll, /app\.media\.lastGood = nextStatus/);
  assert.match(poll, /held && sameTrack/, 'held polls must not rewind the progress bar');
  assert.doesNotMatch(poll.slice(0, poll.indexOf('function')), /app\.media\.status = null;[\s\S]*?catch \(error\) \{\s*if \(seq !== app\.media\.seq\) return;\s*app\.media\.status = null;/, 'a failed poll with a recent track must not blank the widget');

  const widget = app.slice(app.indexOf('function currentMusicSession'), app.indexOf('async function pollMedia'));
  assert.match(widget, /function ensureMusicArt/);
  assert.match(widget, /function applyMusicArt/);
  assert.match(widget, /ensureMusicArt\(session\);\s*applyMusicArt\(\);/);
  assert.match(widget, /app\.media\.artKey !== key/);
  assert.match(widget, /artMissAt/);
  assert.match(app, /addEventListener\("error", handleMusicArtError\)/);

  assert.match(index, /<div class="music-art" id="musicArt"[\s\S]*?<img class="music-art-img" id="musicArtImg" alt="" decoding="async" hidden>/);
  const imgRule = block(polish, '.music-art-img');
  assert.match(imgRule, /object-fit:\s*cover/);
  assert.match(polish, /\.music-art\.has-art > \.icon\s*\{\s*display:\s*none;/);

  assert.match(server, /import \{ createArtworkResolver \} from '\.\/media-art\.mjs'/);
  assert.match(server, /const MEDIA_STALE_GRACE_MS = 12000/);
  assert.match(server, /let mediaLastGood = \{ at: 0, payload: null \}/);
  assert.match(server, /heldPayload = \(\) =>/);
  assert.match(server, /return \{ \.\.\.mediaLastGood\.payload, held: true \}/);
  assert.match(server, /pathname === '\/api\/media\/art' && head/);
  assert.match(server, /mediaArtResolver\.resolve\(\{ title, artist \}\)/);
  assert.match(server, /'\/api\/media\/art', '\/api\/media\/action'/);
  assert.match(server, /'\/api\/media\/art': 'GET, HEAD'/);
  const request = server.slice(server.indexOf('function mediaRequest'), server.indexOf('async function handleApi'));
  assert.match(request, /if \(mediaBridge === bridge\) stopMediaBridge\(\)/, 'a timed-out helper must restart so replies cannot shift queues');
});

test('music widget matches the app palette, can be dragged, and can be hidden in Settings', () => {
  assert.doesNotMatch(index, /music-widget-source|id="musicSource"/, 'the app-name source pill must be removed from the markup');
  assert.doesNotMatch(app, /musicSource|music-widget-source/, 'app.js must not render the removed source pill');
  assert.doesNotMatch(polish, /\.music-widget-source/, 'the removed source pill must have no leftover CSS');
  assert.doesNotMatch(index, /music-widget-glow|music-art-rings/, 'the glow and spinning rings must be removed');

  const widget = block(polish, '.music-widget');
  assert.match(widget, /background:\s*var\(--panel\)/, 'the widget must use the neutral app panel');
  assert.match(widget, /border:\s*1px solid var\(--line-strong\)/);
  assert.match(widget, /border-radius:\s*12px/, 'the widget must use the app card radius');
  assert.doesNotMatch(widget, /linear-gradient|radial-gradient/, 'the widget must not use glossy gradients');
  assert.doesNotMatch(polish, /\.music-widget::before|\.music-widget-glow|musicSpin/, 'the accent strip, glow and spin animation must be gone');
  const head = block(polish, '.music-widget-head');
  assert.match(head, /cursor:\s*grab/);
  assert.match(head, /touch-action:\s*none/);

  assert.match(index, /id="musicDragHandle"/);
  assert.match(index, /class="music-widget-grip"/);
  const drag = app.slice(app.indexOf('function setupMusicWidgetDrag'), app.indexOf('function applyMusicCollapsed'));
  assert.match(drag, /pointerdown/);
  assert.match(drag, /pointermove/);
  assert.match(drag, /pointerup/);
  assert.match(drag, /pointercancel/);
  assert.match(drag, /setPointerCapture/);
  assert.match(drag, /clampMusicPosition/);
  assert.match(drag, /app\.media\.position = clampMusicPosition/);
  assert.match(drag, /saveMusicPosition\(\)/);
  assert.match(app, /const MUSIC_POSITION_KEY = "harbor\.musicPosition"/);
  assert.match(app, /function readMusicPosition/);
  assert.match(app, /position: readMusicPosition\(\)/);
  const positioning = app.slice(app.indexOf('function clampMusicPosition'), app.indexOf('function applyMusicWidgetSetting'));
  assert.match(positioning, /MUSIC_WIDGET_MARGIN/);
  assert.match(positioning, /maxLeft/);
  assert.match(positioning, /maxTop/);
  assert.match(positioning, /style\.left = next\.left \+ "px"/);
  assert.match(positioning, /style\.top = next\.top \+ "px"/);
  assert.match(positioning, /style\.right = "auto"/);
  assert.match(positioning, /style\.bottom = "auto"/);

  assert.match(app, /musicWidget:\s*true/, 'the music widget must be on by default');
  const prefs = app.slice(app.indexOf('function readPrefs'), app.indexOf('function savePrefs'));
  assert.match(prefs, /musicWidget:\s*typeof source\.musicWidget === "boolean" \? source\.musicWidget : DEFAULT_PREFS\.musicWidget/);
  const prefsSection = app.slice(app.indexOf('function buildPrefsSection'), app.indexOf('function buildKeybindsSection'));
  assert.match(prefsSection, /settingsCheckbox\("prefMusicWidget"\)/);
  assert.match(prefsSection, /app\.prefs\.musicWidget = musicToggle\.checked/);
  assert.match(prefsSection, /applyMusicWidgetSetting\(\)/);
  assert.match(prefsSection, /Music widget/);
  const setting = app.slice(app.indexOf('function applyMusicWidgetSetting'), app.indexOf('function setupMusicWidgetDrag'));
  assert.match(setting, /const enabled = app\.prefs\.musicWidget !== false/);
  assert.match(setting, /widget\.hidden = !enabled/);
  assert.match(polish, /\.music-widget\[hidden\]\s*\{[^}]*display:\s*none !important/);
  const chatWidget = polish.slice(polish.indexOf('/* Active chats lift the widget above the composer'), polish.indexOf('@media (max-width: 980px)'));
  assert.match(chatWidget, /body:has\(\.chat-layout\) \.music-widget\s*\{[^}]*bottom:\s*170px/, 'active chats must clear the composer');
  assert.match(chatWidget, /body:has\(\.chat-home\) \.music-widget\s*\{[^}]*bottom:\s*24px/, 'chat home must keep the normal bottom-right corner and never cover Send');
  const mobileChatWidget = polish.slice(polish.indexOf('@media (max-width: 980px)'), polish.indexOf('@media (max-width: 480px)'));
  assert.match(mobileChatWidget, /body:has\(\.chat-layout\) \.music-widget\s*\{[^}]*bottom:\s*calc\(142px \+ env\(safe-area-inset-bottom\)\)/, 'narrow active chats must clear the stacked composer');
  assert.match(mobileChatWidget, /body:has\(\.chat-home\) \.music-widget\s*\{[^}]*bottom:\s*calc\(142px \+ env\(safe-area-inset-bottom\)\)/, 'narrow chat home must clear the composer and Send button');
  const poll = app.slice(app.indexOf('async function pollMedia'), app.indexOf('async function triggerMediaAction'));
  assert.match(poll, /app\.prefs\.musicWidget === false/, 'polling must pause while the widget is hidden');
  assert.match(app, /function startMediaPolling\(\)[\s\S]*?applyMusicWidgetSetting\(\);[\s\S]*?pollMedia\(\);/);
  assert.match(app, /function init\(\)[\s\S]*?applyMusicWidgetSetting\(\);[\s\S]*?setupMusicWidgetDrag\(\);/);
});

test('test runs always use PIN 0000 against throwaway data only', () => {
  assert.match(read('tests/auth.test.mjs'), /const PIN = '0000';/);
  assert.match(read('tests/server-start.test.mjs'), /HARBOR_PIN: '0000'/);
  assert.match(read('tests/server-start.test.mjs'), /const login = \(clientIp, pin = '1357'\)/, 'failed-login test must use a wrong PIN, not the test PIN');
  const smoke = read('smoke.mjs');
  const pick = smoke.slice(smoke.indexOf('function pickTestPin'), smoke.indexOf('function pickWrongPin'));
  assert.match(pick, /return '0000';/);
  assert.doesNotMatch(pick, /randomInt/, 'the default test PIN must not be random');
  assert.doesNotMatch(smoke, /['"]2468['"]/);
});
