# @rocketflare/plugin-issue-reports

Ideas & issues: anyone on the team talks a bug or an idea through with an agent, which turns it
into a GitHub issue a developer can pick up without asking anything.

A person describes what they noticed in their own words. The agent asks one plain-language question
at a time until it understands what they actually need, searches the repository for an existing
issue, and shows a draft. Nothing reaches GitHub until they pick **Log it on GitHub**; anything else
they type at that point is a change it redrafts from. If they confirm a duplicate, it comments on
that issue instead of opening a new one.

## What it adds

| Area | What you get |
|---|---|
| UI | **Ideas & issues** (`/ideas-and-issues`, nav group "Feedback"): start a conversation, answer the agent, review the draft, and see the conversations you have shared |
| Agent | `issue-reports`, non-exclusive: each person's conversation is its own run, parked on their answers, so many can be in progress at once |
| Prompt | `issue-reports`: override it per organisation in Settings → Prompts, pick its model in Settings → agent models |
| API | `GET /api/issue-reports/status` → `{ configured, repo }`. Everything else is the kit's own `/api/agents/runs…` |
| GitHub | Four REST calls over `fetch`, with no Octokit: search issues, read one, open one, comment on one. Before anyone logs a report, the review step says what goes to GitHub: the draft, their name, the page and the whole conversation |
| Data | None. The agent run is the record: its input is what they first said, its interrupts are the conversation, its output is the issue it filed |

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin
for kit 0.51 and 0.52), the kit's agents surface (`feature-agents`) and a chat model through any of
the kit's AI setups, and a GitHub repository with a fine-grained token holding **Issues: read and
write** on that one repository.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@issue-reports-v4.0.0 --subdir plugins/issue-reports
pnpm plugin add … --apply
pnpm install
```

The first command prints the plan and stops; `--apply` installs. There are no tables, so there is
no migration to generate. Then configure it, per environment. Both keys are declared as secrets, so
the plugin needs no toml edit:

```bash
pnpm --filter @<your-app>/web exec wrangler secret put ISSUE_REPORTS_GITHUB_REPO    # owner/name; and --env staging
pnpm --filter @<your-app>/web exec wrangler secret put ISSUE_REPORTS_GITHUB_TOKEN   # and --env staging
```

The repository name is not sensitive: it may go under `[vars]` in BOTH tomls instead. Locally, add
both keys to `apps/web/.dev.vars.example` and set them in `apps/web/.dev.vars`. Release notes:
`docs/upgrades/` beside this package.

## First run

1. Open **Ideas & issues** from the sidebar. If the repository or the token is missing, the page
   says Ideas & issues is not set up and the form is disabled.
2. Describe a problem or an idea. A page can link here with `?from=<path>` so the issue records
   where the person was.
3. Answer the agent's questions. Usually two to five are enough.
4. Review the draft and pick **Log it on GitHub**, or type what to change.
5. The conversation shows the issue's number and link.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`, `react-markdown` and `remark-gfm`.

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`; `server.ts` and `ui.ts` import the scaffold's assembly files), and its scaffold
(below). No other unit calls `./public`.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: the agent and its prompt, no route), `public.ts`, and `prompts.ts` (the agent's prompt) |
| `src/agent/` | `refine.ts`, the agent: one round per model decision (ask, search, draft), replayed from the run's own records |
| `src/contracts/` | the config shape (`ISSUE_REPORTS_GITHUB_*`), the agent's input, output and draft schemas, the status response, `issueReportsShared` |
| `src/services/` | `github.ts`, the four REST calls and the per-organisation marker; `issue-body.ts`, the filed body within GitHub's limit; `status.ts`, the one route's service |
| `src/ui/` | the engine's UI half: query keys, the hooks the pages call, the conversation read off a run, the review step's parts (`ui/public.ts`) |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`config`, `ui`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (no routes); only the server assembly imports it
- `./public`: `./src/public.ts`, what the scaffold's route calls
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks and parts the pages use; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin` and its schemas

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/issue-reports/server.ts`: the server assembly, `withRoutes(issueReportsEngine, { mounts })`
- `apps/web/src/plugins/issue-reports/ui.ts`: the UI assembly, `withPages(issueReportsUiEngine, { routes, nav })`; the guard is the kit's own `create AgentRun`
- `apps/web/src/plugins/issue-reports/api/router.ts`: `GET /api/issue-reports/status`, thin over `./public`
- `apps/web/src/plugins/issue-reports/ui/pages/ReportIssuePage.tsx`: the form and the list of your conversations
- `apps/web/src/plugins/issue-reports/ui/pages/ReportConversationPage.tsx`: one conversation, its asks and the review step
- `apps/web/src/plugins/issue-reports/tests/api/routes/status.test.ts`
- `apps/web/src/plugins/issue-reports/tests/api/routes/status-order.test.ts`

The engine:

- **The loop is code, not a model tool loop.** A parked run re-enters `run()` from the top when the
  person answers, so every step before the park must replay exactly. Each round's decision is
  `ctx.once('turn:<n>')` and each question `ctx.interrupt({ key: 'ask:<n>' })`. Both are keyed by
  the round number, never by model text that could change on a replay. Filing is
  `ctx.once('github:file')`, so a retried step never opens the issue twice.
- **A report is an agent run.** The UI hooks call the kit's `/api/agents/runs` routes under the
  plugin's own query keys, and parse the runs with the app's agent contracts
  (`useAgentContracts()` from `@rocketflare/kit-sdk/ui-kit`, every unit's agent keys).
- **What is filed**: the agent's Markdown summary (a bug gets steps / expected / actual; an
  enhancement gets problem / proposal / acceptance criteria), who reported it and from which page,
  then the whole conversation under `<details>`. If GitHub's 65 536-character limit forces a cut,
  the start of the conversation goes first.
- Model calls are recorded in the kit's usage ledger as `agent:issue-reports`.

## Where a new thing goes

- **A route**: a service in `src/services/` that guards first, exported from `src/public.ts`; the
  handler goes in the scaffold's `api/router.ts`.
- **A GitHub call**: `src/services/github.ts`, taking `fetch` from its caller and touching only
  issues carrying the organisation's marker.
- **A page**: the scaffold's `ui/pages/`, attached in `ui.ts`; what it needs from the engine is
  exported from `src/ui/public.ts`.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **The token never leaves the server.** It is read from config at the moment of each call, and
  never appears in an error, a log line, a response or anything handed to the model.
- **Nothing reaches GitHub before the person says so.** Searches are read-only; filing happens only
  on the review ask's one offered answer.
- Search results are marked to the model as coming from GitHub, not from the person.
- Starting and answering a conversation is the kit's `create AgentRun`, which every role has for
  its own runs; members see only their own conversations.

## Known gaps

- A GitHub failure at the moment of filing fails the run. The conversation is kept, but the person
  has to start again.
- No screenshots or attachments.
- In-app only: no Slack or Teams.
- No labels and no assignee. The issue names the reporter, and the team triages on GitHub.
- The page is recorded only when a link carries `?from=`; otherwise it is whatever the person says.
- One repository per deployment, not per organisation. Each filed issue carries a hidden marker
  derived from the organisation, and search, lookup and comment only touch issues with that
  organisation's marker. Issues filed before the marker existed are out of the agent's reach.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; the
scaffold's tests run in the app's gate. In an app the engine's run on request:
`TEST_SEALED_PACKAGES=plugin-issue-reports pnpm test`. `pnpm --filter
@rocketflare/plugin-issue-reports typecheck` compiles the package alone.
