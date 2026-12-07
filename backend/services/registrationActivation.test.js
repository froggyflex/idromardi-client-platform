const assert = require('node:assert/strict');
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

function fixture({ stale = false, existing = false, failHistory = false, fiscalCode = '' } = {}) {
  const activation = {
    id: 'code-row', subject_type: 'BILLING_GROUP', subject_ref: 'group',
    member_ids: JSON.stringify(stale ? ['a'] : ['a', 'b']),
  };
  const meters = [1, 2].map((id, index) => ({
    id_auto: ['a', 'b'][index], id_user: id, Interno: id, Nome: 'Maria-Elena', Cognome: "D’Àngelo",
    group_ref: 'group', Doppio_Contatore: 'SI', C_F: fiscalCode,
  }));
  let state = { used: false, members: [], history: [], phones: { a: '', b: '3331000000' } };
  let snapshot;
  const pool = {
    async execute(_query, [code]) {
      assert.equal(code, 'ABCDEFGHJKMNPQRS');
      return [state.used ? [] : [{ condominio_id: 'condominium' }]];
    },
    async getConnection() {
      return {
        async beginTransaction() { snapshot = structuredClone(state); },
        async commit() { snapshot = undefined; },
        async rollback() { state = snapshot; },
        release() {},
        async execute(sql, params) {
          if (sql.includes('FROM condomini_v2')) return [[{ id: 'condominium', codice: 70 }]];
          if (sql.includes('FROM portal_activation_codes')) return [state.used ? [] : [activation]];
          if (sql.includes('FROM utenze_v2')) return [meters];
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
  assert.match(result.accessIdentifier, /700001$/);
  const { members, used, history } = data.state();
  assert.deepEqual(members.map(row => row[3]), ['a', 'b']);
  assert.equal(members[0][0], members[1][0]);
  assert(members.every(row => row[5] === result.accessIdentifier));
  assert.equal(used, true);
  assert.equal(history.length, 1);
  assert.deepEqual(data.state().phones, { a: '', b: '3331000000' });
  await assert.rejects(data.register(payload), { statusCode: 404 });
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
