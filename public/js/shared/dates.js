// Date helpers. All dates are plain 'YYYY-MM-DD' strings in IST (Asia/Kolkata).
// Arithmetic is done in UTC milliseconds so there are no DST/timezone surprises.
// This file is pure: it is shared by the browser app and the Cloud Functions.

export const TZ = 'Asia/Kolkata';
const DAY = 86400000;
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export function todayIST(now = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function nowISO() { return new Date().toISOString(); }

export function parse(d) { const [y, m, dd] = d.split('-').map(Number); return { y, m, d: dd }; }
export function toUTC(d) { const p = parse(d); return Date.UTC(p.y, p.m - 1, p.d); }
export function fromUTC(ms) { return new Date(ms).toISOString().slice(0, 10); }
export function addDays(d, n) { return fromUTC(toUTC(d) + n * DAY); }
/** a - b in days */
export function diffDays(a, b) { return Math.round((toUTC(a) - toUTC(b)) / DAY); }
export function lastDayOfMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
/** Build a date, clamping the day to the month length (e.g. 31 Jun -> 30 Jun). */
export function ymd(y, m, d) {
  const dd = Math.min(d, lastDayOfMonth(y, m));
  return `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}
export function addMonths(y, m, n) { const t = y * 12 + (m - 1) + n; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; }
export function dow(d) { return new Date(toUTC(d)).getUTCDay(); }
export function minDate(...ds) { return ds.filter(Boolean).sort()[0] || null; }
export function maxDate(...ds) { const s = ds.filter(Boolean).sort(); return s[s.length - 1] || null; }
export function isValidDate(d) { return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(toUTC(d)); }

/** Calendar = { weekendDays:[0,6], holidays:Set<'YYYY-MM-DD'> } */
export function makeCalendar(settings) {
  return {
    weekendDays: settings?.weekendDays ?? [0],
    holidays: new Set((settings?.holidays || []).map(h => h.date)),
  };
}
export function isWorkingDay(d, cal) {
  if (!cal) return true;
  return !cal.weekendDays.includes(dow(d)) && !cal.holidays.has(d);
}
/** Move a date off weekends/holidays. dir: 'earlier' | 'later' | 'none' */
export function shiftToWorkingDay(d, cal, dir = 'earlier') {
  if (!d || dir === 'none' || !cal) return d;
  let x = d, guard = 0;
  while (!isWorkingDay(x, cal) && guard++ < 30) x = addDays(x, dir === 'later' ? 1 : -1);
  return x;
}
export function nthWorkingDay(y, m, n, cal) {
  let d = ymd(y, m, 1), count = 0, guard = 0;
  while (guard++ < 40) {
    if (isWorkingDay(d, cal)) { count++; if (count === n) return d; }
    d = addDays(d, 1);
  }
  return d;
}

export function fmt(d, style = 'short') {
  if (!d) return '—';
  const { y, m, d: dd } = parse(d.slice(0, 10));
  if (style === 'month') return `${MONTHS[m - 1]} ${y}`;
  if (style === 'dm') return `${dd} ${MONTHS[m - 1]}`;
  return `${dd} ${MONTHS[m - 1]} ${y}`;
}
export function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}
export function monthName(m) { return MONTHS[m - 1]; }

/** Start year of the financial year containing d (FY starts in fyStartMonth, default April). */
export function fyStartYear(d, fyStartMonth = 4) { const p = parse(d); return p.m >= fyStartMonth ? p.y : p.y - 1; }
export function fyLabel(startYear, fyStartMonth = 4) {
  if (fyStartMonth === 1) return `CY${startYear}`;
  return `FY${String(startYear).slice(2)}-${String(startYear + 1).slice(2)}`;
}

/** Human description of "days until due": "in 3 days", "today", "5 days overdue" */
export function relDays(due, today) {
  const n = diffDays(due, today);
  if (n === 0) return 'Due today';
  if (n === 1) return 'Due tomorrow';
  if (n > 1) return `Due in ${n} days`;
  if (n === -1) return '1 day overdue';
  return `${-n} days overdue`;
}
