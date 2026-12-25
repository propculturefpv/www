/**
 * Limits for the hangar.
 *
 * These bound what one member can put in D1, and the arithmetic behind them is
 * written out in `migrations/0006_hangar.sql`. The short version: a `dump all`
 * off an F411 is about 37 KB, and 32 craft times 10 revisions of that is under
 * 12 MB of worst-case text per member against a 10 GB database.
 */

/**
 * Biggest dump accepted, per upload.
 *
 * 37 KB is a real F411 `dump all`. A big F7 with every resource, a full VTX
 * table and a pile of custom defines is bigger, but not seven times bigger, so
 * this has room without being a place to paste a log file. D1 caps a single
 * value at 2 MB, so this is well inside what the row can hold; the limit is
 * here to keep the table honest, not because the database is near anything.
 */
export const MAX_DUMP_BYTES = 256 * 1024;

/**
 * Revisions kept per craft, oldest pruned first.
 *
 * The whole reason to store a configuration is the day the current one is
 * wrong, so keeping only the newest would throw away the point. Ten is a
 * season of tinkering for a club pilot and about 370 KB of text.
 */
export const HISTORY_LIMIT = 10;

/**
 * Craft per member.
 *
 * A big personal fleet is a dozen airframes. This is generous enough that
 * nobody who flies a lot hits it, and low enough that the table cannot become
 * a backup drive.
 */
export const MAX_CRAFT_PER_MEMBER = 32;

/**
 * Longest name a member can give a craft.
 *
 * Betaflight's own `craft_name` maxes out around 15 characters, but this is not
 * that field: it is the member's own label, it never goes to a flight
 * controller, and "Halo 5in freestyle (spare)" is a reasonable thing to type.
 */
export const MAX_CRAFT_NAME = 48;
