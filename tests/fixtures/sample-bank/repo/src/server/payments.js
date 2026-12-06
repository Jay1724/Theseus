var interest = require('./interest');
var limits = require('./limits');

var FRAUD_SERVICE_URL = 'http://fraud.example-bank.test/v1/check';
var processed = {};

function validatePayment(payment, account) {
  if (!payment || !account) {
    return { ok: false, reason: 'MISSING_DATA' };
  }
  if (payment.amount <= 0) {
    return { ok: false, reason: 'INVALID_AMOUNT' };
  }
  if (payment.amount > account.available) {
    return { ok: false, reason: 'INSUFFICIENT_FUNDS' };
  }
  var tier = interest.tierFor(account.balance);
  var remaining = limits.remainingLimit(tier, account.spentToday);
  if (payment.amount > remaining) {
    return { ok: false, reason: 'DAILY_LIMIT_EXCEEDED' };
  }
  return { ok: true, reason: null };
}

function submitPayment(payment, account) {
  if (processed[payment.idempotencyKey]) {
    return processed[payment.idempotencyKey];
  }
  var check = validatePayment(payment, account);
  var result = check.ok
    ? { status: 'ACCEPTED', reference: 'PAY-' + payment.idempotencyKey, fraudCheck: FRAUD_SERVICE_URL }
    : { status: 'REJECTED', reason: check.reason };
  processed[payment.idempotencyKey] = result;
  return result;
}

function resetForTests() {
  processed = {};
}

module.exports = {
  validatePayment: validatePayment,
  submitPayment: submitPayment,
  resetForTests: resetForTests,
};
