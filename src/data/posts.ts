/**
 * The blog: one entry per post under /blog, newest first.
 *
 * Each post is its own page in `src/pages/blog/`, the same arrangement as the
 * /learn articles. This list is what the index needs to point at them, so list
 * only what is published.
 *
 * A post's address is its date and a short name, `/blog/2026/12/31/introducing-hd-hero`,
 * and the file in `src/pages/blog/` has the same path. If an address ever
 * changes, add the old one to `redirects` in `astro.config.mjs`.
 */
export const categories = {
    cameras: "Cameras",
    firmware: "Firmware",
    goggles: "Goggles",
    hardware: "Hardware",
    "open-source": "Open Source",
} as const;

export type Category = keyof typeof categories;

export interface Post {
    /** The date, then a short name. Also the path of the page file. */
    slug: string;
    title: string;
    /** One or two sentences, for the card and the page's meta description. */
    summary: string;
    /** The day it went up, as YYYY-MM-DD. */
    date: string;
    author: string;
    /** Shown on `/blog/category/<key>`, which exists for any category in use. */
    categories: Category[];
}

export const posts: Post[] = [
    {
        slug: "2027/01/01/introducing-slate",
        title: "Introducing Slate",
        summary:
            "Some shots only happen once, so I want to be certain the camera's ready when I take off. Slate puts its status in your goggles.",
        date: "2027-01-01",
        author: "Nicholas Young",
        categories: ["cameras", "goggles", "hardware"],
    },
    {
        slug: "2026/12/31/introducing-hd-hero",
        title: "Introducing HD Hero",
        summary:
            "People love the HDZero goggles, but the software hasn't kept up with the hardware. HD Hero is open firmware that sets out to change that.",
        date: "2026-12-31",
        author: "Nicholas Young",
        categories: ["firmware", "goggles", "open-source"],
    },
];

/** "January 1, 2027". Noon UTC, so no timezone moves it to another day. */
export const postDate = (date: string): string =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(
        new Date(`${date}T12:00:00Z`),
    );
