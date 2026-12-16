// Placeholder cards shown ONLY while a collection is empty (before `npm run import`).
// Once real Markdown files exist in src/content/<section>/, these disappear automatically.
const LOREM =
  "Placeholder snippet text. This card mirrors the Contempo post card: Damion title, '- date' byline, a 128px thumbnail floated left, a snippet that fades out at 120px with an ellipsis, a section link and a READ MORE flat button. Real content from the Blogger export and LinkedIn profile will replace it after the import step is approved.";

function make(category, label, tags) {
  return Array.from({ length: 6 }, (_, i) => ({
    placeholder: true,
    title: `${label} placeholder ${i + 1}`,
    date: new Date(Date.UTC(2026, 10 - i * 2, 28 - i)),
    category,
    tags: tags.slice(0, 1 + (i % tags.length)),
    thumbnail: i % 3 === 2 ? null : "/assets/images/placeholder.svg",
    excerpt: LOREM,
    url: "#",
  }));
}

export default {
  projects: make("project", "Project", ["CAD", "Engineering", "Prototyping"]),
  achievements: make("achievement", "Achievement", ["Robotics", "Competition", "Leadership"]),
};
