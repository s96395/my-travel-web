import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const { checkIdToken, countUsers } = createRequire(import.meta.url)('../../api/admin-stats.js');

const DAY = 86400000;
const now = Date.parse('2026-11-30T00:00:00Z');

test('算使用人數：取登入與自動更新登入比較晚的時間', () => {
  const users = [
    { createdAt: String(now - 3 * DAY), lastLoginAt: String(now - 3 * DAY), lastRefreshAt: new Date(now - 2 * 3600000).toISOString() },
    { createdAt: String(now - 90 * DAY), lastLoginAt: String(now - 10 * DAY) },
    { createdAt: String(now - 200 * DAY), lastLoginAt: String(now - 100 * DAY) },
    {},
  ];
  assert.deepEqual(countUsers(users, now), { total: 4, active1: 1, active7: 1, active30: 2, new30: 1 });
});

test('檢查登入權杖：簽章、專案、過期', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const sec = Math.floor(now / 1000);
  const make = (body, kid = 'k1', key = privateKey) => {
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const u = `${b64({ alg: 'RS256', kid })}.${b64(body)}`;
    return `${u}.${crypto.createSign('RSA-SHA256').update(u).sign(key, 'base64url')}`;
  };
  const good = { aud: 'p1', iss: 'https://securetoken.google.com/p1', sub: 'uid1', iat: sec - 60, exp: sec + 3000 };
  const certs = { k1: pem };
  assert.equal(checkIdToken(make(good), certs, 'p1', sec), 'uid1');
  assert.equal(checkIdToken(make({ ...good, aud: 'p2' }), certs, 'p1', sec), '');
  assert.equal(checkIdToken(make({ ...good, exp: sec - 1 }), certs, 'p1', sec), '');
  assert.equal(checkIdToken(make(good, 'k2'), certs, 'p1', sec), '');
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  assert.equal(checkIdToken(make(good, 'k1', other), certs, 'p1', sec), '');
  assert.equal(checkIdToken('abc', certs, 'p1', sec), '');
});
