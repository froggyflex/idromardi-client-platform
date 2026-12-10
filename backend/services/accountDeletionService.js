const { passwordRevision, verifyPassword } = require('../utils/passwordHash');

const accountQuery = `SELECT id, status, password_salt, password_hash
  FROM activated_portal_users WHERE account_group_id = ? AND id = ?`;
const supportTables = ['portal_support_requests', 'portal_support_messages', 'portal_support_audit'];
const recoveryTables = ['portal_password_recovery', 'portal_recovery_requests', 'portal_recovery_contacts'];
const affectedTables = [...supportTables, ...recoveryTables, 'portal_activation_codes', 'portal_activation_code_history',
  'mobile_reading_submissions', 'mobile_reading_submission_events'];

function failure(statusCode, publicMessage) {
  return Object.assign(new Error(publicMessage), { statusCode, publicMessage });
}

function assertAccount(account, actor) {
  if (!account?.password_salt || account.status !== 'ACTIVE' ||
      passwordRevision(account.password_salt) !== actor.passwordRevision) {
    throw failure(401, 'Sessione scaduta. Accedi di nuovo.');
  }
}

async function erasePortalAccount(database, actor, password) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 256) {
    throw failure(400, 'Inserisci la password attuale.');
  }
  const group = [actor.accountGroupId];
  const scope = [...group, actor.portalUserId];
  const [[account]] = await database.execute(accountQuery, scope);
  assertAccount(account, actor);
  if (!await verifyPassword(password, account.password_salt, account.password_hash)) {
    throw failure(403, 'La password inserita non è corretta.');
  }

  const [present] = await database.execute(`SELECT TABLE_NAME AS table_name FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${affectedTables.map(() => '?').join(', ')})`, affectedTables);
  const tables = new Set(present.map(row => row.table_name));
  const [codes] = tables.has('portal_activation_codes')
    ? await database.execute('SELECT id FROM portal_activation_codes WHERE account_group_id = ?', group) : [[]];
  const codeIds = codes.map(row => row.id);
  const codeScope = [actor.accountGroupId, ...codeIds];
  const linkedCodes = `account_group_id = ? AND id IN (${codeIds.map(() => '?').join(', ')})`;
  const conn = await database.getConnection();
  try {
    await conn.beginTransaction();
    // Code recovery locks the IDM code before it locks the linked account.
    if (codeIds.length) {
      await conn.execute(`SELECT id FROM portal_activation_codes WHERE ${linkedCodes} FOR UPDATE`, codeScope);
    }
    const [linkedAccounts] = await conn.execute(`SELECT id, status, password_salt, password_hash
      FROM activated_portal_users WHERE account_group_id = ? FOR UPDATE`, group);
    const current = linkedAccounts.find(row => String(row.id) === String(actor.portalUserId));
    assertAccount(current, actor);
    if (current.password_hash !== account.password_hash) throw failure(401, 'Sessione scaduta. Accedi di nuovo.');

    if (codeIds.length) {
      if (tables.has('portal_activation_code_history')) {
        await conn.execute(`INSERT INTO portal_activation_code_history
          (code_id, condominio_id, action, subject_type, subject_ref, member_ids)
          SELECT id, condominio_id, 'REPLACED', subject_type, subject_ref, member_ids
          FROM portal_activation_codes WHERE ${linkedCodes} AND status = 'USED' AND current_slot = 1`, codeScope);
      }
      await conn.execute(`UPDATE portal_activation_codes SET status = 'REPLACED', current_slot = NULL
        WHERE ${linkedCodes} AND status = 'USED' AND current_slot = 1`, codeScope);
      await conn.execute(`UPDATE portal_activation_codes SET account_group_id = NULL WHERE ${linkedCodes}`, codeScope);
    }
    if (tables.has('portal_activation_code_history')) {
      await conn.execute(`UPDATE portal_activation_code_history SET actor_id = NULL
        WHERE actor_id = ? AND action = 'USED'`, group);
    }
    for (const table of recoveryTables) {
      if (tables.has(table)) await conn.execute(`DELETE FROM ${table} WHERE account_group_id = ?`, group);
    }
    if (tables.has('portal_support_requests')) {
      await conn.execute('SELECT id FROM portal_support_requests WHERE account_group_id = ? FOR UPDATE', group);
      if (tables.has('portal_support_messages')) {
        await conn.execute(`DELETE m FROM portal_support_messages m JOIN portal_support_requests r ON r.id = m.request_id
          WHERE r.account_group_id = ?`, group);
      }
    }
    if (tables.has('portal_support_audit')) await conn.execute('DELETE FROM portal_support_audit WHERE account_group_id = ?', group);
    if (tables.has('portal_support_requests')) await conn.execute('DELETE FROM portal_support_requests WHERE account_group_id = ?', group);

    if (tables.has('mobile_reading_submissions')) {
      await conn.execute(`UPDATE mobile_reading_submissions
        SET review_note = 'Autolettura ritirata per eliminazione dell’account portale.', reviewed_at = UTC_TIMESTAMP(3),
            customer_public_reason = NULL, workflow_status = 'REJECTED', version = version + 1
        WHERE customer_account_group_id = ? AND origin = 'CUSTOMER'
          AND workflow_status IN ('TO_BE_ACCEPTED', 'CONTEXT_CONFLICT')`, group);
      if (tables.has('mobile_reading_submission_events')) {
        await conn.execute(`UPDATE mobile_reading_submission_events e JOIN mobile_reading_submissions m
          ON e.submission_id = m.id
          SET e.details_json = JSON_REMOVE(e.details_json, '$.accountGroupId', '$.portalUserId')
          WHERE m.customer_account_group_id = ? AND m.origin = 'CUSTOMER' AND e.event_type = 'CUSTOMER_RECEIVED'`, group);
      }
      await conn.execute(`UPDATE mobile_reading_submissions SET customer_account_group_id = NULL, customer_portal_user_id = NULL
        WHERE customer_account_group_id = ? AND origin = 'CUSTOMER'`, group);
    }
    await conn.execute('DELETE FROM activated_portal_users WHERE account_group_id = ?', group);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = { erasePortalAccount };
