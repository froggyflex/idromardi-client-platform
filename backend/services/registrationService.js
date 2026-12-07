const crypto = require('crypto');
const pool = require('../config/db');
const { hashPassword } = require('../utils/passwordHash');
const { normalizeFiscalCode, normalizePhone } = require('../utils/registrationValidation');

function parseNumeroUtenza(numeroUtenza) {
  const prefix = process.env.NUMERO_UTENZA_PREFIX || '400';

  if (!numeroUtenza.startsWith(prefix)) {
    throw new Error('Prefisso numero utenza non valido');
  }

  const [baseNumber, ...extraParts] = numeroUtenza.split('/');
  const baseWithoutPrefix = baseNumber.slice(prefix.length);
  const separator = '000';
  const separatorIndex = baseWithoutPrefix.indexOf(separator);

  if (separatorIndex === -1) {
    throw new Error('Formato numero utenza non valido (manca separatore 000)');
  }

  const condominioPart = baseWithoutPrefix.slice(0, separatorIndex);
  const userPart = baseWithoutPrefix.slice(separatorIndex + separator.length);
  const userIds = [Number(userPart)];

  for (const part of extraParts) {
    if (part) {
      userIds.push(Number(part));
    }
  }

  return {
    idCondominio: Number(condominioPart),
    userIds: [...new Set(userIds)],
  };
}

async function findMatchingUser(payload) {
  const { idCondominio, userIds } = parseNumeroUtenza(payload.numeroUtenza);

  if (!userIds.length) return null;

  const userPlaceholders = userIds.map(() => '?').join(', ');
  const nome = String(payload.nome || '').trim();
  const cognome = String(payload.cognome || '').trim();
  const fiscalCode = String(payload.fiscalCode || '').trim().toUpperCase();
  const inputInterno = normalizeComparable(payload.interno);
  const inputMeterSerial = normalizeComparable(payload.meterSerial);
  const inputMobile = normalizePhone(payload.mobile);

  const [rows] = await pool.execute(
    `
      SELECT
        u.id AS id_auto,
        u.id_user,
        c.id AS condominio_id,
        c.codice AS id_Condominio,
        u.Interno,
        u.Nome,
        u.Cognome,
        u.Mobile,
        u.Matricola_Contatore,
        u.C_F,
        u.Stato AS Status
      FROM utenze_v2 u
      INNER JOIN condomini_v2 c
        ON c.id COLLATE utf8mb4_unicode_ci
         = u.condominio_id COLLATE utf8mb4_unicode_ci
      WHERE c.codice = ?
        AND u.id_user IN (${userPlaceholders})
        AND u.Stato = 'ATTIVA'
    `,
    [idCondominio, ...userIds],
  );

  const matchedUserIds = new Set(rows.map((row) => Number(row.id_user)));
  const allUsersMatched = userIds.every((idUser) => matchedUserIds.has(Number(idUser)));

  if (!allUsersMatched) return null;

  const allNamesMatch = rows.every((row) => {
    const storedName = String(row.Nome || '').trim().toLowerCase();

    return !storedName || !nome || storedName === nome.toLowerCase();
  });

  const allSurnamesMatch = rows.every(
    (row) => String(row.Cognome || '').trim().toLowerCase() === cognome.toLowerCase(),
  );

  const storedFiscalCodes = rows
    .map((row) => String(row.C_F || '').trim().replace(/\s/g, '').toUpperCase())
    .filter(Boolean);
  const hasStoredFiscalCode = storedFiscalCodes.length > 0;
  const hasFiscalCodeMatch = storedFiscalCodes.includes(fiscalCode);
  const fallbackScore = getFallbackIdentityScore(rows, {
    interno: inputInterno,
    meterSerial: inputMeterSerial,
    mobile: inputMobile,
  });
  const hasFallbackIdentityMatch = !hasStoredFiscalCode && fallbackScore >= 2;

  if (!allNamesMatch || !allSurnamesMatch) return null;

  if (hasStoredFiscalCode && !hasFiscalCodeMatch) return null;

  if (!hasStoredFiscalCode && !hasFallbackIdentityMatch) return null;

  return {
    idCondominio,
    userIds,
    users: rows,
    primaryUser: rows[0],
    identityMode: hasStoredFiscalCode ? 'fiscal_code' : 'fallback_fields',
  };
}

function normalizeComparable(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

function getFallbackIdentityScore(rows, input) {
  let score = 0;

  if (
    input.meterSerial &&
    rows.some((row) => normalizeComparable(row.Matricola_Contatore) === input.meterSerial)
  ) {
    score += 2;
  }

  if (
    input.mobile.length >= 6 &&
    rows.some((row) => normalizePhone(row.Mobile).endsWith(input.mobile))
  ) {
    score += 2;
  }

  if (input.interno && rows.some((row) => normalizeComparable(row.Interno) === input.interno)) {
    score += rows.length === 1 ? 2 : 1;
  }

  return score;
}

async function assertAccessIdentifierAvailable(connection, accessIdentifier) {
  const [rows] = await connection.execute(
    `
      SELECT id
      FROM activated_portal_users
      WHERE access_identifier = ?
        AND status = 'ACTIVE'
      LIMIT 1
    `,
    [accessIdentifier],
  );

  if (rows.length > 0) {
    throw Object.assign(new Error('Questa utenza e gia registrata al portale.'), { statusCode: 409 });
  }
}

async function assertUtenzeNotAlreadyActivated(connection, match) {
  const userPlaceholders = match.userIds.map(() => '?').join(', ');
  const [rows] = await connection.execute(
    `
      SELECT id
      FROM activated_portal_users
      WHERE id_Condominio = ?
        AND id_user IN (${userPlaceholders})
        AND status = 'ACTIVE'
      LIMIT 1
    `,
    [match.idCondominio, ...match.userIds],
  );

  if (rows.length > 0) {
    throw Object.assign(new Error('Questa utenza e gia registrata al portale.'), { statusCode: 409 });
  }
}

async function withRegistrationTransaction(action) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await action(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function insertPortalAccount(connection, { idCondominio, users, accessIdentifier, password }) {
  const accountGroupId = crypto.randomUUID();
  for (const user of users) {
    await connection.execute(
      `
        INSERT INTO activated_portal_users
          (account_group_id, id_Condominio, id_user, id_auto, interno, access_identifier,
           password_hash, password_salt, must_change_password, temp_password_expires_at,
           password_changed_at, status, activated_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NOW(), 'ACTIVE', NOW(), NOW())
      `,
      [accountGroupId, idCondominio, user.id_user, user.id_auto, user.Interno,
        accessIdentifier, password.hash, password.salt],
    );
  }
  return accountGroupId;
}

async function createPortalAccount(match, payload) {
  const accessIdentifier = payload.numeroUtenza;
  const password = hashPassword(payload.password);
  return withRegistrationTransaction(async (connection) => {
    await connection.execute('SELECT id FROM condomini_v2 WHERE id = ? FOR UPDATE', [match.primaryUser.condominio_id]);
    await assertAccessIdentifierAvailable(connection, accessIdentifier);
    await assertUtenzeNotAlreadyActivated(connection, match);
    await insertPortalAccount(connection, { ...match, accessIdentifier, password });
    return { accessIdentifier };
  });
}

function invalidActivation() {
  const message = 'Codice non disponibile o dati dell’intestatario non corrispondenti.';
  return Object.assign(new Error(message), { statusCode: 404, publicMessage: message });
}

function invalidRecovery() {
  const message = 'Dati o codice di recupero non validi. Se il codice è scaduto, chiedine uno nuovo a Idromardi.';
  return Object.assign(new Error(message), { statusCode: 404, publicMessage: message });
}

function comparableName(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
}

function matchesHolder(user, payload) {
  const name = comparableName(`${user.Nome ?? ''} ${user.Cognome ?? ''}`);
  const surnameFirst = comparableName(`${user.Cognome ?? ''} ${user.Nome ?? ''}`);
  const supplied = comparableName(`${payload.nome} ${payload.cognome}`);
  const fiscalCode = normalizeFiscalCode(user.C_F);
  const hasFiscalCode = /^(?:[A-Z0-9]{16}|[0-9]{11})$/.test(fiscalCode) && !/^0+$/.test(fiscalCode);
  return Boolean(supplied && (name === supplied || surnameFirst === supplied) &&
    (!hasFiscalCode || fiscalCode === payload.fiscalCode));
}

async function recoverPortalAccount(connection, activation, meterIds, payload) {
  const accountGroupId = activation.account_group_id;
  if (!accountGroupId) throw invalidRecovery();
  const digest = crypto.createHash('sha256').update(payload.recoveryCode).digest('hex');
  const [[ticket]] = await connection.execute(`
    SELECT id FROM portal_password_recovery
    WHERE secret_hash = ? AND code_id = ? AND account_group_id = ?
      AND expires_at > UTC_TIMESTAMP(3) AND used_at IS NULL AND revoked_at IS NULL
    FOR UPDATE
  `, [digest, activation.id, accountGroupId]);
  if (!ticket) throw invalidRecovery();
  const [accounts] = await connection.execute(`
    SELECT id_auto, status, access_identifier FROM activated_portal_users WHERE account_group_id = ? FOR UPDATE
  `, [accountGroupId]);
  const accountMeters = accounts.map(account => account.id_auto).sort();
  const accessIdentifier = accounts[0]?.access_identifier;
  if (!accessIdentifier || accountMeters.length !== meterIds.length ||
    accountMeters.some((id, index) => id !== meterIds[index]) ||
    accounts.some(account => account.status !== 'ACTIVE' || account.access_identifier !== accessIdentifier)) {
    throw invalidRecovery();
  }

  const password = hashPassword(payload.password);
  const [consumed] = await connection.execute(`
    UPDATE portal_password_recovery SET used_at = UTC_TIMESTAMP(3)
    WHERE id = ? AND expires_at > UTC_TIMESTAMP(3) AND used_at IS NULL AND revoked_at IS NULL
  `, [ticket.id]);
  if (consumed.affectedRows !== 1) throw invalidRecovery();
  await connection.execute(`
    UPDATE activated_portal_users SET password_hash = ?, password_salt = ?, must_change_password = 0,
      temp_password_expires_at = NULL, password_changed_at = NOW(), updated_at = NOW()
    WHERE account_group_id = ? AND status = 'ACTIVE'
  `, [password.hash, password.salt, accountGroupId]);
  return { accessIdentifier, recovered: true };
}

async function registerWithActivationCode(payload) {
  const code = payload.activationCode.slice(4).replaceAll('-', '');
  const recovery = Boolean(payload.recoveryCode);
  const unavailable = recovery ? invalidRecovery : invalidActivation;
  const expectedStatus = recovery ? 'USED' : 'AVAILABLE';
  try {
    const [[location]] = await pool.execute(
      'SELECT condominio_id FROM portal_activation_codes WHERE code = ? AND current_slot = 1 AND status = ?',
      [code, expectedStatus],
    );
    if (!location) throw unavailable();
    const password = recovery ? null : hashPassword(payload.password);
    return await withRegistrationTransaction(async (connection) => {
      // Take the same condominium lock as the operator's code registry.
      const [[condominium]] = await connection.execute(
        'SELECT id, codice FROM condomini_v2 WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
        [location.condominio_id],
      );
      if (!condominium) throw unavailable();
      const [[activation]] = await connection.execute(`
        SELECT id, subject_type, subject_ref, member_ids, account_group_id FROM portal_activation_codes
        WHERE code = ? AND condominio_id = ? AND current_slot = 1 AND status = ? FOR UPDATE
      `, [code, condominium.id, expectedStatus]);
      if (!activation) throw unavailable();
      const [meters] = await connection.execute(`
        SELECT u.id AS id_auto, u.id_user, u.Interno, u.Nome, u.Cognome, u.C_F, u.Doppio_Contatore, g.id AS group_ref
        FROM utenze_v2 u
        LEFT JOIN billing_groups g ON g.id = CONVERT(u.billing_group_id USING utf8mb4) COLLATE utf8mb4_general_ci
          AND g.condominio_id = CONVERT(u.condominio_id USING utf8mb4) COLLATE utf8mb4_general_ci
        WHERE u.condominio_id = ? AND u.stato = 'ATTIVA' AND UPPER(TRIM(COALESCE(u.Tipo, ''))) <> 'SPECIAL'
        ORDER BY u.id_user, u.id FOR UPDATE
      `, [condominium.id]);
      const linkedGroup = meter => String(meter.Doppio_Contatore ?? '').trim().toUpperCase() === 'SI' ? meter.group_ref : null;
      const isGroup = activation.subject_type === 'BILLING_GROUP';
      const users = isGroup
        ? meters.filter(meter => linkedGroup(meter) === activation.subject_ref)
        : meters.filter(meter => meter.id_auto === activation.subject_ref);
      const group = !isGroup && users[0] && linkedGroup(users[0]);
      if ((isGroup && users.length < 2) || (group && meters.filter(meter => linkedGroup(meter) === group).length > 1)) {
        throw unavailable();
      }
      const snapshot = typeof activation.member_ids === 'string' ? JSON.parse(activation.member_ids) : activation.member_ids;
      const meterIds = users.map(user => user.id_auto).sort();
      if (!Array.isArray(snapshot) || snapshot.length !== meterIds.length ||
        [...snapshot].sort().some((id, index) => id !== meterIds[index])) throw unavailable();
      const holder = users.find(user => matchesHolder(user, payload));
      if (!holder) throw unavailable();
      if (recovery) return recoverPortalAccount(connection, activation, meterIds, payload);

      const placeholders = meterIds.map(() => '?').join(', ');
      const [[existing]] = await connection.execute(
        `SELECT id FROM activated_portal_users WHERE id_auto IN (${placeholders}) LIMIT 1 FOR UPDATE`, meterIds,
      );
      if (existing) throw invalidActivation();
      const accessIdentifier = `${process.env.NUMERO_UTENZA_PREFIX || '400'}${condominium.codice}000${holder.id_user}`;
      await assertAccessIdentifierAvailable(connection, accessIdentifier);
      const accountGroupId = await insertPortalAccount(connection, {
        idCondominio: condominium.codice, users, accessIdentifier, password,
      });
      if (payload.mobile) {
        const mobile = (payload.mobile.startsWith('+') ? '+' : '') + normalizePhone(payload.mobile);
        await connection.execute(`
          UPDATE utenze_v2 SET Mobile = ?, updated_at = NOW()
          WHERE id IN (${placeholders}) AND TRIM(COALESCE(Mobile, '')) = ''
        `, [mobile, ...meterIds]);
      }
      await connection.execute(
        "UPDATE portal_activation_codes SET status = 'USED', account_group_id = ? WHERE id = ?",
        [accountGroupId, activation.id],
      );
      await connection.execute(`
        INSERT INTO portal_activation_code_history
          (code_id, condominio_id, action, actor_id, subject_type, subject_ref, member_ids)
        VALUES (?, ?, 'USED', ?, ?, ?, ?)
      `, [activation.id, condominium.id, accountGroupId, activation.subject_type, activation.subject_ref, JSON.stringify(meterIds)]);
      return { accessIdentifier };
    });
  } catch (error) {
    if (error.statusCode === 404) throw error;
    if (error.statusCode === 409 || error.code === 'ER_DUP_ENTRY') throw unavailable();
    console.error('[Portal activation]', error.code || error.name);
    const message = recovery ? 'Recupero password temporaneamente non disponibile. Riprova tra poco.'
      : 'Registrazione tramite codice temporaneamente non disponibile. Riprova tra poco.';
    throw Object.assign(new Error(message), { statusCode: 503, publicMessage: message });
  }
}

module.exports = {
  createPortalAccount,
  findMatchingUser,
  parseNumeroUtenza,
  registerWithActivationCode,
};
