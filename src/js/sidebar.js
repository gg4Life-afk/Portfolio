// Contempo-style slide-out sidebar for viewports < 1440px.
(() => {
  const sidebar = document.getElementById("sidebar");
  const openBtn = document.querySelector("[data-sidebar-open]");
  if (!sidebar || !openBtn) return;
  const set = (open) => {
    sidebar.classList.toggle("sidebar-invisible", !open);
    document.body.classList.toggle("sidebar-visible", open);
    openBtn.setAttribute("aria-expanded", String(open));
  };
  openBtn.addEventListener("click", () => set(true));
  document.querySelectorAll("[data-sidebar-close]").forEach((el) => el.addEventListener("click", () => set(false)));
  document.addEventListener("keydown", (e) => e.key === "Escape" && set(false));
})();

// Keep the active tab visible in the horizontally scrollable mobile tab row.
document.querySelector(".tabs .selected")?.scrollIntoView({ block: "nearest", inline: "center" });
