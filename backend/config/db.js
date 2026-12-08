const mysql = require('mysql2/promise');
const { guardPool, poolCapacity } = require('./guardedPool');
require('./env');

const requiredEnv = ['DB_HOST', 'DB_USER', 'DB_NAME', 'DB_PORT'];
const missingEnv = requiredEnv.filter((key) => !process.env[key]);

if (missingEnv.length > 0) {
  throw new Error(`Missing database environment variables: ${missingEnv.join(', ')}`);
}

const capacity = poolCapacity();
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT,
  waitForConnections: false,
  connectionLimit: capacity.slots,
  connectTimeout: capacity.connectTimeout,
  dateStrings: true,
  charset: "UTF8MB4_UNICODE_CI"
});

module.exports = guardPool(pool, capacity);
