// Blogger Atom parser. Supports:
//  • Google Takeout feed.atom (entries carry <blogger:type>POST|PAGE|COMMENT</blogger:type>, <blogger:status>)
//  • Legacy "Back up content" XML / public feeds (kind via <category scheme="...#kind" term="...#post">)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { decodeEntities } from "./util.mjs";

const tag = (xml, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml);
  return m ? m[1] : null;
};
const attr = (el, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i").exec(el);
  return m ? decodeEntities(m[2]) : null;
};
const unCdata = (s) => (s ?? "").replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");

/** Recursively find Blogger export files under a folder. */
export function findBloggerFeeds(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(atom|xml)$/i.test(name)) {
        const head = readFileSync(p, "utf8").slice(0, 4000);
        if (/<feed[\s>]/i.test(head) && !/<b:skin|<html[\s>]/i.test(head)) out.push(p);
      }
    }
  };
  walk(dir);
  return out;
}

/**
 * Parse an Atom document into normalized entries.
 * @returns {{posts: object[], skipped: {title:string, reason:string}[]}}
 */
export function parseBloggerAtom(xml, sourceName = "blogger") {
  const posts = [];
  const skipped = [];
  for (const [, entry] of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
    const title = decodeEntities(unCdata(tag(entry, "title") ?? "")).trim();

    // ---- determine kind / status ----
    let kind = (tag(entry, "blogger:type") || "").trim().toUpperCase();
    if (!kind) {
      const k = [...entry.matchAll(/<category\b[^>]*>/gi)].map((m) => m[0]).find((c) => /#kind/.test(attr(c, "scheme") || ""));
      const term = k ? attr(k, "term") || "" : "";
      kind = /#post$/.test(term) ? "POST" : /#page$/.test(term) ? "PAGE" : /#comment$/.test(term) ? "COMMENT" : term ? "OTHER" : "POST";
    }
    let status = (tag(entry, "blogger:status") || "").trim().toUpperCase();
    if (!status) status = /<app:draft>\s*yes\s*<\/app:draft>/i.test(entry) ? "DRAFT" : "LIVE";

    if (kind !== "POST") { if (kind !== "COMMENT" && kind !== "OTHER") skipped.push({ title, reason: `${kind.toLowerCase()} (not a post)` }); continue; }
    if (status !== "LIVE") { skipped.push({ title: title || "(untitled)", reason: `status ${status.toLowerCase()}` }); continue; }

    // ---- fields ----
    const contentEl = /<content\b[^>]*>([\s\S]*?)<\/content>/i.exec(entry);
    let html = contentEl ? unCdata(contentEl[1]) : "";
    if (contentEl && !/^\s*</.test(html)) html = decodeEntities(html); // escaped HTML (type="html")
    else if (contentEl && /&lt;/.test(html.slice(0, 200))) html = decodeEntities(html);

    const labels = [...entry.matchAll(/<category\b[^>]*>/gi)]
      .map((m) => m[0])
      .filter((c) => !/#kind/.test(attr(c, "scheme") || ""))
      .map((c) => attr(c, "term"))
      .filter(Boolean);

    const alt = [...entry.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).find((l) => attr(l, "rel") === "alternate");
    const filename = (tag(entry, "blogger:filename") || "").trim();
    const rawId = (tag(entry, "id") || "").trim();
    const idNum = (/post-(\d+)/.exec(rawId) || /(\d{6,})\s*$/.exec(rawId) || [])[1] || null;

    posts.push({
      source: sourceName,
      id: idNum ? `blogger-${idNum}` : null,
      title: title || "(untitled)",
      date: new Date((tag(entry, "published") || tag(entry, "updated") || "").trim()),
      updated: (tag(entry, "updated") || "").trim() || null,
      labels,
      html,
      url: alt ? attr(alt, "href") : filename ? filename : null,
    });
  }
  return { posts, skipped };
}
