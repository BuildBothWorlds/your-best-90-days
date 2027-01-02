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
  pause: "summary question confirmed? setup? stage?",
  plan: "confirmed goal proof baseline start timeZone reviewDay day30 day60 week next job? signal? checkInTime? setup?",
  handoff: "confirmed setup resume?",
  next: "confirmed next",
  checkin: "date status evidence next? correction? cause? work? complete?",
  review: "date evidence decision week? next? target? reason? confirmed? correction? trial?",
  reminders: "confirmed status details?",
};

// A decision is distinct from consent to carry it out, a Calendar receipt and
// actual phone delivery. Only the scheduler may write those receipts.
const summaries = ["why","capacity","who","pivot","backup","recovery","accountability","morning","job","signal","checkInTime"];
const preferences = ["calendar","phone","followup","dua"];
const responses = ["pending","declined","deferred","requested"];
const essentials = [1,2,3,4,5,9,12,13];
const phases = ["foundation","discovery","clarity","strategy","execution","accountability","activation"];
const routes = ["execution","clarity","mixed"];
const styles = ["gentle","direct","balanced"];
const ambition = ["offered","kept","raised","settled","skipped"];
const draftKeys = ["goal","proof","baseline","milestones","week","first","review"];
const dayKinds = ["work","input","checkin","prep","review","cue","other"];
const optionalNotes = ["friction","firstMove","fairTest","stop"];
const causes = ["avoidance","time","dependency","energy","skill","duty","other"];
const workKinds = ["action","preparation","none"];
const results = ["waiting","improving","stalled","ahead","complete"];
const setupSchema = [...summaries,...preferences,...optionalNotes,"taught","route","style","ambition","draft","firstDay"]
  .map(k=>k+"?").join(" ");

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
// An ordinary weekly review neither cancels a promised retest nor supplies
// evidence for it. Only a later trial replaces the earlier decision.
function trialDue(state,on) {
  const last=Object.keys(state.reviews).filter(d=>d<=on && state.reviews[d].trial).sort().at(-1);
  if (!last) return false;
  const trial=state.reviews[last].trial;
  const revisit=trial.retestOn ?? trial.judgeOn;
  return trial.result!=="complete" && revisit>last && revisit<=on &&
    !Object.values(state.entries).some(e=>e.date<=on && e.complete);
}
function due(state, on) {
  if (!state.plan || on <= state.plan.start || state.reviews[on] || state.phase === "closed") return null;
  const last = Object.keys(state.reviews).sort().at(-1) || state.plan.start;
  const dates = checkpoints(state.plan);
  for (const n of [90, 60, 30]) {
    if (on >= dates[n] && last < dates[n]) return n;
  }
  const elapsed = (new Date(on).getUTCDay() + 7 - state.plan.reviewDay) % 7;
  if (add(on, -elapsed) > last) return "weekly";
  return trialDue(state,on) ? "trial" : null;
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

function datedAction(action) {
  validate(action, "date action time small finish? agenda?");
  const when = date(action.date);
  const next = { date: when, action: text(action.action), time: text(action.time, 120), small: text(action.small) };
  if ("finish" in action) next.finish = text(action.finish, 400);
  // Public-facing wording is supplied separately. Never copy the private plan
  // or first-day coaching notes into the next morning's notification.
  if ("agenda" in action) next.agenda = timedSteps(action.agenda, true);
  return next;
}

function agree(s, action, earliest) {
  const next = datedAction(action);
  const when = next.date;
  check(when >= earliest && when <= checkpoints(s.plan)[90] && !s.entries[when], "Choose an open action date within the quarter.");
  if (!isDeepStrictEqual(s.next, next)) s.agreements.push(next);
  s.next = next;
}

function timedSteps(rows, forPhone=false) {
  check(Array.isArray(rows) && rows.length>=1 && rows.length<=10, "Use one to ten agreed steps.");
  const hhmm = t => typeof t==="string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const steps = rows.map(row=>{
    validate(row,forPhone ? "time action end?" : "time action end? kind");
    check(hhmm(row.time),"Use local HH:MM times.");
    const step={time:row.time,action:text(row.action,forPhone?80:400)};
    if ("end" in row) {
      check(hhmm(row.end) && row.end>row.time, "End each step later on the same date.");
      step.end=row.end;
    }
    if (forPhone) {
      check(!/[<>\p{Cc}\u2028-\u202e\u2066-\u2069]/iu.test(row.action),
        "Use an agreed, single-line phone label without markup.");
    } else {
      check(dayKinds.includes(row.kind), "Check the type of first-day step.");
      step.kind=row.kind;
    }
    return step;
  }).sort((a,b)=>a.time.localeCompare(b.time));
  for(let i=1;i<steps.length;i++) {
    const prior=steps[i-1];
    check(steps[i].time>prior.time && (!prior.end || prior.end<=steps[i].time),
      "Resolve overlapping times. Combine the check-in and review when they coincide.");
  }
  return steps;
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
    } else if (key==="draft") {
      check(!s.plan,"Keep draft decisions only before the plan is agreed.");
      validate(value,draftKeys.map(k=>k+"?").join(" "));
      check(Object.keys(value).length,"Save only draft decisions already made.");
      const draft=setup.draft ??= {};
      for(const [field,detail] of Object.entries(value)) draft[field]=text(detail,400);
    } else if (key==="route" || key==="style" || key==="ambition") {
      const choices = key==="route" ? routes : key==="style" ? styles : ambition;
      check(choices.includes(value), "Choose an accepted "+key+" value.");
      setup[key]=value;
    } else if (key==="firstDay") {
      setup.firstDay=timedSteps(value);
    } else if (summaries.includes(key) || optionalNotes.includes(key)) {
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
  // A partial interview can never overrule the final agreed plan.
  if (s.setup?.draft) delete s.setup.draft;
  agree(s, data.next, plan.start);
  if ("setup" in data) saveSetup(s, data);
}

function trialFacts(input, start, end, when) {
  validate(input, "attempts minimum judgeOn result retestOn?");
  const {attempts,minimum,result}=input;
  check(Number.isSafeInteger(attempts) && attempts>=0 && Number.isSafeInteger(minimum) && minimum>0,
    "Count real attempts and give the agreed positive minimum for a fair test.");
  check(results.includes(result), "Check the observed result.");
  check(attempts>0 || !["complete","ahead","improving"].includes(result), "Record the evidence of a real attempt first.");
  const judgeOn=date(input.judgeOn);
  check(judgeOn>=start && judgeOn<=end, "Use an assessment date inside the quarter.");
  const trial={attempts,minimum,judgeOn,result};
  if ("retestOn" in input) {
    const retestOn=date(input.retestOn);
    check(retestOn>when && retestOn<=end, "Choose a later retest during this quarter.");
    trial.retestOn=retestOn;
  }
  return trial;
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
  if (reviewing) {
    facts.decision = text(data.decision);
    if ("trial" in data) facts.trial=trialFacts(data.trial,s.plan.start,end,when);
  } else {
    check(statuses.includes(data.status), "Choose done, partial, blocked, rest or missed.");
    facts.status = data.status;
    if ("work" in data) {
      check(workKinds.includes(data.work), "Distinguish the real action, preparation or no attempt.");
      check(data.status!=="done" || data.work==="action", "Preparation alone cannot count as the agreed action.");
      check(!["missed","rest"].includes(data.status) || data.work!=="action", "Check the status of the actual attempt.");
      facts.work=data.work;
    }
    if ("cause" in data) {
      check(causes.includes(data.cause) && ["partial","missed","blocked"].includes(data.status),
        "Use a confirmed obstacle only for a partial, blocked or missed commitment.");
      facts.cause=data.cause;
    }
    if ("complete" in data) {
      check(typeof data.complete==="boolean" && (data.complete===false || data.status==="done"),
        "Confirm an actual goal finish before recording it.");
      facts.complete=data.complete;
    }
  }
  if (old) {
    if (Object.entries(facts).every(([k,v]) => isDeepStrictEqual(old[k],v))
      && ["next","week","target","reason"].every(k => !(k in data) || isDeepStrictEqual(old[k], k==="next" ? datedAction(data[k]) : data[k]))) return;
    check(data.correction === true, "Already saved. Read the entry and confirm correction:true to amend it.");
    check(!["next","week","target","reason"].some(k => k in data), "Correct the evidence and answer only. Agree the next action separately.");
    const { corrections = [], ...previous } = old;
    const revised = { ...previous, ...facts, corrections: [...corrections, previous] };
    // Old classifications must never survive a changed account as fresh evidence.
    if (old.status!==facts.status || old.evidence!==facts.evidence) {
      for (const k of ["cause","work","complete","trial"]) if (!(k in facts)) delete revised[k];
    }
    records[when]=revised;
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
    if ("confirmed" in data) check(data.confirmed===true,"Only save an agreed pause.");
    if ("setup" in data) saveSetup(s,data);
    s.interview = { summary: text(data.summary, 1600), question: text(data.question), savedAt: new Date().toISOString() };
    if ("stage" in data) {
      check(phases.includes(data.stage),"Check the interview stage.");
      s.interview.stage=data.stage;
    }
    s.phase = "paused";
  } else if (kind === "plan") savePlan(s, data);
  else if (kind === "handoff") {
    saveSetup(s,data);
    if ("resume" in data) {
      check(data.resume===true && s.phase==="paused","Resume only a paused interview after the question is answered.");
      s.interview=null;
      s.phase="new";
    }
  }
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
  goal:"If Allah made it possible for you to accomplish one thing in the next 90 days that would make everything else easier or unnecessary, what would it be?",
  discovery:"What happened last week that you’d hate to see happening again in 90 days?",
  mixed:"Which of those changes would make the others easier, or cost you the most to keep putting off?",
  calendar:"May I reserve your next agreed work session on your calendar without phone alerts?",
  phone:"May I send one private test alert to your phone while we keep planning?",
  why:"Why would this change matter in your daily life?",
  capacity:"How much time can you protect after your obligations, and what can you leave out?",
  backup:"If that session falls through, when is the next real opening?",
  morning:"When would it help to see the step you chose the night before?",
  dua:"Would you like one or two daily reminders titled “Seek Allah’s Aid” to make du’a for this goal?",
  checkInTime:"When can you give an honest evening update, including on unusual days?",
  followup:"Would you like one extra reminder if you haven’t checked in by an agreed time?",
  accountability:"When you're stuck, would you prefer gentle support, a direct challenge or a balance of both?",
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
function styleFor(setup) {
  return setup?.style ?? (styles.includes(setup?.accountability) ? setup.accountability : null);
}

// These stages are an index of decisions, not a script. A known goal jumps
// straight to a real attempt. The coach can accept answers in any order.
function interviewGuide(s, checks, ready, next, priority) {
  const setup=s.setup ?? {};
  const route=setup.route ?? (s.plan || setup.draft?.goal ? "execution" : null);
  const settled=!!s.plan || ["kept","raised","settled","skipped"].includes(setup.ambition);
  const known=settled || route==="execution" || !!setup.draft?.goal;
  const needDiscovery=!!route && !known;
  const steps={
    foundation:[],
    discovery:[],
    clarity:["goal","proof","baseline","why"],
    strategy:["capacity","milestones","week","who","job","signal","pivot"],
    execution:["first","calendar","backup","morning","dua"],
    accountability:["review","checkInTime","accountability","recovery","followup"],
    activation:["phone","method"],
  };
  const open = key=>["pending","requested"].includes(checks[key]);
  const states=Object.fromEntries(Object.entries(steps).map(([stage,keys])=>[
    stage,keys.some(open)?"open":keys.some(key=>checks[key]==="deferred")?"deferred":"complete"
  ]));
  if (!route) states.foundation="open";
  states.discovery = needDiscovery?"open":route==="clarity" || route==="mixed"?"complete":"skipped";
  if (!s.plan) states.activation="open";
  if (s.rehearsal) states.activation="preview";
  let stage="activation", decision="confirm";
  if (s.phase==="closed" || (s.plan && s.day>90)) {
    decision="close";
  } else if (priority) {
    stage=phases.find(name=>steps[name].includes(priority)) ?? "activation";
    decision=priority;
  } else if (!s.plan && s.interview) {
    stage=s.interview.stage ?? (!route?"foundation":needDiscovery?"discovery":known?"execution":"clarity");
    decision="resume";
    next=s.interview.question;
  } else if (!route) {
    stage="foundation";
    decision="goal";
    next=questions.goal;
  } else if (needDiscovery) {
    stage="discovery";
    decision=route==="mixed"?"mixed":"discovery";
    next=questions[decision];
  } else if (!s.plan && (settled || route==="execution") && open("first")) {
    stage="execution";
    decision="first";
    next="When is the earliest real opportunity to do the first action, and how much time can you protect?";
  } else if (known && !open("first") && open("calendar") && !s.rehearsal) {
    stage="execution";
    decision="calendar";
    next=checks.calendar==="requested"
      ? "Confirm the actual slot and verify the authorized reservation before calling it booked."
      : questions.calendar;
  } else if (ready) {
    decision="begin";
    next=null;
  } else {
    // Requested settings still await verification but their timing was
    // already decided. Keep interviewing without asking for it again.
    const key=Object.values(steps).flat().find(k=>checks[k]==="pending" && !(known && k==="goal"));
    if (key) {
      stage=phases.find(name=>steps[name].includes(key)) ?? "activation";
      decision=key;
      if (!s.plan) next=questions[key] ?? "Teach the next principle in the learner’s own decision.";
    } else if (!s.plan) {
      next="Read back the agreement and ask before saving the plan.";
    } else {
      decision=s.rehearsal?"preview":"deferred";
    }
  }
  if (s.rehearsal && preferences.includes(decision)) {
    next="Rehearsal only. Preview the choices and explain how approval would work. No live calendar or alerts.";
  }
  const style=styleFor(setup);
  return {revision:s.revision,route,stage,phases:states,decision,next,style:style??"balanced",
    styleChosen:!!style,ambition:setup.ambition??null,mayChallenge:known && !s.plan && !setup.ambition,
    canStart:known && s.phase!=="closed" && (!s.plan || s.day<=90),ready};
}

export async function readiness(s=readStatus()) {
  const setup = s.setup ?? {};
  const p = s.plan ?? {};
  const draft = s.plan ? {} : setup.draft ?? {};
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
  })) checks[key] = value ? "agreed" : draft[key] ? "draft" : "pending";
  for (const key of summaries) {
    const value = setup[key] ?? p[key];
    checks[key] = responses.includes(value) ? value : value ? "agreed" : "pending";
  }
  if (setup.style && !setup.accountability) checks.accountability="agreed";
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
  let next = null, priority = null;
  const changedPreference=preferences.find(k=>checks[k]==="pending" && ["declined","deferred"].includes(setup[k]));
  if (s.phase==="closed") next = "Verify that future alerts have ended.";
  else if (s.plan && !open) next = "Close the quarter and verify that future alerts have ended.";
  else if (mismatch || (s.plan && s.phone && s.phone.zone!==p.timeZone)) {
    priority="calendar";
    next = "Reconcile the calendar dates and time zone with the approved quarter before activating alerts.";
  } else if (phone === "check-needed" || booking === "sync-needed" || ["sync-needed","verify-stop"].includes(phone)) {
    priority=booking==="sync-needed"?"calendar":"phone";
    next = "Check pending Calendar changes against real events before retrying.";
  } else if (changedPreference) {
    priority=changedPreference;
    next = "Check the existing calendar routine against the changed preference before adjusting anything.";
  } else if (phone === "test-missed") {
    priority="phone";
    next = evidence.missedTests>=2 ?
      "Two alerts didn’t reach you. Stop testing for now. Keep the work booking and offer one phone alarm for the next agreed action. If other events alert, compare one working example with permission." :
      "The alert didn’t reach you. Keep reminders off. Check notifications in the phone app you actually use before offering one new test. Keep the work booking.";
  } else if (phone === "awaiting-receipt" && Date.parse(s.phone.test.start_time) <= Date.now()) {
    priority="phone";
    next = "Did the test notification itself reach your phone?";
  } else if (phone === "test-expired") {
    priority="phone";
    next = "The test time passed. Check for a previous write before offering another test.";
  } else if (!s.plan) next = s.interview?.question ?? questions.goal;
  else if (!s.phone && s.reminders.status!=="off" && pending.some(k=>preferences.includes(k))) {
    priority="phone";
    next = "Check the existing reminder owner and verified delivery before proposing any additional alerts.";
  } else {
    const key = Object.keys(questions).find(k=>pending.includes(k) && !(k==="phone" && phone!=="off"));
    priority=key ?? (missingLessons.length?"method":pending.length?"phone":null);
    if (key && preferences.includes(key) && checks[key]==="requested")
      next = "Confirm the agreed "+key+" settings, then apply and verify only the approved changes.";
    else if (key) next = questions[key];
    else if (missingLessons.length) next = "Explain lesson "+missingLessons[0]+" briefly through the learner’s current decision.";
    else if (phone === "phone-tested") next = "May I apply the agreed routine to the tested calendar?";
    else if (pending.length) next = "Keep coaching while waiting for a verified phone test.";
  }
  const guide=interviewGuide(s,checks,ready && !s.rehearsal,next,priority);
  next=guide.next;
  return {revision:s.revision,rehearsal:s.rehearsal,planSaved:!!s.plan,ready:ready && !s.rehearsal,guide,checks,pending,deferred,declined,missingLessons,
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

// These suggestions cannot change the target or write a new commitment.
// Never interpret a gap in a conversation as missed work or infer intent
// from somebody's words. A cause or result must come from their report.
function intervention(s, entries, lastSeven, through) {
  const style=styleFor(s.setup) ?? "balanced";
  const response=(kind,message)=>({kind,style,message});
  if (!s.plan) return response("start","Find the next real action without waiting for all of setup.");
  if (s.phase==="closed") return response("closed","Acknowledge the evidence. Leave the quarter closed.");
  if (s.reviewDue===90 || s.day>90) return response("close","Review the original promise, proof and costs. Verify the end of all alerts.");
  if (s.day<1) return response("start","Check the first move and its time. Keep the agreed start date.");
  const reviews=Object.values(s.reviews).sort((a,b)=>a.date.localeCompare(b.date));
  const review=reviews.at(-1);
  const trial=review?.trial;
  const latest=entries.at(-1);
  if (entries.some(e=>e.complete) || reviews.some(r=>r.trial?.result==="complete")) {
    return response("complete","Acknowledge the early finish. Ask about maintenance or rest and review reminders. Keep the original dates.");
  }
  // A recovery question belongs to an unanswered commitment. An empty week
  // with no commitments can simply be a planned break.
  const lastContact=[latest?.date,review?.date].filter(Boolean).sort().at(-1);
  const unanswered=s.agreements.some(a=>a.date<s.today && (!lastContact || a.date>lastContact) && !s.entries[a.date]);
  if (unanswered) {
    return response("uncertain","Welcome them back. Ask what happened offline and what changed before making a new commitment.");
  }
  if (latest && ["missed","blocked","partial"].includes(latest.status) &&
      (!review || latest.date>review.date)) {
    const recent=lastSeven.filter(e=>["missed","partial","blocked"].includes(e.status));
    if (latest.cause==="avoidance") {
      const cue=style==="direct" ? "You identified avoidance. What can you put aside to start the hard part now?" :
        style==="gentle" ? "Thanks for saying that. What would make the first five minutes easier to begin?" :
        "What did you switch to just before starting, and what can you remove for the next attempt?";
      return response("avoidance",cue);
    }
    if (latest.cause==="duty" || latest.cause==="energy") {
      return response(recent.length>1?"repair":"return","Protect the obligation and rest. Pick a smaller real step in a window that still exists.");
    }
    if (["dependency","skill"].includes(latest.cause)) {
      return response("repair","Who can unblock the next attempt, what do you need from them and when? Protect a backup slot.");
    }
    if (latest.status==="partial" && recent.filter(e=>e.status==="partial").length>=2) {
      return response("resize","Compare the promised input with the time it actually took. Try a smaller real action and set a review date.");
    }
    if (recent.length>=2) {
      return response("repair","Find the recurring obstacle. Try a different slot, help or a smaller input before lowering the goal.");
    }
    const cue=style==="gentle" ? "What got in the way, and what small step would feel possible next?" :
      style==="direct" ? "Which obstacle stopped the agreed action, and when will you make the next real attempt?" :
      "What changed at the moment you stopped? Book one useful step in the next available slot without catch-up work.";
    return response("return",cue);
  }
  if (trialDue(s,through)) {
    return response("review","The retest is due. Compare fresh evidence with the original test before deciding what to change.");
  }
  if (s.reviewDue) {
    const repeated=lastSeven.filter(e=>["missed","partial","blocked"].includes(e.status)).length>=2;
    return response("review",repeated ?
      "Check for a recurring obstacle. Compare the time, input and help available before changing the goal." :
      "Compare the actual attempts, early signs and outcome. Decide what to keep, change or stop.");
  }
  if (trial && review.date===through) {
    if (trial.attempts<trial.minimum) {
      return response("insufficient","There were too few genuine attempts to judge the strategy. Repair the opportunity and agree when to test again.");
    }
    if (trial.judgeOn>through || trial.result==="waiting") {
      return response("wait","Allow the agreed response window. Choose an independent next action while you wait.");
    }
    if (trial.result==="stalled") {
      return response("pivot","Find the first failing step with the right helper. Change one variable, keep the goal and agree a retest date.");
    }
    if (trial.result==="ahead") {
      return response("ahead","Is an earlier finish realistic without displacing obligations? Ask before changing the pace.");
    }
  }
  return response("continue",s.next ? "Use the agreed action and confirm the slot still fits." : "Choose the next action and protect a real time.");
}

export function progress(s) {
  const counts = Object.fromEntries(statuses.map(k=>[k,0]));
  const entries = Object.values(s.entries).sort((a,b)=>a.date.localeCompare(b.date));
  let lastReturn = null, unresolved = null, latest = null;
  for (const item of entries) {
    counts[item.status]++;
    if (["blocked","missed"].includes(item.status)) unresolved ??= item.date;
    if (["done","partial"].includes(item.status) && !["none","preparation"].includes(item.work)) {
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
  const advice=intervention(s,entries,lastSeven,through);
  const preparation=entries.filter(e=>e.work==="preparation").length;
  const attempts=entries.filter(e=>e.work==="action" || e.status==="done").length;
  const focus=advice.kind==="continue" && recentObstacles>=2
    ? "Check whether the recurring obstacle has been resolved. Agree the next real attempt."
    : advice.message;
  return {revision:s.revision,through,counts,reports,...execution(entries),commitments,
    lastSeven:execution(lastSeven),previousSeven:execution(previousSeven),
    unreportedDays:unknown.length,recentUnreported:unknown.slice(-7),recentObstacles,latest,lastReturn,unresolved,focus,
    attempts,preparation,intervention:advice,
    basis:"Reported work only. Rest is excluded. Commitments count reports with a dated agreement. Unreported dates may be days off. A return is a partial or done after a block or miss, excluding preparation or no attempt."};
}

// The first two comparisons are prompts for the normal evening check-in.
// They don't create extra calendar events or change the agreed review day.
export function strategy(s) {
  if (!s.plan) return {saved:false, next:"Agree a real first attempt and what evidence would change the plan."};
  const p=s.plan, x=s.setup ?? {};
  const points=[
    [7, "capacity", "Compare time per real attempt with time available after duties. What needs to move?"],
    [14, "feedback", "What did the chosen helper observe in a real attempt? Decide one thing to test."],
    [30, "evidence", "Repeat the starting test. Compare the change with the work actually done.",p.day30],
    [60, "method", "Has the change worked on a fresh test? Keep it or adjust one step.",p.day60],
    [90, "outcome", "Compare proof with the original promise, benefit and costs. Close without renewing.",s.target ?? p.proof],
  ].map(([day,kind,prompt,expectation])=>({day,date:add(p.start,day-1),kind,prompt,expectation}));
  const closed=s.phase==="closed";
  const answered=s.entries[s.today] || s.reviews[s.today];
  const milestone=points.find(point=>point.day===s.reviewDue);
  const due=closed ? null : milestone ?? (answered ? null : points.find(point=>point.day===s.day) ?? null);
  const trial=Object.values(s.reviews).filter(r=>r.trial && r.date<=s.today)
    .sort((a,b)=>a.date.localeCompare(b.date)).at(-1)?.trial;
  const completed=Object.values(s.entries).some(e=>e.complete) || trial?.result==="complete";
  return {saved:true,closed,baseline:p.baseline,proof:p.proof,week:s.week ?? p.week,
    helper:x.who,stop:x.stop,signal:p.signal ?? x.signal,fairTest:x.fairTest,pivot:x.pivot,
    trial,trialDue:!closed && trialDue(s,s.today),points,
    due:completed && due?.day!==90 ? null : due,
    next:closed ? null : points.find(pt=>pt.day>s.day && (!completed || pt.day===90)) ?? null};
}

// Read-only handoff for a new session. Do not include transcripts, profile
// notes, closed-out history or the complete log in a routine greeting.
async function brief() {
  const s = status(read());
  const last = list => list[Object.keys(list).sort().at(-1)];
  const entry = last(s.entries);
  const review = last(s.reviews);
  const setup = await readiness(s);
  const summary = s.plan ? progress(s) : null;
  const evidence = s.plan && s.phase!=="closed" ? strategy(s) : null;
  return {
    phase: s.phase, revision: s.revision, today: s.today, day: s.day, rehearsal:s.rehearsal,
    interview: s.interview, goal: s.plan?.goal, week: s.week, next: s.next,
    lastReport: entry && {date: entry.date, status: entry.status, evidence: entry.evidence},
    latestDecision: review && {date: review.date, decision: review.decision},
    reviewDue: s.reviewDue, reminders: s.reminders.status,
    guide:setup.guide,
    comparison:evidence?.due ?? undefined,
    retest:evidence?.trialDue ? evidence.trial : undefined,
    readiness: s.setup || s.plan || s.bookings || s.phone ? {ready:setup.ready,pending:setup.pending,deferred:setup.deferred,missingLessons:setup.missingLessons,
      booking:setup.booking,phone:setup.phone,next:setup.next} : undefined,
    focus: summary?.focus, intervention:summary?.intervention,
    needsStopCheck: s.reminders.needsStopCheck,
    phone: s.phone && (s.phone.stopping ? "verify removal" : s.phone.config ? "check calendar.mjs changes" : s.phone.received ? "test confirmed" : "check calendar.mjs status"),
  };
}
function run(command) {
  if (command === "brief") return brief();
  if (command === "strategy") return strategy(readStatus());
  if (command === "guide") return readiness().then(value=>value.guide);
  if (command === "readiness") return readiness(readStatus());
  if (command === "progress") return progress(readStatus());
  if (command === "status" || command === "resume") return status(read());
  if (["help","--help","-h"].includes(command)) return {
    read: "node record.mjs brief for session context, guide for the next interview decision, readiness for setup gaps, strategy for dated comparisons, progress for reported execution, status or resume for the complete record",
    write: "node record.mjs COMMAND with one JSON object on stdin. Include the latest numeric revision. Optional fields end in ?. Read the result before reporting a save.",
    fields,
    setup: { summaries, optionalNotes, decisions:preferences, responses, lessons:essentials,
      route:routes, style:styles, ambition, draft:draftKeys,
      firstDay:{rows:"1–10 private steps",time:"HH:MM",end:"optional HH:MM",action:"brief step",kind:dayKinds},
      guidance:"Save setup with confirmed plan, handoff or pause. Include resume:true with a handoff that answers a paused question. Use draft only before a plan for short text decisions. Include taught as lesson numbers actually explained. Followup can be 15 to 180 minutes and dua can be one or two HH:MM times. No worship details. Choices never book or activate anything." },
    stages:phases,
    next: { date: "YYYY-MM-DD", time: "local slot", action: "one agreed action", small: "five-minute version", finish:"optional proof of this action",
      agenda: {rows:"optional, 1–10 phone labels agreed for this date only, never private notes",time:"HH:MM",end:"optional HH:MM",action:"approved phone wording up to 80 characters"} },
    checkin: { cause:causes, work:workKinds, complete:"true only for a confirmed goal finish, never just today's action" },
    trial: { attempts:"real attempts", minimum:"agreed positive minimum", judgeOn:"YYYY-MM-DD", result:results, retestOn:"optional later YYYY-MM-DD" },
    rules: [
      "reviewDay is 0 Sunday through 6 Saturday. Use an IANA timeZone. Use numbers for day, attempt and revision fields.",
      "Set confirmed true only with agreement. With approval, notesAllowed true stores preferences. False removes them.",
      "Save optional setup.fairTest for the number of attempts, feedback source, response window and next decision. Use setup.stop for what to leave out.",
      "With a connected Calendar, a timed next.agenda is separate from setup.firstDay. Preview and ask before enabling personalized:true and agenda:true with showAction:true and showAgenda:true. Omit next.agenda to leave that morning generic. Recheck Calendar changes after saving.",
      "For checkin use done, partial, blocked, rest or missed. On corrections send correction true and the original date without next.",
      "Use reviewDue once. A trial review asks for fresh trial evidence. Resize with target, reason and confirmed only at checkpoints 30 or 60. Day 90 closes. Late final reviews use the day 90 date.",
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
