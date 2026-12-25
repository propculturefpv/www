/**
 * How a clip's size and runtime are written, in one place.
 *
 * This was copied into four files and the copies had already drifted: a clip
 * read as 24 MB on the page that uploaded it and 23 MB on the page that shared
 * it, because one counted in powers of ten and the other in powers of two. The
 * countdown had the same problem and the same fix.
 *
 * Powers of ten throughout, matching the Clip Finder, because that is what a
 * camera and a card are sold in.
 */

/**
 * "1.24 GB", "336 MB", "0.4 MB".
 *
 * Anything under ten megabytes keeps a decimal. Rounding to whole megabytes is
 * fine for a flight but turns a small clip into "0 MB", which reads as broken
 * rather than small.
 */
export function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
    if (n >= 1e7) return `${(n / 1e6).toFixed(0)} MB`;
    if (n >= 1e5) return `${(n / 1e6).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(n / 1e3))} KB`;
}

/** "7:12", or "" when the browser never told us the duration. */
export function formatDuration(seconds) {
    const s = Number(seconds) || 0;
    if (!s) return "";
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
