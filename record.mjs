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
  plan: "confirmed goal proof baseline start timeZone reviewDay day30 day60 week next job? signal? checkInTime? setup?",
  handoff: "confirmed setup",
  next: "confirmed next",
  checkin: "date status evidence next? correction?",
  review: "date evidence decision week? next? target? reason? confirmed? correction?",
  reminders: "confirmed status details?",
};

// A decision is distinct from consent to carry it out, a Calendar receipt and
// actual phone delivery. Only the scheduler may write those receipts.
const summaries = ["why","capacity","who","pivot","backup","recovery","accountability","morning","job","signal","checkInTime"];
const preferences = ["calendar","phone","followup","dua"];
const responses = ["pending","declined","deferred","requested"];
const essentials = [1,2,3,4,5,9,12,13];
const setupSchema = [...summaries,...preferences,"taught"].map(k=>k+"?").join(" ");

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
  if (stat(join(folder, ".rehearsal"))) state = { ...state, rehearsal:true };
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

function saveSetup(s, data) {
  check(data.confirmed === true && s.phase !== "closed", "Confirm the learner’s choices before saving the handoff.");
  const input = data.setup;
  validate(input, setupSchema);
  check(Object.keys(input).length, "Include at least one setup decision.");
  const setup = s.setup ??= {};
  for (const [key,value] of Object.entries(input)) {
    if (key === "taught") {
      check(Array.isArray(value) && value.every(n=>Number.isInteger(n) && n>=1 && n<=16),
        "Use lesson numbers actually explained to this learner.");
      setup.taught = [...new Set([...(setup.taught ?? []), ...value])].sort((a,b)=>a-b);
    } else if (summaries.includes(key)) {
      setup[key] = text(value, 400);
    } else if (key === "followup" && Number.isInteger(value)) {
      check(value>=15 && value<=180, "Choose a grace period of 15 to 180 minutes or defer or decline.");
      setup.followup = value;
    } else if (key === "dua" && Array.isArray(value)) {
      check([1,2].includes(value.length) && new Set(value).size === value.length &&
        value.every(v=>typeof v==="string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)),
        "Save only one or two agreed reminder times in HH:MM, or the reminder decision.");
      setup.dua = [...value].sort();
    } else {
      check(responses.includes(value), "Use pending, requested, declined or deferred. Verify actual bookings and alerts separately.");
      setup[key] = value;
    }
  }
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
  if ("setup" in data) saveSetup(s, data);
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
  else if (kind === "handoff") saveSetup(s, data);
  else {
    check(s.plan, "Agree the plan before saving this change.");
    if (kind === "next") {
      check(data.confirmed === true && s.phase === "active", "The next action needs agreement in an active quarter.");
      const on = today(s.plan.timeZone);
      agree(s, data.next, on < s.plan.start ? s.plan.start : on);
    } else if (kind === "reminders") {
      check(!stat(join(folder,".rehearsal")), "Rehearsal only. Do not activate external reminders.");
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

// Never infer setup from a saved plan or phone permission from a booking.
// Old folders with no Calendar module can keep coaching offline.
async function calendarEvidence(s) {
  if (!s.bookings && !s.phone) return {stage:"off"};
  try {
    const {describe} = await import("./calendar.mjs");
    return describe(s);
  } catch {
    return {stage:"check-needed"};
  }
}
const questions = {
  goal:"What one change would make an ordinary week different by day 90?",
  calendar:"May I reserve your next agreed work session on your calendar without phone alerts?",
  phone:"May I send one private test alert to your phone while we keep planning?",
  why:"Why would this change matter in your daily life?",
  capacity:"How much time can you protect after your obligations, and what can you leave out?",
  backup:"If that session falls through, when is the next real opening?",
  morning:"When would it help to see the step you chose the night before?",
  dua:"Would you like one or two daily reminders titled “Seek Allah’s Aid” to make du’a for this goal?",
  checkInTime:"When can you give an honest evening update, including on unusual days?",
  followup:"Would you like one extra reminder if you haven’t checked in by an agreed time?",
  accountability:"How would you like me to respond when you get stuck?",
  recovery:"What small part could you still do on a hard day, and when would you return?",
  who:"Who could help with the part you are unsure about?",
  job:"Which decisions stay with you or your specialist while I coordinate the week?",
  signal:"What should change first and when would it be fair to check?",
  pivot:"If you do the work and that sign never comes, what will you change and test again?",
  proof:"What would count as proof that you have reached the goal?",
  baseline:"What can you do today under the same conditions?",
  milestones:"What would need to be true by days 60 and 30?",
  week:"What result can you show by the end of this week?",
  first:"What is the first physical action, and when will you do it?",
  review:"When will we compare this week’s promises with what happened?",
};
function preference(value) {
  return responses.includes(value) ? value : value ? "requested" : "pending";
}
async function readiness(s) {
  const setup = s.setup ?? {};
  const p = s.plan ?? {};
  const evidence = await calendarEvidence(s);
  const phone = evidence.stage;
  const verified = phone === "verified" && s.phone?.received === true && s.reminders.status === "on";
  const config = verified ? s.phone.config : undefined;
  const workKey = key => key.startsWith("work/") || key.startsWith("weeklyWork");
  const outstanding = evidence.bookings?.stage==="sync-needed" || evidence.pending?.some(workKey);
  const workReceipt = !s.phone?.stopping && Object.entries(s.phone?.saved ?? {}).some(([key,item])=>
    workKey(key) && (item.spec?.recurrence || Date.parse(item.spec?.start_time)>Date.now()));
  const mismatch = s.plan && s.bookings && (s.bookings.zone!==s.plan.timeZone ||
    s.bookings.work.some(b=>b.date<s.plan.start || b.date>s.checkpoints[90]));
  const booking = mismatch ? "check-needed" : outstanding ? "sync-needed" : workReceipt && phone!=="check-needed" && phone!=="verify-stop" ?
    "verified" : evidence.bookings?.stage ?? "off";
  const checks = {};
  for (const [key, value] of Object.entries({
    goal:p.goal, proof:p.proof, baseline:p.baseline, milestones:p.day30 && p.day60, week:p.week,
    review:Number.isInteger(p.reviewDay), first:s.agreements[0],
  })) checks[key] = value ? "agreed" : "pending";
  for (const key of summaries) {
    const value = setup[key] ?? p[key];
    checks[key] = responses.includes(value) ? value : value ? "agreed" : "pending";
  }
  const missingLessons = essentials.filter(n=>!setup.taught?.includes(n));
  checks.method = missingLessons.length ? "pending" : "taught";
  for (const key of preferences) checks[key] = preference(setup[key]);
  if (booking === "verified") checks.calendar = "verified";
  if (["sync-needed","check-needed"].includes(booking) || (s.bookings && phone === "check-needed")) checks.calendar = "pending";
  if (verified) checks.phone = "verified";
  else if (phone !== "off" && !(phone === "check-needed" && !s.phone)) checks.phone = "pending";
  const times = config?.dua ? [config.dua].flat().sort() : [];
  if (times.length) {
    const allDays = evidence.dailyDua || config.days.length===7;
    const allCues = s.phone.saved.dua && (times.length===1 || s.phone.saved.dua2);
    const matches = !Array.isArray(setup.dua) || isDeepStrictEqual(setup.dua,times);
    checks.dua = allDays && allCues && matches ? "verified" : "pending";
  }
  if (config?.followupMinutes) checks.followup = Number.isInteger(setup.followup) &&
    setup.followup !== config.followupMinutes ? "pending" : "configured";
  // A change in preference never turns off or authorizes an existing service.
  for (const key of preferences) {
    if (["declined","deferred"].includes(setup[key]) &&
        ["configured","verified"].includes(checks[key])) checks[key] = "pending";
  }
  const keys = (...states)=>Object.keys(checks).filter(k=>states.includes(checks[k]));
  const pending = keys("pending","requested");
  const deferred = keys("deferred");
  const declined = keys("declined");
  const open = s.phase === "active" && s.day <= 90;
  const ready = open && !pending.length && !deferred.length;
  let next = null;
  if (s.phase==="closed") next = "Verify that future alerts have ended.";
  else if (s.plan && !open) next = "Close the quarter and verify that future alerts have ended.";
  else if (mismatch || (s.plan && s.phone && s.phone.zone!==p.timeZone))
    next = "Reconcile the calendar dates and time zone with the approved quarter before activating alerts.";
  else if (phone === "check-needed" || booking === "sync-needed" || ["sync-needed","verify-stop"].includes(phone))
    next = "Check pending Calendar changes against real events before retrying.";
  else if (preferences.some(k=>checks[k]==="pending" && ["declined","deferred"].includes(setup[k])))
    next = "Check the existing calendar routine against the changed preference before adjusting anything.";
  else if (phone === "awaiting-receipt" && Date.parse(s.phone.test.start_time) <= Date.now())
    next = "Did the test notification itself reach your phone?";
  else if (phone === "test-expired") next = "The test time passed. Check for a previous write before offering another test.";
  else if (!s.plan) next = s.interview?.question ?? questions.goal;
  else if (!s.phone && s.reminders.status!=="off" && pending.some(k=>preferences.includes(k)))
    next = "Check the existing reminder owner and verified delivery before proposing any additional alerts.";
  else {
    const key = Object.keys(questions).find(k=>pending.includes(k) && !(k==="phone" && phone!=="off"));
    if (key && preferences.includes(key) && checks[key]==="requested")
      next = "Confirm the agreed "+key+" settings, then apply and verify only the approved changes.";
    else if (key) next = questions[key];
    else if (missingLessons.length) next = "Explain lesson "+missingLessons[0]+" briefly through the learner’s current decision.";
    else if (phone === "phone-tested") next = "May I apply the agreed routine to the tested calendar?";
    else if (pending.length) next = "Keep coaching while waiting for a verified phone test.";
  }
  if (s.rehearsal && s.plan && pending.some(k=>preferences.includes(k)))
    next = "Rehearsal only. Preview the choices and explain how approval would work. No live calendar or alerts.";
  return {revision:s.revision,rehearsal:s.rehearsal,planSaved:!!s.plan,ready:ready && !s.rehearsal,checks,pending,deferred,declined,missingLessons,
    booking,phone,phoneReceived:!!s.phone?.received,
    next,source:"Local evidence only. Check live events before confirming current bookings or alerts."};
}

// Count the most recent version of each report once. A review alone says
// nothing about today's work. Ignore tomorrow, unscheduled days and silence
// when measuring how many reported commitments were kept.
function execution(entries) {
  const measured = entries.filter(e=>e.status!=="rest").length;
  const done = entries.filter(e=>e.status==="done").length;
  return {done,measured,completionPercent:measured ? Math.round(100*done/measured) : null};
}
export function progress(s) {
  const counts = Object.fromEntries(statuses.map(k=>[k,0]));
  const entries = Object.values(s.entries).sort((a,b)=>a.date.localeCompare(b.date));
  let lastReturn = null, unresolved = null, latest = null;
  for (const item of entries) {
    counts[item.status]++;
    if (["blocked","missed"].includes(item.status)) unresolved ??= item.date;
    if (["done","partial"].includes(item.status)) {
      latest = item.date;
      if (unresolved) {
        lastReturn = {from:unresolved,on:item.date,days:(Date.parse(item.date)-Date.parse(unresolved))/86400000};
        unresolved = null;
      }
    }
  }
  const through = s.plan && (s.today > s.checkpoints[90] ? s.checkpoints[90] : s.today);
  const unknown = [];
  if (s.plan) {
    for (let day=s.plan.start; day<=through && (day<s.today || s.phase==="closed"); day=add(day,1)) {
      if (!s.entries[day]) unknown.push(day);
    }
  }
  const reports = entries.length;
  const commitments = execution(entries.filter(e=>e.agreed));
  const lastSeven = entries.filter(e=>e.date>=add(through,-6));
  const previousSeven = entries.filter(e=>e.date>=add(through,-13) && e.date<add(through,-6));
  const recentObstacles = lastSeven.filter(e=>["missed","partial","blocked"].includes(e.status)).length;
  let focus = "Agree the first dated step.";
  if (s.phase==="closed") focus = "Reflect on the result and verify that reminders ended.";
  else if (s.reviewDue===90) focus = "Review the evidence, including any unreported work, and close the quarter.";
  else if (recentObstacles>=2) focus = "Find the recurring obstacle. Try a different slot, help or a smaller input before lowering the goal.";
  else if (unresolved) focus = "Find the obstacle and book one return step without catch-up debt.";
  else if (s.next?.date < s.today) focus = "Ask what happened offline before moving the step.";
  else if (s.reviewDue) focus = "Compare the agreed sign with the results. After a fair test, change one thing and set a retest date.";
  else if (s.next) focus = "Use the agreed step and check that the time still works.";
  else if (s.plan) focus = "Agree the next step and protect a real time for it.";
  return {revision:s.revision,through,counts,reports,...execution(entries),commitments,
    lastSeven:execution(lastSeven),previousSeven:execution(previousSeven),
    unreportedDays:unknown.length,recentUnreported:unknown.slice(-7),recentObstacles,latest,lastReturn,unresolved,focus,
    basis:"Reported work only. Rest is excluded. Commitments count reports with a dated agreement. Unreported dates may be days off. A return is the next recorded partial or done after a block or miss."};
}

// Read-only handoff for a new session. Do not include transcripts, profile
// notes, closed-out history or the complete log in a routine greeting.
async function brief() {
  const s = status(read());
  const last = list => list[Object.keys(list).sort().at(-1)];
  const entry = last(s.entries);
  const review = last(s.reviews);
  const setup = s.setup || s.plan || s.bookings || s.phone ? await readiness(s) : undefined;
  return {
    phase: s.phase, revision: s.revision, today: s.today, day: s.day, rehearsal:s.rehearsal,
    interview: s.interview, goal: s.plan?.goal, week: s.week, next: s.next,
    lastReport: entry && {date: entry.date, status: entry.status, evidence: entry.evidence},
    latestDecision: review && {date: review.date, decision: review.decision},
    reviewDue: s.reviewDue, reminders: s.reminders.status,
    readiness: setup && {ready:setup.ready,pending:setup.pending,deferred:setup.deferred,missingLessons:setup.missingLessons,
      booking:setup.booking,phone:setup.phone,next:setup.next},
    focus: s.plan ? progress(s).focus : undefined,
    needsStopCheck: s.reminders.needsStopCheck,
    phone: s.phone && (s.phone.stopping ? "verify removal" : s.phone.config ? "check calendar.mjs changes" : s.phone.received ? "test confirmed" : "check calendar.mjs status"),
  };
}
function run(command) {
  if (command === "brief") return brief();
  if (command === "readiness") return readiness(readStatus());
  if (command === "progress") return progress(readStatus());
  if (command === "status" || command === "resume") return status(read());
  if (["help","--help","-h"].includes(command)) return {
    read: "node record.mjs brief for session context, readiness for setup gaps, progress for reported execution, status or resume for the complete record",
    write: "node record.mjs COMMAND with one JSON object on stdin. Include the latest numeric revision. Optional fields end in ?. Read the result before reporting a save.",
    fields,
    setup: { summaries, decisions:preferences, responses, lessons:essentials,
      guidance:"Use setup with plan or handoff. Save short practical summaries only. Include taught as a list of lesson numbers actually explained. Followup can be 15 to 180 minutes and dua can be one or two chosen HH:MM times in an array. No worship details. Choices never book or activate anything." },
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

async function main() {
  check(process.argv.length <= 3, "Use one command and send the update via stdin.");
  console.log(JSON.stringify(await run(process.argv[2] ?? "status")));
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch(error=>{
  // Do not print raw records, paths or malformed JSON fragments.
  const message = error.code ? "Could not access the local record (" + error.code + "). Check private/ for another writer or a pending save."
    : error instanceof SyntaxError ? "Invalid saved JSON. Preserve the file and check the original." : error.message;
  console.error(JSON.stringify({ error: message }));
  process.exitCode = 1;
});
