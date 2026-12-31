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

const allDays = [0,1,2,3,4,5,6];
function asList(value) {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}
function indexed(base, index) {
  // Keep keys for the first override and weekly session stable on older plans.
  return index === 0 ? base : base + (index + 1);
}
export const weekly = key => key.startsWith("weeklyWork");
export const quiet = key => key === "dua" || key === "dua2";
export const checkIn = key => key === "evening" || key.startsWith("alternateEvening");

export function eveningSlot(config, date) {
  const day = new Date(date).getUTCDay();
  const overrides = asList(config.eveningOverride);
  const index = overrides.findIndex(item => item.day === day);
  return index < 0 ? { key:"evening", time:config.evening }
    : { key:indexed("alternateEvening", index), time:overrides[index].time };
}

function seriesDefinitions(config, {dailyDua = true, privateCue = false} = {}) {
  const { morning, dailyInput, evening, dua } = config;
  const days = [...config.days].sort();
  const overrides = asList(config.eveningOverride);
  const usual = days.filter(day => !overrides.some(item => item.day === day));
  const result = [];
  if (morning !== null) result.push({key:"morning", title:"Start today’s step", start:morning, days});
  if (dailyInput != null) result.push({key:"dailyInput", title:"Today’s action", start:dailyInput, days});
  if (usual.length) result.push({key:"evening", title:"Check in or review", start:evening, days:usual});
  overrides.forEach(({day,time}, i) => result.push({
    key:indexed("alternateEvening", i), title:"Check in or review", start:time, days:[day],
  }));
  if (dua !== null) asList(dua).forEach((start, i) => result.push({
    key:indexed("dua", i), title:privateCue ? "A quiet moment" : "Seek Allah’s Aid", start, days:dailyDua ? [...allDays] : days,
  }));
  asList(config.weeklyWork).forEach(({day,start,end}, i) => result.push({
    key:indexed("weeklyWork", i), title:"Focus time", start, end, days:[day],
  }));
  return result;
}

// Some calendar connectors expose instances but omit the series time zone.
// Check the first and last scheduled day of every distinct offset period.
export function seriesChecks(plan, config, name, options = {}) {
  const {instant} = clock(plan.timeZone);
  const first = parseDay(plan.start);
  const series = seriesDefinitions(config, options).find(slot => slot.key === name);
  check(series, "Check the recurring alert and its days.");
  const wallTime = minutes(series.start) * 60000;
  const checks = new Set();
  let previous, last;
  for (let i = 0; i < 90; i++) {
    const day = new Date(first + i * DAY);
    if (!series.days.includes(day.getUTCDay())) continue;
    if (options.from && day.toISOString().slice(0,10) < options.from) continue;
    const utc = instant(day.toISOString().slice(0, 10), series.start);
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

// One-time work reservations also run before the learner has a plan.
export function workSlots(work, zone) {
  check(Array.isArray(work) && work.length <= 7, "Choose up to seven dated work blocks.");
  const dates = new Set();
  const { instant } = clock(zone);
  return work.map(block => {
    shape(block, "date start end");
    const {date, start, end} = block;
    check(!dates.has(date), "Use one dated work block per date.");
    dates.add(date);
    const duration = minutes(end) - minutes(start);
    check(duration > 0, "Choose a block that finishes later on the same date.");
    check(instant(date, end) - instant(date, start) === duration * 60000,
      "Avoid crossing a clock change on " + date + ".");
    return {key:"work/" + date, title:"Focus time", date, start, end, zone};
  });
}

// A slot represents a specific date or days of a weekly series.
export function overlaps(slot, block) {
  const applies = slot.days ? block.date >= slot.date && block.date <= slot.until &&
    slot.days.includes(new Date(block.date).getUTCDay()) : slot.date === block.date;
  return applies && slot.start < block.end && slot.end > block.start;
}

export function events(s, config, now = Date.now(), options = {}) {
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
  check(object(config), "Check the calendar schedule.");
  const {eveningOverride, weeklyWork, dailyInput, ...base} = config;
  shape(base, "days morning evening dua followupMinutes personalized work");
  const { morning, evening, dua, followupMinutes, personalized, work } = base;
  check(Array.isArray(config.days) && config.days.length && new Set(config.days).size === config.days.length &&
    Array.from(config.days).every(d => allDays.includes(d)), "Choose unique weekdays. Sunday is 0.");
  check(typeof personalized === "boolean" && (!personalized || morning !== null),
    "Choose a timed morning before showing the action on the phone.");
  const checkDays = new Set();
  const overrides = asList(eveningOverride);
  for (const item of overrides) {
    shape(item, "day time");
    check(config.days.includes(item.day) && !checkDays.has(item.day), "Use one check-in time per scheduled day.");
    checkDays.add(item.day);
    minutes(item.time);
  }
  minutes(evening);
  for (const time of [evening,...overrides.map(item => item.time)]) {
    if (morning !== null) check(minutes(morning) < minutes(time), "Choose a morning before the evening check-in.");
    if (dailyInput != null) check(minutes(dailyInput) < minutes(time), "Choose a daily action before the check-in.");
  }
  check(asList(weeklyWork).length <= 14, "Choose at most fourteen weekly work slots.");
  for (const item of asList(weeklyWork)) {
    shape(item, "day start end");
    check(allDays.includes(item.day), "Choose a weekday for each work block.");
    minutes(item.start);
    minutes(item.end);
  }
  if (dua !== null) check([1,2].includes(asList(dua).length), "Choose one or two daily quiet reminders.");
  check(Number.isInteger(followupMinutes) && (followupMinutes === 0 || (followupMinutes >= 15 && followupMinutes <= 180)),
    "Use 0 for no follow-up or 15 to 180 minutes.");
  const quarter = Array.from({ length: 90 }, (_, i) => new Date(first + i * DAY).toISOString().slice(0, 10));
  const dates = quarter.filter(date => config.days.includes(new Date(date).getUTCDay()));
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
  // Protect early calendar bookings even on later follow-up dates. Only
  // explicitly matched bookings are converted to a routine by the caller.
  for (const hold of options.holds ?? []) reserve(hold.date,hold.start,hold.end);
  const result = seriesDefinitions(config, options).map(slot => {
    const end = slot.end ?? hhmm(minutes(slot.start) + SLOT);
    const selected = quarter.filter(date => slot.days.includes(new Date(date).getUTCDay()));
    for (const date of selected) reserve(date, slot.start, end);
    return { ...slot, date:selected[0], end, zone, until };
  });
  for (const slot of workSlots(work, zone)) {
    check(slot.date >= start && slot.date <= until, "Choose work inside the quarter.");
    reserve(slot.date, slot.start, slot.end);
    result.push(slot);
  }
  if (followupMinutes) {
    const upcoming = dates.find(date => date > today);
    for (const date of dates) {
      const {time} = eveningSlot(config, date);
      const begin = hhmm(minutes(time) + followupMinutes);
      const end = hhmm(minutes(begin) + SLOT);
      // Check the whole pattern, but only propose single, cancellable follow-ups.
      reserve(date, begin, end);
      const checkin = instant(date, time);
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
