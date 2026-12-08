const assert = require('node:assert/strict');
const { pbkdf2Sync } = require('node:crypto');
const test = require('node:test');
const { hashPassword, verifyPassword } = require('./passwordHash');

test('asynchronous hashes stay compatible with stored PBKDF2 credentials', async () => {
  const storedPassword = 'existing sample passphrase';
  const salt = '0123456789abcdef0123456789abcdef';
  const old = pbkdf2Sync(storedPassword, salt, 120000, 32, 'sha256').toString('hex');
  assert.deepEqual(await hashPassword(storedPassword, salt), { hash: old, salt });
  assert.equal(await verifyPassword(storedPassword, salt, old), true);
  assert.equal(await verifyPassword('incorrect', salt, old), false);
});
