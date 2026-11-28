'use strict';
/** Dates as YYYY-MM-DD. They are UTC unless a name says otherwise. */

const DAY_MS = 24 * 60 * 60 * 1000;

// The legal period is 14 days. It can end later than a simple count of 14 x 24 hours: the day of the purchase
// does not count, the last day runs to its end, and a weekend or a public holiday can move it. Holidays and time
// zones differ in each country, so withdrawals are accepted for a few more days and nobody can be refused too early.
const WITHDRAWAL_DAYS = 14;
const WITHDRAWAL_EXTRA_DAYS = 5;

const dateOf = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (date, days) => dateOf(Date.parse(date) + days * DAY_MS);

/** True until the end of this date. No date means "no end". */
const notOver = (date, now) => !date || Date.parse(date) + DAY_MS > now;

/** The same day some months later, or the last day of that month when it is shorter. */
function addMonths(ms, months) {
  const date = new Date(ms);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0)).getUTCDate();
  return dateOf(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, Math.min(date.getUTCDate(), lastDay)));
}

/** The last day of the month that contains `now`. */
function endOfMonth(now) {
  const date = new Date(now);
  return dateOf(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

/** Today in Ireland: { date: 'YYYY-MM-DD', schoolDay }. A school day is Monday to Friday; holidays are not known. */
function irishDay(now) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  return { date, schoolDay: weekday >= 1 && weekday <= 5 };
}

/** The last date on which a withdrawal from a contract made at `createdAt` is accepted. */
const withdrawalAcceptedUntil = createdAt => addDays(dateOf(Date.parse(createdAt)), WITHDRAWAL_DAYS + WITHDRAWAL_EXTRA_DAYS);

/** A moment as a person reads it, for confirmations that need a date and a time. */
const momentText = ms => dateOf(ms) + ' at ' + new Date(ms).toISOString().slice(11, 19) + ' (UTC)';

module.exports = { DAY_MS, dateOf, addDays, notOver, addMonths, endOfMonth, irishDay, withdrawalAcceptedUntil, momentText };
