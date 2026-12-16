// Header banner: assets/images/header/banner.(jpg|jpeg|png|webp) if present, else the placeholder SVG.
import { existsSync } from "node:fs";

export default function () {
  for (const ext of ["jpg", "jpeg", "png", "webp"]) {
    if (existsSync(`assets/images/header/banner.${ext}`)) return { src: `/assets/images/header/banner.${ext}`, placeholder: false };
  }
  return { src: "/assets/images/header/banner-placeholder.svg", placeholder: true };
}
