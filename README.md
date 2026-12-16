# Ging Git — Portfolio

Static site (Eleventy → GitHub Pages) styled after the Blogger **Contempo / indie_baby_blue** theme.

## Develop
```bash
npm install
npm start          # http://localhost:8080
npm run build      # outputs _site/
```

## Content model
| Where | What |
|---|---|
| `src/content/projects/*.md` | Projects |
| `src/content/achievements/*.md` | Achievements |
| `src/content/posts/*.md` | Blog posts (served under `/blog/`) |
| `src/data/site.json` | Title, tagline, nav, socials, hero image |
| `src/data/profile.json` | About page / sidebar profile (from LinkedIn) |
| `src/data/overrides.json` | `{ "<id>": { "hidden": true, "category": "project" } }` |

Front matter:
```yaml
id: manual-my-new-robot       # stable id (importer uses blogger-* / linkedin-*)
title: My New Robot
date: 2026-12-01
tags: [Robotics, CAD]
thumbnail: /assets/images/my-new-robot/cover.jpg
manual: true                  # importer will never overwrite this file
```
**Adding an unposted project:** drop a new `.md` file with `manual: true` into `src/content/projects/`.

Until a section has real files it shows placeholder cards (`src/data/placeholders.js`).

## Import
Raw exports go in `source-data/` (git-ignored). `npm run import` parses them into `src/content/` and writes a review report.

## Deploy
Push to `main`. `.github/workflows/pages.yml` builds and deploys, setting the path prefix automatically (`/` for `<user>.github.io`, `/<repo>/` otherwise). In the repo settings, set **Pages → Source** to "GitHub Actions".
