-- The calendar moves off disk.
--
-- Until now an event was a markdown file in `src/content/events/`, read
-- through an Astro content collection, and the admin console could only look
-- at it. 0008's sibling panel printed frontmatter for somebody to paste into a
-- new file by hand. That was a deliberate choice and it was the wrong one: the
-- club asked for a panel that makes events, and a panel that prints text for
-- you to copy into a text editor and commit is not that.
--
-- What is given up by moving, stated plainly so nobody has to rediscover it:
--
--   * The prose on an event page is no longer in git. It was reviewed in a
--     pull request and it had a history. Now it is a TEXT column and the only
--     record of a change is that the column changed.
--   * `/events`, `/events/<slug>`, `/events.ics`, the front page and `/join`
--     were all prerendered and are now server rendered, because every one of
--     them answers "what is coming up" and that answer now lives in a
--     database. That is a D1 query on the front page of the site.
--
-- What is gained is the thing that was asked for, plus one that matters more
-- than it looks: **the timezone footgun is gone.** A file carried
-- `date: 2026-12-05T10:00:00-07:00`, and Denver is -07:00 in winter and -06:00
-- in summer, so the offset had to be worked out by hand every time. Getting it
-- wrong did not fail the build; it moved the event by an hour on everybody's
-- phone. The form now takes a date and a local time, and
-- `src/lib/events/event.ts` works out the offset for that date itself.
--
--
-- WHY TIMES ARE EPOCH MILLISECONDS
--
-- The same reason every other time column on this site is (0001 onwards): a
-- number is unambiguous and a string is a format somebody has to agree about.
-- An event has exactly one instant it starts at, and what zone it is read in
-- is a rendering question that `src/lib/events/format.ts` already answers with
-- a pinned `America/Denver`.
--
--
-- WHY ends_at IS NULLABLE WHEN THE SITE HAS A DEFAULT FOR IT
--
-- `eventEnd` already treats a missing end as two hours, and the calendar links
-- have always used that. But "ends at noon" and "ran about two hours" are
-- different claims, and the pages print them differently: an event with no end
-- shows one time, and an event with one shows a range. Resolving the default
-- into the column at write time would make every event claim an end time
-- somebody never gave, including the six seeded below.
--
--
-- WHY THE SLUG IS A COLUMN AND NOT DERIVED
--
-- Every seeded event below keeps the slug its filename had, so every link that
-- has ever been shared, indexed or put in a calendar entry still resolves.
-- Deriving the slug from the title and the date would have changed some of
-- them, and an event page is the one URL on this site that gets pasted into a
-- group chat.

CREATE TABLE IF NOT EXISTS events (
    id          TEXT PRIMARY KEY,
    -- The address of the page. UNIQUE because it is the lookup key for
    -- `/events/<slug>`, and because two events with one address means one of
    -- them is unreachable.
    slug        TEXT NOT NULL UNIQUE,
    title       TEXT NOT NULL,
    -- Epoch milliseconds, UTC. See above.
    starts_at   INTEGER NOT NULL,
    -- Null means "no end given", which is not the same as "two hours".
    ends_at     INTEGER,
    -- What the place is called, as a person would say it.
    location    TEXT NOT NULL,
    -- The postal address, for the directions links and for anybody typing it
    -- into their own map. Optional: some places do not have one worth giving.
    address     TEXT NOT NULL DEFAULT '',
    -- Nullable as a pair. An event without coordinates still renders, it just
    -- has no map and no directions buttons, which is why these are not
    -- required and why the panel flags them rather than refusing the event.
    lat         REAL,
    lng         REAL,
    -- One or two sentences. This is the calendar entry, the meta description
    -- and the text in the .ics feed, so it is plain text and never markdown.
    description TEXT NOT NULL,
    -- The prose that was under the frontmatter: what to expect, what to bring,
    -- where to park. Markdown, in the subset `src/lib/markdown.ts` renders,
    -- and stored as markdown rather than as HTML for the same reason a pilot's
    -- bio is: a fix to the renderer should fix every page at once.
    body        TEXT NOT NULL DEFAULT '',
    rsvp_url    TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

-- Every query this table has is "in time order", forwards for what is coming
-- up and backwards for what has been. There is no other way anybody asks.
CREATE INDEX IF NOT EXISTS events_by_start ON events (starts_at);

-- The seven events that were files, with their slugs, their prose and their
-- instants exactly as they were. The offsets in the old frontmatter were
-- resolved to epoch milliseconds once, here, by reading the files; nothing
-- re-derives them, so a mistake in this block is a mistake that stays.
INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('2t1gs4ghxz9kc2c84jdk', '2026-08-15-columbine-fly-in', 'Saturday Morning Fly-In', 1786809600000, NULL, 'Columbine High School, South Parking Lot', '6201 S Pierce St, Littleton, CO 80123', 39.6042071, -105.0754877,
        'Open flying session in the south lot. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '## What to expect

An open session, not a class. People show up, set up on the tailgate, and fly in
rotation. Expect a mix of freestyle, cruising, and a few folks tuning quads that
were misbehaving all week.

## What to bring

- Charged packs, more than you think you need
- Goggles and your radio
- A chair and water; there is no shade in the lot
- Spare props and a basic tool roll

## New pilots

If you have not flown before, come anyway. There is usually a spare set of
goggles to look through and someone willing to talk you through a simulator
setup before you buy anything.

## Parking and access

Enter from the south side of the lot. We stay clear of the building and keep
flight lines pointed away from the road and the sidewalk.',
        '', 1786809600000, 1786809600000);

INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('2p4ewwfvw082nvwwj5g8', '2026-08-22-leawood-fly-in', 'Saturday Morning Fly-In', 1787414400000, NULL, 'Leawood Park, Columbine', '', 39.6038449, -105.0714333,
        'Open flying session at Leawood Park. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '',
        '', 1787414400000, 1787414400000);

INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('asrtvj8why1xheendxsm', '2026-08-29-easton-fly-in', 'Saturday Morning Fly-In', 1788019200000, NULL, 'Robert A. Easton Regional Park, Designated RC Area', '12819 W Coal Mine Ave, Littleton, CO 80127', 39.601524, -105.147015,
        'Open flying session at Easton Regional Park, out in the designated RC area where the local club flies. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '## What To Expect

An open session rather than a class. People roll in around ten, set up on a
tailgate, and fly in rotation until the packs run out. Easton gives us a lot
more room than the school lots we usually use, so expect people to stretch
their legs a little: some cruising, some freestyle, and at least one person
chasing a tune that''s been bugging them all week.

## Where To Set Up

We fly from the park''s designated RC area, the same spot the local RC club
meets. Park at the Coal Mine Avenue lot, find the group, and set up with us
rather than picking your own patch of grass.

Park hours are 5 a.m. to 10 p.m., so there''s no rush on the morning end.

## What To Bring

- Charged packs, more than you think you need
- Goggles and your radio, plus the adapter you always forget
- A chair and water; shade is thin out there
- Spare props and a basic tool roll

## New Pilots

Come anyway. You don''t need an aircraft to get something out of a morning like
this. There''s usually a spare set of goggles to look through and somebody happy
to walk you through a simulator setup before you spend a dollar on hardware.
Watching a few packs go by from behind the goggles will tell you more about
what you actually want to buy than a week of reading spec sheets.',
        '', 1788019200000, 1788019200000);

INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('29rhmmzn0aftz3yhv6zp', '2026-09-05-northside-fly-in', 'Saturday Morning Fly-In', 1788627600000, NULL, 'Northside Park, Denver', '1400 E 53rd Ave, Denver, CO 80216', 39.790757, -104.971747,
        'Open flying session at Northside Park, down on the South Platte on the north side of town. Eleven o''clock start this week. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '## What To Expect

An open session rather than a class. People roll in around eleven, set up on a
tailgate, and fly in rotation until the packs run out. Note the later start:
this one is an hour after our usual, so there''s no need to be out the door at
dawn.

Expect the usual mix. Some cruising, some freestyle, and at least one person
chasing a tune that''s been bugging them all week.

## Where To Set Up

Northside sits on the west bank of the South Platte, and the open ground is the
pair of soccer fields. Find the group and set up with us rather than picking
your own patch of grass. If a game or a practice has the fields, we move off
them and fly from the open ground rather than working around anybody.

The South Platte River Trail runs along the east edge of the park and stays
busy on a Saturday morning. Keep flight lines pointed away from it, and away
from the parking area.

Park hours are 5 a.m. to 11 p.m., so there''s no rush on either end.

## What To Bring

- Charged packs, more than you think you need
- Goggles and your radio, plus the adapter you always forget
- A chair and water; shade is thin out there
- Spare props and a basic tool roll

## New Pilots

Come anyway. You don''t need an aircraft to get something out of a morning like
this. There''s usually a spare set of goggles to look through and somebody happy
to walk you through a simulator setup before you spend a dollar on hardware.
Watching a few packs go by from behind the goggles will tell you more about
what you actually want to buy than a week of reading spec sheets.',
        '', 1788627600000, 1788627600000);

INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('m5rnk2vvx1507fsssry2', '2026-09-12-easton-fly-in', 'Saturday Morning Fly-In', 1789228800000, NULL, 'Robert A. Easton Regional Park, Designated RC Area', '12819 W Coal Mine Ave, Littleton, CO 80127', 39.601524, -105.147015,
        'Open flying session at Easton Regional Park, out in the designated RC area where the local club flies. Back to a ten o''clock start. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '## What To Expect

An open session rather than a class. People roll in around ten, set up on a
tailgate, and fly in rotation until the packs run out. We''re back at ten after
the later start at Northside, so plan on the usual morning.

Easton gives us a lot more room than the school lots we usually use, so expect
people to stretch their legs a little: some cruising, some freestyle, and at
least one person chasing a tune that''s been bugging them all week.

## Where To Set Up

We fly from the park''s designated RC area, the same spot the local RC club
meets. Park at the Coal Mine Avenue lot, find the group, and set up with us
rather than picking your own patch of grass.

Park hours are 5 a.m. to 10 p.m., so there''s no rush on the morning end.

## What To Bring

- Charged packs, more than you think you need
- Goggles and your radio, plus the adapter you always forget
- A chair and water; shade is thin out there
- Spare props and a basic tool roll

## New Pilots

Come anyway. You don''t need an aircraft to get something out of a morning like
this. There''s usually a spare set of goggles to look through and somebody happy
to walk you through a simulator setup before you spend a dollar on hardware.
Watching a few packs go by from behind the goggles will tell you more about
what you actually want to buy than a week of reading spec sheets.',
        '', 1789228800000, 1789228800000);

INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('dxmv353q1jx0zzdvn6g1', '2026-09-19-powderhorn-fly-in', 'Saturday Morning Fly-In', 1789833600000, NULL, 'Powderhorn Elementary School, Front Lot', '12109 W Coal Mine Ave, Littleton, CO 80127', 39.6034248, -105.1345936,
        'Open flying session in the front lot at Powderhorn Elementary, just up Coal Mine from Easton. Ten o''clock as usual. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '## What To Expect

An open session rather than a class. People roll in around ten, set up on a
tailgate, and fly in rotation until the packs run out. Expect the usual mix:
some cruising, some freestyle, and at least one person chasing a tune that''s
been bugging them all week.

This is a school lot, so it''s tighter than Easton. Plan on the kind of flying
that suits a lot rather than a field.

## Where To Set Up

Meet in the front lot. Find the group and set up with us rather than picking
your own corner.

Keep flight lines pointed away from the building and away from the street, and
stay off the playground equipment and the field behind the school. It''s a
Saturday morning and the place is empty, which is exactly why we''re welcome
there — it stays that way if we keep well clear of the building.

## What To Bring

- Charged packs, more than you think you need
- Goggles and your radio, plus the adapter you always forget
- A chair and water; there is no shade in the lot
- Spare props and a basic tool roll

## New Pilots

Come anyway. You don''t need an aircraft to get something out of a morning like
this. There''s usually a spare set of goggles to look through and somebody happy
to walk you through a simulator setup before you spend a dollar on hardware.
Watching a few packs go by from behind the goggles will tell you more about
what you actually want to buy than a week of reading spec sheets.',
        '', 1789833600000, 1789833600000);

INSERT INTO events
    (id, slug, title, starts_at, ends_at, location, address, lat, lng,
     description, body, rsvp_url, created_at, updated_at)
VALUES ('mpqf98yrvga4cp4gqjys', '2026-09-27-lakewood-cruise', 'Lakewood Cruise', 1790535600000, NULL, 'Kendrick Lakes Elementary School', '1350 S Hoyt St, Lakewood, CO 80232', 39.6919638, -105.10363,
        'Time again to play. A Sunday afternoon session at Kendrick Lakes Elementary in Lakewood, one o''clock start, for cinematic flight and freestyle. Bring whatever you''re flying, packs charged. New pilots welcome; there''s usually a spare goggle set to look through.',
        '## What To Expect

An open session rather than a class. This one leans two ways: smooth,
cinematic lines for anyone who wants footage worth keeping, and freestyle for
anyone who''d rather throw the quad around. Fly whichever suits you, and trade
off in rotation until the packs run out.

People roll in around one, set up on a tailgate, and stay as long as the
batteries last.

## Where To Set Up

Meet at the school lot on South Hoyt Street. Find the group and set up with us
rather than picking your own corner.

Keep flight lines pointed away from people and the street, and listen to the
spotters.

## What To Bring

- Charged packs, more than you think you need
- Goggles and your radio, plus the adapter you always forget
- A chair and water
- Spare props and a basic tool roll
- If you''re shooting cinematic, a charged action camera and an empty card

## New Pilots

Come anyway. You don''t need an aircraft to get something out of an afternoon
like this. There''s usually a spare set of goggles to look through and somebody
happy to walk you through a simulator setup before you spend a dollar on
hardware.',
        '', 1790535600000, 1790535600000);
