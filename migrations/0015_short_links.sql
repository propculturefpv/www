-- Short addresses for long ones: propculturefpv.com/go/<slug>.
--
-- Not the same thing as `friend_links` (0011). That is a public page of people
-- the club likes, where the address is the point. This is a redirect an admin
-- hands to somebody, no page lists it, and what it points at can be a signed
-- storage link four lines long.
--
-- `expires_at` is only the date somebody chose, and NULL means nobody did. A
-- signed link also carries a date of its own, and that one is read out of
-- `url` each time rather than copied here, so putting a fresh signed link
-- behind the same slug is one edit and cannot leave an old date behind.
--
-- The slug is the primary key and never changes: it is what somebody was sent.

CREATE TABLE IF NOT EXISTS short_links (
    slug        TEXT PRIMARY KEY,
    url         TEXT NOT NULL,
    note        TEXT NOT NULL DEFAULT '',
    expires_at  INTEGER,
    opened      INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);
