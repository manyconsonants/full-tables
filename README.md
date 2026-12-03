# Full tables

Seats everyone at a large event into full tables with the people they asked for. See [PRODUCT_BRIEF.md](PRODUCT_BRIEF.md) for what it does and why.

**Built so far:**
- Story 1: the organiser sets up the event and watches sign-ups come in.
- Story 2: attendees sign up with their name and email, and type the names of who they want to sit with and who to avoid. An AI checks each sign-up and tells the person signing up if they may already be signed up, or if a name they typed is unclear or not signed up yet.

## Run it

Needs Node 24 or later. There's nothing to install.

```powershell
npm start
```

The terminal prints two links:
- **Organiser link** (`http://localhost:3000/organiser/<key>`). Keep it private: anyone with it can change the event. The key stays the same across restarts.
- **Sign-up form** (`http://localhost:3000/signup`). It opens once you've saved the event setup, and closes at the sign-up deadline.

Data lives in `data/full-tables.db`. Delete that file to start over; you'll get a new organiser link.

## Turn on the AI name checks

The checks use DeepSeek V4.1 Flash through your OpenCode Go subscription. Without a key, sign-ups still work, just without the checks.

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

   It lists the models your key can use and runs one sample check. If the model id or endpoint is wrong, set `OPENCODE_MODEL` or `OPENCODE_BASE_URL` (defaults: `deepseek-v4.1-flash`, `https://opencode.ai/inference/go`).

4. Run `npm start`. The terminal says whether name checks are on.

The AI sees only names: the person signing up, the names they typed, and the names of people already signed up. It never sees emails.

## Try it

Fill the list with sample sign-ups:

```powershell
npm run seed
```

This adds 187 made-up people with realistic names, some of whom typed tablemates with typos, nicknames or first names only. It then signs 5 of them up again with the same email in capitals. The organiser page should show **187 signed up, 19 tables needed**. Seeded rows skip the AI check.

Then open the sign-up form and try, for example:
- Your name "Annie Lee" with a new email: the check should ask whether you're already "Ann Lee".
- Sit with "Bob Tan" or "Grace": a clear match, and one that could be several people.
- Sit with someone made up: flagged as not signed up yet.

To watch the organiser count update live, leave that page open and run:

```powershell
npm run seed -- 10 --trickle
```

## Tests

```powershell
npm test
```

The tests use a fake AI, so they never call OpenCode.
