import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function listFiles(dir, extension) {
  const full = path.join(ROOT, dir);
  return fs.readdirSync(full, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => path.join(dir, entry.name));
}

test('all server, script, and browser JavaScript files pass node --check', () => {
  const files = [
    ...listFiles('.', '.mjs'),
    ...listFiles('collectors', '.mjs'),
    ...listFiles('scripts', '.mjs'),
    ...listFiles('skills/harbor/scripts', '.mjs'),
    ...listFiles('termux', '.mjs'),
    ...listFiles('public', '.js'),
  ];
  assert.ok(files.length > 20, 'expected to find project JavaScript files');
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(ROOT, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${file} failed syntax check:\n${result.stderr}`);
  }
});

test('service worker shell files exist and the cache name is versioned', () => {
  const source = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  const cache = source.match(/const CACHE = 'harbor-shell-v(\d+)';/);
  assert.ok(cache && Number(cache[1]) >= 34, 'service worker cache name should be bumped');
  const shellMatch = source.match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(shellMatch, 'SHELL list not found in sw.js');
  const entries = Array.from(shellMatch[1].matchAll(/'([^']+)'/g), (match) => match[1]);
  assert.ok(entries.includes('/app.js'));
  assert.ok(entries.includes('/index.html'));
  for (const entry of entries) {
    if (entry === '/') continue;
    const file = path.join(ROOT, 'public', entry.replace(/^\/+/, ''));
    assert.ok(fs.existsSync(file), `service worker asset is missing: ${entry}`);
  }
});

test('bundled Harbor skill replaces xqc-swarm and includes its helper scripts', () => {
  const root = path.join(ROOT, 'skills', 'harbor');
  for (const file of ['SKILL.md', 'FREEBUFF-CONTACT.md', 'scripts/deepai-swarm.mjs', 'scripts/freebuff-contact.mjs', 'scripts/swarm-mcp.mjs']) {
    assert.equal(fs.existsSync(path.join(root, file)), true, `missing bundled skill file: ${file}`);
  }
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\r?\nname: harbor\r?\n/);
  assert.doesNotMatch(skill, /xqc-swarm/i);
  assert.match(skill, /DeepAI Code/);
  assert.match(skill, /Freebuff CLI/);
  for (const file of ['scripts/deepai-swarm.mjs', 'scripts/freebuff-contact.mjs', 'scripts/swarm-mcp.mjs', 'FREEBUFF-CONTACT.md']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /xqc-swarm/i, `${file} should use the Harbor name`);
  }
});

test('repository metadata files exist and package.json is valid', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'harbor');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.type, 'module');
  assert.ok(pkg.engines && /26/.test(pkg.engines.node), 'package.json should record the Node 26 requirement');
  assert.equal(pkg.scripts.test, 'node --test');
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')));
  assert.match(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'), /^MIT License/);
  assert.ok(fs.existsSync(path.join(ROOT, 'CONTRIBUTING.md')));
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'workflows', 'ci.yml')));
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'ISSUE_TEMPLATE', 'bug_report.yml')));
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'ISSUE_TEMPLATE', 'feature_request.yml')));
});
