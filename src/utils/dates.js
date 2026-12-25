// كل حدود الأيام تُحسب بتوقيت المخزن وليس بتوقيت السيرفر (Vercel يعمل بـ UTC).
export const TIMEZONE = process.env.APP_TIMEZONE || "Africa/Cairo";

const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function zonedParts(date) {
  const p = Object.fromEntries(
    formatter.formatToParts(date).map((x) => [x.type, x.value]),
  );
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    month: `${p.year}-${p.month}`,
    hour: Number(p.hour),
    asUtc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second),
  };
}

const offsetAt = (ms) => zonedParts(new Date(ms)).asUtc - ms;

/** منتصف ليل اليوم "YYYY-MM-DD" بتوقيت المخزن */
export function startOfZonedDay(day) {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const first = utc - offsetAt(utc);
  return new Date(utc - offsetAt(first));
}

export function isValidDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(day);
}

export function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const endOfZonedDay = (day) =>
  new Date(startOfZonedDay(addDays(day, 1)).getTime() - 1);
