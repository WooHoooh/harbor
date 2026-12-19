import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const JS = readFileSync(join(ROOT, "public", "lock.js"), "utf8");
const APP = readFileSync(join(ROOT, "public", "app.js"), "utf8");
const CSS = readFileSync(join(ROOT, "public", "lock.css"), "utf8");

test("exposes the HarborLock overlay API", () => {
  assert.match(JS, /window\.HarborLock\s*=\s*api\s*;/);
  assert.match(JS, /\bshow:\s*show\b/);
  assert.match(JS, /\bhide:\s*hide\b/);
  assert.match(JS, /\bsetBusy:\s*setBusy\b/);
  assert.match(JS, /\bsetError:\s*setError\b/);
  assert.match(JS, /\bsetDeviceId:\s*setDeviceId\b/);
  assert.match(JS, /\bonUnlock:\s*null\b/);
  assert.match(JS, /\bonRetry:\s*null\b/);
});

test("builds the required lock overlay and form controls", () => {
  assert.match(JS, /overlay\.id\s*=\s*"lockScreen"/);
  assert.match(JS, /overlay\.className\s*=\s*"lock-screen"/);
  assert.match(JS, /class="lock-card"/);
  assert.match(JS, /class="lock-form"/);
  assert.match(JS, /class="lock-device"/);
  assert.match(JS, /id="lockPin"[^>]*type="password"/);
  assert.match(JS, /id="lockPin"[^>]*inputmode="numeric"/);
  assert.match(JS, /id="lockPin"[^>]*autocomplete="current-password"/);
  assert.match(JS, /id="lockPin"[^>]*maxlength="8"/);
  assert.match(JS, /id="lockPin"[^>]*autofocus/);
  assert.match(JS, /role="alert" aria-live="assertive"/);
  assert.match(JS, /id="lockRetry"[^>]*type="button"/);
  assert.match(JS, /Retry status check/);
  assert.match(JS, /harbor-mark\.svg/);
  assert.match(JS, /Unlock Harbor/);
});

test("retries the auth status check through the HarborLock API", () => {
  assert.match(JS, /els\.retry\.addEventListener\("click", onRetryClick\)/);
  assert.match(JS, /function onRetryClick\(\)/);
  assert.match(JS, /api\.onRetry\(\)/);
  assert.match(JS, /state\.retryable/);
  assert.match(JS, /state\.retrying/);
  assert.match(JS, /Not available from server/);
  assert.match(APP, /window\.HarborLock\.onRetry = function/);
  assert.match(APP, /async function retryAuthStatus\(\)/);
  assert.match(APP, /status = await fetchAuthStatus\(\)/);
  assert.match(APP, /showLock\(status, "", \{ retryable: false \}\)/);
});

test("classifies stale, malformed, and unreachable auth status responses", () => {
  assert.match(APP, /Harbor server is out of date\. Restart Harbor to load the PIN login\./);
  assert.match(APP, /Harbor sent a malformed auth response\. Restart Harbor to load the PIN login\./);
  assert.match(APP, /Cannot reach the Harbor server\. Check that Harbor is running, then try again\./);
  assert.match(APP, /response\.status === 404/);
  assert.match(APP, /response\.headers\.get\("content-type"\)/);
  assert.match(APP, /kind = "outdated"/);
  assert.match(APP, /kind = "network"/);
  assert.match(APP, /kind = "malformed"/);
  assert.match(APP, /showLock\(\{ configured: true \}, authFailureMessage\(error\), \{ retryable: true \}\)/);
  assert.doesNotMatch(APP, /showLock\(\{\s*deviceId:\s*""\s*,\s*configured:\s*true\s*\}/);
});

test("rejects stale and malformed login responses without disabling the PIN form", () => {
  assert.match(JS, /failureMessageForResponse\(response, raw, payload\)/);
  assert.match(JS, /responseLooksHtml/);
  assert.match(JS, /responseLooksJson/);
  assert.match(JS, /looksLikeJson/);
  assert.match(JS, /rejectLogin\(OUTDATED_MESSAGE\)/);
  assert.match(JS, /rejectLogin\(MALFORMED_MESSAGE\)/);
  assert.match(JS, /setBusy\(false\)/);
  assert.match(JS, /focusElement\(els\.input\)/);
});

test("does not show itself on load", () => {
  const startup = JS.slice(JS.lastIndexOf("if (document.body)"));
  assert.match(startup, /ensureMounted\(\)/);
  assert.doesNotMatch(startup, /HarborLock\.show|\bshow\(/);
});

test("posts the PIN and generated device id to the auth endpoint", () => {
  assert.match(JS, /var LOGIN_URL\s*=\s*"\/api\/auth\/login"/);
  assert.match(JS, /method:\s*"POST"/);
  assert.match(JS, /credentials:\s*"same-origin"/);
  assert.match(JS, /body:\s*JSON\.stringify\(\{\s*pin:\s*pin,\s*deviceId:\s*state\.deviceId\s*\}\)/);
  assert.match(JS, /api\.onUnlock\(payload\)/);
  assert.match(JS, /document\.documentElement\.classList\.remove\("harbor-locked"\)/);
  assert.match(JS, /\bhide\(\);/);
});

test("surfaces auth errors, retry seconds and network failures", () => {
  assert.match(JS, /if \(status === 400\)/);
  assert.match(JS, /if \(status === 401\)/);
  assert.match(JS, /if \(status === 403\)/);
  assert.match(JS, /if \(status === 429\)/);
  assert.match(JS, /retry-after/i);
  assert.match(JS, /retry_after/);
  assert.match(JS, /Try again in /);
  assert.match(JS, /Could not reach Harbor/);
  assert.match(JS, /Harbor did not respond/);
});

test("locks down controls while busy and handles unconfigured PINs", () => {
  assert.match(JS, /var disabled = state\.busy \|\| !state\.configured/);
  assert.match(JS, /els\.input\.disabled = disabled/);
  assert.match(JS, /els\.submit\.disabled = disabled/);
  assert.match(JS, /Unlocking…/);
  assert.match(JS, /PIN is not set yet\. Open Harbor setup to create one\./);
  assert.match(JS, /id="lockSetup" href="\/setup"/);
  assert.match(JS, /els\.setup\.hidden = state\.configured/);
  assert.match(JS, /state\.busy \|\| !state\.configured/);
  assert.match(JS, /if \(!els \|\| !state\.visible \|\| state\.busy \|\| !state\.configured\) return/);
});

test("copy uses clipboard with a temporary selection fallback", () => {
  assert.match(JS, /navigator\.clipboard\.writeText/);
  assert.match(JS, /document\.execCommand\("copy"\)/);
  assert.match(JS, /createElement\("textarea"\)/);
  assert.match(JS, /area\.select\(\)/);
  assert.match(JS, /setSelectionRange\(0, value\.length\)/);
  assert.match(JS, /selectNodeContents\(els\.device\)/);
});

test("never contains a hardcoded numeric PIN", () => {
  assert.doesNotMatch(JS, /(?:pin|PIN)\s*[:=]\s*["'][0-9]{3,8}["']/);
  assert.doesNotMatch(JS, /(?:passcode|password)\s*[:=]\s*["'][0-9]{3,8}["']/i);
});

test("CSS hides the app before a PIN and layers the overlay above it", () => {
  assert.match(CSS, /html\.harbor-locked \.app\s*\{[^}]*visibility:\s*hidden/s);
  assert.match(CSS, /\.lock-screen\s*\{[^}]*position:\s*fixed/s);
  assert.match(CSS, /\.lock-screen\s*\{[^}]*inset:\s*0/s);
  assert.match(CSS, /\.lock-screen\s*\{[^}]*z-index:\s*10000/s);
  assert.match(CSS, /\.lock-screen\[hidden\]\s*\{[^}]*display:\s*none\s*!important/s);
  assert.match(CSS, /\.lock-screen\.is-visible \.lock-card/);
  assert.match(CSS, /\.lock-card\.is-shaking/);
  assert.match(CSS, /\.lock-device-id\.is-missing/);
  assert.match(CSS, /\.lock-retry\s*\{[^}]*min-height:\s*38px/s);
  assert.match(CSS, /\.lock-retry\[hidden\]\s*\{[^}]*display:\s*none/s);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(CSS, /@media \(max-width: 560px\)/);
});
