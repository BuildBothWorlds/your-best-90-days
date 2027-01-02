// Render only what was agreed. No scheduler calls, tokens, network or writes by default.
import { lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readStatus, readiness } from "./record.mjs";
import { scheduleSummary } from "./calendar.mjs";

const text = x => typeof x==="string" ? x.replace(/[\s\u202A-\u202E\u2066-\u2069]+/gu," ").trim() : "";
const known = value => ["pending","declined","deferred","requested"].includes(text(value)) ? "" : text(value);
const pretty = (date, year=false) => new Date(date+"T12:00Z").toLocaleDateString("en-US",
  {weekday:"long",month:"long",day:"numeric",...(year?{year:"numeric"}:{}),timeZone:"UTC"});
const work = key => /^(booking\/|work\/|weeklyWork)/.test(key);
function kind(key) {
  if (work(key)) return "work";
  if (key==="dailyInput") return "input";
  if (key==="morning") return "cue";
  if (key==="dua" || key==="dua2") return "dua";
  if (key==="evening" || key.startsWith("alternateEvening")) return "checkin";
  return null;
}

// A dated agenda can contain several work windows. Match each independently.
// Keep what the learner agreed in view even if a booking is missing or stale.
function agendaFor(s,schedule,day,first,issues) {
  const rows=(s.setup?.firstDay ?? []).map(x=>({time:text(x.time),action:text(x.action),
    kind:x.kind,status:"agreed",...(x.end?{end:x.end}:{})}));
  const ofKind=(a,role)=>role==="checkin"?["review","checkin"].includes(a.kind):
    role==="work"?["prep","work","input","other"].includes(a.kind):a.kind===role;
  const agreed=first.date===day ? first.agenda??[] : [];
  const sessions=new Set();
  for (const step of agreed) {
    const row=rows.find(a=>a.time===step.time);
    if(row && (!ofKind(row,"work") || (row.end && step.end && row.end!==step.end))) {
      issues.push("Check the morning agenda at "+step.time+" against the first-day plan.");
      continue;
    }
    if(row && step.end) row.end=step.end;
    if(!row) rows.push({...step,kind:"work",status:"agreed"});
    if(step.end) sessions.add(step.time);
  }
  const hasPlan=rows.some(a=>a.kind==="work");
  const planned=rows.filter(a=>a.kind==="work" || (a.end && ofKind(a,"work")));
  const reserved=new Set();
  for (const r of schedule.rows) {
    const role=kind(r.key);
    if (!role || r.firstDate!==day) continue;
    const start=/\b(\d\d:\d\d)/.exec(r.when)?.[1];
    if (!start) continue;
    const end=role==="work"?/–(\d\d:\d\d)/.exec(r.when)?.[1]:undefined;
    const same=rows.filter(a=>ofKind(a,role));
    const match=same.find(a=>a.time===start);
    const status=s.rehearsal?"practice":r.status==="verified"?"booked":r.status==="elapsed"?"elapsed":"pending";
    if (role==="work" && (reserved.has(start) || (match?.end && match.end!==end))) {
      issues.push("Check the booking at "+start+" against the agreed end and remove any duplicate with permission.");
      if(match) match.status="pending";
      continue;
    }
    if(role==="work") reserved.add(start);
    if (match) { match.status=status; if(end) match.end=end; continue; }
    if (role!=="dua" && ((role==="work"?hasPlan:same.length>0) || rows.some(a=>a.time===start))) {
      issues.push("Confirm "+r.label.toLowerCase()+" at "+start+" against the agreed first day before relying on it.");
      continue;
    }
    const action=role!=="work"?r.label:r.workTitle || (start===text(first.time)?text(first.action):r.label);
    rows.push({time:start,action,kind:role,status,...(end?{end}:{})});
  }
  if (!s.rehearsal && s.day<=1 && !s.entries?.[day] && !s.reviews?.[day] &&
      (reserved.size || s.setup?.calendar==="requested")) {
    for (const a of planned) {
      if (!reserved.has(a.time) && (a.kind==="work" || sessions.has(a.time))) {
        issues.push("Work at "+a.time+" has no matching booking. Check the date and time.");
      }
    }
  }
  if (!rows.some(r=>["work","input","other"].includes(r.kind))) {
    rows.push({time:text(first.time),kind:"work",action:text(first.action),status:"agreed"});
  }
  return rows.sort((a,b)=>a.time.localeCompare(b.time));
}

export async function dayOne(s=readStatus()) {
  const readinessState=await readiness(s);
  const initial=s.agreements?.[0];
  if (!s.plan || !initial) return {planSaved:false,readiness:readinessState,
    opening:"Choose the first real action together before preparing day one.",agenda:[]};
  const day=s.plan.start;
  const first=[...(s.agreements??[])].reverse().find(item=>item.date===day) ?? initial;
  const setup=s.setup??{};
  const historical=s.day>1 || s.phase==="closed" || !!s.entries?.[day] || !!s.reviews?.[day];
  const schedule=scheduleSummary(s);
  const issues=[...schedule.issues];
  const agenda=agendaFor(s,schedule,day,first,issues);
  const checkin=agenda.find(a=>a.kind==="checkin"||a.kind==="review");
  const name=known(s.profile?.name);
  const opening=historical?"Your first day":("Bismillah"+(name?", "+name:"")+". "+
    (s.day===1?"Today is day one.":"Day one is "+pretty(day)+"."));
  const firstMove=known(setup.firstMove)||text(first.action);
  const finish=known(first.finish)||text(first.action);
  const style=setup.style??readinessState.guide?.style??"balanced";
  const check=style==="direct"?"What did you finish, and what’s the evidence?":
    style==="gentle"?"How did your first step go, even if you only got partway?":"What did you get done, and what did you learn?";
  const checked=schedule.rows.filter(r=>r.status==="verified");
  const reminder=setup.dua;
  if (Array.isArray(reminder) && !historical) for (const time of reminder) {
    if (!agenda.some(a=>a.kind==="dua" && a.time===time) && !schedule.rows.some(r=>kind(r.key)==="dua" && r.firstDate===day && r.when.endsWith(time))) {
      agenda.push({time,kind:"dua",action:"Seek Allah’s Aid",status:s.rehearsal?"practice":"pending"});
    }
  }
  agenda.sort((a,b)=>a.time.localeCompare(b.time));
  const followups=schedule.followups.filter(f=>f.status==="verified");
  const covered=followups.length && !historical && !s.rehearsal
    ? "Extra reminders booked for "+followups.map(f=>pretty(f.date)+" at "+f.time).join(" and ")+". Renew at check-in. An alert can still ring until canceled."
    : "";
  const active=readinessState.checks.phone==="verified";
  const booked=agenda.filter(a=>a.kind==="work" || (a.end && ["prep","input","other"].includes(a.kind)));
  const count=booked.filter(a=>a.status==="booked").length;
  const firstDayAgenda=schedule.morningAgenda?.date===day && schedule.morningAgenda.status==="verified" && !s.rehearsal && !historical;
  const timing=schedule.defaultMinutes && !historical && !s.rehearsal && active
    ? "Free Calendar entries start "+schedule.defaultMinutes+" minutes after the prompt. Work blocks with alerts stay at the agreed time and notify you "+schedule.defaultMinutes+" minutes early." : "";
  const agendaReceipt=[firstDayAgenda ? (timing
    ? "Morning alert set for "+schedule.morningAgenda.time+" on the "+schedule.morningAgenda.calendarTime+" event"
    : "Morning event checked for "+schedule.morningAgenda.time)+" with "+schedule.morningAgenda.steps+
    (schedule.morningAgenda.steps===1?" step.":" steps.")+" Tap the event if your phone shortens the notification." : "",timing].filter(Boolean).join(" ");
  const receipt=s.rehearsal?"Rehearsal only. Your real calendar and reminders are unchanged.":
    historical?"This is your original first-day plan. Your latest check-in takes priority.":
    [count && count===booked.length && !issues.length?"Work time checked in Calendar.":
       count?count+" of "+booked.length+" work sessions checked. Review the schedule.":
       readinessState.checks.calendar==="declined"?"No work booking requested.":"First work booking unconfirmed.",
     active && schedule.phoneReceived ? "Phone test received." :
       schedule.phoneReceived ? "Test received. Routine unconfirmed." :
       readinessState.phone==="test-missed"?"Phone alert missed. Reminders stay off until a new test reaches you.":
       readinessState.checks.phone==="declined"?"Phone reminders off.":"Phone reminders unconfirmed."].join(" ");
  const help=known(setup.who);
  return {revision:s.revision,planSaved:true,readiness:readinessState,schedule,
    day,through:s.checkpoints[90],dateLabel:pretty(day,true),zone:s.plan.timeZone,
    goal:text(s.plan.goal),proof:text(s.plan.proof),first,finish,small:text(first.small),
    opening,firstMove,why:known(setup.why),backup:known(setup.backup),helper:help,
    environment:known(setup.friction),week:text(s.plan.week),signal:known(setup.signal??s.plan.signal),
    agenda,check,checkTime:checkin?.time??"",receipt,agendaReceipt,covered,issues,style,historical,rehearsal:!!s.rehearsal,
    alerts:checked.filter(x=>x.key==="dua"||x.key==="dua2").map(x=>x.when),
    nextReview:["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][s.plan.reviewDay],
    ready:!!readinessState.ready && !issues.length && !historical && !s.rehearsal};
}

export function printDay(d) {
  if (!d.planSaved) return d.opening;
  const lines=["**"+d.opening+"**",d.goal,d.why&&"Why this matters — "+d.why,
    "","**Begin here** · "+d.firstMove,"","**"+d.dateLabel+" · "+d.zone+"**",
    ...d.agenda.map(a=>"- "+a.time+(a.end?"–"+a.end:"")+" · "+a.action+(a.status==="booked"&&!d.historical?" (Calendar checked)":a.status==="pending"?" (unconfirmed)":"")),
    "","**Done when** · "+d.finish,"**On a hard day** · "+d.small,
    d.backup&&"**Backup** · "+d.backup,"",d.receipt,d.agendaReceipt,d.covered];
  if (d.issues.length) lines.push("Check first — "+d.issues[0]);
  if (!d.historical) lines.push("","Ask Allah for help. Take the first step.",
    "**"+(d.checkTime?"At "+d.checkTime:"Tonight")+"** · "+d.check);
  return lines.filter(x=>typeof x==="string").join("\n").replace(/\n{3,}/g,"\n\n");
}

const escape = value => text(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const marker="<!doctype html><!-- BBW Day 1 -->";
const directory=dirname(realpathSync(fileURLToPath(import.meta.url)));
function saveCard(data) {
  if(!data.planSaved || data.historical) throw Error("Use the current action. A day-one card needs an agreed, upcoming first day.");
  const home=join(directory,"private"),file=join(home,"Day 1.html");
  if(!lstatSync(home).isDirectory() || realpathSync(home)!==home) throw Error("Check the private folder.");
  const prior=lstatSync(file,{throwIfNoEntry:false});
  if(prior && (!prior.isFile() || !readFileSync(file,"utf8").startsWith(marker))) throw Error("Keep the existing file safe. Use the in-chat version.");
  const tmp=file+"."+randomUUID()+".tmp";
  writeFileSync(tmp,renderCard(data),{flag:"wx",mode:0o600});
  renameSync(tmp,file);
  return file;
}

if (process.argv[1] && process.argv[1]!=="-" && realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const d=await dayOne();
    const op=process.argv[2];
    if (process.argv.length>3 || (op && !["--card","--print"].includes(op))) throw Error("Choose --print for chat or --card for a local copy.");
    console.log(op==="--card"?saveCard(d):op==="--print"?printDay(d):JSON.stringify(d));
  } catch (e) {
    console.error(JSON.stringify({error:e.code?"Check access to this folder.":e.message}));
    process.exitCode=1;
  }
}

export function renderCard(d) {
  if (!d.planSaved) throw Error("Choose the first real action before making a card.");
  const e=escape;
  const rays=Array.from({length:31},(_,i)=>'<path d="M 180 83 V 21" transform="rotate('+(i-15)*5.8+' 180 148)"/>').join("");
  return `${marker}<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Day one · Your Best 90 Days</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#ede6da;color:#22201c;font:16px/1.44 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}
main{max-width:860px;background:#fbf8f2;margin:30px auto;border:1px solid #ded6c5;box-shadow:0 14px 44px #453e3114}
header{background:#26221e;color:#fff9e7;position:relative;isolation:isolate;padding:30px 40px 28px;overflow:hidden}
header svg{width:290px;position:absolute;right:-20px;bottom:-5px;z-index:-1}
.brand,small,.stamp,time{font:600 12px/1.4 ui-monospace,Menlo,monospace;letter-spacing:1.25px;text-transform:uppercase}
.brand{display:flex;align-items:center;gap:14px;color:#f5d6a3}.brand:before{content:'';height:12px;width:12px;transform:rotate(45deg);border:1px solid}
h1,h2,b{font:400 26px/1.14 Georgia,serif;margin:0}h1{font-size:clamp(45px,7vw,70px);margin:26px 0 6px;letter-spacing:-2px}header p{color:#f7e8c9;margin:0}
.top,.grid,footer,.opening{padding:24px 40px}.top{display:grid;grid-template-columns:1fr auto;gap:26px;align-items:center;border-bottom:1px solid #ddd5c4}
small,.stamp{color:#a3301c}h2{margin-top:6px;font-size:clamp(23px,3vw,31px)}
.top .stamp{text-align:center;border-left:1px solid #ddd5c4;padding:4px 0 4px 27px}
.stamp strong{display:block;font:italic 34px Georgia;color:#342a22;margin-top:5px;letter-spacing:0;text-transform:none}
.grid{display:grid;grid-template-columns:1.16fr 1fr;gap:36px}p{margin:6px 0 0}
ol{margin:10px 0 0;padding:0;list-style:none}li{display:grid;grid-template-columns:auto 1fr;align-items:start;gap:13px;border-bottom:1px solid #e1dacb;padding:13px 0}
li:last-child{border:0}time{white-space:normal;letter-spacing:0;font-size:14px;color:#903c27;margin-top:2px}li i{font-size:12px;color:#6e5545}
aside{padding:20px 22px;background:#f4efdf;border-radius:3px}b{display:block;margin:7px 0 12px;font-size:24px}
aside p+small,aside b+small{display:block;margin-top:18px}aside p{font-size:15px}
.opening{margin:0 40px 18px;background:#f8ecdf;padding:20px 24px;border-left:3px solid #a3301c}.opening b{margin:5px 0 0}
footer{padding-top:0;font-size:13px;line-height:1.55;color:#5c5047}.warning{color:#8c3425}
@media screen and (max-width:680px){main{margin:0}header,.top,.grid,footer{padding:22px}header svg{opacity:.4;right:-85px}.grid{grid-template-columns:1fr;gap:12px}.top{display:block}.top .stamp{border:none;padding:10px 0 0;text-align:left}.stamp strong{display:inline;margin-left:10px;font-size:19px}.opening{margin:0 22px 15px}footer{padding-top:0}}
@media print{@page{margin:9mm}body,main{background:white}body{font-size:10pt;line-height:1.32;print-color-adjust:exact;-webkit-print-color-adjust:exact}main{margin:0;border:0;box-shadow:none;max-width:none}header{padding:16px 20px;background:#26221e}header svg{width:220px}h1{font-size:31pt;margin:12px 0 4px}h2{font-size:19pt}.top,.grid{padding:14px 20px}.grid{grid-template-columns:1.18fr 1fr;gap:18px}aside{padding:14px}aside p{font-size:10pt}b{font-size:15pt}ol{margin-top:6px}li{padding:7px 0;gap:8px}time{font-size:9.5pt}li i{font-size:8.5pt}.opening{padding:12px 18px;margin:0 20px 10px}footer{padding:0 20px 10px;font-size:9pt;line-height:1.35}aside,.opening,li{break-inside:avoid}}
</style><main><header>
<svg aria-hidden="true" viewBox="0 0 360 180" fill="none"><g stroke="#dcb776" stroke-width="1" opacity=".58">${rays}</g><circle cx="180" cy="148" r="56" fill="#ba3b22"/><path d="M0 167Q62 104 146 136T360 111V180H0Z" fill="#8a4c38"/><path d="M0 180Q168 163 217 134T360 142V180" fill="#553c31"/><path d="M0 166Q80 123 174 157T360 153V180H0Z" fill="#332823"/></svg>
<div class="brand"><span>Build Both Worlds · Your Best 90 Days</span></div>
<h1>Bismillah. Day one.</h1><p>${e(d.dateLabel)} · ${e(d.zone)}</p></header>
<section class="top"><div><small>Your one goal</small><h2>${e(d.goal)}</h2>${d.why?'<p>'+e(d.why)+'</p>':''}</div>
<div class="stamp">Day 90<strong>${e(new Date(d.through+"T12:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"}))}</strong></div></section>
<div class="grid"><section><small>Your first day</small><ol>${d.agenda.map(a=>'<li><time>'+e(a.time)+(a.end?'<br>–'+e(a.end):'')+'</time><div>'+e(a.action)+(a.status==="booked"&&!d.historical?'<br><i>Calendar checked</i>':a.status==="pending"?'<br><i>Unconfirmed</i>':'')+'</div></li>').join("")}</ol></section>
<aside><small>Your first move</small><b>${e(d.firstMove)}</b><small>What counts today</small><p>${e(d.finish)}</p><small>If the day gets difficult</small><p>${e(d.small)}</p>${d.backup?'<p>'+e(d.backup)+'</p>':''}</aside></div>
<section class="opening"><small>${d.checkTime?e(d.checkTime)+" · ":""}Your evening check-in</small><b>${e(d.check)}</b><p>Tell your coach what happened and agree tomorrow’s first step.</p></section>
<footer><p><strong>Seek Allah’s Aid.</strong> Make du’a for your goal in your own words. Take the next step.</p>
<p>${e(d.receipt)} ${e(d.agendaReceipt)} ${e(d.covered)}${d.issues.length?' <span class="warning">'+e(d.issues[0])+'</span>':''}</p>
<p>Private copy · Revision ${Number(d.revision)} · If the plan changes, use your latest agreement.</p></footer></main></html>`;
}
