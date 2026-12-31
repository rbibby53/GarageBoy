'use strict';
// Pure date / maintenance-due math. No I/O so it is easy to test.

const pad = (n) => String(n).padStart(2, '0');

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmtDate(d) {
  return d.toISOString().slice(0, 10);
}

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = parseDate(s);
  return !Number.isNaN(d.getTime()) && fmtDate(d) === s;
}

// Calendar date in the server's local time zone (set TZ in the container).
function localDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const today = () => localDate(new Date());

function addDays(s, n) {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmtDate(d);
}

// Adds calendar months, clamping to the end of the month (Jan 31 + 1 = Feb 28).
// `day` is the day of the month to aim for, when it is not the one in `s` (a date that was clamped before).
function addMonths(s, n, day) {
  const d = parseDate(s);
  day = day || d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fmtDate(d);
}

function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 864e5);
}

const SOON_DAYS = 30;
// "Due soon" window on the meter: 10% of the interval, with a floor so short intervals still warn.
const SOON_FLOOR = { hr: 5, mi: 500, km: 800 };
const soonMeter = (interval, unit) => Math.max(SOON_FLOOR[unit] || 500, interval * 0.1);
const r1 = (n) => Math.round(n * 10) / 10;

/**
 * item: { interval_miles, interval_months } (interval_miles is in the vehicle's meter unit: miles or hours)
 * last: { date, odometer } of the most recent service (or tracking baseline), or null
 * Returns status: unknown | overdue | soon | ok, plus the numbers behind it.
 */
function itemStatus(item, last, odometer, todayStr, unit = 'mi') {
  const out = { status: 'unknown', due_miles: null, due_date: null, miles_left: null, days_left: null };
  if (!last) return out;
  if (item.interval_miles && last.odometer != null) {
    out.due_miles = r1(last.odometer + item.interval_miles);
    out.miles_left = r1(out.due_miles - odometer);
  }
  if (item.interval_months && last.date) {
    out.due_date = addMonths(last.date, item.interval_months);
    out.days_left = daysBetween(todayStr, out.due_date);
  }
  if (out.miles_left == null && out.days_left == null) {
    out.status = 'ok'; // no interval set: just a record, never due
  } else if ((out.miles_left != null && out.miles_left <= 0) || (out.days_left != null && out.days_left < 0)) {
    out.status = 'overdue';
  } else if (
    (out.miles_left != null && out.miles_left <= soonMeter(item.interval_miles, unit)) ||
    (out.days_left != null && out.days_left <= SOON_DAYS)
  ) {
    out.status = 'soon';
  } else {
    out.status = 'ok';
  }
  return out;
}

/**
 * Guess the current odometer from the driving rate in past readings.
 * readings: [{ date, miles }]. Returns null when there is not enough history.
 */
function estimateOdometer(readings, todayStr, unit = 'mi') {
  if (readings.length < 2) return null;
  const sorted = [...readings].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.miles - b.miles));
  const lastR = sorted[sorted.length - 1];
  // Prefer the last year of driving, fall back to everything.
  const cutoff = addDays(lastR.date, -365);
  const firstR = sorted.find((r) => r.date >= cutoff && r !== lastR) || sorted[0];
  const span = daysBetween(firstR.date, lastR.date);
  if (span < 14 || lastR.miles <= firstR.miles) return null;
  const rate = (lastR.miles - firstR.miles) / span;
  const since = Math.max(0, daysBetween(lastR.date, todayStr));
  const est = lastR.miles + rate * since;
  return { miles: unit === 'hr' ? Math.round(est) : Math.round(est / 10) * 10, per_day: Math.round(rate * 10) / 10 };
}

function health(schedule) {
  let hp = 100;
  for (const s of schedule) {
    if (s.status === 'overdue') hp -= 25;
    else if (s.status === 'soon') hp -= 8;
    else if (s.status === 'unknown') hp -= 3;
  }
  return Math.max(0, hp);
}

// LV1 0-49xp, LV2 50-199, LV3 200-449, LV4 450-799 ...
const levelFor = (xp) => Math.floor(Math.sqrt(xp / 50)) + 1;
const xpForLevel = (lv) => 50 * (lv - 1) * (lv - 1);

module.exports = {
  isDate, today, localDate, addDays, addMonths, daysBetween, itemStatus, estimateOdometer, health, levelFor, xpForLevel,
};
