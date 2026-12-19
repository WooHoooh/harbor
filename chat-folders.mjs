import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { chatsRootPath } from './paths.mjs';

const PROVIDERS = new Set(['deepai', 'freebuff', 'opencode']);
const MAX_SLUG = 44;

function slugify(value) {
  let text = String(value == null ? '' : value);
  try {
    text = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  } catch {   }
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
  return slug || 'chat';
}

export function createChatFolder(provider, title) {
  const key = PROVIDERS.has(provider) ? provider : 'deepai';
  const root = path.join(chatsRootPath(), key);
  fs.mkdirSync(root, { recursive: true });
  const slug = slugify(title);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const target = path.join(root, `${slug}-${randomBytes(3).toString('hex')}`);
    try {
      fs.mkdirSync(target);
      return target.replace(/\\/g, '/');
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw new Error('Could not create the chat folder.');
    }
  }
  throw new Error('Could not create the chat folder. Try again.');
}

export function removeEmptyChatFolder(folder) {
  if (typeof folder !== 'string' || !folder.trim()) return;
  try {
    fs.rmdirSync(folder);
  } catch {   }
}
