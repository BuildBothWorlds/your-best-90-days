// Optional local view. No HTTP server, no network calls and no new source of truth.
// Refresh the same private HTML file when the authoritative record changes.
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { progress, readStatus } from "./record.mjs";

const root = dirname(realpathSync(fileURLToPath(import.meta.url)));
const home = join(root,"private");
const file = join(home,"Progress.html");
mkdirSync(home,{recursive:true,mode:0o700});
if (!lstatSync(home).isDirectory() || realpathSync(home)!==home) throw Error("Use a local private folder.");
const escape = item => String(item ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
let last;
function render(){
  let bytes;
  try {
    const record = join(home,"record.json");
    if (!lstatSync(record).isFile()) throw Error("Invalid record.");
    bytes=readFileSync(record,"utf8");
  } catch(e) { if(e.code!=="ENOENT") throw e; bytes=""; }
  const key=bytes+"|"+new Date().toISOString().slice(0,16);
  if (last===key) return;
  let s;
  try { s=readStatus(); }
  catch { throw Error("Couldn’t confirm your latest record. Check node record.mjs status."); }
  const summary=progress(s);
  const {counts,lastReturn,unreportedDays,completionPercent,measured}=summary;
  const entries=Object.values(s.entries).sort((a,b)=>b.date.localeCompare(a.date));
  const title=s.plan?.goal || (s.phase==="paused"?"Your interview is saved":"Your first conversation");
  const overdue=s.next && s.next.date<s.today;
  const heading=s.phase==="closed"?"Day 90":overdue?"Last agreed action":s.next?"Next action":"Continue in your AI";
  const step=s.phase==="closed"?"Reflect on your results":s.next?.action||s.interview?.question||
    (s.reviewDue==="trial"?"Revisit your experiment":s.reviewDue==="weekly"?"Review your week":s.reviewDue?"Review day "+s.reviewDue:s.plan?"Agree your next action":"Start your interview");
  const cards=[["Day 90",s.target||s.plan?.proof||"To choose together"],["This week",s.week||"To agree"],["Completed",counts.done+" of "+entries.length+" reports"]];
  const reported=completionPercent===null ? "No work reports yet" :
    completionPercent+"% completed across "+measured+" reported work "+(measured===1?"day":"days");
  const kept=summary.commitments;
  const agreed=kept.measured ? "Of those reports, "+kept.measured+" had a dated commitment. You kept "+kept.done+"." : "";
  const returned=lastReturn ? "After a block or miss on "+lastReturn.from+", you reported work again on "+lastReturn.on+" ("+lastReturn.days+" "+(lastReturn.days===1?"day":"days")+" later)." : "";
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="3"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Your Best 90 Days · Progress</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f1e7;color:#2c2923;font:16px/1.5 system-ui;overflow-wrap:anywhere}main{max-width:910px;margin:6vh auto;padding:0 4%}header,small{font:600 13px/1.5 system-ui;letter-spacing:.06em;text-transform:uppercase;color:#96331e}h1,h2,b{font:normal 30px/1.17 Georgia,serif}h1{font-size:clamp(38px,6vw,66px);margin:22px 0}section,article{padding:21px;border:1px solid #d9d0bd;background:#fffcf6;border-radius:14px}section{background:#1e4237;color:white}section small{color:#f3e7cc}b{display:block;margin:8px 0;font-size:23px}div{display:grid;gap:10px;grid-template-columns:repeat(3,1fr);margin:16px 0}p{padding:14px 0;border-bottom:1px solid #d9d0bd}footer{font-size:14px;color:#655e53}@media(max-width:610px){div{grid-template-columns:1fr}article{padding:14px}}
</style><main><header>Build Both Worlds · ${s.phase==="closed"?"Quarter closed":s.plan?"Day "+Math.min(90,Math.max(0,s.day))+" of 90":"Your Best 90 Days"}</header>
<h1>${escape(title)}</h1>
<section><small>${heading}</small><b>${escape(step)}</b>${s.next&&s.phase!=="closed"?escape(s.next.date+" · "+s.next.time):""}</section>
${s.reminders.needsStopCheck?"<p>Check that your reminders have ended. Your calendar or reminder app can confirm this.</p>":""}
<div>${cards.map(([k,v])=>"<article><small>"+k+"</small><b>"+escape(v)+"</b></article>").join("")}</div>
${s.plan?`<article>
<small>Reported work · Rest excluded</small><b>${escape(reported)}</b>
${counts.done} done · ${counts.partial} partial · ${counts.blocked} blocked · ${counts.missed} missed · ${counts.rest} rest
<p>${escape(agreed)} ${unreportedDays} earlier ${unreportedDays===1?"date has":"dates have"} no daily report. ${escape(returned)}</p>
<small>Next conversation</small><b>${escape(summary.focus)}</b></article>`:""}
<h2>Recent check-ins</h2>${entries.slice(0,7).map(e=>"<p><small>"+escape(e.date)+" · "+escape(e.status)+"</small><br>"+escape(e.evidence)+"</p>").join("")||"<p>Your first confirmed check-in will appear here.</p>"}
<footer>Last read ${escape(new Date().toLocaleString())} · Local record · Keep the progress command running for updates.</footer></main></html>`;
  const temp=file+"."+process.pid+".tmp";
  writeFileSync(temp,html,{flag:"wx",mode:0o600});
  renameSync(temp,file);
  last=key;
}
render();
console.log("Open "+pathToFileURL(file).href+" locally. Ctrl+C stops updates.");
if(!process.argv.includes("--once")) setInterval(()=>{try {render()} catch(e){ console.error(e.message);process.exitCode=1;process.exit(1); }},1000);
