---
name: reminders
description: Close the interview with dated calendar work, set up approved desktop check-ins, follow up once after silence, move or stop alerts, and reconcile a gap on return.
---

# Put it on the calendar

At the end of the interview, after the learner agrees to the plan, **offer to do the scheduling yourself**. Do not wait for “remind me.” Ask one question at a time, use known details and stop for each decision. Keep technical instructions out of chat. The learner should never need to paste another command.

Start from the latest record. In numbered mode run `node accountability.mjs status` and read the plan. Check existing alerts and their owner, including website or external routines. Do not create a second routine when switching AIs. Leave a working external reminder in place until a replacement has been tested. A declined permission ends that offer.

## Protect time first

1. Show the actual next action, date, start and finish, time zone, backup, check-in and review time. Check duties, local salah, work shifts, sleep and the learner’s own calendar. If the task fits today, help them do it now. Detail only the coming week. Protect the recurring time for work even when the specific action will change.
2. Offer a specific booking. “Can I put ‘Focus time’ on your personal calendar this Thursday from 7 to 7:20 pm?” Confirm the date, destination, time zone and any additional blocks. Use the narrowest available permission, check conflicts and duplicates, keep the event private and add no guests. Leave default alerts off unless agreed. With approval create the agreed events and read them back. If a calendar has its own default reminders, check them too.
3. Without a connected calendar, offer to create a private calendar file. In numbered mode run `node accountability.mjs calendar` with an approved list of one to seven upcoming blocks, one per date. Example input is `{"revision":1,"confirmed":true,"blocks":[{"date":"2027-01-02","start":"19:00","end":"19:20"}]}`. Give the learner the returned file to open once in their calendar. Verify the imported times and default alerts with them. An export alone proves no booking. If declined or unavailable, give exact details for a manual entry. Never claim an unverified booking.

## Offer the check-in before saying goodbye

Use a concrete choice. “Would you like a desktop check-in at 8:30 pm on your study days?” Then, if wanted, “If you haven’t checked in after 30 minutes, would one gentle follow-up help?” Confirm the actual days, zone, grace period and last date. Keep evenings clear after the agreed window. A weekly or milestone review replaces the usual check-in on a scheduled day. Confirm that review day is included if desired. Offer dated work alerts only when wanted. No private text appears on screen.

Explain that a small local timer checks this folder about every five minutes while they’re signed in, including after the chat closes. The computer needs to be awake, notifications allowed and the folder left in place. The timer reads the saved log. It cannot read unsaved chats or send a personal AI reply. No network or calendar access is needed for this timer. The coach picks up the conversation when the learner comes back.

In numbered mode use `node accountability.mjs COMMAND` with one JSON object on standard input. Read status first and use its latest numeric revision for each change. Treat these as examples only. Never assume approval, receipt or the sample times.

1. **Preview first.** Use `preview` with `{"schedule":{"days":[1,2,3,4,5],"time":"20:30","followupMinutes":30}}`. Sunday is 0 and Saturday is 6. Use local 24-hour times. Use 0 for no follow-up, otherwise 15 to 180 minutes. Optionally include `work` inside the schedule with the same dated block format as the calendar file. The dates, last check-in and day 90 in the preview set the limits. Check for conflicts. The preview changes nothing.
2. **Test once.** Ask to send one neutral test now. Only after permission, use `test` with `{"revision":1,"confirmed":true}`. Ask “Did you see the test reminder on this computer?” Wait. A successful command only means the system accepted the request. A pending test can be resumed from status. If it failed, check desktop settings and cancel the pending test with permission before retrying.
3. **Get approval to run in the background.** Once the learner confirms receipt, read back the exact schedule and ask to turn it on. Use `enable` with the approved schedule and latest revision, for example `{"revision":2,"confirmed":true,"received":true,"background":true,"followup":true,"schedule":{"days":[1,2,3,4,5],"time":"20:30","followupMinutes":30}}`. Only set followup true after separate agreement. Otherwise set it false and use zero minutes. Verify `status` returns the right dates and zone, desktop ownership, alerts on and registration running. If registration is unverified, say so. Check the original and offer cleanup before retrying. Never bypass a refusal or change global permissions.
4. **Explain the result.** State the booked work, who owns it, the next alert, what happens if they say nothing and what remains unverified. Finish with their first useful task. If they decline, continue coaching with alerts off. Do not make permission a condition of starting.

## When the clock runs

The scheduler runs `tick`. A report or review saved for that local date suppresses alerts. A partial, blocked, rest or missed day is an answer. Only a successfully requested check-in or review can lead to a follow-up. A short delivery window avoids late reminders after sleep. No catch-up alerts. A missing or unreadable entry never becomes a missed task. The timer sends no more alerts after day 90 or close.

On return, compare `unanswered` and `lastRequest` with the latest saved evidence. If still unanswered, ask once. “I don’t see an update for Thursday. What happened, including anything you did away from here?” Use the return-after-gap skill when helpful. Offer the smallest useful next step in a real time slot. Avoid guesses and guilt. If the learner already answered, acknowledge the actual result.

## Changes and stopping

- Adjust an upcoming work alert with `move`, for example `{"revision":9,"confirmed":true,"date":"2027-01-02","replacement":{"date":"2027-01-03","start":"19:00","end":"19:20"}}`. A null replacement cancels that alert. Verify the new time and removal of the old one. Separately update the agreed action and calendar with permission. A desktop change cannot edit an imported calendar event.
- On request, at close, before moving the folder or replacing the runtime, or if `needsStopCheck` is true, ask to remove this folder’s timer. Use `stop` with `{"revision":9,"confirmed":true}` and verify registration is absent. Stop can also cancel a pending test. A failed removal leaves local alerts paused. Check status, say what remains, and resolve that registration before starting another. To change recurring times, preview, then stop and re-test with permission. No automatic renewal.
- Journal mode, missing desktop permission or unsupported scheduler? Help set a normal calendar reminder, with permission, and verify the actual alert separately. A fixed calendar alarm cannot detect silence. Keep conditional follow-ups off. Use `node record.mjs reminders` only for external status in numbered mode, with the latest revision, explicit confirmation and verified details. Use tested after receipt, on after verification and off after removal. Record status in the same journal in journal mode.
