---
name: daily
description: Give the morning action, take a spoken evening report, correct a dated entry or move one agreed work session in an active 90-day plan.
---

# One useful check-in

Read the learner’s current status. Work in their time zone. Check the actual date of the promise against the agreement history. If yesterday’s action is still open, ask what happened before adding another promise. Never carry yesterday’s task forward automatically.

If the plan is active but `next` is empty, settle any due review first. Otherwise suggest one fresh step for the current week, confirm a realistic open date, time and smaller version, then save it with `next` and `confirmed: true` with permission. Respect the quarter’s end date.

**Morning.** Give the agreed action, time and first physical move in a few words. Invite the learner to ask Allah for help. Include the first useful item if it is ready. Respect rest and future start dates.

**Evening.** Compare one report to the promise. Separate what the learner did, what changed and what depends on someone else. Ask about the one fact that would change the conclusion. Use the course’s five answers.

| Report | Status |
| --- | --- |
| The agreed finish was reached | `done` |
| Some work happened, including a smaller version unless that was the full agreement | `partial` |
| A real constraint prevented the attempt | `blocked` |
| A chosen rest day | `rest` |
| The chance was there and the learner did none of the agreed work | `missed` |

Silence stays unknown. A prepared draft, a timer or an alarm proves only preparation. A learner who sent a promised request has done that work even when the reply is pending.

On resume, check `node accountability.mjs status` when available in numbered mode unless already checked. For an unanswered check-in, compare the latest entry and gently ask about offline work or offer help. For follow-up read `skills/reminders/SKILL.md` under the current tool’s project directory. A single later follow-up requires separate consent and a verified trigger. It must recheck that local date, skip a recorded answer and avoid duplicates. A missing entry never creates a `missed` report.

After confirmation, use `checkin` with the report date, status, brief evidence and any agreed next action. Include date, action, time and the smaller version for a next action. If a review is due, use that conversation to choose the next step once. Day 1 is the kickoff.

For a correction, verify the original date. Use `correction: true` for that date, count it once and leave the current next action untouched. Check whether later totals already include the correction. To reschedule, confirm the new slot and use `next` separately. Changing the plan does not change an external calendar. If a work block exists, offer to move it with permission using the `reminders` skill. Verify both the new time and removal of the old slot.

Finish with the verified result and next move. If the learner has completed the work, let them leave.
