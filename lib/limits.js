'use strict';
/** Rate limits and daily budgets, kept in the store so every server instance counts together. */

const TWO_DAYS_SECONDS = 2 * 24 * 60 * 60;

/** Fixed-window limiter: at most `limit` hits in every `windowSeconds`, counted separately for each id. */
function createLimiter(store, { name, limit, windowSeconds }) {
  const keyOf = id => 'vb:' + name + ':' + id;
  return {
    /** Counts one attempt. `limited` is true when it went over the limit. */
    async hit(id) {
      const { count, ttl } = await store.hit(keyOf(id), windowSeconds);
      return { limited: count > limit, retryAfter: ttl };
    },
    /** Looks without counting. Limited once `limit` attempts have been counted. */
    async check(id) {
      const { count, ttl } = await store.peek(keyOf(id));
      return { limited: count >= limit, retryAfter: ttl, count };
    },
    reset(id) {
      return store.forget(keyOf(id));
    }
  };
}

const utcDay = time => new Date(time).toISOString().slice(0, 10);

function secondsUntilNextUtcDay(time) {
  const today = new Date(time);
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1);
  return Math.max(1, Math.ceil((midnight - time) / 1000));
}

/**
 * How many conversions each teacher, and everyone together, may start per day (UTC day).
 * A limit of 0 means "no limit". The counts always keep going, so usage stays visible.
 *
 * A place is taken before the paid call, not after it. Each counter goes up first and is compared
 * afterwards, so requests that arrive together cannot all pass the same check. A place that is refused,
 * or that the caller gives back with release() (the provider did no paid work), is returned at once.
 */
function createDailyBudget(store, { now = Date.now } = {}) {
  const teacherKey = (teacher, day) => 'vb:day:' + day + ':t:' + teacher;
  const totalKey = (day, pool) => 'vb:day:' + day + ':' + pool;

  return {
    /**
     * Returns { allowed: true, release }, or { allowed: false, scope: 'teacher' | 'total', retryAfter }.
     * Call release() when the conversion did not do paid work.
     *
     * `pool` is whose total this counts towards: 'all' for codes in ACCESS_CODES, 'paid' for customers, so
     * neither can use up the other's. `amount` is how many conversions the PDF uses.
     */
    async reserve(teacher, limits, { pool = 'all', amount = 1 } = {}) {
      const day = utcDay(now());
      const mineKey = teacherKey(teacher, day);
      const everyoneKey = totalKey(day, pool);
      const mine = await store.hit(mineKey, TWO_DAYS_SECONDS, amount);
      const everyone = await store.hit(everyoneKey, TWO_DAYS_SECONDS, amount);
      const release = () => Promise.all([store.release(mineKey, amount), store.release(everyoneKey, amount)]);
      const retryAfter = secondsUntilNextUtcDay(now());

      if (limits.perTeacher && mine.count > limits.perTeacher) {
        await release();
        return { allowed: false, scope: 'teacher', retryAfter };
      }
      if (limits.total && everyone.count > limits.total) {
        await release();
        return { allowed: false, scope: 'total', retryAfter };
      }
      return { allowed: true, release };
    }
  };
}

module.exports = { createLimiter, createDailyBudget, utcDay, secondsUntilNextUtcDay };
