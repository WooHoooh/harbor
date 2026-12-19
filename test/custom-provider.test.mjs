import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-custom-provider-'));
process.env.HARBOR_DATA_DIR = dataDir;

const requests = [];
let blockModels = false;

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => resolve(body));
  });
}

function replyText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter((part) => part && part.type === 'text').map((part) => part.text || '').join('\n');
  }
  return '';
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const openaiServer = await startServer(async (req, res) => {
  const raw = await readBody(req);
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  requests.push({ path: req.url, method: req.method, headers: req.headers, body: parsed });
  const send = (status, payload) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (req.url === '/v1/models') {
    if (blockModels) return send(403, { error: { code: 'IP_NOT_ALLOWED', message: 'IP access denied.' } });
    return send(200, { data: [
      { id: 'fake/chat-one', name: 'Fake Chat One' },
      { id: 'fake/chat-two' },
      { id: 'fake/chat:free', name: 'Fake Chat Free' },
      { id: 'fake/text-embedding-3', name: 'Embedding' },
      { id: 'fake/whisper-1' },
      { id: 'fake/image-gen' },
    ] });
  }
  if (req.url === '/api/pricing') {
    return send(200, { data: [
      { model_name: 'fake/chat-one', tags: 'Text', supported_endpoint_types: ['openai'] },
      { model_name: 'fake/chat-two', tags: 'Text', supported_endpoint_types: ['openai', 'openai-response'] },
      { model_name: 'fake/image-only', tags: 'Image', supported_endpoint_types: ['openai'] },
      { model_name: 'fake/video-only', tags: 'Video', supported_endpoint_types: [] },
      { model_name: 'fake/claude-style', tags: 'Text', supported_endpoint_types: ['anthropic'] },
    ] });
  }
  if (req.url === '/v1/chat/completions') {
    if (parsed && parsed.model === 'fail-model') return send(500, { error: { message: 'Server exploded' } });
    if (parsed && parsed.model === 'slow-model') {
      const timer = setTimeout(() => {
        if (!res.writableEnded) send(200, { choices: [{ message: { content: 'late reply' } }] });
      }, 2500);
      res.on('close', () => clearTimeout(timer));
      return;
    }
    const last = parsed.messages[parsed.messages.length - 1];
    return send(200, { choices: [{ message: { role: 'assistant', content: `echo(${parsed.model}): ${replyText(last.content)}` } }] });
  }
  send(404, { error: 'not found' });
});

const anthropicServer = await startServer(async (req, res) => {
  const raw = await readBody(req);
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  requests.push({ path: req.url, method: req.method, headers: req.headers, body: parsed, anthropic: true });
  const send = (status, payload) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (req.url === '/v1/models') {
    return send(200, { data: [{ id: 'claude-fake-1', display_name: 'Claude Fake 1' }] });
  }
  if (req.url === '/v1/messages') {
    const last = parsed.messages[parsed.messages.length - 1];
    return send(200, { content: [{ type: 'text', text: `anthropic(${parsed.model}): ${replyText(last.content)}` }] });
  }
  send(404, { error: 'not found' });
});

const openaiBase = `http://127.0.0.1:${openaiServer.address().port}/v1`;
const anthropicBase = `http://127.0.0.1:${anthropicServer.address().port}`;

const connections = await import('../connections.mjs');
const conversations = await import('../conversations.mjs');

async function waitDone(provider, id, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const conversation = await conversations.getConversation(provider, id);
    if (conversation && !conversation.running) return conversation;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('Timed out waiting for the custom chat reply.');
}

after(async () => {
  openaiServer.closeAllConnections?.();
  anthropicServer.closeAllConnections?.();
  await new Promise((resolve) => openaiServer.close(resolve));
  await new Promise((resolve) => anthropicServer.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('custom OpenAI provider lists chat models and supports the full chat flow', async () => {
  const saved = await connections.saveConnection({ name: 'Fake OpenAI', protocol: 'openai', baseUrl: openaiBase, apiKey: 'sk-test' });
  assert.equal(saved.id, 'custom-fake-openai');

  let providers = await connections.getKnownProviders();
  let provider = providers.find((entry) => entry.id === saved.id);
  assert.ok(provider, 'custom provider should be listed by /api/providers');
  assert.equal(provider.models.length, 3);
  assert.ok(provider.models.some((model) => model.id === 'fake/chat-one' && model.label === 'Fake Chat One'));
  assert.ok(provider.models.some((model) => model.id === 'fake/chat:free' && model.label === 'Fake Chat Free'));
  assert.ok(!provider.models.some((model) => /embedding|whisper|image/.test(model.id)));
  assert.equal(provider.modelsSource, 'api');
  assert.equal(provider.modelsError, '');

  const created = await conversations.createChat({ provider: provider.id, model: 'fake/chat-one', message: 'Hello there' });
  assert.equal(created.ok, true);
  assert.equal(created.provider, provider.id);
  assert.equal(created.modelName, 'Fake Chat One');
  const firstConversation = await waitDone(provider.id, created.threadId);
  assert.equal(firstConversation.messages.length, 2);
  assert.equal(firstConversation.messages[1].text, 'echo(fake/chat-one): Hello there');
  assert.equal(firstConversation.messages[1].streaming, false);
  assert.equal(firstConversation.title, 'Hello there');

  const firstRequest = requests.filter((entry) => entry.path === '/v1/chat/completions').at(-1);
  assert.equal(firstRequest.headers.authorization, 'Bearer sk-test');
  assert.equal(firstRequest.body.model, 'fake/chat-one');
  assert.equal(firstRequest.body.messages.length, 1);

  const sent = await conversations.sendChatMessage(provider.id, created.threadId, 'Second turn');
  assert.equal(sent.ok, true);
  const secondConversation = await waitDone(provider.id, created.threadId);
  assert.equal(secondConversation.messages.length, 4);
  assert.equal(secondConversation.messages[3].text, 'echo(fake/chat-one): Second turn');
  const secondRequest = requests.filter((entry) => entry.path === '/v1/chat/completions').at(-1);
  assert.deepEqual(secondRequest.body.messages.map((entry) => entry.role), ['user', 'assistant', 'user']);
  assert.equal(secondRequest.body.messages[1].content, 'echo(fake/chat-one): Hello there');

  const switched = await conversations.configureChatModel(provider.id, created.threadId, 'fake/chat-two', '');
  assert.equal(switched.modelName, 'fake/chat-two');
  assert.equal(switched.effort, '');
  const sentAgain = await conversations.sendChatMessage(provider.id, created.threadId, 'Third turn');
  assert.equal(sentAgain.model, 'fake/chat-two');
  const thirdConversation = await waitDone(provider.id, created.threadId);
  assert.equal(thirdConversation.messages[5].text, 'echo(fake/chat-two): Third turn');
  assert.equal(thirdConversation.modelName, 'fake/chat-two');

  const colonChat = await conversations.createChat({ provider: provider.id, model: 'fake/chat:free', message: 'Colon model' });
  const colonConversation = await waitDone(provider.id, colonChat.threadId);
  assert.equal(colonConversation.messages[1].text, 'echo(fake/chat:free): Colon model');

  const listed = await conversations.listConversations();
  const summary = listed.conversations.find((entry) => entry.provider === provider.id && entry.id === created.threadId);
  assert.ok(summary, 'custom chat should be listed');
  assert.equal(summary.providerName, 'Fake OpenAI');
  assert.equal(summary.title, 'Hello there');

  const renamed = await conversations.renameConversation(provider.id, created.threadId, 'Renamed custom chat');
  assert.equal(renamed.ok, true);
  assert.equal((await conversations.getConversation(provider.id, created.threadId)).title, 'Renamed custom chat');

  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'custom-chats.json'), 'utf8'));
  assert.ok(stored.chats[`${provider.id}:${created.threadId}`]);

  const savedAgain = await connections.saveConnection({ provider: provider.id, apiKey: 'sk-test-2' });
  assert.equal(savedAgain.id, provider.id);
  providers = await connections.getKnownProviders();
  provider = providers.find((entry) => entry.id === provider.id);
  assert.equal(provider.models.length, 3);
});

test('custom chat reports provider errors and can be interrupted', async () => {
  const providerId = 'custom-fake-openai';
  const badChat = await conversations.createChat({ provider: providerId, model: 'fail-model', message: 'Break' });
  const badConversation = await waitDone(providerId, badChat.threadId);
  assert.equal(badConversation.messages[1].error, 'Provider returned HTTP 500: Server exploded');
  assert.equal(badConversation.messages[1].text, '');
  assert.equal(badConversation.running, false);

  const slowChat = await conversations.createChat({ provider: providerId, model: 'slow-model', message: 'Slow' });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const stopped = await conversations.interruptChatMessage(providerId, slowChat.threadId);
  assert.equal(stopped.interrupted, true);
  const slowConversation = await waitDone(providerId, slowChat.threadId, 1500);
  assert.equal(slowConversation.running, false);
  assert.equal(slowConversation.messages[1].error, 'Request stopped.');
});

test('model discovery falls back to the public pricing list when /models is blocked', async () => {
  blockModels = true;
  try {
    const saved = await connections.saveConnection({ name: 'Blocked Models', protocol: 'openai', baseUrl: openaiBase, apiKey: 'sk-test' });
    const providers = await connections.getKnownProviders();
    const blocked = providers.find((entry) => entry.id === saved.id);
    assert.deepEqual(blocked.models.map((model) => model.id).sort(), ['fake/chat-one', 'fake/chat-two', 'fake/claude-style']);
    assert.equal(blocked.modelsSource, 'pricing');
    assert.match(blocked.modelsError, /HTTP 403/);
    assert.match(blocked.modelsError, /IP access denied/);
    assert.match(blocked.modelsError, /public pricing list/);
  } finally {
    blockModels = false;
  }
});

test('custom Anthropic provider lists models and chats', async () => {
  const saved = await connections.saveConnection({ name: 'Fake Anthropic', protocol: 'anthropic', baseUrl: anthropicBase, apiKey: 'ak-test' });
  const providers = await connections.getKnownProviders();
  const provider = providers.find((entry) => entry.id === saved.id);
  assert.deepEqual(provider.models.map((model) => model.id), ['claude-fake-1']);
  assert.equal(provider.models[0].label, 'Claude Fake 1');

  const created = await conversations.createChat({ provider: saved.id, model: 'claude-fake-1', message: 'Hi Claude' });
  const conversation = await waitDone(saved.id, created.threadId);
  assert.equal(conversation.messages[1].text, 'anthropic(claude-fake-1): Hi Claude');
  const request = requests.filter((entry) => entry.anthropic && entry.path === '/v1/messages').at(-1);
  assert.equal(request.headers['x-api-key'], 'ak-test');
  assert.equal(request.headers['anthropic-version'], '2023-06-01');
  assert.equal(request.body.max_tokens, 4096);
});

test('custom OpenAI provider sends image attachments as image_url blocks', async () => {
  const providerId = 'custom-fake-openai';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const image = conversations.storeChatAttachment({ name: 'pasted-image-20261219-120000.png', data: png, mime: 'image/png' });
  const notes = conversations.storeChatAttachment({ name: 'notes.txt', data: Buffer.from('red square'), mime: 'text/plain' });
  const binary = conversations.storeChatAttachment({ name: 'archive.bin', data: Buffer.from([0, 1, 2, 3]), mime: 'application/octet-stream' });
  const created = await conversations.createChat({
    provider: providerId,
    model: 'fake/chat-one',
    message: 'What is in this image?',
    attachments: [
      { id: image.id, name: image.name, size: image.size, mime: image.mime },
      { id: notes.id, name: notes.name, size: notes.size, mime: notes.mime },
      { id: binary.id, name: binary.name, size: binary.size, mime: binary.mime },
    ],
  });
  assert.equal(created.ok, true);
  const conversation = await waitDone(providerId, created.threadId);
  assert.match(conversation.messages[1].text, /^echo\(fake\/chat-one\): What is in this image\?/);

  const request = requests.filter((entry) => entry.path === '/v1/chat/completions').at(-1);
  const last = request.body.messages.at(-1);
  assert.equal(last.role, 'user');
  assert.ok(Array.isArray(last.content));
  const textPart = last.content.find((part) => part.type === 'text');
  assert.ok(textPart.text.includes('What is in this image?'));
  assert.ok(textPart.text.includes('--- Attached file: notes.txt ---\nred square'));
  assert.ok(textPart.text.includes('archive.bin'));
  assert.ok(!textPart.text.includes('pasted-image-20261219-120000.png'));
  const imagePart = last.content.find((part) => part.type === 'image_url');
  assert.ok(imagePart);
  assert.equal(imagePart.image_url.url, `data:image/png;base64,${png.toString('base64')}`);

  const followUp = await conversations.sendChatMessage(providerId, created.threadId, 'And now?', []);
  assert.equal(followUp.ok, true);
  await waitDone(providerId, created.threadId);
  const secondRequest = requests.filter((entry) => entry.path === '/v1/chat/completions').at(-1);
  assert.equal(secondRequest.body.messages.length, 3);
  assert.ok(Array.isArray(secondRequest.body.messages[0].content));
  assert.ok(secondRequest.body.messages[0].content.some((part) => part.type === 'image_url'));
  assert.deepEqual(secondRequest.body.messages[2], { role: 'user', content: 'And now?' });
});

test('custom Anthropic provider sends image attachments as base64 image blocks', async () => {
  const saved = await connections.saveConnection({ name: 'Fake Anthropic', protocol: 'anthropic', baseUrl: anthropicBase, apiKey: 'ak-test' });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const image = conversations.storeChatAttachment({ name: 'pasted-image-20261219-120500.png', data: png, mime: 'image/png' });
  const created = await conversations.createChat({
    provider: saved.id,
    model: 'claude-fake-1',
    message: 'Describe this screenshot',
    attachments: [{ id: image.id, name: image.name, size: image.size, mime: image.mime }],
  });
  assert.equal(created.ok, true);
  const conversation = await waitDone(saved.id, created.threadId);
  assert.equal(conversation.messages[1].text, 'anthropic(claude-fake-1): Describe this screenshot');

  const request = requests.filter((entry) => entry.anthropic && entry.path === '/v1/messages').at(-1);
  const last = request.body.messages.at(-1);
  assert.equal(last.role, 'user');
  assert.ok(Array.isArray(last.content));
  const imageBlock = last.content.find((part) => part.type === 'image');
  assert.ok(imageBlock);
  assert.deepEqual(imageBlock.source, { type: 'base64', media_type: 'image/png', data: png.toString('base64') });
  const textBlock = last.content.find((part) => part.type === 'text');
  assert.equal(textBlock.text, 'Describe this screenshot');
});
