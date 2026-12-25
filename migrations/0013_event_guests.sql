-- An event can be for named people instead of for everybody.
--
-- Up to here the calendar had exactly one audience: everybody. `/events`,
-- `/events/<slug>`, `/events.ics`, the front page and `/join` all rendered
-- every row in the table to every visitor, and the only state an event had
-- besides its contents was `cancelled` (0012). That is right for a fly-in in a
-- school car park, which is the only kind of event the club had been running.
--
-- It is wrong for a session at somebody's house. The thing that makes it wrong
-- is not the guest list, it is the `address` column: a house event published to
-- /events puts a member's home address on a page with no gate on it, in the
-- .ics feed, and in the structured data a search engine reads. There is no
-- setting anywhere that makes that smaller after the fact.
--
--
-- WHY A GUEST LIST AND NOT A VISIBILITY LEVEL
--
-- The obvious shape was a third state next to `cancelled`: members only, gated
-- on being signed in, or on holding a Discord role. That was the first design
-- and it was dropped, because it answers a different question from the one
-- being asked. "Members only" shows the event, and therefore the address, to
-- every member or to everybody holding the role. Somebody inviting three
-- people to their house is not asking for a smaller public, they are naming
-- guests. A gate whose audience is "the whole role" is not that, and the
-- difference is a home address.
--
-- So the audience is a list of member ids, and `visibility` only says which
-- rule applies:
--
--   'listed'  what every event was before this migration, and the default, so
--             nothing already on the calendar changes.
--   'invite'  reachable by the members on `event_guests`, and by an admin.
--             Absent from /events for anybody else, absent from the front
--             page and /join entirely, and absent from the .ics feed for
--             everybody including its own guests (see below).
--
-- A free text column rather than a CHECK constraint, matching `gate_passed` in
-- 0005: a third rule later should not need a table rebuild, and D1 cannot drop
-- a constraint. `src/lib/events/audience.ts` holds the rule, and it treats any
-- value it does not recognise as 'invite' rather than as 'listed', so a typo in
-- the console hides an event instead of publishing one.
--
--
-- WHY THE .ICS FEED NEVER CARRIES AN INVITE EVENT
--
-- `/events.ics` is a URL a calendar app fetches on its own schedule, with no
-- cookie and no sign-in; there is no request to check a session on. Serving an
-- invite event there would mean serving it to anybody who knows the feed URL,
-- which is published on /events. A per-member feed with a token in the path
-- would fix that and is not in this migration: it is a second auth surface, and
-- the guests for this are three people who can be sent a link.
--
-- The consequence, stated so nobody has to find it: a guest who subscribes to
-- the club calendar does not get the house event in it. The event page's
-- "Add to calendar" button still works, because that is a one-off link the
-- guest clicks while signed in.
ALTER TABLE events ADD COLUMN visibility TEXT NOT NULL DEFAULT 'listed';

-- Who may see one.
--
-- A member id, not a Discord id and not a handle. A handle is neither unique
-- nor stable (`src/lib/auth/types.ts` says so, and `upsertMember` overwrites it
-- from Discord on every sign-in), so a guest list keyed on one would silently
-- change who is invited when somebody renames themselves. The admin panel
-- resolves a handle to an id once, when the list is edited.
--
-- ON DELETE CASCADE because a deleted event's guest list is not a record of
-- anything: the event it named is gone. A deleted MEMBER is not cascaded here
-- for the same reason `downloads` is not (0001): nothing reads a row whose
-- member no longer exists, and `canSeeEvent` compares ids rather than counting
-- rows, so a stale row grants nobody anything.
CREATE TABLE IF NOT EXISTS event_guests (
    event_id  TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    member_id TEXT NOT NULL,
    added_at  INTEGER NOT NULL,
    -- The pair is the identity: inviting somebody twice is inviting them.
    PRIMARY KEY (event_id, member_id)
);

-- "Which events is this member invited to", which is the question /events asks
-- once per signed-in visitor. The primary key already answers "who is on this
-- event", so only the other direction needs an index.
CREATE INDEX IF NOT EXISTS event_guests_by_member ON event_guests (member_id);
