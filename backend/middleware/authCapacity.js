const { createHmac } = require('node:crypto');
const { isIP } = require('node:net');
const { performance } = require('node:perf_hooks');
const db = require('../config/db');
const { createMetrics } = require('../config/capacity');
const { normalizeAccessIdentifier, normalizePortalCode } = require('../utils/registrationValidation');

const policies = {
  login: { seconds: 300, ip: 60, identifier: 10 },
  registration: { seconds: 900, ip: 30, identifier: 5 },
  accountDeletion: { seconds: 300, ip: 25, identifier: 5 },
  assistant: { seconds: 60, ip: 100, identifier: 12 },
};

function clientAddress(req) {
  // Passenger rejects external headers prefixed with !~. General forwarded headers can be supplied by clients.
  const address = global.PhusionPassenger ? req.headers['!~passenger-client-address'] : req.ip;
  return typeof address === 'string' && isIP(address) ? address.replace(/^::ffff:/i, '') : null;
}

function authCapacity(database = db, time = Date.now, metric = createMetrics('CUSTOMER_AUTH')) {
  let sweepAt = 0;
  async function take(secret, key, maximum, now, end) {
    const bucket = createHmac('sha256', secret).update(`portal-auth:${key}:${end}`).digest('hex');
    const [result] = await database.execute(`INSERT INTO portal_recovery_limits (bucket, attempts, expires_at)
      VALUES (?, 1, TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP()))
      ON DUPLICATE KEY UPDATE attempts = IF(attempts < ?, attempts + 1, attempts)`, [bucket, end - now, maximum]);
    if (result.affectedRows === 2) return true;
    // MySQL reports 1 for both an insertion and an unchanged row when FOUND_ROWS is enabled.
    const [[row]] = await database.execute('SELECT attempts FROM portal_recovery_limits WHERE bucket = ?', [bucket]);
    return Number(row?.attempts) < maximum;
  }

  return (operation) => async (req, res, next) => {
    const policy = policies[operation];
    const started = performance.now();
    res.set('Cache-Control', 'no-store');
    res.once('finish', () => metric(`${operation}_${res.statusCode}`, performance.now() - started));
    try {
      const secret = process.env.JWT_SECRET;
      if (!secret) throw Object.assign(new Error('Portal authentication unavailable'), { statusCode: 503,
        publicMessage: 'Accesso al portale temporaneamente non disponibile.' });
      const body = req.body ?? {};
      const raw = operation === 'login' ? body.numeroUtenza || body.accessIdentifier : body.activationCode;
      const identifier = ['accountDeletion', 'assistant'].includes(operation) ? req.user.accountGroupId
        : typeof raw === 'string' && raw.length <= 160
          ? (operation === 'login' ? normalizeAccessIdentifier(raw) : normalizePortalCode(raw)) : '';
      const ip = clientAddress(req);
      const now = Math.floor(time() / 1000);
      const end = (Math.floor(now / policy.seconds) + 1) * policy.seconds;
      const ipAllowed = !ip || await take(secret, `${operation}:ip:${ip}`, policy.ip, now, end);
      if (!ip) metric('client_ip_unavailable');
      const allowed = ipAllowed && (!identifier || await take(
        secret, `${operation}:identifier:${identifier}`, policy.identifier, now, end
      ));
      if (!allowed) {
        return res.status(429).set('Retry-After', String(end - now))
          .json({ code: 'AUTH_RATE_LIMITED', message: 'Troppi tentativi. Attendi qualche minuto e riprova.' });
      }
      if (now >= sweepAt) {
        sweepAt = now + 3600;
        // Expired buckets are also swept by the recovery service. Trigger cleanup only during activity.
        void database.query('DELETE FROM portal_recovery_limits WHERE expires_at < UTC_TIMESTAMP() LIMIT 3000')
          .catch(error => console.warn('[Auth capacity cleanup]', error.code || error.name));
      }
      return next();
    } catch (error) { return next(error); }
  };
}

module.exports = { protectAuth: authCapacity(), authCapacity, clientAddress };
