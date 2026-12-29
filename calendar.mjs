// Plan Google Calendar writes for the host's authorized Calendar connector.
// No tokens, network, background access or calendar changes in this program.
// Verify each connector read-back against the latest approved record.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readStatus, changeRecord } from "./record.mjs";
import { events, seriesChecks, toUTC } from "./phone-events.mjs";

const weekdays = ["SU","MO","TU","WE","TH","FR","SA"];
const stamp = iso => iso.slice(0,19).replace(/[-:]/g,"") + "Z";
const focus = key => key.startsWith("focus/");
const instance = key => focus(key) || key.startsWith("quiet/");
const idOK = id => typeof id === "string" && /^[A-Za-z0-9_.@+%-]{1,512}$/.test(id);
const minutes = n => n * 60000;
const alert = {use_default:false,overrides:[{method:"popup",minutes:0}]};
function check(ok,message) { if(!ok) throw Error(message); }
function active(s) { return s.phase === "active" && s.day <= 90; }
function future(spec) { return Date.parse(spec.start_time) > Date.now(); }
function prepare(p, slot) {
  const {date,start,end,zone,key,title,days,until} = slot;
  const marker = "YB90 " + p.ref + " " + (focus(key) ? "morning" : key);
  const event = {
    calendar_id:p.calendarId, title, description:marker, timezone_str:zone,
    start_time:toUTC(date,start,zone), end_time:toUTC(date,end,zone),
    visibility:"private", transparency:key.startsWith("work/")?"opaque":"transparent",
    reminders:alert, add_google_meet:false, notify:false,
  };
  if (days) {
    // A local DTSTART with its named zone is necessary to keep a weekly
    // series at the same wall time across daylight saving changes.
    const byDay = days.map(i=>weekdays[i]).join(",");
    event.recurrence = ["RRULE:FREQ=WEEKLY;BYDAY="+byDay+";UNTIL="+stamp(toUTC(until,"23:59",zone))];
  }
  return event;
}
function queue(s) {
  const p=s.phone;
  if (!p) return [];
  const saved=p.saved;
  const desired=new Map();
  const answered=!!(s.entries[s.today] || s.reviews[s.today]);
  const edits=[];
  const stopping=p.stopping || (p.config && !active(s));
  if (!stopping && !p.received && !saved.test && future(p.test)) desired.set("test",p.test);
  if (!stopping && p.config) {
    for(const slot of events(s,p.config)) {
      if(slot.key.startsWith("work/") && (s.entries[slot.date] || s.reviews[slot.date])) continue;
      const spec=prepare(p,slot);
      if (slot.days || future(spec)) desired.set(slot.key,spec);
    }
  }
  if (!stopping && p.config && answered && p.config.days.includes(new Date(s.today).getUTCDay())) {
    for (const name of ["morning","evening"]) {
      if(name==="evening" && s.reviewDue) continue;
      const base=desired.get(name);
      const start=toUTC(s.today,p.config[name],p.zone);
      if (!base || Date.parse(start)<=Date.now()) continue;
      const key=(name==="morning"?"focus/":"quiet/")+s.today;
      const single={...base,start_time:start,end_time:new Date(Date.parse(start)+minutes(5)).toISOString(),
        reminders:{use_default:false,overrides:[]}};
      delete single.recurrence;
      desired.set(key,single);
    }
  }
  for(const [key,{id,spec}] of Object.entries(saved)) {
    if (desired.has(key) || (!spec.recurrence && !future(spec))) continue;
    if (spec.recurrence && s.day>90) continue; // verify expiry separately, keep history
    if (key==="test" && !stopping) continue;
    if (instance(key)) {
      // Reset a superseded future exception without touching other mornings.
      if (!stopping) {
        const parent=focus(key)?"morning":"evening";
        const base=desired.get(parent);
        if (base) edits.push({key,op:"restore",id,series:saved[parent].id,event:{...spec,title:base.title,reminders:alert}});
      }
      continue;
    }
    if (key.startsWith("followup/") && !stopping) {
      const day=key.split("/")[1];
      // Between the initial alert and grace deadline the pending follow-up
      // stays in place unless we have evidence, or the learner turned it off.
      if (day===s.today && !s.entries[day] && !s.reviews[day] && p.config.followupMinutes &&
          p.config.days.includes(new Date(day).getUTCDay())) continue;
    }
    const op=spec.recurrence && !future(spec) ? "end-series":"remove";
    edits.push({key,op,id,calendar_id:p.calendarId,description:spec.description,
      series:!!spec.recurrence,prior:spec});
  }
  for(const [key,event] of desired) {
    const old=saved[key];
    if (old && isDeepStrictEqual(old.spec,event)) continue;
    if (instance(key)) {
      const parent=focus(key)?"morning":"evening";
      if (!saved[parent]) continue; // read back the master before addressing an instance
      edits.push({key,op:"instance",id:old?.id,series:saved[parent].id,event});
    } else if (old) {
      edits.push({key,op:"update",id:old.id,prior:old.spec,event});
    } else edits.push({key,op:"create",event:{...event,attendees:[],self_attendance:"omit"}});
  }
  return edits;
}
function cleanSpec(event) {
  const result={...event};
  delete result.attendees;
  delete result.self_attendance;
  return result;
}
function rules(rules) {
  check(Array.isArray(rules) && rules.length===1 && typeof rules[0]==="string", "Read back the complete series rule.");
  return rules[0].replace(/^RRULE:/,"").split(";").map(field=>{
    if(field.startsWith("BYDAY=")) return "BYDAY="+field.slice(6).split(",").sort().join(",");
    return field;
  }).sort().join(";");
}
function withChecks(s,changes) {
  return changes.map(change=>change.event?.recurrence
    ? {...change,readTimes:seriesChecks(s.plan,s.phone.config,change.key)}
    : change);
}
function verify(p, change, proof) {
  const {key,op,id}=change;
  check(proof.calendarId===p.calendarId,"Wrong calendar. Check the connected account.");
  if (op==="end-series") {
    check(proof.noFuture===true && proof.id===id,"Check the series has no future instances. Preserve its history.");
    delete p.saved[key];
    return;
  }
  if (op==="remove") {
    check(proof.absent===true && proof.id===id,"Verify the original event is absent before clearing it.");
    delete p.saved[key];
    return;
  }
  const item=proof.event, spec=cleanSpec(change.event);
  check(idOK(item?.id) && (!id || item.id===id) && item.status==="confirmed","Read back the intended confirmed event.");
  check(!Object.entries(p.saved).some(([k,v])=>k!==key && item.id===v.id),"This event already belongs to another slot.");
  check(item.summary===spec.title && item.description===spec.description && item.visibility==="private"
    && Array.isArray(item.attendees) && !item.attendees.length && !item.hangout_link && !item.conference_id,
    "Check the title, private marker, visibility, guests and meeting link.");
  check(Date.parse(item.start)===Date.parse(spec.start_time) && Date.parse(item.end)===Date.parse(spec.end_time),
    "Calendar returned a different date or time.");
  check(item.transparency===spec.transparency, "Verify the busy or free setting on the calendar.");
  const alarms=item.reminders;
  if (!spec.reminders.overrides.length) {
    check(alarms?.use_default===false && !(alarms.overrides?.length),"Verify that this occurrence has no reminders.");
  } else check(alarms?.use_default===false && alarms.overrides?.length===1 && alarms.overrides[0].method==="popup"
    && alarms.overrides[0].minutes===0,"One explicit at-start popup must be verified.");
  if (spec.recurrence) {
    check(rules(item.recurrence)===rules(spec.recurrence),"Check recurring days and final date.");
    if (proof.zone != null) {
      check(proof.zone===spec.timezone_str,"Verify the recurring series time zone.");
    } else {
      const duration=Date.parse(spec.end_time)-Date.parse(spec.start_time);
      check(Array.isArray(proof.occurrences) && change.readTimes?.length && change.readTimes.every(time=>
        proof.occurrences.some(row=>row?.recurring_event_id===item.id && row.status==="confirmed" &&
          Date.parse(row.original_start_time?.date_time ?? row.original_start_time)===Date.parse(time) &&
          Date.parse(row.start)===Date.parse(time) && Date.parse(row.end)===Date.parse(time)+duration)),
        "Read the matching series instances at each listed time, including both sides of clock changes.");
    }
  } else check(!item.recurrence?.length,"Expected a single dated event.");
  if (instance(key)) {
    check(item.recurring_event_id===change.series && Date.parse(item.original_start_time?.date_time ?? item.original_start_time)===Date.parse(spec.start_time),
      "Verify this occurrence and its parent.");
  } else check(!item.recurring_event_id,"Expected a standalone event or the series itself.");
  if (op==="restore") delete p.saved[key];
  else p.saved[key]={id:item.id,spec,checkedAt:new Date().toISOString()};
}
function audit(s) {
  const pending=new Set(queue(s).map(c=>c.key));
  const found=[];
  for(const [key,{id,spec,checkedAt}] of Object.entries(s.phone?.saved ?? {})) {
    if(key==="test" || pending.has(key) || (!spec.recurrence && !future(spec))) continue;
    const series=instance(key) ? s.phone.saved[focus(key)?"morning":"evening"]?.id : undefined;
    found.push({key,id,op:"read",series,event:spec,checkedAt});
  }
  return found;
}
function describe(s,include=false) {
  const p=s.phone;
  const changes=queue(s);
  const stage=!p?"off":p.stopping || (p.config && !active(s))?"verify-stop":
    !p.received?(p.saved.test?"awaiting-receipt":future(p.test)?"test-pending":"test-expired"):
    !p.config?"phone-tested":changes.length?"sync-needed":"verified";
  return {revision:s.revision,stage,calendarId:p?.calendarId,zone:p?.zone,received:!!p?.received,
    evidence:"Local receipts only. Use audit for a fresh provider check.",
    schedule:p?.config,through:p?.config?s.checkpoints[90]:undefined,
    pending:changes.map(c=>c.key),...(include?{changes:withChecks(s,changes)}:{}),
    ...(p?.config?{calendarFollowup:"Only booked dated reminders can fire. A saved reply requires verified cancellation."}:{})};
}
function run(command) {
  const s=readStatus(), p=s.phone;
  if(command==="audit") return {revision:s.revision,check:withChecks(s,audit(s))};
  if(command==="status" || command==="changes") return describe(s,command==="changes");
  const data=readFileSync(0,"utf8");
  check(Buffer.byteLength(data)<=100000,"Use a smaller batch of confirmations.");
  const input=JSON.parse(data);
  check(input && typeof input==="object" && !Array.isArray(input),"Use a JSON object.");
  if (command==="preview") {
    check(active(s),"Agree a current plan first.");
    return {revision:s.revision, proposed:events(s,input.schedule),changed:false};
  }
  check(Number.isSafeInteger(input.revision) && input.revision===s.revision,"Record changed. Read status again.");
  const save=edit=>describe(changeRecord(s.revision,edit),true);
  if(command==="verify") {
    check(p && Array.isArray(input.records) && input.records.length,"Read back one or more calendar events first.");
    const changes=withChecks(s,[...queue(s),...audit(s)]);
    return save(state=>{
      const used=new Set();
      for(const record of input.records) {
        const target=changes.find(c=>c.key===record.key);
        check(target && !used.has(target.key),"Unexpected or stale event. Check current changes.");
        verify(state.phone,target,record);
        used.add(target.key);
      }
      if(state.phone.config && !state.phone.stopping && active(s)) {
        const remaining=queue({...s,phone:state.phone});
        if (!remaining.length) state.reminders={status:"on",details:"Google Calendar · verified schedule through "+s.checkpoints[90]};
      }
    });
  }
  check(input.confirmed===true,"Ask for explicit permission before this step.");
  if(command==="test") {
    check(!p && s.reminders.status==="off" && !s.desktop?.enabled && !s.desktop?.testAt && !s.desktop?.cleanup,
      "Another routine or test exists. Check its owner first.");
    check(!s.plan || active(s),"This quarter has ended.");
    check(idOK(input.calendarId) && input.calendarId!=="primary","Use the actual private calendar identifier.");
    check(typeof input.zone==="string" && input.zone && (!s.plan || s.plan.timeZone===input.zone),"Check the local time zone.");
    new Intl.DateTimeFormat("en",{timeZone:input.zone});
    const when=Math.ceil(Date.now()/60000)*60000+minutes(5);
    const ref=randomUUID().slice(0,12);
    const test={calendar_id:input.calendarId,title:"Reminder test",description:"YB90 "+ref+" test",
      start_time:new Date(when).toISOString(),end_time:new Date(when+minutes(5)).toISOString(),
      timezone_str:input.zone,visibility:"private",transparency:"transparent",reminders:alert,add_google_meet:false,notify:false};
    return save(state=>{state.phone={ref,calendarId:input.calendarId,zone:input.zone,test,saved:{}};});
  }
  check(p,"Run a phone test first.");
  if(command==="stop") {
    check(input.checked===true,"Check for pending connector writes and identify only this routine’s events first.");
    return save(state=>{state.phone.stopping=true;});
  }
  if(command==="finish") {
    check(p.stopping && !queue(s).length && input.verifiedAbsent===true,
      "Confirm removal of all future alerts, including pending writes and exceptions.");
    return save(state=>{delete state.phone;state.reminders={status:"off"};});
  }
  check(!p.stopping,"Finish verifying the stopped routine before continuing.");
  if(command==="received") {
    check(p.saved.test && !p.received && input.received===true && !future(p.test),
      "Wait for the phone notification and ask the learner to confirm receipt.");
    return save(state=>{state.phone.received=true;state.reminders={status:"tested",details:"Calendar test confirmed on phone"};});
  }
  check(command==="approve","Use status, changes, audit, test, verify, received, preview, approve, stop or finish.");
  check(p.received && active(s) && p.zone===s.plan.timeZone,"Verify a phone test and an active plan in the same time zone.");
  const config=input.schedule;
  events(s,config);
  check(!config.personalized || input.showAction===true,"Confirm showing the task in Calendar and on the phone.");
  check(!config.dua || input.dua===true,"Confirm the optional private cue.");
  check(!config.followupMinutes || input.followup===true,"Confirm a second dated reminder and its cancellation on reply.");
  if (p.config) {
    check(["days","morning","evening","dua","followupMinutes"].every(k=>isDeepStrictEqual(config[k],p.config[k])),
      "For a new recurring schedule, first stop and verify the existing one.");
  }
  check(config.work.every(b=>p.config?.work.some(old=>isDeepStrictEqual(b,old)) || Date.parse(toUTC(b.date,b.start,p.zone))>Date.now()),
    "Choose upcoming work blocks.");
  return save(state=>{
    state.phone.config=config;
    if(!p.config)state.reminders={status:"tested",details:"Phone test received. Verify Calendar writes."};
  });
}
try {
  check(process.argv.length<=3,"Use one command and a JSON object on stdin.");
  console.log(JSON.stringify(run(process.argv[2]??"status")));
} catch(error) {
  const message=error.code?"Could not access your record ("+error.code+"). Check pending work.":
    error instanceof SyntaxError?"Invalid JSON. Check the original.":error.message;
  console.error(JSON.stringify({error:message}));
  process.exitCode=1;
}
