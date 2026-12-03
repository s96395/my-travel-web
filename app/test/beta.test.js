import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { normCode, codeId, failsNow, decide } = createRequire(import.meta.url)('../../api/beta.js');

const now = Date.parse('2026-12-03T12:00:00Z');
const code = { status: 'active', maxUses: 3, uses: 1, expiresAt: 0 };

test('邀請碼：不分大小寫、忽略空白和連字號，只收英數 6～16 碼', () => {
  assert.equal(normCode(' abcd-2345 '), 'ABCD2345');
  assert.equal(normCode('ab12'), '');
  assert.equal(normCode('abc$1234'), '');
  assert.equal(normCode(''), '');
  assert.equal(normCode(undefined), '');
});

test('邀請碼只存雜湊：同一組碼雜湊一樣，不同碼不一樣，看不出原文', () => {
  assert.equal(codeId('ABCD2345'), codeId('ABCD2345'));
  assert.notEqual(codeId('ABCD2345'), codeId('ABCD2346'));
  assert.ok(!codeId('ABCD2345').includes('ABCD'));
  assert.match(codeId('ABCD2345'), /^[0-9a-f]{64}$/);
});

test('錯誤次數：1 小時內累計，超過 1 小時重新算', () => {
  assert.equal(failsNow(null, now), 0);
  assert.equal(failsNow({ n: 4, since: now - 10 * 60000 }), 0, '沒給時間不算');
  assert.equal(failsNow({ n: 4, since: now - 10 * 60000 }, now), 4);
  assert.equal(failsNow({ n: 5, since: now - 61 * 60000 }, now), 0);
});

test('兌換：已有資格直接通過，暫停的不能用邀請碼恢復', () => {
  assert.deepEqual(decide({ access: { status: 'active' }, code: null, used: 99, cap: 30, now }), { ok: true, already: true });
  assert.deepEqual(decide({ access: { status: 'suspended' }, code, used: 0, cap: 30, now }), { error: 'suspended' });
});

test('兌換：邀請碼不存在、停用、用完、過期都算錯', () => {
  assert.deepEqual(decide({ code: null, used: 0, cap: 30, now }), { error: 'bad-code' });
  assert.deepEqual(decide({ code: { ...code, status: 'off' }, used: 0, cap: 30, now }), { error: 'bad-code' });
  assert.deepEqual(decide({ code: { ...code, uses: 3 }, used: 0, cap: 30, now }), { error: 'bad-code' });
  assert.deepEqual(decide({ code: { ...code, expiresAt: now - 1 }, used: 0, cap: 30, now }), { error: 'bad-code' });
  assert.deepEqual(decide({ code: { ...code, maxUses: 0, uses: 50 }, used: 0, cap: 30, now }), { ok: true }, 'maxUses 0 不限次數');
});

test('兌換：人數上限照設定，沒設定時 30 人', () => {
  assert.deepEqual(decide({ code, used: 29, cap: 30, now }), { ok: true });
  assert.deepEqual(decide({ code, used: 30, cap: 30, now }), { error: 'full' });
  assert.deepEqual(decide({ code, used: 29, cap: undefined, now }), { ok: true });
  assert.deepEqual(decide({ code, used: 30, cap: undefined, now }), { error: 'full' });
  assert.deepEqual(decide({ code, used: 30, cap: 40, now }), { ok: true });
});
