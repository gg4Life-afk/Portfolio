// Download Blogger-hosted images locally and rewrite URLs in post HTML.
import { mkdirSync, existsSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { shortHash } from "./util.mjs";

const HOST_RE = /^(https?:)?\/\/([a-z0-9-]+\.)*(bp\.blogspot\.com|blogger\.googleusercontent\.com|googleusercontent\.com|ggpht\.com)\//i;
export const isBloggerImage = (u) => HOST_RE.test(u || "");

/** Ask Blogger's image CDN for the original/full-size rendition. */
export function fullSize(url) {
  let u = url.startsWith("//") ? "https:" + url : url;
  u = u.replace(/^http:/, "https:");
  // path-style size segment: /s320/, /w400-h300/, /s1600-h/ ...
  u = u.replace(/\/(s\d+(-[a-z0-9-]+)?|w\d+-h\d+(-[a-z0-9-]+)?|w\d+|h\d+)\/(?=[^/]+$)/i, "/s1600/");
  // suffix-style size: =w400-h300, =s320
  u = u.replace(/=(s\d+|w\d+(-h\d+)?)(-[a-z0-9-]+)*$/i, "=s1600");
  return u;
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif" };

/**
 * Localize every Blogger image in `html`.
 * @returns {Promise<{html:string, images:string[], failures:{url:string,error:string}[]}>}
 */
export async function localizeImages(html, slug, { assetsDir, publicPrefix = "/assets/images", cache = new Map(), offline = false }) {
  const urls = new Set();
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*(["'])([^"']+)\1/gi)) if (isBloggerImage(m[2])) urls.add(m[2]);
  // srcset candidates
  for (const m of html.matchAll(/\bsrcset\s*=\s*(["'])([^"']+)\1/gi))
    for (const c of m[2].split(",")) { const u = c.trim().split(/\s+/)[0]; if (isBloggerImage(u)) urls.add(u); }

  const dir = join(assetsDir, slug);
  const images = [];
  const failures = [];
  const map = new Map();

  for (const original of urls) {
    // href links to a full-size version of the same image typically differ only in size segment
    const key = fullSize(original);
    if (cache.has(key)) { map.set(original, cache.get(key)); continue; }
    const base = `${shortHash(key)}`;
    mkdirSync(dir, { recursive: true });
    const existing = readdirSync(dir).find((f) => f.startsWith(base + "."));
    if (existing) { const p = `${publicPrefix}/${slug}/${existing}`; cache.set(key, p); map.set(original, p); images.push(p); continue; }
    if (offline) { failures.push({ url: original, error: "offline mode" }); continue; }
    try {
      let res = await fetch(key, { redirect: "follow" });
      if (!res.ok && key !== original) res = await fetch(original.startsWith("//") ? "https:" + original : original, { redirect: "follow" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = (res.headers.get("content-type") || "").split(";")[0].trim();
      if (!type.startsWith("image/")) throw new Error(`not an image (${type || "unknown type"})`);
      const ext = EXT[type] || "img";
      const file = `${base}.${ext}`;
      writeFileSync(join(dir, file), Buffer.from(await res.arrayBuffer()));
      const p = `${publicPrefix}/${slug}/${file}`;
      cache.set(key, p); map.set(original, p); images.push(p);
    } catch (e) {
      failures.push({ url: original, error: String(e.message || e) });
    }
  }

  let out = html;
  for (const [from, to] of map) out = out.split(from).join(to);
  // drop srcset that may still reference remote sizes; local file is full size
  out = out.replace(/\s(srcset|data-original-(width|height))\s*=\s*(["'])[^"']*\3/gi, "");
  return { html: out, images: [...new Set(images)], failures };
}
