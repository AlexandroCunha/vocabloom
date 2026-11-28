'use strict';
/**
 * The conversions a paid customer has bought. A place is taken before the paid AI call, so requests that
 * arrive together cannot all use the last one, and given back when no paid work was done.
 *
 * A period is the one the customer paid for (`paidUntil` moves with every paid renewal). Customers created
 * by hand have no paid period, so the calendar month or year is used for them.
 */
const { PLANS } = require('./plans');

const KEY_PREFIX = 'vb:quota:';
const DAY = 24 * 60 * 60;

/** Every limit that applies to this record. Counters outlive the period they count. */
function quotasFor(record, now) {
  const plan = Object.prototype.hasOwnProperty.call(PLANS, record.plan) ? PLANS[record.plan] : null;
  if (!plan) return [];
  const today = new Date(now).toISOString().slice(0, 10);
  const quotas = [];
  if (plan.conversions !== undefined) {
    quotas.push({ scope: 'credits', period: 'all', limit: record.credits ?? plan.conversions, ttlSeconds: 800 * DAY });
  }
  if (plan.conversionsPerPeriod !== undefined) {
    quotas.push({ scope: 'month', period: record.paidUntil || today.slice(0, 7), limit: plan.conversionsPerPeriod, ttlSeconds: 70 * DAY });
  }
  if (plan.conversionsPerYear !== undefined) {
    quotas.push({ scope: 'year', period: record.paidUntil || today.slice(0, 4), limit: plan.conversionsPerYear, ttlSeconds: 400 * DAY });
  }
  if (plan.conversionsPerDay !== undefined) {
    quotas.push({ scope: 'day', period: today, limit: plan.conversionsPerDay, ttlSeconds: 2 * DAY });
  }
  return quotas;
}

/** Takes one conversion: { allowed: true, release } or { allowed: false, scope }. */
async function reserveQuota(store, customerKey, record, now = Date.now()) {
  const taken = [];
  const release = async () => {
    for (const key of taken.splice(0)) await store.release(key);
  };
  for (const { scope, period, limit, ttlSeconds } of quotasFor(record, now)) {
    const key = KEY_PREFIX + customerKey + ':' + scope + ':' + period;
    const { count } = await store.hit(key, ttlSeconds);
    taken.push(key);
    if (count > limit) {
      await release();
      return { allowed: false, scope };
    }
  }
  return { allowed: true, release };
}

module.exports = { quotasFor, reserveQuota };
