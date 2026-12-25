-- Collections: one link that holds several clips.
--
-- A clip's own record still lives in its R2 object's custom metadata, and that
-- does not change here. All this adds is the grouping, because grouping is the
-- one thing an object store cannot answer: "which clips belong together" needs
-- a query, and heading every object in the bucket to find out is not one.
--
-- So a collection row knows only its own identity, and membership is a join
-- table of clip ids. Rendering a collection means listing its clip ids here and
-- then heading each object for the real record. A clip that has expired or been
-- deleted simply fails to head and is skipped, which means the collection heals
-- itself rather than needing its rows swept in step with the bucket.

CREATE TABLE IF NOT EXISTS collections (
    id         TEXT PRIMARY KEY,
    member_id  TEXT NOT NULL,
    title      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_clips (
    collection_id TEXT NOT NULL,
    clip_id       TEXT NOT NULL,
    -- The order the clips were dropped, so a session reads in the order it was
    -- flown rather than in whatever order the uploads happened to finish. The
    -- client uploads several at once, so completion order is meaningless.
    position      INTEGER NOT NULL,
    added_at      INTEGER NOT NULL,
    PRIMARY KEY (collection_id, clip_id)
);

CREATE INDEX IF NOT EXISTS collection_clips_by_position
    ON collection_clips (collection_id, position);
CREATE INDEX IF NOT EXISTS collections_by_member ON collections (member_id);
