import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const { checkIdToken, countUsers, tripStats, ptStarts, mapsUsage } = createRequire(import.meta.url)('../../api/admin-stats.js');

const DAY = 86400000;
const now = Date.parse('2026-11-30T00:00:00Z');

test('算使用人數：取登入與自動更新登入比較晚的時間', () => {
  const users = [
    { createdAt: String(now - 3 * DAY), lastLoginAt: String(now - 3 * DAY), lastRefreshAt: new Date(now - 2 * 3600000).toISOString() },
    { createdAt: String(now - 90 * DAY), lastLoginAt: String(now - 10 * DAY) },
    { createdAt: String(now - 200 * DAY), lastLoginAt: String(now - 100 * DAY) },
    {},
  ];
  assert.deepEqual(countUsers(users, now), { total: 4, truncated: false, active1: 1, active7: 1, active30: 2, newToday: 0, new7: 1, new30: 1 });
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

test('超過 5 萬個帳號時標示數字不完整', () => {
  const users = [{}];
  users.truncated = true;
  assert.equal(countUsers(users, now).truncated, true);
});

test('太平洋時間換日、換月（冬令、夏令）', () => {
  // 台灣 11/30 下午 4 點＝太平洋 11/30 凌晨 0 點
  assert.deepEqual(ptStarts(Date.parse('2026-11-30T08:30:00Z')), { day: Date.parse('2026-11-30T08:00:00Z'), month: Date.parse('2026-11-01T07:00:00Z') });
  // 太平洋 11/29 晚上 11 點還算 11/29
  assert.equal(ptStarts(Date.parse('2026-11-30T07:00:00Z')).day, Date.parse('2026-11-29T08:00:00Z'));
  assert.deepEqual(ptStarts(Date.parse('2026-07-15T12:00:00Z')), { day: Date.parse('2026-07-15T07:00:00Z'), month: Date.parse('2026-07-01T07:00:00Z') });
});

test('地圖 API 次數對應到中文名稱，對不到的放其他', () => {
  const rows = mapsUsage({
    'maps-backend.googleapis.com|google.maps.MapService.Load': 120,
    'places.googleapis.com|google.maps.places.v1.Places.GetPlace': 30,
    'places.googleapis.com|google.maps.places.v1.Places.GetPhotoMedia': 8,
    'places.googleapis.com|google.maps.places.v1.Places.SearchText': 5,
    'places.googleapis.com|google.maps.places.v1.Places.AutocompletePlaces': 40,
    'places.googleapis.com|google.maps.places.v1.Places.SearchNearby': 2,
  });
  assert.deepEqual(rows.map(r => [r.key, r.count]), [['map', 120], ['details', 30], ['photo', 8], ['search', 5], ['autocomplete', 40], ['other', 2]]);
  assert.equal(mapsUsage({}).length, 5);
});

test('今天新註冊以台灣時間 0 點起算', () => {
  // now＝台灣 11/30 早上 8 點；台灣 0 點＝11/29 16:00Z
  const users = [
    { createdAt: String(Date.parse('2026-11-29T16:30:00Z')) },
    { createdAt: String(Date.parse('2026-11-29T15:30:00Z')) },
  ];
  const c = countUsers(users, now);
  assert.equal(c.newToday, 1);
  assert.equal(c.new7, 2);
});

test('旅程統計：不算示範旅程，加入過別人旅程不含建立者自己', () => {
  const trips = [
    { ownerId: 'a', memberIds: ['a', 'b'] },
    { ownerId: 'a', memberIds: ['a'] },
    { ownerId: 'b', memberIds: ['b', 'c', 'a'] },
    { ownerId: 'd', memberIds: ['d', 'e'], sample: true },
  ];
  assert.deepEqual(tripStats(trips), { total: 3, sample: 1, owners1: 2, owners2: 1, joined: 3 });
  assert.deepEqual(tripStats([]), { total: 0, sample: 0, owners1: 0, owners2: 0, joined: 0 });
});
