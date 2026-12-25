-- Pilot profiles: what a member writes about themselves, and the aircraft they
-- fly.
--
-- Until now `/pilots` was a view of collections and nothing else. That is what
-- `src/lib/clips/profiles.ts` still says at the top: a profile owned nothing,
-- it was a query over clips that already existed, and a member who had not
-- dropped any footage in the last three days simply had no page. The rule was
-- "list flying, not people".
--
-- This table is a deliberate change to that rule, and the reason is that the
-- old one made the directory empty most of the week. Collections are deleted
-- after three days, so between flight nights `/pilots` showed nobody at all,
-- and there was nowhere for a member to say who they are, what they fly, or
-- what to look for in the air. A club directory that is blank on a Tuesday is
-- not a directory.
--
-- So a profile is now a row a member owns and edits, and the collections query
-- stays exactly as it was and becomes one section of the page rather than the
-- whole of it. The two halves are independent on purpose: a profile with no
-- live collections is normal (most of the week), and a live collection from
-- somebody who never filled anything in is also normal (their page shows the
-- handle Discord gave us and their clips).
--
--
-- WHY A ROW PER MEMBER AND NOT A COLUMN ON `members`
--
-- `members` is written by the sign-in path, in `upsertMember`, on every single
-- sign in, with an ON CONFLICT that overwrites `handle` and `avatar_url` from
-- whatever Discord just said. Putting a bio in that row would put text a
-- member typed in the same UPDATE as text a provider supplied, one careless
-- `excluded.*` away from a sign-in wiping a profile. Keeping it in its own
-- table means the sign-in path cannot touch it: the two writes never share a
-- statement.
--
-- It also keeps the join honest. A member with no profile has no row here, and
-- "has this member written anything down" is a LEFT JOIN coming back NULL
-- rather than a column full of empty strings that cannot tell "never filled
-- in" apart from "deliberately blank".
--
--
-- WHY AIRCRAFT ARE ROWS AND NOT JSON IN A COLUMN
--
-- A pilot flies several craft and the directory wants to answer "who else
-- flies a 3 inch" some day. That is a WHERE clause against rows and a string
-- scan against a JSON blob. Rows also let the per-field limits in
-- `src/lib/pilots/config.ts` be enforced by the store one aircraft at a time
-- instead of by measuring a serialised blob, and they make the aircraft list
-- editable without rewriting the bio.
--
-- The cost is that saving a profile writes to two tables. `saveProfile` does
-- both in one `db.batch`, which D1 runs in a single implicit transaction, so a
-- half-saved profile is not a state this schema can be left in.
--
--
-- WHAT IS NOT HERE, AND WHY
--
-- This table holds nothing a member did not type into the form. It has no
-- email, no address, no phone number and no real name field, because the club
-- has no use for any of them and a members-only page is not a safe place to
-- keep them anyway. `pilot_name` is what they want to be called in the air,
-- which for most of the club is a callsign.
--
-- It also does not touch the hangar. `craft` (0006) is a member's private
-- Betaflight configurations, carrying board ids and, before redaction, radio
-- key material; it is never public to other members and the aircraft listed
-- here are a separate, deliberately shallow thing the member writes by hand.
-- Do not join these two tables together to save somebody re-typing a name.
-- The whole point of the hangar's member scoping is that nothing reads it
-- except its owner.

CREATE TABLE IF NOT EXISTS pilot_profiles (
    -- The member id, not an id of its own. A member has one profile or none,
    -- so the natural key is the right key: there is no way to create a second
    -- profile for a member, no id to look up before an update, and the upsert
    -- is one statement with no read-then-write race between two open tabs.
    member_id     TEXT PRIMARY KEY,
    -- What they want to be called. Empty means "use the Discord handle", which
    -- is what every read falls back to, so a member who fills in only a bio
    -- still gets a page with a name on it.
    pilot_name    TEXT NOT NULL DEFAULT '',
    -- Free text, capped in the store. The only long field here.
    bio           TEXT NOT NULL DEFAULT '',
    -- Where they usually fly. Free text and not a venue id on purpose: the
    -- club's own venue list is in `src/content/events/` and changes with the
    -- permits, and "the field behind the school" is a real answer.
    home_field    TEXT NOT NULL DEFAULT '',
    -- A four digit year, or 0 for "did not say". Stored as an integer rather
    -- than a date because that is the precision anybody actually has for this.
    flying_since  INTEGER NOT NULL DEFAULT 0,
    -- The radio and the video system. FPV-specific and worth their own fields
    -- rather than being left to the bio: they are the two things a member most
    -- often wants to know about somebody else's setup, and having them as
    -- fields means the page can lay them out instead of hiding them in a
    -- paragraph.
    radio         TEXT NOT NULL DEFAULT '',
    video_system  TEXT NOT NULL DEFAULT '',
    -- Where to watch their flying. Validated in `src/lib/pilots/profile.ts` as
    -- an http(s) URL and nothing else, because this string is rendered into an
    -- href and `javascript:` in an href is a scripting hole even on a page
    -- only members can open.
    video_url     TEXT NOT NULL DEFAULT '',
    -- Same rules, second link. Two is enough for a club profile and a fixed
    -- pair of columns keeps this out of being a link farm.
    social_url    TEXT NOT NULL DEFAULT '',
    -- 'listed' or 'unlisted'. The same two words collections use (0003), for
    -- the same reason and with the same meaning: unlisted is reachable by its
    -- link and never appears in a listing. A member who wants a profile for
    -- their own clip pages but does not want to be in the directory picks
    -- unlisted, and the directory query filters on this rather than on a
    -- separate flag the listing might forget.
    visibility    TEXT NOT NULL DEFAULT 'listed' CHECK (visibility IN ('listed', 'unlisted')),
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
);

-- The directory reads "listed profiles, most recently updated first", so index
-- exactly that. It is the only query this table has that is not by primary key.
CREATE INDEX IF NOT EXISTS pilot_profiles_listed
    ON pilot_profiles (visibility, updated_at);

CREATE TABLE IF NOT EXISTS pilot_aircraft (
    id           TEXT PRIMARY KEY,
    -- The owner, on the row itself, the same way `craft_configs.member_id` is
    -- on its row (0006). Every statement that reads or deletes an aircraft
    -- filters on this column rather than joining to `pilot_profiles` for the
    -- owner, so the ownership predicate travels with the data and no refactor
    -- can drop it by losing a join.
    member_id    TEXT NOT NULL,
    -- The order the member put them in, 0 upwards. Their fleet has a shape in
    -- their head (the one they fly most is first) and sorting alphabetically
    -- would throw that away. Rewritten from scratch on every save, so there
    -- are no gaps to reconcile.
    position     INTEGER NOT NULL,
    -- What they call it. The only required field of an aircraft.
    name         TEXT NOT NULL,
    -- "5 inch freestyle", "cinewhoop", "3 inch toothpick". Free text, not an
    -- enum: the categories the hobby uses shift every couple of seasons and a
    -- CHECK constraint here would be a migration every time somebody builds
    -- something that does not fit.
    kind         TEXT NOT NULL DEFAULT '',
    -- Analog, HDZero, DJI, Walksnail. Per aircraft rather than per pilot,
    -- because a pilot with more than one quad usually has more than one video
    -- system, and `pilot_profiles.video_system` is only their usual one.
    video_system TEXT NOT NULL DEFAULT '',
    -- One line about it. Capped short in the store, since the bio is the place
    -- for paragraphs.
    notes        TEXT NOT NULL DEFAULT ''
);

-- Every read of this table is "one member's aircraft, in their order", both on
-- their own profile page and on the directory. Nothing ever asks for an
-- aircraft by id alone.
CREATE INDEX IF NOT EXISTS pilot_aircraft_by_member
    ON pilot_aircraft (member_id, position);
