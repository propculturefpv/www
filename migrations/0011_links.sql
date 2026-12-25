-- A page of links, and the friends on it.
--
-- The club gets asked the same question often enough to be worth a page: who
-- else is flying around here, whose channel is worth watching, where do we
-- send somebody who is still in the simulator. Until now the answer was
-- whatever somebody typed into Discord that week, which means it was only ever
-- available to people already in the Discord.
--
--
-- WHY A TABLE AND NOT A DATA MODULE
--
-- `src/data/` already holds the lists that have no business changing without a
-- deploy: the fleet on /builds, the glossary, the founders on /about. A links
-- page is the opposite kind of list. A friend's channel moves, a crew folds, a
-- new crew turns up at a fly-in on Saturday and should be on the page by
-- Sunday, and none of that is worth a pull request. This is the argument 0009
-- made for the calendar, and it is most of the reason the console exists.
--
--
-- WHY NOTHING IS SEEDED BELOW
--
-- Deliberately, and it is the one thing here not to "fix" later.
-- `src/data/reactions.ts` is empty for the same reason and says so at the top:
-- the front page renders that section only when it has something in it,
-- because three plausible sounding quotes are three invented ones. A friend is
-- a real relationship with real people, and who is on this page is the club's
-- call and nobody else's. So the table ships empty, /links renders an honest
-- empty state, and the admin panel says plainly that the page has nothing on
-- it rather than waiting for somebody to notice.
--
--
-- WHY visibility RATHER THAN DELETING A ROW
--
-- The same two words `collections` and `pilot_profiles` use, so the site has
-- one vocabulary for "on a page" and "not on a page". Unlisted is how an entry
-- gets written before the club has agreed on it, and how a friend comes off
-- the page without throwing away the row and the blurb somebody wrote.

CREATE TABLE IF NOT EXISTS friend_links (
    id          TEXT PRIMARY KEY,
    -- What the thing is called, as its own people call it.
    name        TEXT NOT NULL,
    -- Where it points.
    --
    -- UNIQUE because two rows with one address is a double paste rather than a
    -- decision, and what it renders as is the same row twice on a public page.
    -- This index is what actually enforces it: `saveLink` looks first so the
    -- message can name the entry that already has the address, and that look
    -- has a window between it and the write.
    --
    -- It is the whole URL and not the host, so a friend's channel and their
    -- shop are two rows, which is right.
    url         TEXT NOT NULL UNIQUE,
    -- A sentence or two on why they are here. Plain text and never markdown:
    -- this is a caption on a card, and the narrow renderer in
    -- `src/lib/pilots/markdown.ts` exists for the one place that needs it.
    blurb       TEXT NOT NULL DEFAULT '',
    -- Which heading on the page the entry sits under.
    --
    -- Checked against the list in `src/lib/links/config.ts` on the way in
    -- rather than by a CHECK constraint here, because that list is the club's
    -- and will be argued about, and a constraint would make renaming a section
    -- a migration. A row carrying a category nobody recognises any more is
    -- folded back under the default by `groupLinks` rather than dropped, so
    -- retiring a section cannot make entries disappear off the page.
    category    TEXT NOT NULL DEFAULT 'friends',
    -- 'listed' or 'unlisted'. See above.
    visibility  TEXT NOT NULL DEFAULT 'listed',
    -- Where the entry sits in its section.
    --
    -- Zero, the default, means "no preference" and sorts alphabetically after
    -- everything that has a number. It does NOT mean first: if it did, every
    -- row nobody had touched would outrank the one somebody deliberately
    -- pinned, and pinning would need a negative number. `ORDER` in
    -- `src/lib/links/store.ts` carries the CASE that makes that true.
    --
    -- A number somebody types, not a drag handle. The ask was to be able to
    -- put a crew at the top of its section, and everything past this is a
    -- reordering interface for a page with a dozen rows on it.
    position    INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

-- The only order this page is ever read in, and the only query the public page
-- makes.
CREATE INDEX IF NOT EXISTS friend_links_in_order
    ON friend_links (category, position, name);
