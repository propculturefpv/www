-- Members and the download ledger.
--
-- This is D1 and not KV because of one requirement: a member gets exactly one
-- download of a given clip. KV is eventually consistent, so a read-then-write
-- there can hand the same member two downloads if they click twice. Here the
-- primary key on (clip_id, member_id) makes the claim itself the check, and
-- INSERT OR IGNORE plus `meta.changes` tells the caller whether this request is
-- the one that took it.

CREATE TABLE IF NOT EXISTS members (
    id           TEXT PRIMARY KEY,
    provider     TEXT NOT NULL,
    provider_id  TEXT NOT NULL,
    handle       TEXT NOT NULL,
    avatar_url   TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    -- One member row per provider account, so signing in again finds the
    -- existing member rather than minting a second one with a new id and a
    -- fresh, empty download history.
    UNIQUE (provider, provider_id)
);

CREATE TABLE IF NOT EXISTS downloads (
    clip_id       TEXT NOT NULL,
    member_id     TEXT NOT NULL,
    downloaded_at INTEGER NOT NULL,
    PRIMARY KEY (clip_id, member_id)
);

-- Clips are deleted after three days but their ledger rows are not, and that is
-- deliberate: an id is never reused, so a stale row can only ever refer to a
-- clip that no longer exists. This index is for sweeping them by age later, and
-- for answering "how many people have taken this one" on the share page.
CREATE INDEX IF NOT EXISTS downloads_by_clip ON downloads (clip_id);
CREATE INDEX IF NOT EXISTS downloads_by_age ON downloads (downloaded_at);
