#!/usr/bin/env node
// Importer: Blogger takeout + LinkedIn PDF  →  staged content + duplicate-review report.
//
//   npm run import                    # stage into .import-staging/ and write import_review.md (nothing in src/ changes)
//   npm run import -- --apply         # after approving the review: copy staged files into src/content + src/data/profile.json
//
// Options: --offline (skip image downloads)  --feed-url <url> (use a public Blogger feed instead of the takeout; testing only)
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync, copyFileSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findBloggerFeeds, parseBloggerAtom } from "./lib/blogger.mjs";
import { localizeImages } from "./lib/images.mjs";
import { parseLinkedInPdf } from "./lib/linkedin-pdf.mjs";
import { classify } from "./lib/classify.mjs";
import { findDuplicates, similarity, tokens, jaccard } from "./lib/dedupe.mjs";
import { frontMatter, readFrontMatter, slugify, stripTags, isoDate, shortHash } from "./lib/util.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const P = (...p) => join(ROOT, ...p);
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };

const STAGING = P(".import-staging");
const CONTENT = P("src/content");
const DIRS = { project: "projects", achievement: "achievements", featured: "featured" };
const overrides = existsSync(P("src/data/overrides.json")) ? JSON.parse(readFileSync(P("src/data/overrides.json"), "utf8")) : {};


// ───────────────────────────────────────────────────────────── stage
async function stage() {
  rmSync(STAGING, { recursive: true, force: true });
  mkdirSync(STAGING, { recursive: true });
  const log = (...a) => console.log("•", ...a);
  const report = { skipped: [], imageFailures: [], blogInternalDupes: [], warnings: [] };

  // 1. Blogger ------------------------------------------------------------
  let xmls = [];
  const feedUrl = opt("--feed-url");
  if (feedUrl) {
    report.warnings.push(`Blogger posts were read from the PUBLIC feed ${feedUrl}, not the takeout. Test run only: drafts and unlisted posts are missing.`);
    let start = 1;
    for (;;) {
      const u = `${feedUrl}${feedUrl.includes("?") ? "&" : "?"}max-results=150&start-index=${start}`;
      const xml = await (await fetch(u)).text();
      xmls.push({ name: u, xml });
      const n = (xml.match(/<entry[\s>]/g) || []).length;
      if (n < 150) break;
      start += n;
    }
  } else {
    const dir = P("source-data/blogger-takeout");
    const feeds = existsSync(dir) ? findBloggerFeeds(dir) : [];
    if (!feeds.length) report.warnings.push("No Blogger feed (.atom/.xml) found under source-data/blogger-takeout/.");
    xmls = feeds.map((f) => ({ name: relative(ROOT, f), xml: readFileSync(f, "utf8") }));
  }
  let posts = [];
  for (const { name, xml } of xmls) {
    const { posts: p, skipped } = parseBloggerAtom(xml, "blogger");
    log(`Blogger: ${p.length} live posts from ${name}`);
    posts.push(...p);
    report.skipped.push(...skipped.map((s) => ({ ...s, file: name })));
  }

  // Exact/near duplicates inside Blogger (same post exported twice, re-posts)
  posts.sort((a, b) => b.date - a.date);
  const seen = [];
  posts = posts.filter((p) => {
    p.id ||= `blogger-${shortHash(p.title + p.date.toISOString())}`;
    // only near-identical titles posted close together (re-posts), not merely related topics
    const sameTitle = (s) => jaccard(tokens(s.title), tokens(p.title)) >= 0.9 && Math.abs(s.date - p.date) < 1000 * 86400 * 30;
    const twin = seen.find((s) => s.id === p.id || sameTitle(s));
    if (twin) { report.blogInternalDupes.push({ keep: twin, drop: p, why: twin.id === p.id ? ["same post id"] : ["near-identical title", ...similarity(twin, p).why] }); return false; }
    seen.push(p);
    return true;
  });

  // 2. Localize images + classify ----------------------------------------
  const cache = new Map();
  const items = [];
  const usedSlugs = new Set();
  for (const p of posts) {
    let slug = slugify(p.title);
    if (usedSlugs.has(slug)) slug = `${slug}-${isoDate(p.date)}`;
    usedSlugs.add(slug);
    process.stdout.write(`  images: ${slug} … `);
    const { html, images, failures } = await localizeImages(p.html, slug, { assetsDir: P("assets/images"), cache, offline: flag("--offline") });
    console.log(`${images.length} ok${failures.length ? `, ${failures.length} failed` : ""}`);
    report.imageFailures.push(...failures.map((f) => ({ ...f, post: p.title })));
    const text = stripTags(html);
    const c = classify({ title: p.title, text, labels: p.labels });
    const ov = overrides[p.id] || {};
    items.push({
      id: p.id, title: p.title, date: p.date, slug,
      category: ov.category || c.category, reason: ov.category ? "overrides.json" : c.reason,
      tags: p.labels, thumbnail: images[0] || null, html: cleanHtml(html), summary: text.slice(0, 400),
      sources: ["blogger"], sourceUrl: p.url, hidden: !!ov.hidden,
    });
  }

  // 3. LinkedIn PDF (check both linkedin-pdf/ and linkedin-archive/) or linkedin.txt fallback
  const pdfDirs = [P("source-data/linkedin-pdf"), P("source-data/linkedin-archive")];
  const pdfs = pdfDirs
    .filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d).filter((f) => /\.pdf$/i.test(f)).map((f) => join(d, f)));
  const txtFallback = P("source-data/linkedin-pdf/linkedin.txt");
  let li = null;
  if (!pdfs.length && existsSync(txtFallback)) {
    const raw = readFileSync(txtFallback, "utf8").trim();
    li = { name: null, headline: null, location: null, about: raw || null, skills: [], languages: [], certifications: [], honors: [], experience: [], education: [], projects: [], _debug: { source: "linkedin.txt" } };
    log("LinkedIn: loaded plain-text fallback from source-data/linkedin-pdf/linkedin.txt");
  } else if (!pdfs.length) {
    report.warnings.push("No LinkedIn PDF found under source-data/linkedin-pdf/ or source-data/linkedin-archive/ — profile.json left unchanged.");
  } else {
    if (pdfs.length > 1) report.warnings.push(`Several PDFs found; using ${relative(ROOT, pdfs[0])}.`);
    li = parseLinkedInPdf(pdfs[0]);
    log(`LinkedIn: ${li.experience.length} experience, ${li.education.length} education, ${li.honors.length} honors, ${li.certifications.length} certifications, ${li.projects.length} projects, ${li.skills.length} skills`);
  }

  const liItems = [];
  if (li) {
    const mk = (kind, e, category) => ({
      id: `linkedin-${kind}-${slugify(e.title, 40)}`, title: e.title, category, reason: `LinkedIn ${kind}`,
      date: e.year ? new Date(Date.UTC(e.year, 0, 1)) : null, year: e.year || null, dateApprox: true,
      summary: e.description || "", html: e.description ? `<p>${escapeHtml(e.description)}</p>` : "",
      tags: [], thumbnail: null, sources: ["linkedin-pdf"], linkedinPeriod: e.period || null,
    });
    li.honors.forEach((h) => liItems.push(mk("honor", h, "achievement")));
    li.certifications.forEach((h) => liItems.push(mk("certification", { ...h, year: +(/\b(19|20)\d{2}\b/.exec(h.title)?.[0] || 0) || null }, "achievement")));
    li.projects.forEach((p) => liItems.push(mk("project", p, "project")));
  }

  // 4. Dedupe LinkedIn ↔ Blogger -----------------------------------------
  const decisions = overrides._dedupe || {};
  const { merges, possible } = findDuplicates(items, liItems, { decisions });
  for (const m of merges) {
    m.keep.sources = [...new Set([...m.keep.sources, ...m.drop.sources])];
    m.keep.linkedin = { title: m.drop.title, ...(m.drop.linkedinPeriod ? { period: m.drop.linkedinPeriod } : {}) };
  }
  const dropped = new Set(merges.map((m) => m.drop));
  const finalLi = liItems.filter((x) => !dropped.has(x));
  for (const x of finalLi) {
    const ov = overrides[x.id] || {};
    if (ov.category) { x.category = ov.category; x.reason = "overrides.json"; }
    x.hidden = !!ov.hidden;
    x.slug = slugify(x.title);
  }
  // Experience ↔ Blogger cross-references (informational; experience lives on the About page)
  const related = [];
  for (const e of li?.experience || []) {
    const cand = { title: `${e.title} ${e.org || ""}`, summary: e.description, year: e.startYear };
    let best = null;
    for (const it of items) { const s = similarity(it, cand); if (!best || s.score > best.s.score) best = { it, s }; }
    if (best && best.s.score >= 0.3) related.push({ exp: e, item: best.it, ...best.s });
  }

  // 5. Write staged files -------------------------------------------------
  const all = [...items, ...finalLi].sort((a, b) => (b.date || 0) - (a.date || 0));
  const written = [];
  for (const it of all) {
    const dir = join(STAGING, "content", DIRS[it.category]);
    mkdirSync(dir, { recursive: true });
    const datePart = it.date ? isoDate(it.date) : "undated";
    const file = join(dir, `${datePart}-${it.slug}.md`);
    const isFeatured = it.category === "featured" || /^about me$/i.test(it.title);
    const fm = frontMatter({
      id: it.id, title: it.title, date: it.date ? isoDate(it.date) : "1970-01-01",
      dateApprox: it.dateApprox || undefined, undated: it.date ? undefined : true,
      hideDate: isFeatured || undefined,
      tags: it.tags, thumbnail: it.thumbnail || undefined, sources: it.sources, sourceUrl: it.sourceUrl || undefined,
      linkedin: it.linkedin, draft: it.hidden || undefined, featured: isFeatured || undefined,
      permalink: isFeatured ? "/about-me/" : `/${DIRS[it.category]}/${it.slug}/`, // explicit: html engine doesn't render template permalinks
      generated: true, templateEngineOverride: "html",
    });
    writeFileSync(file, `${fm}\n${it.html.trim() || "<p></p>"}\n`);
    written.push(relative(STAGING, file));
  }
  let profile = null;
  if (li) {
    const current = JSON.parse(readFileSync(P("src/data/profile.json"), "utf8"));
    profile = {
      name: li.name || current.name, headline: li.headline || current.headline, location: li.location || current.location,
      avatar: current.avatar, about: li.about || current.about,
      experience: li.experience.map(({ title, org, period, location, description }) => ({ title, org, period, location, description })),
      education: li.education, skills: li.skills, languages: li.languages,
      honors: li.honors.map(({ title }) => ({ title })), certifications: li.certifications,
    };
    writeFileSync(join(STAGING, "profile.json"), JSON.stringify(profile, null, 2) + "\n");
  }
  writeFileSync(join(STAGING, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString(), files: written, profile: !!profile }, null, 2));

  // 6. Review report ------------------------------------------------------
  const md = renderReport({ all, items, finalLi, merges, possible, related, li, report, profile });
  writeFileSync(join(STAGING, "import_review.md"), md);
  log(`Staged ${written.length} items → ${relative(ROOT, STAGING)}/  (review: .import-staging/import_review.md)`);
  log("Nothing in src/ was changed. Approve with:  npm run import -- --apply");
}

// ───────────────────────────────────────────────────────────── apply
function apply() {
  const manifestPath = join(STAGING, "manifest.json");
  if (!existsSync(manifestPath)) { console.error("No staged import found. Run `npm run import` first."); process.exit(1); }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  // remove previously generated (non-manual) files
  let removed = 0, kept = 0;
  for (const d of Object.values(DIRS)) {
    const dir = join(CONTENT, d);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const fm = readFrontMatter(readFileSync(join(dir, f), "utf8"));
      if (fm.generated === true && fm.manual !== true) { rmSync(join(dir, f)); removed++; } else kept++;
    }
  }
  const manualIds = new Set();
  for (const d of Object.values(DIRS)) {
    const dir = join(CONTENT, d);
    if (existsSync(dir)) for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) manualIds.add(readFrontMatter(readFileSync(join(dir, f), "utf8")).id);
  }
  let added = 0, skippedManual = 0;
  for (const rel of manifest.files) {
    const src = join(STAGING, rel);
    const id = readFrontMatter(readFileSync(src, "utf8")).id;
    if (manualIds.has(id)) { skippedManual++; continue; } // hand-edited copy wins
    const dest = join(CONTENT, relative("content", rel));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    added++;
  }
  if (manifest.profile) copyFileSync(join(STAGING, "profile.json"), P("src/data/profile.json"));
  console.log(`Applied: ${added} items written, ${removed} old generated files replaced, ${kept} manual files untouched, ${skippedManual} skipped (manual override exists)${manifest.profile ? ", profile.json updated" : ""}.`);
}

// ───────────────────────────────────────────────────────────── helpers
function cleanHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\sstyle=(["'])[^"']*\1/gi, (m) => (/text-align:\s*center/i.test(m) ? ' style="text-align:center"' : "")) // drop Blogger inline fonts/colors
    .replace(/<span>\s*<\/span>/gi, "")
    .split("\n").map((l) => l.trimStart()).join("\n"); // no leading indentation
}
function escapeHtml(s) { return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
const d = (x) => (x ? isoDate(x) : "—");
const cell = (s = "") => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

function renderReport({ all, items, finalLi, merges, possible, related, li, report, profile }) {
  const by = (cat) => all.filter((x) => x.category === cat);
  const L = [];
  L.push(`# Import review`, ``, `Generated ${new Date().toLocaleString("en-SG")}. **Nothing in \`src/\` has changed yet.** Staged files are in \`.import-staging/\`.`, ``);
  for (const w of report.warnings) L.push(`> [!WARNING]`, `> ${w}`, ``);
  L.push(`## Summary`, ``, `| | Count |`, `|---|---|`,
    `| Blogger posts (live) | ${items.length} |`, `| LinkedIn items (honors, certifications, projects) | ${finalLi.length + merges.length} |`,
    `| **Merged duplicates** | **${merges.length}** |`, `| Possible duplicates (not merged) | ${possible.length} |`,
    `| Blogger internal duplicates removed | ${report.blogInternalDupes.length} |`,
    `| → Projects | ${by("project").length} |`, `| → Achievements | ${by("achievement").length} |`, `| → Featured (Home) | ${by("featured").length} |`,
    `| Images failed | ${report.imageFailures.length} |`, ``);

  L.push(`## Merged duplicates`, ``);
  if (!merges.length && !report.blogInternalDupes.length) L.push(`None.`, ``);
  if (merges.length) {
    L.push(`The Blogger post is kept as the main item. The LinkedIn entry is dropped and stored as \`linkedin:\` provenance in the post's front matter.`, ``,
      `| Kept (Blogger) | Dropped (LinkedIn) | Score | Why |`, `|---|---|---|---|`);
    for (const m of merges) L.push(`| ${cell(m.keep.title)} (${d(m.keep.date)}) | ${cell(m.drop.title)} | ${m.score.toFixed(2)} | ${cell(m.why.join("; "))} |`);
    L.push(``, `To undo a merge, add it to \`src/data/overrides.json\` → \`"_dedupe": { "reject": [["<blogger id>", "<linkedin id>"]] }\` and re-run.`, ``);
    L.push(`<details><summary>IDs</summary>`, ``, ...merges.map((m) => `- \`${m.keep.id}\` ⟵ \`${m.drop.id}\``), ``, `</details>`, ``);
  }
  if (report.blogInternalDupes.length) {
    L.push(`### Blogger posts exported twice`, ``, `| Kept | Removed | Why |`, `|---|---|---|`);
    for (const x of report.blogInternalDupes) L.push(`| ${cell(x.keep.title)} (${d(x.keep.date)}) | ${cell(x.drop.title)} (${d(x.drop.date)}) | ${cell(x.why.join("; "))} |`);
    L.push(``);
  }

  L.push(`## Possible duplicates (not merged, please decide)`, ``);
  if (!possible.length) L.push(`None.`, ``);
  else {
    L.push(`| Blogger | LinkedIn | Score | Why | To force a merge |`, `|---|---|---|---|---|`);
    for (const p of possible) L.push(`| ${cell(p.a.title)} | ${cell(p.b.title)} | ${p.score.toFixed(2)} | ${cell(p.why.join("; "))} | \`["${p.a.id}", "${p.b.id}"]\` → \`_dedupe.force\` |`);
    L.push(``);
  }

  if (related.length) {
    L.push(`## LinkedIn experience ↔ Blogger posts (cross-reference only)`, ``, `Experience entries go on the About page, not into the feeds. These posts look related:`, ``, `| Experience | Related post | Score |`, `|---|---|---|`);
    for (const r of related) L.push(`| ${cell(r.exp.title)} @ ${cell(r.exp.org || "")} (${cell(r.exp.period)}) | ${cell(r.item.title)} | ${r.score.toFixed(2)} |`);
    L.push(``);
  }

  for (const [cat, label] of [["featured", "Featured (pinned on Home, date hidden)"], ["project", "Projects"], ["achievement", "Achievements"]]) {
    const list = by(cat);
    L.push(`## ${label} (${list.length}, newest first)`, ``);
    if (!list.length) { L.push(`None.`, ``); continue; }
    L.push(`| Date | Title | Source | Images | Why this category | ID |`, `|---|---|---|---|---|---|`);
    for (const x of list) L.push(`| ${x.date ? d(x.date) + (x.dateApprox ? " ≈" : "") : "**undated**"} | ${cell(x.title)}${x.hidden ? " *(hidden)*" : ""} | ${x.sources.join(" + ")} | ${(x.html.match(/\/assets\/images\//g) || []).length} | ${cell(x.reason)} | \`${x.id}\` |`);
    L.push(``);
  }
  L.push(`To move an item to another section: \`"<id>": { "category": "project" }\` in \`src/data/overrides.json\`. To hide one: \`{ "hidden": true }\`.`, ``);

  const undated = all.filter((x) => !x.date);
  if (undated.length) L.push(`## Undated items`, ``, `These LinkedIn entries have no year, so they sort last. Please add a date or tell me one.`, ``, ...undated.map((x) => `- ${x.title} (\`${x.id}\`)`), ``);

  if (report.imageFailures.length) {
    L.push(`## Image download failures`, ``, `| Post | URL | Error |`, `|---|---|---|`);
    for (const f of report.imageFailures) L.push(`| ${cell(f.post)} | ${cell(f.url)} | ${cell(f.error)} |`);
    L.push(``);
  }
  if (report.skipped.length) {
    L.push(`## Skipped Blogger entries`, ``, ...report.skipped.map((s) => `- ${s.title || "(untitled)"}: ${s.reason}`), ``);
  }
  if (profile) {
    L.push(`## Profile (from LinkedIn PDF)`, ``,
      `- **Name:** ${profile.name}`, `- **Headline:** ${profile.headline}`, `- **Location:** ${profile.location}`,
      `- **About:** ${(profile.about || "—").slice(0, 300)}${(profile.about || "").length > 300 ? "…" : ""}`,
      `- **Experience:** ${profile.experience.map((e) => `${e.title} @ ${e.org} (${e.period})`).join("; ") || "—"}`,
      `- **Education:** ${profile.education.map((e) => `${e.title}${e.org ? ", " + e.org : ""}`).join("; ") || "—"}`,
      `- **Skills:** ${profile.skills.join(", ") || "—"}`,
      ``, `<details><summary>Parser debug</summary>`, ``, "```json", JSON.stringify(li._debug, null, 2), "```", ``, `</details>`, ``);
  }
  L.push(`---`, `**Approve:** \`npm run import -- --apply\`. This replaces previously generated files in \`src/content/\` and never touches files marked \`manual: true\`.`);
  return L.join("\n") + "\n";
}

// ───────────────────────────────────────────────────────────── main (after all declarations)
if (flag("--apply")) apply();
else await stage();
