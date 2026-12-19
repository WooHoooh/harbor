#!/usr/bin/env node
// Checks for chat Markdown formatting, chat page styling, and the removed
// app-title rename controls. The renderer runs against a tiny fake DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (name) => readFileSync(join(ROOT, name), 'utf8');
const rendererSource = read('public/chat-markdown.js');
const app = read('public/app.js');
const index = read('public/index.html');
const chatCss = read('public/chat.css');
const polishCss = read('public/polish.css');
const uiRefresh = read('public/ui-refresh.css');
const sw = read('public/sw.js');
const readme = read('README.md');

class FakeClassList {
  constructor(node) { this.node = node; }
  _set() { return new Set(String(this.node.className || '').split(/\s+/).filter(Boolean)); }
  _save(set) { this.node.className = Array.from(set).join(' '); }
  add(...names) { const set = this._set(); names.forEach((name) => set.add(name)); this._save(set); }
  remove(...names) { const set = this._set(); names.forEach((name) => set.delete(name)); this._save(set); }
  contains(name) { return this._set().has(name); }
  toggle(name, force) {
    const set = this._set();
    const on = force === undefined ? !set.has(name) : Boolean(force);
    if (on) set.add(name); else set.delete(name);
    this._save(set);
    return on;
  }
}

class FakeNode {
  constructor(tag) {
    this.tagName = tag ? String(tag).toUpperCase() : null;
    this.nodeType = tag ? 1 : 3;
    this.childNodes = [];
    this.attributes = {};
    this.className = '';
    this.classList = new FakeClassList(this);
    this.listeners = {};
    this._text = '';
    this.parentNode = null;
    this.style = {};
  }
  set textContent(value) {
    this._text = String(value == null ? '' : value);
    if (this.tagName) this.childNodes = [];
  }
  get textContent() {
    if (!this.tagName) return this._text;
    if (!this.childNodes.length) return this._text;
    return this.childNodes.map((child) => child.textContent).join('');
  }
  appendChild(child) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type) { (this.listeners[type] || []).forEach((fn) => fn({ type, target: this })); }
}

function makeDocument() {
  return {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => { const node = new FakeNode(null); node._text = String(text); return node; }
  };
}

function loadRenderer(env) {
  const window = Object.assign({ document: makeDocument(), URL }, env || {});
  window.window = window;
  const sandbox = { window, URL, console };
  vm.runInNewContext(rendererSource, sandbox, { filename: 'public/chat-markdown.js' });
  return window.HarborMarkdown;
}

function all(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes || []) all(child, predicate, out);
  return out;
}

function byTag(node, tag) {
  return all(node, (item) => item.tagName === tag.toUpperCase());
}

function byClass(node, className) {
  return all(node, (item) => item.classList && item.classList.contains(className));
}

function render(source, options) {
  const markdown = loadRenderer();
  const host = new FakeNode('div');
  const wrapper = markdown.render(host, source, options || {});
  return { markdown, host, wrapper };
}

test('chat markdown renderer builds safe headings, emphasis, code spans, and links', () => {
  const { wrapper } = render([
    '# Wallet report',
    '',
    'Wallet **bold** and *italic* and ~~old~~ with `0x123` and [Etherscan](https://etherscan.io/address/0xabc).',
    '',
    'Unsafe [click](javascript:alert(1)) and <img src=x onerror=alert(1)> and https://example.com/path.',
    '',
    'Read https://example.com/a_(b).'
  ].join('\n'));
  assert.ok(wrapper, 'render must return the Markdown wrapper');
  assert.ok(wrapper.classList.contains('chat-text-block'));
  assert.ok(wrapper.classList.contains('chat-markdown'));

  const heading = byTag(wrapper, 'h1')[0];
  assert.equal(heading.textContent, 'Wallet report');
  assert.equal(byClass(wrapper, 'chat-strong')[0].textContent, 'bold');
  assert.equal(byClass(wrapper, 'chat-em')[0].textContent, 'italic');
  assert.equal(byClass(wrapper, 'chat-strike')[0].textContent, 'old');
  assert.equal(byClass(wrapper, 'chat-inline-code')[0].textContent, '0x123');

  const links = byTag(wrapper, 'a');
  assert.equal(links.length, 3, 'only safe http/https links become anchors');
  assert.deepEqual(links.map((link) => link.getAttribute('href')), [
    'https://etherscan.io/address/0xabc',
    'https://example.com/path',
    'https://example.com/a_(b)'
  ]);
  for (const link of links) {
    assert.equal(link.getAttribute('target'), '_blank');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  }
  assert.equal(byTag(wrapper, 'img').length, 0, 'raw HTML must stay text');
  assert.equal(byTag(wrapper, 'script').length, 0, 'raw script tags must stay text');
  assert.match(wrapper.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.match(wrapper.textContent, /javascript:alert\(1\)/, 'unsafe link syntax stays literal text');
  assert.doesNotMatch(links.map((link) => link.getAttribute('href')).join(' '), /javascript:/i);

  const underscore = render('keep snake_case_name intact and _emphasize_ this');
  assert.equal(byClass(underscore.wrapper, 'chat-em').length, 1);
  assert.match(underscore.wrapper.textContent, /snake_case_name/);
});

test('chat markdown renderer handles nested emphasis, underscores, and balanced link parentheses', () => {
  const { wrapper } = render([
    '**bold *italic*** and *italic **bold** end*',
    '',
    'Keep foo__bar__baz and foo___bar___baz and _real italic_.',
    '',
    '[Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) and [titled](https://example.com/a_(b) "Title") done.'
  ].join('\n'));
  const strongs = byClass(wrapper, 'chat-strong');
  assert.equal(strongs.some((node) => node.textContent === 'bold italic' && byClass(node, 'chat-em').length === 1), true, 'italic nested in bold must render');
  const outerEm = byClass(wrapper, 'chat-em').find((node) => node.childNodes.some((child) => child.tagName === 'STRONG'));
  assert.ok(outerEm, 'bold nested in italic must render');
  assert.equal(outerEm.textContent, 'italic bold end');
  assert.equal(byClass(outerEm, 'chat-strong')[0].textContent, 'bold');
  assert.ok(byClass(wrapper, 'chat-em').some((node) => node.textContent === 'real italic'), 'single underscore emphasis still works');
  assert.match(wrapper.textContent, /foo__bar__baz/, 'intraword double underscores stay literal');
  assert.match(wrapper.textContent, /foo___bar___baz/, 'intraword triple underscores stay literal');
  const links = byTag(wrapper, 'a');
  assert.deepEqual(links.map((link) => link.getAttribute('href')), [
    'https://en.wikipedia.org/wiki/Foo_(bar)',
    'https://example.com/a_(b)'
  ]);
  assert.deepEqual(links.map((link) => link.textContent), ['Wiki', 'titled']);
  assert.equal(byTag(wrapper, 'p')[2].textContent.endsWith(' done.'), true, 'no stray closing parenthesis is left after the link');
});

test('chat markdown renderer keeps extra table cells and pads short rows', () => {
  const { wrapper } = render([
    '| A | B |',
    '|---|---|',
    '| 1 | 2 | extra |',
    '| only |'
  ].join('\n'));
  const rows = byTag(wrapper, 'tbody')[0].childNodes;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].childNodes.length, 3, 'an unescaped extra pipe must not drop data');
  assert.equal(rows[0].childNodes[2].textContent, 'extra');
  assert.equal(rows[0].childNodes[2].classList.contains('is-right'), false);
  assert.equal(rows[1].childNodes.length, 2, 'short rows keep the header column count');
  assert.equal(rows[1].childNodes[1].textContent, '');
});

test('chat markdown renderer builds tables with alignment and inline formatting', () => {
  const { wrapper } = render([
    '| Asset | Balance | Approx. USD |',
    '|---|---:|---:|',
    '| ETH | `0.8982 ETH` | ~$1,387.64 |',
    '| USDT | 7,930.50 USDT | ~$7,923.33 |',
    '',
    'After table.'
  ].join('\n'));
  const wrap = byClass(wrapper, 'chat-table-wrap')[0];
  assert.ok(wrap, 'table needs a horizontal-scroll wrapper');
  const table = byTag(wrap, 'table')[0];
  assert.ok(table.classList.contains('chat-table'));
  const headers = byTag(table, 'th');
  assert.deepEqual(headers.map((cell) => cell.textContent), ['Asset', 'Balance', 'Approx. USD']);
  assert.equal(headers[0].classList.contains('is-right'), false);
  assert.ok(headers[1].classList.contains('is-right'), 'numeric column must align right');
  assert.ok(headers[2].classList.contains('is-right'));
  const rows = byTag(wrap, 'tbody')[0].childNodes;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].childNodes.length, 3);
  assert.equal(byClass(rows[0], 'chat-inline-code')[0].textContent, '0.8982 ETH');
  assert.equal(byTag(wrapper, 'p')[0].textContent, 'After table.');
});

test('chat markdown renderer builds nested lists, ordered lists, and task items', () => {
  const { wrapper } = render([
    '- one',
    '- two',
    '  - nested a',
    '  - nested b',
    '- [x] done',
    '- [ ] open',
    '',
    '1. first',
    '2. second'
  ].join('\n'));
  const lists = byClass(wrapper, 'chat-list');
  assert.equal(lists.length, 3, 'two unordered lists and one ordered list are expected');
  assert.equal(lists[0].tagName, 'UL');
  assert.equal(lists[1].tagName, 'UL');
  assert.equal(lists[2].tagName, 'OL');
  const items = lists[0].childNodes.filter((node) => node.tagName === 'LI');
  assert.equal(items.length, 4);
  assert.ok(items[1].childNodes.some((node) => node.tagName === 'UL'), 'nested list must sit in its parent item');
  const boxes = byClass(wrapper, 'chat-task-box');
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].checked, true);
  assert.equal(boxes[1].checked, false);
  assert.ok(boxes.every((box) => box.disabled === true && box.type === 'checkbox'));
  assert.deepEqual(lists[2].childNodes.map((item) => item.textContent), ['first', 'second']);
});

test('chat markdown renderer builds quotes, rules, and copyable fenced code blocks', async () => {
  const copied = [];
  const { wrapper } = render([
    '> quoted **text**',
    '> second line',
    '',
    '---',
    '',
    '```js',
    'const x = 1;',
    'console.log("hi");',
    '```',
    '',
    '```',
    'plain code',
    '```',
    '',
    '```py',
    'print(1)'
  ].join('\n'), {
    copyText: async (text) => { copied.push(text); return true; },
    makeIcon: (name) => {
      const icon = new FakeNode('span');
      icon.className = 'icon';
      icon.setAttribute('data-icon', name);
      return icon;
    }
  });
  const quote = byClass(wrapper, 'chat-quote')[0];
  assert.ok(quote, 'blockquote is required');
  assert.match(quote.textContent, /quoted text/);
  assert.ok(byClass(quote, 'chat-strong').length === 1);
  assert.equal(byTag(quote, 'br').length, 1, 'quote keeps its line break');
  assert.equal(byClass(wrapper, 'chat-rule').length, 1);

  const blocks = byClass(wrapper, 'chat-code-block');
  assert.equal(blocks.length, 3, 'three fenced code blocks are expected');
  assert.equal(byClass(blocks[0], 'chat-code-lang')[0].textContent, 'js');
  assert.equal(byClass(blocks[1], 'chat-code-lang')[0].textContent, 'code');
  const code = byTag(blocks[0], 'code')[0];
  assert.equal(code.textContent, 'const x = 1;\nconsole.log("hi");');

  const copyButton = byClass(blocks[0], 'chat-code-copy')[0];
  assert.equal(byClass(copyButton, 'chat-code-copy-label')[0].textContent, 'Copy');
  assert.equal(byClass(copyButton, 'icon')[0].getAttribute('data-icon'), 'copy');
  copyButton.dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(copied, ['const x = 1;\nconsole.log("hi");']);
  assert.equal(byClass(copyButton, 'chat-code-copy-label')[0].textContent, 'Copied');
  assert.ok(copyButton.classList.contains('is-copied'));

  const streaming = render('```py\nprint(1)');
  assert.equal(byClass(streaming.wrapper, 'chat-code-block').length, 1, 'unclosed fence renders as code while streaming');
  assert.equal(streaming.wrapper.textContent.includes('print(1)'), true);

  const extra = render('Text\n\n');
  assert.equal(byTag(extra.wrapper, 'p')[0].textContent, 'Text');
  assert.equal(render('   \n\n  ').wrapper, null, 'blank messages render nothing');
});

test('chat markdown renderer resets the copy label after a failed copy', async () => {
  const timers = [];
  const markdown = loadRenderer({
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {}
  });
  const host = new FakeNode('div');
  const wrapper = markdown.render(host, '```\ncode here\n```', {
    copyText: () => { throw new Error('clipboard denied'); }
  });
  const button = byClass(wrapper, 'chat-code-copy')[0];
  button.dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(button.disabled, false, 'failed copy must re-enable the button');
  assert.equal(byClass(button, 'chat-code-copy-label')[0].textContent, 'Copy failed');
  assert.equal(button.classList.contains('is-copied'), false);
  assert.equal(timers.length, 1, 'failed copy label must schedule a reset');
  timers[0]();
  assert.equal(byClass(button, 'chat-code-copy-label')[0].textContent, 'Copy');
});

test('chat page wiring renders markdown and removes app title renaming', () => {
  const messageText = app.slice(app.indexOf('function renderMessageText'), app.indexOf('function chatToolStatus'));
  assert.match(messageText, /window\.HarborMarkdown\.render\(container, source, \{ copyText: copyText, makeIcon: makeIcon \}\)/, 'chat messages must use the shared Markdown renderer');
  assert.doesNotMatch(app, /appendInlineMarkdown|renderMarkdownBlock/, 'old line-only Markdown renderer must be removed');
  assert.match(index, /<link rel="stylesheet" href="chat\.css">/);
  assert.ok(index.indexOf('href="chat.css"') > index.indexOf('href="polish.css"'), 'chat.css must load after polish.css');
  assert.ok(index.indexOf('src="chat-markdown.js"') > 0 && index.indexOf('src="chat-markdown.js"') < index.indexOf('src="app.js"'), 'chat-markdown.js must load before app.js');

  assert.doesNotMatch(rendererSource, /\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write|\beval\(|\bnew Function\b/, 'renderer must build DOM nodes only');
  assert.match(rendererSource, /parsed\.protocol !== "http:" && parsed\.protocol !== "https:"/, 'links must be limited to http and https');
  assert.match(chatCss, /\.chat-table-wrap\s*\{[^}]*overflow-x:\s*auto/, 'tables must scroll horizontally instead of breaking layout');
  assert.match(chatCss, /\.chat-table td\s*\{[^}]*white-space:\s*nowrap[^}]*overflow-wrap:\s*normal/, 'table cells must not break words mid-token');
  assert.match(chatCss, /body:has\(\.music-widget:not\(\[hidden\]\):not\(\.is-collapsed\):not\(\.has-position\)\) \.chat-messages\s*\{[^}]*padding-bottom:\s*242px/, 'chat must leave room for the default music widget');
  assert.match(chatCss, /\.chat-code-block\b/, 'code block styles must exist');
  assert.match(chatCss, /\.chat-code-copy\b/, 'copy button styles must exist');
  assert.match(chatCss, /\.chat-markdown \.chat-quote\b/, 'blockquote styles must exist');
  assert.match(chatCss, /\.chat-markdown \.chat-list\b/, 'list styles must exist');

  assert.doesNotMatch(index, /brandRename|brand-rename|Rename app title/, 'sidebar app title rename button must be removed');
  assert.doesNotMatch(app, /appTitle|startAppTitleEdit|applyAppTitle|syncAppTitle|brandRename|prefAppTitle|brand-title-input/, 'app title rename logic must be removed');
  assert.doesNotMatch(polishCss, /brand-rename|brand-title-input/, 'app title rename styles must be removed');
  assert.doesNotMatch(readme, /Rename the app title/, 'README must not describe app title renaming');
  assert.match(app, /function startChatTitleEdit/, 'chat title renaming stays available');
  assert.match(uiRefresh, /\.app\.is-chat \.chat-main\s*\{[^}]*background:\s*var\(--rd-chat-bg\)/);
  assert.match(sw, /'\/chat\.css'/);
  assert.match(sw, /'\/chat-markdown\.js'/);
});
