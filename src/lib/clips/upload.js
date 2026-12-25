/**
 * The browser half of the clip drop.
 *
 * Files here run to hundreds of megabytes, so this does not hand a File to
 * fetch and hope. It slices the file into parts and pushes them at the Worker a
 * few at a time, which keeps every individual request small enough to survive
 * the Workers body limit, gives real progress instead of a spinner, and lets a
 * part that fails on a phone's wifi be retried on its own rather than starting
 * the whole upload again.
 *
 * The part size is decided by the server and echoed back at create. Do not
 * hardcode it here: R2 requires every part except the last to be exactly the
 * same size, so the two sides slicing differently is a corrupt upload, not a
 * slow one.
 */

const KEY = "pc.clips";

/** Remember an owner token so the share page can offer a delete button. */
export function remember(id, token, expiresAt) {
    try {
        const all = JSON.parse(localStorage.getItem(KEY) || "{}");
        all[id] = token;
        // Drop anything already past its date, so this cannot grow forever.
        const stamps = JSON.parse(localStorage.getItem(KEY + ".exp") || "{}");
        stamps[id] = expiresAt;
        const now = Date.now();
        for (const [k, v] of Object.entries(stamps)) {
            if (v < now) {
                delete stamps[k];
                delete all[k];
            }
        }
        localStorage.setItem(KEY, JSON.stringify(all));
        localStorage.setItem(KEY + ".exp", JSON.stringify(stamps));
    } catch {
        // Private browsing. The clip still uploads, the uploader just cannot
        // delete it early.
    }
}

export function mine() {
    try {
        const all = JSON.parse(localStorage.getItem(KEY) || "{}");
        const stamps = JSON.parse(localStorage.getItem(KEY + ".exp") || "{}");
        const now = Date.now();
        return Object.keys(all)
            .filter((id) => !stamps[id] || stamps[id] > now)
            .map((id) => ({ id, expiresAt: stamps[id] || 0 }))
            .sort((a, b) => b.expiresAt - a.expiresAt);
    } catch {
        return [];
    }
}

export function forget(id) {
    try {
        const all = JSON.parse(localStorage.getItem(KEY) || "{}");
        const stamps = JSON.parse(localStorage.getItem(KEY + ".exp") || "{}");
        delete all[id];
        delete stamps[id];
        localStorage.setItem(KEY, JSON.stringify(all));
        localStorage.setItem(KEY + ".exp", JSON.stringify(stamps));
    } catch {}
}

/**
 * Reads duration, dimensions and a still out of a file without uploading it.
 *
 * All of it is best effort. A goggle DVR that writes HEVC will not decode in
 * every browser, and when it does not, the clip is still perfectly shareable,
 * it just arrives with no poster and no runtime on the card. So every failure
 * path here returns partial data rather than throwing.
 */
/**
 * Chrome will not decode a blob whose type is video/quicktime: canPlayType
 * returns the empty string for it, exactly as it does for a served response.
 *
 * A .mov straight off a phone or a goggle arrives with that type on it, so
 * probing the File as handed over means those clips quietly lose their poster
 * and their runtime. Re-labelling the same bytes as video/mp4 is the same
 * decision the server makes when it sniffs the container, kept in step here.
 *
 * Constructing a Blob from a File references the underlying data rather than
 * copying it, so this costs nothing on a 500 MB pack.
 */
function playableBlob(file) {
    const type = /webm|matroska/i.test(file.type || "") ? "video/webm" : "video/mp4";
    return file.type === type ? file : new Blob([file], { type });
}

export function probe(file) {
    return new Promise((resolve) => {
        const url = URL.createObjectURL(playableBlob(file));
        const video = document.createElement("video");
        const done = (result) => {
            URL.revokeObjectURL(url);
            video.remove();
            resolve(result);
        };

        video.preload = "metadata";
        video.muted = true;
        video.playsInline = true;
        video.src = url;

        // Some files never fire an event at all. Without this the upload button
        // would sit disabled forever on exactly the footage that most needs
        // sharing, so cap the wait and carry on with nothing.
        const bail = setTimeout(() => done({ duration: 0, width: 0, height: 0, poster: null }), 8000);

        video.addEventListener("error", () => {
            clearTimeout(bail);
            done({ duration: 0, width: 0, height: 0, poster: null });
        });

        video.addEventListener("loadedmetadata", () => {
            const meta = {
                duration: Number.isFinite(video.duration) ? video.duration : 0,
                width: video.videoWidth || 0,
                height: video.videoHeight || 0,
                poster: null,
            };

            // A quarter of the way in, capped at one second. The first frame of
            // an FPV pack is a bench, a hand, or a black fade, and none of them
            // make a thumbnail worth clicking.
            const at = Math.min(1, (meta.duration || 4) * 0.25);
            let settled = false;

            video.addEventListener("seeked", () => {
                if (settled) return;
                settled = true;
                clearTimeout(bail);
                meta.poster = grabFrame(video);
                if (meta.poster instanceof Promise) {
                    meta.poster.then((blob) => done({ ...meta, poster: blob }));
                } else {
                    done(meta);
                }
            });

            try {
                video.currentTime = at;
            } catch {
                clearTimeout(bail);
                done(meta);
            }
        });
    });
}

function grabFrame(video) {
    try {
        const scale = Math.min(1, 1280 / (video.videoWidth || 1280));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round((video.videoWidth || 0) * scale);
        canvas.height = Math.round((video.videoHeight || 0) * scale);
        if (!canvas.width || !canvas.height) return null;
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        return new Promise((resolve) =>
            canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.82),
        );
    } catch {
        return null;
    }
}

async function json(res) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status}).`);
    return body;
}

/**
 * Runs `attempt` up to four times, backing off.
 *
 * Retries are what make this usable from a phone at a field. They are also why
 * every server route has to be safe to call twice: uploading the same part
 * number again just overwrites it, and that is relied on here.
 */
async function retry(attempt, signal) {
    let lastError;
    for (let i = 0; i < 4; i++) {
        if (signal?.aborted) throw new Error("Upload cancelled.");
        try {
            return await attempt();
        } catch (err) {
            lastError = err;
            // A refusal is a refusal. Retrying a 413 or a 415 just wastes the
            // pilot's time and their data allowance.
            if (err.permanent) throw err;
            await new Promise((r) => setTimeout(r, 400 * 2 ** i));
        }
    }
    throw lastError;
}

/** Uploads one file and returns the share link. */
export async function upload(
    file,
    { title = "", collectionId = "", onProgress = () => {}, signal } = {},
) {
    const headBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    let binary = "";
    for (const byte of headBytes) binary += String.fromCharCode(byte);

    onProgress({ phase: "probing", sent: 0, total: file.size });
    const meta = await probe(file);

    onProgress({ phase: "starting", sent: 0, total: file.size });
    const created = await json(
        await fetch("/api/clips/create", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                filename: file.name,
                size: file.size,
                title,
                // Present only for a multi-file drop. The server checks the
                // collection is this member's before it links anything into it,
                // so sending someone else's id gets a 403 rather than a clip in
                // their collection.
                ...(collectionId ? { collectionId } : {}),
                head: btoa(binary),
                duration: Math.round(meta.duration),
                width: meta.width,
                height: meta.height,
            }),
            signal,
        }),
    );

    const { id, ownerToken, uploadId, partSize, expiresAt } = created;
    const partCount = Math.max(1, Math.ceil(file.size / partSize));
    const parts = new Array(partCount);
    const progress = new Array(partCount).fill(0);
    let next = 0;

    const report = () => {
        const sent = progress.reduce((a, b) => a + b, 0);
        onProgress({ phase: "uploading", sent, total: file.size });
    };

    async function worker() {
        while (true) {
            const index = next++;
            if (index >= partCount) return;
            const start = index * partSize;
            const blob = file.slice(start, Math.min(start + partSize, file.size));

            const result = await retry(async () => {
                const res = await fetch(
                    `/api/clips/${id}/part?upload=${encodeURIComponent(uploadId)}&n=${index + 1}`,
                    { method: "PUT", body: blob, signal },
                );
                if (!res.ok) {
                    const body = await res.json().catch(() => ({}));
                    const err = new Error(body.error || `Part ${index + 1} failed.`);
                    // 4xx other than 429 means the server will say the same
                    // thing next time.
                    err.permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
                    throw err;
                }
                return res.json();
            }, signal);

            parts[index] = { partNumber: result.partNumber, etag: result.etag };
            progress[index] = blob.size;
            report();
        }
    }

    report();
    // Three at once. More does not go faster on the upstream a phone has, and
    // each one is a whole part held in memory on both ends.
    await Promise.all([worker(), worker(), worker()]);

    onProgress({ phase: "finishing", sent: file.size, total: file.size });
    const clip = await json(
        await fetch(`/api/clips/${id}/complete`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ uploadId, parts }),
            signal,
        }),
    );

    remember(id, ownerToken, expiresAt);

    // The poster is a nicety and is uploaded last on purpose. If it fails the
    // clip is already shareable, so swallow it.
    if (meta.poster) {
        try {
            await fetch(`/api/clips/${id}/poster`, {
                method: "PUT",
                headers: { "content-type": "image/jpeg", "x-clip-token": ownerToken },
                body: meta.poster,
                signal,
            });
        } catch {}
    }

    onProgress({ phase: "done", sent: file.size, total: file.size });
    return { ...clip, ownerToken };
}

/**
 * A clip's name, taken from its filename.
 *
 * Dropping a dozen clips and being asked to type a title for each one is why
 * nobody would use this twice, so the filename is the name. `hdz_0193.mp4`
 * becomes `hdz_0193`, which is exactly what a pilot calls it anyway.
 */
export function nameFromFile(file) {
    return String(file.name || "")
        .replace(/\.[^.]+$/, "")
        .slice(0, 120);
}
