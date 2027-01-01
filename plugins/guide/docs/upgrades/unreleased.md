---
version: unreleased
previous: 4.0.1
date: null
breaking: true
migrations: []
areas: [api, docs, plugins]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The compiled guide is a data file, `guide.generated.json`, that the app reads when someone first uses the guide. It was a code file that every start-up loaded.

- `guide-build.mjs` writes `apps/web/src/host/guide/guide.generated.json` in place of `content.generated.ts`. Its content is the same, so the search index does not change.
- `plugin.json` declares the pages, the data file and the pictures as `content`: on a kit that reads it, CI gates a pull request of only those as documents.
- `guideEngine` and the scaffold's `guideRouter` take a function that loads the guide, in place of the guide.
- `search_guide` has one description in every app, and the chat shows "Searching the user guide" whatever label the guide has: they are written before the guide is read. Ask the Guide still uses the guide's own names.
- `GUIDE_GENERATED_MODULE` and `renderGuideModule` are `GUIDE_GENERATED_FILE` and `renderGuideFile`.

## How to apply

1. Run `pnpm plugin upgrade guide --apply`. It seeds `guide.generated.json` with the starter guide, which the next step replaces.
2. Run `node .claude/skills/guide/scripts/guide-build.mjs`, then delete `apps/web/src/host/guide/content.generated.ts`.
3. If the app changed `apps/web/src/plugins/guide/server.ts`, keep its changes and take the plugin's `loadGuide`.
4. In the app's own code and tests, replace `import { GUIDE_BUNDLE } from '@/host/guide/content.generated'` with the JSON file: `import guide from '@/host/guide/guide.generated.json'`, and `guide as unknown as GuideBundle` where the type matters. In code the app loads at start-up, import it on first use.

## Conflicts to expect

- `apps/web/src/plugins/guide/server.ts`, `api/routes.ts` and the two tests, where the app edited them: take the plugin's loading, and keep the app's edits.

## Verify

1. `node .claude/skills/guide/scripts/guide-build.mjs --check` says the guide is up to date.
2. `git grep content.generated -- apps/web` finds nothing of the guide's.
3. `pnpm gate` passes.
