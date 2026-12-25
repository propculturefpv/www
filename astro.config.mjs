// @ts-check
import { defineConfig, fontProviders } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import sitemap from "@astrojs/sitemap";
import alpine from "@astrojs/alpinejs";
import { isAdminPath } from "./src/lib/admin/gate.mjs";
import { isUnlistedPath } from "./src/lib/signal/unlisted.mjs";

const site = import.meta.env.CF_PAGES_URL || "https://propculturefpv.com";

/** The exact detection in astro/dist/runtime/server/render/util.js. */
const IS_NODE_SNIFF =
  'const isNode = typeof process !== "undefined" && Object.prototype.toString.call(process) === "[object process]";';

const IS_NODE_PINNED = "const isNode = false;";

/**
 * Astro sniffs for Node to pick a response body, and gets it wrong on workerd.
 *
 * `renderPage()` branches on that `isNode` const: Node gets an async iterable
 * body, everything else gets a ReadableStream. Inside the built Worker the
 * sniff answers true, because with `nodejs_compat` the bundled `process` is
 * faithful enough to report "[object process]". Cloudflare's `Response`
 * constructor does not accept an async iterable, so it stringifies the object
 * instead, and every server rendered page is served as the 15 bytes
 * "[object Object]" with a 200 and a text/html content type. Nothing throws,
 * nothing is logged, and the status code is still correct, which is why this
 * sat in production looking like a working site.
 *
 * Prerendered pages are unaffected: they are rendered at build time and served
 * as files. That is why the whole site looked fine until the members-only gate
 * moved /tools from prerendered to server rendered, and the tools section went
 * blank while /about stayed up. /account and /pilots had been serving the same
 * 15 bytes since they landed.
 *
 * There is no adapter or config option for this (astro 6.4.8 and
 * @astrojs/cloudflare 13.7.0 are both current), so the const is pinned off for
 * the build. `false` is the correct answer for every runtime this project
 * ships to, and the ReadableStream branch is the one Workers wants; the Node
 * branch exists for `astro dev`, which does not go through this build.
 *
 * Delete this once upstream stops trusting `process` to identify the runtime.
 * The check below fails the build rather than passing silently, since a plugin
 * that quietly stops matching would put the blank pages straight back.
 */
function pinAstroRuntimeSniff() {
  let patched = false;

  return {
    name: "propculture:pin-astro-runtime-sniff",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      if (!id.includes("astro/dist/runtime/server/render/util")) return null;
      if (!code.includes(IS_NODE_SNIFF)) return null;
      patched = true;
      return { code: code.replace(IS_NODE_SNIFF, IS_NODE_PINNED), map: null };
    },
    renderChunk(code) {
      // Belt to the transform's braces. If Astro's runtime reaches the bundle
      // by a path the transform did not see, catch it in the emitted chunk;
      // the string is not minified in this build.
      if (!code.includes(IS_NODE_SNIFF)) return null;
      patched = true;
      return { code: code.replace(IS_NODE_SNIFF, IS_NODE_PINNED), map: null };
    },
    closeBundle() {
      if (patched) return;
      throw new Error(
        "propculture:pin-astro-runtime-sniff matched nothing. Astro's runtime " +
          "detection has changed shape, so check whether renderPage() still " +
          "hands workerd an async iterable body before removing this plugin.",
      );
    },
  };
}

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
  site,
  fonts,
  adapter: cloudflare({ imageService: "compile" }),
  integrations: [sitemap({ filter: sitemapFilter }), alpine()],
  vite: {
    plugins: [pinAstroRuntimeSniff(), tailwindcss()],
  },
});
