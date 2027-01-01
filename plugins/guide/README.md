# @rocketflare/plugin-guide

An in-app user guide about your app, written by your coding agent, kept in step with the code,
and answered from by "Ask the Guide". The content is the app's (`docs/guide/`, seeded once, never
overwritten); this package is the machinery that serves it, indexes it as platform knowledge and
answers questions from it, for every member of every organisation, admins seeing admin pages too.

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin
for kit 0.51 and 0.52) with the knowledge feature, and a platform embedder (`EMBEDDINGS_API_KEY`
or the `[ai]` binding): without one the reader works but search and "Ask the Guide" do not, and
admins see a banner. No table, binding or other plugin.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@guide-v5.0.0 --subdir plugins/guide
pnpm plugin add … --apply
```

The first command prints the plan and stops; `--apply` installs. Besides the package and its
scaffold it lays the `guide` skill at `.claude/skills/guide/`, merges one Stop hook into
`.claude/settings.json` (`docs-stale.mjs --changed --quiet --hook`: a one-line nudge when a page
describes code that changed since it was verified), and seeds two host files where absent:
`docs/guide/` (starter pages, `guide.config.json`, `VOICE.md`) and
`apps/web/src/host/guide/guide.generated.json` (the compiled guide, data). Both are yours from then on:
`upgrade` never touches them and `remove` leaves them. Then run `/guide init` in your coding agent
to write the guide from the code. Release notes: `docs/upgrades/` beside this package.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`. Its tests also import
`@rocketflare/kit-core` and `@rocketflare/kit-testkit` (`devDependencies`).

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`; `server.ts` and `ui.ts` import the scaffold's assembly files), and its scaffold
(below). No other unit calls `./public`; `global-search`, when installed, reads the guide's
provider from `extensions['global-search.providers']` without either plugin importing the other.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root `server.ts` (`guideEngine(load)`, the `ServerPlugin`: the sync job and cron task, the prompt, `search_guide`, the knowledge sources, the global-search provider), `public.ts` and `content.ts` (the audience rule over the bundle) |
| `src/contracts/` | `guideShared`, the route and answer schemas, and `content.ts`: the pure loader (zero imports, erasable TypeScript) that the skill's scripts, the server and the tests all read the guide through |
| `src/services/` | `reader.ts`, one service per route, each taking the request context whole and the bundle; `sync.ts`, the index and its lazy check; `search.ts`, the one search the reader, the tool and global-search share; `tools.ts`, `citations.ts`, `global-search.ts` |
| `src/ui/` | the engine's UI half (the header's `?` button and the query keys, `./ui`) and what the reader's pages call (`./ui/public`) |
| `src/testing/` | the fixture guide, built through the real loader (`./testing`) |
| `skills/guide/` | the `guide` skill and its scripts: `guide-build.mjs` (docs → the generated data file and images), `docs-stale.mjs` (the Stop hook) |
| `seed/` | the host files `plugin add` seeds (`hostFiles`): the starter `docs/guide/` and its compiled file |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`config`, `ui`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, `guideEngine(load)` (no routes); only the server assembly imports it
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks and components the reader's pages call; lazy
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`, its schemas and the loader
- `./testing`: `./src/testing/index.ts`, the fixture guide for the app's route tests

## How it works

- **Content → data**: `node .claude/skills/guide/scripts/guide-build.mjs` validates
  `docs/guide/` with the pure loader and writes `apps/web/src/host/guide/guide.generated.json` and
  `apps/web/public/guide/images/`. The scaffold's `tests/config/generated.test.ts` fails the app's
  gate while they are stale. Never hand-edit the file. `plugin.json`
  `content` names all three, so a change to them alone is gated as documents.
- **The bundle enters once**: the server assembly (`apps/web/src/plugins/guide/server.ts`) hands
  `guideEngine` and the routes one function that loads `@/host/guide/guide.generated.json` on first use. The
  engine never imports the app.
- **Audience**: `content.ts` `guideViewFor(isAdmin, bundle)` is the ONLY way pages are read. The
  audience comes from `ctx.isAdmin` (the kit's admin-level check) or `scope.bypass`; a client
  never sends it. An admin page is a 404 for a member, everywhere (toc, page, search, citations,
  screens).
- **Index**: `services/sync.ts`. One platform document per page H2 section
  (`guide:member`/`guide:admin`, externalId `<path>#<heading>`), pruned per source, marker
  `guide:meta`/`bundle` written LAST. Only the `guide.sync` job writes; the cron task and the lazy
  `ensureGuideIndex` (every `/api/guide` request) only enqueue. No embedder → the job throws
  `PlatformEmbeddingsError` on purpose. The platform model is read from `ctx.platform`.
- **Ask**: the scaffold's `/ask` → `streamChat` with `search_guide` only, `GUIDE_MAX_TURNS`, the
  screen as a page title from the config's `screens` map (never the raw route), and CUSTOM
  `guide.answer` with citations resolved against the reader's view.
- **UI**: one conversation store (`src/ui/lib/conversation.ts`) shared by the reader's Ask pane
  and the header slide-over; page HTML goes through `rehype-sanitize`, model answers render with
  `skipHtml`.

The scaffold (`scaffold/`, each file at its path in the app) is copied into an app once by `pnpm plugin add` and is the app’s from then on:

- `apps/web/src/plugins/guide/server.ts`, `apps/web/src/plugins/guide/ui.ts` (the assembly)
- `apps/web/src/plugins/guide/api/routes.ts`
- `apps/web/src/plugins/guide/ui/pages/GuideReader.tsx`, `GuideSearch.tsx`, `GuideToc.tsx`, `ReaderLayout.tsx`
- `apps/web/src/plugins/guide/tests/api/routes/guide.test.ts` (isolated: routes, audience, sync, dense search, ask)
- `apps/web/src/plugins/guide/tests/config/generated.test.ts` (the app's guide is current)

## Where a new thing goes

A new route: the scaffold's `api/routes.ts`, calling a new service in `src/services/reader.ts`
exported from `./public`. A new rule about what a reader sees: `src/content.ts`, never a route. A
change to the page format: `src/contracts/content.ts` (it must stay import-free), then the skill's
`SKILL.md`.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the scaffold, never an app file (the bundle is handed in).
- Tables, job types, events and routes are namespaced with the plugin’s id.
- Seam copies to drop when the kit exports them: `platformEmbeddingModel` (a copy of kit-ai's
  `resolvePlatformEmbeddings` rule) and `readMarker` (`allTables(db).documents`).

## Testing it

The engine’s tests are in `tests/<project>/` and run in the plugin repository’s CI. In an app they run on request: `TEST_KIT_PACKAGES=plugin-guide pnpm test`. `pnpm --filter @rocketflare/plugin-guide typecheck` compiles the package alone. The scaffold's tests run in the app's own gate.
