



import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureFreebuffMcp } from './mcp.mjs';
import { ensureHarborSkill } from './dependencies.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO = String(process.env.HARBOR_UPDATE_REPO || 'prsevend/harbor').replace(/^\/+|\/+$/g, '');
const BRANCH = String(process.env.HARBOR_UPDATE_BRANCH || 'main').trim() || 'main';
const FETCH_TIMEOUT_MS = 30000;



const PROTECTED_TOP = new Set([
  'data',
  '.git',
  'node_modules',
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.cloud-attachments',
  '.DS_Store',
  'Thumbs.db',
]);

function protectedEntry(name) {
  const base = String(name || '');
  return PROTECTED_TOP.has(base) || base.startsWith('.env');
}

async function fileExists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

export async function currentVersion() {
  try {
    const text = await readFile(path.join(ROOT, 'server.mjs'), 'utf8');
    const match = text.match(/const\s+SERVER_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (match && match[1]) return match[1].trim();
  } catch {

  }
  try {
    const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch {

  }
  return '0.0.0';
}

export function compareVersions(a, b) {
  const left = String(a || '0').replace(/^v/i, '').split(/[.-]/).map((value) => Number.parseInt(value, 10) || 0);
  const right = String(b || '0').replace(/^v/i, '').split(/[.-]/).map((value) => Number.parseInt(value, 10) || 0);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchText(url, options = {}) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'Harbor-Updater',
      Accept: options.accept || 'application/json',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    const error = new Error(`GitHub returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.text();
}

function runGit(args) {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn('git', args, { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve({ code: -1, output: '' });
      return;
    }
    const timer = setTimeout(() => { try { child.kill(); } catch {   } resolve({ code: -1, output: '' }); }, 4000);
    child.stdout.on('data', (chunk) => { output += chunk.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, output: '' }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output: output.trim() });
    });
  });
}

async function localCommit() {
  const result = await runGit(['rev-parse', 'HEAD']);
  return result.code === 0 ? result.output : '';
}



async function commitRelation(remote, local) {
  if (!remote || !local) return 'unknown';
  if (remote === local) return 'same';
  if (!(await fileExists(path.join(ROOT, '.git')))) return 'unknown';
  if ((await runGit(['merge-base', '--is-ancestor', remote, local])).code === 0) return 'ahead';
  if ((await runGit(['merge-base', '--is-ancestor', local, remote])).code === 0) return 'behind';
  return 'diverged';
}

async function remoteInfo() {
  let version = '';
  try {
    const source = await fetchText(`https://raw.githubusercontent.com/${REPO}/${encodeURIComponent(BRANCH)}/server.mjs`, { accept: 'text/plain' });
    const match = source.match(/const\s+SERVER_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (match && match[1]) version = match[1].trim();
  } catch (error) {
    if (error && error.status === 404) throw new Error(`Could not find ${REPO} on GitHub`);
    throw error;
  }
  let commit = '';
  let publishedAt = null;
  let message = '';
  try {
    const payload = JSON.parse(await fetchText(`https://api.github.com/repos/${REPO}/commits/${encodeURIComponent(BRANCH)}`));
    commit = typeof payload.sha === 'string' ? payload.sha : '';
    publishedAt = payload.commit?.committer?.date || payload.commit?.author?.date || null;
    message = typeof payload.commit?.message === 'string' ? payload.commit.message.split(/\r?\n/)[0].slice(0, 120) : '';
  } catch {

  }
  return { version, commit, publishedAt, message };
}



function decideUpdate(current, remote, local, relation) {
  const cmp = remote.version ? compareVersions(remote.version, current) : 0;
  if (cmp < 0) return { available: false, reason: 'Installed version is newer than GitHub' };
  if (cmp > 0) return { available: true, reason: 'A newer version is on GitHub' };
  if (!remote.commit || !local) return { available: false, reason: 'Already up to date' };
  if (relation === 'behind') return { available: true, reason: 'Newer commits are on GitHub' };
  if (relation === 'ahead' || relation === 'same') return { available: false, reason: 'Local commit is up to date or ahead' };
  return { available: false, reason: 'Already up to date' };
}

async function inspectUpdate() {
  const current = await currentVersion();
  const remote = await remoteInfo();
  const local = await localCommit();
  const relation = await commitRelation(remote.commit, local);
  const decision = decideUpdate(current, remote, local, relation);
  return { current, remote, local, relation, decision };
}

export async function checkForUpdate() {
  const inspected = await inspectUpdate();
  const { current, remote, local, relation, decision } = inspected;
  return {
    ok: true,
    repo: REPO,
    branch: BRANCH,
    currentVersion: current,
    latestVersion: remote.version || current,
    localCommit: local || null,
    latestCommit: remote.commit || null,
    publishedAt: remote.publishedAt,
    message: remote.message,
    localRelation: relation,
    available: decision.available,
    reason: decision.reason,
  };
}

async function extractTarball(archive, destination) {
  return new Promise((resolve, reject) => {
    let child;
    const tar = process.platform === 'win32'
      ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
    try {
      child = spawn(tar, ['-xzf', archive, '-C', destination], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      reject(new Error(`Could not start tar: ${error.message}`));
      return;
    }
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (error) => reject(new Error(`Could not extract update: ${error.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Could not extract update (tar exit ${code}${stderr ? `: ${stderr.trim().slice(0, 160)}` : ''})`));
    });
  });
}

async function collectInstallFiles(source, relative = '', found = []) {
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    const top = rel.split('/')[0];
    if (protectedEntry(top) || entry.name.startsWith('.env')) continue;
    const from = path.join(source, entry.name);
    if (entry.isDirectory()) {
      await collectInstallFiles(from, rel, found);
    } else if (entry.isFile()) {
      found.push(rel);
    }
  }
  return found;
}




async function installTreeWithRollback(sourceRoot, backupRoot) {
  const files = await collectInstallFiles(sourceRoot);
  const applied = [];
  try {
    for (const rel of files) {
      const parts = rel.split('/');
      const from = path.join(sourceRoot, ...parts);
      const to = path.join(ROOT, ...parts);
      await mkdir(path.dirname(to), { recursive: true });
      const existed = await fileExists(to);
      let backup = '';
      if (existed) {
        backup = path.join(backupRoot, ...parts);
        await mkdir(path.dirname(backup), { recursive: true });
        await cp(to, backup, { force: true });
      }
      await cp(from, to, { force: true });
      applied.push({ to, backup, existed });
    }
  } catch (error) {
    for (const item of applied.reverse()) {
      try {
        if (item.existed) await cp(item.backup, item.to, { force: true });
        else await rm(item.to, { force: true });
      } catch {

      }
    }
    throw new Error('Could not install update; previous files were restored');
  }
  return applied.length;
}

export async function applyUpdate() {
  const inspected = await inspectUpdate();
  const { current: before, remote, decision } = inspected;
  if (!decision.available) {
    throw new Error(decision.reason || 'Harbor is already up to date');
  }
  const ref = remote.commit || `refs/heads/${BRANCH}`;
  const url = `https://codeload.github.com/${REPO}/tar.gz/${encodeURIComponent(ref)}`;
  let tempDir = '';
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Harbor-Updater' },
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error('GitHub sent an empty update archive');
    tempDir = await mkdtemp(path.join(tmpdir(), 'harbor-update-'));
    const archive = path.join(tempDir, 'update.tar.gz');
    const extracted = path.join(tempDir, 'files');
    const backupDir = path.join(tempDir, 'backup');
    await mkdir(extracted, { recursive: true });
    await mkdir(backupDir, { recursive: true });
    await writeFile(archive, bytes);
    await extractTarball(archive, extracted);
    const children = (await readdir(extracted, { withFileTypes: true })).filter((entry) => entry.isDirectory());
    const sourceRoot = children.length ? path.join(extracted, children[0].name) : extracted;

    if (!(await fileExists(path.join(sourceRoot, 'server.mjs'))) || !(await fileExists(path.join(sourceRoot, 'public', 'index.html')))) {
      throw new Error('The update archive does not look like Harbor; nothing was changed');
    }
    const copied = await installTreeWithRollback(sourceRoot, backupDir);
    const mcp = await ensureFreebuffMcp().catch((error) => ({
      ok: false,
      installed: false,
      alreadyInstalled: false,
      error: (error && error.message) || 'Freebuff MCP bridge install failed',
    }));
    const skill = await ensureHarborSkill().catch((error) => ({
      ok: false,
      changed: false,
      error: (error && error.message) || 'Harbor skill install failed',
    }));
    const after = await currentVersion();
    let mcpNote = mcp.ok
      ? (mcp.alreadyInstalled ? ` Freebuff MCP ready${mcp.version ? ` (v${mcp.version})` : ''}.` : ' Freebuff MCP installed.')
      : ` ${mcp.error || 'Freebuff MCP install failed.'}`;
    if (skill && skill.ok && skill.changed) mcpNote += ' Harbor skill updated.';
    else if (skill && skill.ok === false) mcpNote += ` ${skill.error || 'Harbor skill install failed.'}`;
    return {
      ok: true,
      updated: true,
      previousVersion: before,
      currentVersion: after,
      latestVersion: remote.version || after,
      copied,
      mcp,
      restartRequired: true,
      protectedPaths: ['data/', '.env*'],
      message: 'Update installed. Restart Harbor to finish.' + mcpNote,
    };
  } catch (error) {
    const message = error && error.name === 'TimeoutError'
      ? 'The update download timed out. Check your connection and try again.'
      : (error && error.message) || 'Could not update Harbor';
    throw new Error(message);
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
