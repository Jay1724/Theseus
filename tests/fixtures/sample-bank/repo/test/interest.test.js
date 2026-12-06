const test = require('node:test');
const assert = require('node:assert');
const { calculateInterest, tierFor } = require('../src/server/interest');

test('standard rate below threshold', () => {
  assert.strictEqual(calculateInterest(10000, 0.0725, 30), 59.59);
});

test('premium uplift above threshold', () => {
  assert.strictEqual(calculateInterest(200000, 0.0725, 30), 1273.97);
});

test('threshold itself is standard', () => {
  assert.strictEqual(tierFor(100000), 'STANDARD');
  assert.strictEqual(tierFor(100000.01), 'PREMIUM');
});

test('rejects days above 999', () => {
  assert.throws(() => calculateInterest(1000, 0.07, 1000), RangeError);
});
