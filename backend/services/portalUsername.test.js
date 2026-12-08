const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const test = require('node:test');
const jwt = require('jsonwebtoken');
const {
  normalizeAccessIdentifier, normalizeRegistrationPayload, validatePortalRecoveryPayload, validateRegistrationPayload,
} = require('../utils/registrationValidation');

const idm = 'IDM-ABCD-EFGH-JKMN-PQRS';
const compact = 'ABCDEFGHJKMNPQRS';
const secret = 'fixture-session-signing-key';

function fixture({ enrolled = true, ambiguous = false } = {}) {
  const identifier = '40070001';
  const verifications = [];
  const accounts = [1, 2].map(id => ({
    id, account_group_id: ambiguous ? `group-${id}` : 'meter-group', id_auto: `meter-${id}`,
    access_identifier: identifier, password_salt: 'salt', password_hash: 'hash',
    portal_code: enrolled ? compact : null,
  }));
  const pool = {
    async execute(sql, params) {
      if (sql.includes('ORDER BY a.activated_at DESC, a.id')) {
        assert.match(sql, /p\.status = 'USED' AND p\.current_slot = 1/);
        assert.match(sql, /a\.status = 'ACTIVE'/);
        if (sql.includes('WHERE p.code = ?')) return [enrolled && params[0] === compact ? accounts : []];
        return [params[0] === identifier ? accounts : []];
      }
      if (sql.includes('WHERE a.id_auto IN')) {
        assert.deepEqual(params, accounts.map(account => account.id_auto));
        return [accounts];
      }
      if (sql.includes('SET last_login_at')) return [{ affectedRows: 2 }];
      if (sql.includes('password_changed_at')) {
        assert.match(sql, /NOT EXISTS \(SELECT 1 FROM portal_activation_codes/);
        assert.match(sql, /SHA2\(a\.password_salt, 256\)/);
        assert.doesNotMatch(sql, /access_identifier =/);
        return [{ affectedRows: enrolled ? 0 : 2 }];
      }
      assert.fail(sql);
    },
  };
  const filename = require.resolve('./authService');
  const service = new Module(filename, module);
  const load = Module.createRequire(filename);
  service.require = name => {
    if (name === '../config/db') return pool;
    if (name === './registrationService') return { findMatchingUser: async () => ({ users: accounts }) };
    if (name === '../utils/passwordHash') return {
      verifyPassword: async (value, salt, hash) => {
        verifications.push({ salt, hash });
        return value === 'test-password';
      },
      hashPassword: () => ({ hash: 'changed-hash', salt: 'changed-salt' }), passwordRevision: value => value,
    };
    return load(name);
  };
  service._compile(fs.readFileSync(filename, 'utf8'), filename);
  return { ...service.exports, identifier, verifications };
}

test('IDM sign-in identifies the whole previously registered account and returns the canonical username', async t => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const user = fixture();
  const session = await user.authenticatePortalUser('idm abcd-efgh-jkmn-pqrs', 'test-password');
  assert.equal(session.accessIdentifier, idm);
  assert.equal(jwt.verify(session.token, secret).accountGroupId, 'meter-group');
  assert.equal((await user.authenticatePortalUser(user.identifier, 'test-password')).accessIdentifier, idm);
  const before = user.verifications.length;
  assert.equal(await user.authenticatePortalUser(idm, 'wrong-password'), null);
  assert.equal(user.verifications.length - before, 1);
  assert.equal(await user.authenticatePortalUser('40099002', 'wrong-password'), null);
  assert.equal(user.verifications.length - before, 2);
  assert.equal(await fixture({ ambiguous: true }).authenticatePortalUser(user.identifier, 'test-password'), null);
  assert.equal(normalizeAccessIdentifier('IDM-40070001'), '');
});

test('legacy reset cannot replace an IDM password, including with a previously issued token', async t => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const user = fixture();
  assert.deepEqual(await user.verifyPasswordResetIdentity({ numeroUtenza: user.identifier }), { ok: false, reason: 'PORTAL_CODE_REQUIRED' });

  const legacy = fixture({ enrolled: false });
  const result = await legacy.verifyPasswordResetIdentity({ numeroUtenza: legacy.identifier });
  assert.equal(result.ok, true);
  assert.equal((await legacy.resetPasswordWithToken(result.resetToken, 'different-password')).accessIdentifier, legacy.identifier);
  assert.equal(await user.resetPasswordWithToken(result.resetToken, 'different-password'), null);
});

test('IDM recovery requires a recovery code but does not require the old number or holder name', () => {
  const payload = normalizeRegistrationPayload({ activationCode: idm, recoveryCode: '0123-4567-89ab-cdef', password: 'sample-password' });
  assert.equal(validatePortalRecoveryPayload(payload), null);
  assert.match(validatePortalRecoveryPayload({ ...payload, recoveryCode: '' }), /codice di recupero/);
  assert.match(validatePortalRecoveryPayload({ ...payload, activationCode: '40070001' }), /codice IDM/);
});

test('new registrations require an IDM code', () => {
  const identity = { nome: 'Test', cognome: 'Holder', password: 'sample-password' };
  const legacyOnly = normalizeRegistrationPayload({ ...identity, numeroUtenza: '40070001' });
  assert.match(validateRegistrationPayload(legacyOnly), /codice utenza Idromardi/i);
  assert.equal(validateRegistrationPayload(normalizeRegistrationPayload({ ...identity, activationCode: idm })), null);
});
