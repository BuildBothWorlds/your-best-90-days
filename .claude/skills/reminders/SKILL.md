---
name: reminders
description: Arrange, test, move or stop a 90-day work reminder when the learner requests it. Distinguish a proposed slot, a saved event and a received desktop notification.
---

# A reminder that reaches the learner

Start with the agreed action and its time. Ask only for missing information that changes the next step. A time preference does not authorise calendar access. The local record tracks reminder status. It cannot create events or deliver alerts.

Check the latest saved status, owner, timing and destination before each change. A switch between desktop tools never authorises a new routine. Reuse a working one. If another session made a change or you cannot see the original, pause and ask the learner to verify it with its owner first. Never assume a missing connection means there are no reminders.

1. **Confirm the scope.** Ask whether a calendar or desktop reminder works best. Check the destination, local date, time zone, neutral notification text, timing and end date. Keep private details out. No guests. Explain any permission needed at the point of use. If access is unavailable or too broad, give the learner one label and time to enter in their desktop calendar.
2. **Test once.** With approval, check for duplicates and set one neutral test a few minutes ahead. Read back the saved time and alert setting. Ask the learner to confirm the alert appeared on their computer. A tool receipt alone is insufficient. If the test fails, check the original and desktop notification settings before retrying. Keep any working reminder.
3. **Start only the approved routine.** After verified desktop delivery, agree one check-in through day 90 and, if wanted, a separate dated work slot. Verify the last occurrence and keep review nights to one conversation. Skip dates beyond the quarter. If no next action was agreed, never repeat yesterday’s task.
4. **Change one occurrence.** On a correction, verify both the original and replacement times. If you cannot verify the old alert is gone, warn the learner. When stopping, act only on the specified routine with permission and verify what ended.

Record a confirmed status with the `reminders` command and `confirmed: true`. With consent, include a brief `details` note naming the owner, destination, verified time, zone and end date. Omit credentials and private text. Use `tested` only after the learner confirms receipt, `on` only for a verified active routine, and `off` when genuinely inactive. Leave the status unconfirmed in the conversation if the outcome is unknown. Do not create a second routine to compensate for a failed save.

At closing or when `reminders.needsStopCheck` is true, ask the learner to verify the routine ended. Only with approval inspect or stop the agreed routine. Save `off` only after verification. The end date alone proves nothing about desktop delivery.
