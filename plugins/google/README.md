# @rocketflare/plugin-google

Google in chat and agents: Calendar, Tasks, Contacts, Drive, Docs, Sheets, Slides and Gmail, through
Google's own MCP servers. Each person signs in once with **their own** Google account, personal or
Workspace, and an admin chooses which products people may use.

There is no organisation sign-in. An admin turns Google on and picks the products without signing in to
anything, and connects their own account like anyone else. The assistant sees only the account of the
person asking.

## What it adds

| Product | Starts | What the assistant can do | Left out |
|---|---|---|---|
| Calendar | on | read calendars and events, find a time; create, change, answer and delete events | |
| Tasks | off | read, create, complete, move and delete tasks and lists | |
| Contacts | off | look up contacts and, for a Workspace account, the directory | |
| Drive | off | find and read files; create files, and change, share or bin the ones it created | raw download and upload, revisions |
| Docs, Sheets, Slides | off | read and change a file | |
| Gmail | off | search and read mail; draft, send, reply, forward, label and bin | filters |

The card, the sign-in, the sealed credentials, the tool choices and the Connect card in chat are the
kit's. The plugin is a declaration: `src/integration.ts`, and one file per product in `src/products/`.

## Who is asked before something changes

- Tools that only read run without asking, in chat and in agent runs a person started.
- **In chat**, tools that change something start on Always allow, because Google asks the person itself before
  most of them and that question is shown in the chat. Google does not ask before every change: one it does not
  question (a task, a draft, an event with no guests) happens at once.
- **In an agent run**, every change waits for a yes first. Where Google also asks, its question comes next, so
  such a change takes two answers. Whoever may approve that agent's calls answers both (its `approvers`, else the
  organisation's admins), even though the Google account is the requester's.
- An admin can set any tool to Needs approval or Off in Settings → Integrations, or choose Always allow again to
  leave only Google's own question in agent runs. A change Google does not question then happens at once there too.

## Install

Needs a Rocketflare kit of 1.22 or later, with `integrations` in `FEATURES_ENABLED`. There are no tables, so
there is no migration.

```bash
pnpm plugin add google            # the plan
pnpm plugin add google --apply
pnpm install
```

Then ask your coding agent to *set up Google*: the `google-setup` skill walks through the Google Cloud
project, and says where the two secrets go, `GOOGLE_APPS_CLIENT_ID` and `GOOGLE_APPS_CLIENT_SECRET`. They are not
the kit's `GOOGLE_CLIENT_ID`, which is for signing in to the app. An organisation may bring its own
Google client instead, under Configuration in Settings.

## Personal and Workspace accounts

Both sign in the same way. In Settings, under Configuration, **Only allow accounts from** limits people to your own domains: a personal
account is then refused, whatever its address says, because the plugin goes by the organisation Google names in the
sign-in. A Workspace admin can also block the app in Google's own admin console, and that always wins.

Syncing a whole Workspace's directory and calendars, with one admin's consent, is a different job and
not in this plugin.

## Limits

- **Google reviews apps offered to the public.** Reading Gmail and all of Drive are restricted
  permissions: such an app needs Google's verification and may need a yearly security assessment. An
  app used only inside one Workspace (Internal), or a personal one, does not. It is why only Calendar starts on.
- **A Google project whose audience is External and still in Testing** lets in only the test users you list,
  and ends each sign-in after 7 days.
- **Mail and shared files can carry instructions aimed at the assistant.** The kit marks what Google returns as
  untrusted, and Google asks before most sends and shares, but no check is perfect. Leave Gmail and Drive off
  if people do not need them, or set sending and sharing to Needs approval.
- **One person in two organisations** on the same deployment: disconnecting in one may end the other, which then
  asks to be reconnected. Google may end every sign-in an account gave a project at once.
- **Drive changes only files the assistant created.** Google refuses a change to any other.
- Turning a product off stops it at once. Google's own record of the permission goes the next time the person signs in.

## For developers

Reviewed code calls a product's server itself with `ctx.integrations.mcp('google/calendar')`. Adding a product is a
file in `src/products/` and a line in its `index.ts`. `tests/google-tools.json` is what Google's servers listed when
the plugin was last checked: a tool is either declared or named in the test's list of what is left out.
Release notes: `docs/upgrades/`.
