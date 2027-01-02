# Optional desktop reminder fallback

Use this only for an approved, local-only routine with the numbered record. Check both calendar.mjs and accountability.mjs status first. Do not duplicate Google Calendar phone reminders. Use the latest revision for each write.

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

- Use up to 90 non-overlapping dated work sessions. Several can share a date. Each entry contains only `date`, `start` and `end`, as in `{"date":"2027-01-02","start":"10:00","end":"12:00"}`. A desktop alert is neutral. For an approved silent export, use `calendar` with the latest revision, confirmed true and a `blocks` list in this format. The file needs manual import and provides no proof of delivery.
- Adjust an upcoming work alert with `move`, for example `{"revision":9,"confirmed":true,"date":"2027-01-02","start":"17:45","replacement":{"date":"2027-01-03","start":"19:00","end":"19:20"}}`. The original start selects the exact session. A null replacement cancels that alert. Verify the new time and removal of the old one. Separately update the agreed action and calendar with permission. A desktop change cannot edit an imported calendar event.
- On request, at close, before moving the folder or replacing the runtime, or if `needsStopCheck` is true, ask to remove this folder’s timer. Use `stop` with `{"revision":9,"confirmed":true}` and verify registration is absent. Stop can also cancel a pending test. A failed removal leaves local alerts paused. Check status, say what remains, and resolve that registration before starting another. To change recurring times, preview, then stop and re-test with permission. No automatic renewal.
