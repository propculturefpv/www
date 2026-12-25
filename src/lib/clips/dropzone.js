/**
 * Turning a drop into a day of flying.
 *
 * A pilot's evening comes off the card as folders: one per aircraft, clips
 * inside. Asking them to flatten that and then re-tag every clip in a web form
 * would be worse than the folders they already have, so the drop reads the
 * structure and the structure becomes the collection.
 *
 * The shape produced is deliberately shallow, because the model is exactly two
 * levels deep (a day, its aircraft) and nothing renders a third. Anything nested
 * deeper is flattened into its nearest aircraft rather than refused, since a
 * stray subfolder is far likelier to be a pilot's own filing than a mistake
 * worth an error message.
 */

/** Only descend this far. A cycle is impossible here, but a deep tree is not. */
const MAX_DEPTH = 6;

/**
 * Extensions we will even attempt. The server decides for real by sniffing the
 * bytes; this only exists so dropping a folder does not queue up its .srt
 * sidecars, .llc project files and .DS_Store and then show a wall of failures.
 */
const VIDEOISH = /\.(mp4|mov|m4v|webm|mkv)$/i;

const isVideo = (file) =>
    (file.type && file.type.startsWith("video/")) || VIDEOISH.test(file.name || "");

/** readEntries hands back at most 100 at a time and signals the end with []. */
function readAll(reader) {
    return new Promise((resolve) => {
        const out = [];
        const pump = () =>
            reader.readEntries((batch) => {
                if (!batch.length) return resolve(out);
                out.push(...batch);
                pump();
            }, () => resolve(out));
        pump();
    });
}

const fileOf = (entry) =>
    new Promise((resolve) => entry.file((f) => resolve(f), () => resolve(null)));

/** Walks one entry into { files, dirs } with dirs already recursed. */
async function walk(entry, depth = 0) {
    if (entry.isFile) {
        const file = await fileOf(entry);
        return file && isVideo(file) ? { files: [file], dirs: [] } : { files: [], dirs: [] };
    }
    if (!entry.isDirectory || depth >= MAX_DEPTH) return { files: [], dirs: [] };

    const entries = await readAll(entry.createReader());
    const files = [];
    const dirs = [];
    for (const child of entries) {
        const got = await walk(child, depth + 1);
        files.push(...got.files);
        // Deeper folders collapse into this one rather than becoming their own
        // group, because the page only draws two levels.
        for (const d of got.dirs) files.push(...d.files);
        if (child.isDirectory && got.files.length) dirs.push({ title: child.name, files: got.files });
    }
    return { files, dirs };
}

const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const sortFiles = (files) => files.sort((a, b) => byName(a.name, b.name));

/**
 * Reads a drop into { title, groups, loose }.
 *
 * - One folder dropped: its name is the day, its subfolders are the aircraft,
 *   and any clips sitting directly in it are loose.
 * - Several folders dropped: each is an aircraft and the day goes unnamed,
 *   because there is no folder to take a name from.
 * - Plain files dropped: all loose, no groups. This is the old behaviour and it
 *   has to keep working exactly as it did.
 */
export async function readDrop(dataTransfer) {
    const items = [...(dataTransfer.items || [])];
    const entries = items
        .map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null))
        .filter(Boolean);

    // No entry API (or a paste rather than a drag). Fall back to the flat list,
    // which is what every browser gives for a plain multi-file selection.
    if (!entries.length) {
        return { title: "", groups: [], loose: sortFiles([...(dataTransfer.files || [])].filter(isVideo)) };
    }

    const topFiles = [];
    const topDirs = [];
    for (const entry of entries) {
        const got = await walk(entry);
        if (entry.isDirectory) {
            topDirs.push({ title: entry.name, files: sortFiles(got.files), dirs: got.dirs });
        } else {
            topFiles.push(...got.files);
        }
    }

    if (topDirs.length === 1 && !topFiles.length) {
        const day = topDirs[0];
        const groups = day.dirs
            .map((d) => ({ title: d.title, files: sortFiles(d.files) }))
            .filter((g) => g.files.length)
            .sort((a, b) => byName(a.title, b.title));
        // A group's files are already counted inside day.files, so the loose
        // ones are whatever is left after removing them. Without this every
        // clip would be queued twice: once loose, once in its aircraft.
        const grouped = new Set(groups.flatMap((g) => g.files));
        return { title: day.title, groups, loose: sortFiles(day.files.filter((f) => !grouped.has(f))) };
    }

    if (topDirs.length > 1) {
        const groups = topDirs
            .map((d) => ({ title: d.title, files: sortFiles(d.files) }))
            .filter((g) => g.files.length)
            .sort((a, b) => byName(a.title, b.title));
        return { title: "", groups, loose: sortFiles(topFiles) };
    }

    return { title: topDirs[0]?.title || "", groups: [], loose: sortFiles([...topFiles, ...(topDirs[0]?.files || [])]) };
}

/** Every file in a read, in upload order, for counting and size checks. */
export const allFiles = (read) => [...read.loose, ...read.groups.flatMap((g) => g.files)];
