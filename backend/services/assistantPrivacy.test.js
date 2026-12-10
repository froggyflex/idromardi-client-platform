const assert = require('node:assert/strict');
const test = require('node:test');
const { billingSummary, prepareQuestion } = require('./assistantPrivacy');

test('checks notice consent and text bounds before any assistant or billing work', () => {
  assert.equal(prepareQuestion({ message: 'Bolletta?' }).code, 'ASSISTANT_CONSENT_REQUIRED');
  assert.equal(prepareQuestion({ consentVersion: 'old', message: 'Bolletta?' }).status, 403);
  assert.equal(prepareQuestion({ consentVersion: '2026-12-10', message: 'x'.repeat(2001) }).status, 400);
  assert.deepEqual(prepareQuestion({ consentVersion: '2026-12-10', message: ' Bolletta? ' }), { message: 'Bolletta?' });
});

test('includes at most four periods and shares no direct identifiers or document links', () => {
  const invoice = { period: 'marzo 2026', consumption: 47, amount: 79.30, status: 'Emessa',
    id: 'unique-user-id', name: 'Customer name', email: 'account@example.invalid', fileUrl: 'https://private.example.invalid' };
  const allowed = { period: 'marzo 2026', consumption: 47, amount: 79.30, status: 'Emessa' };
  assert.deepEqual(billingSummary(Array(10).fill(invoice)), Array(4).fill(allowed));
});
