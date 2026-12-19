import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./public/mobile-fix.css', import.meta.url), 'utf8');
let depth = 0;
let line = 1;
let maxDepth = 0;
let singleQuotes = 0;
let doubleQuotes = 0;
const problems = [];
for (const ch of css) {
  if (ch === '\n') line += 1;
  if (ch === '{') { depth += 1; maxDepth = Math.max(maxDepth, depth); }
  if (ch === '}') { depth -= 1; if (depth < 0) problems.push(`unmatched } at line ${line}`); }
  if (ch === "'") singleQuotes += 1;
  if (ch === '"') doubleQuotes += 1;
}
if (depth !== 0) problems.push(`brace depth ends at ${depth}`);
if (singleQuotes % 2 !== 0) problems.push('odd single quotes');
if (doubleQuotes % 2 !== 0) problems.push('odd double quotes');
const emptyRules = [...css.matchAll(/\{\s*\}/g)].length;
const media = [...css.matchAll(/@media[^{]+\{/g)].map((m) => m[0].replace(/\s+/g, ' ').trim());
const hooks = ['chat-sidebar', 'chat-side-panels', 'is-sidebar-open', 'is-session-open', 'chat-sidebar-open', 'chat-session-open', 'chat-backdrop', 'spawn-modal', 'lock-screen', 'lock-card', 'lock-form', 'lock-device', 'harbor-select-trigger', 'harbor-select-menu', 'chat-session', '100dvh', 'prefers-reduced-motion'];
const missing = hooks.filter((hook) => !css.includes(hook));
console.log(JSON.stringify({ lines: line, maxDepth, emptyRules, media, missingHooks: missing, problems, bytes: Buffer.byteLength(css) }, null, 2));
process.exit(problems.length ? 1 : 0);
