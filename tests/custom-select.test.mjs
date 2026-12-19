import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const jsPath = resolve(root, "public/custom-select.js");
const cssPath = resolve(root, "public/custom-select.css");
const js = readFileSync(jsPath, "utf8");
const css = readFileSync(cssPath, "utf8");

test("custom-select.js parses", () => {
  const result = spawnSync(process.execPath, ["--check", jsPath], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("public API is exposed with all requested hooks", () => {
  assert.match(js, /window\.HarborSelect\s*=\s*\{/);
  for (const name of ["enhance", "refresh", "refreshAll", "closeAll"]) {
    assert.match(js, new RegExp(`${name}:\\s*${name}`), `HarborSelect.${name}`);
  }
});

test("select stays in the DOM and change events bubble from the native control", () => {
  assert.match(js, /parent\.insertBefore\(wrapper,\s*select\)/);
  assert.match(js, /wrapper\.appendChild\(select\)/);
  assert.match(js, /select\.dispatchEvent\(new Event\("change",\s*\{\s*bubbles:\s*true\s*\}\)\)/);
  assert.match(js, /addEventListener\("change"/);
});

test("combobox and listbox accessibility wiring is present", () => {
  assert.match(js, /setAttribute\("role",\s*"combobox"\)/);
  assert.match(js, /setAttribute\("role",\s*"listbox"\)/);
  assert.match(js, /setAttribute\("role",\s*"option"\)/);
  assert.match(js, /setAttribute\("aria-expanded"/);
  assert.match(js, /aria-activedescendant/);
  assert.match(js, /aria-controls/);
  assert.match(js, /aria-selected/);
});

test("dynamic selects and option mutations are observed", () => {
  assert.match(js, /new MutationObserver/);
  assert.match(js, /subtree:\s*true/);
  assert.match(js, /childList:\s*true/);
  assert.match(js, /attributeFilter:/);
  assert.match(js, /refreshRecord\(record\)/);
});

test("keyboard interactions are implemented", () => {
  for (const key of ["Enter", "ArrowDown", "ArrowUp", "Home", "End", "Escape", "Tab"]) {
    assert.ok(js.includes(`"${key}"`), `missing ${key} handling`);
  }
  assert.match(js, /typeahead\(/);
});

test("menus use fixed positioning and viewport-edge fitting", () => {
  assert.match(css, /\.harbor-select-menu\s*\{[\s\S]*?position:\s*fixed/);
  assert.match(js, /menu\.style\.position\s*=\s*"fixed"/);
  assert.match(js, /viewportWidth/);
  assert.match(js, /viewportHeight/);
  assert.match(js, /menu\.style\.maxHeight/);
  assert.match(js, /menu\.dataset\.side/);
});

test("theme variables, disabled state, and reduced motion are covered", () => {
  assert.match(css, /\[data-theme="light"\]/);
  assert.match(css, /--harbor-select-menu-bg/);
  assert.match(css, /\.harbor-select-trigger:disabled/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /harbor-select-check/);
});

test("no external dependencies or network calls were added", () => {
  assert.doesNotMatch(js, /\bfetch\s*\(|\bimport\s*\(/);
  const withoutSvgNamespace = js.replace('"http://www.w3.org/2000/svg"', "");
  assert.doesNotMatch(withoutSvgNamespace, /https?:\/\//);
  assert.doesNotMatch(css, /url\(\s*["']?https?:/);
});
