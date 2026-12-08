const pool = require('../config/db');
const { hashPassword, passwordRevision, verifyPassword } = require('../utils/passwordHash');
const { formatPortalCode, normalizeAccessIdentifier, normalizePortalCode } = require('../utils/registrationValidation');
const { findMatchingUser } = require('./registrationService');
const jwt = require('jsonwebtoken');

const loginCodeForAccount = `p.account_group_id = CONVERT(a.account_group_id USING ascii) COLLATE ascii_bin
  AND p.status = 'USED' AND p.current_slot = 1`;
const dummySalt = '00000000000000000000000000000000';
const dummyHash = '0'.repeat(64);

function createSession(user) {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET non definito.');
  }

  const token = jwt.sign(
    {
      portalUserId: user.portalUserId,
      accountGroupId: user.accountGroupId,
      passwordRevision: passwordRevision(user.passwordSalt),
      temporaryPassword: Boolean(user.mustChangePassword),
      idAuto: user.idAuto,
      accessIdentifier: user.accessIdentifier,
      email: user.email || '',
      phone: user.phone || '',
    },
    process.env.JWT_SECRET,
    { expiresIn: '7d' },
  );

  return {
    token,
    accessIdentifier: user.accessIdentifier,
    email: user.email || '',
    phone: user.phone || '',
    mustChangePassword: Boolean(user.mustChangePassword),
  };
}

async function authenticatePortalUser(identifier, password) {
  const accessIdentifier = normalizeAccessIdentifier(identifier);
  if (!accessIdentifier) return null;
  const portalCode = normalizePortalCode(accessIdentifier);

  const [rows] = await pool.execute(
    `
      SELECT
        a.id,
        a.account_group_id,
        a.id_auto,
        a.email,
        '' AS phone,
        a.access_identifier,
        a.password_hash,
        a.password_salt,
        a.must_change_password,
        a.temp_password_expires_at,
        p.code AS portal_code
      FROM activated_portal_users a
      LEFT JOIN portal_activation_codes p ON ${loginCodeForAccount}
      WHERE ${portalCode ? 'p.code' : 'a.access_identifier'} = ?
        AND a.status = 'ACTIVE'
        AND a.password_hash IS NOT NULL
        AND a.password_salt IS NOT NULL
      ORDER BY a.activated_at DESC, a.id, p.created_at
    `,
    [portalCode ? portalCode.slice(4).replaceAll('-', '') : accessIdentifier],
  );

  if (!rows.length || new Set(rows.map(row => row.account_group_id)).size !== 1) {
    await verifyPassword(password, dummySalt, dummyHash);
    return null;
  }

  let matchedUser = null;
  const checked = new Set();

  for (const row of rows) {
    const key = `${row.password_salt}:${row.password_hash}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const isValidPassword = await verifyPassword(
      password,
      row.password_salt,
      row.password_hash,
    );

    if (isValidPassword) {
      matchedUser = row;
      break;
    }
  }

  if (!matchedUser) return null;

  if (
    matchedUser.must_change_password &&
    matchedUser.temp_password_expires_at &&
    new Date(matchedUser.temp_password_expires_at) < new Date()
  ) {
    return null;
  }

  await pool.execute(
    `
      UPDATE activated_portal_users
      SET last_login_at = NOW()
      WHERE account_group_id = ?
    `,
    [matchedUser.account_group_id],
  );

  return createSession({
    portalUserId: matchedUser.id,
    accountGroupId: matchedUser.account_group_id,
    idAuto: matchedUser.id_auto,
    email: matchedUser.email,
    phone: matchedUser.phone,
    accessIdentifier: formatPortalCode(matchedUser.portal_code) || matchedUser.access_identifier,
    mustChangePassword: matchedUser.must_change_password,
    passwordSalt: matchedUser.password_salt,
  });
}

async function updateTemporaryPassword(identifier, currentPassword, newPassword) {
  const session = await authenticatePortalUser(identifier, currentPassword);

  if (!session || !session.mustChangePassword) {
    return null;
  }

  const decoded = jwt.verify(session.token, process.env.JWT_SECRET);
  const { hash, salt } = await hashPassword(newPassword);

  const [changed] = await pool.execute(
    `
      UPDATE activated_portal_users
      SET
        password_hash = ?,
        password_salt = ?,
        must_change_password = 0,
        temp_password_expires_at = NULL,
        password_changed_at = NOW(),
        updated_at = NOW()
      WHERE account_group_id = ?
        AND status = 'ACTIVE'
        AND SHA2(password_salt, 256) = ?
    `,
    [hash, salt, decoded.accountGroupId, decoded.passwordRevision],
  );
  if (!changed.affectedRows) return null;

  return createSession({
    portalUserId: decoded.portalUserId,
    accountGroupId: decoded.accountGroupId,
    idAuto: decoded.idAuto,
    email: decoded.email,
    phone: decoded.phone,
    accessIdentifier: decoded.accessIdentifier,
    mustChangePassword: false,
    passwordSalt: salt,
  });
}

async function verifyPasswordResetIdentity(payload) {
  const match = await findMatchingUser(payload);

  if (!match) {
    return { ok: false, reason: 'IDENTITY_NOT_FOUND' };
  }

  const [rows] = await pool.execute(
    `
      SELECT a.account_group_id, a.id, a.id_auto, a.email, '' AS phone, a.access_identifier, a.password_salt,
        p.code AS portal_code
      FROM activated_portal_users a
      LEFT JOIN portal_activation_codes p ON ${loginCodeForAccount}
      WHERE a.id_auto IN (${match.users.map(() => '?').join(', ')}) AND a.status = 'ACTIVE'
      ORDER BY a.activated_at DESC
    `,
    match.users.map(user => user.id_auto),
  );

  const user = rows[0];
  if (!user?.password_salt || !user.access_identifier || new Set(rows.map(row => row.account_group_id)).size !== 1) {
    return { ok: false, reason: 'ACCOUNT_NOT_ACTIVE' };
  }
  if (rows.some(row => row.portal_code)) return { ok: false, reason: 'PORTAL_CODE_REQUIRED' };

  const accessIdentifier = user.access_identifier;
  const resetToken = jwt.sign(
    {
      purpose: 'password_reset',
      portalUserId: user.id,
      accountGroupId: user.account_group_id,
      passwordRevision: passwordRevision(user.password_salt),
      idAuto: user.id_auto,
      email: user.email || '',
      phone: user.phone || '',
      accessIdentifier,
    },
    process.env.JWT_SECRET,
    { expiresIn: '10m' },
  );

  return {
    ok: true,
    resetToken,
    accessIdentifier,
  };
}

async function resetPasswordWithToken(resetToken, newPassword) {
  let decoded;

  try {
    decoded = jwt.verify(resetToken, process.env.JWT_SECRET);
  } catch {
    return null;
  }

  if (decoded.purpose !== 'password_reset' || !decoded.accountGroupId || !decoded.passwordRevision) {
    return null;
  }

  const { hash, salt } = await hashPassword(newPassword);

  const [changed] = await pool.execute(
    `
      UPDATE activated_portal_users a
      SET
        password_hash = ?,
        password_salt = ?,
        must_change_password = 0,
        temp_password_expires_at = NULL,
        password_changed_at = NOW(),
        updated_at = NOW()
      WHERE a.account_group_id = ?
        AND a.status = 'ACTIVE'
        AND SHA2(a.password_salt, 256) = ?
        AND NOT EXISTS (SELECT 1 FROM portal_activation_codes p WHERE ${loginCodeForAccount})
    `,
    [hash, salt, decoded.accountGroupId, decoded.passwordRevision],
  );
  if (!changed.affectedRows) return null;

  return createSession({
    portalUserId: decoded.portalUserId,
    accountGroupId: decoded.accountGroupId,
    idAuto: decoded.idAuto,
    email: decoded.email,
    phone: decoded.phone,
    accessIdentifier: decoded.accessIdentifier,
    mustChangePassword: false,
    passwordSalt: salt,
  });
}

module.exports = {
  authenticatePortalUser,
  resetPasswordWithToken,
  updateTemporaryPassword,
  verifyPasswordResetIdentity,
};
