'use strict';
/**
 * The balance of each contract. A place is taken before the paid AI call, so requests that arrive together
 * cannot all use the last one, and it is given back when no paid work was done.
 *
 * A balance belongs to the period the customer paid for: `paidUntil` moves with every paid renewal. A contract
 * created by hand has no paid period, so the calendar month or year is used for it.
 */
const { PAGES_PER_CONVERSION, planOf } = require('./plans');
const { dateOf, irishDay } = require('./dates');
const { accessUntil } = require('./customers');

const KEY_PREFIX = 'vb:quota:';
const DAY = 24 * 60 * 60;

/** How many conversions a PDF with this many pages uses. */
const conversionsFor = pages => Math.max(1, Math.ceil(pages / PAGES_PER_CONVERSION));

/** The balance a contract is using now: { scope, period, limit, unit, ttlSeconds }. Counters outlive their period. */
function balanceOf(contract, now) {
  const plan = planOf(contract.plan);
  if (contract.trialUntil) return { scope: 'trial', period: 'all', limit: plan.trial.pages, unit: 'pages', ttlSeconds: 70 * DAY };
  if (contract.credits !== null) return { scope: 'credits', period: 'all', limit: contract.credits, unit: 'conversions', ttlSeconds: 800 * DAY };
  if (plan.conversionsPerYear !== undefined) {
    // One payment buys one balance for the whole licence.
    return { scope: 'year', period: contract.paidUntil || dateOf(now).slice(0, 4), limit: plan.conversionsPerYear, unit: 'conversions', ttlSeconds: 800 * DAY };
  }
  return { scope: 'month', period: contract.paidUntil || dateOf(now).slice(0, 7), limit: plan.conversionsPerPeriod, unit: 'conversions', ttlSeconds: 70 * DAY };
}

const counterKey = (customerKey, contract, scope, period) => [KEY_PREFIX + customerKey, contract.id, scope, period].join(':');

/** The contract that ends first is used first, so nothing expires while another balance is being used. */
const byEnd = (a, b) => (accessUntil(a) || '9999').localeCompare(accessUntil(b) || '9999');

/**
 * Takes what a PDF needs from one contract: { allowed: true, release, contractId } or { allowed: false, scope }.
 * A PDF is never split between two contracts.
 */
async function reserveQuota(store, customerKey, contracts, pages, now = Date.now()) {
  const conversions = conversionsFor(pages);
  let refusedBy = null;
  for (const contract of [...contracts].sort(byEnd)) {
    const plan = planOf(contract.plan);
    const today = irishDay(now);
    if (plan.schoolDaysOnly && !today.schoolDay) { refusedBy = refusedBy || 'school-day'; continue; }

    const balance = balanceOf(contract, now);
    const counters = [];
    if (plan.conversionsPerDay) counters.push({ scope: 'day', period: today.date, limit: plan.conversionsPerDay, amount: conversions, ttlSeconds: 3 * DAY });
    counters.push({ ...balance, amount: balance.unit === 'pages' ? pages : conversions });

    const taken = [];
    const release = async () => {
      for (const { key, amount } of taken.splice(0)) await store.release(key, amount);
    };
    let refused = null;
    for (const { scope, period, limit, amount, ttlSeconds } of counters) {
      const key = counterKey(customerKey, contract, scope, period);
      const { count } = await store.hit(key, ttlSeconds, amount);
      taken.push({ key, amount });
      if (count > limit) { refused = scope; break; }
    }
    if (!refused) return { allowed: true, release, contractId: contract.id };
    await release();
    refusedBy = refusedBy || refused;
  }
  return { allowed: false, scope: refusedBy || 'none' };
}

/** What is left of a contract's balance: { scope, unit, limit, used, left }. */
async function usageOf(store, customerKey, contract, now = Date.now()) {
  const { scope, period, limit, unit } = balanceOf(contract, now);
  const { count } = await store.peek(counterKey(customerKey, contract, scope, period));
  const used = Math.min(limit, Math.max(0, count));
  return { scope, unit, limit, used, left: limit - used };
}

module.exports = { KEY_PREFIX, conversionsFor, balanceOf, reserveQuota, usageOf };
