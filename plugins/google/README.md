# @rocketflare/plugin-google

Google in chat and agents: Calendar, Tasks, Contacts, Drive, Docs, Sheets, Slides and Gmail, through
Google's own MCP servers. Each person signs in once with **their own** Google account, personal or
Workspace, and an admin chooses which products people may use.

There is no organisation sign-in. An admin turns Google on and picks the products without signing in to
anything, and connects their own account like anyone else. The assistant sees only the account of the
person asking. Someone who has connected none is shown Connect, before any approval.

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
- Tools that change something start on Needs approval, in chat and in agent runs: the app asks before each call.
- Google asks too, before most changes, and its question comes next, so such a change takes two answers.
- An admin can set any tool to Always allow in Settings → Integrations, to leave only Google's question. A change
  Google does not question (a task, a draft, an event with no guests) then happens at once. Or to Off.
- A person may choose otherwise for their own account, under My connections, except for a tool an admin turned off.
- **Before anyone sets a tool that reaches other people to Always allow** (creating or changing an event, sending,
  replying to or forwarding mail, sharing a file, asking for access, answering a comment), the app warns them: what
  the assistant reads can contain text meant to trick it, and Google does not ask every time.
- In an agent run, whoever may approve that agent's calls answers both (its `approvers`, else the organisation's
  admins), even though the Google account is the requester's.

## Install

Needs a Rocketflare kit of 1.24 or later, with `integrations` in `FEATURES_ENABLED`. There are no tables, so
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

An admin must also have turned on **AI tool connections** in Settings → Integrations, which starts off: while it is
off, agents use none of these tools. Google's page in Settings says so, with the button that turns it on.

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
- **Disconnecting ends everything the account allowed your Google Cloud project**: Google has no narrower way. The
  same person's connection in another organisation of this app then asks to be reconnected, as does one in any
  other environment or app whose client is in that project. Nobody else's account is touched. Give each environment
  its own project.
- **Drive changes only files the assistant created.** Google refuses a change to any other.
- Turning a product off stops it at once. Google's own record of the permission goes the next time the person signs in.

## For developers

Reviewed code calls a product's server itself with `ctx.integrations.mcp('google/calendar')`. Adding a product is a
file in `src/products/` and a line in its `index.ts`. `tests/google-tools.json` is what Google's servers listed when
the plugin was last checked: a tool is either declared or named in the test's list of what is left out.
Release notes: `docs/upgrades/`.
