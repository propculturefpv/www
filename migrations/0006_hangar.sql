-- The hangar: a member's craft, and the configuration on each of them.
--
-- A member points the fleet tool at a craft, pastes a Betaflight `dump all`,
-- and the site keeps it. The point of keeping it is the day after a bad flash:
-- "give me back what was on this quad yesterday." That single sentence decides
-- most of what is below.
--
--
-- WHY D1 AND NOT R2
--
-- Clips are in R2 and have no database at all (see 0002), so the obvious move
-- was to do the same here and keep only metadata in D1. It is the wrong shape
-- for this, for four reasons.
--
--   Size. A `dump all` off an F411 is about 37 KB of ASCII. That is a large
--   column and a laughably small object. R2 bills a Class A write for every
--   put and a Class B read for every get, and charges storage on a minimum
--   object size; D1 charges rows written and rows read. At 37 KB the round
--   trip to a second store costs more than the bytes do.
--
--   Every read is already a query. Nothing ever asks for a configuration
--   without first asking "whose craft is this, and which revision" — questions
--   only the database can answer. R2 would mean a D1 query and then a second
--   network hop for the payload on literally every read, where here the text
--   comes back on the same statement that proved the caller owns it.
--
--   Two stores that can drift. A clip's record lives in its own object, so it
--   cannot outlive its bytes or be orphaned by them (0002 says exactly this).
--   Split a configuration across D1 and R2 and that property is gone in both
--   directions: a failed put leaves a row pointing at nothing, and a failed
--   delete leaves 37 KB of somebody's dump in a bucket that nothing
--   references and nothing will ever sweep. For key material that has been
--   redacted but is still personal, an orphan nobody can see is the worst
--   possible outcome.
--
--   Deleting has to be believable. "Delete this craft" must actually remove
--   the text, in one statement, now. In D1 that is a DELETE. Across two
--   stores it is a DELETE and a best-effort bucket call that may fail.
--
-- The bound this puts on D1 is small. `MAX_CRAFT_PER_MEMBER` (32) times
-- `HISTORY_LIMIT` (10 revisions) times ~37 KB is under 12 MB of worst-case
-- text per member, and a realistic member is five craft and a handful of
-- revisions, well under a megabyte. D1 allows 10 GB per database and 2 MB per
-- row, so both the row and the database have room to spare. If a member ever
-- needs a dump bigger than `MAX_DUMP_BYTES` (256 KiB), that limit is the thing
-- to revisit, not this decision.
--
--
-- WHY A HISTORY AND NOT JUST THE LATEST
--
-- One row per craft, overwritten on every upload, would be simpler and would
-- also throw away the only reason a member uploads at all. A dump is worth
-- storing precisely on the day the current one is wrong. So each upload is a
-- revision, and `HISTORY_LIMIT` of them are kept per craft, oldest pruned
-- first. Ten is a season of tinkering for a club pilot and about 370 KB.
--
-- Re-uploading an unchanged dump does NOT make a revision: the store compares
-- the SHA-256 against the newest one and stamps `updated_at` instead. Without
-- that, a member who uploads after every flight night would push ten identical
-- copies through the window in a fortnight and evict the one genuinely
-- different configuration they were keeping. The dedupe is what makes the
-- window mean "the last ten times this craft changed" rather than "the last
-- ten times anyone pressed the button."
--
--
-- WHAT IS NOT STORED, AND WHY IT IS STRIPPED BEFORE IT GETS HERE
--
-- A `dump all` is not just settings. It carries secrets, and a club site
-- holding raw dumps for every member would be holding key material for their
-- radio links. Every configuration is redacted server-side, in the store's
-- write path, BEFORE the INSERT below runs. Not on the way out, not as an
-- option, and never on the trust that the browser did it: the browser belongs
-- to the member and can be modified, and a bug on that side would silently
-- persist secrets here forever. See `src/lib/hangar/redact.ts`, whose
-- `REDACTIONS` constant is the whole list.
--
--   expresslrs_uid       Derived from the pilot's ELRS BINDING PHRASE. A real
--                        dump carries `set expresslrs_uid = 0,0,177,166,164,159`
--                        and anyone holding those six bytes can bind to that
--                        receiver. This is key material; publishing it is
--                        publishing the key. It is the reason this whole
--                        paragraph exists.
--   expresslrs_model_id  Pairs with the UID to identify one link.
--   *_uid                Anything a future firmware adds that is shaped like a
--                        binding secret, by suffix, so a new setting is
--                        redacted before anyone has heard of it.
--   craft_name           Identifies a person, as does the `# name:` comment
--   pilot_name           Betaflight writes above the settings.
--   mcu_id, signature    Identify one specific physical board, not a board type.
--
-- This is safe to do on the way in because every setting the fleet tool
-- compares (the osd_*, the rates, the alarms) survives redaction untouched: a
-- redacted dump plans identically to its original for every key that was not
-- redacted. Note `osd_craft_name_pos` is NOT redacted and must not be; it is a
-- screen position, matched by exact name, not by the substring "craft_name".
--
-- `craft.name` therefore has to be a column the member types, because the
-- stored text says `craft_name = REDACTED` and cannot be parsed for it. It
-- also has to be the member's own name rather than the board type, since
-- `board_name` is not unique: three pairs of craft in a normal fleet share a
-- board.

CREATE TABLE IF NOT EXISTS craft (
    id          TEXT PRIMARY KEY,
    member_id   TEXT NOT NULL,
    -- What the member calls it. Their key for the aircraft, and the one thing
    -- here that cannot come from the dump, since the dump's own name is
    -- redacted before it is stored.
    name        TEXT NOT NULL,
    -- The target from the newest configuration's `board_name` line, kept for
    -- display only. Never an identifier: a fleet routinely holds several craft
    -- on the same board.
    board_name  TEXT NOT NULL DEFAULT '',
    -- The `# Betaflight / ...` line, trimmed. Display only, same as above.
    firmware    TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    -- One craft per name per member, so uploading again for "Halo" lands on
    -- the Halo that already exists and extends its history, instead of minting
    -- a second Halo with an empty one. This is the same reasoning as the
    -- UNIQUE on members (0001): the upload names the row, so the name has to
    -- be able to find it. It also means the upsert can be a single statement
    -- with no read-then-write race between two tabs.
    UNIQUE (member_id, name)
);

-- The account page asks "this member's craft, most recently touched first",
-- so index exactly that.
CREATE INDEX IF NOT EXISTS craft_by_member ON craft (member_id, updated_at);

CREATE TABLE IF NOT EXISTS craft_configs (
    id          TEXT PRIMARY KEY,
    craft_id    TEXT NOT NULL,
    -- Denormalised from `craft`, deliberately, and it is a safety property
    -- rather than a shortcut. Every statement that reads or deletes a
    -- configuration filters on `member_id` on THIS row, so the ownership
    -- predicate travels with the data and no query can lose it by forgetting a
    -- join. A configuration read that joins to `craft` for the owner is one
    -- refactor away from being a configuration read that does not, and this is
    -- the table where that mistake hands one member another member's radio
    -- settings. It is written once at insert from the session, and no route
    -- updates it.
    member_id   TEXT NOT NULL,
    -- The redacted dump, exactly as it will be handed back: same bytes, same
    -- line endings. A dump read off a board is CRLF throughout and stays that
    -- way, so a member who downloads this can paste it straight into the CLI
    -- and a diff against the original shows only the masked values.
    dump        TEXT NOT NULL,
    -- Of the redacted text, so it is a fingerprint of what is actually stored.
    sha256      TEXT NOT NULL,
    bytes       INTEGER NOT NULL,
    -- What redaction masked in this dump, comma separated, so the member can
    -- be told exactly what was removed rather than being asked to take it on
    -- faith. It is also auditable: a row whose dump mentions a redacted
    -- setting but whose list is empty is a redaction bug, and that is a query
    -- rather than a code review.
    redacted    TEXT NOT NULL DEFAULT '',
    -- Copied onto the revision as well as the craft, because a revision has to
    -- be self-describing. Restoring one means knowing what it was taken off.
    board_name  TEXT NOT NULL DEFAULT '',
    firmware    TEXT NOT NULL DEFAULT '',
    captured_at INTEGER NOT NULL
);

-- Both queries this table has are "the revisions of one craft, newest first":
-- listing them, and finding the ones to prune past HISTORY_LIMIT.
CREATE INDEX IF NOT EXISTS craft_configs_by_craft
    ON craft_configs (craft_id, captured_at);

-- Deleting a member's whole hangar, and the sweep that would follow a member
-- being removed, both go by member.
CREATE INDEX IF NOT EXISTS craft_configs_by_member ON craft_configs (member_id);
