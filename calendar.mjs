// Plan Google Calendar writes for the host's authorized Calendar connector.
// No tokens, network, background access or calendar changes in this program.
// Verify each connector read-back against the latest approved record.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readStatus, changeRecord } from "./record.mjs";
import { events, seriesChecks, toUTC, wallTime, workSlots, weekly, quiet, checkIn, eveningSlot, overlaps, purpose, scheduleWarnings } from "./phone-events.mjs";

const weekdays = ["SU","MO","TU","WE","TH","FR","SA"];
const stamp = iso => iso.slice(0,19).replace(/[-:]/g,"") + "Z";
const focus = key => key.startsWith("focus/");
const booking = key => key.startsWith("booking/");
const instance = key => focus(key) || key.startsWith("quiet/") || key.startsWith("input/");
const parentKey = (config, key) => focus(key) ? "morning" : key.startsWith("input/") ? "dailyInput" : eveningSlot(config, key.split("/")[1]).key;
const working = key => key.startsWith("work/") || weekly(key);
const idOK = id => typeof id === "string" && /^[A-Za-z0-9_.@+%-]{1,512}$/.test(id);
const minutes = n => n * 60000;
const alert = {use_default:false,overrides:[{method:"popup",minutes:0}]};
function check(ok,message) { if(!ok) throw Error(message); }
function active(s) { return s.phase === "active" && s.day <= 90; }
function validateDefaults(list) {
  if (list===undefined) return;
  const item=list?.[0];
  check(Array.isArray(list) && list.length===1 && item?.method==="popup" &&
    Number.isInteger(item.minutes) && item.minutes>=1 && item.minutes<=60 && Object.keys(item).length===2,
    "Use a calendar with one default popup from 1 to 60 minutes, or test at-start notifications.");
}
const lead=p=>p?.defaultReminders?.[0]?.minutes ?? 0;
const notification=p=>lead(p)?{use_default:true}:alert;
const offsetISO=(iso,delta)=>new Date(Date.parse(iso)+minutes(delta)).toISOString();
// Work appointments stay at the booked time. The alert for a free cue
// may already have fired when its shifted event still lies ahead.
const cueTime=(spec,p)=>spec.transparency==="transparent" && lead(p)
  ? offsetISO(spec.start_time,-lead(p)) : spec.start_time;
function future(spec,p) { return Date.parse(cueTime(spec,p)) > Date.now(); }
function placement(slot,p) {
  if(!lead(p) || booking(slot.key)) return {};
  const at=toUTC(slot.date,slot.start,slot.zone);
  return working(slot.key)
    ? {alertTime:wallTime(offsetISO(at,-lead(p)),slot.zone),calendarTime:slot.start}
    : {alertTime:slot.start,calendarTime:wallTime(offsetISO(at,lead(p)),slot.zone)};
}
// An older schedule must keep its original title and weekdays until the
// learner explicitly approves a change. A fresh test never grants that scope.
function cueOptions(p) {
  return {dailyDua:!!p.dailyDua,privateCue:!p.dailyDua || !!p.privateCue};
}
const existingOptions=p=>({...cueOptions(p),defaultReminders:p.defaultReminders,legacyOrder:true,showWork:p.showWork===true,workSaved:p.saved,showAgenda:p.showAgenda===true});
function prepare(p, slot) {
  const {date,start,end,zone,key,title,days,until} = slot;
  // Session IDs are local bookkeeping. A descriptive ID must not silently
  // turn into user-facing Calendar wording when the title is neutral.
  const markerKey = quiet(key) && p.dailyDua ? (key === "dua" ? "cue1" : "cue2") : focus(key) ? "morning" :
    (booking(key) || working(key)) && key.split("/").length>2
      ? "session-"+createHash("sha256").update(p.ref+":"+key).digest("hex").slice(0,16) : key;
  const marker = "YB90 " + p.ref + " " + markerKey;
  const description=focus(key) && slot.agendaText ? slot.agendaText+"\n\n"+marker : marker;
  const shift=working(key)||booking(key)?0:lead(p);
  const event = {
    calendar_id:p.calendarId, title, description, timezone_str:zone,
    start_time:offsetISO(toUTC(date,start,zone),shift), end_time:offsetISO(toUTC(date,end,zone),shift),
    visibility:"private", transparency:working(key) || booking(key) ? "opaque":"transparent",
    reminders:booking(key) ? {use_default:false,overrides:[]} : notification(p), add_google_meet:false, notify:false,
  };
  if (days) {
    // A local DTSTART with its named zone is necessary to keep a weekly
    // series at the same wall time across daylight saving changes.
    const byDay = days.map(i=>weekdays[i]).join(",");
    event.recurrence = ["RRULE:FREQ=WEEKLY;BYDAY="+byDay+";UNTIL="+stamp(toUTC(until,"23:59",zone))];
  }
  return event;
}
// A recurring block first agreed partway through a quarter starts at its
// next actual occurrence. Keep that start date stable on every later sync.
function firstDates(slots, current = {}) {
  const first = {...current};
  for (const slot of slots) {
    if (!slot.days || Object.hasOwn(first, slot.key)) continue;
    let date = slot.date;
    while (date <= slot.until && (!slot.days.includes(new Date(date).getUTCDay()) ||
      Date.parse(toUTC(date,slot.start,slot.zone)) <= Date.now())) {
      date = new Date(Date.parse(date) + 86400000).toISOString().slice(0,10);
    }
    first[slot.key] = date <= slot.until ? date : null;
  }
  return first;
}
function fromFirst(slots, first = {}) {
  return slots.filter(slot => first[slot.key] !== null).map(slot => first[slot.key] ? {...slot,date:first[slot.key]} : slot);
}
function phoneQueue(s) {
  const p=s.phone;
  if (!p) return [];
  const saved=p.saved;
  const desired=new Map();
  const answered=!!(s.entries[s.today] || s.reviews[s.today]);
  const edits=[];
  const stopping=p.stopping || (p.config && !active(s));
  if (!stopping && !p.received && !saved.test && future(p.test,p)) desired.set("test",p.test);
  if (!stopping && p.config) {
    for(const slot of fromFirst(events(s,p.config,Date.now(),existingOptions(p)),p.first)) {
      if(slot.key.startsWith("work/") && (s.entries[slot.date] || s.reviews[slot.date])) continue;
      const spec=prepare(p,slot);
      if (slot.days || future(spec,p)) desired.set(slot.key,spec);
    }
  }
  if (!stopping && p.config && answered && p.config.days.includes(new Date(s.today).getUTCDay())) {
    const evening=eveningSlot(p.config,s.today);
    for (const [parent, time, prefix] of [
      ["morning", p.config.morning, "focus/"],
      ["dailyInput", p.config.dailyInput, "input/"],
      [evening.key, evening.time, "quiet/"],
    ]) {
      if (prefix==="quiet/" && s.reviewDue) continue;
      const base=desired.get(parent);
      if (!base || !time) continue;
      const start=offsetISO(toUTC(s.today,time,p.zone),lead(p));
      if (Date.parse(start)<=Date.now()+minutes(lead(p)) || Date.parse(start)<Date.parse(base.start_time)) continue;
      const key=prefix+s.today;
      const single={...base,start_time:start,end_time:new Date(Date.parse(start)+minutes(5)).toISOString(),
        reminders:{use_default:false,overrides:[]}};
      delete single.recurrence;
      desired.set(key,single);
    }
  }
  for(const [key,{id,spec}] of Object.entries(saved)) {
    if (desired.has(key) || (!spec.recurrence && !future(spec,p))) continue;
    if (spec.recurrence && s.day>90) continue; // verify expiry separately, keep history
    if (key==="test" && !stopping) continue;
    if (instance(key)) {
      // Reset a superseded future exception without touching other mornings.
      if (!stopping) {
        const parent=parentKey(p.config,key);
        const base=desired.get(parent);
        if (base) edits.push({key,op:"restore",id,series:saved[parent].id,
          event:{...spec,title:base.title,description:base.description,reminders:notification(p)}});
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
    const op=spec.recurrence && !future(spec,p) ? "end-series":"remove";
    edits.push({key,op,id,calendar_id:p.calendarId,description:spec.description,
      series:!!spec.recurrence,prior:spec});
  }
  return reconcile(p,desired,edits);
}
function reconcile(p,desired,edits) {
  const saved=p.saved;
  for(const [key,event] of desired) {
    const old=saved[key];
    if (old && isDeepStrictEqual(old.spec,event)) continue;
    if (instance(key)) {
      const parent=parentKey(p.config,key);
      if (!saved[parent]) continue; // read back the master before addressing an instance
      edits.push({key,op:"instance",id:old?.id,series:saved[parent].id,event});
    } else if (old) {
      edits.push({key,op:"update",id:old.id,prior:old.spec,event});
    } else edits.push({key,op:"create",event:{...event,attendees:[],self_attendance:"omit"}});
  }
  return edits;
}
// Silent calendar reservations have a separate owner. Neither a failed
// phone test nor stopping a reminder routine can clear an unrelated booking.
const bookedSlots=b=>b?workSlots(b.work,b.zone,{prefix:"booking/",showWork:b.showWork===true,workSaved:b.saved}):[];
function bookingQueue(s) {
  const b=s.bookings;
  if (!b) return [];
  const desired=new Map(), edits=[];
  for (const slot of bookedSlots(b)) {
    const event=prepare(b,slot);
    if (future(event)) desired.set(slot.key,event);
  }
  for (const [key,{id,spec}] of Object.entries(b.saved)) {
    if (desired.has(key) || !future(spec)) continue;
    edits.push({key,op:"remove",id,calendar_id:b.calendarId,description:spec.description,series:false,prior:spec});
  }
  return reconcile(b,desired,edits);
}
function queue(s) { return [...bookingQueue(s),...phoneQueue(s)]; }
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
    ? {...change,readTimes:seriesChecks(s.plan,s.phone.config,change.key,{...cueOptions(s.phone),from:s.phone.first?.[change.key]})
        .map(time=>working(change.key)?time:offsetISO(time,lead(s.phone)))}
    : change);
}
function noGuests(item, calendarId) {
  if (!Array.isArray(item.attendees)) return false;
  if (!item.attendees.length) return true;
  // Some connectors include the calendar itself. is_self describes this
  // calendar copy, so check both identities against the approved calendar.
  const [self]=item.attendees;
  return item.attendees.length===1 && self?.is_self===true && self.response_status==="accepted" &&
    self.email===calendarId && self.resource!==true && item.organizer?.is_self===true &&
    (item.organizer.email==null || item.organizer.email===calendarId);
}
function verify(state, change, proof) {
  const {key,op,id}=change;
  const p=booking(key) ? state.bookings : state.phone;
  const other=booking(key) ? state.phone : state.bookings;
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
  check(!Object.entries({...other?.saved,...p.saved}).some(([k,v])=>k!==key && item.id===v.id),"This event already belongs to another slot.");
  check(item.summary===spec.title && item.description===spec.description && item.visibility==="private"
    && noGuests(item,p.calendarId) && !item.hangout_link && !item.conference_id,
    "Check the title, private marker, visibility, guests and meeting link.");
  check(Date.parse(item.start)===Date.parse(spec.start_time) && Date.parse(item.end)===Date.parse(spec.end_time),
    "Calendar returned a different date or time.");
  check(item.transparency===spec.transparency, "Verify the busy or free setting on the calendar.");
  const alarms=item.reminders;
  if (spec.reminders.use_default) {
    check(lead(p) && isDeepStrictEqual(proof.defaultReminders,p.defaultReminders),
      "Read the current calendar defaults. If they changed, pause and check actual alert times before proceeding.");
    check(alarms?.use_default===true && !alarms.overrides?.length,"Verify the event uses the tested calendar default without overrides.");
  } else if (!spec.reminders.overrides.length) {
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
  for(const [key,{id,spec,checkedAt}] of Object.entries({...s.bookings?.saved,...s.phone?.saved})) {
    if(key==="test" || pending.has(key) || (!spec.recurrence && !future(spec,s.phone))) continue;
    const series=instance(key) ? s.phone.saved[parentKey(s.phone.config,key)]?.id : undefined;
    found.push({key,id,op:"read",series,event:spec,checkedAt});
  }
  return found;
}
// Earlier installations recorded only the latest miss, without a count.
const missedCount = p => p?.missedTests ?? (p?.missed ? 1 : 0);
export function describe(s,include=false) {
  const p=s.phone;
  const reservations=bookingQueue(s);
  const alerts=phoneQueue(s);
  const changes=[...reservations,...alerts];
  const b=s.bookings;
  const bookings=b && {calendarId:b.calendarId,zone:b.zone,work:b.work,
    stage:reservations.length?"sync-needed":Object.values(b.saved).some(row=>future(row.spec))?"verified":"elapsed",
    pending:reservations.map(c=>c.key)};
  const stage=!p?"off":p.stopping || (p.config && !active(s))?"verify-stop":
    !p.received?(p.missed?"test-missed":p.saved.test?"awaiting-receipt":future(p.test,p)?"test-pending":"test-expired"):
    !p.config?"phone-tested":alerts.length?"sync-needed":"verified";
  return {revision:s.revision,stage,calendarId:p?.calendarId,zone:p?.zone,received:!!p?.received,bookings,
    ...(lead(p) ? {defaultReminders:p.defaultReminders} : {}),
    ...(missedCount(p) ? {missedTests:missedCount(p)} : {}),
    ...(p?.test && !p.received && !p.stopping ? {testTime:cueTime(p.test,p)} : {}),
    ...(p?.config?.dua ? {dailyDua:!!p.dailyDua,privateCue:cueOptions(p).privateCue} : {}),
    evidence:"Local receipts only. Use audit for a fresh provider check.",
    schedule:p?.config,through:p?.config?s.checkpoints[90]:undefined,
    pending:changes.map(c=>c.key),...(include?{changes:withChecks(s,changes)}:{}),
    ...(p?.config?{calendarFollowup:"Only booked dated reminders can fire. A saved reply requires verified cancellation."}:{})};
}

// Calendar receipts refer to specific bookings. They are distinct from an
// approved plan, an import file, and confirmation that an alert arrived.
const weekdayNames=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const weekday=date=>new Date(date).getUTCDay();
const localMinutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3));
function cadence(days) {
  if(days.length===7) return "Daily";
  if(days.length===6) return "Daily except "+weekdayNames.find((_,day)=>!days.includes(day));
  if(days.join(",")==="1,2,3,4,5") return "Monday–Friday";
  return days.map(day=>weekdayNames[day]).join(", ");
}
function datedRange(slot) {
  if (!slot.days) return [slot.date];
  const dates=[];
  for(let ms=Date.parse(slot.date);ms<=Date.parse(slot.until);ms+=86400000) {
    const day=new Date(ms);
    if(slot.days.includes(day.getUTCDay())) dates.push(day.toISOString().slice(0,10));
  }
  return dates;
}
function summarize(s, preview=null) {
  const {phone:p,bookings:b,plan}=s;
  const config=preview?.schedule ?? p?.config;
  const zone=plan?.timeZone ?? b?.zone ?? p?.zone;
  const through=s.checkpoints?.[90];
  const live=describe(s);
  const mode=preview?.settings ?? p;
  const stage=preview?"preview":s.rehearsal?"rehearsal":live.stage;
  const pending=new Set(live.pending);
  const rows=[], issues=[];
  const phoneReceived=!s.rehearsal && live.received;
  const saved=s.rehearsal?{}:{...b?.saved,...p?.saved};
  const followups=[];
  const verified=key=>!!saved[key]?.checkedAt && !pending.has(key);
  const result={zone,through,stage,phoneReceived,rows,issues,followupDates:[],followups:[],
    ...(lead(mode)?{defaultMinutes:lead(mode)}:{}),
    evidence:"Stored calendar checks only. Check the actual events before confirming delivery or current times."};
  function row(slot, dates, detail="", key=slot.key, label=purpose(key)) {
    const endTime=toUTC(dates.at(-1),slot.end,slot.zone);
    const status=Date.parse(endTime)<=Date.now()?"elapsed":
      preview && !booking(key)?"preview":verified(slot.key)?"verified":"pending";
    const span=localMinutes(slot.end)-localMinutes(slot.start);
    const time=slot.start + (working(key)||booking(key)?"–"+slot.end:"");
    rows.push({key,label,when:(slot.days?cadence(slot.days):slot.date)+" · "+time,
      status,detail,...placement(slot,mode),firstDate:dates[0],lastDate:dates.at(-1),count:dates.length,minutes:span,
      ...((booking(key)||working(key)) && slot.title!=="Focus time"?{workTitle:slot.title}:{}),
      ...(status==="verified"?{checkedAt:saved[slot.key].checkedAt}:{})});
  }
  if (b) {
    if (plan && b.zone!==plan.timeZone) issues.push("Reconcile the reservation time zone with the plan before booking anything else.");
    for(const hold of bookedSlots(b)) {
      const {key}=hold;
      // A booking shown as the proposed first recurring session is one
      // appointment. Preserve evidence of the upcoming conversion separately.
      if(preview?.conversions.some(item=>item.key===key)) continue;
      row(hold,[hold.date],"Reserved time only. Phone alerts are separate.");
      if(plan && (hold.date<plan.start || hold.date>through))
        issues.push("Review the reservation on "+hold.date+". It falls outside the quarter.");
    }
  }
  if (pending.size) issues.push("Reconcile "+pending.size+" outstanding calendar change"+(pending.size===1?"":"s")+" before confirming the schedule.");
  if(!preview && !phoneReceived && p && live.stage!=="verify-stop") issues.push(live.stage==="test-missed"?
    (live.missedTests>=2?"More than one phone alert was missed. Pause tests and offer one manual phone alarm for the next action.":
    "Calendar saved the event but the phone alert was missed. Keep reminders off, check this phone and request a new test before activation."):live.stage==="test-expired"?
    "Check whether the test was saved before offering another.":"Confirm that the learner received the test notification before activating phone alerts.");
  if(live.stage==="verify-stop") issues.push("Verify that no future alerts remain. Keep the history.");
  if(!plan || !active(s) || p?.stopping) return result;
  const slots=preview?.proposed ?? (config ? fromFirst(events(s,config,Date.now(),existingOptions(p)),p.first):[]);
  const reviewDay=plan.reviewDay;
  let coveredReview=false;
  for(const slot of slots) {
    const {key}=slot;
    if (focus(key) && slot.agendaText) {
      result.morningAgenda={date:slot.date,time:slot.start,...placement(slot,mode),steps:slot.agendaText.split("\n").length,
        status:preview?"preview":verified(key)?"verified":"pending",
        detail:"One dated morning occurrence. Open the event for all times if a banner cuts them short."};
    }
    if(instance(key)) continue; // a personal title or a silenced occurrence is not another alert
    if(key.startsWith("followup/")) { followups.push(slot.date); continue; }
    if(key.startsWith("work/") && (s.entries[slot.date] || s.reviews[slot.date])) continue;
    const dates=datedRange(slot);
    const converting=preview?.conversions.some(item=>item.to===key);
    const detail=converting?"Update the existing reservation only with separate permission.":
      quiet(key)?"One reminder at this time on each listed day.":
      key==="dailyInput"?"Do the action. Report it separately.":
      weekly(key)?"Weekly work block.":key==="morning" && config?.agenda ?
        (slots.some(s=>focus(s.key) && s.agendaText) ?
          "One morning has an agreed agenda. Other mornings stay generic." :
          "Generic morning reminder. No dated agenda is pending for this routine.") :
        key==="morning"?"Confirm the next step.":"";
    row(slot,dates,detail,key,quiet(key)?slot.title:purpose(key));
    if(checkIn(key) && slot.days.includes(reviewDay)) {
      const reviews=dates.filter(date=>weekday(date)===reviewDay && date!==plan.start && !Object.values(s.checkpoints).includes(date));
      if(reviews.length) {
        row({...slot,days:[reviewDay]},reviews,"Part of the same check-in. No second alert.","review","Weekly review");
        coveredReview=true;
      }
    }
  }
  const reviewsLeft=Number.isInteger(reviewDay) && datedRange({date:plan.start,until:through,days:[reviewDay]})
    .some(date=>date!==plan.start && date>=s.today && !s.reviews[date] && !Object.values(s.checkpoints).includes(date));
  if(!coveredReview && reviewsLeft) {
    rows.push({key:"review",label:"Weekly review",when:weekdayNames[reviewDay],status:"uncovered",
      detail:"The day is agreed. A calendar time has not been verified.",count:0,minutes:0});
    if(config && !config.days.includes(reviewDay)) issues.push("The "+weekdayNames[reviewDay]+" review has no check-in. Agree a time or a different review day.");
  }
  if(config) {
    issues.push(...scheduleWarnings(s,config));
    if(config.dua && !preview && !live.dailyDua && config.days.length<7)
      issues.push("The current du’a reminder covers selected days only. Ask before extending it to every day.");
  }
  if(config?.followupMinutes) {
    // Inside today's grace period the existing reminder is still valid
    // even though no new reminder can be added after the check-in time.
    if(!preview) {
      const todayKey="followup/"+s.today;
      if(verified(todayKey) && future(saved[todayKey].spec,p) && !followups.includes(s.today)) followups.unshift(s.today);
      result.followupDates=followups.filter(date=>verified("followup/"+date));
    }
    // During a grace period a change to tomorrow's delay need not move
    // tonight's already confirmed event. Use the actual checked start time.
    const dates=preview?followups:result.followupDates;
    let mixed=false;
    result.followups=dates.map(date=>{
      const slot=eveningSlot(config,date);
      const expected=Date.parse(toUTC(date,slot.time,zone))+minutes(config.followupMinutes);
      const start=preview?new Date(expected).toISOString():cueTime(saved["followup/"+date].spec,p);
      if(Date.parse(start)!==expected) mixed=true;
      return {date,time:wallTime(start,zone),...(lead(mode)?{calendarTime:wallTime(offsetISO(start,lead(mode)),zone)}:{}),status:preview?"preview":"verified"};
    });
    const count=dates.length;
    const status=!followups.length?"uncovered":preview?"preview":count===followups.length?"verified":"pending";
    const list=result.followups.map(item=>item.date+" at "+item.time).join(", ");
    rows.push({key:"followup",label:"Follow-up",when:mixed?list:config.followupMinutes+" min after check-in",status,
      detail:dates.length?(preview?"Proposed for ":"Checked for ")+list+". Renew at the next conversation.":
        "No upcoming follow-up verified. Calendar cannot check your log.",
      count,firstDate:dates[0],lastDate:dates.at(-1),minutes:5});
  }
  return result;
}
export function scheduleSummary(s, schedule=null) {
  return summarize(s,schedule ? {...proposal(s,schedule,{}),schedule} : null);
}
function destination(s, input) {
  check(idOK(input.calendarId) && input.calendarId!=="primary","Use the actual private calendar identifier.");
  check(typeof input.zone==="string" && input.zone && (!s.plan || s.plan.timeZone===input.zone),"Check the local time zone.");
  new Intl.DateTimeFormat("en",{timeZone:input.zone});
  for (const owner of [s.bookings,s.phone]) {
    check(!owner || (input.calendarId===owner.calendarId && input.zone===owner.zone),
      "Use the same calendar and time zone or first resolve existing bookings and tests.");
  }
}
function book(s, input) {
  const old=s.bookings;
  const blocks=workSlots(input.work,input.zone,{prefix:"booking/",showWork:input.showWork,workSaved:old?.saved});
  // If the agreed plan uses a different zone, allow the learner to
  // clear the earlier reservations in their original calendar first.
  destination(blocks.length ? s : {bookings:old},input);
  check(old || blocks.length,"Choose a work slot first.");
  check(!blocks.length || !s.plan || active(s),"This quarter has ended.");
  for (const block of blocks) {
    check(Date.parse(toUTC(block.date,block.start,input.zone))>Date.now(),"Choose an upcoming work block.");
    check(!s.plan || (block.date >= s.plan.start && block.date <= s.checkpoints[90]),"Choose work inside the quarter.");
    // A moved session keeps its ID, but a past meeting is never repurposed.
    const prior=old?.saved[block.key];
    check(!prior || future(prior.spec),"Keep past work intact.");
  }
  if (old && !isDeepStrictEqual(input.work,old.work)) {
    check(!bookingQueue(s).length,"Resolve outstanding bookings before changing their times.");
    const futureBlocks=old.work.filter(b=>Date.parse(toUTC(b.date,b.start,old.zone))>Date.now());
    check(input.replace===true || futureBlocks.every(b=>input.work.some(x=>isDeepStrictEqual(x,b))),
      "Ask before moving or removing existing bookings. Confirm the complete list using replace:true.");
  }
  if (s.phone?.config && blocks.length) {
    events(s,s.phone.config,Date.now(),{...existingOptions(s.phone),holds:blocks});
  }
  return {ref:old?.ref ?? randomUUID().slice(0,12),calendarId:input.calendarId,zone:input.zone,
    work:input.work,showWork:input.showWork===true,saved:old?.saved ?? {}};
}
function proposal(s, config, input, cueOnly=false) {
  const p=s.phone;
  check(active(s),"Agree a current plan first.");
  if (Object.hasOwn(input,"privateCue")) check(typeof input.privateCue==="boolean","Check the reminder title preference.");
  // Routine edits without a new cue decision preserve the original visibility.
  const preserve=p?.config?.dua && !cueOnly && isDeepStrictEqual(p.config.dua,config?.dua);
  const keepPrivate=!!p?.config?.dua && cueOptions(p).privateCue;
  const settings=preserve ? cueOptions(p) : {dailyDua:true,privateCue:input.privateCue ?? keepPrivate};
  // Preview the exact proposed text locally. No consent is stored until approve.
  validateDefaults(input.defaultReminders);
  if (p && input.defaultReminders!==undefined) check(isDeepStrictEqual(input.defaultReminders,p.defaultReminders),
    "Use the same verified calendar defaults or recheck the alarm before switching.");
  const defaults=p?.defaultReminders ?? input.defaultReminders;
  if (defaults) settings.defaultReminders=defaults;
  settings.showAgenda=cueOnly ? p?.showAgenda===true : config?.agenda===true;
  settings.showWork=Array.isArray(config?.work) && config.work.some(block=>block?.title);
  const slots=events(s,config,Date.now(),{...settings,legacyOrder:cueOnly,workSaved:p?.saved});
  const existing={...p?.first};
  // Older records predate first dates. Preserve already approved series.
  if (p?.config && !p.first) {
    for (const slot of events(s,p.config,Date.now(),existingOptions(p))) if (slot.days) existing[slot.key]=slot.date;
  }
  // A legacy cue could have started on a later weekday. On explicit
  // expansion before that first date, start on the first approved day.
  if (p?.config?.dua && !p.dailyDua && settings.dailyDua && p.saved.dua && future(p.saved.dua.spec,p)) delete existing.dua;
  const first=firstDates(slots,existing);
  const proposed=fromFirst(slots,first).map(slot=>({...slot,...placement(slot,settings)}));
  const conversions=[];
  const holds=[];
  for (const block of bookedSlots(s.bookings)) {
    if (Date.parse(toUTC(block.date,block.start,s.bookings.zone))<=Date.now()) continue;
    check(s.bookings.zone===s.plan.timeZone,"Resolve the time zone of your earlier bookings first.");
    const slot=proposed.find(item=>working(item.key) && overlaps(item,block));
    if (slot) {
      check(slot.date===block.date && slot.start===block.start && slot.end===block.end &&
        !(slot.key.startsWith("work/") && (s.entries[block.date] || s.reviews[block.date])),
        "An earlier booking overlaps. Match its exact time and first date, or resolve it separately.");
      conversions.push({key:block.key,to:slot.key,date:block.date});
    } else holds.push(block);
  }
  if (holds.length) events(s,config,Date.now(),{...settings,legacyOrder:cueOnly,holds,workSaved:p?.saved});
  return {proposed,first,conversions,settings};
}
function run(command) {
  const s=readStatus(), p=s.phone;
  if(command==="summary") return scheduleSummary(s);
  if(s.rehearsal && ["status","changes","audit"].includes(command))
    return {revision:s.revision,stage:"rehearsal",pending:[],changes:[],check:[]};
  check(!s.rehearsal || command==="preview","Rehearsal only. Use preview without accounts or calendar writes.");
  if(command==="audit") return {revision:s.revision,check:withChecks(s,audit(s))};
  if(command==="status" || command==="changes") return describe(s,command==="changes");
  const data=readFileSync(0,"utf8");
  check(Buffer.byteLength(data)<=100000,"Use a smaller batch of confirmations.");
  const input=JSON.parse(data);
  check(input && typeof input==="object" && !Array.isArray(input),"Use a JSON object.");
  if (command==="preview") {
    const view=proposal(s,input.schedule,input);
    return {revision:s.revision,proposed:view.proposed,conversions:view.conversions,changed:false,
      summary:summarize(s,{...view,schedule:input.schedule})};
  }
  check(Number.isSafeInteger(input.revision) && input.revision===s.revision,"Record changed. Read status again.");
  const save=edit=>describe(changeRecord(s.revision,edit),true);
  if(command==="verify") {
    check((p || s.bookings) && Array.isArray(input.records) && input.records.length,"Read back one or more calendar events first.");
    const changes=withChecks(s,[...queue(s),...audit(s)]);
    return save(state=>{
      const used=new Set();
      for(const record of input.records) {
        const target=changes.find(c=>c.key===record.key);
        check(target && !used.has(target.key),"Unexpected or stale event. Check current changes.");
        verify(state,target,record);
        used.add(target.key);
      }
      if (state.bookings && !state.bookings.work.length && !bookingQueue(state).length) delete state.bookings;
      if(state.phone?.config && !state.phone.stopping && active(s)) {
        const remaining=phoneQueue({...s,phone:state.phone});
        if (!remaining.length) state.reminders={status:"on",details:"Google Calendar · verified schedule through "+s.checkpoints[90]};
      }
    });
  }
  check(input.confirmed===true,"Ask for explicit permission before this step.");
  if(command==="book") {
    const bookings=book(s,input);
    return save(state=>{
      if (!bookings.work.length && !bookingQueue({...s,bookings}).length) delete state.bookings;
      else state.bookings=bookings;
    });
  }
  if(command==="test") {
    const retry=input.retry===true && p && !p.received && !p.config && !p.stopping && !future(p.test,p);
    check((!p || retry) && s.reminders.status==="off" && !s.desktop?.enabled && !s.desktop?.testAt && !s.desktop?.cleanup,
      "Another routine or test exists. Check its owner first.");
    check(!s.plan || active(s),"This quarter has ended.");
    destination(s,input);
    // Allow an agreed later delivery check without changing when the
    // real work blocks or reminders will fire relative to their starts.
    const wait=input.waitMinutes===undefined ? 5 : input.waitMinutes;
    check(Number.isInteger(wait) && wait>=5 && wait<=1440,"Choose a test in 5 to 1440 whole minutes.");
    validateDefaults(input.defaultReminders);
    const when=Math.ceil(Date.now()/60000)*60000+minutes(wait+lead(input));
    check(!s.plan || when < Date.parse(toUTC(s.checkpoints[90],"23:59",input.zone)), "The test would fall after day 90.");
    const ref=randomUUID().slice(0,12);
    const test={calendar_id:input.calendarId,title:"Reminder test",description:"YB90 "+ref+" test",
      start_time:new Date(when).toISOString(),end_time:new Date(when+minutes(5)).toISOString(),
      timezone_str:input.zone,visibility:"private",transparency:"transparent",reminders:notification(input),add_google_meet:false,notify:false};
    return save(state=>{state.phone={ref,calendarId:input.calendarId,zone:input.zone,test,saved:{},
      ...(lead(input)?{defaultReminders:input.defaultReminders}:{}),...(missedCount(p) ? {missedTests:missedCount(p)} : {})};});
  }
  check(p,"Run a phone test first.");
  if(command==="stop") {
    check(input.checked===true,"Check for pending connector writes and identify only this routine’s events first.");
    return save(state=>{state.phone.stopping=true;});
  }
  if(command==="finish") {
    check(p.stopping && !phoneQueue(s).length && input.verifiedAbsent===true,
      "Confirm removal of all future alerts, including pending writes and exceptions.");
    return save(state=>{delete state.phone;state.reminders={status:"off"};});
  }
  check(!p.stopping,"Finish verifying the stopped routine before continuing.");
  if(command==="missed") {
    check(p.saved.test && !p.received && !p.missed && input.received===false && !future(p.test,p),
      "Only mark a verified test missed after its alert time and a report from the learner.");
    return save(state=>{state.phone.missed=true;state.phone.missedTests=missedCount(p)+1;});
  }
  if(command==="received") {
    check(!p.missed,"That alert was missed. Troubleshoot first and confirm a new test on the phone.");
    check(p.saved.test && !p.received && input.received===true && !future(p.test,p),
      "Wait for the phone notification and ask the learner to confirm receipt.");
    return save(state=>{state.phone.received=true;state.reminders={status:"tested",details:"Calendar test confirmed on phone"};});
  }
  const cueOnly=command==="cue";
  check(command==="approve" || cueOnly,"Use status, summary, changes, book, audit, test, verify, received, missed, preview, approve, cue, stop or finish.");
  check(p.received && active(s) && p.zone===s.plan.timeZone,"Verify a phone test and an active plan in the same time zone.");
  check(!cueOnly || (p.config && input.times!=null && input.dua===true),"Confirm the reminder title and time on an existing schedule.");
  const config=cueOnly ? {...p.config,dua:input.times} : input.schedule;
  check(isDeepStrictEqual(input.defaultReminders,p.defaultReminders),
    "Read the selected calendar defaults and verify the tested notification method before approval.");
  const {proposed,first,conversions,settings}=proposal(s,config,input,cueOnly);
  if (lead(p) && !cueOnly && proposed.some(slot=>working(slot.key))) {
    check(input.confirmWorkLead===true,"Confirm the earlier work notification separately. Keep the actual work block at its agreed time.");
    for(const slot of proposed.filter(item=>working(item.key))) {
      const start=Date.parse(toUTC(slot.date,slot.start,slot.zone));
      if(start<=Date.now() || start-minutes(lead(p))>Date.now()) continue;
      const prior=p.saved[slot.key]?.spec;
      check(prior?.reminders.use_default && Date.parse(prior.start_time)===start,
        "This work alert would already be due. Keep a silent booking or choose a later session with the learner.");
    }
  }
  if (config.dua && (cueOnly || !p.config?.dua)) {
    check(first.dua && (!Array.isArray(config.dua) || config.dua.length!==2 || first.dua2),
      "Choose reminder times with at least one occurrence left in this quarter.");
  }
  check(p.config || proposed.some(slot=>Date.parse(toUTC(slot.date,slot.start,slot.zone))>Date.now() &&
    (!slot.key.startsWith("work/") || (!s.entries[slot.date] && !s.reviews[slot.date]))),
    "No approved alert remains in this quarter. Choose a time that still lies ahead.");
  check(cueOnly || !config.personalized || input.showAction===true,"Confirm showing the task in Calendar and on the phone.");
  check(cueOnly || !config.agenda || input.showAgenda===true,
    "Confirm the public wording of the dated morning agenda with showAgenda:true.");
  check(cueOnly || !settings.showWork || input.showWork===true,
    "Confirm displaying the agreed work titles in Calendar and alerts with showWork:true.");
  check(!config.dua || input.dua===true,"Confirm the daily reminder title and time.");
  check(cueOnly || (!config.followupMinutes && !p.config?.followupMinutes) || input.followup===true,
    "Confirm enabling, changing or disabling the extra dated reminder and its cancellation on reply.");
  if (p.config) {
    check(["days","morning","dailyInput","evening","eveningOverride","weeklyWork"].every(k=>isDeepStrictEqual(config[k],p.config[k])),
      "For a new recurring schedule, first stop and verify the existing one.");
    const prior=[p.config.dua].flat().filter(t=>t!==null);
    check(prior.every((time,i)=>[config.dua].flat()[i]===time),
      "Keep the confirmed daily times in order when adding another cue. Resolve any existing series before replacing it.");
    check(!prior.length || !cueOptions(p).privateCue || settings.privateCue || cueOnly,
      "An existing private reminder needs explicit permission before changing its title.");
  }
  check(config.work.every(b=>p.config?.work.some(old=>isDeepStrictEqual(b,old)) || Date.parse(toUTC(b.date,b.start,p.zone))>Date.now()),
    "Choose upcoming work blocks.");
  for(const slot of proposed) {
    if (!slot.key.startsWith("work/") || Date.parse(toUTC(slot.date,slot.start,slot.zone))<=Date.now()) continue;
    const prior=p.saved[slot.key];
    check(!prior || future(prior.spec),"Keep past work intact. Use a different ID for a new session.");
  }
  check(!bookingQueue(s).length,"Verify your existing calendar bookings before activating alerts.");
  check(!conversions.length || input.convertBookings===true,
    "Ask permission to update the earlier silent bookings with reminders. Use convertBookings:true.");
  return save(state=>{
    const reserved=bookedSlots(state.bookings);
    for (const {key,to} of conversions) {
      const booked=state.bookings.saved[key];
      check(booked && !state.phone.saved[to],"Inspect the existing booking before adjusting the schedule.");
      // The next verified update reuses this ID, even when the booking
      // becomes the first occurrence of a newly approved weekly series.
      state.phone.saved[to]=booked;
      delete state.bookings.saved[key];
    }
    if (conversions.length) {
      const converted=new Set(conversions.map(item=>item.key));
      state.bookings.work=state.bookings.work.filter((_,i)=>!converted.has(reserved[i].key));
    }
    if (state.bookings && !state.bookings.work.length) delete state.bookings;
    Object.assign(state.phone,{config,first,...settings});
    if(!p.config)state.reminders={status:"tested",details:"Phone test received. Verify Calendar writes."};
  });
}
if (process.argv[1] && realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url))) try {
  check(process.argv.length<=3,"Use one command and a JSON object on stdin.");
  console.log(JSON.stringify(run(process.argv[2]??"status")));
} catch(error) {
  const message=error.code?"Could not access your record ("+error.code+"). Check pending work.":
    error instanceof SyntaxError?"Invalid JSON. Check the original.":error.message;
  console.error(JSON.stringify({error:message}));
  process.exitCode=1;
}
