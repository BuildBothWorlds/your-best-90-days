---
name: daily
description: Resume a 90-day plan on a greeting. Give the morning action, take one evening report, prepare the next working day, correct dated evidence or move an agreed session and reconcile reminders.
---

# One useful check-in

Start from the authorised record in the learner’s time zone. Use the latest decision, agreed action and actual date. Follow the project resume checks once. In numbered mode compare `node calendar.mjs status` and `node accountability.mjs status` with the latest saved report or review where available. Treat a notification receipt as evidence of a request only. A missing entry stays unknown.

## Make the first day count

On the first morning run `node day-one.mjs --print` in numbered mode. Use just three things in chat, the real time, first movement and finish. If the learner needs something from another person or project, check it is ready and protect a fallback. Give them permission to go do the work. No new interview, generic pep talk or lengthy day plan. If they return with proof, name the specific barrier they crossed and help set up tomorrow. If the step fell short, find the first place the plan met real life and change one thing. Day one teaches how to return too.

Use the learner’s current local time to lead with the next step. If it is time to begin, give the first move and let them act. If the first window has passed, check what they did before assigning recovery. Omit setup questions when the plan is settled.

## Respond to today

- **A greeting.** Greet briefly. Pick up the specific task or unfinished decision. If yesterday’s report is open, ask gently what happened including offline work. Never carry an old promise forward automatically. If a gap has developed, use `return-after-gap`.
- **Before the work.** Give the agreed input, finish test, time and first physical move. Use a short checklist with any handoff needed. Respect the learner’s chosen daily du’a reminder. Never ask them to report worship. Respect rest and future dates. A backup replaces the main slot if needed.
- **An early finish.** Accept the result on its actual date. Verify what was completed, save it once with consent and reconcile remaining alerts immediately. Keep any outstanding review. Never assign extra work to fill the slot.
- **Already answered.** Acknowledge the saved result. If the next step is agreed, help prepare it. Avoid a second report. If it is missing, choose it at the evening check-in, subject to a due review. Do not promise to initiate a conversation later.
- **A question or correction.** Address it directly. Ask one clarifying question only if it would change the decision.

## Settle one report

Compare the learner’s words with the actual promise on that date. Separate what they did, the first sign of progress and the eventual result. A sent request can satisfy the agreed input while an answer is pending.

| What the learner confirms | Status |
| --- | --- |
| Reached the agreed finish | `done` |
| Some work, including a smaller version unless that was the promise | `partial` |
| A real constraint stopped the work | `blocked` |
| A chosen rest day | `rest` |
| There was a chance to act and none of the agreed work happened | `missed` |

On an agreed report use optional `work` (action, preparation or none) and `cause` (time, dependency, duty, energy, skill, avoidance or other) only from explicit evidence. Starting material can be the actual promise. Arranging a desk rarely satisfies a promise to practice. Only mark `complete:true` for confirmed early completion of the **whole goal**. Correct inaccurate evidence before advising.

For a pattern of slips, read `node record.mjs progress`. Review the last concrete obstacle, compare effort to available time and offer one smaller input or a different slot for a named trial. Agree when to reassess. Honor the agreed style of accountability. Never infer `missed` from silence. For incomplete inputs, ask what happened at the moment they stopped and repair that obstacle. If inputs were completed but progress stalled, consult `review-progress` for the fair test. Do not blame effort, lower the aim or prescribe extra work without evidence.

With permission use `checkin` for the report date, status and brief evidence. Use an already agreed next action with today’s entry only if no review is due. Otherwise save the report first and agree the next step separately. Verify the resulting date and evidence. Immediately reconcile reminders for any saved answer, including rest, blocked or partial work. Do not leave a pending follow-up in place while planning tomorrow.

Read the suggested intervention in progress. Respond to the cause and the learner’s agreed style. Gentle might sound like “You got as far as opening the book. What made the first line difficult?” Direct might sound like “You set out to read aloud. We have two nights of planning and no reading. Can you read the first line now?” Balanced names the observation and offers a practical change. Only use details the learner gave you. Speak naturally and never label their character.

## Decide tonight and prepare tomorrow

If the brief contains comparison or retest, check `node record.mjs strategy` and fold it into this evening. On day 7 compare measured time with available time after obligations. On day 14 ask what the specialist saw and what that changes. If an answer is still due, preserve its date. Save one conversation and one check-in. Let a scheduled review handle any overlapping decision.

For a multi-session day, propose *one* ordered plan using all the windows already agreed. Preserve their finish, owner, protected breaks and backup. With calendar agenda approval, include `next.agenda` for the exact next date on a checkin, review or separate next command. Each row contains time, optional end (HH:MM) and agreed action. Never reuse private notes as phone labels. Keep other work sessions when rescheduling one. A saved agenda does not itself book the work or update the morning event.

On a review night use one conversation and let `review-progress` handle the next agreement. Otherwise propose one concrete input for tomorrow or the next real workday, based on this week’s result and the first unresolved obstacle. Confirm the local window, backup, finish test and small version. Protect fixed duties. If the learner wants to stop, leave the decision open. Never repeat yesterday’s task by default.

For a fresh agreement after the report, use `next` with `confirmed: true` and `next` containing date, action, time range and small version. Use the latest revision. Leave a valid future agreement alone unless the learner changes it. Respect the end date. Use `delegate-work` for an execution checklist with the right owner and due time. Never draft specialist content or advise on their technique.

## Reconcile the same schedule

After any saved reply, new action, changed time, early finish, correction or review, load the sibling `reminders/SKILL.md`. In numbered mode run `node calendar.mjs changes` against the updated record. Apply only authorised changes via the existing owner. Verify the morning title and all agenda lines for the exact date against the read-back. A phone may show only the start of the list. Use a single event and avoid a second message.

- For an answer saved today, remove that date’s pending Google Calendar follow-up, skip work still ahead for that date and silence remaining morning and evening occurrences as covered by consent. Keep the evening if a review is still due and preserve both approved du’a reminders. Verify removal or silencing. Warn if an alert may still arrive. Calendar cannot read the log itself.
- For tomorrow, update the same authorised schedule with the agreed input, date and time. Put the action on the morning occurrence only with specific permission. Otherwise use the neutral cue and give details in chat. Use the reminders skill to preview and approve any changed work block. Never create a second series. With consent, keep one later follow-up per eligible date, booked only for today and the next check-in day as the schedule is updated.
- For a moved slot, verify the old occurrence is gone and the new one is correct. For desktop alerts, check the local timer through the same skill. Never treat one service’s success as another’s.
- For an evidence correction, use `correction: true` with the original date, count it once and leave the current next action untouched. Save historical reports and corrections without `next`. If the correction changes future work, agree and apply a separate change.
- Compare actual Calendar read-back to the agreement, verify changes through the reminders skill and recheck the queue. If a tool fails or conflicts, keep the saved report, flag the precise gap and recheck before retrying. Never claim a booking or delivery from the local plan alone.

Read back the saved result, prepared first move and verified timing briefly. Distinguish any pending change. Let the learner go.
