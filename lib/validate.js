'use strict';
// Request errors and input validation shared by the route modules.

const due = require('./due');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);

// ---- input validation -------------------------------------------------------

function str(v, name, { max = 200, required = false } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') throw bad(`${name} must be text`);
  v = v.trim();
  if (required && !v) throw bad(`${name} is required`);
  if (v.length > max) throw bad(`${name} is too long (max ${max})`);
  return v;
}

// Whole number by default; `decimals: 1` allows tenths (hour meters).
function num(v, name, { min = 0, max = 9999999, required = false, decimals = 0 } = {}) {
  if (v === '' || v == null) {
    if (required) throw bad(`${name} is required`);
    return null;
  }
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  const scaled = n * 10 ** decimals;
  if (!Number.isFinite(n) || Math.abs(scaled - Math.round(scaled)) > 1e-6 || n < min || n > max) {
    throw bad(`${name} must be a ${decimals ? 'number' : 'whole number'} from ${min} to ${max}`);
  }
  return Math.round(scaled) / 10 ** decimals;
}

function dateStr(v, name, fallback) {
  if ((v === '' || v == null) && fallback) return fallback;
  if (!due.isDate(v)) throw bad(`${name} must be a date (YYYY-MM-DD)`);
  return v;
}

function cents(v) {
  if (v === '' || v == null) return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 1e7) throw bad('cost must be a dollar amount');
  return Math.round(n * 100);
}

module.exports = { HttpError, bad, str, num, dateStr, cents };
