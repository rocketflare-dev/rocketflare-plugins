/**
 * The directory sync's integration: what the organisation's admin connects once in Settings →
 * Integrations, and what `./sync/` then copies people, groups and members' calendars through. The
 * account each person connects for agents is another integration (`./microsoft/integration.ts`).
 *
 * - **Hosts** — Graph and the Entra login. The kit's client refuses every other host and attaches
 *   the credential itself; nothing here holds a token.
 * - **Auth** — OAuth 2, app-only. The admin grants the deployment's multi-tenant Entra app (the
 *   operator's `M365_CLIENT_ID` / `M365_CLIENT_SECRET`, or the organisation's own app) its
 *   APPLICATION permissions at Entra's admin-consent endpoint, which redirects back with
 *   `admin_consent=True&tenant=<guid>`; the kit then holds the client-credentials token for that
 *   tenant and refreshes it. **Ownership** is the organisation: Graph reads every mailbox, and no
 *   person's sign-in is involved.
 * - **`completeConsent`, in two steps** — the consent redirect is a claim (its `tenant` is whatever the
 *   browser sent), so the tenant is bound only after Entra proves who came back. Step one checks the
 *   redirect and that the app's own token in the named tenant carries the permissions (the kit's
 *   `exchange`), then asks the kit for a second sign-in at that tenant (`{ continue }`, with the
 *   kit's nonce). Step two swaps the code for an `id_token` over the confidential channel and
 *   verifies it (`verifyConsentIdToken` in `./graph.ts`: signed by the tenant's keys, issuer,
 *   audience, expiry, the nonce, `tid` equal to the consented tenant, and a Global or Privileged
 *   Role Administrator among `wids`). Only then does it answer a result, and only then does the kit
 *   bind the tenant: a refusal at either step leaves nothing behind.
 * - **`onConnected`** — queues the first sync for the new connection (`startFirstSync`).
 * - **`webhooks`** — Graph change notifications for users and groups, in the kit's per-endpoint
 *   mode (`./notifications.ts`): subscribed when the connection is made, renewed hourly by the kit,
 *   ended on disconnect. A notification becomes `m365.user_changed` / `m365.group_changed` (ids
 *   only), and the sync reads that collection at once; its hourly sync remains the fallback.
 * - **`health`** — the organisation is readable and the three permissions are still granted.
 */
import {
  defineIntegration,
  defineWebhooks,
  type IntegrationClient,
  type IntegrationHealth,
  oauth2Auth,
} from '@rocketflare/kit-sdk/integrations'
import { M365_ID, M365_REQUIRED_ROLES } from './contracts/index'
import {
  ConsentError,
  exchangeCodeForIdToken,
  GRAPH_DEFAULT_SCOPE,
  GRAPH_ORIGIN,
  LOGIN_ORIGIN,
  tokenRoles,
  verifyConsentIdToken,
} from './graph'
import { MICROSOFT_ICON } from './icon'
import {
  graphDeliveryId,
  m365Events,
  notificationEvents,
  renew,
  subscribe,
  unsubscribe,
  verifyNotifications,
} from './notifications'
import { startFirstSync } from './sync/start'

/** An Entra tenant id is a GUID; anything else in the callback is not one we asked about. */
const TENANT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The `tid` claim of a token we just got from Entra. Read, not verified: it came over TLS from the token endpoint. */
function tokenTenant(accessToken: string): string | null {
  const payload = accessToken.split('.')[1]
  if (!payload) return null
  try {
    const claims = JSON.parse(
      atob(
        payload
          .replace(/-/g, '+')
          .replace(/_/g, '/')
          .padEnd(Math.ceil(payload.length / 4) * 4, '=')
      )
    ) as { tid?: unknown }
    return typeof claims.tid === 'string' ? claims.tid.toLowerCase() : null
  } catch {
    return null
  }
}

function missingRoles(accessToken: string): string[] {
  const granted = new Set(tokenRoles(accessToken))
  return M365_REQUIRED_ROLES.filter(role => !granted.has(role))
}

/**
 * How long to wait before each further look at a consent. Entra answers the redirect before every
 * token server knows of the approval, so for some seconds the app gets no token, or one that lacks
 * permissions just granted. A test sets its own.
 */
export const consentWaits = { ms: [1_000, 2_000, 4_000, 8_000, 10_000] as readonly number[] }

/** `consentProved`, looked at again while Entra may not have caught up. The last refusal stands. */
async function consentTook(
  exchange: (tenant: string) => Promise<{ accessToken: string }>,
  tenant: string
): Promise<void> {
  for (const wait of consentWaits.ms) {
    try {
      return await consentProved(exchange, tenant)
    } catch {
      await new Promise(done => setTimeout(done, wait))
    }
  }
  return consentProved(exchange, tenant)
}

/** Only a tenant that has consented to this app hands it a token, and the token says whose and what. */
async function consentProved(
  exchange: (tenant: string) => Promise<{ accessToken: string }>,
  tenant: string
): Promise<void> {
  const { accessToken } = await exchange(tenant)
  if (tokenTenant(accessToken) !== tenant) {
    throw new ConsentError('The consent was not for the organisation named', 'consent_not_granted')
  }
  if (missingRoles(accessToken).length > 0) {
    throw new ConsentError('The permissions were not all granted', 'admin_consent_required')
  }
}

async function organisation(client: Pick<IntegrationClient, 'fetch'>) {
  const res = await client.fetch(`${GRAPH_ORIGIN}/v1.0/organization?$select=id,displayName`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) return { status: res.status, id: null, displayName: null }
  const body = (await res.json()) as { value?: { id?: string; displayName?: string }[] }
  const first = body.value?.[0]
  return { status: res.status, id: first?.id ?? null, displayName: first?.displayName ?? null }
}

export const m365Integration = defineIntegration({
  id: M365_ID,
  icon: MICROSOFT_ICON,
  title: 'Microsoft 365 directory sync',
  description:
    'Sync your organisation’s people and groups from Microsoft 365, and your members’ Outlook calendars.',
  permissions: [
    'Can read the people and groups in your Microsoft 365 directory',
    'Can read the calendars of members who use this app',
  ],
  hosts: [new URL(GRAPH_ORIGIN).hostname, new URL(LOGIN_ORIGIN).hostname],
  auth: [
    oauth2Auth({
      authorizeUrl: `${LOGIN_ORIGIN}/{tenant}/oauth2/v2.0/authorize`,
      tokenUrl: `${LOGIN_ORIGIN}/{tenant}/oauth2/v2.0/token`,
      scopes: [GRAPH_DEFAULT_SCOPE],
      pkce: true,
      flows: ['admin_consent', 'client_credentials'],
      // Microsoft refuses this address without a scope (AADSTS900144), and `/.default` is how it is
      // asked for the application permissions the app registration lists. The kit adds no scope here.
      adminConsentUrl: `${LOGIN_ORIGIN}/organizations/v2.0/adminconsent?scope=${encodeURIComponent(GRAPH_DEFAULT_SCOPE)}`,
      clientCredentialsScope: GRAPH_DEFAULT_SCOPE,
      operatorApp: { clientIdKey: 'M365_CLIENT_ID', clientSecretKey: 'M365_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
  events: m365Events,
  webhooks: defineWebhooks(m365Events, {
    mode: 'endpoint',
    // Graph validates a new subscription by POSTing `?validationToken=…` and wants it echoed.
    handshake: request => {
      const token = request.url.searchParams.get('validationToken')
      return token ? { contentType: 'text/plain', body: token } : null
    },
    verify: (_request, rawBody, secrets) => verifyNotifications(rawBody, secrets),
    deliveryId: (_request, payload) => graphDeliveryId(payload),
    toEvents: payload => notificationEvents(payload),
    subscribe,
    renew,
    unsubscribe,
  }),

  async completeConsent({ params, exchange, redirectUri, app, fetch, nonce, continuation }) {
    if (params.error) {
      // `access_denied` is the admin pressing Cancel; `consent_required` a non-admin who tried.
      throw new ConsentError(
        (params.error_description ?? '').split(/\r?\n/)[0] || params.error,
        params.error === 'access_denied' ? 'consent_not_granted' : 'admin_consent_required'
      )
    }
    if (!continuation) {
      // Step one: the redirect. Nothing in it is proved yet, so nothing is bound: ask for the sign-in.
      if (params.admin_consent?.toLowerCase() !== 'true') {
        throw new ConsentError('Microsoft did not report admin consent', 'consent_not_granted')
      }
      const claimed = params.tenant ?? ''
      if (!TENANT_ID_RE.test(claimed)) {
        throw new ConsentError('Microsoft returned no tenant id', 'consent_not_granted')
      }
      const tenant = claimed.toLowerCase()
      await consentTook(exchange, tenant)
      const url = new URL(`${LOGIN_ORIGIN}/${tenant}/oauth2/v2.0/authorize`)
      url.searchParams.set('client_id', app.clientId)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set('response_mode', 'query')
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('scope', 'openid')
      url.searchParams.set('nonce', nonce)
      return { continue: { url: url.toString(), state: { tenant } } }
    }
    // Step two: the sign-in. The tenant is the one the kit signed in step one, never one the browser sends now.
    const tenant = continuation.tenant ?? ''
    if (!TENANT_ID_RE.test(tenant)) {
      throw new ConsentError('Microsoft returned no tenant id', 'consent_not_granted')
    }
    if (!params.code) throw new ConsentError('Microsoft returned no sign-in', 'consent_not_granted')
    if (!app.clientSecret) {
      throw new ConsentError(
        'The app has no client secret to confirm the sign-in',
        'consent_not_granted'
      )
    }
    const idToken = await exchangeCodeForIdToken(fetch, {
      tenant,
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      code: params.code,
      redirectUri,
    })
    await verifyConsentIdToken(fetch, idToken, { tenant, clientId: app.clientId, nonce })
    // The consent still holds, and is for the tenant that has just been proved.
    await consentTook(exchange, tenant)
    return { externalTenantId: tenant }
  },

  /** The first sync starts now, as a job (ids only), not at the next hourly tick. */
  onConnected: (ctx, connection) => startFirstSync(ctx, connection),

  async identify(client) {
    const org = await organisation(client)
    return {
      ...(org.displayName ? { label: org.displayName } : {}),
      ...(org.id ? { externalAccountId: org.id } : {}),
    }
  },

  async health(client): Promise<IntegrationHealth> {
    const org = await organisation(client)
    if (org.status === 401 || org.status === 403) {
      return {
        ok: false,
        code: 'm365_permission_denied',
        message:
          'Microsoft 365 stopped accepting this connection. An admin needs to grant consent again.',
        needsReconnect: true,
      }
    }
    if (org.status < 200 || org.status >= 300) {
      return {
        ok: false,
        code: 'm365_unavailable',
        message: 'Microsoft 365 did not answer as expected. Try again in a moment.',
      }
    }
    const { access } = await client.credentials()
    if (access && missingRoles(access).length > 0) {
      return {
        ok: false,
        code: 'm365_missing_permissions',
        message:
          'Microsoft 365 is connected but some permissions are missing. An admin needs to grant consent again.',
        needsReconnect: true,
      }
    }
    return { ok: true }
  },
})
