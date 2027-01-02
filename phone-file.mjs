// Local fallback for a phone calendar without a writable connector.
// Nothing here imports a file, delivers an alert or changes the coaching record.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readStatus } from "./record.mjs";
import { events, toUTC, weekly, checkIn, quiet, scheduleWarnings } from "./phone-events.mjs";

const dir = fileURLToPath(new URL("./private", import.meta.url));
const output = "phone-reminders.ics";
const minute = 60000;
const stat = file => lstatSync(join(dir, file), { throwIfNoEntry: false });
const stamp = ms => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z";
function check(ok, message) { if (!ok) throw Error(message); }

// Work titles are optional and require explicit agreement. Escape literal
// TEXT and fold at UTF-8 boundaries so a title cannot inject another field.
function textLine(field, value) {
  const escaped=value.replace(/[\\;,]/g, c=>"\\"+c);
  const lines=[];
  let line=field+":";
  for (const char of escaped) {
    if (Buffer.byteLength(line+char)>75) {
      lines.push(line);
      line=" ";
    }
    line+=char;
  }
  return [...lines,line].join("\r\n");
}
// A UTC event per slot keeps the chosen local time across offset changes.
function calendar(items, zone, issued) {
  const rows = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Build Both Worlds//Personal Reminders//EN"];
  for (const { key, title, start, end } of items) {
    const uid = createHash("sha256").update(JSON.stringify([import.meta.url, zone, key, start])).digest("hex").slice(0, 32);
    rows.push("BEGIN:VEVENT", "UID:" + uid + "@buildbothworlds.com", "DTSTAMP:" + stamp(issued),
      "DTSTART:" + stamp(start), "DTEND:" + stamp(end), "CLASS:PRIVATE",
      "TRANSP:" + (key.startsWith("work/") || weekly(key) ? "OPAQUE" : "TRANSPARENT"), textLine("SUMMARY",title),
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0S", textLine("DESCRIPTION",title), "END:VALARM", "END:VEVENT");
  }
  return [...rows, "END:VCALENDAR", ""].join("\r\n");
}
function testItem(start, zone) {
  check(typeof zone === "string" && /^[A-Za-z][A-Za-z0-9_+./-]*$/u.test(zone), "Use an IANA time zone.");
  const parts = new Intl.DateTimeFormat("en", { timeZone: zone, year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(start);
  const date = ["year","month","day"].map(type => parts.find(part => part.type === type).value).join("-");
  return { key:"test", title:"Reminder test", start, end:start + 5 * minute, date };
}
function dated(s, schedule, now, privateCue, showWork) {
  check(schedule?.personalized === false && schedule.followupMinutes === 0,
    "Use a neutral morning cue and no follow-ups for a static calendar file.");
  const items = [];
  const holds = s.bookings?.work ?? [];
  check(!holds.length || s.bookings.zone === s.plan.timeZone, "Check existing booking times before importing.");
  check(!s.bookings || !Object.values(s.bookings.saved).some(row => Date.parse(row.spec.start_time) > now &&
    !holds.some(block => toUTC(block.date,block.start,s.bookings.zone) === row.spec.start_time)),
    "Reconcile pending reservations before importing.");
  for (const slot of events(s, schedule, now, {privateCue,holds,showWork})) {
    for (let ms = Date.parse(slot.date); ms <= Date.parse(slot.until ?? slot.date); ms += 86400000) {
      const day = new Date(ms);
      if (slot.days && !slot.days.includes(day.getUTCDay())) continue;
      const date = day.toISOString().slice(0, 10);
      const answered = s.entries[date] || s.reviews[date];
      if (answered && !quiet(slot.key) && !weekly(slot.key) && !(checkIn(slot.key) && date === s.today && s.reviewDue)) continue;
      const start = Date.parse(toUTC(date, slot.start, slot.zone));
      if (start <= now) continue;
      items.push({ date, key:slot.key, title:slot.title, start, end:Date.parse(toUTC(date, slot.end, slot.zone)) });
    }
  }
  check(items.length, "No approved alerts remain in this quarter.");
  return items.sort((a,b) => a.start - b.start);
}
function run(command) {
  const test = command === "test";
  check(process.argv.length === 3 && (test || command === "export"), "Use test or export with JSON on stdin.");
  const raw = readFileSync(0, "utf8");
  check(Buffer.byteLength(raw) < 100000, "Use a short schedule.");
  const input = JSON.parse(raw);
  const fields = test ? ["revision","confirmed","zone"] : ["revision","confirmed","received","schedule","dua","privateCue","showWork"];
  check(input && Object.keys(input).every(key => fields.includes(key)), "Check the phone calendar fields.");
  const s = readStatus();
  check(!s.rehearsal,"Rehearsal only. Do not import or send alerts.");
  check(input.revision === s.revision && input.confirmed === true, "Ask for approval and use the latest revision.");
  check(!s.phone && !s.desktop?.testAt && !s.desktop?.enabled && !s.desktop?.cleanup && s.reminders.status === "off",
    "Check the existing test or reminder routine before adding another.");
  check((test && !s.plan) || (s.phase === "active" && s.day <= 90), "Use an active 90-day plan.");
  check(!stat(output), "A reminder file already exists. Check its import before doing anything else.");
  const zone = test ? input.zone : s.plan.timeZone;
  check(!s.plan || zone === s.plan.timeZone, "Match the time zone in the plan.");
  const now = Date.now();
  const when = Math.ceil(now / minute) * minute + 5 * minute;
  const name = test ? "phone-test-" + when + ".ics" : output;
  const files = stat(".") ? readdirSync(dir) : [];
  const latest = files.filter(f => /^phone-test-\d{13}\.ics$/u.test(f)).sort().at(-1);
  const prior = latest && Number(latest.slice("phone-test-".length, -4));
  check(!prior || prior <= now, "A phone test is already pending. Check that file and wait for its time.");
  let items;
  const issues=[];
  if (test) {
    items = [testItem(when, zone)];
    check(!s.plan || items[0].date <= s.checkpoints[90], "The test would fall after day 90.");
  } else {
    check(input.received === true && prior, "Run the phone test here and confirm the alert appeared before exporting.");
    // Check the original neutral file without keeping any secondary state.
    const expected = calendar([testItem(prior, zone)], zone, prior - 6 * minute);
    const info = stat(latest);
    check(info?.isFile() && info.nlink === 1 && info.size === Buffer.byteLength(expected) &&
      readFileSync(join(dir, latest), "utf8") === expected, "Use a verified test in this folder and time zone.");
    check(input.schedule?.dua === null || input.dua === true, "Confirm the daily reminder title and times.");
    check(!Object.hasOwn(input,"privateCue") || typeof input.privateCue === "boolean", "Check the reminder title preference.");
    items = dated(s, input.schedule, now, input.privateCue === true, input.showWork === true);
    issues.push(...scheduleWarnings(s,input.schedule));
    if (!input.schedule.days.includes(s.plan.reviewDay))
      issues.push("The agreed weekly review has no check-in in this file. Confirm a time before import.");
  }
  check(readStatus().revision === s.revision, "The plan changed. Read it before exporting.");
  mkdirSync(dir, { recursive:true, mode:0o700 });
  check(stat(".").isDirectory(), "Use a private directory in this folder.");
  writeFileSync(join(dir, name), calendar(items, zone, test ? when - 6 * minute : now), { flag:"wx", mode:0o600 });
  return { file:"private/" + name, alerts:items.length, firstDate:items[0].date, lastDate:items.at(-1).date,
    zone, imported:false, ...(test ? { startTime:new Date(when).toISOString() } : {issues}),
    reminder:test ? "Import once in a private calendar. Check the time and confirm the alert appears on your phone."
      : "Import once. Verify the first and last dates, times and phone alerts. Static reminders cannot react to reports or schedule changes." };
}
try { console.log(JSON.stringify(run(process.argv[2]))); }
catch (error) {
  const message = error.code === "EEXIST" ? "This file already exists. Verify it before retrying."
    : error.code ? "Could not access the private calendar file (" + error.code + ")."
    : error instanceof SyntaxError ? "Check the input and saved JSON." : error.message;
  console.error(JSON.stringify({ error:message }));
  process.exitCode = 1;
}
