/**
 * The blog: one entry per post under /blog, newest first.
 *
 * Each post is its own page in `src/pages/blog/`, the same arrangement as the
 * /learn articles. This list is what the index needs to point at them, so list
 * only what is published.
 */
export interface Post {
    slug: string;
    title: string;
    /** One or two sentences, for the card and the page's meta description. */
    summary: string;
    /** The day it went up, as YYYY-MM-DD. */
    date: string;
    author: string;
}

export const posts: Post[] = [
    {
        slug: "hd-hero",
        title: "Why I Built HD Hero",
        summary:
            "I'm an engineer who fell for FPV and got tired of fighting my goggles. Here's how a torn recording turned into firmware for everybody.",
        date: "2026-12-31",
        author: "Nicholas Young",
    },
];

/** "January 1, 2027". Noon UTC, so no timezone moves it to another day. */
export const postDate = (date: string): string =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(
        new Date(`${date}T12:00:00Z`),
    );
