-- A profile gets a face, an address, prose with shape, and more than two
-- links.
--
-- 0007 built the profile as a row a member owns. What it gave them was a
-- paragraph of flat text, a fixed pair of URL columns, and a page addressed by
-- their member id. This migration changes four things about that, and each one
-- has a reason that is not "more fields".
--
--
-- WHY A SLUG, AND WHY IT IS ALLOWED TO BE EMPTY
--
-- `/pilots/qqtgny7j8we2a070bxm0` is an address nobody can say out loud. The
-- directory is members only, so this is not about search engines; it is about
-- a pilot being able to tell somebody at the field where their page is, and
-- about a link in Discord looking like a person rather than a database key.
--
-- The column defaults to empty and the unique index below is partial, so
-- empty is not a value that can collide. That matters because every profile
-- written before this migration has no slug and must keep working: the route
-- resolves a slug first and falls back to the member id, so an old link never
-- breaks and a profile picks up its address the next time anybody saves it.
--
-- The rules for what a slug may be are in `src/lib/pilots/slug.ts`, not here,
-- for the same reason every other limit is in `src/lib/pilots/config.ts`: a
-- CHECK constraint can refuse a bad value but it cannot explain itself, and a
-- member who picked a taken name is owed a sentence rather than a 500. One
-- rule there is worth naming now because the schema cannot express it: a slug
-- that looks like a member id is refused. Member ids and slugs share a
-- namespace in the URL, so without that rule a member could claim another
-- member's id as their slug and take over their page, and the resolver would
-- hand it to them because it tries slugs first.
--
--
-- WHY A PHOTO IS A TIMESTAMP AND NOT A KEY
--
-- The image itself goes to R2, at `pilots/<member_id>/photo`, which is a key
-- derived entirely from the member. No key is stored here, because storing one
-- would make a second place that has to agree with the bucket, and the failure
-- is a row pointing at an object that is not there.
--
-- So this column answers two questions with one number. Non-zero means there
-- is a photo. The value is when it was written, which the page puts on the
-- image URL as a cache buster, so replacing a photo changes the URL even
-- though the key is the same and nobody is served last month's face from a
-- cache. Zero means no photo and the page falls back to the Discord avatar,
-- which is what it already did.
--
-- Note what this does NOT create: an orphan. A replacement overwrites the one
-- key a member has, so there is never a second object to clean up, and
-- deleting the profile deletes the object by the same derived key.
--
--
-- WHY LINKS BECAME ROWS
--
-- `video_url` and `social_url` were a fixed pair, which was a deliberate
-- choice in 0007 to keep a profile from becoming a link farm. It kept that
-- promise and also made the common case awkward: a pilot with a YouTube
-- channel, an Instagram, and one build log had to drop one of them.
--
-- Rows with a `kind` rather than a growing list of columns, because the two
-- kinds are the same shape (a position, a label, a URL) and are validated by
-- the same function. The only thing that differs is how the page draws them,
-- and that is not a reason for two tables. The ceiling that kept this from
-- being a link farm moves to `MAX_LINKS` and `MAX_VIDEOS` in config.ts, where
-- it can be argued about in English.
--
-- The old columns are copied into this table below and then left alone. They
-- are read by nothing after this migration ships, and dropping them is a
-- separate migration to run once this one has been live long enough to trust,
-- because a column dropped while the old code is still serving requests is an
-- outage and a column left in place is only untidy.

ALTER TABLE pilot_profiles ADD COLUMN slug TEXT NOT NULL DEFAULT '';

-- Partial, so the empty default is not a value two profiles can collide on.
-- This is the only thing stopping two members from claiming one address, and
-- it is in the schema rather than in a read-then-write in the store because
-- two tabs saving the same new slug at the same moment would both see it free.
CREATE UNIQUE INDEX IF NOT EXISTS pilot_profiles_slug
    ON pilot_profiles (slug) WHERE slug != '';

-- 0 means no photo. Otherwise the epoch milliseconds the current one was
-- written, used as the cache buster on the image URL.
ALTER TABLE pilot_profiles ADD COLUMN photo_at INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS pilot_links (
    id        TEXT PRIMARY KEY,
    -- The owner, on the row, exactly as `pilot_aircraft.member_id` is and for
    -- the same reason: the ownership predicate travels with the data, so no
    -- refactor can drop it by losing a join.
    member_id TEXT NOT NULL,
    -- 'link' or 'video'. Both are a URL a member typed and both are validated
    -- by the same `cleanUrl`; the difference is that a video gets drawn as
    -- something to watch and a link gets drawn as somewhere to go.
    kind      TEXT NOT NULL CHECK (kind IN ('link', 'video')),
    -- The member's order within their kind, 0 upwards. Rewritten from scratch
    -- on every save, so there are no gaps to reconcile.
    position  INTEGER NOT NULL,
    -- What to call it. Optional: a bare URL is a legitimate answer, and the
    -- page falls back to the host name, which is usually the right label
    -- anyway for a channel or a profile.
    label     TEXT NOT NULL DEFAULT '',
    -- http or https only, enforced in `src/lib/pilots/profile.ts`. This is the
    -- string that ends up in an href on a page every club member is signed in
    -- to, which is the whole reason that check exists.
    url       TEXT NOT NULL
);

-- Every read is "one member's links, in their order". Nothing asks for a link
-- by id alone, and the kind is in the index because the page draws the two
-- kinds in separate sections.
CREATE INDEX IF NOT EXISTS pilot_links_by_member
    ON pilot_links (member_id, kind, position);

-- Carry the old pair over, so nobody's links disappear on the deploy that
-- ships this. The id has to be unique and generated in SQL rather than by
-- `newClipId`, so it is built from the member id and a fixed suffix: these two
-- rows per member can only ever be inserted once, by this statement.
INSERT INTO pilot_links (id, member_id, kind, position, label, url)
SELECT member_id || '-v0', member_id, 'video', 0, '', video_url
  FROM pilot_profiles
 WHERE video_url != '';

INSERT INTO pilot_links (id, member_id, kind, position, label, url)
SELECT member_id || '-l0', member_id, 'link', 0, '', social_url
  FROM pilot_profiles
 WHERE social_url != '';
