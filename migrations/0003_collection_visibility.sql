-- Whether a collection appears on its uploader's profile.
--
-- Up to here nothing on this site was discoverable: a clip or a collection was
-- reachable only by an unguessable link, and that was the entire privacy model.
-- Profiles change that, so the choice gets a column rather than being implied by
-- the absence of one.
--
-- The default is 'listed', because a collection is a deliberate act of grouping
-- a session, which is the thing a pilot means to show. A single clip drop stays
-- unlisted and always will; that is the private handoff the tool started as.
-- If that default turns out to surprise people, this is a one word change here
-- and in the insert, not a migration.
ALTER TABLE collections ADD COLUMN visibility TEXT NOT NULL DEFAULT 'listed';

-- Profile pages ask "this member's live, listed collections, newest first", so
-- index exactly that.
CREATE INDEX IF NOT EXISTS collections_by_member_listed
    ON collections (member_id, visibility, created_at);
