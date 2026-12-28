/**
 * Downloading every clip in a collection, one file each.
 *
 * A member gets one download of a clip, and the ledger spends it when the GET
 * arrives, not when the file is safely on disk. So this cannot fire thirty
 * links and hope: a browser drops or blocks downloads that start on top of
 * each other. Each one is started, then the server is asked (with a HEAD,
 * which spends nothing) until it says that download has been spent. Only then
 * does the next one start. If the browser refuses, the run stops there and
 * every clip after it still has its download.
 *
 * Everything that touches the browser is passed in, so `check:clips` can drive
 * this without one.
 */

/**
 * How many downloads one click starts.
 *
 * They run side by side once started, and a closed laptop loses all of the
 * unfinished ones for good. This bounds that, and stays well under the number
 * of requests a browser will hold open to one site.
 */
export const BATCH_SIZE = 25;

/**
 * Starts each clip's download in turn.
 *
 * `ask(id)` resolves to the HEAD status, or 0 when the request itself failed.
 * `start(id)` hands the download to the browser.
 * `onDone(id, status)` fires for each clip that is finished with: 200 when
 * this run started it, otherwise the status that ruled it out.
 *
 * Resolves to why it ended: "done", "signed-out", "blocked" when a download
 * never reached the server, or "error" when the server could not be asked.
 */
export async function downloadEach(ids, { ask, start, wait, onDone, tries = 60 }) {
    for (const id of ids) {
        const before = await ask(id);
        if (before === 401) return "signed-out";
        // Already taken, expired or deleted. Nothing to start, and no reason
        // to hold up the rest.
        if (before === 403 || before === 404 || before === 410) {
            onDone(id, before);
            continue;
        }
        if (before !== 200) return "error";

        start(id);

        // Long, because the browser may be asking the member whether this site
        // may download several files, and that waits on a person.
        let spent = false;
        for (let i = 0; i < tries && !spent; i++) {
            await wait();
            spent = (await ask(id)) === 403;
        }
        if (!spent) return "blocked";
        onDone(id, 200);
    }
    return "done";
}
