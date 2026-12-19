#!/usr/bin/env node
// Contract checks for the Harbor UI refresh. Static checks read the shipped assets;
// the two browser modules are also executed in a small vm context.
// Run: node tests/ui-features.test.mjs
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const readPublic = (name) => {
  const file = join(PUBLIC, name);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};
const readOrFail = (name) => {
  const source = readPublic(name);
  assert.ok(source, `public/${name} is missing`);
  return source;
};

const app = readPublic('app.js');
const index = readPublic('index.html');
const sw = readPublic('sw.js');

function functionBlock(source, name) {
  const match = source.match(new RegExp(`function\\s+${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`));
  assert.ok(match, `app.js must define ${name}()`);
  return match[1];
}

function cssBlocks(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}[^{}]*\\{([^}]*)\\}`, 'g');
  const blocks = [];
  let match;
  while ((match = re.exec(css))) blocks.push(match[1]);
  return blocks.join('\n');
}

function loadBrowserModule(name) {
  const source = readOrFail(name);
  const sandbox = { window: {}, console };
  sandbox.window.window = sandbox.window;
  sandbox.self = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: `public/${name}` });
  return sandbox.window;
}

function assertSvgPath(path, label) {
  assert.equal(typeof path, 'string', `${label} must be a string`);
  assert.match(path, /^\s*M\s/, `${label} must start with an SVG move command`);
  assert.match(path, /[LCZ]/, `${label} must include a curve, line, or close command`);
  assert.doesNotMatch(path, /NaN|Infinity|undefined/, `${label} must not contain invalid coordinates`);
}

function guardedCall(source, expression) {
  const index = source.indexOf(expression);
  assert.notEqual(index, -1, `app.js must call ${expression}`);
  const region = source.slice(Math.max(0, index - 700), index + expression.length + 100);
  assert.match(
    region,
    /typeof\s+(?:window\.)?(?:HarborUsageLine|HarborOverviewAnalytics)|(?:HarborUsageLine|HarborOverviewAnalytics)\s*&&|if\s*\([^)]*(?:HarborUsageLine|HarborOverviewAnalytics)/,
    `${expression} must be guarded by a global/function check`
  );
}

test('chat list renders no message preview and search ignores lastMessage', () => {
  const list = functionBlock(app, 'renderChatList');
  assert.doesNotMatch(list, /chat-item-last/, 'renderChatList must not create .chat-item-last');
  assert.doesNotMatch(list, /lastMessage/, 'renderChatList search/filter must not read item.lastMessage');
  assert.match(list, /item\.title/, 'list filtering must still search title');
});

test('chat rail collapses, closes, and reopens without breaking the mobile drawer', () => {
  assert.match(app, /is-rail-closed/, 'app.js must toggle .is-rail-closed');
  assert.match(app, /function\s+setChatRailOpen\s*\(/, 'app.js must expose setChatRailOpen()');
  const close = app.match(/const closeSide[\s\S]*?sideActions\.appendChild\(closeSide\)/);
  assert.ok(close, 'buildChatView must create .chat-list-close');
  assert.match(close[0], /setChatRailOpen\s*\(\s*false\s*\)/, '.chat-list-close must close the desktop rail');
  const toggle = app.match(/const listToggle[\s\S]*?main\.appendChild\(listToggle\)/);
  assert.ok(toggle, 'buildChatView must create .chat-sidebar-toggle');
  assert.match(toggle[0], /setChatRailOpen\s*\(\s*true\s*\)/, '.chat-sidebar-toggle must reopen the desktop rail');
  assert.match(toggle[0], /setChatListOpen\s*\(/, '.chat-sidebar-toggle must keep mobile drawer behavior');
});

test('desktop topbar can hide and show the chat list', () => {
  assert.match(index, /id="chatRailToggle"[^>]*aria-controls="chatSidebar"/, 'topbar chats toggle must control the chat sidebar');
  assert.match(index, /id="chatRailToggle"[\s\S]*?<span class="btn-text">Hide chats<\/span>/, 'topbar chats toggle must have a clear label');
  const labels = functionBlock(app, 'chatRailLabels');
  assert.match(labels, /chatRailCompact\(\)/, 'rail labels must respect the desktop breakpoint');
  assert.match(labels, /"Hide chats"/, 'open state must say Hide chats');
  assert.match(labels, /"Show chats"/, 'closed state must say Show chats');
  const sync = functionBlock(app, 'syncChatRailToggle');
  assert.match(sync, /dom\.chatRailToggle/, 'sync must update the topbar chats toggle');
  assert.match(sync, /app\.section === "chat"/, 'topbar chats toggle must be chat-only');
  assert.match(sync, /state\.compact/, 'topbar chats toggle must be desktop-only');
  assert.match(sync, /aria-expanded/, 'topbar chats toggle must expose expanded state');
  assert.match(functionBlock(app, 'applyChatRailState'), /syncChatRailToggle\s*\(/, 'rail state changes must update the topbar toggle');
  assert.match(functionBlock(app, 'renderTopbar'), /syncChatRailToggle\s*\(/, 'view changes must update the topbar toggle');
  assert.match(app, /dom\.chatRailToggle\.addEventListener\("click",[\s\S]*?setChatRailOpen\s*\([^)]*fromTopbar:\s*true/, 'topbar chats toggle must flip the rail and keep focus');
  assert.match(functionBlock(app, 'setChatRailOpen'), /fromTopbar/, 'topbar focus must stay on the topbar toggle');
  assert.match(functionBlock(app, 'buildChatView'), /chatRailLabels\s*\(/, 'chat view must reuse the shared rail labels');
  const css = readOrFail('ui-refresh.css');
  assert.match(css, /\.chat-rail-topbar-toggle\s*\{[^}]*min-width:\s*112px/, 'topbar chats toggle must keep a stable width');
  assert.match(css, /@media \(max-width: 980px\)\s*\{[\s\S]*?\.chat-rail-topbar-toggle\s*\{[^}]*display:\s*none\s*!important/, 'topbar chats toggle must stay hidden on mobile');
});

test('Chat topbar is compact and the desktop Chats button is removed', () => {
  const chatCss = readOrFail('chat.css');
  const compact = chatCss.match(/@media \(min-width: 981px\)\s*\{[\s\S]*?\.app\.is-chat \.topbar\s*\{[^}]*\}/);
  assert.ok(compact, 'chat.css must size the Chat topbar on desktop');
  assert.match(compact[0], /padding:\s*13px 34px/, 'Chat topbar must use smaller vertical padding');
  assert.match(chatCss, /\.app\.is-chat \.topbar h1\s*\{[^}]*font-size:\s*24px/, 'Chat topbar title must be smaller');
  assert.match(chatCss, /\.app\.is-chat \.chat-main > \.chat-sidebar-toggle\s*\{[^}]*display:\s*none\s*!important/, 'desktop must not show the floating Chats button');

  const refresh = readOrFail('ui-refresh.css');
  assert.doesNotMatch(refresh, /\.is-rail-closed\s+\.chat-main\s*>\s*\.chat-sidebar-toggle/, 'ui-refresh must not keep desktop Chats button rules');
  assert.doesNotMatch(refresh, /\.app\.is-chat \.chat-main > \.chat-sidebar-toggle/, 'desktop hide rule belongs in chat.css only');
  assert.match(refresh, /@media \(max-width: 980px\)\s*\{[\s\S]*?\.chat-main > \.chat-sidebar-toggle\s*\{[^}]*display:\s*inline-flex/, 'mobile must keep the chats menu button');
  const redesignCss = readOrFail('redesign.css');
  assert.doesNotMatch(redesignCss, /\.is-rail-closed\s+\.chat-sidebar-toggle\s*\{[^}]*display:\s*inline-flex/, 'redesign must not show the Chats button when the rail closes');
  assert.match(functionBlock(app, 'setChatRailOpen'), /app\.chat\.railOpen \? document\.querySelector\("\.chat-list-close"\) : dom\.chatRailToggle/, 'closing the rail on desktop must focus the Show chats button');
});

test('new chat is the simple ChatGPT-style home with one composer', () => {
  const home = functionBlock(app, 'buildNewChatHome');
  assert.match(home, /What\\u2019s on your mind today\?/, 'new-chat heading must match the ChatGPT-style home');
  assert.match(home, /Ask Harbor anything\./, 'composer placeholder must say Ask Harbor anything.');
  assert.doesNotMatch(home, /Talk to an agent/, 'old Talk to an agent heading must be gone');
  assert.doesNotMatch(home, /chat-new-pickers|chat-presets|chat-new-title/, 'new chat must not show preset, title, or picker controls');
  assert.match(home, /chat-new-actions/, 'composer actions row must stay');
  assert.match(home, /chat-new-submit/, 'send button must keep the chat-new-submit class');
  assert.match(home, /buildNewChatPickers\s*\(/, 'new-chat home must include a model and effort picker');
  const helper = functionBlock(app, 'fillChatModelOptions');
  assert.match(helper, /unifiedChatModels\s*\(/, 'shared model option builder must reuse the colored model list');
  assert.match(helper, /chatModelKey\s*\(/, 'model options must use chat selection keys');
  assert.match(helper, /dataset\.color/, 'model options must carry model colors');
  const pickers = functionBlock(app, 'buildNewChatPickers');
  assert.match(pickers, /fillChatModelOptions\s*\(/, 'home model picker must reuse the shared colored model option builder');
  assert.match(pickers, /adoptChatSelection\s*\(/, 'home picker changes must update the saved new-chat selection');
  assert.match(pickers, /fillEffortSelect\s*\(/, 'home picker must include effort');
});

test('messages show the model that wrote each reply and refresh cannot revert a model switch', () => {
  const messages = functionBlock(app, 'renderChatMessages');
  assert.match(messages, /textValue\(message\.model\)/, 'message model must prefer per-message model');
  assert.match(messages, /textValue\(message\.modelName\)/, 'message model label must prefer per-message modelName');
  assert.match(messages, /modelMark\(conversation\.provider, modelId\)/, 'per-message model mark must use the message model');
  assert.match(messages, /renderChatTools\s*\(/, 'messages must render expandable tool execution inline');
  assert.match(messages, /renderChatMessageChanges\s*\(/, 'messages must render expandable code changes inline');
  const refresh = functionBlock(app, 'refreshChat');
  assert.match(refresh, /requestSeq !== app\.chat\.fetchSeq/, 'stale chat refresh responses must be ignored');
  assert.match(refresh, /modelVersion/, 'chat refresh must ignore responses from before a model change');
  const change = functionBlock(app, 'changeChatModel');
  assert.match(change, /app\.chat\.modelVersion\s*=/, 'model changes must bump the model version');
});

test('inline thinking, terminal, and code-change sections are expandable and keep open state', () => {
  assert.match(app, /function\s+wireDetail\s*\(/, 'app.js must define wireDetail()');
  assert.match(app, /dataset\.expandKey/, 'expandable details need stable keys');
  const tools = functionBlock(app, 'renderChatTools');
  assert.match(tools, /wireDetail\s*\(/, 'tool details must restore user expand state');
  assert.match(tools, /chat-tool-command/, 'tool details must show the command/input');
  assert.match(tools, /chat-tool-status/, 'tool details must show running/failed status');
  const changes = functionBlock(app, 'renderChatMessageChanges');
  assert.match(changes, /chat-change-diff/, 'code changes must render a diff');
  assert.match(app, /function\s+chatLineDiff\s*\(/, 'app.js must compute line diffs for code changes');
  const css = readOrFail('ui-refresh.css');
  assert.match(css, /\.chat-tool-command\b/, 'missing .chat-tool-command');
  assert.match(css, /\.chat-change-diff\b/, 'missing .chat-change-diff');
  assert.match(css, /\.chatgpt-home-pickers\b/, 'missing .chatgpt-home-pickers');
  const compact = css.match(/@media \(max-width: 640px\) \{[\s\S]*?\.chat-new-submit\.chatgpt-send[\s\S]*?\}/);
  assert.ok(compact, 'mobile send button override must exist');
  assert.match(compact[0], /flex:\s*0 0 auto/, 'mobile send button must not grow to fill the row');
  assert.match(compact[0], /width:\s*34px/, 'mobile send button must stay compact');
});

test('chat uses colored model marks, live thinking, errors, and cross-provider forks', () => {
  assert.match(app, /function\s+modelMarkInfo\s*\(/, 'app.js must define modelMarkInfo()');
  assert.match(app, /function\s+modelMark\s*\(/, 'app.js must define modelMark()');
  assert.match(app, /--model-color/, 'model marks must be colored');
  const list = functionBlock(app, 'renderChatList');
  assert.match(list, /chatListProviderName\s*\(/, 'chat list rows must show the provider name');
  assert.match(list, /chatListModelName\s*\(/, 'chat list rows must show the model name');
  assert.match(list, /chat-item-provider/, 'chat list rows need a provider label class');
  assert.match(list, /chat-item-model/, 'chat list rows need a model label class');
  assert.match(list, /modelMark\s*\(/, 'chat list rows must use colored model icons');
  const modelBar = functionBlock(app, 'chatSelectionList');
  const helper = functionBlock(app, 'fillChatModelOptions');
  assert.match(modelBar, /fillChatModelOptions\s*\(/, 'model picker must reuse the shared colored model option builder');
  assert.doesNotMatch(helper, /optgroup/, 'model picker must be one flat list without provider groups');
  assert.doesNotMatch(helper, /providerName/, 'model picker must not show provider names');
  assert.match(helper, /dataset\.color/, 'model picker options must carry a model color');
  const messages = functionBlock(app, 'renderChatMessages');
  assert.match(messages, /renderChatErrorBubble/, 'messages must render provider error bubbles');
  assert.match(messages, /conversation\.error/, 'messages must show the conversation provider error');
  assert.match(app, /"chat-error-bubble"/, 'app.js must build .chat-error-bubble');
  assert.match(messages, /chat-thinking/, 'messages must render thinking state');
  assert.match(messages, /chat-fork-chip/, 'forked conversations must show a compact fork chip');
  assert.match(app, /function\s+forkConversationTo\s*\(/, 'app.js must define forkConversationTo()');
  const switchModel = functionBlock(app, 'switchChatModel');
  assert.match(switchModel, /forkConversationTo\s*\(/, 'cross-provider switches must fork real chats');
  const forkMessage = functionBlock(app, 'buildForkMessage');
  assert.match(forkMessage, /textValue\(draft\)/, 'fork must include the full draft');
  assert.doesNotMatch(forkMessage, /slice\(0,\s*1500\)/, 'fork must not cut the draft at 1500 characters');
  const filters = functionBlock(app, 'renderChatFilters');
  assert.match(filters, /modelMark\s*\(/, 'provider filters must use colored model icons');
  assert.match(filters, /chat-filter-label/, 'provider filters must show the provider name');
  const providers = functionBlock(app, 'chatFilterProviders');
  assert.match(providers, /list\.sort\s*\(/, 'provider filters must be sorted by name');
  assert.match(providers, /chatProviderDisplayName\s*\(/, 'provider filters must share the provider display-name helper');
  assert.match(filters, /providerSignature/, 'filter chips must not rebuild when the provider list is unchanged');
});

test('conversation list has provider/model labels and sort control', () => {
  const view = functionBlock(app, 'buildChatView');
  assert.match(view, /chat-sort-row/, 'sidebar must have a sort row');
  assert.match(view, /chat-sort/, 'sidebar must have a sort control');
  assert.match(view, /\["newest",[\s\S]*?"oldest"[\s\S]*?"provider"[\s\S]*?"model"[\s\S]*?"title"/, 'sort control must offer newest, oldest, provider, model, and title orders');
  const list = functionBlock(app, 'renderChatList');
  assert.match(list, /sortKey === "provider"/, 'sorting by provider must compare provider names');
  assert.match(list, /sortKey === "model"/, 'sorting by model must compare model names');
});

test('active conversation header drops meta, actions, and loaded status', () => {
  const view = functionBlock(app, 'buildChatView');
  const active = view.slice(view.indexOf('const head = el("header", "chat-head")'));
  assert.match(active, /chat-title/, 'active conversation keeps the title');
  assert.doesNotMatch(active, /chat-head-meta|chat-head-time/, 'active conversation must not render meta and updated time');
  assert.doesNotMatch(active, /chat-head-actions|chat-session-toggle|chat-head-refresh|chat-head-open|chat-head-agents/, 'active conversation must not render header actions');
  assert.doesNotMatch(active, /chat-live\b|Conversation loaded|chat-live-text/, 'active conversation must not render the loaded status line');
  const update = functionBlock(app, 'updateChatDom');
  assert.doesNotMatch(update, /domChat\.meta|domChat\.live|domChat\.openLink|chat-head-time|chat-live-text/, 'chat updates must not rebuild removed header parts');
});

test('send paths clear the box and wait for slow send responses', () => {
  const send = functionBlock(app, 'submitChatMessage');
  assert.match(send, /timeoutMs:\s*120000/, 'chat send must outlast the 60-90s server helper timeout');
  assert.match(send, /app\.chat\.draft = "";\s*\n\s*if \(input\) input\.value = "";/, 'active chat send must clear draft and textarea at once');
  assert.match(send, /app\.chat\.draft = "";[\s\S]*?if \(input && input\.isConnected\) input\.value = "";/, 'successful send must clear the composer again');
  assert.match(send, /stillCurrent\s*\(/, 'send responses must check the conversation is still open');
  assert.match(send, /if \(!stillCurrent\(\)\)/, 'failed send must not overwrite a different conversation');
  const release = functionBlock(app, 'sendChatMessage');
  assert.match(release, /isConversationRunning\s*\(/, 'Enter/Send must detect a running reply');
  assert.match(release, /queueChatMessage\s*\(/, 'Enter/Send must queue while a reply is running');
  const submit = functionBlock(app, 'submitNewChat');
  const requestAt = submit.indexOf('requestJSON(CHAT_NEW_URL');
  const clearAt = submit.indexOf('app.newChat.message = "";');
  assert.ok(requestAt > 0 && clearAt > 0 && clearAt < requestAt, 'new chat submit must clear the input before the request');
  assert.match(submit, /timeoutMs:\s*180000/, 'new chat send must outlast the 150s Freebuff server timeout');
  assert.match(submit, /messageInput\.disabled = true/, 'new chat input must lock while the request is pending');
  assert.match(submit, /messageInput\.disabled = false/, 'new chat input must unlock after a failed request');
  assert.match(submit, /requestId/, 'stale new chat responses must not overwrite newer input');
  assert.match(submit, /messageInput\.value = message/, 'failed new chat send restores the draft');
});

test('layout pass CSS packs agent cards and fixes chat spacing controls', () => {
  const css = readOrFail('ui-refresh.css');
  assert.match(cssBlocks(css, '.agent-grid'), /columns:\s*340px/, 'Agent cards must use packed columns');
  assert.match(cssBlocks(css, '.agent-card'), /break-inside:\s*avoid/, 'Agent cards must not split across columns');
  assert.match(css, /\.app\.is-chat \.error-region\s*\{[^}]*display:\s*none/, 'offline banner must not add a gap above the chat workspace');
  const pill = css.match(/\.chat-home\.is-chatgpt-home \.chatgpt-composer \.chatgpt-picker-model\s*\{([^}]*)\}/);
  assert.ok(pill, 'home model pill rule must exist');
  assert.match(pill[1], /flex:\s*0 1 auto/, 'home model pill must not stretch');
  assert.match(pill[1], /max-width:\s*min\(220px/, 'home model pill must have a small max width');
  assert.match(css, /\.chat-sort\b/, 'missing .chat-sort');
  assert.match(css, /\.chat-item-provider\b/, 'missing .chat-item-provider');
  assert.match(css, /\.chat-item-model\b/, 'missing .chat-item-model');
  assert.match(css, /@media \(max-width: 980px\) \{[\s\S]*?\.chat-filters\s*\{[^}]*flex-wrap:\s*wrap/, 'provider chips must wrap on narrow screens');
});

test('composer owns the model bar and stays compact', () => {
  const composer = functionBlock(app, 'renderChatComposer');
  assert.match(composer, /chat-composer-tools/, 'renderChatComposer must create .chat-composer-tools');
  assert.match(composer, /modelBar/, 'renderChatComposer must receive the model bar');
  assert.match(composer, /appendChild\(\s*modelBar\s*\)/, 'the model bar must be mounted inside composer tools');
  const rows = [...app.matchAll(/(?:messageInput|input)\.rows\s*=\s*(\d+)/g)].map((match) => Number(match[1]));
  assert.ok(rows.length > 0, 'message textareas must set rows explicitly');
  assert.ok(rows.every((value) => value <= 3), `message textarea rows must be <= 3, got ${rows.join(', ')}`);
});

test('composer placeholder lists detected providers in product order', () => {
  const order = app.match(/DETECTED_PROVIDER_ORDER\s*=\s*\[([^\]]+)\]/);
  assert.ok(order, 'app.js must define DETECTED_PROVIDER_ORDER');
  const ids = [...order[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
  assert.deepEqual(
    ids.slice(0, 5),
    ['opencode', 'deepai', 'copilot', 'codex', 'freebuff'],
    'provider order must be OpenCode, DeepAI, Copilot, Codex, Freebuff'
  );
  assert.match(app, /function\s+chatMessagePlaceholder\s*\(/, 'app.js must have a placeholder builder');
  assert.doesNotMatch(app, /Freebuff[- ]only/i, 'composer must not say Freebuff-only');
});

test('ui-refresh.css has rail, close, composer, and trend rules', () => {
  const css = readOrFail('ui-refresh.css');
  assert.match(css, /\.is-rail-closed\b/, 'missing .is-rail-closed');
  assert.match(cssBlocks(css, '.is-rail-closed'), /grid-template-columns|display:\s*none|width:\s*0|transform/, 'rail collapse needs a layout rule');
  assert.match(css, /\.chat-list-close\b/, 'missing .chat-list-close');
  assert.match(cssBlocks(css, '.chat-list-close'), /display:\s*(?:inline-|flex|grid|block)/, '.chat-list-close must be visible');
  assert.match(css, /\.chat-composer-tools\b/, 'missing .chat-composer-tools');
  assert.match(css, /\.chat-composer-model\b/, 'missing .chat-composer-model');
  assert.match(cssBlocks(css, '.chat-composer-model'), /gap:|padding:|height:|font-size:/, 'composer model needs compact styling');
  assert.match(css, /\.usage-trend-line\b/, 'missing .usage-trend-line');
  assert.match(cssBlocks(css, '.usage-trend-line'), /stroke:/, '.usage-trend-line needs a stroke');
  assert.match(css, /\.usage-trend-area\b/, 'missing .usage-trend-area');
  assert.match(cssBlocks(css, '.usage-trend-area'), /fill:/, '.usage-trend-area needs a fill');
  assert.match(css, /\.usage-trend-dot\b/, 'missing .usage-trend-dot');
  assert.match(cssBlocks(css, '.usage-trend-dot'), /fill:|stroke:/, '.usage-trend-dot needs fill or stroke');
});

test('index.html loads the refresh and analytics assets before app.js', () => {
  const at = (needle) => {
    const position = index.indexOf(needle);
    assert.notEqual(position, -1, `index.html must load ${needle}`);
    return position;
  };
  const appAt = at('src="app.js"');
  const assets = [
    'href="ui-refresh.css"',
    'href="overview-analytics.css"',
    'href="themes.css"',
    'href="chat.css"',
    'src="usage-chart-line.js"',
    'src="overview-analytics.js"',
    'src="chat-markdown.js"',
  ];
  assets.forEach((asset) => assert.ok(at(asset) < appAt, `${asset} must load before app.js`));
  assert.ok(at('src="typing-guard.js"') < at('src="app.js"'), 'typing-guard.js must load before app.js');
  assert.ok(at('href="overview-analytics.css"') > at('href="ui-refresh.css"'), 'overview-analytics.css must load after ui-refresh.css');
  assert.ok(at('href="themes.css"') > at('href="overview-analytics.css"'), 'themes.css must load after overview-analytics.css');
  assert.ok(at('href="chat.css"') > at('href="polish.css"'), 'chat.css must load after polish.css');
  assert.ok(at('src="overview-analytics.js"') > at('src="usage-chart-line.js"'), 'overview-analytics.js must load after usage-chart-line.js');
  assert.ok(at('src="chat-markdown.js"') < at('src="app.js"'), 'chat-markdown.js must load before app.js');
});

test('service worker uses harbor-shell-v25 and precaches all new assets', () => {
  assert.match(sw, /const\s+CACHE\s*=\s*['"]harbor-shell-v25['"]/, 'CACHE must be harbor-shell-v25');
  ['/ui-refresh.css', '/overview-analytics.css', '/themes.css', '/polish.css', '/chat.css', '/typing-guard.js', '/usage-chart-line.js', '/overview-analytics.js', '/chat-markdown.js'].forEach((asset) => {
    assert.match(sw, new RegExp(`['"]${asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`), `SHELL must include ${asset}`);
  });
});

test('chat queue supports queueing, editing, deleting, sending, and interrupting', () => {
  const queue = functionBlock(app, 'queueChatMessage');
  assert.match(queue, /app\.chat\.draft = ""/, 'queueing must clear the composer');
  assert.match(queue, /saveChatQueues\s*\(/, 'queue changes must persist in browser storage');
  const render = functionBlock(app, 'renderChatQueue');
  assert.match(render, /Queued \(/, 'queue panel must show the count');
  for (const label of ['Send now', 'Interrupt & send', 'Edit', 'Delete', 'Clear all', 'Save', 'Cancel']) {
    assert.ok(render.includes(label), `queue panel must offer ${label}`);
  }
  assert.match(render, /chat-queue-input/, 'queue panel must have an inline prompt editor');
  assert.match(functionBlock(app, 'saveChatQueueEdit'), /saveChatQueues\s*\(/, 'editing a queued prompt must persist');
  assert.match(functionBlock(app, 'deleteChatQueueItem'), /saveChatQueues\s*\(/, 'deleting a queued item must persist');
  assert.match(functionBlock(app, 'clearChatQueue'), /saveChatQueues\s*\(/, 'Clear all must persist');
  assert.match(functionBlock(app, 'sendQueuedNow'), /interruptChatMessage\s*\(/, 'Send now must interrupt a running reply');
  assert.match(functionBlock(app, 'maybeDispatchQueue'), /submitChatMessage\s*\(/, 'queue must auto-send when a reply finishes');
  const interrupt = functionBlock(app, 'interruptChatMessage');
  assert.match(interrupt, /CHAT_INTERRUPT_URL/, 'Interrupt must call the server endpoint');
  const composer = functionBlock(app, 'renderChatComposer');
  assert.match(composer, /chat-queue/, 'composer must render a queue host');
  assert.match(composer, /chat-interrupt/, 'composer must render an Interrupt button');
  const state = functionBlock(app, 'updateChatComposerState');
  assert.match(state, /"Queue"/, 'send button must say Queue while running');
  assert.match(state, /domChat\.interrupt/, 'Interrupt button must follow the running state');
  const css = readOrFail('chat.css');
  assert.match(css, /\.chat-queue-panel\b/, 'missing .chat-queue-panel');
  assert.match(css, /\.chat-queue-input\b/, 'missing .chat-queue-input');
  assert.match(css, /\.chat-interrupt\b/, 'missing .chat-interrupt');
  const server = readFileSync(join(ROOT, 'server.mjs'), 'utf8');
  assert.match(server, /pathname === '\/api\/chat\/interrupt'/, 'server must expose /api/chat/interrupt');
  const conv = readFileSync(join(ROOT, 'conversations.mjs'), 'utf8');
  assert.match(conv, /export async function interruptChatMessage/, 'conversations.mjs must export interruptChatMessage');
  assert.match(conv, /'stop', '--thread'/, 'DeepAI interrupt must call the helper stop command');
  const load = functionBlock(app, 'loadState');
  assert.match(load, /STATE_URL/, 'state load must still call /api/state');
  assert.doesNotMatch(load, /CONNECTIONS_URL/, 'state load must not fetch /api/connections again');
  assert.match(sw, /harbor-shell-v25/);
});

test('server caches API responses and compresses static and JSON output', () => {
  const server = readFileSync(join(ROOT, 'server.mjs'), 'utf8');
  assert.match(server, /function createSwrCache\s*\(/, 'server must define the stale-while-revalidate cache');
  assert.match(server, /await stateCache\.get\(\)/, '/api/state must use the cache');
  assert.match(server, /await liveSnapshotCache\.get\(\)/, '/api/live must use the cache');
  assert.match(server, /await conversationsCache\.get\(\)/, '/api/conversations must use the cache');
  assert.match(server, /gzipSync\s*\(/, 'JSON and static text must support gzip');
  assert.match(server, /'ETag': etag/, 'static files must send ETag');
  assert.match(server, /writeHead\(304/, 'static files must answer 304');
  assert.match(server, /stateCache\.refresh\(\)\.catch/, 'server must warm the state cache');
});

test('usage-chart-line.js exposes geometry with valid 7-bucket paths', () => {
  const root = loadBrowserModule('usage-chart-line.js');
  const line = root.HarborUsageLine;
  assert.ok(line, 'window.HarborUsageLine must be exposed');
  assert.equal(typeof line.geometry, 'function', 'HarborUsageLine.geometry must be a function');
  const options = { width: 640, height: 200, margin: { left: 48, right: 20, top: 16, bottom: 32 } };
  const values = [12, 0, 44, 8, 96, 33, 21];
  const geometry = line.geometry(values.map((tokens) => ({ tokens })), options);
  assert.ok(geometry && Array.isArray(geometry.points), 'geometry must return a points array');
  assert.equal(geometry.points.length, 7);
  geometry.points.forEach((point, index) => {
    assert.equal(point.value, values[index]);
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y), `point ${index} must be finite`);
    assert.ok(point.x >= options.margin.left && point.x <= options.width - options.margin.right, `point ${index} x is in range`);
    assert.ok(point.y >= options.margin.top && point.y <= options.height - options.margin.bottom, `point ${index} y is in range`);
  });
  assertSvgPath(geometry.linePath, 'linePath');
  assertSvgPath(geometry.areaPath, 'areaPath');
});

test('usage-chart-line.js keeps all-zero data finite', () => {
  const line = loadBrowserModule('usage-chart-line.js').HarborUsageLine;
  const geometry = line.geometry(Array.from({ length: 7 }, () => ({ tokens: 0 })), { width: 640, height: 200 });
  assert.equal(geometry.points.length, 7);
  assert.ok(geometry.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
  assert.ok(geometry.points.every((point) => point.value === 0));
  assertSvgPath(geometry.linePath, 'all-zero linePath');
  assertSvgPath(geometry.areaPath, 'all-zero areaPath');
  assert.doesNotMatch(geometry.linePath + geometry.areaPath, /NaN|Infinity|undefined/);
});

test('overview-analytics.js exposes render and summarizes a small fixture', () => {
  const root = loadBrowserModule('overview-analytics.js');
  const analytics = root.HarborOverviewAnalytics;
  assert.ok(analytics, 'window.HarborOverviewAnalytics must be exposed');
  assert.equal(typeof analytics.render, 'function', 'HarborOverviewAnalytics.render must be a function');
  assert.equal(typeof analytics.buildAnalytics, 'function', 'HarborOverviewAnalytics.buildAnalytics must be a function');

  const result = analytics.buildAnalytics({
    generatedAt: '2026-01-15T12:00:00.000Z',
    providers: [
      { id: 'opencode', name: 'OpenCode', tokens: { input: 100, output: 50, cacheRead: 25 } },
      { id: 'freebuff', name: 'Freebuff', tokens: { total: 200 } },
      { id: 'codex', name: 'Codex', tokens: { input: 10 } },
    ],
    agents: [
      { status: 'running' },
      { status: 'working' },
      { status: 'completed' },
      { status: 'error' },
      { status: 'idle' },
    ],
  });

  assert.equal(result.tokens.total, 385, 'token total must include components and reported totals');
  assert.equal(result.tokens.input, 110);
  assert.equal(result.tokens.output, 50);
  assert.equal(result.tokens.cache, 25);
  assert.equal(result.tokens.sources, 3);
  assert.equal(result.agents.total, 5);
  assert.equal(result.agents.running, 2);
  assert.equal(result.agents.completed, 1);
  assert.equal(result.agents.failed, 1);
  assert.equal(result.agents.other, 1);
  assert.equal(result.providers.length, 3);
});

test('overview-analytics.css styles the analytics section and cards', () => {
  const css = readOrFail('overview-analytics.css');
  assert.match(css, /\.overview-analytics\b/, 'missing .overview-analytics');
  assert.match(css, /\.ov-card\b/, 'missing .ov-card');
  assert.match(cssBlocks(css, '.overview-analytics'), /\S/, '.overview-analytics needs declarations');
  assert.match(cssBlocks(css, '.ov-card'), /padding:|border:|background:|display:|grid-template|gap:/, '.ov-card needs card styling');
});

test('main data views stretch to the full content width on wide screens', () => {
  const css = readOrFail('redesign.css');
  assert.doesNotMatch(css, /max-width:\s*1440px/, 'data views must not be capped at 1440px');
  assert.doesNotMatch(css, /\.settings-page\s*\{[^}]*max-width:\s*880px/, 'Settings must not be capped at 880px');
  const start = css.indexOf('.view > .overview-grid,');
  assert.notEqual(start, -1, 'full-width view container rule must exist');
  const wide = css.slice(start, css.indexOf('}', start) + 1);
  assert.match(wide, /max-width:\s*none;/, 'wide content containers must have no max width');
  ['.overview-grid', '.settings-page', '.summary-strip', '.agent-summary', '.panel', '.session-group', '.model-groups', '.limit-provider-stack', '.agent-grid', '.agents-toolbar', '.models-toolbar'].forEach((selector) => {
    assert.ok(wide.includes(selector), `${selector} must stretch to the full content width`);
  });
  assert.match(css, /\.settings-page-head\s*\{[^}]*max-width:\s*680px/, 'Settings intro keeps a readable measure');
  assert.match(css, /\.view-note\s*\{[^}]*max-width:\s*920px/, 'View notes keep a readable measure');
  const settingsColumns = css.match(/@media \(min-width: 1500px\)\s*\{[\s\S]*?\.settings-page\s*\{[^}]*columns:\s*2[\s\S]*?\n\}/);
  assert.ok(settingsColumns, 'Settings cards must use two balanced columns on wide screens');
  assert.match(settingsColumns[0], /\.settings-page > \.themes-section[\s\S]*?column-span:\s*all/, 'Themes and intro span the Settings width');
  assert.match(settingsColumns[0], /\.settings-page > \.appearance-row\s*\{[^}]*border:\s*1px solid var\(--line\)/, 'Sidebar row matches the Settings cards in wide columns');
  assert.match(app, /browser shows its own sharing bar while Harbor listens/, 'Audio menu must explain the browser sharing bar');
});

test('app.js stores the trend-line pref and guards both analytics globals', () => {
  assert.match(app, /usageTrendLine\s*:\s*true/, 'usageTrendLine must default to true');
  assert.match(app, /app\.prefs\.usageTrendLine/, 'app.js must read app.prefs.usageTrendLine');
  assert.match(app, /prefUsageTrendLine/, 'app.js must render checkbox id prefUsageTrendLine');
  guardedCall(app, 'HarborUsageLine.geometry');
  guardedCall(app, 'HarborOverviewAnalytics.render');
});

test('Overview is renamed Dashboard and the mobile top gap is removed off Dashboard', () => {
  assert.match(index, /<h1 id="pageTitle">Dashboard<\/h1>/, 'page title must say Dashboard');
  assert.match(index, /data-section="overview"[^>]*title="Dashboard"/, 'nav link title must say Dashboard');
  assert.match(index, /<span>Dashboard<\/span>/, 'nav label must say Dashboard');
  assert.doesNotMatch(index, />Overview</, 'visible Overview label must be gone');
  assert.match(app, /VIEWS\s*=\s*\{\s*overview:\s*"Dashboard"/, 'VIEWS.overview must say Dashboard');
  assert.match(app, /classList\.toggle\("is-dashboard",\s*app\.section === "overview"\)/, 'app root must mark the Dashboard view');
  assert.match(app, /name === "dashboard"\s*\)\s*return "overview"/, 'the #dashboard hash must resolve to Dashboard');
  const css = readOrFail('ui-refresh.css');
  const mobileShell = css.match(/@media \(max-width: 980px\) \{\s*\.app:not\(\.is-dashboard\) \.topbar\s*\{[^}]*\}/);
  assert.ok(mobileShell, 'mobile top bar hide rule must exist');
  assert.match(mobileShell[0], /display:\s*none/, 'top bar must be hidden off Dashboard on mobile');
  assert.match(css, /\.app:not\(\.is-dashboard\):not\(\.is-chat\) \.main-content\s*\{[^}]*padding-top:\s*12px/, 'non-Dashboard pages need compact top padding');
});

test('silent stats polls never rebuild the view under someone who is typing', () => {
  const load = functionBlock(app, 'loadState');
  assert.match(load, /const\s+silent\s*=\s*Boolean\(options && options\.silent\)/, 'loadState must track silent polls');
  assert.match(load, /const\s+chatHomeReady\s*=\s*app\.section === "chat" && !app\.chat\.conversation && app\.data/, 'loadState must detect the ready Chat home');
  assert.match(load, /const\s+typing\s*=\s*isTypingNow\(\)/, 'loadState must check whether a text field has focus');
  assert.match(load, /typing \|\| \(silent && chatHomeReady\)/, 'any focused text field, not just Chat home, must skip the content rebuild');
  assert.match(load, /const\s+keepContent\s*=\s*Boolean\(app\.data\)/, 'content may only be kept once data has rendered');

  const content = functionBlock(app, 'renderContent');
  assert.match(content, /const typing = captureTyping\(\)/, 'renderContent must capture the focused field before replacing the DOM');
  assert.match(content, /restoreTyping\(typing\)/, 'renderContent must put focus and typing back after the rebuild');
  assert.match(app, /function\s+isTypingNow\s*\(/, 'app.js must expose isTypingNow()');
  assert.match(app, /function\s+captureTyping\s*\(/, 'app.js must expose captureTyping()');
  assert.match(app, /function\s+restoreTyping\s*\(/, 'app.js must expose restoreTyping()');
  assert.match(app, /window\.HarborTypingGuard/, 'the guard must come from typing-guard.js');

  const grow = functionBlock(app, 'autoGrowComposer');
  assert.match(grow, /minHeight/, 'composer autosize must accept a minimum height');
  const home = functionBlock(app, 'buildNewChatHome');
  assert.match(home, /autoGrowComposer\(messageInput, 36, 160\)/, 'new-chat composer must start at a compact height');
});

test('chat model bar has no New chat button or Effort label text', () => {
  const bar = functionBlock(app, 'renderChatModelBar');
  assert.doesNotMatch(bar, /chat-model-new/, 'the chatbar must not create a New chat button');
  assert.doesNotMatch(bar, /"New chat"/, 'the chatbar must not render New chat text');
  assert.doesNotMatch(bar, /chat-model-label/, 'the chatbar must not render an Effort label span');
  assert.match(bar, /aria-label", "Effort"/, 'effort select needs an accessible label');
  assert.match(bar, /fillEffortSelect\s*\(/, 'effort picker must stay available');
});

test('new-chat home composer is compact with one toolbar row and even gaps', () => {
  const css = readOrFail('ui-refresh.css');
  const compact = css.match(/\.chat-home\.is-chatgpt-home \.chatgpt-composer\s*\{([^}]*)\}/);
  assert.ok(compact, 'compact home composer rule must exist');
  assert.match(compact[1], /display:\s*grid/);
  assert.match(compact[1], /grid-template-areas:[\s\S]*"attach pickers send"/, 'attach, pickers, and send must share one toolbar row');
  assert.match(compact[1], /gap:\s*6px/, 'composer toolbar needs even 6px gaps');
  assert.match(compact[1], /padding:\s*10px 10px 9px 12px/, 'composer padding must be smaller');
  const actions = css.match(/\.chat-home\.is-chatgpt-home \.chatgpt-composer > \.chatgpt-composer-actions\s*\{([^}]*)\}/);
  assert.ok(actions && /display:\s*contents/.test(actions[1]), 'actions wrapper must let attach and send join the grid row');
  assert.match(css, /\.chat-home\.is-chatgpt-home \.chatgpt-composer > \.chat-new-message\s*\{[^}]*min-height:\s*36px/, 'composer textarea must be shorter');
  assert.match(css, /\.chat-home\.is-chatgpt-home \.chatgpt-composer \.chatgpt-picker\s*\{[^}]*height:\s*30px/, 'home pickers must be compact');
  assert.match(css, /\.chat-home\.is-chatgpt-home \.chatgpt-composer \.chatgpt-composer-actions > \.chat-new-submit\.chatgpt-send\s*\{[^}]*width:\s*32px/, 'home send button must be compact');
});

test('Dashboard stats refresh keeps expanded token-day rows and focus', () => {
  const renderAll = functionBlock(app, 'renderAll');
  assert.match(renderAll, /captureTokenDayState\s*\(/, 'renderAll must save open day rows before rebuilding Dashboard');
  assert.match(renderAll, /restoreTokenDayState\s*\(/, 'renderAll must restore day rows after rebuilding Dashboard');
  const capture = functionBlock(app, 'captureTokenDayState');
  assert.match(capture, /ov-token-day\[open\]\[data-date\]/, 'capture must find open token days by date');
  const restore = functionBlock(app, 'restoreTokenDayState');
  assert.match(restore, /setAttribute\("open"/, 'restore must reopen saved days');
  assert.match(restore, /target\.focus/, 'restore must return focus to the active day summary');
});

test('+ Agents dialog offers DeepAI and Freebuff with valid spawn payloads', () => {
  const draw = functionBlock(app, 'drawSpawnDialog');
  assert.match(draw, /spawn-providers/, 'dialog must render provider choices');
  assert.match(draw, /data-spawn-provider/, 'provider buttons need a data hook');
  assert.match(draw, /spawn-options/, 'dialog must render the DeepAI options row');
  assert.match(draw, /spawn-count/, 'dialog must render the DeepAI agent count');
  assert.match(draw, /spawn-model/, 'dialog must render the DeepAI model picker');
  assert.match(draw, /spawn-effort/, 'dialog must render the DeepAI effort picker');
  assert.match(draw, /spawn-provider-status/, 'dialog must render provider status');
  assert.match(draw, /spawn-block-note/, 'dialog must render a visible blocked-reason note');
  const update = functionBlock(app, 'updateSpawnUi');
  assert.match(update, /DeepAI/, 'dialog must show DeepAI status text');
  assert.match(update, /Freebuff/, 'dialog must show Freebuff status text');
  assert.match(update, /freeSlots/, 'dialog must use DeepAI free slots');
  assert.match(update, /projectFolder/, 'dialog must show the working folder');
  assert.match(update, /blockNote/, 'dialog must show blocked reasons in the form');
  const submit = functionBlock(app, 'submitSpawn');
  assert.match(submit, /provider:\s*provider/, 'spawn request must include the provider');
  assert.match(submit, /body\.count\s*=\s*count/, 'DeepAI request must include the agent count');
  assert.match(submit, /body\.model\s*=\s*form\.model/, 'DeepAI request must include the model');
  assert.match(submit, /body\.effort\s*=\s*form\.effort/, 'DeepAI request must include the effort');
  const close = functionBlock(app, 'closeSpawnDialog');
  assert.match(close, /app\.spawn\.busy/, 'dialog must stay locked while a spawn is in flight');
  const css = readOrFail('upgrade.css');
  assert.match(css, /\.spawn-providers\b/, 'missing .spawn-providers');
  assert.match(css, /\.spawn-provider\b/, 'missing .spawn-provider');
  assert.match(css, /\.spawn-options\b/, 'missing .spawn-options');
  assert.match(css, /\.spawn-count-controls\b/, 'missing .spawn-count-controls');
  assert.match(css, /\.spawn-block-note\b/, 'missing .spawn-block-note');
  assert.match(css, /\.spawn-modal \.spawn-count-controls \.settings-input\b/, 'count input needs a mobile-safe width');
});

test('live activity row expands in place with the running command and output', () => {
  assert.match(app, /function\s+chatLiveActivityInfo\s*\(/, 'live activity collector must exist');
  assert.match(app, /function\s+chatTypingDetailsBody\s*\(/, 'typing details body builder must exist');
  const messages = functionBlock(app, 'renderChatMessages');
  assert.match(messages, /el\("details", "chat-typing is-live"\)/, 'typing row must be an expandable details element');
  assert.match(messages, /wireDetail\(typing, "live\|typing", false\)/, 'typing row must keep its open state across polls');
  assert.match(messages, /chatTypingDetailsBody\(conversation, live\)/, 'typing row must include its detail body');
  const body = functionBlock(app, 'chatTypingDetailsBody');
  assert.match(body, /"Command"/, 'running command must be labeled Command');
  assert.match(body, /"Output"/, 'running command must show Output');
  assert.match(body, /is-pending/, 'missing output must show a pending line');
  assert.match(body, /chat-typing-pre/, 'details must use expandable preformatted blocks');
  const dom = functionBlock(app, 'updateChatDom');
  assert.doesNotMatch(dom, /Last activity:/, 'the top live line must not repeat the last command');
  const css = readOrFail('ui-refresh.css');
  assert.match(css, /\.chat-typing > \.chat-typing-summary\b/, 'typing summary needs summary styling');
  assert.match(css, /\.chat-typing\[open\] > \.chat-typing-summary::after\b/, 'typing row needs an open chevron');
  assert.match(css, /\.chat-typing-details\b/, 'typing details need panel styling');
  assert.match(css, /\.chat-typing-pre\b/, 'typing details need command/output styling');
});

test('new DeepAI chats default to DeepSeek V4.1 Flash 1214 instead of the last used model', () => {
  assert.match(app, /deepaiModel:\s*"deepseek-v4\.1-flash"/, 'DeepAI default model must stay deepseek-v4.1-flash');
  assert.match(app, /id:\s*"deepseek-v4\.1-flash",\s*label:\s*"DeepSeek V4\.1 Flash 1214"/, 'fallback label must match the 1214 model');
  const selection = functionBlock(app, 'currentNewChatSelection');
  assert.match(selection, /defaults\.model/, 'new chat must use the configured default model');
  assert.match(selection, /:\s*"deepai"/, 'fresh new chat must default to the DeepAI provider');
  assert.doesNotMatch(selection, /lastChat|last\.model|last\.provider/, 'new chat must not reuse the last used provider or model');
  const open = functionBlock(app, 'openNewChatHome');
  assert.match(open, /if \(!keepAttachments\)\s*\{[\s\S]*?app\.newChat\.touched = false/, 'fresh new chats must reset the touched picker state');
});

test('chat keeps a solid reading surface so text stays readable over the background', () => {
  const css = readOrFail('ui-refresh.css');
  const chatCss = readOrFail('chat.css');
  assert.match(css, /\.app\.is-chat \.chat-main\s*\{[^}]*background:\s*var\(--rd-chat-bg\)/, 'chat main must be opaque');
  assert.match(css, /\.app\.is-chat \.chat-composer-wrap\s*\{[^}]*background:\s*var\(--rd-chat-bg\)/, 'composer wrap must be opaque');
  assert.doesNotMatch(css, /color-mix\(in srgb, var\(--rd-chat-bg\) 58%, transparent\)/, 'translucent chat main must stay removed');
  assert.doesNotMatch(css, /color-mix\(in srgb, var\(--rd-chat-bg\) 45%, transparent\)/, 'translucent composer must stay removed');
  assert.match(chatCss, /\.chat-text-block\.chat-markdown\s*\{[^}]*white-space:\s*normal/, 'markdown blocks must not inherit pre-wrap');
});
