// Desired local calendar slots only. No permissions, files, provider calls or scheduling here.
const DAY = 86400000;
const SLOT = 5;
function check(value, message) { if (!value) throw Error(message); }
const object = value => value && typeof value === "object" && !Array.isArray(value);
function shape(value, keys) {
  const names = keys.split(" ");
  check(object(value) && Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k)),
    "Expected only these calendar fields: " + keys + ".");
}
function parseDay(value) {
  const ms = typeof value === "string" && /^2\d{3}-\d\d-\d\d$/u.test(value) ? Date.parse(value) : NaN;
  check(Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value, "Use a real YYYY-MM-DD date.");
  return ms;
}
function minutes(time) {
  check(typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/u.test(time), "Use local HH:MM in 24-hour time.");
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(-2));
}
function hhmm(minute) {
  check(minute < 1440, "Choose times that finish before midnight.");
  const pad = n => String(n).padStart(2, "0");
  return pad(Math.floor(minute / 60)) + ":" + pad(minute % 60);
}

// Probe both sides of the local day. A skipped minute has no UTC match, and a
// repeated minute has two. Neither can identify an agreed instant on its own.
function clock(zone) {
  check(typeof zone === "string" && /^[A-Za-z][A-Za-z0-9_+./-]*$/u.test(zone), "Use an IANA time zone.");
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en", { timeZone: zone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch { throw Error("Use a recognized IANA time zone."); }
  function local(ms) {
    const parts = formatter.formatToParts(ms);
    const part = type => parts.find(item => item.type === type).value;
    return part("year") + "-" + part("month") + "-" + part("day") + "T" + part("hour") + ":" + part("minute");
  }
  function instant(date, time) {
    const target = parseDay(date) + minutes(time) * 60000;
    const offsets = new Set([target - DAY, target, target + DAY].map(ms => Date.parse(local(ms) + ":00Z") - ms));
    const hits = [...offsets].map(offset => target - offset).filter(ms => local(ms) === date + "T" + time);
    check(hits.length === 1, "Choose an unambiguous time away from a clock change on " + date + " at " + time + ".");
    return hits[0];
  }
  return { local, instant };
}

export function toUTC(date, time, zone) {
  return new Date(clock(zone).instant(date, time)).toISOString();
}

// Some calendar connectors expose instances but omit the series time zone.
// Check the first and last scheduled day of every distinct offset period.
export function seriesChecks(plan, config, name) {
  const {instant} = clock(plan.timeZone);
  const first = parseDay(plan.start);
  const wallTime = minutes(config[name]) * 60000;
  const checks = new Set();
  let previous, last;
  for (let i = 0; i < 90; i++) {
    const day = new Date(first + i * DAY);
    if (!config.days.includes(day.getUTCDay())) continue;
    const utc = instant(day.toISOString().slice(0, 10), config[name]);
    const offset = day.getTime() + wallTime - utc;
    if (offset !== previous) {
      if (last) checks.add(last);
      checks.add(utc);
    }
    previous = offset;
    last = utc;
  }
  if (last) checks.add(last);
  return Array.from(checks, ms => new Date(ms).toISOString());
}

function short(value, limit) {
  check(typeof value === "string", "Check the saved action and time.");
  const line = value.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();
  check(line, "Check the saved action and time.");
  const chars = Array.from(line);
  return chars.length <= limit ? line : chars.slice(0, limit - 1).join("").trimEnd() + "…";
}

export function events(s, config, now = Date.now()) {
  if (s.phase !== "active" || s.day > 90) return [];
  const { start, timeZone: zone } = s.plan;
  const first = parseDay(start);
  const until = s.checkpoints[90];
  check(parseDay(until) === first + 89 * DAY, "Check the start and day 90 dates.");
  const { local, instant } = clock(zone);
  if (now instanceof Date) now = now.getTime();
  check(Number.isFinite(now), "Check the current time.");
  const today = local(now).slice(0, 10);
  if (today > until) return [];
  check(object(s.entries) && object(s.reviews), "Check the saved reports before preparing reminders.");
  shape(config, "days morning evening dua followupMinutes personalized work");
  const { morning, evening, dua, followupMinutes, personalized, work } = config;
  check(Array.isArray(config.days) && config.days.length && new Set(config.days).size === config.days.length &&
    Array.from(config.days).every(d => Number.isInteger(d) && d >= 0 && d <= 6), "Choose unique weekdays. Sunday is 0.");
  check(typeof personalized === "boolean", "Choose whether to show the action on the phone.");
  check(minutes(morning) < minutes(evening), "Choose a morning before the evening check-in.");
  check(Number.isInteger(followupMinutes) && (followupMinutes === 0 || (followupMinutes >= 15 && followupMinutes <= 180)),
    "Use 0 for no follow-up or 15 to 180 minutes.");
  check(Array.isArray(work) && work.length <= 7, "Choose up to seven dated work blocks.");
  const days = [...config.days].sort();
  const dates = Array.from({ length: 90 }, (_, i) => new Date(first + i * DAY))
    .filter(day => days.includes(day.getUTCDay())).map(day => day.toISOString().slice(0, 10));
  const answered = date => Object.hasOwn(s.entries, date) || Object.hasOwn(s.reviews, date);
  const slots = new Map();
  function reserve(date, begin, end) {
    const duration = minutes(end) - minutes(begin);
    check(duration > 0, "Choose a block that finishes later on the same date.");
    check(instant(date, end) - instant(date, begin) === duration * 60000, "Avoid crossing a clock change on " + date + ".");
    const taken = slots.get(date) ?? [];
    check(!taken.some(slot => begin < slot.end && end > slot.begin), "Calendar times overlap on " + date + ".");
    taken.push({ begin, end });
    slots.set(date, taken);
  }
  function series(key, title, time) {
    const end = hhmm(minutes(time) + SLOT);
    for (const date of dates) reserve(date, time, end);
    return { key, title, date: dates[0], start: time, end, zone, days: [...days], until };
  }
  const result = [series("morning", "Start today’s step", morning), series("evening", "Check in or review", evening)];
  if (dua !== null) result.push(series("dua", "A quiet moment", dua));

  const workDates = new Set();
  for (const block of work) {
    shape(block, "date start end");
    const { date, start: begin, end } = block;
    parseDay(date);
    check(date >= start && date <= until && !workDates.has(date), "Use one work block per date inside the quarter.");
    workDates.add(date);
    reserve(date, begin, end);
    result.push({ key: "work/" + date, title: "Focus time", date, start: begin, end, zone });
  }
  if (followupMinutes) {
    const begin = hhmm(minutes(evening) + followupMinutes);
    const end = hhmm(minutes(begin) + SLOT);
    const upcoming = dates.find(date => date > today);
    for (const date of dates) {
      // Check the whole pattern, but only propose single, cancellable follow-ups.
      reserve(date, begin, end);
      const checkin = instant(date, evening);
      check(instant(date, begin) - checkin === followupMinutes * 60000, "The follow-up crosses a clock change on " + date + ".");
      if ((date === today || date === upcoming) && !answered(date) && checkin > now) {
        result.push({ key: "followup/" + date, title: "One quick check-in", date, start: begin, end, zone });
      }
    }
  }
  // This is a title override of one morning occurrence. It occupies that same slot.
  const date = s.next?.date;
  if (personalized && dates.includes(date) && !answered(date) && instant(date, morning) > now) {
    const title = short(s.next.action, 45) + " · " + short(s.next.time, 24);
    result.push({ key: "focus/" + date, title, date, start: morning, end: result[0].end, zone });
  }
  return result;
}
