---
name: google-setup
description: Set up the `google` plugin, so people can use their Google Calendar, Tasks, Contacts, Drive, Docs, Sheets, Slides and Gmail in this app. Creates the Google Cloud client with the person, sets GOOGLE_APPS_CLIENT_ID and GOOGLE_APPS_CLIENT_SECRET, and fixes a failing connection. Use when someone asks to set up or connect Google, or sees `redirect_uri_mismatch`, `access_denied`, `invalid token` or a sign-in that ends after a week. Not for signing in to the app with Google.
argument-hint: "[setup | troubleshoot <error>]"
---

# /google-setup: Google for this app

The person does the steps in Google's console and types the secrets. You say what to press, one step at a time,
and check what can be checked. Google renames labels: when one does not match, describe what to look for.

- **Never print, log or ask them to paste a client secret in chat.** One that appears is replaced.
- Ask before you run `gcloud services enable` or change `apps/web/.dev.vars`.
- Creating the client is the operator's, once. Connecting an account is each person's own, under My connections.

## 1. Check the ground

```bash
pnpm plugin check google
grep -E '^(APP_URL|FEATURES_DISABLED|GOOGLE_APPS_CLIENT_ID|GOOGLE_APPS_CLIENT_SECRET|OAUTH_ENCRYPTION_KEY)=' apps/web/.dev.vars | sed -E 's/=.+/=<set>/'
```

`OAUTH_ENCRYPTION_KEY` must be set, and `FEATURES_DISABLED` must not name `integrations`.

## 2. Ask two things

1. **Which products?** Calendar starts on. Gmail and Drive are restricted permissions: an app offered to
   the public needs Google's review for them.
2. **Who will use it?** Only people in one Google Workspace: the audience is **Internal**, with no review and no
   weekly sign-in. Anyone else: **External**.

## 3. The Google Cloud project (the person)

1. Pick or create a project at `https://console.cloud.google.com`, one for each environment: disconnecting in one
   ends the same account's sign-ins in every other that shares its project.
2. Enable the services of the products chosen, the product's and its MCP server's. In the console:
   `https://console.cloud.google.com/flows/enableapi?apiid=<ids, separated by commas>`. Or
   `gcloud services enable <ids> --project=<project>`.

   | Product | Services |
   |---|---|
   | Calendar | `calendar-json.googleapis.com` `calendarmcp.googleapis.com` |
   | Tasks | `tasksmcp.googleapis.com` |
   | Contacts | `people.googleapis.com` |
   | Drive | `drive.googleapis.com` `drivemcp.googleapis.com` |
   | Docs | `docs.googleapis.com` `docsmcp.googleapis.com` |
   | Sheets | `sheets.googleapis.com` `sheetsmcp.googleapis.com` |
   | Slides | `slides.googleapis.com` `slidesmcp.googleapis.com` |
   | Gmail | `gmail.googleapis.com` `gmailmcp.googleapis.com` |

3. **Google Auth Platform → Branding**: Get Started, a name and a support address; **Audience** as settled in step 2.
4. External: **Audience → Test users → Add users**, everyone who will try it.
5. **Data Access → Add or Remove Scopes**: the `scopes` in `packages/plugin-google/src/products/<product>.ts` for each
   product chosen, pasted under Manually add scopes.
6. **Clients → Create Client → Web application**:
   - Authorized redirect URI: `<APP_URL>/api/integrations/callback`, one for each environment
     (`http://localhost:3000/api/integrations/callback` locally). It must match exactly.
   - Tick **Use this client for an AI-powered agent**. Without it Google signs people in and then refuses every call.
   - Create, and keep the page with the id and secret open.

## 4. The secrets (the person)

Locally, they type both into `apps/web/.dev.vars`, and you restart `pnpm dev`:

```
GOOGLE_APPS_CLIENT_ID=
GOOGLE_APPS_CLIENT_SECRET=
```

Deployed: `pnpm provision secrets <env>`, which they run.

## 5. Turn it on, then connect

1. An admin: Settings → Integrations → **AI tool connections** must not be Off. Then Google → Turn on, and the
   products. No Google sign-in is needed.
2. For a company: the Configuration tab, **Only allow accounts from**, with its domain.
3. Each person, the admin too: My connections → Google → Connect, with their own account.
4. **Test connection**, then ask in chat "what is on my calendar this week?".

## When it fails

| They see | It is |
|---|---|
| "This app has not been set up" on the card | a secret is missing, or the app was not restarted |
| `redirect_uri_mismatch` at Google | the redirect URI differs: scheme, host, port or a trailing slash |
| `access_denied`, or "has not completed the verification process" | External and in Testing: add them as a test user |
| "Your organisation does not allow that account" | Only allow accounts from does not name the domain Google gives for the account |
| Connected, then every product refuses the sign-in | **Use this client for an AI-powered agent** is not ticked. If it cannot be changed, make a new client |
| Connected and healthy, and the assistant has no Google tools | AI tool connections is Off, the product is off, or the tool is |
| One product does not answer | its services in step 3 are not enabled; Google takes a few minutes |
| "Drive needs your permission" | it was turned on after they connected, or they unticked it: Reconnect |
| "Reconnect needed" after they disconnected somewhere else | Google ended every sign-in the account gave this Google Cloud project: another organisation, or another environment in the same project |
| Reconnect every week | External and in Testing. Publish the app, or use Internal |
| Their company's Google blocks the app | their Workspace admin allows it in Google's admin console |

**Done when** Test connection says Working and chat answers from their calendar.
