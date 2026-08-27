import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, normalizeEmail, sha256Hex, validateEmail, validatePassword, verifyPassword } from '../src/security.js';

test('邮箱标准化与校验', () => {
  assert.equal(normalizeEmail(' Test@Example.COM '), 'test@example.com');
  assert.equal(validateEmail('test@example.com'), true);
  assert.equal(validateEmail('bad-email'), false);
});

test('密码规则', () => {
  assert.equal(validatePassword('1234567'), '密码需要为8～128个字符');
  assert.equal(validatePassword('12345678'), '');
});

test('PBKDF2密码哈希可以验证且不会保存明文', async () => {
  const result = await hashPassword('correct horse battery staple', 'fixed-test-salt', 1000);
  assert.notEqual(result.hash, 'correct horse battery staple');
  assert.equal(await verifyPassword('correct horse battery staple', result.hash, result.salt, result.iterations), true);
  assert.equal(await verifyPassword('wrong password', result.hash, result.salt, result.iterations), false);
});

test('PBKDF2默认迭代次数兼容Cloudflare Workers上限', async () => {
  const result = await hashPassword('deployment compatibility test', 'fixed-test-salt');
  assert.equal(result.iterations, 100000);
});

test('令牌哈希稳定', async () => {
  assert.equal(await sha256Hex('token'), await sha256Hex('token'));
  assert.equal((await sha256Hex('token')).length, 64);
});
