// Generates the PWA icon set from public/harbor-mark.svg with headless Chromium
// (renders the real SVG at 1024px), then downscales with Pillow if available.
// Usage from the repo root: node scripts/make-pwa-icons.mjs  -> writes public/icons/pwa/*.png
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'icons', 'pwa');
const markSvg = readFileSync(path.join(root, 'public', 'harbor-mark.svg'), 'utf8');
const inner = markSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
const MASTER = 1024;

function findBrowser() {
  const candidates = [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'];
  const base = process.env.LOCALAPPDATA;
  if (base && existsSync(path.join(base, 'ms-playwright'))) {
    for (const dir of readdirSync(path.join(base, 'ms-playwright'))) {
      if (dir.startsWith('chromium-')) candidates.push(path.join(base, 'ms-playwright', dir, 'chrome-win64', 'chrome.exe'));
    }
  }
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error('No Chrome/Edge executable found. Set CHROME_PATH.');
  return found;
}

const chrome = findBrowser();
const tmp = mkdtempSync(path.join(os.tmpdir(), 'harbor-icons-'));
mkdirSync(outDir, { recursive: true });

function renderPng(name, body, size = MASTER) {
  const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:${size}px;height:${size}px;overflow:hidden;background:transparent}svg{display:block}</style>${body}`;
  const htmlPath = path.join(tmp, `${name}.html`);
  const pngPath = path.join(tmp, `${name}.png`);
  writeFileSync(htmlPath, html);
  execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=1', `--user-data-dir=${path.join(tmp, 'profile')}`,
    `--window-size=${size},${size}`, `--screenshot=${pngPath}`,
    `file:///${htmlPath.replace(/\\/g, '/')}`], { stdio: 'ignore' });
  return pngPath;
}

const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}">${inner}</svg>`;
const padded = (ratio) => `<div style="width:${MASTER}px;height:${MASTER}px;background:#f2f2f2;display:flex;align-items:center;justify-content:center">${svg(Math.round(MASTER * ratio))}</div>`;

const standard = renderPng('icon', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${MASTER}" height="${MASTER}"><rect width="32" height="32" rx="8" fill="#f2f2f2"/>${inner}</svg>`);
const maskable = renderPng('maskable', padded(0.62));
const apple = renderPng('apple', padded(0.72));

let pillow = true;
try { execFileSync('python', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch { pillow = false; }

function write(dest, size) {
  if (pillow) {
    execFileSync('python', ['-c', `from PIL import Image; Image.open(r"${dest.source}").resize((${size},${size}), Image.LANCZOS).save(r"${dest.file}")`], { stdio: 'ignore' });
  } else {
    execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${size},${size}`, `--screenshot=${dest.file}`,
      `file:///${dest.source.replace(/\\/g, '/')}`], { stdio: 'ignore' });
  }
  const png = readFileSync(dest.file);
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  if (w !== size || h !== size || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`Bad PNG ${dest.file}: ${w}x${h}`);
  console.log(`${path.basename(dest.file)} ${w}x${h} ${png.length} bytes`);
}

write({ source: standard, file: path.join(outDir, 'icon-192.png') }, 192);
write({ source: standard, file: path.join(outDir, 'icon-512.png') }, 512);
write({ source: maskable, file: path.join(outDir, 'maskable-512.png') }, 512);
write({ source: apple, file: path.join(outDir, 'apple-touch-icon.png') }, 180);
rmSync(tmp, { recursive: true, force: true });
