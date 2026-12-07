const { createHmac } = require('node:crypto');
const db = require('../config/db');

async function recoveryBridge(operation, actor, input) {
  const secret = process.env.CUSTOMER_SELF_READINGS_BRIDGE_SECRET;
  const base = process.env.CUSTOMER_SELF_READINGS_MAIN_API_URL;
  if (!base || !secret || secret.length < 32) throw unavailable();
  const url = new URL('/api/internal/customer-readings/' + operation, base);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw unavailable();
  }
  const timestamp = String(Date.now());
  const body = JSON.stringify({ actor, input });
  const signature = createHmac('sha256', secret).update(`customer-readings.v1:${operation}:${timestamp}:`).update(body).digest('hex');
  let response, result;
  try {
    response = await fetch(url, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', 'X-Idromardi-Timestamp': timestamp, 'X-Idromardi-Signature': signature } });
    result = await response.json();
  } catch { throw unavailable(); }
  if (!response.ok) {
    if (response.status < 500 && result.code !== 'BRIDGE_UNAUTHORIZED') {
      throw Object.assign(new Error('Recovery request rejected'), { statusCode: response.status, publicMessage: result.error });
    }
    throw unavailable();
  }
  return result;
}

function unavailable() {
  return Object.assign(new Error('Portal recovery unavailable'), {
    statusCode: 503, publicMessage: 'Recupero password temporaneamente non disponibile. Riprova tra poco.',
  });
}

function clientKey(ip) {
  return createHmac('sha256', process.env.CUSTOMER_SELF_READINGS_BRIDGE_SECRET || 'portal-recovery')
    .update(String(ip || 'unknown')).digest('hex');
}

async function allowRedemption(ip) {
  const bucketSeconds = 900;
  const now = Math.floor(Date.now() / 1000);
  const end = (Math.floor(now / bucketSeconds) + 1) * bucketSeconds;
  const bucket = clientKey(`redeem:${ip}:${end}`);
  const [result] = await db.execute(`INSERT INTO portal_recovery_limits (bucket, attempts, expires_at)
    VALUES (?, 1, TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP()))
    ON DUPLICATE KEY UPDATE attempts = IF(attempts < 16, attempts + 1, attempts)`, [bucket, end - now]);
  if (result.affectedRows === 2) return true;
  const [[row]] = await db.execute('SELECT attempts FROM portal_recovery_limits WHERE bucket = ?', [bucket]);
  return Number(row?.attempts) < 16;
}

module.exports = { recoveryBridge, clientKey, allowRedemption };
