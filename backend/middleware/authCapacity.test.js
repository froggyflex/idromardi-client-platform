const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const test = require('node:test');

const filename = require.resolve('./authCapacity');
const moduleUnderTest = new Module(filename, module);
const realRequire = Module.createRequire(filename);
moduleUnderTest.require = name => name === '../config/db' ? {} : realRequire(name);
moduleUnderTest._compile(fs.readFileSync(filename, 'utf8'), filename);
const { authCapacity, clientAddress } = moduleUnderTest.exports;

const validId = 'IDM-ABCD-EFGH-JKMN-PQRS';
function response() {
  return Object.assign(new EventEmitter(), {
    statusCode: 200, headers: {},
    set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.data = data; this.emit('finish'); return this; },
  });
}

function fixture() {
  const rows = new Map(), metrics = [];
  const database = {
    async query() { return [[]]; },
    async execute(sql, params) {
      if (sql.startsWith('SELECT')) return [[{ attempts: rows.get(params[0]) }]];
      const [bucket, , limit] = params;
      assert.match(bucket, /^[a-f0-9]{64}$/);
      const previous = rows.get(bucket) || 0;
      if (previous < limit) rows.set(bucket, previous + 1);
      return [{ affectedRows: previous && previous < limit ? 2 : 1 }];
    },
  };
  let now = 60_000;
  const protect = authCapacity(database, () => now, event => metrics.push(event));
  async function request(operation, body, ip) {
    const res = response();
    await protect(operation)({ body, ip, headers: { 'x-forwarded-for': '192.0.2.250' } }, res, error => {
      if (error) throw error;
      res.json({ entered: true });
    });
    return res;
  }
  return { request, metrics, move: seconds => { now += seconds * 1000; } };
}

test('normalized IDM attempts share a registration allowance across clients and renew after expiry', async t => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'fixture-auth-limit-key';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const f = fixture();
  for (let i = 1; i <= 5; i++) {
    const req = await f.request('registration', { activationCode: i % 2 ? validId.toLowerCase() : validId }, `192.0.2.${i}`);
    assert.equal(req.statusCode, 200);
  }
  const limited = await f.request('registration', { activationCode: validId }, '192.0.2.10');
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['Retry-After'], '840');
  assert(f.metrics.includes('registration_429'));
  f.move(900);
  assert.equal((await f.request('registration', { activationCode: validId }, '192.0.2.10')).statusCode, 200);
});

test('one client has an independent login allowance across identifiers', async t => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'fixture-auth-limit-key';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const f = fixture();
  for (let i = 0; i < 60; i++) {
    assert.equal((await f.request('login', { accessIdentifier: `4007000${i}` }, '192.0.2.20')).statusCode, 200);
  }
  assert.equal((await f.request('login', { accessIdentifier: '40077777' }, '192.0.2.20')).statusCode, 429);
  assert.equal((await f.request('login', { accessIdentifier: '40077777' }, '192.0.2.21')).statusCode, 200);
});

test('the request address comes from the socket or the Passenger secure header', () => {
  const req = { ip: '::ffff:192.0.2.13', headers: { 'x-forwarded-for': '192.0.2.30', '!~passenger-client-address': '192.0.2.31' } };
  assert.equal(clientAddress(req), '192.0.2.13');
  global.PhusionPassenger = {};
  try {
    assert.equal(clientAddress(req), '192.0.2.31');
    assert.equal(clientAddress({ ...req, headers: {} }), null);
  } finally { delete global.PhusionPassenger; }
});
