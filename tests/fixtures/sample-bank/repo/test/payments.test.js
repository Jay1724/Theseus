const test = require('node:test');
const assert = require('node:assert');
const payments = require('../src/server/payments');

const account = { balance: 20000, available: 20000, spentToday: 1000 };

test('accepts a payment within limits', () => {
  payments.resetForTests();
  const r = payments.submitPayment({ amount: 500, idempotencyKey: 'k1' }, account);
  assert.strictEqual(r.status, 'ACCEPTED');
});

test('rejects insufficient funds', () => {
  payments.resetForTests();
  const r = payments.submitPayment({ amount: 25000, idempotencyKey: 'k2' }, account);
  assert.deepStrictEqual(r, { status: 'REJECTED', reason: 'INSUFFICIENT_FUNDS' });
});

test('enforces the daily limit for the tier', () => {
  payments.resetForTests();
  const r = payments.submitPayment({ amount: 4500, idempotencyKey: 'k3' }, account);
  assert.strictEqual(r.reason, 'DAILY_LIMIT_EXCEEDED');
});

test('is idempotent on the same key', () => {
  payments.resetForTests();
  const a = payments.submitPayment({ amount: 100, idempotencyKey: 'k4' }, account);
  const b = payments.submitPayment({ amount: 999999, idempotencyKey: 'k4' }, account);
  assert.deepStrictEqual(a, b);
});
