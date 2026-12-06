# Deckside

A swim meet and practice timer I built for the competitive youth swim group I coach. I use it on deck every week, at practices and at meets.

**Live app:** https://magnificent-dusk-065bb2.netlify.app

## The problem

At a swim meet, a coach is juggling a long heat sheet, dozens of swimmers, a stopwatch, and a clipboard of notes, all at the same time. Existing tools either cost money, need a laptop, or don't work when the pool has bad Wi-Fi. I wanted one app on my phone that handles all of it.

## Features

- **Heat sheet import:** load a meet's heat sheet PDF and the app pulls out just my swimmers, in swim order
- **Up Next / On Deck view** so I always know who is about to race
- **Multi-lane timing with splits:** time several swimmers at once from a phone
- **Board display:** the phone does the timing while a computer or TV shows the live board
- **Best times, qualifying times, and team records,** with time drops highlighted after each swim
- **Relays and seeding** from swimmers' best times
- **Practice mode** with attendance tracking
- **DQ tracking and per-swim notes** for feedback after the race
- **Fix timing mistakes on deck:** double-tap a time stopped too early to put that swimmer back on the clock, move a stop tapped on the wrong lane to the right swimmer, and add seconds when the clock was started late
- **Works offline** as an installable app (PWA), so it keeps working on deck with no signal
- **Optional cloud sync** through Supabase so data carries across devices
- **Party mode:** helpers time lanes on their own phones (no account needed) and send finished times to the coach
- **Private lessons:** a separate Lessons side for lesson swimmers, timed with the same timer, with best times by event, course and start (push or dive) and a chart of progress. Lesson times never touch team bests, records or *s

## Built With

- HTML, CSS, and JavaScript (no frameworks, no build step)
- PDF.js for reading heat sheets
- Supabase for optional sync
- Service worker and web app manifest for offline use
- Netlify for hosting

## Database setup

Sign-in and sync use the Supabase project set in `DECKSIDE_DB` in `index.html`. To set up a new project, run these in SQL Editor, in order: `supabase-docs.sql`, `supabase-coach-invites.sql`, `supabase-party.sql`.

## Party mode setup

Party mode needs a one-time setup in the Supabase project the app syncs with:

1. Authentication > Sign In / Providers: turn on **Allow anonymous sign-ins** (helpers join without an account).
2. SQL Editor > New query: paste all of `supabase-party.sql` and run it. It's safe to run again.

Tests: `node tests/records.test.js`, `node tests/party.test.js`, `node tests/lessons.test.js` and `node tests/timer.test.js` need nothing installed.
`tests/party-db.test.js` runs the party SQL on a local Postgres: `npm i --no-save @electric-sql/pglite`, then `node tests/party-db.test.js`.

## Privacy

All swimmer names in this repo and in the screenshots are made up. Real roster data is entered on the device and never stored in the code.
