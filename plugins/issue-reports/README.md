# @rocketflare/plugin-issue-reports

Ideas & issues: anyone on the team talks a bug or an idea through with an agent, which turns it
into a GitHub issue a developer can pick up without asking anything.

A person describes what they noticed in their own words. The agent asks one plain-language question
at a time until it understands what they actually need, searches the repository for an existing
issue, and shows a draft. Nothing reaches GitHub until they pick **Log it in** that repository; anything else
they type at that point is a change it redrafts from. If they confirm a duplicate, it comments on
that issue instead of opening a new one.

**Where reports go.** An organisation with its own GitHub connection can choose its own repository:
reports are then logged there as the organisation, whoever reports or approves. Every other
organisation uses the one repository the deployment names.

## What it adds

| Area | What you get |
|---|---|
| UI | **Ideas & issues** (`/ideas-and-issues`, nav group "Feedback"): start a conversation, answer the agent, review the draft, and see the conversations you have shared. **Settings → Ideas & issues**, for owners and admins: where reports go |
| Agent | `issue-reports`, non-exclusive: each person's conversation is its own run, parked on their answers, so many can be in progress at once |
| Prompt | `issue-reports`: override it per organisation in Settings → Prompts, pick its model in Settings → agent models |
| API | `GET /api/issue-reports/status` → `{ configured, repo, problem? }`; `GET`, `PUT` and `DELETE /api/issue-reports/repository`. Everything else is the kit's own `/api/agents/runs…` |
| Permission | `manage IssueReports`, for owners and admins: choose the repository |
| Job | `issue-reports.check-repository`: asks GitHub about a repository an admin chose |
| GitHub | A few REST calls, with no Octokit: search issues, read one, open one, comment on one, and check a repository. Before anyone logs a report, the review step says what goes to GitHub: the draft, their name, the page and the whole conversation |
| Data | `issue_reports_settings`, one row per organisation that chose a repository. The agent run is the record of a report: its input is what they first said, its interrupts are the conversation, its output is the issue it filed |

## Install

Needs a Rocketflare kit of 1.24 or later, the kit's agents surface (`feature-agents`), a chat model
through any of the kit's AI setups, and somewhere to log reports: a GitHub repository with a
fine-grained token holding **Issues: read and write** on it, or the `github` plugin, with which each
organisation connects its own account. That plugin is optional.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@issue-reports-v5.0.0 --subdir plugins/issue-reports
pnpm plugin add … --apply
pnpm install
pnpm db:generate && pnpm db:migrate
```

The first command prints the plan and stops; `--apply` installs. The `issue-reports-setup` skill walks
through the rest. For one repository for the whole deployment, set both, per environment. They are
declared as secrets, so the plugin needs no toml edit:

```bash
pnpm --filter @<your-app>/web exec wrangler secret put ISSUE_REPORTS_GITHUB_REPO    # owner/name; and --env staging
pnpm --filter @<your-app>/web exec wrangler secret put ISSUE_REPORTS_GITHUB_TOKEN   # and --env staging
```

The repository name is not sensitive: it may go under `[vars]` in BOTH tomls instead. Locally, add
both keys to `apps/web/.dev.vars.example` and set them in `apps/web/.dev.vars`. Release notes:
`docs/upgrades/` beside this package.

## First run

1. Open **Ideas & issues** from the sidebar. While there is nowhere to log a report, the page says
   why, sends an admin to the settings, and the form is disabled.
2. Describe a problem or an idea. A page can link here with `?from=<path>` so the issue records
   where the person was.
3. Answer the agent's questions. Usually two to five are enough.
4. Review the draft and pick **Log it in …**, or type what to change.
5. The conversation shows the issue's number and link.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`, `react-markdown` and `remark-gfm`.

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`; `server.ts` and `ui.ts` import the scaffold's assembly files), and its scaffold
(below). No other unit calls `./public`.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: the agent, its prompt, the job and the grants, no route), `public.ts`, `prompts.ts` (the agent's prompt) and `testing.ts` (a fake GitHub, for tests only) |
| `src/agent/` | `refine.ts`, the agent: one round per model decision (ask, search, draft), replayed from the run's own records |
| `src/contracts/` | the config shape (`ISSUE_REPORTS_GITHUB_*`), the agent's input, output and draft schemas, the responses, what an admin may type as a repository, `issueReportsShared` |
| `src/schema/` | `issue_reports_settings` |
| `src/jobs/` | `check-repository.ts`, the adapter of the one job |
| `src/services/` | `destination.ts`, where a report goes and with whose credential: the only module that decides it; `connection.ts`, the organisation's GitHub connection; `settings.ts` and `repository.ts`, the choice and its check; `github.ts`, the REST calls and the markers; `issue-body.ts`, the filed body within GitHub's limit; `status.ts` |
| `src/ui/` | the engine's UI half: query keys, the hooks the pages call, the conversation read off a run, the review step's parts, and `RepositoryPanel` (`ui/public.ts`) |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`api`, `config`, `ui`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (no routes); only the server assembly imports it
- `./public`: `./src/public.ts`, what the scaffold's route calls
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks and parts the pages use; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin` and its schemas
- `./schema`: `./src/schema/index.ts`, re-exported by the app's `plugins/schema.ts`
- `./testing`: `./src/testing.ts`, for tests only

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/issue-reports/server.ts`: the server assembly, `withRoutes(issueReportsEngine, { mounts })`
- `apps/web/src/plugins/issue-reports/ui.ts`: the UI assembly, `withPages(issueReportsUiEngine, { routes, nav, settingsTabs })`; the guard is the kit's own `create AgentRun`
- `apps/web/src/plugins/issue-reports/api/router.ts`: the status and repository routes, thin over `./public`
- `apps/web/src/plugins/issue-reports/ui/pages/ReportIssuePage.tsx`: the form and the list of your conversations
- `apps/web/src/plugins/issue-reports/ui/pages/IssueReportsSettings.tsx`: where an admin chooses the repository
- `apps/web/src/plugins/issue-reports/ui/pages/ReportConversationPage.tsx`: one conversation, its asks and the review step
- `apps/web/src/plugins/issue-reports/tests/api/routes/status.test.ts`
- `apps/web/src/plugins/issue-reports/tests/api/routes/status-order.test.ts`
- `apps/web/src/plugins/issue-reports/tests/api/routes/repository.test.ts`
- `apps/web/src/plugins/issue-reports/tests/ui/routes/report-issue-page.test.tsx`

The engine:

- **The loop is code, not a model tool loop.** A parked run re-enters `run()` from the top when the
  person answers, so every step before the park must replay exactly. Each round's decision is
  `ctx.once('turn:<n>')` and each question `ctx.interrupt({ key: 'ask:<n>' })`. Both are keyed by
  the round number, never by model text that could change on a replay.
- **What was approved is what is posted.** The review names the repository. If reports go somewhere
  else by the time the person says yes, or the repository has become public, nothing is posted and
  they are asked again. The same when GitHub refuses or does not answer: the draft is kept, with the
  reason, and can be tried again.
- **One report, one issue.** Each report carries a hidden marker, looked for in the repository before
  anything is posted, so an attempt whose answer was lost finds the issue it made.
- **The organisation's connection is found by the integration's id, `github`**, at run time. Nothing
  here imports the `github` plugin. Its id is given to the kit's client, so the client does not use
  the requester's own account, and sharing the account for agents makes no difference.
- **A chosen repository never falls back to the deployment's.** While the connection is broken, or the
  name belongs to another repository, reports fail and say why. No foreign key ties the choice to the
  connection, so removing the connection does not quietly undo it. **Going back to the deployment's
  is an admin's own button.**
- **A repository is checked before it is used**: that it exists, is not archived, has issues on, and
  that the account may open them. The last is asked by posting an issue with no title, which GitHub
  refuses either way, and differently. The check is a job because a route has no `ctx.integrations`.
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
- **A GitHub call**: `src/services/github.ts`, taking `send` from its caller and touching only
  issues carrying the organisation's marker. The credential stays in `destination.ts`.
- **A page**: the scaffold's `ui/pages/`, attached in `ui.ts`; what it needs from the engine is
  exported from `src/ui/public.ts`.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **The deployment's token is only ever used on the deployment's repository**, never on a name an
  organisation typed, and an organisation's reports are never filed as a person.
- **A repository's name is validated before it goes into a path** (`GITHUB_REPO_RE`,
  `chosenRepositorySchema`): neither half may be `.` or `..`.
- **The token never leaves the server.** It is read from config at the moment of each call, and
  never appears in an error, a log line, a response or anything handed to the model.
- **Nothing reaches GitHub before the person says so.** Searches are read-only; filing happens only
  on the review ask's one offered answer.
- Search results are marked to the model as coming from GitHub, not from the person.
- Starting and answering a conversation is the kit's `create AgentRun`, which every role has for
  its own runs; members see only their own conversations.

## Known gaps

- If GitHub's answer is lost after it made the issue, and before the next try the repository changes
  or the report becomes a comment on another issue, the first issue stays as well.
- No screenshots or attachments.
- In-app only: no Slack or Teams.
- No labels and no assignee. The issue names the reporter, and the team triages on GitHub.
- The page is recorded only when a link carries `?from=`; otherwise it is whatever the person says.
- One repository per organisation, not one per team or per kind of report.
- A deployment's own repository is not checked, and a public one gives no warning.
- Several organisations may use one repository. Each filed issue carries a hidden marker
  derived from the organisation, and search, lookup and comment only touch issues with that
  organisation's marker. Issues filed before the marker existed are out of the agent's reach.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; the
scaffold's tests run in the app's gate. In an app the engine's run on request:
`TEST_KIT_PACKAGES=plugin-issue-reports pnpm test`. `pnpm --filter
@rocketflare/plugin-issue-reports typecheck` compiles the package alone.
