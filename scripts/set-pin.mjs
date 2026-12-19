#!/usr/bin/env node














import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AuthError,
  emptyAuthConfig,
  hashPin,
  isValidPin,
  loadAuthConfig,
  resolveAuthConfigPath,
  saveAuthConfig,
} from '../auth.mjs';

const USAGE = 'Usage: node scripts/set-pin.mjs [--reset] [pin]  (or set HARBOR_PIN)';

function fail(message, exitCode = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(exitCode);
}




function promptPinFromStdin() {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY) {
      let buffer = '';
      input.setEncoding('utf8');
      input.on('data', (chunk) => {
        buffer += chunk;
        const newline = buffer.indexOf('\n');
        if (newline !== -1) {
          input.destroy();
          resolve(buffer.slice(0, newline).replace(/\r$/, ''));
        }
      });
      input.on('end', () => resolve(buffer.replace(/\r?\n.*$/s, '')));
      input.on('error', reject);
      return;
    }
    process.stderr.write('PIN: ');
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stderr.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\x03') {
          cleanup();
          process.stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\x7f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ' && ch !== '\x7f') value += ch;
      }
    };
    input.on('data', onData);
  });
}

async function main() {
  const args = process.argv.slice(2);
  let reset = false;
  const positional = [];
  for (const arg of args) {
    if (arg === '--reset') reset = true;
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(`${USAGE}\n`);
      return;
    } else if (arg.startsWith('-')) {
      fail(`Unknown flag\n${USAGE}`, 2);
    } else positional.push(arg);
  }
  if (positional.length > 1) fail(`Expected at most one PIN argument\n${USAGE}`, 2);

  let pin = process.env.HARBOR_PIN || positional[0] || '';
  if (!pin) pin = await promptPinFromStdin();
  pin = String(pin).trim();

  if (!isValidPin(pin)) {

    fail('Error: PIN must be 4-8 digits', 2);
  }

  const configPath = resolveAuthConfigPath();
  let config = emptyAuthConfig();
  if (!reset) {
    try {
      const existing = loadAuthConfig();
      if (existing) config = existing;
    } catch (err) {
      if (err instanceof AuthError && err.code === 'config_invalid') {
        fail('Error: existing auth config is unreadable; re-run with --reset to replace it', 1);
      }
      throw err;
    }
  }

  config.pin = hashPin(pin);
  config.version = 1;
  saveAuthConfig(undefined, config);
  process.stdout.write(`PIN set (${path.basename(configPath)} updated; ${reset ? 'devices and sessions cleared' : 'existing devices and sessions preserved'})\n`);
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    process.stderr.write(`Error: ${err instanceof AuthError ? err.message : 'failed to set PIN'}\n`);
    process.exit(1);
  });
}
