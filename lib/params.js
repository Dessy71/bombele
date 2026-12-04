/**
 * Shared request-parameter validation for the Vercel API handlers.
 * Keeps date-window handling consistent, bounded and honest:
 *  - strict YYYY-MM-DD validation (rejects malformed / reversed ranges with 400s)
 *  - windows longer than MAX_WINDOW_DAYS are truncated (never silently dropped)
 *    and the caller is told via `truncated: true` so the UI can flag it.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_WINDOW_DAYS = 10;

function isValidDateOnly(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * @param {string|null|undefined} startDate
 * @param {string|null|undefined} endDate
 * @returns {{ok: true, start: string|null, end: string|null, truncated: boolean}
 *          |{ok: false, error: string}}
 */
function normalizeDateWindow(startDate, endDate) {
  const s = startDate == null ? null : String(startDate).trim();
  const e = endDate == null ? null : String(endDate).trim();

  if (!s && !e) return { ok: true, start: null, end: null, truncated: false };
  if (!s || !e) {
    return { ok: false, error: "Both start_date and end_date are required together." };
  }
  if (!isValidDateOnly(s) || !isValidDateOnly(e)) {
    return { ok: false, error: "start_date and end_date must be valid YYYY-MM-DD dates." };
  }

  const start = new Date(`${s}T00:00:00Z`);
  let end = new Date(`${e}T00:00:00Z`);
  if (end < start) {
    return { ok: false, error: "end_date must be on or after start_date." };
  }

  let truncated = false;
  const maxEnd = new Date(start);
  maxEnd.setUTCDate(maxEnd.getUTCDate() + MAX_WINDOW_DAYS - 1);
  if (end > maxEnd) {
    end = maxEnd;
    truncated = true;
  }

  return {
    ok: true,
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
    truncated,
  };
}

module.exports = { normalizeDateWindow, isValidDateOnly, MAX_WINDOW_DAYS };
