---
title: Development
description: Run tests, run Harbor locally, and build or preview this documentation site.
sidebar:
  order: 1
---

## Run and test Harbor

```sh
npm test
npm start
```

`npm test` uses Node's built-in test runner and local fake HTTP servers. It covers:

- Custom provider model discovery and chat.
- Helper path overrides and missing-helper errors.
- Freebuff MCP bridge installation and fallback install.
- Server startup, auth, custom chat and MCP routes.
- Syntax checks for server and browser files.

CI runs the same tests on Ubuntu and Windows with Node 26 (`.github/workflows/ci.yml`). See `CONTRIBUTING.md` for guidelines.

## Documentation site

This site is a separate Astro project in `docs-site/`, built with [Starlight](https://starlight.astro.build/). It is deployed with the marketing site to GitHub Pages by `.github/workflows/pages.yml`, under `https://prsevend.github.io/harbor/docs/`.

```sh
cd docs-site
npm install
npm run dev      # local dev server
npm run build    # static build to docs-site/dist/
npm run preview  # preview the built site
```

During deployment, the workflow builds `docs-site/` and copies `docs-site/dist/` into `site/docs/` before uploading the Pages artifact. Built output and `node_modules` are not committed.

### Editing these docs

- Pages live in `docs-site/src/content/docs/` as Markdown or MDX.
- Sidebar groups are generated from the folders `getting-started`, `using-harbor`, `reference`, and `project`. Page order comes from `sidebar.order` in each page's frontmatter.
- Site settings, including the `/harbor/docs` base path, live in `docs-site/astro.config.mjs`.
- Colors, fonts, dot grid and landing page styles live in `docs-site/src/styles/harbor.css`.
- Use full `/harbor/docs/...` paths for internal links so they work under the GitHub Pages base path.
