#!/usr/bin/env node
// Contract checks for the 20 Harbor themes (10 dark, 10 white) and the More toggle.
// Run: node tests/themes.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const read = (name) => readFileSync(join(PUBLIC, name), 'utf8');

const app = read('app.js');
const css = read('themes.css');
const index = read('index.html');
const sw = read('sw.js');
const vanta = read('vanta-bg.js');

function functionBlock(source, name) {
  const match = source.match(new RegExp(`function\\s+${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`));
  assert.ok(match, `app.js must define ${name}()`);
  return match[1];
}

function themeOptions() {
  const list = app.match(/const THEME_OPTIONS = \[([\s\S]*?)\n  \];/);
  assert.ok(list, 'app.js must define THEME_OPTIONS');
  const entry = /\{\s*id:\s*"([^"]+)",\s*name:\s*"([^"]+)",\s*family:\s*"(dark|light)",\s*bg:\s*"(#[0-9a-f]{6})",\s*panel:\s*"(#[0-9a-f]{6})",\s*text:\s*"(#[0-9a-f]{6})",\s*accent:\s*"(#[0-9a-f]{6})"\s*\}/g;
  return [...list[1].matchAll(entry)].map((match) => ({
    id: match[1],
    name: match[2],
    family: match[3],
    bg: match[4],
    panel: match[5],
    text: match[6],
    accent: match[7],
  }));
}

function paletteBlocks() {
  const blocks = new Map();
  const re = /\[data-theme-name="([^"]+)"\]\s*\{([^}]*)\}/g;
  let match;
  while ((match = re.exec(css))) blocks.set(match[1], match[2]);
  return blocks;
}

test('theme list has 10 dark themes and 10 white themes with unique names and ids', () => {
  const options = themeOptions();
  assert.equal(options.length, 20, 'must define 20 themes');
  const dark = options.filter((theme) => theme.family === 'dark');
  const light = options.filter((theme) => theme.family === 'light');
  assert.equal(dark.length, 10, 'must define 10 dark themes');
  assert.equal(light.length, 10, 'must define 10 white themes');
  assert.equal(new Set(options.map((theme) => theme.id)).size, 20, 'theme ids must be unique');
  assert.equal(new Set(options.map((theme) => theme.name)).size, 20, 'theme names must be unique');
  assert.equal(dark[0].id, 'midnight', 'Midnight must remain the default dark theme');
  assert.equal(light[0].id, 'paper', 'Paper must remain the default white theme');
  options.forEach((theme) => {
    assert.match(theme.bg, /^#[0-9a-f]{6}$/);
    assert.match(theme.panel, /^#[0-9a-f]{6}$/);
    assert.match(theme.text, /^#[0-9a-f]{6}$/);
    assert.match(theme.accent, /^#[0-9a-f]{6}$/);
  });
});

test('themes.css defines a complete matching palette for every theme', () => {
  const options = themeOptions();
  const blocks = paletteBlocks();
  assert.equal(blocks.size, 20, 'themes.css must define 20 palette blocks');
  options.forEach((theme) => {
    const block = blocks.get(theme.id);
    assert.ok(block, `missing CSS palette for ${theme.id}`);
    assert.match(block, new RegExp(`color-scheme:\\s*${theme.family}`), `${theme.id} must set ${theme.family} color-scheme`);
    ['--bg', '--panel', '--panel-soft', '--panel-raised', '--control', '--rail', '--line', '--line-strong', '--text', '--text-2', '--text-3', '--accent', '--accent-ink', '--accent-soft', '--focus', '--topbar-bg', '--rd-rail', '--rd-track', '--rd-drill', '--rd-hairline', '--rd-bubble'].forEach((name) => {
      assert.match(block, new RegExp(`${name}:`), `${theme.id} palette is missing ${name}`);
    });
    assert.match(block, new RegExp(`--bg:\\s*${theme.bg};`, 'i'), `${theme.id} --bg must match its preview`);
    assert.match(block, new RegExp(`--panel:\\s*${theme.panel};`, 'i'), `${theme.id} --panel must match its preview`);
    assert.match(block, new RegExp(`--text:\\s*${theme.text};`, 'i'), `${theme.id} --text must match its preview`);
    assert.match(block, new RegExp(`--accent:\\s*${theme.accent};`, 'i'), `${theme.id} --accent must match its preview`);
  });
});

test('Settings renders the Themes section with a More button that reveals the rest', () => {
  assert.match(index, /<html[^>]*data-theme-name="midnight"/, 'default theme name must be set on html');
  assert.match(app, /const THEME_VISIBLE_PER_GROUP = 5;/, '5 themes per family must show first');
  const buildThemes = functionBlock(app, 'buildThemesSection');
  assert.match(buildThemes, /Dark themes/, 'must label the dark group');
  assert.match(buildThemes, /White themes/, 'must label the white group');
  assert.match(buildThemes, /data-theme-choice/, 'theme cards must use data-theme-choice');
  assert.match(buildThemes, /data-theme-extra/, 'extra themes need a marker');
  assert.match(buildThemes, /card\.hidden = !app\.themesExpanded && app\.theme !== option\.id/, 'extra themes start hidden except the active one');
  assert.match(buildThemes, /data-theme-more/, 'must create the More button');
  assert.match(buildThemes, /app\.themesExpanded \? "Less" : "More"/, 'More button must switch to Less');
  assert.match(buildThemes, /aria-expanded/, 'More button needs aria-expanded');
  assert.match(functionBlock(app, 'buildSettingsView'), /buildThemesSection\s*\(/, 'Settings must render the Themes section');
  const bind = functionBlock(app, 'bindEvents');
  assert.match(bind, /closest\("\[data-theme-more\]"\)/, 'More button needs a click handler');
  assert.match(bind, /card\.hidden = !expanded && card\.getAttribute\("data-theme-choice"\) !== app\.theme/, 'More must hide extras but keep the active theme visible');
  assert.match(bind, /expanded \? "Less" : "More"/, 'More handler must update the label');
});

test('applyTheme keeps family hooks and maps legacy dark/light values', () => {
  const option = functionBlock(app, 'themeOption');
  assert.match(option, /key === "light"[\s\S]*?get\("paper"\)/, 'legacy light must map to Paper');
  assert.match(option, /get\("midnight"\)/, 'legacy dark and unknown values must map to Midnight');
  const apply = functionBlock(app, 'applyTheme');
  assert.match(apply, /attr\(document\.documentElement, "data-theme", option\.family\)/, 'applyTheme must set the dark/light family attribute');
  assert.match(apply, /attr\(document\.documentElement, "data-theme-name", option\.id\)/, 'applyTheme must set the theme name attribute');
  assert.match(apply, /attr\(meta, "content", option\.bg\)/, 'theme-color meta must follow the palette background');
  assert.match(apply, /button\.getAttribute\("data-theme-choice"\) === option\.id/, 'selected card must track the active theme id');
  assert.match(apply, /card\.hidden = card\.getAttribute\("data-theme-choice"\) !== option\.id/, 'collapsed list must reveal an active extra theme and hide an inactive one');
  assert.match(functionBlock(app, 'readTheme'), /themeOption\(window\.localStorage\.getItem\(THEME_KEY\)\)\.id/, 'saved theme ids must be validated on load');
});

test('themes.css styles the picker, and service worker v23 ships it', () => {
  ['.themes-section', '.theme-groups', '.theme-grid', '.theme-card', '.theme-swatch', '.theme-more-btn'].forEach((selector) => {
    assert.ok(css.includes(selector), `themes.css must style ${selector}`);
  });
  assert.match(css, /\.theme-grid\s*\{[^}]*grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/, 'desktop theme cards must fit five per row');
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*?\.theme-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/, 'tablet theme cards must use three per row');
  assert.match(css, /@media \(max-width: 460px\)[\s\S]*?\.theme-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/, 'phone theme cards must use two per row');
  assert.match(css, /\.themes-section:not\(\.is-expanded\) \.theme-card:nth-child\(n\+4\):not\(\[aria-pressed="true"\]\)/, 'collapsed mobile list hides unselected extra cards and never leaves an orphan card');
  assert.match(css, /\.themes-section:not\(\.is-expanded\) \.theme-card:nth-child\(n\+5\):not\(\[aria-pressed="true"\]\)/, 'phone collapsed list keeps the active card visible');
  assert.match(index, /<link rel="stylesheet" href="themes\.css">/, 'index.html must load themes.css');
  assert.ok(index.indexOf('href="themes.css"') > index.indexOf('href="overview-analytics.css"'), 'themes.css must load after overview-analytics.css');
  assert.ok(index.indexOf('href="themes.css"') < index.indexOf('src="app.js"'), 'themes.css must load before app.js');
  assert.match(sw, /const CACHE = 'harbor-shell-v25';/, 'service worker cache must be v25');
  assert.match(sw, /'\/themes\.css'/, 'service worker shell must include themes.css');
  assert.doesNotMatch(index, /data-theme-choice="dark"/, 'the old two-button theme switch must be gone');
});

test('vanta background follows theme-name palette changes inside the same family', () => {
  const sync = functionBlock(vanta, 'syncTheme');
  assert.match(sync, /config\.background === state\.background/, 'syncTheme must compare palette backgrounds');
  assert.match(sync, /state\.background = config\.background/, 'syncTheme must track the active palette background');
  assert.match(sync, /config\.dot === state\.dot/, 'syncTheme must compare accent dot colours');
  assert.match(sync, /state\.dot = config\.dot/, 'syncTheme must track the active accent dot colour');
  assert.match(functionBlock(vanta, 'themeConfig'), /readVar\("--accent"\)/, 'themeConfig must read the theme accent for dots');
  assert.match(vanta, /attributeFilter:\s*\["data-theme",\s*"data-theme-name",\s*"class"\]/, 'theme observer must watch data-theme-name');
});
