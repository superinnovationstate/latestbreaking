/**
 * A page that was taken down also has its title in lists and its lead in a feed. Until the next release is built
 * without it, the Worker cuts those entries out of what it serves. It only ever removes whole list items, feed
 * entries and sitemap addresses that this site's own renderer wrote.
 */
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const mentionsAny = (body: string, paths: readonly string[]): boolean => paths.some((p) => body.includes(`href="${p}"`) || body.includes(`${p}</loc>`) || body.includes(`${p}</id>`));

const ORIGIN_RE = "https?://[a-zA-Z0-9.-]+(?::\\d+)?";

export function withoutRemovedPages(body: string, paths: readonly string[]): string {
  return paths.reduce((text, path) => {
    const at = escapeRe(path);
    return text
      .replace(new RegExp(`<li><a href="${at}">[^<]*</a>(?: <span class="lb-note">[^<]*</span>)?</li>`, "g"), "")
      .replace(new RegExp(`[ \\t]*<url><loc>${ORIGIN_RE}${at}</loc>(?:<lastmod>[^<]*</lastmod>)?</url>\\n?`, "g"), "")
      .replace(/[ \t]*<entry>[\s\S]*?<\/entry>\n?/g, (entry) => (new RegExp(`<id>${ORIGIN_RE}${at}</id>`).test(entry) ? "" : entry));
  }, body);
}
