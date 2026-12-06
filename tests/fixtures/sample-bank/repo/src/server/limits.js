const DAILY_LIMITS = {
  STANDARD: 5000,
  PREMIUM: 50000,
};

/**
 * Returns the remaining daily limit for a customer tier.
 * @param {string} tier
 * @param {number} spentToday
 * @returns {number}
 */
function remainingLimit(tier, spentToday) {
  var limit = DAILY_LIMITS[tier];
  if (limit == null) {
    throw new Error('Unknown tier ' + tier);
  }
  var remaining = limit - spentToday;
  return remaining < 0 ? 0 : remaining;
}

module.exports = { remainingLimit: remainingLimit, DAILY_LIMITS: DAILY_LIMITS };
