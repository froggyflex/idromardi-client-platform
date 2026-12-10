const assert = require('node:assert/strict');
const test = require('node:test');
const { erasePortalAccount } = require('./accountDeletionService');
const { hashPassword, passwordRevision } = require('../utils/passwordHash');

const accountGroupId = '2705e55b-adfd-40d1-abc2-8224c403f708';
const password = 'Example test password';

async function fixture({ tables, changePassword = false, failOn = '' } = {}) {
  const credentials = await hashPassword(password);
  const account = { id: 7, status: 'ACTIVE', password_salt: credentials.salt, password_hash: credentials.hash };
  const actor = { accountGroupId, portalUserId: account.id, passwordRevision: passwordRevision(credentials.salt) };
  const calls = [];
  const conn = {
    async beginTransaction() { calls.push('begin'); },
    async execute(sql, params) {
      assert.equal(params[0], accountGroupId);
      calls.push(sql);
      if (failOn && sql.startsWith(failOn)) throw new Error('test failure');
      if (sql.includes('FROM activated_portal_users') && sql.startsWith('SELECT')) {
        return [[{ ...account, password_hash: changePassword ? 'changed' : account.password_hash }, { id: 8 }]];
      }
      return [{ affectedRows: 1 }];
    },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
    release() { calls.push('release'); },
  };
  const database = {
    async execute(sql, params) {
      if (sql.includes('INFORMATION_SCHEMA')) return [(tables ?? params).map(table_name => ({ table_name }))];
      assert.equal(params[0], accountGroupId);
      return [sql.includes('portal_activation_codes') ? [{ id: 'existing-idm-code' }] : [account]];
    },
    async getConnection() { return conn; },
  };
  return { database, actor, calls };
}

test('requires the current account password and leaves the database untouched on bad credentials', async () => {
  const { database, actor, calls } = await fixture();
  await assert.rejects(erasePortalAccount(database, actor, 'incorrect-password'), { statusCode: 403 });
  await assert.rejects(erasePortalAccount(database, { ...actor, passwordRevision: 'stale' }, password), { statusCode: 401 });
  assert.deepEqual(calls, []);
});

test('erases the whole portal group, retires the used IDM code and detaches the utility readings in one transaction', async () => {
  const { database, actor, calls } = await fixture();
  await erasePortalAccount(database, actor, password);
  const sql = calls.join('\n');
  assert.match(sql, /UPDATE portal_activation_codes SET status = 'REPLACED', current_slot = NULL/);
  assert.match(sql, /DELETE FROM portal_recovery_contacts WHERE account_group_id =/);
  assert.ok(calls.findIndex(statement => statement.startsWith('DELETE m FROM')) <
    calls.findIndex(statement => statement.startsWith('DELETE FROM portal_support_requests')));
  assert.match(sql, /workflow_status IN \('TO_BE_ACCEPTED', 'CONTEXT_CONFLICT'\)/);
  assert.match(sql, /JSON_REMOVE\(e.details_json, '\$\.accountGroupId', '\$\.portalUserId'\)/);
  assert.match(sql, /SET customer_account_group_id = NULL, customer_portal_user_id = NULL/);
  assert.doesNotMatch(sql, /DELETE FROM (utenze_v2|letture_righe|fatture_righe|mobile_reading_submissions)/);
  assert.deepEqual(calls.slice(-3), ['DELETE FROM activated_portal_users WHERE account_group_id = ?', 'commit', 'release']);
});

test('rolls back on a concurrent password change or a failed cleanup step', async () => {
  const changed = await fixture({ changePassword: true });
  await assert.rejects(erasePortalAccount(changed.database, changed.actor, password), { statusCode: 401 });
  assert.ok(!changed.calls.some(sql => /^(UPDATE|DELETE|INSERT)/.test(sql)));
  assert.deepEqual(changed.calls.slice(-2), ['rollback', 'release']);
  const failed = await fixture({ failOn: 'DELETE FROM portal_support_requests' });
  await assert.rejects(erasePortalAccount(failed.database, failed.actor, password), /test failure/);
  assert.deepEqual(failed.calls.slice(-2), ['rollback', 'release']);
  assert.ok(!failed.calls.includes('commit'));
});

test('deletes legacy accounts when optional portal features have no tables', async () => {
  const { database, actor, calls } = await fixture({ tables: [] });
  await erasePortalAccount(database, actor, password);
  assert.deepEqual(calls.slice(-3), ['DELETE FROM activated_portal_users WHERE account_group_id = ?', 'commit', 'release']);
  assert.ok(!calls.some(sql => /portal_support|portal_recovery|mobile_reading|portal_activation/.test(sql)));
});
