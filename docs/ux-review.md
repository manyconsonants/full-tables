# UX, accessibility and visual review

Reviewed 3 Dec 2026, using the seeded sample data (187 sign-ups, 19 tables, 34 flags). I checked each page in the browser at desktop width and at 375px, and used the keyboard on the sign-up form. Contrast figures are WCAG ratios worked out from the CSS colour variables.

All proposed fixes stay inside `src/views.ts` (markup, CSS, inline scripts) and wording, plus tests. None of them change routes, data or planner logic.

**Status:** all high and medium findings (H1–H7, M1–M5) are fixed; see [Before and after](#before-and-after) at the end. The low findings (L1–L3) are not done, except L3, which H3 covered.

## What already works

- Text colours pass AA everywhere: muted grey on white is 4.98:1, amber on its tint is 5.06:1, red is 6.57:1 and the accent blue is 6.47:1.
- The suggestion chips, "Keep …" and "+ Add another person" are real `<button>`s, so you can reach them with Tab and press them with Enter or Space. The browser's default focus ring shows on all of them.
- The pages don't scroll sideways at 375px. Only the responses table scrolls, inside its own box.
- Error messages are in text, not only shown by a red border. Flags explain the reason in words, not only in colour.

## Findings, ranked by impact

Each finding has an ID, the WCAG 2.2 criterion it fails (if any), and a proposed fix. "S/M/L" is a rough size.

### High

**H1. The responses list is announced again every 15 seconds** (WCAG 4.1.3, 2.2.2)
The whole `#responses` block (the count plus a 187-row table) is `aria-live="polite"`. The page reloads it every 15 s with `innerHTML`, so a screen reader starts reading the table again, even when nothing has changed.
*Fix:* remove `aria-live` from the table. Keep a small `role="status"` holding only the count (for example "187 signed up, 19 tables needed"), and update it only when the count changes. Skip the swap when the HTML is the same. (S)

**H2. Picking a suggestion or "Keep …" sends keyboard focus back to the top of the page** (2.4.3)
The chips are removed when you press one, so focus falls to `<body>`. I checked this: after pressing Enter on "Grace Lee", `document.activeElement` was `BODY`. Keyboard and screen reader users lose their place halfway down the form.
*Fix:* after a pick or keep, put focus back in that name box. (S)

**H3. Error messages aren't tied to their fields** (3.3.1, 1.3.1, 4.1.2)
On a failed sign-up, inputs have no `aria-invalid` or `aria-describedby`. Focus stays at the top, the page title doesn't change, and nothing sums up what went wrong. A screen reader user just hears "Sign up" again. The organiser setup form has the same problem.
*Fix:*
- Give each error an `id`, and add `aria-invalid="true"` and `aria-describedby` to its input. For the name lists, put them on the group.
- On the sign-up form, add an error summary at the top ("Please fix 2 things", with links to the fields) and move focus to it.
- Start the page title with "Error: ".
(M)

**H4. Without JavaScript, people can name only 3 tablemates, not 9** (no WCAG failure, but the form is meant to work without JS)
"+ Add another person" is `hidden` until JS runs. Without JS, the form shows 3 sit-with boxes and 1 avoid box. Someone can only get more by submitting and coming back.
*Fix:* render all 9 sit-with boxes on the server. When JS runs, it hides the empty ones after the first 3 and shows the add button, so the page looks the same as now. For avoid boxes I suggest 3 without JS rather than all 20, since 20 is only a limit against misuse. **Needs your call: is 3 avoid boxes without JS enough?** (S)

**H5. Field and chip borders are too faint to see** (1.4.11 non-text contrast)
Input borders and the "Keep" chip border use `--line` `#e2e5ea`, which is 1.26:1 on white against a 3:1 minimum. Empty name boxes nearly disappear, especially on a phone in sunlight.
*Fix:* add a `--field-line: #868d98` colour (3.35:1 on white, 3.15:1 on the page background) for input and chip borders. Keep the faint `--line` for card and table rules, which are decoration. (S)

**H6. The repeated name boxes all sound the same, and the groups have no labels** (1.3.1, 2.4.6, 2.5.3)
Each sit-with box is announced as "Someone to sit with", with nothing to tell box 2 from box 3. The question "Who do you want to sit with?" is a `<span>`, not a group label. The hints ("Optional, up to 9 people…") aren't linked to the boxes. "Your name" is visible but isn't a `<label>`, so the box only has an `aria-label`.
*Fix:*
- Wrap each list in a `<fieldset>` with the question as its `<legend>` (styled to look as it does now), and point the fieldset's `aria-describedby` at the hint.
- Number each box's accessible name ("Person 1 to sit with", "Person 2 to sit with", "Person 1 to avoid"). The script renumbers when "Add another person" adds a box.
- Make "Your name" a real `<label for>`.
(M)

**H7. Suggestions are announced noisily, and the chips lack context** (4.1.3, 1.3.1)
The whole suggestion area is a live region, so screen readers hear "Looking up…", then the full row of chip labels, and the area is cleared on every keystroke. The chips aren't grouped, so a lone "Grace Lee" button doesn't say which box it's for.
*Fix:*
- Give each box one visually hidden status line that announces only the result, for example "3 suggestions from the invite list. Tab to choose one." or "Not on the invite list. We'll keep what you typed." or "Picked Grace Lee from the invite list."
- Give the chip row `role="group"` with the label "Suggestions for Grace".
- Don't announce "Looking up…".
(M)

### Medium

**M1. On the plan page, 34 flags are spread across 19 table cards** (usability)
To find the problems, the organiser has to scroll the whole page. At 375px it's 10,000px long. The summary says "34 flags" but doesn't list them, and nothing in the seat list marks which person a flag is about.
*Fix:*
- Add a "Flags (34)" box under the summary, grouped by table, where each table name links to `#table-n`.
- Show "2 flags" next to the heading of any flagged table card. Cards with no flags stay plain.
- Put a red "avoid conflict" flag first and label it in words as well as colour.
(M)

**M2. The responses table is hard to use at 187 rows** (usability, 2.1.1)
There's no way to find a person, the column headers scroll out of view, and at 375px the table is 492px wide inside a 301px box. That box can't be scrolled with the keyboard because it can't take focus.
*Fix:*
- Add a "Find a name" filter box. It's JS only, and it re-applies after each 15 s refresh.
- Make the header row sticky.
- Make the scroll box `tabindex="0"` with `role="region"` and an `aria-label`.
- Below 560px, also hide the "Signed up" column (only "Email" is hidden now), so the table fits without scrolling.
(M)

**M3. The organiser page doesn't show the two things the organiser does next**
The link to share is shown as a muted "/signup" path, not a full address someone could paste into an email. "Seating plan" is buried in that same grey line.
*Fix:* add a short bar under the page heading:
- "Sign-up form to share: http://…/signup", plus a Copy button. JS fills in the full address; without JS the path still shows.
- A clear "Seating plan →" link.
(S)

**M4. Focus and link styles aren't consistent** (2.4.7, visual)
Focus relies on browser defaults, which look different on blue buttons, chips and inputs. Links use the browser's default blue and visited purple, not the accent colour.
*Fix:* use one `:focus-visible` style everywhere (3px accent outline, 2px offset), and set the link colour to `--accent`. (S)

**M5. Small screen-reader gaps on the organiser page** (1.1.1, 4.1.2)
- The "Or paste the CSV text" textarea has no label.
- The ✓ mark in the responses list has only a `title`, so screen readers read "check mark".
*Fix:* label the textarea, and add visually hidden "(picked from the invite list)" text next to the ✓. (S)

### Low

**L1. Wording isn't always plain.** Proposed changes:

| Where | Now | Proposed |
|---|---|---|
| Sign-up intro | "Already signed up? Send this again with the same email to change your answers." | "Already signed up? Fill this in again with the same email and we'll replace your earlier answers." |
| Setup form | "Review deadline", with no explanation | Add a hint: "After this, attendees can't ask to change tables." |
| Plan summary | "Avoid conflicts: 0" | "Seated with someone they asked to avoid: 0" |
| Responses list | "(not signed up then)", "(not checked)" | A one-line key under the count: "✓ picked from the invite list · amber: couldn't be matched to one person" |
| Done page | "sign up again with the same email" | Make it a link to the form |

**L2. The Save button looks like a field on desktop.** It stretches across a grid cell. *Fix:* give it its natural width and line it up with the bottom of the inputs. (S)

**L3. The email hint appears below the email error.** *Fix:* put the hint before the error, and link both to the input. This is covered by H3.

## Not proposed

- Turning the responses table into cards on phones. The organiser works on a laptop (see the brief), so hiding columns (M2) is enough.
- Changing flag wording, such as the repeated "(table 1)" inside table 1's card. That text comes from `src/planner.ts`, which the graph-planner session owns.
- A skip link. Each page has a single main area, with headings to jump between.

## Before and after

Fixed 3 Dec 2026 in six commits, all in `src/views.ts` plus tests. Tests went from 89 to 92, and the new ones check the labels, aria attributes and live regions. I checked each change in the browser at desktop width and at 375px.

| ID | Before | After | Commit |
|---|---|---|---|
| H5 | Field and chip borders were 1.26:1. | New `--field-line` colour: 3.35:1 on white. | 8c91254 |
| M4 | Browser-default focus rings and link colours. | One `:focus-visible` style everywhere (3px accent outline; dark on blue buttons), and links in the accent blue. | 8c91254 |
| H1 | The 187-row table was a live region, read out again every 15 s. | No live table. A hidden `role="status"` line reads the new count, only when it changes, and the table is left alone if nothing changed. | b2c25d6 |
| M2 | No search. Headers scrolled away. At 375px the table was 492px wide in a 301px box that couldn't take keyboard focus. | A "Find a name" box (JS only, shows "8 of 187 shown", still applied after refreshes). The header row stays at the top on desktop. The scroll box is a labelled, focusable region. Below 560px "Signed up" is also hidden, so the table fits: 301px in 301px. | b2c25d6 |
| M3 | The share link was a muted "/signup", and "Seating plan" was buried in the setup card. | A "Next steps" bar under the heading shows the full address (for example `http://localhost:3013/signup`), a Copy link button, and "Seating plan →". | b2c25d6 |
| M5 | The paste-CSV box had no label, and ✓ was read out as "check mark". | The textarea is labelled by "Or paste the CSV text". The ✓ is hidden from screen readers, which hear "(picked from the invite list)" instead. | b2c25d6 |
| H3, L3 | Errors were plain text after the input. Nothing was marked invalid, and the title didn't change. | Every field has a real `<label for>`. Hint and error are linked with `aria-describedby`, and a field with an error gets `aria-invalid="true"`. The title starts "Error: ". On the sign-up form, an error summary ("Please fix these 2 things") with links to each field appears at the top and gets focus. The email hint now comes before the box. | 28d5bdb, d94624e |
| H6 | Three identical "Someone to sit with" boxes, the questions were plain `<span>`s, and "Your name" had no real label. | Each list is a `<fieldset>` with its question as the `<legend>` and its hint and error linked. Boxes read "Person 1 to sit with", "Person 2 to sit with" and so on, and new ones keep the numbering. "+ Add another person" says which list it adds to. | d94624e |
| H4 | Without JS: 3 sit-with boxes and 1 avoid box. | Without JS: all 9 sit-with boxes and 3 avoid boxes. With JS the script trims the empty ones, so it looks as before (3 and 1). | d94624e |
| H2 | Picking a chip or "Keep …" sent focus to `<body>`. | Focus goes back to that name box. Checked: after Tab and Enter on "Grace Lee", focus is on `#want-1`. | fbc65af |
| H7 | Each suggestion area was a live region: "Looking up…", then every chip, then cleared on each keystroke. | One hidden status line for the form says, for example, "3 suggestions from the invite list. Press Tab to choose, or keep typing." or "Grace Lee is on the invite list." The chip row is a group labelled "Suggestions for “Grace”". | fbc65af |
| M1 | 34 flags spread across 19 cards, and "34 flags" was plain text. | A "Flags: 34 flags at 18 tables" box links to each flagged table, with its count. Each card shows a "2 flags" badge, red if there's an avoid conflict. Avoid-conflict flags come first and start "Avoid conflict:". "34 flags" in the summary links to the box. | c616124 |

Still open:
- L1, plainer wording (for example "Avoid conflicts" and an explanation for "Review deadline").
- L2, the full-width Save button on desktop.
- With 18 of 19 sample tables flagged, the flag box mostly lists every table. If that holds with real data, sorting it by number of flags, or showing only unmet requests and avoid conflicts, might help more.
- I tested with keyboard and in the browser, not with an actual screen reader (NVDA or VoiceOver).

## Round 2: design critique (/impeccable critique)

On 3 Dec 2026 a second review scored the app **24/40 (Acceptable)**, with 7 major, 16 minor and 10 polish findings. The full critique is in `.impeccable/critique/`. Its biggest finding: **23 of the plan's 34 flags were first names kept on the sign-up form with one click** ("Grace", "Siti"), so the gap between 84% and the 90% aim is mostly made on the sign-up form. You chose to tackle that first, allowed small data changes, and asked for the tables to be drawn.

| Finding | Before | After | Commit |
|---|---|---|---|
| F1, F5, F15 | "Grace" showed 3 of the 12 Graces with "Did you mean:", and "Keep 'Grace'" was a chip just like a person. | Up to 6 names that start with what was typed are shown, without the AI. Past 6, the form says "12 people on the invite list match 'Grace'. Type a surname to find the right one." When the suggestions share the name, it asks "Which Grace?". Keep becomes a quieter "Keep just 'Grace'" link, with a note: "If you don't pick one, we may not be able to seat you together." | fb26e91 |
| F2, F4, F32 | The done page said "Thanks, Ann" and nothing else. The intro said "Send this again with the same email". | The done page shows the email the table goes to, the names asked for, how many to avoid (not who), and a "Wrong email, or want to change something?" link. The intro says new answers replace earlier ones, so include everyone again. | eb1023b |
| F21 | Attendees were never told which event. | An optional **event name** in setup (new `event_name` column, added to older databases when they open). It heads the sign-up, done, closed and organiser pages, and the page title. | fa19781 |
| F9, F16, F17, F29, plus the request to draw the tables | 19 lists of names with "· 10 people", and flags in table order, all the same amber. | Each card draws the table as a ring of seats: filled, empty (dashed), flagged (amber) or avoid conflict (red), with "full" or "3 empty seats". Flagged people get a dot in the list. Flags are grouped worst first (avoid conflicts, not seated with anyone they asked for, split groups, partly met, unchecked avoid names, repeat sign-ups), each linking to its table. Each card links "Back to all flags", and the badge says "Avoid conflict" in words. | d37cd53 |
| F19, F24, F30, F33, detector `side-tab` | Amber with a 4px left stripe for both system notices and seating flags (35 detector hits on the plan page). Save stretched across its column. Chips were 30px. Labels were 14.4px. | System notices use a neutral blue box, and amber means seating flags only. Every flag has a full border and tint, with no side stripe (detector: 35 → 0). Save is its natural width. Chips are 44px on phones. List questions are 1.05rem semibold. Selection, caret and numbers follow the palette. | ef46ddf |

Not done, as follow-ups:
- **F3:** fixing "which Siti?" on the plan page, and linking a flag to the person's response row.
- **F6:** a draft or sent status and a Send step. Stories 4–5 cover this.
- **F7, F8, F31:** confirm before replacing the invite list, remaking the plan, or changing the table size after sign-ups.
- **F12, F13:** filtering responses to rows with problems; find, export and print on the plan page.
- **F18:** the "already signed up" warning firing before an email is typed.
- **F27:** the 15-second refresh replacing the table a keyboard user is reading.
- **F4 in full:** prefilling earlier answers. Not done, because anyone who typed someone else's email would then see that person's answers.
- Flagged seats are worked out from the flag text, because `planner.ts` belongs to the graph-planner session. If flags gain a person id, use that instead.
- The detector still counts 18 "card inside a card" hits (the tinted flags inside table cards) and some single-word line breaks.

## Merging main (stories 4–5 and the graph planner)

On 3 Dec 2026 I merged main into this branch (b7a3976). The only conflict was the imports in `src/app.ts`, because the helpers had moved to `src/http.ts`. Main's brief wording for story 4 ("open until the review deadline") and the story 1–2 changes from this branch were both kept.

I then brought the new pages in line with the review's styles:
- **Review page** (`review-page.ts`):
  - **"Not possible" reason box:** its error is linked (`aria-describedby`), the box is marked invalid, and it gets focus.
  - **Move controls on each table card:** they have visible "Move … to …" labels.
  - **Inline inputs:** they use the 3:1 border.
  - **Request list:** it no longer re-reads itself every 15 seconds. Only a change in the count is announced, and the list isn't redrawn when nothing changed.
  - **Requests table:** it's a labelled region you can scroll with the keyboard. On phones each request is a block, not a 3-column row that scrolled sideways.
  - **Notices** such as "still open" and "1 request open" use the neutral box; amber stays for seating flags.
- **Attendee page** (`review-views.ts`): the change-request box has a real label, with its hint and error linked. On an error the box is marked invalid and focused, and the page title starts "Error:".
- **Send section** (`review-views.ts`): its warnings use the neutral notice box.
- **Outbox** (`review-views.ts`): the table is a labelled region, and the link column has a heading (for screen readers only). Each "their page" link says whose page it is.
- **A bug fix in `views.ts`:** the phone-width rule that hides columns 3 and 6 now applies only to the responses table. Before, it applied to every table and hid the **Request** column on the review page and **Status** on the outbox. Other tables keep their own sideways scroll.

I walked the whole flow at desktop width and at 375px on a fresh seeded database, in outbox mode with no email key:
1. Set up the event and made the plan.
2. Sent it to 187 people.
3. Opened an attendee link from the outbox, sent an empty request (got the linked error), then sent a real one.
4. Swapped two people on the review page and marked the request done.
5. Sent the final plan. The attendee page then shows "Your final table" and "Done".

All 145 tests pass.
