---
name: m365-setup
description: Set up the `m365` plugin, so people can use their own Outlook calendar, mail and OneDrive files in this app, and an admin can sync the organisation's directory. Registers the Entra app with the person, sets M365_CLIENT_ID and M365_CLIENT_SECRET, and fixes a failing connection. Use when someone asks to set up or connect Microsoft 365, Office 365 or Outlook, or sees an AADSTS code, "Need admin approval", "unverified", or a directory that is not syncing. Not for signing in to the app with Microsoft.
argument-hint: "[setup | troubleshoot <error>]"
---

# /m365-setup: Microsoft 365 for this app

There are two connections, and either may be on alone:

- **Microsoft 365**: each person signs in with their own account, for the assistant to use.
- **Microsoft 365 directory sync**: a Microsoft administrator approves once, and people, groups and
  members' calendars are copied every hour.

One Entra app serves both. The person does the steps in Microsoft's pages and types the secrets. You say what to
press, one step at a time. Microsoft renames labels: when one does not match, describe what to look for.

- **Never print, log or ask them to paste a client secret in chat.** One that appears is replaced.
- Ask before you change `apps/web/.dev.vars` or anything in their Entra tenant.

## 1. Check the ground

```bash
pnpm plugin check m365
grep -E '^(APP_URL|FEATURES_DISABLED|M365_CLIENT_ID|M365_CLIENT_SECRET|OAUTH_ENCRYPTION_KEY)=' apps/web/.dev.vars | sed -E 's/=.+/=<set>/'
```

`OAUTH_ENCRYPTION_KEY` must be set. `FEATURES_DISABLED` must not name `integrations`, nor `m365` where the
directory sync or My calendar is wanted.

## 2. Ask three things

1. **Which products** for people's own accounts? Calendar starts on; Mail and Files start off.
2. **The directory sync too?** It needs a Global Administrator or Privileged Role Administrator of the
   Microsoft organisation.
3. **Where will the app be registered?** It needs an Entra tenant. **A personal Microsoft account with no
   tenant cannot register one**: they use their company's, or create one first.

## 3. The Entra app (the person)

With the Azure CLI, `entra-app.md` beside this file has each command. In the browser, at
`https://entra.microsoft.com`:

1. **App registrations → New registration.** People read the name on Microsoft's page. Account types: **any
   organizational directory and personal Microsoft accounts**. Without personal accounts, any organizational
   directory. Never a single tenant.
2. Redirect URI, type **Web**: `<APP_URL>/api/integrations/callback`, one for each environment
   (`http://localhost:3000/api/integrations/callback` locally). It must match exactly.
3. **API permissions → Add a permission → Microsoft Graph**:

   | For | Kind | Permissions |
   |---|---|---|
   | Every person's sign-in | Delegated | `openid` `email` `offline_access` `User.Read` |
   | Calendar | Delegated | `Calendars.ReadWrite` |
   | Mail | Delegated | `Mail.ReadWrite` `Mail.Send` |
   | Files | Delegated | `Files.Read` |
   | Directory sync | Application | `User.Read.All` `Group.Read.All` `Calendars.Read` |

   Do not press Grant admin consent, unless their own organisation blocks people from approving apps.
4. Directory sync only: **Token configuration → Add groups claim → Directory roles**, for the ID token.
5. **Certificates & secrets → New client secret.** Copy the **Value**, not the Secret ID: it is shown once.
   Put the day it ends in a calendar (24 months at most): every connection stops then.

## 4. The secrets (the person)

Locally, both go in `apps/web/.dev.vars`, and you restart `pnpm dev`. Deployed:
`pnpm provision secrets <env>`, which they run.

## 5. Turn it on, then connect

1. An admin: Settings → Integrations → **Microsoft 365** → Turn on, and the products.
2. Each person, the admin too: My connections → Microsoft 365 → Connect, with their own account.
3. **Test connection**, then ask in chat "what is on my calendar this week?".
4. Directory sync: an admin connects **Microsoft 365 directory sync** and signs in twice, to approve and
   then to prove who approved. The first sync starts at once: `pnpm cli m365 status`.

## What to tell people

- Microsoft shows **unverified** beside the app until its publisher is verified (`entra-app.md`). It
  still works, but an organisation may stop its people from approving an unverified app.
- **"Need admin approval"**: their organisation decides who approves apps. They ask whoever runs Microsoft
  there, who approves the app under Enterprise apps → the app → Permissions, and then connect again.

## When it fails

| They see | It is |
|---|---|
| The card says it is not set up | a secret is missing, or the app was not restarted |
| "The connection was cancelled" when they did not cancel | Microsoft refused: their administrator has to approve the app |
| "Mail needs your permission" | it was turned on after they connected: Reconnect |
| File search failed | Microsoft's own search did not answer, which happens in a new tenant. Try later |
| Not found, for every file | the account has no OneDrive |
| Every connection stopped on one day | the client secret ended: a new one, then restart or deploy |
| `admin_consent_required` on the directory sync | not a Global or Privileged Role Administrator, or step 3.4 is missing |
| `external_tenant_in_use` | another organisation in this app syncs that Microsoft organisation |
| My calendar is empty | the person's address here is not their Microsoft one, or they have no Exchange mailbox |
| An `AADSTS` code | the table in `entra-app.md` |

**Done when** Test connection says Working, chat answers from their calendar, and, with the sync,
`pnpm cli m365 status` shows people.
