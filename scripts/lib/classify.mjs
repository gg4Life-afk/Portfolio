// Keyword-based category classifier: project | achievement (or featured for "About Me"). Returns { category, reason }.
const RULES = {
  achievement: [
    /\b(olympiad|robocup|competition|championship|tournament|contest|hackathon|challenge cup)\b/i,
    /\b(award|awarded|winner|won|champion|runner[- ]?up|finalist|placed|placing|medal|gold|silver|bronze|1st|2nd|3rd|first place|second place|third place)\b/i,
    /\b(scholarship|certificate|certified|certification|honou?r|recogni[sz]ed|dean'?s list|badge|prefect|participation|participated|hack'?n'?flag|ctf)\b/i,
    /\b(vice[- ]?president|president|captain|appointed|leader(ship)? role|exco|chairperson)\b/i,
  ],
  project: [
    /\b(project|prototype|prototyping|build|building|built|fabricat\w*|design(ed|ing)?|cad|inventor|fusion 360|solidworks|3d print\w*|arduino|raspberry pi|catapult|mechanism|circuit|code|coding|programm\w*|lego|technics?|tynker|games?|balloon|robot (car|arm|kit))\b/i,
  ],
};
const LABEL_MAP = {
  project: /^(my\s+)?(projects?|builds?|engineering|cad|maker)$/i,
  achievement: /^(my\s+)?(achievements?|awards?|competitions?|leadership|cca)$/i,
};

export function classify({ title = "", text = "", labels = [] }) {
  if (/^about me$/i.test(title.trim())) {
    return { category: "featured", reason: "pinned About Me featured post" };
  }
  for (const [cat, re] of Object.entries(LABEL_MAP)) {
    const hit = labels.find((l) => re.test(l));
    if (hit) return { category: cat, reason: `label “${hit}”` };
  }
  const score = { achievement: 0, project: 0 };
  const why = { achievement: [], project: [] };
  const body = text.slice(0, 3000);
  for (const cat of ["achievement", "project"]) {
    for (const re of RULES[cat]) {
      const t = re.exec(title);
      if (t) { score[cat] += 3; why[cat].push(`title “${t[0]}”`); continue; }
      const matches = body.match(new RegExp(re.source, "gi")) || [];
      if (matches.length) { score[cat] += Math.min(matches.length, 3) * 0.5; why[cat].push(`body “${matches[0]}”×${matches.length}`); }
    }
  }
  if (score.achievement > score.project && score.achievement >= 1.5) {
    return { category: "achievement", reason: why.achievement.join(", ") + ` (score ${score.achievement} vs ${score.project})` };
  }
  if (score.project > score.achievement && score.project >= 1.5) {
    return { category: "project", reason: why.project.join(", ") + ` (score ${score.project} vs ${score.achievement})` };
  }
  // No Blog category: default remaining items to project (or achievement if achievement scored higher)
  const fallback = score.achievement > score.project ? "achievement" : "project";
  return { category: fallback, reason: `defaulted to ${fallback} (Blog tab removed; achievement ${score.achievement}, project ${score.project})` };
}
