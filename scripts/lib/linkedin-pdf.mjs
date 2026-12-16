// LinkedIn "Save to PDF" profile parser.
// Uses `pdftotext -bbox-layout` (poppler) so the two-column layout can be split by x-position
// and the name/section headings/company vs role titles can be detected by line height and y-gap.
import { execFileSync } from "node:child_process";
import { decodeEntities } from "./util.mjs";

const SIDE_SECTIONS = ["Contact", "Top Skills", "Skills", "Languages", "Certifications", "Honors-Awards", "Honors & Awards", "Publications", "Patents"];
const MAIN_SECTIONS = ["Summary", "About", "Experience", "Education", "Projects", "Volunteer Experience", "Honors-Awards", "Honors & Awards", "Certifications", "Courses", "Organizations"];
const ALL_SECTIONS = new Set([...SIDE_SECTIONS, ...MAIN_SECTIONS]);

const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DATE_RANGE = new RegExp(`^(?:${MONTH}\\s+)?(\\d{4})\\s*[-–]\\s*(Present|(?:${MONTH}\\s+)?\\d{4})(?:\\s*\\(([^)]*)\\))?\\s*$`, "i");
const SINGLE_DATE = new RegExp(`^(?:${MONTH}\\s+)?(\\d{4})(?:\\s*\\(([^)]*)\\))?$`, "i");
const DURATION = /^(\d+\s+(years?|months?|yrs?|mos?)\s*)+$/i;
const PAGE_FOOTER = /^Page \d+ of \d+$/i;

function lines(pdfPath) {
  const xml = execFileSync("pdftotext", ["-bbox-layout", "-enc", "UTF-8", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const out = [];
  let pageNo = 0;
  for (const [, pageAttrs, page] of xml.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)) {
    pageNo++;
    const width = parseFloat(/width="([\d.]+)"/.exec(pageAttrs)?.[1] || "612");
    for (const [, la, body] of page.matchAll(/<line\b([^>]*)>([\s\S]*?)<\/line>/g)) {
      const n = (k) => parseFloat(new RegExp(`${k}="([\\d.]+)"`).exec(la)[1]);
      // Decode twice in case LinkedIn's PDF text itself contains literal entities like &amp;
      const raw = [...body.matchAll(/<word[^>]*>([\s\S]*?)<\/word>/g)].map((w) => w[1]).join(" ");
      const text = decodeEntities(decodeEntities(raw)).trim();
      if (!text || PAGE_FOOTER.test(text)) continue;
      out.push({ page: pageNo, x: n("xMin"), y: n("yMin"), h: n("yMax") - n("yMin"), text, side: n("xMin") < width * 0.3 });
    }
  }
  return out;
}

function splitSections(ls, known) {
  const sections = { _head: [] };
  let cur = "_head";
  for (const l of ls) {
    if (known.has(l.text)) { cur = l.text; sections[cur] ??= []; continue; }
    sections[cur].push(l);
  }
  return sections;
}

const joinWrapped = (arr) => {
  const out = [];
  for (const t of arr) {
    if (out.length && /^[a-z(,&]/.test(t)) out[out.length - 1] += " " + t;
    else out.push(t);
  }
  return out;
};

/** Join sidebar list items that wrap across lines (tight y-gap <= 14.5 on same page, or unclosed paren). */
function listSection(ls = []) {
  const out = [];
  let prev = null;
  for (const l of ls) {
    const tightWrap = prev && prev.page === l.page && (l.y - prev.y) <= 14.5;
    const unclosed = out.length && (/\([^)]*$/.test(out[out.length - 1]) || /\[[^\]]*$/.test(out[out.length - 1]));
    if (out.length && (tightWrap || unclosed || /^[a-z(,\[&]/.test(l.text))) {
      out[out.length - 1] += " " + l.text;
    } else {
      out.push(l.text);
    }
    prev = l;
  }
  return out;
}

function parseExperience(ls) {
  const t = ls.map((l) => l.text);
  const entries = [];
  const dateIdx = t.map((x, i) => (DATE_RANGE.test(x) || SINGLE_DATE.test(x) ? i : -1)).filter((i) => i >= 0);
  let lastOrg = null;
  dateIdx.forEach((di, k) => {
    const title = t[di - 1];
    let org = null;
    // Company name lines are taller (~16.9) than role titles (~16.2) and body text (~14.8).
    // If there's a duration line at di-2, company is at di-3; otherwise check if di-2 is a company heading.
    if (di >= 3 && DURATION.test(t[di - 2] || "")) {
      org = t[di - 3];
    } else if (di >= 2 && ls[di - 2].h >= 16.4) {
      org = t[di - 2];
    }
    if (!org) org = lastOrg;
    lastOrg = org;

    // Where does the next entry's header start?
    let end = t.length;
    if (k + 1 < dateIdx.length) {
      const nextDi = dateIdx[k + 1];
      if (nextDi >= 3 && DURATION.test(t[nextDi - 2] || "")) end = nextDi - 3;
      else if (nextDi >= 2 && ls[nextDi - 2].h >= 16.4) end = nextDi - 2;
      else end = nextDi - 1;
    }
    let desc = t.slice(di + 1, Math.max(di + 1, end));
    let location = null;
    if (desc.length && desc[0].length < 60 && /,|Singapore|Remote|Malaysia|Hybrid|On-site/i.test(desc[0]) && !/[.!?]$/.test(desc[0])) location = desc.shift();
    const m = DATE_RANGE.exec(t[di]) || SINGLE_DATE.exec(t[di]);
    const description = joinWrapped(desc).join(" ").replace(/C\+\s+\+/g, "C++");
    entries.push({ title, org, period: t[di].replace(/\s*\([^)]*\)\s*$/, ""), startYear: +m[1], location, description });
  });
  return entries;
}

function parseEducation(ls) {
  const t = ls.map((l) => l.text);
  const out = [];
  for (let i = 0; i < t.length; i++) {
    const next = t[i + 1] || "";
    if (/·\s*\(|\(\d{4}|\d{4}\s*[-–]/.test(next)) {
      const m = /^(.*?)\s*·?\s*\(([^)]*)\)\s*$/.exec(next);
      out.push({ title: t[i], org: m ? m[1].replace(/[·,\s]+$/, "") : next, period: m ? m[2] : null });
      i++;
    }
  }
  return out;
}

function parseProjects(ls) {
  const t = ls.map((l) => l.text);
  const out = [];
  t.forEach((x, i) => {
    if (DATE_RANGE.test(x) || SINGLE_DATE.test(x)) {
      const m = DATE_RANGE.exec(x) || SINGLE_DATE.exec(x);
      const descEnd = t.findIndex((y, j) => j > i + 1 && (DATE_RANGE.test(t[j + 1] || "") || SINGLE_DATE.test(t[j + 1] || "")));
      out.push({ title: t[i - 1], period: x, year: +m[1], description: joinWrapped(t.slice(i + 1, descEnd === -1 ? t.length : descEnd)).join(" ") });
    }
  });
  return out;
}

export function parseLinkedInPdf(pdfPath) {
  const all = lines(pdfPath);
  const side = all.filter((l) => l.side);
  const main = all.filter((l) => !l.side);

  const S = splitSections(side, ALL_SECTIONS);
  const M = splitSections(main, ALL_SECTIONS);

  const head = M._head.filter((l) => l.page === 1);
  const maxH = Math.max(...head.map((l) => l.h), 0);
  const nameIdx = head.findIndex((l) => l.h === maxH);
  const after = head.slice(nameIdx + 1).map((l) => l.text);
  const location = after.length > 1 ? after[after.length - 1] : null;
  const headline = (location ? after.slice(0, -1) : after).join(" ");

  const honorsRaw = [...listSection(S["Honors-Awards"]), ...listSection(S["Honors & Awards"]), ...listSection(M["Honors-Awards"]), ...listSection(M["Honors & Awards"])];
  const certsRaw = [...listSection(S.Certifications), ...listSection(M.Certifications)];

  return {
    name: head[nameIdx]?.text || null,
    headline: headline || null,
    location,
    about: listSection(M.Summary || M.About).join(" ").replace(/([.!?])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim() || null,
    contact: listSection(S.Contact),
    skills: [...listSection(S["Top Skills"]), ...listSection(S.Skills)],
    languages: listSection(S.Languages),
    certifications: certsRaw.map((title) => ({ title })),
    honors: honorsRaw.map((title) => ({ title, year: +(/\b(19|20)\d{2}\b/.exec(title)?.[0] || 0) || null })),
    experience: parseExperience(M.Experience || []),
    education: parseEducation(M.Education || []),
    projects: parseProjects(M.Projects || []),
    _debug: { sideSections: Object.keys(S), mainSections: Object.keys(M), lineCount: all.length },
  };
}
