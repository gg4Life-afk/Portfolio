// Duplicate detection between items (Blogger ↔ LinkedIn, and within Blogger).
const STOP = new Set("a an the of and or in on at to for with my our from by is was as i me we vs year project post part my".split(" "));

export function tokens(s = "") {
  return s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
}
// Distinctive tokens: acronyms in the original casing (WRO, IMDA), years, and long proper nouns.
function distinctive(s = "") {
  const out = new Set();
  for (const m of s.matchAll(/\b[A-Z]{2,}[A-Za-z]*\b|\b(19|20)\d{2}\b|\b[A-Z][a-z]{5,}[A-Z]?\w*\b/g)) out.add(m[0].toLowerCase());
  return out;
}
export const jaccard = (a, b) => {
  const A = new Set(a), B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  return A.size + B.size ? inter / (A.size + B.size - inter) : 0;
};
const year = (d) => (d ? new Date(d).getUTCFullYear() : null);

/** Score how likely two items describe the same thing. */
export function similarity(a, b) {
  const tj = jaccard(tokens(a.title), tokens(b.title));
  const da = distinctive(`${a.title} ${a.summary || ""}`), db = distinctive(`${b.title} ${b.summary || ""}`);
  const shared = [...da].filter((x) => db.has(x) && !/^(19|20)\d{2}$/.test(x));
  const ya = year(a.date) ?? a.year, yb = year(b.date) ?? b.year;
  let score = tj;
  const why = [`title overlap ${(tj * 100).toFixed(0)}%`];
  if (shared.length) { score += Math.min(0.15 * shared.length, 0.45); why.push(`shared keywords: ${shared.join(", ")}`); }
  if (ya && yb) {
    if (ya === yb) { score += 0.15; why.push(`same year ${ya}`); }
    else if (Math.abs(ya - yb) > 1) { score -= 0.3; why.push(`years differ (${ya} vs ${yb})`); }
  }
  return { score: Math.max(0, Math.min(score, 1)), why };
}

/**
 * Find duplicate pairs. Each candidate from `others` merges into its best match in `primary` when score ≥ merge.
 * Pairs with review ≤ score < merge are reported as "possible" but not merged.
 * `decisions` = { force: [[idA,idB]], reject: [[idA,idB]] } from overrides.json → _dedupe.
 */
export function findDuplicates(primary, others, { merge = 0.55, review = 0.35, decisions = {} } = {}) {
  const key = (x, y) => [x, y].sort().join("|");
  const forced = new Set((decisions.force || []).map(([x, y]) => key(x, y)));
  const rejected = new Set((decisions.reject || []).map(([x, y]) => key(x, y)));
  const merges = [], possible = [];
  for (const o of others) {
    let best = null;
    for (const p of primary) {
      if (p === o || p.id === o.id) continue;
      const s = similarity(p, o);
      const k = key(p.id, o.id);
      if (forced.has(k)) s.score = 1, s.why.push("forced by overrides.json");
      if (rejected.has(k)) continue;
      if (!best || s.score > best.s.score) best = { p, s };
    }
    if (!best) continue;
    if (best.s.score >= merge) merges.push({ keep: best.p, drop: o, ...best.s });
    else if (best.s.score >= review) possible.push({ a: best.p, b: o, ...best.s });
  }
  return { merges, possible };
}
