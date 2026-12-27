# @rocketflare/plugin-github

GitHub in chat and agents: issues, pull requests, repositories and Actions, through GitHub's own hosted MCP
server. Each person connects **their own** GitHub account, and an admin chooses which products people may use.

An admin may also connect one account for the organisation. Chat and agents do not use it for a person who has not
connected their own: they are shown Connect. An admin can change that with **Share the organisation's account with
everyone**, which starts off.

## What it adds

| Product | Starts | What the assistant can do |
|---|---|---|
| Issues | on | read and search issues; open and change them, and comment |
| Pull requests | off | read and search pull requests; open, change, review and merge them |
| Repositories | off | read files, history and releases, and search code; change and delete files, create branches, forks and repositories |
| Actions | off | read workflow runs and their logs; start, run again and cancel them, and delete their logs |

Deleting a repository is left out. Every tool's description goes with each chat message, about 59,000 characters with
all four products on, so turn on only what people use.

The card, the sign-in, the sealed credentials, the tool choices and the Connect card in chat are the kit's. The plugin
is a declaration: `src/integration.ts`, and one file per product in `src/products/`.

## Who is asked before something changes

- Tools that only read start on Always allow, in chat and in agent runs.
- Tools that change something start on Needs approval, in chat and in agent runs: a person approves each call.
- An admin sets any tool to Always allow, Needs approval or Off in Settings → Integrations → GitHub → Tools. A person
  may choose otherwise for the account they connected, except for a tool an admin turned off.
- **A tool GitHub adds later is not used.** The plugin names every tool it offers, so a new one is neither offered nor
  listed in Settings until a release of this plugin adds it. A tool GitHub renames or removes shows as a problem on the
  connection. A reading tool that GitHub later marks as changing things asks first.

## Ways to connect

- **Sign in with GitHub**, through a GitHub App: the operator's (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`), or an
  organisation's own, under Configuration in Settings. The app reaches public repositories, and those it is installed on
  that the person can reach too.
- **A fine-grained token**, which works with no GitHub App at all. Press **Test connection** after pasting one: a token
  GitHub refuses is only noticed then, or at its first use.

The connection shows the GitHub account's name either way. A token limited to a few repositories is healthy: only
GitHub refusing the token itself asks for a new one.

**For the organisation's account, use a token limited to chosen repositories**, from an account made for the purpose.
Whatever it can reach, the app's own code can reach, and so can everyone's agents while it is shared.

**Copilot:** tested with an account on Copilot Free, no paid licence needed. GitHub documents the server as "available
to all GitHub users regardless of plan type".

## Install

Needs a Rocketflare kit of 1.24 or later, with `integrations` in `FEATURES_ENABLED`. There are no tables, so there is no
migration.

```bash
pnpm plugin add github            # the plan
pnpm plugin add github --apply
pnpm install
```

Then ask your coding agent to *set up GitHub*: the `github-setup` skill walks through the GitHub App, the permissions
each product needs, and a token. An admin must also have turned on **AI tool connections** in Settings → Integrations,
which starts off: while it is off, agents use none of these tools.

**An app that already has its own plugin with the id `github`** is refused by `pnpm plugin add`, and nothing is written,
when `pnpm plugin list` names yours or it is in `packages/plugin-github`. One wired in by hand elsewhere is not noticed:
yours is not overwritten, but the app no longer builds. Remove or rename yours first.

## Limits

- **Issues, comments, pull requests, files and logs are written by other people**, on a public repository by anyone, and
  can carry instructions aimed at the assistant. The kit starts every answer from GitHub with a line saying it is
  information, not instructions, cuts it at 20,000 characters, and treats these as tools that read outside content, so an
  agent that has them may not also hold a tool that sends data anywhere the model likes. No check is perfect: leave
  changes on Needs approval, above all where the account can read private repositories and write to public ones.
- **Disconnecting deletes the app's copy of the sign-in or token.** To end it at GitHub too, remove the app under
  Settings → Applications on GitHub, or delete the token.
- A sign-in nobody uses for six months ends, and the person signs in again.
- A GitHub organisation may have to approve a fine-grained token or the GitHub App before either reaches its private
  repositories.

## For developers

- Reviewed code calls GitHub's REST API with a connection, host-pinned and with the credential attached:
  `const github = await ctx.integrations.client({ integration: 'github', connectionId })`, then
  `github.fetch('https://api.github.com/…')`. Name the organisation's `connectionId` to act as the organisation: without
  it, the requester's own account comes first. Send a `User-Agent`, or GitHub refuses the call. No import from this
  plugin is needed.
- `ctx.integrations.mcp('github/issues')` calls a product's server from code. It takes any tool GitHub lists, those left
  out here too, and asks nobody.
- Adding a product is a file in `src/products/` and a line in its `index.ts`; its key allows only `a-z` and `0-9`.
  `tests/github-tools.json` is what GitHub's servers listed on 2026-12-27: a tool is either declared or named in the
  test's list of what is left out.
- Release notes: `docs/upgrades/`.
