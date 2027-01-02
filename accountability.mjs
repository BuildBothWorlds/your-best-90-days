// Local desktop check-ins. No AI calls, accounts, network, or calendar writes.
// Only an approved 'enable' can register this folder with the desktop scheduler.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { changeRecord, readStatus } from "./record.mjs";
import { notify, scheduler } from "./desktop.mjs";

function check(ok, message) { if (!ok) throw Error(message); }
function fields(x, names) {
  check(x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).every(k => names.split(" ").includes(k)),
    "Unexpected fields. Check the reminders skill.");
}
function minutes(value) {
  check(typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value), "Use local HH:MM in 24-hour time.");
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(-2));
}
function wallTime(zone, instant) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: zone, hourCycle: "h23",
    year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit" }).formatToParts(instant);
  const part = key => parts.find(p => p.type === key).value;
  return part("year") + "-" + part("month") + "-" + part("day") + "T" + part("hour") + ":" + part("minute");
}
// Convert each dated local block separately. Reject missing and ambiguous local
// times at clock changes instead of silently booking the wrong hour.
function instant(zone, wall) {
  const target = Date.parse(wall + ":00Z");
  const offsets = [-1, 0, 1].map(n => {
    const probe = target + n * 86400000;
    return Date.parse(wallTime(zone, probe) + ":00Z") - probe;
  });
  const fits = [...new Set(offsets)].map(offset => target - offset).filter(ms => wallTime(zone, ms) === wall);
  check(fits.length === 1, "Pick an unambiguous local time away from a clock change.");
  return fits[0];
}
function active(s) {
  check(s.phase === "active" && s.day <= 90, "Agree a plan first. Reminders end after day 90 or on closing.");
}
const workKey = b => b.date + "/work/" + b.start;
const overlaps = (a,b) => a.date === b.date && a.start < b.end && b.start < a.end;
function claimedWork(d, b) {
  if (d?.receipts[workKey(b)]) return true;
  // Older timers recorded one request per date. Keep it claimed during
  // the original delivery window, without silencing a later session.
  const prior = d?.receipts[b.date + "/work"];
  if (!prior) return false;
  if (!Number.isFinite(prior.at) || !d.schedule) return true;
  const when = wallTime(d.schedule.timeZone, prior.at).slice(-5);
  return when >= b.start && when < b.end;
}
function blocks(s, list) {
  check(Array.isArray(list) && list.length >= 1 && list.length <= 90, "Use one to 90 dated work blocks.");
  const seen = [];
  for (const b of list) {
    fields(b, "date start end");
    check(typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) &&
      b.date >= s.today && b.date >= s.plan.start && b.date <= s.checkpoints[90] &&
      Number.isFinite(Date.parse(b.date)) && new Date(b.date).toISOString().slice(0,10) === b.date, "Choose dates inside this quarter.");
    check(minutes(b.start) < minutes(b.end), "The work block must finish later on the same day.");
    check(!seen.some(other => overlaps(b,other)), "Work blocks overlap on " + b.date + ".");
    seen.push(b);
    const begin = instant(s.plan.timeZone, b.date + "T" + b.start);
    const end = instant(s.plan.timeZone, b.date + "T" + b.end);
    check(begin > Date.now() && end > begin, "Choose an upcoming work block.");
    check(end-begin===(minutes(b.end)-minutes(b.start))*60000, "Avoid crossing a clock change.");
  }
  return list;
}
function calendar(s, list) {
  const stamp = ms => new Date(ms).toISOString().slice(0,19).replace(/[-:]/g, "") + "Z";
  const rows = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Build Both Worlds//Your Best 90 Days//EN"];
  for (const b of blocks(s, list)) {
    const id = createHash("sha256").update(import.meta.url + workKey(b)).digest("hex").slice(0,24);
    rows.push("BEGIN:VEVENT", "UID:" + id + "@buildbothworlds.com", "DTSTAMP:" + stamp(Date.now()),
      "DTSTART:" + stamp(instant(s.plan.timeZone, b.date + "T" + b.start)),
      "DTEND:" + stamp(instant(s.plan.timeZone, b.date + "T" + b.end)),
      "CLASS:PRIVATE", "SUMMARY:Focus time", "END:VEVENT");
  }
  const contents = [...rows, "END:VCALENDAR", ""].join("\r\n");
  const path = "private/focus-" + createHash("sha256").update(JSON.stringify([list,s.plan.timeZone])).digest("hex").slice(0,12) + ".ics";
  writeFileSync(fileURLToPath(new URL(path, import.meta.url)), contents, {flag:"wx", mode:0o600});
  return { file:path, blocks:list, timeZone:s.plan.timeZone, imported:false, alertsRequested:false };
}
function validateWork(s, work, time, days) {
  check(Array.isArray(work), "Work alerts need dated blocks.");
  if (work.length) for (const b of blocks(s, work)) {
    check(!claimedWork(s.desktop,b) && !s.entries[b.date] && !s.reviews[b.date], "An alert or report already covers that work session.");
    check(!days.includes(new Date(b.date).getUTCDay()) || minutes(b.end) <= minutes(time), "Check in after the work block.");
  }
}
function schedule(s, options) {
  fields(options, "time days followupMinutes work");
  const {time, days, followupMinutes = 0, work = []} = options;
  check(Array.isArray(days) && days.length && new Set(days).size === days.length &&
    days.every(d => Number.isInteger(d) && d >= 0 && d <= 6), "Choose unique check-in weekdays. Sunday is 0.");
  check(Number.isInteger(followupMinutes) && (followupMinutes === 0 || (followupMinutes >= 15 && followupMinutes <= 180)),
    "Use 0 for no follow-up, or allow between 15 and 180 minutes.");
  check(minutes(time) + followupMinutes + 15 <= 1440, "Leave a 15-minute delivery window before midnight.");
  validateWork(s, work, time, days);
  const dates = Array.from({length:90}, (_,i) => new Date(Date.parse(s.plan.start) + i * 86400000))
    .filter(date => days.includes(date.getUTCDay())).map(date => date.toISOString().slice(0,10))
    .filter(date => date > s.today || (date === s.today && time >= wallTime(s.plan.timeZone, Date.now()).slice(-5)));
  check(dates.length, "There are no upcoming check-ins before day 90.");
  return {time, days, followupMinutes, work, start:dates[0], last:dates.at(-1), end:s.checkpoints[90], timeZone:s.plan.timeZone};
}
function summary(s) {
  const d = s.desktop;
  const receipts = Object.values(d?.receipts ?? {}).sort((a,b) => a.at - b.at);
  const last = receipts.at(-1);
  const latestAnswer = [...Object.keys(s.entries), ...Object.keys(s.reviews)].sort().at(-1);
  const outstanding = receipts.filter(r => r.result === "requested" && r.kind === "followup").at(-1);
  return {revision:s.revision, owner:d?.enabled || d?.cleanup ? "desktop" : s.phone ? "calendar" : s.reminders.status === "off" ? "none" : "external",
    alerts:s.reminders.status, pendingTest:d?.testAt ? new Date(d.testAt).toISOString() : null,
    schedule:d?.enabled ? d.schedule : null, lastRequest:last ?? null,
    unanswered:s.phase === "active" && s.day <= 90 && outstanding && (!latestAnswer || latestAnswer < outstanding.date) ? outstanding.date : null,
    needsStopCheck:!!(s.reminders.needsStopCheck || d?.cleanup)};
}
function due(s) {
  const d = s.desktop;
  if (!d?.enabled || s.reminders.status !== "on" || s.phase !== "active" || s.day < 1 || s.day > 90) return;
  const date = s.today;
  if (s.entries[date] || s.reviews[date]) return;
  const a = d.schedule;
  check(a.timeZone === s.plan.timeZone && a.end === s.checkpoints[90], "Check the approved schedule.");
  const now = minutes(wallTime(a.timeZone, Date.now()).slice(-5));
  const block = a.work.find(b => b.date === date && now >= minutes(b.start) &&
    now < Math.min(minutes(b.start) + 15, minutes(b.end)) && !claimedWork(d,b));
  if (block) return {kind:"work", key:workKey(block)};
  if (date < a.start || date > a.last || !a.days.includes(new Date(date).getUTCDay())) return;
  const elapsed = now - minutes(a.time);
  const initial = d.receipts[date + "/checkin"];
  if (!initial && elapsed >= 0 && elapsed < 10) return {kind:s.reviewDue ? "review" : "checkin",key:date+"/checkin"};
  if (initial?.result === "requested" && a.followupMinutes && !d.receipts[date + "/followup"] &&
    elapsed >= a.followupMinutes && elapsed < a.followupMinutes + 15 &&
    Date.now() >= initial.at + a.followupMinutes * 60000) return {kind:"followup",key:date+"/followup"};
}
async function tick(s) {
  const alert = due(s);
  if (!alert) return {requested:false};
  const {kind,key} = alert;
  // Claim before delivery. A racing writer fails the revision check. Never
  // repeat an uncertain request or follow up after a failed first alert.
  const claimed = changeRecord(s.revision, state => {
    state.desktop.receipts[key] = { date:s.today, kind, at:Date.now(), result:"pending" };
  });
  const current = readStatus();
  if (current.revision !== claimed.revision || current.today !== s.today) return {requested:false};
  let result = "failed";
  try {
    await notify(kind);
    result = "requested";
    return {requested:true, kind};
  } finally {
    // A check-in may have arrived while the OS was accepting the notification.
    const fresh = readStatus();
    if (fresh.desktop?.receipts?.[key]?.result === "pending") changeRecord(fresh.revision, state => {
      state.desktop.receipts[key].result = result;
    });
  }
}
function consent(s, input, allowed = "") {
  fields(input, "revision confirmed " + allowed);
  check(input.revision === s.revision && input.confirmed === true, "Obtain approval and use the latest revision.");
}
async function run(command) {
  const s = readStatus();
  if (s.rehearsal && command === "status") return {...summary(s), rehearsal:true};
  check(!s.rehearsal,"Rehearsal only. No alerts or calendar writes.");
  const d = s.desktop;
  if (command === "status") return { ...summary(s), ...(d?.enabled || d?.cleanup ? {registration:await scheduler("status")} : {}) };
  if (command === "tick") return tick(s);
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (command === "stop") {
    consent(s, input);
    check(d?.enabled || d?.cleanup || d?.testAt, "No desktop setup in this record. Check external reminders separately.");
    const paused = changeRecord(s.revision, state => {
      delete state.desktop.testAt;
      if (d.enabled) {
        state.desktop.enabled = false;
        state.desktop.cleanup = true;
      }
    });
    if (!paused.desktop.cleanup) return summary(paused);
    const registration = await scheduler("remove");
    check(!registration.installed && !registration.running, "Desktop paused. Registration removal is unverified.");
    return {...summary(changeRecord(paused.revision, state => {
      delete state.desktop.cleanup;
      state.reminders = {status:"off"};
    })), registration};
  }
  active(s);
  if (command === "preview") {
    fields(input, "schedule");
    return { revision:s.revision, proposed:schedule(s, input.schedule), changed:false };
  }
  if (command === "calendar") {
    consent(s, input, "blocks");
    return calendar(s, input.blocks);
  }
  if (command === "move") {
    consent(s, input, "date start replacement");
    const upcoming = b => b.date > s.today || (b.date === s.today && b.start > wallTime(s.plan.timeZone, Date.now()).slice(-5));
    const matches=d?.enabled && d.schedule.work.filter(b=>b.date===input.date && upcoming(b) &&
      (input.start===undefined || input.start===b.start));
    check(matches?.length, "Choose a future work alert.");
    check(matches.length===1, "Include the original start time to select one work alert.");
    const remaining = d.schedule.work.filter(b => b !== matches[0] && upcoming(b));
    if (input.replacement !== null) remaining.push(input.replacement);
    validateWork(s, remaining, d.schedule.time, d.schedule.days);
    if (input.replacement) check(!d.schedule.work.some(b=>b!==matches[0] && overlaps(input.replacement,b)),
      "The replacement overlaps another work session.");
    return summary(changeRecord(s.revision, state => { state.desktop.schedule.work = remaining; }));
  }
  check(!s.phone && !d?.enabled && !d?.cleanup && s.reminders.status === "off", "Check the existing reminder owner before making a second routine.");
  if (command === "test") {
    consent(s, input);
    check(!d?.testAt, "An alert test is already pending. Confirm receipt or cancel it with stop.");
    await notify("test");
    return summary(changeRecord(s.revision, state => {
      state.desktop = {enabled:false, testAt:Date.now(), receipts:d?.receipts ?? {}};
    }));
  }
  check(command === "enable", "Use status, preview, calendar, test, enable, move, tick or stop.");
  consent(s, input, "received background followup schedule");
  check(d?.testAt && input.received === true && input.background === true, "Confirm test delivery and approve the background schedule first.");
  const next = schedule(s, input.schedule);
  check(!next.followupMinutes || input.followup === true, "Confirm the single unanswered check-in follow-up separately.");
  check(!(await scheduler("status")).installed, "An existing desktop registration needs attention first.");
  // A partial registration must be recoverable, but can never deliver an alert.
  const pending = changeRecord(s.revision, state => {
    state.desktop = {enabled:false, cleanup:true, schedule:next, receipts:d.receipts};
    state.reminders = {status:"tested", details:"Desktop test received. Background registration unverified."};
  });
  const registration = await scheduler("install");
  check(registration.installed && registration.running, "Registration unverified. Run status and stop before retrying.");
  return {...summary(changeRecord(pending.revision, state => {
    delete state.desktop.cleanup;
    state.desktop.enabled = true;
    state.reminders = {status:"on", details:"Desktop · " + next.time + " " + next.timeZone + " through " + next.last};
  })), registration};
}
try {
  check(process.argv.length <= 3, "Send one command with optional JSON on stdin.");
  console.log(JSON.stringify(await run(process.argv[2] ?? "status")));
} catch (error) {
  const message = error.code === "EEXIST" ? "A save or export already exists. Verify it before retrying."
    : error.code ? "Could not access this folder (" + error.code + ")." : error instanceof SyntaxError ? "Check input and saved JSON." : error.message;
  console.error(JSON.stringify({error:message}));
  process.exitCode = 1;
}
