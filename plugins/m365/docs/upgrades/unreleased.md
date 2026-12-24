---
version: unreleased
previous: 4.0.0
date: null
breaking: true
migrations: []
areas: [plugins, api]
touches_surfaces: [settings]
requires_surfaces: []
manual: true
---

## What changed

Microsoft 365 is an integration of the kit. `src/integration.ts` declares it with
`defineIntegration`: hosts `graph.microsoft.com` and `login.microsoftonline.com`, OAuth 2 with the
admin-consent flow and the client-credentials grant, ownership by the organisation, a `health`
probe, and a `completeConsent` hook that carries the consent proof. The admin connects it in
**Settings → Integrations**.

- **`onConnected` queues `connectors`' first sync** (`startFirstSync`, ids only), so a new connection
  syncs at once instead of at the next hourly tick. A connection moved from 4.x needs no stored
  `grant`: the kit mints its app-only token from the installation (the app, `clientCredentialsScope`
  and the `{tenant}` token URL), and this plugin writes none of the kit's credential tables.
- `src/provider.ts` no longer touches tokens: Graph is called through the kit's client (`ctx.client`),
  which pins the hosts, adds the credential and refreshes it. `clientCredentialsToken`,
  `operatorCredentials`, `consentUrl`, `completeConsent` and `mintToken` are gone from the provider;
  `graphGet` takes the client.
- **Every existing Entra app registration must add the redirect URI `<APP_URL>/api/integrations/callback`**
  (Authentication → Web, one per environment): both the consent and the sign-in return to it.
- **The consent proof is 4.x's, in the kit's two steps.** The redirect only claims a tenant. Step one
  checks `admin_consent=True`, the tenant GUID and that Entra hands this app a token for that tenant
  with all three roles, then sends the admin to sign in at it (the kit signs the next step, one use,
  five minutes, and adds the nonce). Step two swaps the code for an `id_token` and verifies its
  signature, `tid`, the nonce and a Global or Privileged Role Administrator among `wids`. The kit
  binds the tenant only after that; any refusal binds nothing. An admin sees one more Microsoft
  sign-in screen than the one-call hook would show.
- **Graph change notifications** (`src/notifications.ts`), on the kit's per-endpoint webhooks: when
  the connection is made the kit creates the endpoint and this plugin subscribes to `users` and
  `groups` (`POST /subscriptions`, `notificationUrl` the endpoint's URL, `clientState` its secret),
  and a change reaches `connectors` in seconds (`m365.user_changed` and `m365.group_changed`,
  ids only, then `requestSync`) instead of at the next hourly tick, which stays the fallback.
  Subscriptions last 40 000 minutes (Microsoft's maximum for directory resources is 41 760); the
  kit renews them hourly once a quarter of that is left, by PATCH, re-creating one whose
  `clientState` no longer matches a rotated secret, and ends them on disconnect. A batch is refused
  whole unless every item carries the endpoint's `clientState`. **Calendars are not subscribed**
  (Graph subscribes `users/{id}/events` per mailbox; the kit holds one subscription per endpoint), so
  they still sync hourly. The notification URL must be https and reachable by Microsoft: a deployment
  on a private address connects but stays `degraded` ("not sending updates yet") and syncs hourly.
  No new permission is needed: the three application permissions cover it.
- The plugin needs connectors 5.0.0 and kit 1.15.2 or later.

## How to apply

Upgrade `connectors` with it (`pnpm plugin upgrade connectors`, then `m365`), follow connectors'
5.0.0 note for the data migration, and add the new redirect URI to the Entra app. No migration of its own:
this plugin owns no table.

## Conflicts to expect

None in the scaffold (this plugin has none). A fork of `provider.ts` follows the new contract.

## Verify

`pnpm plugin check`; Settings → Integrations shows Microsoft 365 connected and **Test** is healthy.
