-- Sub-collections: a day of flying, split by aircraft.
--
-- A pilot flies several aircraft in an evening and the clips arrive in folders
-- named after them, so the shape being modelled is Day -> Aircraft -> Clips.
--
-- That is done with a self reference rather than a second table. A
-- sub-collection IS a collection: it has a title, an owner, an expiry, and clips
-- attached through the same join table, so every route, page and permission
-- check that already works on a collection works on a sub-collection unchanged.
-- A separate "groups" table would have meant duplicating all of it.
--
-- Exactly one level is intended: a top level collection is the day, its children
-- are aircraft. Nothing enforces that in the schema because SQLite cannot
-- express it cheaply, so the API is what refuses to give a child a child. If
-- that check is ever lost, the page rendering is what breaks first, by
-- recursing.
ALTER TABLE collections ADD COLUMN parent_id TEXT;

-- Rendering a day means "give me this collection's children in order", so index
-- exactly that. Top level collections have parent_id NULL and are excluded from
-- this index by the partial predicate, which keeps it to the size of the child
-- rows only.
CREATE INDEX IF NOT EXISTS collections_by_parent
    ON collections (parent_id, created_at) WHERE parent_id IS NOT NULL;
