const jwt = require("jsonwebtoken");
const pool = require("../config/db");
const { passwordRevision } = require("../utils/passwordHash");

async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({ message: "Token mancante." });
  }

  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({ message: "Formato token non valido." });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
    // Password-reset tokens are not portal sessions.
    if (decoded.purpose || !decoded.accountGroupId || !decoded.portalUserId) {
      return res.status(401).json({ message: "Sessione non valida." });
    }

  } catch {
    return res.status(401).json({ message: "Token non valido o scaduto." });
  }

  try {
    const [[account]] = await pool.execute(`
      SELECT password_salt, UNIX_TIMESTAMP(password_changed_at) AS changed_at
      FROM activated_portal_users WHERE id = ? AND account_group_id = ?
    `, [decoded.portalUserId, decoded.accountGroupId]);
    const revision = account?.password_salt && passwordRevision(account.password_salt);
    const current = revision && (decoded.passwordRevision
      ? decoded.passwordRevision === revision
      : Number.isFinite(decoded.iat) && (!account.changed_at || decoded.iat > Number(account.changed_at)));
    if (!current) return res.status(401).json({ message: "Sessione scaduta. Accedi di nuovo." });
    req.user = {
      portalUserId: decoded.portalUserId,
      accountGroupId: decoded.accountGroupId,
      passwordRevision: revision,
      temporaryPassword: decoded.temporaryPassword,
      idAuto: decoded.idAuto,
      accessIdentifier: decoded.accessIdentifier,
      email: decoded.email,
      phone: decoded.phone,
    };

  } catch (error) {
    console.error("[Portal session check]", error.code || error.name);
    return res.status(503).json({ message: "Accesso al portale temporaneamente non disponibile." });
  }
  return next();
}

module.exports = authMiddleware;
