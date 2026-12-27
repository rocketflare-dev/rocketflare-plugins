# @rocketflare/plugin-m365

Microsoft 365 as two connections, and an admin can turn on either alone:

- **Microsoft 365**: each person signs in with their own account, work or personal, and the assistant
  works with their calendar, mail and files.
- **Microsoft 365 directory sync**: an administrator approves once, and the organisation's people, groups
  and members' calendars are copied into the app.

The organisation's connection is never lent to a person: somebody who has connected nothing is asked to
connect their own account.

## Your own account

| Product | Starts | Runs without asking | Asks first |
|---|---|---|---|
| Calendar | on | read events, read one event, find a free time | create, change, answer, cancel |
| Mail | off | search, read | save a draft, send, reply |
| Files | off | search, read | |

- An admin sets each tool to Always allow, Needs approval or Off in Settings → Integrations, and a person may
  choose again for their own account. Off stays off.
- What a person approves names everybody who will hear of it, the subject and the time on their own clock.
  If the event or the mail is no longer as it says, nothing happens.
- A reply goes only to the people approved: the tool reads who Outlook addressed it to, and throws the
  draft away when they differ.
- A tool that asks first is not offered to AI apps connected over MCP.
- **Before anyone sets sending mail, replying, or creating or changing events to Always allow**, the app warns
  them: mail and invitations can contain text meant to trick the assistant, and nobody would be looking.

## The directory sync

- People, groups and memberships, and the calendars of people who are **members of this app**, 30 days back to
  90 ahead. Hourly, and people and groups at once when Microsoft says they changed.
- **My calendar** (`/calendar`) shows each member their own events. An owner or admin may read
  everybody's. `rocketflare m365 status` and `sync` are for owners and admins; support may read the status.
- One Microsoft organisation can be connected to one organisation here.

## Install

Needs a Rocketflare kit of 1.24 or later, with `integrations` in `FEATURES_ENABLED`, and `m365` for the
directory sync and My calendar.

```bash
pnpm plugin add m365            # the plan
pnpm plugin add m365 --apply
pnpm install
pnpm db:generate --name plugin-m365 && pnpm db:migrate
```

Then ask your coding agent to *set up Microsoft 365*: the `m365-setup` skill registers the app with you.

**One Entra app serves both connections**, with the redirect address `<APP_URL>/api/integrations/callback` and
these Microsoft Graph permissions. Add only those of what you turn on.

| For | Kind | Permissions |
|---|---|---|
| Every person's sign-in | Delegated | `openid` `email` `offline_access` `User.Read` |
| Calendar | Delegated | `Calendars.ReadWrite` |
| Mail | Delegated | `Mail.ReadWrite` `Mail.Send` |
| Files | Delegated | `Files.Read` |
| Directory sync | Application | `User.Read.All` `Group.Read.All` `Calendars.Read` |

Its id and secret are `M365_CLIENT_ID` and `M365_CLIENT_SECRET`. An organisation may bring its own app
instead, under Configuration in Settings.

## Limits

- **An app cannot be registered from a personal account with no Entra tenant.** Personal accounts can sign in
  to one that takes them.
- **The client secret ends**, after 24 months at most, and every connection stops that day. An app that takes
  personal accounts holds two secrets at most.
- **Microsoft calls the app "unverified"** until its publisher is verified.
- **An organisation may let only its administrator approve apps.** Its people then see "Need admin approval" and
  ask that administrator.
- **Files are the person's own OneDrive**, not SharePoint or what others shared. Microsoft's search can take
  half a minute, and in a new tenant it can fail: the assistant then says the search failed, not that there is no
  such file.
- PDF and Office files are read only where the app has a document converter.
- Attachments are listed, not opened. A whole series of events is changed in Outlook.
- Finding a free time looks at the person's own calendar only.
- In an agent run a person approves what the tool was given, without the card chat shows.

## Rules you must not break

- **`/me` and nothing else** in `src/microsoft/`: build paths with `path`, call through `send`, `read` and
  `list`. An id or a link from a mail must never decide where a call goes.
- **A tool builder never calls Microsoft**: Settings builds the tools to list them.
- **`offline_access` is asked for at sign-in and never on a product**: Microsoft grants it without naming it, and
  the product would count as not permitted.
- **`health` asks only who the account is**, so a product that fails never makes a connection unhealthy.
- **The consent redirect proves nothing.** The directory sync binds a Microsoft organisation only after the
  administrator's signed `id_token` is verified (`src/integration.ts`).
- **A change notification is ours only if every item carries the endpoint's `clientState`**, and its event
  carries ids only.
- **Only fields Graph sent become item fields**: an absent key in a delta is "unchanged", never null.

`src/microsoft/` is a person's own account, `src/sync/` the sync, and `src/graph.ts` the calls and the consent
proof of the sync. Tests: `TEST_KIT_PACKAGES=plugin-m365 pnpm test`. Release notes: `docs/upgrades/`.
