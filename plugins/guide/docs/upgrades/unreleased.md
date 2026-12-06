---
version: unreleased
previous: 3.17.0
date: null
breaking: true
migrations: []
areas: [plugins, api, ui, tools]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

guide is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-guide/` (`@rocketflare/plugin-guide`), and the routes, the reader's pages, the
assembly and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and
0.52.

- The engine never imports the app: the scaffold's `apps/web/src/plugins/guide/server.ts` imports
  the app's `@/host/guide/content.generated` and calls `guideEngine(bundle)` (the package's
  `./server`), attaching the routes with `withRoutes`; `ui.ts` attaches the reader with
  `withPages`. `api/mount.ts` and `ui/routes.ts` are gone. The reader services take the bundle
  after the context (`getGuideTocAs(ctx, bundle)`, `askGuideAs(ctx, bundle, body)`…).
- The lazy index check reads the platform's hosted models from `ctx.platform`, not the `AI`
  binding off `env`; search, ingest and prune are kit-sdk's (`@rocketflare/kit-sdk/knowledge`).
- The `guide` skill, its Stop hook and the two host files (`docs/guide/`,
  `apps/web/src/host/guide/content.generated.ts`) are declared and laid as before; the skill's
  scripts load the guide from `packages/plugin-guide/src/contracts/content.ts`.
- The generated module imports `GuideBundle` from `@rocketflare/plugin-guide/contracts`.
- The gate's check that the generated module is current is scaffold
  (`apps/web/src/plugins/guide/tests/config/generated.test.ts`), so it runs in the app's own gate.
- The route test's fixture is `@rocketflare/plugin-guide/testing`.
- No table: no migration. The routes, the job, the prompt, the tool and the query keys are
  unchanged.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps, as `pnpm plugin upgrade guide`
  prints them: keep the diffs it writes of any file you changed under
  `apps/web/src/plugins/guide/`, `pnpm plugin remove guide` (your `docs/guide/` and
  `apps/web/src/host/guide/` stay), then `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@guide-v4.0.0 --subdir plugins/guide`.
- Run `node .claude/skills/guide/scripts/guide-build.mjs` and commit the regenerated
  `apps/web/src/host/guide/content.generated.ts`: its type import moves to
  `@rocketflare/plugin-guide/contracts`.
- Carry any edit you made to the routes or the reader's pages into the same file in the new
  scaffold; an edit to the old `api/mount.ts` or `ui/routes.ts` goes into `server.ts` or `ui.ts`.
- Code of your own that imported `guideServer` from the plugin's `index.ts` imports it from
  `apps/web/src/plugins/guide/server.ts`.

## Conflicts to expect

Only in scaffold files the app edited: the routes, the reader's pages, and the two mounts, which
become the assembly files.

## Verify

- `pnpm test api config ui src/plugins/guide` passes.
- `pnpm plugin check` exits 0.
- `node .claude/skills/guide/scripts/guide-build.mjs --check` exits 0.
