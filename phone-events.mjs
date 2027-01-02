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

// Reuse only pure wall-clock conversions during one process. A review may
// compare several versions of the same 90-day schedule. Never cache a plan,
// the current date, connector evidence or the learner’s decisions.
const clocks = new Map();
// Probe both sides of the local day. A skipped minute has no UTC match, and a
// repeated minute has two. Neither can identify an agreed instant on its own.
function clock(zone) {
  check(typeof zone === "string" && /^[A-Za-z][A-Za-z0-9_+./-]*$/u.test(zone), "Use an IANA time zone.");
  if (clocks.has(zone)) return clocks.get(zone);
  const instants = new Map();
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
    // Only exact, previously validated inputs can skip the calendar parser.
    const key = typeof date === "string" && typeof time === "string" ? date + "T" + time : null;
    if (instants.has(key)) return instants.get(key);
    const target = parseDay(date) + minutes(time) * 60000;
    const offsets = new Set([target - DAY, target, target + DAY].map(ms => Date.parse(local(ms) + ":00Z") - ms));
    const hits = [...offsets].map(offset => target - offset).filter(ms => local(ms) === date + "T" + time);
    check(hits.length === 1, "Choose an unambiguous time away from a clock change on " + date + " at " + time + ".");
    if (instants.size >= 4096) instants.clear();
    instants.set(key, hits[0]);
    return hits[0];
  }
  if (clocks.size >= 4) clocks.delete(clocks.keys().next().value);
  const result = {local,instant};
  clocks.set(zone,result);
  return result;
}

export function toUTC(date, time, zone) {
  return new Date(clock(zone).instant(date, time)).toISOString();
}
export function wallTime(utc,zone) {
  return clock(zone).local(Date.parse(utc)).slice(11);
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
export function purpose(key) {
  if (weekly(key)) return "Weekly work";
  if (quiet(key)) return "Du’a reminder";
  if (checkIn(key)) return "Evening check-in";
  if (key === "morning") return "Readiness check";
  if (key === "dailyInput") return "Daily action";
  if (key.startsWith("booking/")) return "Work reservation";
  if (key.startsWith("followup")) return "Follow-up";
  return "Work session";
}

export function eveningSlot(config, date) {
  const day = new Date(date).getUTCDay();
  const overrides = asList(config.eveningOverride);
  const index = overrides.findIndex(item => item.day === day);
  return index < 0 ? { key:"evening", time:config.evening }
    : { key:indexed("alternateEvening", index), time:overrides[index].time };
}

// The learner may revise these decisions. Surface differences for confirmation
// without silently moving an event or treating a saved preference as permission.
export function scheduleWarnings(s,config,now=Date.now()) {
  const warnings=[];
  const {setup={},plan}=s;
  const checkTime=setup.checkInTime ?? plan.checkInTime;
  const exact=value=>typeof value==="string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if(exact(checkTime) && checkTime!==config.evening && !asList(config.eveningOverride).some(item=>item.time===checkTime))
    warnings.push("The agreed "+checkTime+" check-in differs from the schedule. Confirm which time to keep.");
  if(exact(setup.morning) && setup.morning!==config.morning)
    warnings.push("The agreed "+setup.morning+" readiness check is missing or at another time. Confirm what starts the day.");
  if(config.morning && config.dailyInput && config.morning>=config.dailyInput)
    warnings.push("The readiness check is after the daily action. Reconfirm the two times.");
  if(config.morning && !config.dailyInput && minutes(config.morning)>=1080)
    warnings.push("Confirm whether "+config.morning+" is a readiness check or the daily action.");
  // An agenda is an agreement about one local date. Compare the proposed
  // times without disclosing any of the learner's labels in a warning.
  const next=s.next;
  if(config.agenda && next?.agenda?.length && !s.entries[next.date] && !s.reviews[next.date] &&
      next.date>=plan.start && next.date<=s.checkpoints[90] && config.morning &&
      clock(plan.timeZone).local(now)<next.date+"T"+config.morning) {
    const weekday=new Date(next.date).getUTCDay();
    const steps=next.agenda;
    if(!config.days.includes(weekday)) {
      warnings.push("No morning reminder is scheduled on "+next.date+". Confirm an alternative for that agenda.");
    } else {
      if(steps[0].time<config.morning)
        warnings.push("The first step at "+steps[0].time+" on "+next.date+" comes before the "+config.morning+" morning reminder. Check the timing.");
      const dated=config.work.filter(block=>block.date===next.date);
      const held=(s.bookings?.work ?? []).filter(block=>block.date===next.date &&
        !dated.some(item=>item.start===block.start && item.end===block.end));
      const weekly=asList(config.weeklyWork).filter(block=>block.day===weekday);
      const sessions=[...dated,...held,...weekly];
      const sameTitle=(a,b)=>a?.trim().normalize().toLowerCase()===b.trim().normalize().toLowerCase();
      for(const step of steps) {
        const named=sessions.filter(block=>sameTitle(block.title,step.action));
        const candidates=named.length ? named : sessions.filter(block=>block.start===step.time);
        if(candidates.length && !candidates.some(block=>block.start===step.time && (!step.end || step.end===block.end)))
          warnings.push("The "+step.time+" morning agenda item on "+next.date+" differs from the work booking. Reconcile both before relying on the reminder.");
      }
    }
  }
  const cues=config.dua ? [...asList(config.dua)].sort() : [];
  if(Array.isArray(setup.dua) && [...setup.dua].sort().join(",")!==cues.join(","))
    warnings.push("The agreed du’a reminders at "+setup.dua.join(" and ")+" differ from the schedule. Check the times together.");
  if(Number.isInteger(setup.followup) && setup.followup!==config.followupMinutes)
    warnings.push("The schedule differs from the agreed "+setup.followup+"-minute follow-up. Confirm how to handle a missed reply.");
  const missed=[30,60,90].filter(n=>s.day<=n && !s.reviews[s.checkpoints[n]] &&
    !config.days.includes(new Date(s.checkpoints[n]).getUTCDay()));
  if(missed.length) warnings.push("Agree a review time for checkpoints outside the usual check-ins. Days "+missed.join(", ")+".");
  return warnings;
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

// This is a single Google Calendar occurrence. The title has a compact
// version. The complete agreed list lives in its description so the phone
// can truncate a banner without losing any steps when the event is opened.
// No plan notes, prayer times, goals or other dates are inferred here.
function morningAgenda(steps) {
  check(Array.isArray(steps) && steps.length && steps.length<=10, "Review the dated morning agenda.");
  let prior=null;
  const lines=steps.map(step=>{
    const hasEnd=object(step) && Object.hasOwn(step,"end");
    shape(step,hasEnd?"time action end":"time action");
    const start=minutes(step.time);
    check(!prior || start>=prior, "Review overlapping agenda times.");
    prior=hasEnd ? minutes(step.end) : start+1;
    check(prior>start, "End each agenda step later on that date.");
    check(typeof step.action==="string" && step.action.trim() && step.action.length<=80 &&
      !/[<>\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(step.action),
      "Review the approved phone wording.");
    const time=step.time+(hasEnd ? "–"+step.end : "");
    return time+" "+step.action.trim();
  });
  const compact=lines.join(" · ");
  return {
    title:Array.from(compact).length<=200 ? compact : lines[0]+" · Open for all "+lines.length+" steps",
    agendaText:lines.join("\n")
  };
}

// One-time work reservations also run before the learner has a plan. Use
// stable local IDs for sessions that may move. Keep legacy keys and match
// previously verified unnamed sessions by start when the list is edited.
export function workSlots(work, zone, {showWork=false,workSaved={},prefix="work/"}={}) {
  check(Array.isArray(work) && work.length <= 90, "Choose at most 90 dated work sessions.");
  const used = new Set(), slots=[];
  const { instant } = clock(zone);
  const count=new Map();
  for (const block of work) {
    check(object(block),"List the date, start and end of each session.");
    if (!Object.hasOwn(block,"id")) count.set(block.date,(count.get(block.date)??0)+1);
  }
  for (const block of work) {
    const hasId=Object.hasOwn(block,"id"), hasTitle=Object.hasOwn(block,"title");
    shape(block, "date start end"+(hasId?" id":"")+(hasTitle?" title":""));
    const {date,start,end,id}=block;
    check(!hasId || (typeof id==="string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(id)),
      "Use short lowercase letters, numbers or hyphens for each session ID.");
    check(!hasTitle || showWork===true, "Confirm displaying the work titles with showWork:true.");
    check(!hasTitle || (typeof block.title==="string" && block.title.trim() && [...block.title].length<=64 &&
      !/[<>\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u.test(block.title)),
      "Use a short work title on one line, at most 64 characters.");
    const duration = minutes(end) - minutes(start);
    check(duration > 0, "Choose a block that finishes later on the same date.");
    check(instant(date, end) - instant(date, start) === duration * 60000,
      "Avoid crossing a clock change on " + date + ".");
    const base=prefix+date;
    let key=base;
    if (hasId) key+="/"+id;
    else {
      const timed=base+"/@"+start.replace(":","");
      const matches=k=>Date.parse(workSaved[k]?.spec?.start_time)===instant(date,start);
      if (!matches(base) && (count.get(date)>1 || matches(timed))) key=timed;
    }
    check(!used.has(key),"Use a different ID and time for each work session on "+date+".");
    used.add(key);
    const slot={key,title:hasTitle?block.title.trim():"Focus time",date,start,end,zone};
    check(!slots.some(other=>overlaps(other,slot)), "Work sessions overlap on "+date+". Choose separate times.");
    slots.push(slot);
  }
  return slots;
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
  const {eveningOverride, weeklyWork, dailyInput, agenda=false, ...base} = config;
  shape(base, "days morning evening dua followupMinutes personalized work");
  const { morning, evening, dua, followupMinutes, personalized, work } = base;
  check(Array.isArray(config.days) && config.days.length && new Set(config.days).size === config.days.length &&
    Array.from(config.days).every(d => allDays.includes(d)), "Choose unique weekdays. Sunday is 0.");
  check(typeof personalized === "boolean" && (!personalized || morning !== null),
    "Choose a timed morning before showing the action on the phone.");
  check(typeof agenda==="boolean" && (!agenda || (personalized && options.showAgenda===true)),
    "Confirm displaying the dated agenda on a personalized morning with showAgenda:true.");
  const checkDays = new Set();
  const overrides = asList(eveningOverride);
  for (const item of overrides) {
    shape(item, "day time");
    check(config.days.includes(item.day) && !checkDays.has(item.day), "Use one check-in time per scheduled day.");
    checkDays.add(item.day);
    minutes(item.time);
  }
  minutes(evening);
  if (morning !== null && dailyInput != null && !options.legacyOrder) {
    check(minutes(morning) < minutes(dailyInput),
      "The readiness check at " + morning + " must precede the daily action at " + dailyInput + ". Confirm which time belongs to each.");
  }
  for (const time of new Set(config.days.map(day=>overrides.find(item=>item.day===day)?.time ?? evening))) {
    if (morning !== null) check(minutes(morning) < minutes(time),
      "Choose a readiness check before the " + time + " evening check-in.");
    if (dailyInput != null) check(minutes(dailyInput) < minutes(time),
      "The daily action at " + dailyInput + " must precede the " + time + " check-in. Confirm which time belongs to each.");
  }
  check(asList(weeklyWork).length <= 14, "Choose at most fourteen weekly work slots.");
  for (const item of asList(weeklyWork)) {
    shape(item, "day start end");
    check(allDays.includes(item.day), "Choose a weekday for each work block.");
    minutes(item.start);
    minutes(item.end);
  }
  if (dua !== null) check([1,2].includes(asList(dua).length), "Choose one or two daily du’a reminders.");
  check(Number.isInteger(followupMinutes) && (followupMinutes === 0 || (followupMinutes >= 15 && followupMinutes <= 180)),
    "Use 0 for no follow-up or 15 to 180 minutes.");
  const quarter = Array.from({ length: 90 }, (_, i) => new Date(first + i * DAY).toISOString().slice(0, 10));
  const dates = quarter.filter(date => config.days.includes(new Date(date).getUTCDay()));
  const answered = date => Object.hasOwn(s.entries, date) || Object.hasOwn(s.reviews, date);
  const slots = new Map();
  const lead = options.defaultReminders?.[0]?.minutes ?? 0;
  const signals = new Set();
  function reserve(date, begin, end, key) {
    const duration = minutes(end) - minutes(begin);
    check(duration > 0, "Choose a block that finishes later on the same date.");
    check(instant(date, end) - instant(date, begin) === duration * 60000, "Avoid crossing a clock change on " + date + ".");
    if (lead && !key.startsWith("booking/")) {
      // Keep real work fixed. For a reminder the agreed time describes
      // the notification, so only the free calendar entry moves later.
      const workBlock=key.startsWith("work/") || weekly(key);
      const notice=minutes(begin)-(workBlock ? lead : 0);
      const eventEnd=minutes(end)+(workBlock ? 0 : lead);
      check(notice>=0 && eventEnd<1440, "This calendar default would cross midnight on "+date+". Agree a different time.");
      const eventStart=hhmm(notice+lead);
      const at=instant(date,eventStart);
      check(at-instant(date,hhmm(notice))===lead*60000 && instant(date,hhmm(eventEnd))-at===duration*60000,
        "The default notification crosses a clock change on "+date+". Choose another time.");
      const signal=date+" "+hhmm(notice);
      check(!signals.has(signal),"Two alerts would arrive at "+signal+". Agree a different time.");
      signals.add(signal);
    }
    const taken = slots.get(date) ?? [];
    const other = taken.find(slot => begin < slot.end && end > slot.begin);
    if (other) throw Error("Calendar times overlap on " + date + ". " + purpose(other.key) + " " +
      other.begin + "–" + other.end + " conflicts with " + purpose(key) + " " + begin + "–" + end +
      ". Ask which time to move.");
    taken.push({ begin, end, key });
    slots.set(date, taken);
  }
  // Protect early calendar bookings even on later follow-up dates. Only
  // explicitly matched bookings are converted to a routine by the caller.
  for (const hold of options.holds ?? []) reserve(hold.date,hold.start,hold.end,"booking/"+hold.date);
  const result = seriesDefinitions(config, options).map(slot => {
    const end = slot.end ?? hhmm(minutes(slot.start) + SLOT);
    const selected = quarter.filter(date => slot.days.includes(new Date(date).getUTCDay()));
    for (const date of selected) reserve(date, slot.start, end, slot.key);
    return { ...slot, date:selected[0], end, zone, until };
  });
  for (const slot of workSlots(work, zone, options)) {
    check(slot.date >= start && slot.date <= until, "Choose work inside the quarter.");
    reserve(slot.date, slot.start, slot.end, slot.key);
    result.push(slot);
  }
  if (followupMinutes) {
    const upcoming = dates.find(date => date > today);
    for (const date of dates) {
      const {time} = eveningSlot(config, date);
      check(minutes(time) + followupMinutes + SLOT < 1440,
        "The " + followupMinutes + "-minute follow-up after the " + time + " check-in on " + date +
        " would run into the next day. Agree a shorter delay, an earlier check-in or no follow-up.");
      const begin = hhmm(minutes(time) + followupMinutes);
      const end = hhmm(minutes(begin) + SLOT);
      // Check the whole pattern, but only propose single, cancellable follow-ups.
      reserve(date, begin, end, "followup");
      const checkin = instant(date, time);
      check(instant(date, begin) - checkin === followupMinutes * 60000, "The follow-up crosses a clock change on " + date + ".");
      if ((date === today || date === upcoming) && !answered(date) && checkin > now) {
        result.push({ key: "followup/" + date, title: "One quick check-in", date, start: begin, end, zone });
      }
    }
  }
  // Replace just the next agreed morning. A missing approved list leaves the
  // neutral series unchanged. Legacy action-only approval never shares a list.
  const date = s.next?.date;
  if (personalized && (!agenda || s.next?.agenda) && dates.includes(date) && !answered(date) && instant(date, morning) > now) {
    const details=agenda ? morningAgenda(s.next.agenda) :
      {title:short(s.next.action, 45) + " · " + short(s.next.time, 24)};
    result.push({ key: "focus/" + date, ...details, date, start: morning, end: result[0].end, zone });
  }
  return result;
}
