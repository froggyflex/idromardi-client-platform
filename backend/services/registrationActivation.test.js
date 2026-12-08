const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const test = require('node:test');
const { normalizeRegistrationPayload, validateRegistrationPayload } = require('../utils/registrationValidation');

const payload = normalizeRegistrationPayload({
  activationCode: 'idm-abcd-efgh-jkmn-pqrs',
  nome: 'Maria Elena',
  cognome: 'D Angelo',
  password: 'passphrase for tests',
});

function fixture({ stale = false, existing = false, failHistory = false, fiscalCode = '', recovery = false, expired = false,
  disabled = false, failPasswordWrite = false, changedBilling = false } = {}) {
  const activation = {
    id: 'code-row', subject_type: 'BILLING_GROUP', subject_ref: 'group',
    account_group_id: recovery ? 'account-original' : null,
    member_ids: JSON.stringify(stale ? ['a'] : ['a', 'b']),
  };
  const meters = [1, 2].map((id, index) => ({
    id_auto: ['a', 'b'][index], id_user: id, Interno: id, Nome: 'Maria-Elena', Cognome: "D’Àngelo",
    group_ref: changedBilling ? `new-group-${id}` : 'group', Doppio_Contatore: 'SI', C_F: fiscalCode,
  }));
  const secretHash = createHash('sha256').update('0123456789ABCDEF').digest('hex');
  let state = { used: recovery, members: [], history: [], phones: { a: '', b: '3331000000' } };
  if (recovery) Object.assign(state, { ticketUsed: false, otherTicketsRevoked: false, assistanceClosed: false, password: 'old-password' });
  let snapshot;
  const pool = {
    async execute(query, [code, status, group]) {
      if (query.includes('FROM portal_password_recovery')) {
        return [!expired && !state.ticketUsed && code === secretHash && status === activation.id &&
          group === activation.account_group_id ? [{ id: 'ticket' }] : []];
      }
      assert.equal(code, 'ABCDEFGHJKMNPQRS');
      return [(state.used ? 'USED' : 'AVAILABLE') === status ? [{ ...activation, condominio_id: 'condominium' }] : []];
    },
    async getConnection() {
      return {
        async beginTransaction() { snapshot = structuredClone(state); },
        async commit() { snapshot = undefined; },
        async rollback() { state = snapshot; },
        release() {},
        async execute(sql, params) {
          if (sql.includes('FROM condomini_v2')) return [[{ id: 'condominium', codice: 70 }]];
          if (sql.includes('FROM portal_activation_codes')) return [(state.used ? 'USED' : 'AVAILABLE') === params[2] ? [activation] : []];
          if (sql.includes('FROM utenze_v2')) return [meters];
          if (sql.includes('FROM portal_password_recovery')) return [[...(!expired && !state.ticketUsed && params[0] === secretHash &&
            params[1] === activation.id && params[2] === activation.account_group_id ? [{ id: 'ticket' }] : [])]];
          if (sql.includes('SELECT id_auto, status FROM')) return [meters.map(user => ({ id_auto: user.id_auto,
            status: disabled ? 'DISABLED' : 'ACTIVE' }))];
          if (sql.includes('UPDATE portal_password_recovery')) {
            if (sql.includes('SET used_at')) state.ticketUsed = true;
            else state.otherTicketsRevoked = true;
            return [{ affectedRows: 1 }];
          }
          if (sql.includes('UPDATE portal_recovery_requests')) {
            assert.deepEqual(params, [activation.id]);
            state.assistanceClosed = true;
            return [{ affectedRows: 1 }];
          }
          if (sql.includes('UPDATE activated_portal_users')) {
            if (failPasswordWrite) throw Object.assign(new Error('Simulated password write failure'), { code: 'TEST_PASSWORD' });
            assert.equal(params[2], 'IDM-ABCD-EFGH-JKMN-PQRS');
            assert.equal(params[3], 'account-original');
            state.password = params[0];
            return [{ affectedRows: 2 }];
          }
          if (sql.includes('WHERE id_auto IN')) return [existing ? [{ id: 1 }] : []];
          if (sql.includes('WHERE access_identifier = ?')) return [[]];
          if (sql.includes('INSERT INTO activated_portal_users')) state.members.push(params);
          else if (sql.includes('UPDATE utenze_v2')) {
            assert.match(sql, /TRIM\(COALESCE\(Mobile, ''\)\) = ''/);
            const [mobile, ...ids] = params;
            ids.forEach(id => { if (!state.phones[id].trim()) state.phones[id] = mobile; });
          } else if (sql.includes('UPDATE portal_activation_codes')) state.used = true;
          else if (sql.includes('INSERT INTO portal_activation_code_history')) {
            if (failHistory) throw Object.assign(new Error('Simulated audit failure'), { code: 'TEST_AUDIT' });
            state.history.push(params);
          } else assert.fail(sql);
          return [{}];
        },
      };
    },
  };
  const filename = require.resolve('./registrationService');
  const service = new Module(filename, module);
  const requireService = Module.createRequire(filename);
  service.require = (name) => {
    if (name === '../config/db') return pool;
    if (name === '../utils/passwordHash') return { hashPassword: () => ({ hash: 'test-hash', salt: 'test-salt' }) };
    return requireService(name);
  };
  service._compile(fs.readFileSync(filename, 'utf8'), filename);
  return { register: service.exports.registerWithActivationCode, state: () => state };
}

test('one code creates one account for both meters, records its use and rejects a second registration', async () => {
  assert.equal(validateRegistrationPayload(payload), null);
  const data = fixture();
  const result = await data.register(payload);
  assert.equal(result.accessIdentifier, 'IDM-ABCD-EFGH-JKMN-PQRS');
  const { members, used, history } = data.state();
  assert.deepEqual(members.map(row => row[3]), ['a', 'b']);
  assert.equal(members[0][0], members[1][0]);
  assert(members.every(row => row[5] === result.accessIdentifier));
  assert.equal(used, true);
  assert.equal(history.length, 1);
  assert.deepEqual(data.state().phones, { a: '', b: '3331000000' });
  await assert.rejects(data.register(payload), { statusCode: 404 });
});

test('IDM and one-time recovery update the same account even if its meters are billed differently now', async () => {
  const input = normalizeRegistrationPayload({ activationCode: payload.activationCode, password: payload.password, recoveryCode: '0123-4567-89ab-cdef' });
  assert.equal(validateRegistrationPayload(input), null);
  const data = fixture({ recovery: true, changedBilling: true });
  await assert.rejects(data.register(payload), { statusCode: 404 });
  await assert.rejects(data.register({ ...input, recoveryCode: '0000000000000000' }), { statusCode: 404 });
  assert.equal(data.state().password, 'old-password');
  assert.deepEqual(await data.register(input), { accessIdentifier: 'IDM-ABCD-EFGH-JKMN-PQRS', recovered: true });
  assert.equal(data.state().password, 'test-hash');
  assert.equal(data.state().ticketUsed, true);
  assert.equal(data.state().otherTicketsRevoked, true);
  assert.equal(data.state().assistanceClosed, true);
  assert.deepEqual(data.state().members, []);
  assert.deepEqual(data.state().history, []);
  await assert.rejects(data.register(input), { statusCode: 404 });
});

test('recovery rejects expired, disabled or changed accounts and rolls back ticket use on a write failure', async () => {
  const input = { ...payload, recoveryCode: '0123456789ABCDEF' };
  for (const options of [{ expired: true }, { disabled: true }, { stale: true }, { failPasswordWrite: true }]) {
    const data = fixture({ ...options, recovery: true });
    await assert.rejects(data.register(input), { statusCode: options.failPasswordWrite ? 503 : 404 });
    assert.equal(data.state().ticketUsed, false);
    assert.equal(data.state().otherTicketsRevoked, false);
    assert.equal(data.state().assistanceClosed, false);
    assert.equal(data.state().password, 'old-password');
  }
  assert.match(validateRegistrationPayload({ ...payload, recoveryCode: '' }), /codice di recupero/);
});

test('rejects changed groups, existing accounts and mismatched holder data without consuming the code', async () => {
  for (const [options, input] of [
    [{ stale: true }, payload],
    [{ existing: true }, payload],
    [{}, { ...payload, cognome: 'Rossi' }],
    [{ fiscalCode: 'MRELEN80A01F839Z' }, payload],
  ]) {
    const data = fixture(options);
    await assert.rejects(data.register(input), { statusCode: 404 });
    assert.deepEqual(data.state(), { used: false, members: [], history: [], phones: { a: '', b: '3331000000' } });
  }
});

test('IDM sign-up stores a supplied phone in empty contacts and rejects invalid numbers', async () => {
  const input = { ...payload, mobile: '+39 (333) 123-4567' };
  assert.equal(validateRegistrationPayload(input), null);
  for (const mobile of ['call 3331234567', '1234', '++393331234567', '3331234567890123']) {
    assert.match(validateRegistrationPayload({ ...input, mobile }), /cellulare/);
  }
  const data = fixture();
  await data.register(input);
  assert.deepEqual(data.state().phones, { a: '+393331234567', b: '3331000000' });
});

test('the account, contact and consumed code roll back together when history cannot be recorded', async () => {
  const data = fixture({ failHistory: true });
  await assert.rejects(data.register({ ...payload, mobile: '+393331234567' }), { statusCode: 503 });
  assert.deepEqual(data.state(), { used: false, members: [], history: [], phones: { a: '', b: '3331000000' } });
});
