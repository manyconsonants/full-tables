# Full tables

Seats everyone at a large event into full tables with the people they asked for. See [PRODUCT_BRIEF.md](PRODUCT_BRIEF.md) for what it does and why.

**Built so far:**
- Story 1: the organiser sets up the event, uploads the department's invite list, and watches sign-ups come in.
- Story 2: attendees sign up with their name and email, plus who they want to sit with and who to avoid. As they type any name, the AI suggests matching people from the invite list; they pick one or keep what they typed.
- Story 3: the organiser clicks **Make plan** and everyone is seated at full tables, with groups kept together where they fit and anything unmet flagged with the reason.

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

## Try it

Fill the list with sample sign-ups:

```powershell
npm run seed
```

This loads the sample invite list (240 people) if none is loaded, then signs up 187 of them in friend groups of different sizes. Most picked themselves and their friends from the list; some kept a typed name (a nickname or first name only), and a few picked someone who never signs up. It then signs 5 of them up again with the same email in capitals. The organiser page should show **187 signed up, 19 tables needed**, with each person's requests (✓ marks names picked from the list).

Then open the sign-up form and try typing, for example:
- Your name "Annie Lee": the AI should suggest Ann Lee, and since Ann Lee has signed up, warn you before submitting.
- Sit with "Bob Tan": the AI should suggest Robert Tan. "Grace" asks "Which Grace?" and says how many Graces are on the list.
- Sit with someone made up: "Not on the invite list", and what you typed is kept.

To see seating, click **Seating plan** on the organiser page, then **Make plan**. With the sample data you should see 18 tables of 10 and one of 7, and about 84% of people who asked for someone seated with at least one of them. That is below the 90% aim because some sample people typed only a first name, which can't be matched to one person, and some picked colleagues who never signed up.

To watch the organiser count update live, leave that page open and run:

```powershell
npm run seed -- 10 --trickle
```

## Tests

```powershell
npm test
```

The tests use a fake AI, so they never call OpenCode.
