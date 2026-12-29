// Run inside the installed OS. No dependencies, network, credentials or calendar access.
// All state is relative to this file, regardless of the shell's working directory.
import { lstatSync, realpathSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const folder = fileURLToPath(new URL("./private", import.meta.url));
const recordPath = join(folder, "record.json");
const lockPath = join(folder, ".saving");
const pendingPath = join(folder, ".pending");
const statuses = ["done", "partial", "blocked", "rest", "missed"];
const fields = {
  profile: "name notesAllowed? notes?",
  pause: "summary question",
  plan: "confirmed goal proof baseline start timeZone reviewDay day30 day60 week next job? signal? checkInTime?",
  next: "confirmed next",
  checkin: "date status evidence next? correction?",
  review: "date evidence decision week? next? target? reason? confirmed? correction?",
  reminders: "confirmed status details?",
};

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function object(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function validate(input, schema) {
  const allowed = schema.replaceAll("?", "").split(" ");
  check(object(input) && Object.keys(input).every(key => allowed.includes(key)), "Unknown field. Run node record.mjs help.");
  for (const field of schema.split(" ")) {
    if (!field.endsWith("?")) check(Object.hasOwn(input, field), "Missing " + field + ".");
  }
}
function text(value, max = 800) {
  check(typeof value === "string" && value.trim() && value.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value),
    "Use brief, non-empty plain text, at most " + max + " characters.");
  return value.trim();
}
function date(value) {
  check(typeof value === "string" && /^2\d{3}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value, "Use a real YYYY-MM-DD date.");
  return value;
}
function today(zone) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: text(zone, 80), year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type).value).join("-");
}
function add(start, offset) {
  return new Date(Date.parse(start) + offset * 86400000).toISOString().slice(0, 10);
}
function checkpoints(plan) {
  return { 30: add(plan.start, 29), 60: add(plan.start, 59), 90: add(plan.start, 89) };
}
function due(state, on) {
  if (!state.plan || on <= state.plan.start || state.reviews[on] || state.phase === "closed") return null;
  const last = Object.keys(state.reviews).sort().at(-1) || state.plan.start;
  const dates = checkpoints(state.plan);
  for (const n of [90, 60, 30]) {
    if (on >= dates[n] && last < dates[n]) return n;
  }
  const elapsed = (new Date(on).getUTCDay() + 7 - state.plan.reviewDay) % 7;
  return add(on, -elapsed) > last ? "weekly" : null;
}
function status(state) {
  if (!state.plan) return state;
  const on = today(state.plan.timeZone);
  const day = 1 + (Date.parse(on) - Date.parse(state.plan.start)) / 86400000;
  // A local deadline cannot tell us whether the external routine actually stopped.
  const needsStopCheck = state.reminders.status === "on" && (state.phase === "closed" || day > 90);
  return { ...state, today: on, day, checkpoints: checkpoints(state.plan), reviewDue: due(state, on),
    reminders: { ...state.reminders, needsStopCheck } };
}

function fresh() {
  return {
    version: 1, revision: 0, phase: "new", profile: { notesAllowed: false }, interview: null,
    plan: null, week: null, target: null, next: null, agreements: [], entries: {}, reviews: {},
    reminders: { status: "off" },
  };
}
function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}
function checkFolder() {
  const dir = stat(folder);
  check(!dir || dir.isDirectory(), "The private folder must be a real directory in this OS.");
  check(!stat(join(folder, "journal.md")), "A journal already exists. Run sh start.sh in this same folder before continuing.");
}
function read() {
  checkFolder();
  const file = stat(recordPath);
  if (!file) return fresh();
  check(file.isFile() && file.nlink === 1 && file.size <= 4_000_000, "Expected a private, regular record.json file.");
  const state = JSON.parse(readFileSync(recordPath, "utf8"));
  check(object(state) && state.version === 1 && Number.isSafeInteger(state.revision) && state.revision > 0
    && ["new","paused","active","closed"].includes(state.phase)
    && object(state.profile) && object(state.reminders) && Array.isArray(state.agreements)
    && object(state.entries) && object(state.reviews)
    && (["active","closed"].includes(state.phase) ? object(state.plan) : state.plan === null),
  "The record has an unexpected format. Preserve it and inspect the original.");
  return state;
}

function agree(s, action, earliest) {
  validate(action, "date action time small");
  const when = date(action.date);
  check(when >= earliest && when <= checkpoints(s.plan)[90] && !s.entries[when], "Choose an open action date within the quarter.");
  const next = { date: when, action: text(action.action), time: text(action.time, 120), small: text(action.small) };
  if (!isDeepStrictEqual(s.next, next)) s.agreements.push(next);
  s.next = next;
}

function savePlan(s, data) {
  check(!s.plan && data.confirmed === true, "A plan needs explicit agreement and cannot replace an existing plan.");
  check(Number.isInteger(data.reviewDay) && data.reviewDay >= 0 && data.reviewDay <= 6, "Choose a review day from Sunday (0) to Saturday (6).");
  const plan = { start: date(data.start), timeZone: text(data.timeZone, 80), reviewDay: data.reviewDay };
  today(plan.timeZone);
  for (const field of ["goal", "proof", "baseline", "day30", "day60", "week", "job", "signal", "checkInTime"]) {
    if (field in data) plan[field] = text(data[field], field === "job" ? 1600 : 800);
  }
  s.plan = plan;
  s.target = plan.proof;
  s.week = plan.week;
  s.phase = "active";
  s.interview = null;
  agree(s, data.next, plan.start);
}

// A correction changes evidence for one date. It must never reschedule the
// present, resize the goal or reopen a closed quarter.
function report(s, kind, data) {
  const reviewing = kind === "review";
  const records = reviewing ? s.reviews : s.entries;
  const when = date(data.date);
  const end = checkpoints(s.plan)[90];
  const now = today(s.plan.timeZone);
  check(when >= s.plan.start && when <= end && when <= now, "Report an elapsed day within this quarter.");
  const old = records[when];
  const facts = { evidence: text(data.evidence, 1200) };
  if (reviewing) facts.decision = text(data.decision);
  else {
    check(statuses.includes(data.status), "Choose done, partial, blocked, rest or missed.");
    facts.status = data.status;
  }
  if (old) {
    if (Object.entries(facts).every(([k,v]) => old[k] === v)
      && ["next","week","target","reason"].every(k => !(k in data) || isDeepStrictEqual(old[k], data[k]))) return;
    check(data.correction === true, "Already saved. Read the entry and confirm correction:true to amend it.");
    check(!["next","week","target","reason"].some(k => k in data), "Correct the evidence and answer only. Agree the next action separately.");
    const { corrections = [], ...previous } = old;
    records[when] = { ...previous, ...facts, corrections: [...corrections, previous] };
    return;
  }
  check(!data.correction && s.phase === "active", "There is no matching entry to correct, or the quarter has closed.");
  const item = { date: when, ...facts };
  if (reviewing) {
    item.kind = due(s, when);
    check(item.kind, "No review due for this date. Check status first.");
    item.priorWeek = s.week;
    if ("target" in data || "reason" in data) {
      check([30,60].includes(item.kind) && data.confirmed === true, "Resize only at day 30 or 60 with explicit agreement and a reason.");
      item.priorTarget = s.target;
      item.target = s.target = text(data.target);
      item.reason = text(data.reason);
    }
    if (item.kind === 90) {
      check(!data.next && !data.week, "End this quarter without adding another action.");
      s.next = null;
      s.phase = "closed";
    } else if ("week" in data) item.week = s.week = text(data.week);
  } else {
    item.agreed = [...s.agreements].reverse().find(action => action.date === when) ?? null;
    if (s.next?.date === when) s.next = null;
  }
  if ("next" in data) {
    check(when === now, "Save historical evidence without a next action. Use next for the current plan.");
    agree(s, data.next, reviewing ? when : add(when, 1));
    item.next = s.next;
  }
  records[when] = item;
}

function apply(s, kind, data) {
  check(Number.isSafeInteger(data.revision) && data.revision === s.revision, "Record changed. Read status before writing again.");
  if ("correction" in data) check(typeof data.correction === "boolean", "Use true or false for correction.");
  if (kind === "profile") {
    if ("notesAllowed" in data) check(typeof data.notesAllowed === "boolean", "Use true or false for notesAllowed.");
    s.profile.name = text(data.name, 80);
    if ("notesAllowed" in data) s.profile.notesAllowed = data.notesAllowed;
    if (!s.profile.notesAllowed) delete s.profile.notes;
    if ("notes" in data) {
      check(data.notesAllowed === true, "Practical notes require consent.");
      s.profile.notes = text(data.notes);
    }
  } else if (kind === "pause") {
    check(!s.plan, "The interview is complete. Use status to resume the plan.");
    s.interview = { summary: text(data.summary, 1600), question: text(data.question), savedAt: new Date().toISOString() };
    s.phase = "paused";
  } else if (kind === "plan") savePlan(s, data);
  else {
    check(s.plan, "Agree the plan before saving this change.");
    if (kind === "next") {
      check(data.confirmed === true && s.phase === "active", "The next action needs agreement in an active quarter.");
      const on = today(s.plan.timeZone);
      agree(s, data.next, on < s.plan.start ? s.plan.start : on);
    } else if (kind === "reminders") {
      check(!s.phone, "Manage phone reminders with calendar.mjs first.");
      check(!s.desktop?.enabled && !s.desktop?.cleanup, "Manage this folder’s desktop routine with accountability.mjs first.");
      check(data.confirmed === true && ["off","tested","on"].includes(data.status), "Confirm the actual reminder status.");
      if (data.status !== "off") {
        check(s.phase === "active" && today(s.plan.timeZone) <= checkpoints(s.plan)[90], "The quarter has ended.");
        check(data.status !== "on" || ["tested","on"].includes(s.reminders.status), "Confirm that the test alert reached the intended device first.");
      }
      s.reminders = { status: data.status };
      if ("details" in data) s.reminders.details = text(data.details);
    } else report(s, kind, data);
  }
}

function update(kind, input) {
  validate(input, "revision " + fields[kind]);
  return changeRecord(input.revision, state => apply(state, kind, input));
}

// The desktop timer and the coach serialize changes through the same lock.
// Never keep a reader waiting while making requests to the desktop.
export function readStatus() { return status(read()); }
export function changeRecord(revision, edit) {
  checkFolder();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  checkFolder();
  // Exclusive lock covers the read and the atomic replacement. Leave any
  // unexpected lock or pending file alone for its owner to inspect.
  writeFileSync(lockPath, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    const s = read();
    const previous = JSON.stringify(s);
    check(Number.isSafeInteger(revision) && revision === s.revision, "Record changed. Read status before writing again.");
    edit(s);
    if (JSON.stringify(s) === previous) return status(s);
    s.revision++;
    const serialized = JSON.stringify(s, null, 2) + "\n";
    check(Buffer.byteLength(serialized) <= 4_000_000, "This record is full. Preserve it before continuing.");
    writeFileSync(pendingPath, serialized, { flag: "wx", mode: 0o600 });
    renameSync(pendingPath, recordPath);
    const saved = read();
    check(isDeepStrictEqual(saved, s), "Save unconfirmed. Check status before retrying.");
    return status(saved);
  } finally { unlinkSync(lockPath); }
}

// Read-only handoff for a new session. Do not include transcripts, profile
// notes, closed-out history or the complete log in a routine greeting.
function brief() {
  const s = status(read());
  const last = list => list[Object.keys(list).sort().at(-1)];
  const entry = last(s.entries);
  const review = last(s.reviews);
  return {
    phase: s.phase, revision: s.revision, today: s.today, day: s.day,
    interview: s.interview, goal: s.plan?.goal, week: s.week, next: s.next,
    lastReport: entry && {date: entry.date, status: entry.status, evidence: entry.evidence},
    latestDecision: review && {date: review.date, decision: review.decision},
    reviewDue: s.reviewDue, reminders: s.reminders.status,
    needsStopCheck: s.reminders.needsStopCheck,
    phone: s.phone && (s.phone.stopping ? "verify removal" : s.phone.config ? "check calendar.mjs changes" : s.phone.received ? "test confirmed" : "check calendar.mjs status"),
  };
}
function run(command) {
  if (command === "brief") return brief();
  if (command === "status" || command === "resume") return status(read());
  if (["help","--help","-h"].includes(command)) return {
    read: "node record.mjs brief for session context, status or resume for the complete record",
    write: "node record.mjs COMMAND with one JSON object on stdin. Include the latest numeric revision. Optional fields end in ?. Read the result before reporting a save.",
    fields,
    next: { date: "YYYY-MM-DD", time: "local slot", action: "one agreed finish", small: "five-minute version" },
    rules: [
      "reviewDay is 0 Sunday through 6 Saturday. Use an IANA timeZone. Fields are text except reviewDay, revision, next and booleans.",
      "Set confirmed true only with agreement. With approval, notesAllowed true stores preferences. False removes them.",
      "For checkin use done, partial, blocked, rest or missed. On corrections send correction true and the original date without next.",
      "Use reviewDue once. Resize with target, reason and confirmed only at checkpoints 30 or 60. Day 90 closes. Late final reviews use the day 90 date.",
      "Use node calendar.mjs status for Google Calendar phone reminders. The reminders field also tracks external alerts. For this folder’s own timer use node accountability.mjs status and the reminders skill. Confirm tested before on. When reminders.needsStopCheck is true, verify the routine ended before saving off."
    ]
  };
  check(Object.hasOwn(fields, command), "Unknown command. Run node record.mjs help.");
  const raw = readFileSync(0, "utf8");
  check(Buffer.byteLength(raw) < 16000, "Use a brief update.");
  let input;
  try { input = JSON.parse(raw); } catch { throw new Error("Provide one valid JSON object on stdin."); }
  return update(command, input);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) try {
  check(process.argv.length <= 3, "Use one command and send the update via stdin.");
  console.log(JSON.stringify(run(process.argv[2] ?? "status")));
} catch (error) {
  // Do not print raw records, paths or malformed JSON fragments.
  const message = error.code ? "Could not access the local record (" + error.code + "). Check private/ for another writer or a pending save."
    : error instanceof SyntaxError ? "Invalid saved JSON. Preserve the file and check the original." : error.message;
  console.error(JSON.stringify({ error: message }));
  process.exitCode = 1;
}
