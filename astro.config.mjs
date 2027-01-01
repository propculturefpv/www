// @ts-check
import { defineConfig, fontProviders } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import sitemap from "@astrojs/sitemap";
import alpine from "@astrojs/alpinejs";
import { isAdminPath } from "./src/lib/admin/gate.mjs";
import { isUnlistedPath } from "./src/lib/signal/unlisted.mjs";

const site = import.meta.env.CF_PAGES_URL || "https://propculturefpv.com";

/**
 * Fonts, downloaded at build time and served from our own origin.
 *
 * Nothing here is fetched by the reader's browser from a third party: Astro
 * pulls the files during `astro build`, subsets them, and emits the @font-face
 * rules plus a fallback metric-matched to each face, so there is no layout
 * shift and no request to Google from a visitor's machine.
 *
 * This also fixes a quiet bug. `Layout.astro` carried a `font-humanist` class
 * that nothing ever defined, in Tailwind or anywhere else, so every page on
 * the site has been rendering in the browser's default UI font.
 */
const fonts = [
  {
    provider: fontProviders.google(),
    name: "Space Grotesk",
    cssVariable: "--font-space-grotesk",
    weights: [500, 600, 700],
    subsets: ["latin"],
    fallbacks: ["ui-sans-serif", "system-ui", "sans-serif"],
  },
  {
    provider: fontProviders.google(),
    name: "Source Sans 3",
    cssVariable: "--font-source-sans",
    weights: [400, 600, 700],
    subsets: ["latin"],
    fallbacks: ["ui-sans-serif", "system-ui", "sans-serif"],
  },
  {
    provider: fontProviders.google(),
    name: "JetBrains Mono",
    cssVariable: "--font-jetbrains-mono",
    weights: [400, 600],
    subsets: ["latin"],
    fallbacks: ["ui-monospace", "monospace"],
  },
];

/**
 * Keep the admin console out of the published sitemap.
 *
 * The pages already carry `noindex, nofollow`, which is what stops a crawler
 * indexing them. The sitemap is a different problem: it is a public file that
 * lists URLs, so leaving them in it is handing anybody who fetches
 * /sitemap-0.xml a map of the console, down to /admin/quarantine. It also
 * means Search Console reports every one of them as "submitted URL marked
 * noindex", which buries any real warning in noise.
 *
 * It imports the gate's own rule rather than restating it. `isAdminPath` is
 * anchored on the path segment, so "/administration" stays in the sitemap and
 * a panel added later drops out of it without anybody editing this file. A
 * second copy of "does this start with /admin" is a second thing to get wrong,
 * and the way it would go wrong here is silent.
 */
/**
 * The unlisted pages come out too, for a different reason.
 *
 * `/signal` is not private, it is hidden: it is the end of the beacon hunt in
 * `src/lib/signal/`, and nothing on the site links to it. A sitemap entry
 * would publish it to every crawler that reads one, which is a slower and
 * more thorough version of putting it in the nav.
 */
const sitemapFilter = (page) => {
  const { pathname } = new URL(page);
  return !isAdminPath(pathname) && !isUnlistedPath(pathname);
};

// https://astro.build/config
export default defineConfig({
  // Astro 7 defaults this to "jsx", which deletes a space that falls at a line
  // break. The prose here wraps before links all over the place, so the default
  // runs words together ("withNicholas Young") and the build stays green.
  compressHTML: true,
  site,
  fonts,
  // The first post went out a day before addresses had dates in them.
  redirects: { "/blog/hd-hero": "/blog/2026/12/31/introducing-hd-hero/" },
  adapter: cloudflare({ imageService: "compile" }),
  integrations: [sitemap({ filter: sitemapFilter }), alpine()],
  vite: {
    plugins: [tailwindcss()],
  },
});
