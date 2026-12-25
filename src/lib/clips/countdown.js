/**
 * How long a clip has left, in words.
 *
 * This lives on its own, in plain JS, because it is needed in two places that
 * cannot share a module otherwise: the server renders it into the share page so
 * the text is right before any script runs, and the browser recomputes it every
 * half minute so a page left open does not go stale. It was written twice at
 * first, and the two copies immediately disagreed: the server said three days
 * and the page said two, on the same clip, one second after upload.
 *
 * So there is one copy, and `meta.ts` calls this rather than reimplementing it.
 *
 * Rounds rather than floors, which is what that disagreement was about. A clip
 * is three days old the instant it exists, and flooring puts "deleted in 2
 * days" under a link the pilot uploaded a second ago. The exact timestamp is on
 * the upload page for anyone who needs it to the minute.
 */
export function humanRemaining(expiresAt, now = Date.now()) {
    const seconds = Math.max(0, Math.floor((expiresAt - now) / 1000));
    if (seconds <= 0) return "gone";
    const units = [
        [86400, "day"],
        [3600, "hour"],
        [60, "minute"],
    ];
    for (const [size, name] of units) {
        if (seconds >= size) {
            const count = Math.round(seconds / size);
            return `${count} ${name}${count === 1 ? "" : "s"}`;
        }
    }
    return "under a minute";
}
