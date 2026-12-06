'use strict';

var DAYS_IN_YEAR = 365;
var PREMIUM_THRESHOLD = 100000;
var PREMIUM_UPLIFT = 0.005;

/**
 * Simple daily interest on a balance, with a premium uplift above R100 000.
 * Mirrors the mainframe INTCALC program.
 * @param {number} balance Balance in rand
 * @param {number} annualRate Annual rate, e.g. 0.0725
 * @param {number} days Number of days
 * @returns {number} Interest rounded to cents
 */
function calculateInterest(balance, annualRate, days) {
  if (days < 0 || days > 999) {
    throw new RangeError('days must be between 0 and 999');
  }
  var rate = balance > PREMIUM_THRESHOLD ? annualRate + PREMIUM_UPLIFT : annualRate;
  var interest = (balance * rate * days) / DAYS_IN_YEAR;
  return Math.round(interest * 100) / 100;
}

/**
 * @param {number} balance
 * @returns {string}
 */
function tierFor(balance) {
  return balance > PREMIUM_THRESHOLD ? 'PREMIUM' : 'STANDARD';
}

exports.calculateInterest = calculateInterest;
exports.tierFor = tierFor;
