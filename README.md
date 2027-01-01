# rocketflare-plugins

The first-party plugins for [Rocketflare](https://github.com/rocketflare-dev/rocketflare).

**These are not npm packages.** A Rocketflare plugin is a folder of this repository *copied into*
your app by `pnpm plugin add`, never installed from a registry. On kit 1.0 each plugin is a **plugin
package**: its engine lands byte for byte at `packages/plugin-<id>/` (sealed, like the kit's own
packages, and checked against its `release.json`), and its scaffold (routes, pages, CLI commands and
their tests) lands in the app as ordinary source the app owns and edits.

**Kit 0.x.** Up to the 3.x releases every plugin here was a *tree plugin* (a
`rocketflare-plugin.json` and a mirror of the host tree). Those tags (`<id>-v3.*`, and `3.14.0`
before them) keep working on kit 0.52.x only, never on 1.0; kit 1.0 installs the package releases
(`<id>-v4.0.0` and later). A plugin not yet converted is still a tree plugin in this
repository until its first package release.

## The plugins

Each plugin has its own README with what it adds, requirements, install and first-run steps, who
sees what and its known gaps. They are also published at
[rocketflare.dev/plugins](https://rocketflare.dev/plugins/).

| Plugin | What it adds | Needs |
|---|---|---|
| [**analytics**](plugins/analytics/README.md) | Dashboards, notebooks answered by the organisation's chat model, tenant-scoped drizzle-cube cubes at `/cubejs-api` and `/mcp`, an hourly fact table, CLI, and four `analytics-*` agent skills. Opt-in: a fresh copy does not have it | kit 1.14 |
| [**m365**](plugins/m365/README.md) | Microsoft 365: each person signs in with their own work or personal account, and the assistant works with their calendar, mail and files; an administrator can also sync the organisation's people, groups and calendars once an hour, with a My calendar page, CLI and the `m365-setup` skill | kit 1.24 and an Entra app |
| [**web-knowledge**](plugins/web-knowledge/README.md) | Web search as an integration: `web_search` and `web_fetch_page` for agents and chat on each organisation's own key (Tavily, Brave, Exa, Serper, Firecrawl), set up in Settings → Integrations | kit 1.24 |
| [**google**](plugins/google/README.md) | Google Calendar, Tasks, Contacts, Drive, Docs, Sheets, Slides and Gmail in chat and agents, through Google's own MCP servers: each person signs in once with their own personal or Workspace account, and an admin chooses the products | kit 1.24 and a Google Cloud client |
| [**github**](plugins/github/README.md) | GitHub issues, pull requests, repositories and Actions in chat and agents, through GitHub's own MCP server: each person connects their own account by signing in or with a fine-grained token, and an admin chooses the products | kit 1.24, and a GitHub App for signing in |
| [**issue-reports**](plugins/issue-reports/README.md) | Ideas & issues: anyone talks a bug or an idea through with an agent that asks until it is clear, checks for a duplicate, and logs it as a GitHub issue (or a comment) once they approve the draft | kit 1.24, and a GitHub token or the `github` plugin (optional: each organisation then chooses its own repository) |
| [**echo**](plugins/echo/README.md) | Messages and cards from your app into Echo, the team chat: on your app's events (each with an admin's switch, a delivery log and Replay), from your own code, or by an agent that asks first | kit 1.20 and an Echo |
| [**inbox**](plugins/inbox/README.md) | Inbound email through Cloudflare Email Routing: per-organisation address and sender allow-list, SPF/DKIM/DMARC checks, parsed bodies and attachments, Gmail/Proton forwarding-confirmation codes, an Inbox page, CLI, read-only agent tools, and an `inbox:consumers` extension other plugins build on | kit 1.0 and Email Routing on the domain |
| [**freeagent**](plugins/freeagent/README.md) | FreeAgent (UK accounting) as an integration of the kit: an admin connects the organisation's company, an hourly incremental mirror of bank transactions, explanations, categories, contacts, bills and invoices, a FreeAgent page, read tools plus write tools that ask first, analytics cubes, CLI, a service API and a `freeagent:sync-listeners` extension for plugins built on top | kit 1.24 and a FreeAgent app |
| [**guide**](plugins/guide/README.md) | An in-app user guide about your app: markdown pages in `docs/guide/` stored as always-embedded platform knowledge, a reader with semantic search and Ask (chat with page citations), a `?` header button, the `/guide` skill, and a Claude Code Stop hook that tells your coding agent when the guide may be stale | kit 1.0 and an embeddings provider |
| [**global-search**](plugins/global-search/README.md) | **Deprecated: search is part of the kit from 1.25.0.** A ⌘K palette and `/search/all` page: instant Go to over everything you may open, commands, people, agents, your chats and documents, fused with RRF and an optional reranker; any plugin adds results through `global-search.providers` and commands through `global-search.commands` | kit 1.24 |

## Installing one

```bash
# Read the plan first — it always prints and stops.
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@analytics-v4.2.0 --subdir plugins/analytics
# Then install it.
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@analytics-v4.2.0 --subdir plugins/analytics --apply
# The HOST generates the migration. Always.
pnpm db:generate --name plugin-analytics-<version> && pnpm db:migrate
```

Each plugin has its own tag, `<id>-vX.Y.Z`; its README names its newest one. Every plugin has
released under its own tag since the last shared one, `3.14.0`, which still installs what it
shipped. `pnpm plugin list --available` (kit 0.47.0 or later) lists each plugin at its newest
release, either tag form.

`--subdir` is what tells `pnpm plugin add` which plugin in this repository you mean; the app
records where the plugin came from, so `pnpm plugin upgrade <id>` later needs no flag.

Installing a plugin gives it full Worker and database access — it is as trusting as merging a pull
request — which is why every command prints its plan and waits for `--apply`.

## Layout

```
rocketflare-plugins/
  package.json                    the release scripts (no version: each plugin has its own)
  CHANGELOG.md                    the human index; the porting notes live per plugin
  scripts/                        the release tooling (see below)
  .github/workflows/ci.yml        every plugin, calling the kit's reusable workflow
  .github/workflows/plugin-matrix.yml  the release-time matrix, calling the kit's (see CI)
  plugins/<id>/                   one plugin package, laid into an app at packages/plugin-<id>/
    package.json                  @rocketflare/plugin-<id>: its exports, dependencies and ITS version
    plugin.json                   the plugin manifest: id, version (= package.json's), kit,
                                  scaffold, uses, bindings, schema… (format 1)
    release.json                  every file of the package with its hash: generated by the kit's
                                  `pnpm plugin export`, never edited
    src/                          the engine: server, ui, contracts, schema entries
    scaffold/<app path>           files laid into the app as its own (routes, pages, CLI, tests)
    tests/                        the engine's own tests
    skills/<dir>/                 agent skills, laid at .claude/skills/<dir>/ (optional)
    README.md, CLAUDE.md, LICENSE
    docs/upgrades/*.md            one porting note per release, and unreleased.md
```

Every plugin here is a package. The release script still reads a tree plugin (a
`rocketflare-plugin.json` and the host tree beneath it), the shape of the 3.x tags, which work on
kit 0.52.x only.

A plugin ships **no migration and no wrangler toml edit** — the host generates the DDL from its
schema entry, and its bindings, vars and crons are declared in `plugin.json` for the host to write.
Its release notes live in `plugins/<id>/docs/upgrades/` and nowhere else: they are read from the
release by `pnpm plugin upgrade` and are not files of the package, so `release.json` does not list
them and editing a note changes no hash.

## The plugin API

A plugin's compatibility with a kit is **observed, not declared**. `pnpm plugin export` derives the
manifest's `uses` block from the plugin's actual imports, and `pnpm plugin add` checks it against
the kit's surface ledger (`docs/plugin-surface.json` in the kit; `docs/plugin-api.md` is its
readable page) before copying anything. The one declared compatibility is the top-level `kit`, the
range of kit releases the plugin supports (`">=1.0.0 <2"`); `pnpm plugin check` also runs the
plugin's typecheck in the host. `requires.kit` and `requires.pluginApi` are
gone and are refused by name.

## Dev wiring: the `dev` block

A plugin never edits a kit file. What it needs from the dev server and the build goes in a `dev`
block in its `plugin.json` (a tree plugin: both `rocketflare-plugin.json` and the anchor
`plugin.json`), which kit 0.50.0 and later read at start-up (`docs/CONCEPTS.md` §16 in the kit):

```json
"dev": {
  "proxy": ["/site-assets"],
  "aliases": { "@nivo/heatmap": "ui/lib/nivo-heatmap.tsx" },
  "siteHosts": true,
  "processes": [{ "name": "site", "color": "magenta",
    "dev": ["vite", "build", "--watch", "-c", "<pluginDir>/vite.site.config.ts"],
    "build": ["vite", "build", "-c", "<pluginDir>/vite.site.config.ts"] }]
}
```

`proxy` adds Vite dev-proxy prefixes; every `apiPrefixes` entry is proxied already, so do not list
it twice. `aliases` point a module name at a file inside the plugin, relative to its directory.
`siteHosts` routes `*.localhost` hosts to `wrangler dev`. `processes` run from `apps/web`, with
`<pluginDir>` standing for `src/plugins/<id>`: `dev` beside `pnpm dev`, `build` at the end of
`build:ui`. Rows for `/rf-preflight` go in `apps/web/src/plugins/<id>/preflight.md`.

`coreEdits` (lines the host wrote into its own files, through kit 0.49) is refused by `plugin check`,
`add` and `upgrade` on kit 0.50.0 and later; `[]` or no field is fine. A plugin moving to the `dev`
block needed kit 0.50.0 or later, and `pnpm plugin upgrade` removes the lines its older release
wrote. When a plugin needs something the kit does not offer, the kit gains it in an ordinary
release: a plugin never carries a change to the kit's core.

## One plugin, one version, one tag

Each plugin is released on its own schedule (rocketflare-dev/rocketflare#181): its version lives
in its `package.json` and `plugin.json` (a tree plugin: `rocketflare-plugin.json` and the anchor
`plugin.json`), and a release is tagged
`<id>-vX.Y.Z`, for example `freeagent-v3.15.0`. `-v` rather than `@`, because `pnpm plugin add
<repo>@<ref>` splits on its last `@`. A plugin with no change is never re-released.

Up to and including `3.14.0` every plugin shipped at one version under a plain `X.Y.Z` tag. Those
tags stay valid, and each plugin's own version line continues from there. The kit's resolver
(0.47.0 and later) reads both forms and takes the newer release of each plugin; a copy on an older
kit keeps resolving `3.14.0`, which is stale but not broken.

`kit` is the range of kit releases the plugin supports. A host outside it is a report item in
`pnpm plugin add`, `plugin upgrade` and `kit:upgrade`, never a refusal: the agent applying it
sees the plugin's typecheck and fixes what fails. CI proves each plugin against one kit only (kit
`main` until 1.0.0 is tagged, then the newest release), so there is no separate floor job.

## The shared tooling

`scripts/` holds the release tooling, at the repository root and so **outside every
`plugins/<id>/` directory**: `classifyPluginFile` never sees these files and they cannot leak into
a host app by construction.

- `release-plugin.mjs` is this repository's own: it releases one plugin or a named set.
  `lib/package-release.mjs` checks a package's `release.json` against its files and carries it to
  a new version; its hashing and file listing are copied from the kit's `release-manifest.mjs`
  (copy them again when the kit's change). `node --test scripts/tests/` (`pnpm release:test`)
  tests both.
- `lib/upgrade-lib.mjs` and `lib/rename-lib.mjs` are copied from the kit
  (`rocketflare-dev/rocketflare`, `scripts/lib/`) for the note parser and version order; when the
  kit's move, copy them again rather than editing them in place.
- `release-site-nudge.mjs` and `lib/nudge-lib.mjs` are the Claude Code hook that reminds you to
  update rocketflare.dev after a release commit.

## Releasing

Release only the plugins that changed, on a branch:

1. Each one has a non-empty `plugins/<id>/docs/upgrades/unreleased.md`, written in the same pull
   request as the change. The script refuses an empty one.
2. Name each plugin with its new version:

   ```bash
   node scripts/release-plugin.mjs freeagent@3.15.0 inbox@3.15.0
   ```

   For each it folds `unreleased.md` into `<X.Y.Z>.md` (`previous` is that plugin's own last
   release), resets `unreleased.md`, stamps the version in that plugin's `package.json` and
   `plugin.json`, and prepends a `## <id> <X.Y.Z> — <date>` section to `CHANGELOG.md`.

   A package's `release.json` must be current **before** the release: the script refuses a stale
   one (a file changed, added or removed since it was written) and names the command that rebuilds
   it, run from a kit 1.0 checkout: `pnpm plugin export <this checkout>/plugins/<id>`. It then
   carries `release.json` to the new version in place (the two version fields, the hashes of
   `package.json` and `plugin.json`, the digest), byte for byte what `plugin export` would write.
   For a tree plugin it stamps `rocketflare-plugin.json` and the anchor `plugin.json` instead.
3. Move the install refs in that plugin's `README.md` and in the table above to `@<id>-vX.Y.Z`;
   the script does not touch them. A package's `README.md` is one of its files, so this makes its
   `release.json` stale: run `pnpm plugin export <this checkout>/plugins/<id>` again after it (or
   edit the README before step 2).
4. `node scripts/release-plugin.mjs --check freeagent-v3.15.0 inbox-v3.15.0` must report
   `release check ok`: for a package it also proves `release.json` lists exactly the package's
   files as they are, at the tag's version. From a kit checkout,
   `pnpm plugin export <this checkout>/plugins/<id> --check` proves the same and `plugin.json`'s
   `uses` besides.
5. Commit `Release freeagent 3.15.0, inbox 3.15.0`, open a PR, and once it merges tag the merge
   commit `<id>-vX.Y.Z` for each plugin and push the tags **one at a time**: GitHub starts no
   workflow for a push of more than three tags at once, and each tag starts the plugin matrix.
6. Create a GitHub Release per tag (`gh release create <id>-vX.Y.Z --title "<id> X.Y.Z"`), then
   update rocketflare.dev (`sync:plugins` reads the per-plugin tags).

**Released history is never rewritten.** Every app pins a commit of this repository; a force-push
to a released tag orphans them.

## CI

`.github/workflows/ci.yml` calls the kit's reusable `plugin-ci.yml` **once for the whole
repository**, passing `plugin_subdirs`, on every pull request (a merge to `main` re-runs nothing). For each plugin it clones
the kit (`main` until 1.0.0 is tagged, then the **newest** release), installs this checkout into it (after the plugins its
`requires.plugins` names), generates and applies the migrations the host owns, and runs the kit's
gate over the tests a plugin can change. There is no floor job: every kit tag re-proves each plugin's latest release. A
`plugin.json` without a `kit` range fails the run.

A pull request proves only the plugins it changes and the plugins that require them: a plugin's
gate reads nothing outside its own folder and its requirements'. A change to anything else (a
workflow, `scripts/`, a file under `plugins/` outside a plugin folder) proves every plugin, except a
top-level Markdown file, `LICENSE` or `catalogue.json`. A pull request that changes no plugin runs
no plugin gate, and `workflow_dispatch` proves every plugin.

**The plugin matrix** (rocketflare-dev/rocketflare#180) proves the RELEASED plugins, from both
ends, with one workflow — the kit's `plugin-matrix.yml`: a `matrix <id>` job per plugin and one
full-house job with every plugin installed together, each at its own newest release. The kit runs
it on every kit tag; `.github/workflows/plugin-matrix.yml` here calls it on every `<id>-vX.Y.Z`
tag, for that plugin plus the full house, against the newest kit release (and on
`workflow_dispatch`, with a plugin set, a ref of this repository or a kit ref). A failing plugin
fails its job and the run; the run's summary has one row per plugin, with its value-check warning
count. Nothing opens or edits an issue.

A failure means the kit has moved under the plugin, or the plugin has started using something
outside its `kit` range: port the plugin, widen or move the range if it needs to, and release it.

## Adding a plugin to this repository

Create `plugins/<id>/` as a plugin package: a `package.json` named `@rocketflare/plugin-<id>`
(private, exporting only the plugin subpaths), a `plugin.json` (`format: 1`, `id`, `version`, `repo`
pointing here, `kit`, `scaffold`), `src/`, `scaffold/`, `tests/`, a `README.md` (the site
publishes it), a `CLAUDE.md` that is `@README.md`, and `docs/upgrades/README.md` plus
`unreleased.md`. The kit's `pnpm plugin convert` turns an app's tree plugin into one; `pnpm plugin
check` holds the package rules. Then run `pnpm plugin export <this checkout>/plugins/<id>` from a kit
checkout to write `uses` and `release.json`, add a row to the table above and a line to the
`PLUGINS` array in `ci.yml`. Namespace everything with the id — tables `<id>_*`, job types
`<id>.x`, query-key roots `<id>:…`, the API prefix `/api/<id>` — because two plugins have to be
able to live in one app.

## Deprecating or retiring one

Add a line to `catalogue.json`: the plugin's id, and what to use instead. To retire it, delete its folder
too and keep the line. `pnpm plugin list --available` (kit 1.26.0 or later) reads both from `main`, so every
app sees the change once it is merged, with no plugin release. An older kit reads only the description in
each plugin's newest release.

## Security

A plugin runs in the same Worker as the app, with no sandbox, so a hole in a plugin is a hole in
every app that installs it. The kit's threat model has a section for plugin authors
([For plugin authors](https://rocketflare.dev/security/threat-model/#for-plugin-authors), or
`docs/THREAT-MODEL.md` in the kit). It covers what a plugin is trusted with, what to assume about
each caller, what the kit's seams guarantee, and what a plugin must prove itself. In short:

- **Tenant isolation is yours to prove.** Every tenant table calls `tenantIsolation()` and every
  query filters by the tenant from the context. Each plugin's api tests show that tenant B cannot
  list, read, change or delete tenant A's rows, and a query surface the kit cannot see (a cube, an
  index, an export) gets its own isolation case. `pnpm plugin check` proves such a test exists, not
  that it is right.
- **Check roles on the server**, through the request's ability or `ToolCtx.can`, never in the UI
  alone. A row hidden from a caller answers the same 404 as a missing one.
- **Credentials are sealed and never returned.** Use `sealSecret` with a `*_enc` column, and answer
  `hasCredential`. Never log a credential or put it in a model prompt.
- **Public mounts prove their caller.** A handler under `/api/hooks/<id>` has no tenant until a
  signature or `verifyState` names one. `verifyState` has no replay ledger, so a callback that
  must run once records that itself.
- **Model tools act within the requester's grant.** Gate writes on the requester's `manage`
  grant, and fetch only URLs the person wrote (`ToolCtx.requesterUrls`) or the tool's own search
  returned.

Before a release that changes any of this, audit a host app with the plugin installed: run
`/rf-security` in a kit checkout and ask it to install the plugin from your checkout of this
repository. The runner's form is `host --plugin <checkout>:plugins/<id>`, for example
`--plugin ../rocketflare-plugins:plugins/inbox` (the kit's `docs/SECURITY-AUDIT.md`). To report
a vulnerability, see [`SECURITY.md`](SECURITY.md).

## History

`analytics` was released from `rocketflare-dev/rocketflare-plugin-analytics` up to and including
`1.0.2`. That repository is unchanged and its tags still install; this one continues from there.

## Licence

MIT, the same as the kit. See `LICENSE`. Each plugin also carries a copy in `plugins/<id>/LICENSE`
(a tree plugin: `apps/web/src/plugins/<id>/LICENSE`), so the notice travels into every app it is
installed in.
