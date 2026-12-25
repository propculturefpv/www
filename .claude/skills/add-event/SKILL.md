---
name: add-event
description: Add an event to the propculturefpv.com calendar, public or for named guests. Use when asked to add, schedule, or put an event on the site ("add an event", "put a fly-in on the calendar", "10am Saturday at X", "a private event at my house"). Covers the admin panel, the guest list, geocoding, and what the .ics feed does and does not carry.
---

# Adding an event

**The calendar is a database table, not files.** It was markdown in
`src/content/events/` until `migrations/0009_events.sql` moved it into D1, and
that directory no longer exists. An event is a row, it is made in the admin
console at `/admin/events`, and it is live the moment it saves. There is no
file to write, no frontmatter, no build and no deploy.

So the answer to "add an event" is almost never a pull request. It is: open
`/admin/events`, fill the form in, save. What this skill is for is the parts of
that which are easy to get wrong.

## Do not write a UTC offset anywhere

The form takes a date and a wall-clock time in Denver, and the server works the
offset out from the date (`zonedToEpoch` in `src/lib/events/event.ts`). This is
the whole reason the calendar moved off disk: the old frontmatter carried
`-07:00` or `-06:00` by hand, Denver is one in winter and the other in summer,
and writing the wrong one did not fail anything. It moved the event by an hour
on everybody's phone.

Resolve a weekday to a real date, and check the weekday you landed on:

```bash
date "+today: %A %Y-%m-%d"
date -j -f "%Y-%m-%d" 2026-08-15 "+%A"
```

Then type that date and the local time. Nothing else.

## Ask before inventing copy

`title` and `description` are required and both are public-facing. A time and a
place is not enough to write them from, so if the request did not include a
title or a description, ask. The club's own wording matters more than a
plausible one. The markdown body (what to bring, parking, what to expect) is
optional; only write it from real information, and leave it empty otherwise.

## Public, or for named guests

The form has a **"By invitation"** tick (`migrations/0013_event_guests.sql`).
Off is an ordinary club event. On, the event is reachable only by the members
ticked on its guest list and by an admin: it is absent from `/events` for
everybody else, absent from the front page and `/join`, and absent from
`/events.ics` entirely.

**Tick it before filling in the address, not after.** An event at somebody's
house that is listed for even a minute has published that address to `/events`,
to the subscribed calendar feed and to the structured data a search engine
reads, and turning the tick on afterwards does not take any of that back.

Three things are worth saying to whoever asked, because they will otherwise
find out the hard way:

- **A guest has to be signed in.** The link sends a signed-out guest to sign
  in and then back to the event. A guest who is not in the club's Discord
  cannot sign in at all, so they cannot be invited; send them the details
  directly instead.
- **The .ics feed never carries an invite event**, not even for its own guests,
  because a calendar app fetches that URL with no cookie and there is no way to
  serve one subscriber a different copy. Guests use the **Add to calendar**
  button on the event page, which copies the time in once. If the time later
  moves, tell them: that button does not follow it.
- **An invite event with nobody ticked is visible to admins only.** It looks
  fine from the console, which is exactly why the panel warns about it.

The guest list is saved as member ids, so somebody renaming themselves on
Discord does not change who is invited. Only people who have signed in to the
site appear in the picker.

## A public event at a private address

The second tick is **"Keep the location for guests only"**
(`migrations/0014_event_location_privacy.sql`), and it is a different axis from
the first. Use it for an event the club should hear about, at an address only
the people coming should have: the title, date, time and description are public
on `/events`, the front page and the feed, and everybody who is not on the
guest list sees "Shared with guests" where the venue would be.

It takes the whole block away from a non-guest, not just the street: the venue
name, the map, both directions buttons, the forecast, the `LOCATION` and `GEO`
lines in the `.ics` feed, the venue in the Google Calendar link, and the address
in the page's structured data. Guests and admins see all of it exactly as
normal.

The two ticks combine. On its own it is a public event at a private address.
Together with "By invitation" it is redundant rather than wrong, since everybody
who can see the event is a guest already.

**The failure mode to watch for:** a public event with the location withheld and
nobody on the guest list. It is public, nobody can read the address, and it
looks fine from the console, because an admin reads as a guest and the address
renders for you. The panel warns about it; tick the guests.

## Geocode the venue

Coordinates drive the map and both directions links. Look them up rather than
recalling them:

```bash
curl -s -A "propculture-site (contact via the site)" \
  "https://nominatim.openstreetmap.org/search?q=Clement+Park+Littleton+Colorado&format=json&limit=3" \
  | python3 -I -c "import json,sys; [print(d['lat'], d['lon'], '|', d['display_name']) for d in json.load(sys.stdin)]"
```

Point the marker at the venue, not at one corner of it. If the event is in one
lot or one field of a larger park, say so in `location` and leave the marker on
the venue; inventing coordinates for a sub-area is worse than a general pin. If
nothing sensible comes back, leave both fields empty: the page renders without
a map, which is a fine outcome and why they are not required.

**For an event at a home address, think about the pin before adding one.** It
is the most precise thing on the page.

## Calling one off

Tick "This session is cancelled" and save. Do not delete it. The row, the page
and the feed entry all stay and are marked, and the feed is the only part of
this that reaches somebody who is not looking at the site. Delete is for an
event that should never have been added. Either way, say it in Discord: a feed
only reaches the people who subscribed to one.

## If you are changing the code behind it

Only then is there anything to build or test:

```bash
npm run check:events   # the timezone handling, the store, and the guest list
npm run build          # the de facto type check
```

Production deploys are manual and are the user's call
(`npm run deploy:main`, never `npm run deploy`). A schema change also needs
`wrangler d1 migrations apply propculture-clips --remote`, which is the user's
call too.
