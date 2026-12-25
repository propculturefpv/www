/**
 * Content collections.
 *
 * There are none.
 *
 * There was one, `events`: a glob over markdown files in
 * `src/content/events/`. The calendar moved into D1 in
 * `migrations/0009_events.sql` so the admin console could create an event
 * instead of printing frontmatter for somebody to paste into a file, and the
 * collection and its seven files went with it. What that cost, and why it was
 * worth it, is written at the top of that migration.
 *
 * This file is kept rather than deleted because Astro reads it to decide
 * whether the project has collections at all, and an empty export is a
 * clearer answer to the next person than a missing file.
 */
export const collections = {};
