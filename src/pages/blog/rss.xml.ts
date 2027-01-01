import type { APIRoute } from "astro";
import { categories, posts } from "../../data/posts";

/** The blog as RSS, built from the same list as the index. */
export const prerender = true;

const esc = (s: string): string =>
    s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

export const GET: APIRoute = ({ site }) => {
    const url = (path: string) => esc(new URL(path, site).toString());

    const items = posts.map((post) => {
        const link = url(`/blog/${post.slug}/`);
        return `    <item>
      <title>${esc(post.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(`${post.date}T12:00:00Z`).toUTCString()}</pubDate>
      <dc:creator>${esc(post.author)}</dc:creator>
${post.categories.map((c) => `      <category>${esc(categories[c])}</category>`).join("\n")}
      <description>${esc(post.summary)}</description>
    </item>`;
    });

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Prop Culture Flight Club</title>
    <link>${url("/blog/")}</link>
    <atom:link href="${url("/blog/rss.xml")}" rel="self" type="application/rss+xml" />
    <description>What Prop Culture is building, breaking and figuring out, told by the people doing it.</description>
    <language>en-us</language>
${items.join("\n")}
  </channel>
</rss>
`;
    return new Response(xml, {
        headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
    });
};
