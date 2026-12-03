# Full tables

Seats everyone at a large event into full tables with the people they asked for. See [PRODUCT_BRIEF.md](PRODUCT_BRIEF.md) for what it does and why.

**Built so far:** story 1, where the organiser sets up the event and watches sign-ups come in.

## Run it

Needs Node 24 or later. There's nothing to install.

```powershell
npm start
```

The terminal prints your organiser link (`http://localhost:3000/organiser/<key>`). Keep it private: anyone with it can change the event. The key stays the same across restarts.

Data lives in `data/full-tables.db`. Delete that file to start over; you'll get a new link.

## Try story 1

The attendee sign-up form is story 2, so use the sample-data script to fill the list:

```powershell
npm run seed
```

This adds 187 made-up people, then 5 repeat sign-ups with the same emails in different case. The page should show **187 signed up, 19 tables needed** with one row per email; the 5 repeats appear as "updated".

To watch the count update live, leave the organiser page open and run:

```powershell
npm run seed -- 10 --trickle
```

The page refreshes the list every 15 seconds without touching the setup form.

## Tests

```powershell
npm test
```
