/** Limits for a short link. The form reads these; `short.ts` enforces them. */

export const SHORT_ROOT = "/go";

export const MIN_SHORT_SLUG = 2;
export const MAX_SHORT_SLUG = 40;

/** Characters in a slug nobody chose: 40 random bits, too many to guess at. */
export const RANDOM_SLUG_LENGTH = 8;

/** Far more than a friend link gets, because a signed storage link is ~600. */
export const MAX_SHORT_URL = 2000;

export const MAX_SHORT_NOTE = 120;

/** How long a link can be told to last, in days. */
export const SHORT_DAYS = [1, 7, 30, 90];
