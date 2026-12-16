// Small shared helpers for the importer (no external deps).
import { createHash } from "node:crypto";

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(s = "") {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export const stripTags = (html = "") => decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

export function slugify(s = "", max = 60) {
  return (
    s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      .slice(0, max).replace(/-+$/, "") || "untitled"
  );
}

export const shortHash = (s, n = 8) => createHash("sha1").update(s).digest("hex").slice(0, n);
export const isoDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** YAML front matter writer for simple scalars / string arrays / flat objects. */
export function frontMatter(obj) {
  const q = (v) => JSON.stringify(String(v)); // JSON strings are valid YAML
  const lines = ["---"];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || (Array.isArray(v) && !v.length)) continue;
    if (Array.isArray(v)) lines.push(`${k}: [${v.map(q).join(", ")}]`);
    else if (typeof v === "boolean" || typeof v === "number") lines.push(`${k}: ${v}`);
    else if (v instanceof Date) lines.push(`${k}: ${isoDate(v)}`);
    else if (typeof v === "object") {
      lines.push(`${k}:`);
      for (const [k2, v2] of Object.entries(v)) if (v2 != null) lines.push(`  ${k2}: ${q(v2)}`);
    } else lines.push(`${k}: ${q(v)}`);
  }
  lines.push("---");
  return lines.join("\n");
}

/** Minimal YAML front matter reader (only what frontMatter() writes + `manual: true`). */
export function readFrontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v === "true" || v === "false") v = v === "true";
    else if (/^".*"$/.test(v)) { try { v = JSON.parse(v); } catch {} }
    out[kv[1]] = v;
  }
  return out;
}
