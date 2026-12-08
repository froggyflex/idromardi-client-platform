const crypto = require('crypto');
const { promisify } = require('node:util');
const { createCapacityGate, integerSetting } = require('../config/capacity');

const ITERATIONS = 120000;
const KEY_LENGTH = 32;
const DIGEST = 'sha256';
const pbkdf2 = promisify(crypto.pbkdf2);
const acquire = createCapacityGate({
  slots: integerSetting(process.env.PASSWORD_HASH_CONCURRENCY, 2, 1, 8),
  queueLimit: integerSetting(process.env.PASSWORD_HASH_QUEUE_LIMIT, 8, 0, 40),
  waitMs: integerSetting(process.env.PASSWORD_HASH_QUEUE_WAIT_MS, 1200, 100, 8000),
  resource: 'PASSWORD_HASH',
});

async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const release = await acquire();
  try {
    const hash = await pbkdf2(password, salt, ITERATIONS, KEY_LENGTH, DIGEST);
    return { hash: hash.toString('hex'), salt };
  } finally { release(); }
}

async function verifyPassword(password, salt, expectedHash) {
  const { hash } = await hashPassword(password, salt);
  const hashBuffer = Buffer.from(hash, 'hex');
  const expectedBuffer = Buffer.from(expectedHash, 'hex');

  if (hashBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(hashBuffer, expectedBuffer);
}

function passwordRevision(salt) {
  return crypto.createHash('sha256').update(salt).digest('hex');
}

module.exports = {
  hashPassword,
  passwordRevision,
  verifyPassword,
};
