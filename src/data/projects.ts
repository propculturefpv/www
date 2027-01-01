/**
 * What the club is building, for the feature on the front page and `/projects`.
 *
 * Each project has a site of its own that carries the details, so an entry here
 * says what it does for a pilot, how far along it is, and where to go next. The
 * footer names both by hand, so a new project gets added there too.
 */
export interface Project {
    slug: string;
    name: string;
    /** One line, for the card on the front page. */
    tagline: string;
    /** For `/projects`. */
    body: string[];
    url: string;
    cta: string;
    image: { src: string; width: number; height: number; alt: string };
}

export const projects: Project[] = [
    {
        slug: "hd-hero",
        name: "HD Hero",
        tagline:
            "New firmware for the HDZero Goggles 2 and Box Pro, with a menu you can read and a look at who's already on the air. It's in beta, and you can try it from an SD card.",
        body: [
            "You look through your goggles the whole flight, so they should be ready when you are, work every time, and never make you hunt for a setting. HD Hero is unofficial firmware for the HDZero Goggles 2 and Box Pro that we're building around exactly that.",
            "Open Spectrum before you plug in and you'll see which channels are in use. Every page of the menu works the same way, and if a recording stops on its own, the goggles start it again and tell you.",
            "It's in beta, and it runs from your SD card, so nothing gets flashed. Try it, then come tell us what you think in Discord.",
        ],
        url: "https://hdhero.propculturefpv.com",
        cta: "Try HD Hero",
        image: {
            src: "/projects/hd-hero.webp",
            width: 1440,
            height: 810,
            alt: "HD Hero's Spectrum page in the goggles, showing which race channels are in use and which are clear",
        },
    },
    {
        slug: "slate",
        name: "Slate",
        tagline:
            "Your camera's status, live in your goggles, so you know it's recording before you fly the line. Coming soon.",
        body: [
            "Everybody who flies with a camera has landed from a great pack and found out it never started recording. Slate puts your camera's status in your goggles, so if it says REC, it's recording.",
            "You'll see the mode, the battery and the space left on the card too, and your observer sees it all in the same feed. The board weighs about two grams, and there's no cable to the camera.",
            "It's coming soon, and its site has the cameras and quads it works with.",
        ],
        url: "https://slate.propculturefpv.com",
        cta: "See Slate",
        image: {
            src: "/projects/slate.jpg",
            width: 1200,
            height: 944,
            alt: "A render of the Slate board, a small black circuit board with a wireless module at one end",
        },
    },
];
