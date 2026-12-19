// Zero-dependency checks for the auth cookie jar used by smoke.mjs.
// Run: node --test tests/auth-cookie-jar.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { createCookieJar, parseSetCookie } from '../smoke.mjs';

test('parseSetCookie reads name, value, HttpOnly and SameSite', () => {
  const cookie = parseSetCookie('harbor_session=abc123; Path=/; HttpOnly; SameSite=Strict');
  assert.equal(cookie.name, 'harbor_session');
  assert.equal(cookie.value, 'abc123');
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, 'Strict');
  assert.equal(cookie.expired, false);
});

test('parseSetCookie treats Max-Age=0 and empty values as expired', () => {
  assert.equal(parseSetCookie('harbor_session=; Max-Age=0; Path=/').expired, true);
  assert.equal(parseSetCookie('harbor_session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT').expired, true);
  assert.equal(parseSetCookie('not-a-cookie'), null);
});

test('jar stores device and session cookies and sends one Cookie header', () => {
  const jar = createCookieJar();
  jar.setFromHeaders([
    'harbor_device=device-1; Path=/; HttpOnly; SameSite=Strict',
    'harbor_session=session-1; Path=/; HttpOnly; SameSite=Strict',
  ]);
  assert.equal(jar.get('harbor_device'), 'device-1');
  assert.equal(jar.get('harbor_session'), 'session-1');
  assert.equal(jar.header(), 'harbor_device=device-1; harbor_session=session-1');
});

test('logout Set-Cookie removes only the session', () => {
  const jar = createCookieJar();
  jar.setFromHeaders([
    'harbor_device=device-1; Path=/; HttpOnly',
    'harbor_session=session-1; Path=/; HttpOnly',
  ]);
  jar.setFromHeaders(['harbor_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict']);
  assert.equal(jar.has('harbor_session'), false);
  assert.equal(jar.get('harbor_device'), 'device-1');
  assert.equal(jar.header(), 'harbor_device=device-1');
});

test('jar does not store junk or duplicate-empty headers', () => {
  const jar = createCookieJar();
  jar.setFromHeaders(['', 'novalue', 'a=1']);
  assert.equal(jar.get('novalue'), undefined);
  assert.equal(jar.get('a'), '1');
  jar.clear();
  assert.equal(jar.header(), '');
});
