import { HtmlBasePlugin } from "@11ty/eleventy";
import { readFileSync } from "node:fs";

// Per-item manual overrides: { "<item id>": { "hidden": true, "category": "project", "featured": true } }
const overrides = JSON.parse(readFileSync("src/data/overrides.json", "utf8"));

const CATEGORIES = { projects: "project", achievements: "achievement" };

const newestFirst = (a, b) => b.date - a.date;
const visible = (item) => !overrides[item.data.id]?.hidden && !item.data.draft;
// An item's effective category (overrides.json wins over front matter / folder).
const categoryOf = (item) => overrides[item.data.id]?.category ?? item.data.category;

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(HtmlBasePlugin);
  eleventyConfig.addGlobalData("buildYear", new Date().getFullYear());
  eleventyConfig.addGlobalData("isProd", process.env.GITHUB_ACTIONS === "true" || process.env.NODE_ENV === "production");
  eleventyConfig.addWatchTarget("assets/images/header/");

  eleventyConfig.addPassthroughCopy({ assets: "assets" });
  eleventyConfig.addPassthroughCopy({ "src/css": "css" });
  eleventyConfig.addPassthroughCopy({ "src/js": "js" });

  const all = (api) =>
    api.getFilteredByGlob("src/content/**/*.md").filter(visible).sort(newestFirst);

  for (const [name, cat] of Object.entries(CATEGORIES)) {
    eleventyConfig.addCollection(name, (api) => all(api).filter((i) => categoryOf(i) === cat));
  }
  eleventyConfig.addCollection("everything", all);

  // ---- filters ----
  eleventyConfig.addFilter("readableDate", (d) =>
    new Date(d).toLocaleDateString("en-US", { month: "long", day: "2-digit", year: "numeric", timeZone: "UTC" })
  );
  eleventyConfig.addFilter("isoDate", (d) => new Date(d).toISOString().slice(0, 10));
  eleventyConfig.addFilter("year", (d) => new Date(d).getUTCFullYear());
  eleventyConfig.addFilter("rejectFeatured", (arr = []) => arr.filter((i) => !i.data?.featured));
  eleventyConfig.addFilter("limit", (arr, n) => (arr || []).slice(0, n));
  eleventyConfig.addFilter("excerpt", (html = "", len = 320) => {
    const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    const text = String(html).replace(/<[^>]+>/g, " ")
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m)
      .replace(/\s+/g, " ").trim();
    return text.length > len ? text.slice(0, len).replace(/\s\S*$/, "") + "…" : text;
  });
  // Unique tags with counts across a list of items, sorted by count desc then name.
  eleventyConfig.addFilter("tagCounts", (items = []) => {
    const m = new Map();
    for (const i of items) for (const t of i.data?.tags ?? i.tags ?? []) m.set(t, (m.get(t) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  });
  // "Month YYYY" → count archive (Contempo flat archive), newest first.
  eleventyConfig.addFilter("monthCounts", (items = []) => {
    const m = new Map();
    for (const i of [...items].sort((a, b) => new Date(b.date) - new Date(a.date))) {
      const k = new Date(i.date).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m];
  });
  // Year → count archive.
  eleventyConfig.addFilter("yearCounts", (items = []) => {
    const m = new Map();
    for (const i of items) {
      const y = new Date(i.date).getUTCFullYear();
      m.set(y, (m.get(y) || 0) + 1);
    }
    return [...m].sort((a, b) => b[0] - a[0]);
  });

  return {
    dir: { input: "src", includes: "_includes", data: "data", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: false, // imported posts are raw HTML (templateEngineOverride: html)
    // Set by the GitHub Action: "/" for <user>.github.io, "/<repo>/" for project repos.
    pathPrefix: process.env.PATH_PREFIX || "/",
  };
}
