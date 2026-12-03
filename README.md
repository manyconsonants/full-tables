# Full tables

Seats everyone at a large event into full tables with the people they asked for. See [PRODUCT_BRIEF.md](PRODUCT_BRIEF.md) for what it does and why.

**Built so far:**
- Story 1: the organiser sets up the event, uploads the department's invite list, and watches sign-ups come in.
- Story 2: attendees sign up with their name and email, plus who they want to sit with and who to avoid. As they type any name, the AI suggests matching people from the invite list; they pick one or keep what they typed.
- Story 3: the organiser clicks **Make plan** and everyone is seated at full tables, with groups kept together where they fit and anything unmet flagged with the reason.
- Story 4: the organiser clicks **Send plan**. Everyone gets an email with their table, their tablemates and a personal link to ask for a change until the review deadline. Requests show up on the organiser's **Review** page.
- Story 5: on the **Review** page the organiser works through the change requests, moves people between tables by hand (no automatic re-pack) with table counts and the avoid check updating after every move, and clicks **Send final plan**. Everyone gets their final table; anyone whose table changed, whose request couldn't be met, or who was removed is told why.

## Run it

Needs Node 24 or later. There's nothing to install.

```powershell
npm start
```

The terminal prints two links:
- **Organiser link** (`http://localhost:3000/organiser/<key>`). Keep it private: anyone with it can change the event. The key stays the same across restarts.
- **Sign-up form** (`http://localhost:3000/signup`). It opens once you've saved the event setup, and closes at the sign-up deadline.

Data lives in `data/full-tables.db`. Delete that file to start over; you'll get a new organiser link.

## Upload the invite list

On the organiser page, under **Invite list**, choose a CSV of everyone in the department who is invited, then click **Upload list**. It needs a column called "Name" (or "Full name", or "First name" and "Last name"); an "Email" column is optional and other columns are ignored. Uploading again replaces the list. [samples/invite-list.csv](samples/invite-list.csv) is a made-up example.

Anyone with the sign-up link can see invitee names by typing into the form. Emails from the list are never shown or sent to the AI.

## Turn on the AI suggestions

Suggestions use DeepSeek V4.1 Flash through your OpenCode Go subscription. Without a key, the form still suggests names by spelling, just not nicknames.

1. In OpenCode, open Settings > Privacy and allow **Global** under Regions (DeepSeek models need it).
2. Put your key in a `.env` file in this folder (copy [.env.example](.env.example)). `npm start` and `npm run check-ai` read it, and git ignores it:

   ```
   OPENCODE_API_KEY=your-key
   ```

   A variable already set in your terminal wins over the file.

3. Confirm the settings work. This sends made-up names only:

   ```powershell
   npm run check-ai
   ```

   If the model id or endpoint is wrong, set `OPENCODE_MODEL` or `OPENCODE_BASE_URL` (defaults: `deepseek-v4.1-flash`, `https://opencode.ai/inference/go`).

4. Run `npm start`. The terminal says whether AI suggestions are on.

Obvious matches (an exact name, or up to 6 names starting with what was typed) come back instantly without the AI. Past 6, the AI picks the likeliest 3 and the form says how many match, so the person can type a surname. Each visitor gets up to 60 AI lookups a minute; past that, suggestions fall back to spelling. The AI sees only names, never emails.

## Turn on email

Messages to attendees go through [Resend](https://resend.com). Without a key, nothing is emailed: each message, with the person's personal link, is kept in the **outbox** on the organiser's pages, so you can still try everything.

1. Make a Resend account, verify a sending domain, and create an API key.
2. Add to `.env`:

   ```
   RESEND_API_KEY=your-key
   EMAIL_FROM=Full tables <events@your-domain>
   # Optional: where replies go.
   EMAIL_REPLY_TO=you@your-domain
   # Optional: send every message here instead, to try it on sample data.
   EMAIL_REDIRECT_TO=you@your-domain
   # The address attendees' links start with. Default http://localhost:3000.
   PUBLIC_URL=https://tables.your-domain
   ```

3. Run `npm start`. The terminal says whether email is on.

Personal links only work for attendees once the app is reachable at `PUBLIC_URL`; on your laptop alone, only you can open them. Emails are sent a couple a second, so 200 take two to three minutes; the review page shows how many have gone, and **Send remaining** sends any that failed or weren't sent yet. If the app stops mid-send, it carries on with the unsent ones when it starts again.

## Try it

Fill the list with sample sign-ups:

```powershell
npm run seed
```

This loads the sample invite list (240 people) if none is loaded, then signs up 187 of them in friend groups of different sizes. Everyone picked their own name from the list; most also picked their friends, some kept a typed name (a nickname or first name only), and a few picked a colleague who never fills in the form. Picking a colleague signs them up too, so those 10 are attending as well. It then signs 5 people up again with the same email in capitals. The organiser page should show **187 signed up + 10 picked by a colleague = 197 attending, 20 tables needed**, with each person's requests (✓ marks names picked from the list) and a "Picked by a colleague" list.

Then open the sign-up form and try typing, for example:
- Your name "Annie Lee": the AI should suggest Ann Lee. Since Ann Lee has already signed up with another email, the form says so, and signing up as her is refused.
- Your name "Vincent Kumar": he was picked by Marcus Wong but hasn't filled in the form, so he can sign up himself and add his own answers.
- Your name typed as someone not on the list: the form asks you to pick your name from the invite list.
- Sit with "Bob Tan": the AI should suggest Robert Tan. "Grace" asks "Which Grace?" and says how many Graces are on the list.
- Sit with someone made up: "Not on the invite list", and what you typed is kept.

To see seating, click **Seating plan** on the organiser page, then **Make plan**. With the sample data you should see 19 tables of 10 and one of 7, everyone picked by a colleague seated with whoever picked them, and about 89% of people who asked for someone seated with at least one of them. That is below the 90% aim because some sample people typed only a first name, which can't be matched to one person.

To send it, set the review deadline at least 2 days ahead, then click **Send plan to 197 people** under the plan. Sending is blocked while there are avoid conflicts or once the review deadline has passed, and it locks the plan: **Seating plan** now opens the **Review** page instead. With no email key, click **See the outbox**, open a message, and follow **their page** to see what that attendee sees. Send a change request there, and it appears under **Change requests** on the review page (the list refreshes by itself). After the review deadline the link still shows the table but takes no more requests.

Then, on the **Review** page:
- **Change requests** lists every request with the person's table now. Move them with the table picker in their row, then **Mark done**, or type a reason and click **Not possible**: they keep their table and the final message tells them why. **Reopen** undoes either.
- Each table card shows how many people it has out of its 10 seats (for example **9 of 10**; **11 of 10** shows in red) and has a picker to move anyone to another table or **Remove from plan**. The **Check** box at the top shows avoid conflicts, people without a table and tables over 10 seats, updated after every move. Any of the three blocks the final plan; a table with fewer than 10 is fine. To see an avoid conflict with the sample data, move Nurul Tan to Marcus Ng's table: Marcus asked to avoid her.
- Anyone who signs up after the plan was sent shows under **Without a table** until you seat or remove them. People you remove are listed under **Removed from the plan**, where you can put them back.
- **Changes made by hand** shows each person's overall change since the first plan, for example "Daniel Ng: table 19 → table 2". Moving someone and then back again shows nothing. Every move is still logged behind the scenes, so nobody drops off silently.
- **Send final plan** is blocked while avoid conflicts are above 0 or anyone has no table. Uneven tables and open requests only warn. Sending emails (or, with no key, keeps in the outbox) everyone's final table and tablemates. The message says if their table changed, answers each request, and tells anyone removed. After that nothing can be changed, and attendees' links show their final table.

To watch the organiser count update live, leave that page open and run:

```powershell
npm run seed -- 10 --trickle
```

## Tests

```powershell
npm test
```

The tests use a fake AI, so they never call OpenCode.
