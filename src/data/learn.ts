/**
 * The How It Works series: one entry per article under /learn.
 *
 * Each article is its own page in `src/pages/learn/`, written by hand, because
 * the figures are components and a markdown collection would have to grow a
 * way to embed them. This list is only what the index needs to point at them,
 * so adding an article is a page and an entry here, in that order.
 *
 * It is a series and reads in order: `part` is the reading order, and the
 * index sorts by it rather than by date. Each article picks up where the one
 * before stopped (ESC ends on "how does it get its duty cycle?", DShot opens
 * on it), so a new part goes where it fits in that chain, not on the end.
 *
 * There are no dates, on purpose. These are lessons about physics and
 * protocols that do not go stale, and a date on one reads as "this might be
 * out of date". If an article ever does need revising, fix the article.
 *
 * Only list what is published. A row for an article that does not exist yet
 * would be a promise on the index page with a 404 behind it, and the topics
 * coming next are Nicholas's to announce, not this file's.
 */
export interface LearnArticle {
    slug: string;
    /** Reading order in the series, from 1. */
    part: number;
    /** The short name on the index card. */
    title: string;
    /** One sentence on the card, and the page's meta description. */
    summary: string;
}

export const learnArticles: LearnArticle[] = [
    {
        slug: "esc",
        part: 1,
        title: "ESCs",
        summary:
            "How six switches turn a battery's steady voltage into three phases that spin a motor, and how the ESC knows when to switch without ever seeing the magnets.",
    },
    {
        slug: "dshot",
        part: 2,
        title: "DShot",
        summary:
            "How the flight controller tells four ESCs how hard to switch, thousands of times a second, why it stopped sending pulse widths, and what the ESC says back.",
    },
    {
        slug: "gyro",
        part: 3,
        title: "The Gyro And The Setpoint",
        summary:
            "How a shaking speck of silicon feels the quad rotate, how your stick becomes a rotation rate, and the gap between the two that the flight controller exists to close.",
    },
];
