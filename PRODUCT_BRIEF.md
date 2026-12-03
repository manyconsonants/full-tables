# Full tables: product brief
**In one line:** Gets everyone at a large seated event into full tables with the people they asked for, without the organiser matching them by hand.

## Problem
Organisers of large seated events with tables of 10 can't get everyone into full, workable tables. A typical event has about 200 attendees, so about 20 tables (my estimate from running past events, not yet checked against a sign-up count). Attendees self-assign in a shared sheet that allows partial, overfilled and duplicate tables, and lets people be removed without noticing. The organiser then matches leftovers and splits groups by hand (by my guess several hours, not yet measured), and attendees don't know who they're sitting with.

## Evidence
- You've run this sign-up yourself and seen partial tables, overfilled tables, extra tables, people with no group, duplicates and silent deletions.
- Event size: about 200 people (about 20 tables of 10). This is my estimate from running past events, not a checked figure; I'll confirm it against last event's final sign-up count.
- Not checked yet: how long the clean-up takes. "Several hours" is a guess, not a measurement; I'll log my time on the next event.

## Success
- **Metric:** Hours the organiser spends fixing assignments by hand before the event.
- **Today:** Not measured. "Several hours" is a guess; I'll log it on the next event.
- **Target:** Under 30 minutes next event, all ~20 tables at exactly 10, nobody without a table.
- **Must not get worse:**
  - Share of attendees seated with at least one person they asked for. There is no baseline (the old sheet never recorded who people asked for), so the first event uses 90% as an aim, not a floor. The 90% is my own call, not measured evidence. If a plan comes in below 90%, I look through the flagged people before sending, but I don't stop the event over it; I note the real number and use it as the baseline next time. How to check: the tool shows this count on the plan before it is sent.
  - Nobody seated with someone they asked to avoid. This one is a hard floor. How to check: the tool checks every table against the avoid list before anything is sent and blocks sending if the count is above zero.

## Riskiest bet
Attendees will accept being placed, with their group merged or split, as long as they sit with people they asked for.
- **Test:** Ask 5 past attendees to list who they'd want to sit with. Then, using their answers and last event's sheet, hand-make a plan of 10s and show each person their table. Ask if they'd change tables.
- **Pass mark:** 4 of 5 accept without asking to move.
- **Result:** not run yet

## First version
One automatic plan, one chance for attendees to ask for a change, and the organiser's own manual edits. No automatic re-pack.

**Seating rule:** seats come first. Everyone gets a seat and every table has exactly 10 (if the total isn't a multiple of 10, the last table holds the remainder). Requests give way when they have to: a group of 13 is split 7/6, both halves are seated, and the split is flagged with the reason. "Flagged" never means unseated.

1. As the organiser, I set up the form with an event name (shown to attendees), tables of 10, a sign-up deadline and a review deadline, and upload a CSV of everyone in the department who is invited (not all will attend): a name column and an optional email column. Done when I can see a responses list with one row per email and a live count (e.g. "187 signed up, 19 tables needed").
2. As an attendee, I give my name and my own email, then the names of who I want to sit with (up to 9 people, one table's worth) and anyone to avoid. Nobody else's email is asked for; mine is only used to update my answers and to tell me my table in later rounds. As I type each name, including my own, the AI searches the invite list and recommends matching names before I click Sign up. My own name must be picked from the invite list (once a list is uploaded), so every sign-up belongs to exactly one invitee. For tablemates and people to avoid I can pick a recommendation or keep what I typed (override); there is no warning page after Sign up. Picking someone from the invite list as a tablemate also signs them up: they get a seat and their own table message, even if they never fill in the form themselves. When several invitees match what I typed (e.g. "Grace"), the form asks "Which Grace?", says how many match if not all are shown, and tells me that keeping just "Grace" may mean I can't be seated with them; keeping it is still allowed. Nobody can be signed up twice: if the invitee I pick as myself has already filled in the form with another email, the form tells me before I submit and refuses the sign-up, and I'm told to use that email or contact the organiser. (Being picked as someone else's tablemate doesn't count: filling in the form myself then just adds my own answers.) Done when my answers are stored separately from the seating, a second sign-up with my email updates my row instead of adding a new one, and every name I picked is tied to one person on the invite list.
3. As the organiser, I click Make plan. Done when every attendee has a seat, every table has 10 (except a remainder table), and every split group or unmet request is flagged with the reason. Everyone picked from the invite list as someone's tablemate is seated too, whether or not they filled in the form, so a picked name always counts as a request for a person at the event. A name kept as typed uses the AI match made at sign-up against people already signed up. There is no AI at plan time. A group is everyone linked by a request in either direction (Ann asks for Bo, Bo asks for Cy: one group of three). I can make a plan at any time, with a warning while sign-up is still open, and making it again replaces it until it's sent to attendees. The 90% share is counted over people who typed at least one sit-with name, including names that could not be matched.
4. As an attendee, I get my table and tablemates with one "Request a change" link, open until the review deadline (aim: about 2 days). Done when any request I send shows up in the organiser's list. No reply is needed if I'm happy, so there's nothing else to track.
5. As the organiser, I see change requests in one list, move people by hand, and send the final plan. Done when everyone has their final table and tablemates and the avoid check shows zero.

**Build decisions:**
- Small web app: Node + TypeScript, a SQLite file for storage, pages rendered on the server. Runs on the organiser's laptop for now; hosting so attendees can reach the form comes later.
- One event at a time, one organiser. Organiser pages are reached by a private link with a random key; no accounts or passwords.
- Each attendee may name up to 9 people to sit with (one full table's worth).
- Attendees type tablemates and people to avoid as plain names. Only the person signing up gives an email.
- The sign-up form opens once the organiser saves the setup and closes at the sign-up deadline. Up to 20 people to avoid, as a limit against misuse only.
- Name recommendations and matching use AI: OpenCode Go with the DeepSeek V4.1 Flash model, using the organiser's own OpenCode Go key from a git-ignored .env file. Recommendations come from the invite list and appear on the form while the person types. If the AI is unavailable, sign-up still works.
- The organiser uploads the invite list as a CSV. Uploading again replaces it.
- Messages to attendees (the first plan and the final plan) are sent by email through a transactional email API (Resend), with the organiser's API key in the git-ignored .env file. Without a key, messages are kept in an outbox on the organiser's pages and not sent, so the rest still works.
- Each attendee is identified by a personal link with a long random token; opening it shows their table and the change form, with nothing to type to identify themselves. Anyone they forward it to could ask on their behalf, which is accepted for seating.
- The change window opens when the organiser clicks "Send plan" (the plan locks then; making it again is no longer possible) and closes at the review deadline set at setup. Sending later than 2 days before the review deadline shortens the window, so the page warns; once the review deadline has passed, the first plan can't be sent.
- Change requests are free text, up to 5 per person. The organiser moves people one at a time (to another table, or off the plan); every move is logged. The review page shows each person's overall change since the first plan, with no times ("Daniel Ng: table 19 → table 2"); moves that cancel out (19 → 1, then back to 19) aren't shown. A request can be marked done or "not possible" with a reason, which goes in that person's final message.
- Every table has 10 seats (the setup keeps a "People per table" box, defaulting to 10). After manual moves, a table with fewer people than seats is fine and isn't flagged; a table with more people than seats is shown in red.
- "Send final plan" is blocked while avoid conflicts are above 0, anyone signed up has no table (a late sign-up must be seated, or removed), or any table has more people than seats. Requests still open and a change window still open only warn. Sending the final plan closes the change window and locks all edits.
- The final message tells each person if their table changed since the first plan, answers each of their requests, and tells anyone removed that they're no longer on the plan, so nobody silently drops off.
- Make plan packs groups into tables, then improves the seating with swaps and simulated annealing. Annealing is seeded and runs a fixed number of steps, so the same sign-ups always give the same plan. It puts "seated with someone they asked for" ahead of keeping groups whole, so it can split a few more groups, and these are flagged. It takes about 0.2 s for 200 people. The comparison behind this choice is in experiments/REPORT.md.

**Why the change step stays:** It's a single link on the message attendees already get, not a second planning pass. It only adds a change list and manual swaps. It keeps attendees' say in where they sit, which is the riskiest bet. If even this proves too much to build, the fallback is the same message with "reply to this email to ask for a change".

## Walkthrough
1. You open a sign-up form, set tables of 10, a sign-up deadline and a review deadline, and upload the department's invite list.
2. About 200 attendees give their name and email, then the names of who they want to sit with and optionally who to avoid. As they type, the AI recommends matching names from the department's invite list; they must pick their own name, and for others they pick one or keep what they typed. Picking a colleague as a tablemate signs that colleague up too. Signing up again with the same email updates their answers, and the same person can't be signed up twice.
3. After the deadline, "Make plan" seats everyone at ~20 tables of 10, keeps groups together where they fit, and flags splits and unmet requests.
4. Each attendee gets their table and tablemates with a "Request a change" link, open until the review deadline. No reply is needed if they're happy.
5. You see change requests in one list and swap people between tables by hand (no automatic re-pack). The tool shows each table's count and the avoid check as you go.
6. You click "Send final plan" and everyone gets their final table and tablemates. No further rounds.

If it goes wrong: split groups and unmet requests show in amber with the reason ("group of 13 split 7/6"), but everyone stays seated. A change request you can't meet without breaking another table or an avoid rule stays where it is: you mark it "not possible", the person keeps their original table, and the final message tells them why. Someone removed or edited by mistake is logged and the person is told, so nobody silently drops off. If seats run short you see how many have none before anything is sent.

## Not building
- Automatic re-packing after change requests; changes are made by hand.
- Tracking "looks good" replies or chasing people who don't respond.
- Reminders or chasing people who haven't signed up.
- Anything beyond who sits where, such as payments or dietary needs.
- A second review round, or attendees picking their own slots.

## Open questions
- How long the clean-up takes today, which is still a guess.
- Is ~200 right? Confirm against last event's final sign-up count.
- Is 90% the right aim? It's my call; replace it with the real number after the first event.
- How many change requests to expect from ~200 people, and whether handling them by hand still fits in 30 minutes.
- Whether 4 of 5 holds once real attendees see a plan made for them.
- Whether DeepSeek V4.1 Flash recommends the right invitees from what people type (nicknames, typos, initials), and how often people override instead of picking.
- How many people signed up by a colleague (picked as a tablemate) don't actually come, and whether that leaves empty seats on the day.
