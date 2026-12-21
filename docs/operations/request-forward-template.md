# Request-forward template

Every request gets forwarded to the church contact (Rocco) by hand, in one fixed format.
The "ACTION NEEDED: new court request" email already contains it, filled in.

## What to do

1. Open the email and read the Message line. It is the renter's own words, so remove any phone number or email in it.
2. Copy everything between `--- FORWARD TO THE CHURCH ---` and `--- END ---` and paste it into a message to Rocco. Leave the rest unchanged.
3. When Rocco answers, click **Confirm** or **Decline** in Super Admin straight away.

Copy the block rather than forwarding the whole email. The rest of the email has the renter's
full name, email and phone.

## Format

```
--- FORWARD TO THE CHURCH ---
Name:       Sam
Date:       Saturday, November 28, 2026
Time:       8:00 AM–10:00 AM PT
Hours:      2
Activity:   Pickup run
Message:    Ten of us, half court is fine.
Insurance:  First Presbyterian Church of Hollywood must be listed as an additional insured on the renter's policy.
--- END ---
```

- **Name** is the renter's first name only.
- **Message** is exactly what the renter typed.
- A blank name or activity shows `Not given`, and a blank message shows `None`.
- **Insurance** appears while the venue is set to require insurance. FPCH is.

The format is built in `src/services/bookingRequestEmailService.ts` and checked by a test. If you
change one, change this page too.

## The answer clock

- **Starts** when the request is saved, which is when the renter presses send. It does not start when you read
  the email or forward it.
- **Stops** when you click Confirm or Decline in Super Admin. Rocco's reply does not stop it, so a
  late click makes the time look worse than it was.
- **Goal:** 1 to 2 hours, and 4 is good. This is internal. Renters are told 24 hours.

See [request-metrics.md](request-metrics.md) for reading the median.
