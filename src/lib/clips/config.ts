/**
 * Shared limits for the clip drop.
 *
 * These are duplicated into the browser by `/tools/drop`, so anything here has
 * to hold on both sides. The server treats every one of them as the authority
 * and re-checks; the client copies exist only so a pilot is told a file is too
 * big before it spends ten minutes uploading it.
 */

/** How long a clip lives. The whole product is this number. */
export const TTL_DAYS = 3;
export const TTL_MS = TTL_DAYS * 24 * 60 * 60 * 1000;
export const TTL_SECONDS = TTL_MS / 1000;

/**
 * Multipart part size.
 *
 * A Workers request body caps out at 100 MB on the free plan, so parts have to
 * stay well under that. Every part is buffered whole in the isolate before it
 * is handed to R2 (see `part.ts` for why), which is the other reason to keep
 * this small: three concurrent uploads at 8 MiB is 24 MiB of the 128 MB
 * isolate, and that is the real ceiling.
 *
 * R2 wants every part except the last to be exactly this size, so the client
 * must slice on this boundary and not round it.
 */
export const PART_SIZE = 8 * 1024 * 1024;

/**
 * Biggest clip we accept.
 *
 * Started at 512 MiB and that was simply too small: a five minute HDZero pack
 * is comfortably a gigabyte, so half the footage from a normal evening was
 * refused. Nothing structural wanted 512 MiB. R2 allows 10,000 parts, so at
 * `PART_SIZE` the ceiling is nearer 78 GiB, and R2 storage is about $0.015 per
 * GB-month with free egress, so three days of a few gigabytes costs less than
 * a cent. The limit exists to stop the bucket becoming someone's backup drive,
 * not to ration a club.
 *
 * Then 2 GiB was too small too: a long HDZero or analog session off one card
 * runs well past it, so it went to 15 GiB (1,920 parts). Past
 * `R2_MAX_PUT_BYTES` a clip can be uploaded and shared but not retitled; see
 * that constant.
 */
export const MAX_CLIP_BYTES = 15 * 1024 * 1024 * 1024;

/**
 * Biggest object R2's Workers binding will take in one `put`: 5 GiB less
 * 5 MiB. Uploads never meet it, because they are multipart. A retitle does,
 * because it rewrites the whole object with one `put` (see the PATCH in
 * `api/clips/[id]/index.ts`), so a retitle above this is refused up front
 * rather than streamed for minutes and then failed by R2.
 */
export const R2_MAX_PUT_BYTES = 5 * 1024 * 1024 * 1024 - 5 * 1024 * 1024;

/**
 * Hard ceiling on part numbers, and the only thing bounding a clip's real size.
 *
 * The size the client declares at create time is used to tell it how many
 * parts to cut, but it is a claim, and nothing later checks the upload against
 * it. What does bound the upload is this: parts are refused
 * above `PART_SIZE` and refused above this number, so no clip can exceed the
 * two multiplied together no matter what was declared.
 */
export const MAX_PARTS = Math.ceil(MAX_CLIP_BYTES / PART_SIZE);

/** Biggest poster frame. The client encodes JPEG at 1280 wide, so this is slack. */
export const MAX_POSTER_BYTES = 2 * 1024 * 1024;

/** Longest title we will store and render. */
export const MAX_TITLE_LENGTH = 120;

/*
 * There is deliberately no daily upload ceiling.
 *
 * There was one, twice: 8 clips / 3 GiB, then 24 clips / 16 GiB. Both were set
 * from a guess at what an evening looks like and both were wrong, because an
 * evening is not a fixed size. What they actually did was tell a member who
 * had just landed that the tool was closed until tomorrow, which is the one
 * moment the tool is for.
 *
 * What still bounds this: uploading requires a club member signed in, a clip
 * is capped at MAX_CLIP_BYTES, and everything deletes itself after TTL_DAYS.
 * Three days of storage is about $0.015 per GB-month with free egress, so the
 * bill rises with use rather than falling off a cliff, and a member abusing it
 * is a person to talk to rather than a number to tune.
 */

/**
 * Containers we accept, keyed by the bytes that identify them rather than by
 * the type the browser guessed. See `sniff.ts`.
 *
 * Everything here has to play in a `<video>` element, because the share page is
 * a `<video>` element. That rules out raw h.265 in MKV, which some goggles
 * write and no browser plays, so a pilot who uploads one would get a clip that
 * shares fine and shows a black rectangle.
 */
export const ACCEPTED_TYPES = ["video/mp4", "video/webm"] as const;

export type AcceptedType = (typeof ACCEPTED_TYPES)[number];

/** Object keys. One prefix so a single lifecycle rule covers both. */
export const KEY_PREFIX = "clips/";
export const videoKey = (id: string) => `${KEY_PREFIX}${id}/video`;
export const posterKey = (id: string) => `${KEY_PREFIX}${id}/poster.jpg`;
