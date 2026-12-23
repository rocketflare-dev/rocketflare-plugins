/**
 * The Microsoft Graph calls, with Microsoft's failure modes mapped onto the sync engine's three
 * instructions (see `connectors`' `services/sync.ts`):
 *
 * - **throttled** — 429, 503, 504, with `Retry-After` when Graph sends one → `RetryLaterError`. The
 *   kit's client already waits out a short `429` and fails a long one as `rate_limited`, which is
 *   mapped the same way. Every request also says `x-ms-throttle-priority: low`: this is background
 *   sync, and Graph sheds low-priority traffic first rather than a user-facing app's.
 * - **cursor gone** — 410 Gone, or a `syncStateNotFound` / `resyncRequired` error on a delta link
 *   → `CursorExpiredError`, and the engine starts a full pass.
 * - **the app is refused** — Graph answers 401/403 to a directory read → `ConnectorAuthError`, and
 *   the connection shows as needing attention. (A token endpoint that refuses the app is the kit's:
 *   it moves the connection to `needs_reconnect` or `error` itself.)
 *
 * **No token is held here.** Every call goes through the kit's client (`client.fetch`), which pins
 * the host to `hosts`, attaches the credential, refreshes it under a claim row and drops it on a
 * redirect elsewhere. Page links come back from Graph as absolute URLs and are stored as cursors;
 * a cursor naming any other host is refused here too, so a row edited by hand cannot make a sync
 * read from elsewhere.
 */
import type { IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import {
  ConnectorAuthError,
  CursorExpiredError,
  RetryLaterError,
} from '@rocketflare/plugin-connectors/server'
import { createLocalJWKSet, type JSONWebKeySet, jwtVerify } from 'jose'

/** A `fetch`, for the consent proof's calls (the kit's hook is handed one pinned to the integration's hosts). */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** The consent did not hold: cancelled, not granted, or the evidence does not add up. */
export class ConsentError extends Error {
  constructor(
    message: string,
    readonly code = 'consent_not_granted'
  ) {
    super(message)
    this.name = 'ConsentError'
  }
}

export const GRAPH_ORIGIN = 'https://graph.microsoft.com'
export const LOGIN_ORIGIN = 'https://login.microsoftonline.com'
export const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default'
/** When Graph throttles without saying for how long. */
const DEFAULT_RETRY_SECONDS = 30

/** Error codes on a delta request that mean "this token is no longer usable — start again". */
const CURSOR_GONE_CODES = new Set([
  'syncStateNotFound',
  'SyncStateNotFound',
  'resyncRequired',
  'ResyncRequired',
  'SyncStateInvalid',
])

interface GraphError {
  error?: { code?: string; message?: string }
}

function retryAfter(res: Response): number {
  const header = res.headers.get('retry-after')
  if (!header) return DEFAULT_RETRY_SECONDS
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return seconds
  const at = Date.parse(header)
  return Number.isFinite(at) ? Math.max(0, (at - Date.now()) / 1000) : DEFAULT_RETRY_SECONDS
}

async function errorBody(res: Response): Promise<GraphError> {
  try {
    return (await res.json()) as GraphError
  } catch {
    return {}
  }
}

/** Resolve a stored cursor or a path to a Graph URL — and refuse anything that is not Graph. */
export function graphUrl(pathOrLink: string): URL {
  const url = new URL(pathOrLink, GRAPH_ORIGIN)
  if (url.origin !== GRAPH_ORIGIN) {
    throw new Error(`Refusing to send a Graph token to ${url.origin}`)
  }
  return url
}

export type GraphAccess = 'directory' | 'mailbox'

/**
 * GET one Graph page. `access` decides what a 401/403 means: for the DIRECTORY it is the app's
 * permission (an admin must act → `ConnectorAuthError`); for one MAILBOX it is that mailbox
 * (an RBAC-for-Applications scope excluding it, no Exchange licence) and must not take the whole
 * installation down, so it is an ordinary failure recorded on that one cursor.
 */
export async function graphGet<T>(
  client: Pick<IntegrationClient, 'fetch'>,
  pathOrLink: string,
  access: GraphAccess,
  headers: Record<string, string> = {}
): Promise<T> {
  let res: Response
  try {
    res = await client.fetch(graphUrl(pathOrLink).toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'x-ms-throttle-priority': 'low',
        ...headers,
      },
    })
  } catch (error) {
    // The kit's client waited out a short 429 itself; one longer than its cap comes back as this.
    if (error instanceof IntegrationError && error.code === 'rate_limited') {
      throw new RetryLaterError(
        error.extra.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS,
        'Microsoft Graph throttled the request (429)'
      )
    }
    throw error
  }
  if (res.ok) return (await res.json()) as T
  if (res.status === 429 || res.status === 503 || res.status === 504) {
    throw new RetryLaterError(
      retryAfter(res),
      `Microsoft Graph throttled the request (${res.status})`
    )
  }
  const body = await errorBody(res)
  const code = body.error?.code ?? ''
  if (res.status === 410 || CURSOR_GONE_CODES.has(code)) {
    throw new CursorExpiredError(
      `Microsoft Graph discarded the delta token (${code || res.status})`
    )
  }
  const detail = `${res.status}${code ? ` ${code}` : ''}: ${body.error?.message ?? res.statusText}`
  if ((res.status === 401 || res.status === 403) && access === 'directory') {
    throw new ConnectorAuthError(
      `Microsoft Graph refused the directory read (${detail}). Re-grant admin consent.`,
      'm365_permission_denied'
    )
  }
  throw new Error(`Microsoft Graph request failed (${detail})`)
}

/** The Entra roles able to grant a tenant-wide application permission. */
const ADMIN_ROLE_TEMPLATES = new Set([
  '62e90394-69f5-4237-9190-012177145e10', // Global Administrator
  'e8611ab8-c189-46e8-94e1-60213ab1f814', // Privileged Role Administrator
])

/**
 * Swap an authorization code for an `id_token`, sent back over the confidential channel. The code
 * came from Entra's sign-in at the tenant we named; the token is what proves it.
 */
export async function exchangeCodeForIdToken(
  fetch: FetchLike,
  input: {
    tenant: string
    clientId: string
    clientSecret: string
    code: string
    redirectUri: string
  }
): Promise<string> {
  const res = await fetch(`${LOGIN_ORIGIN}/${encodeURIComponent(input.tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      scope: 'openid',
    }).toString(),
  })
  const body = res.ok ? ((await res.json()) as { id_token?: string }) : {}
  if (!body.id_token) {
    throw new ConsentError('Microsoft did not confirm the sign-in', 'consent_not_granted')
  }
  return body.id_token
}

/**
 * The organisation proved by an `id_token`: signature against that tenant's keys, then issuer,
 * audience, expiry, the nonce this round trip began with, `tid` equal to the tenant claimed, and
 * a directory role able to grant the permissions. Anything less is a `ConsentError`.
 */
export async function verifyConsentIdToken(
  fetch: FetchLike,
  idToken: string,
  expected: { tenant: string; clientId: string; nonce: string }
): Promise<void> {
  const keysRes = await fetch(
    `${LOGIN_ORIGIN}/${encodeURIComponent(expected.tenant)}/discovery/v2.0/keys`,
    { headers: { Accept: 'application/json' } }
  )
  if (!keysRes.ok) throw new Error(`Microsoft Entra keys request failed (${keysRes.status})`)
  const keys = createLocalJWKSet((await keysRes.json()) as JSONWebKeySet)
  const verified = await jwtVerify(idToken, keys, {
    algorithms: ['RS256'],
    issuer: `${LOGIN_ORIGIN}/${expected.tenant}/v2.0`,
    audience: expected.clientId,
    clockTolerance: 60,
  }).catch(() => null)
  if (!verified) {
    throw new ConsentError('Microsoft did not confirm the sign-in', 'consent_not_granted')
  }
  const claims = verified.payload as { tid?: unknown; nonce?: unknown; wids?: unknown }
  if (claims.nonce !== expected.nonce || claims.tid !== expected.tenant) {
    throw new ConsentError(
      'The sign-in was not for the organisation that consented',
      'consent_not_granted'
    )
  }
  const roles = Array.isArray(claims.wids) ? claims.wids : []
  if (!roles.some(role => ADMIN_ROLE_TEMPLATES.has(String(role)))) {
    throw new ConsentError(
      'The person who signed in is not a Global or Privileged Role Administrator',
      'admin_consent_required'
    )
  }
}

/**
 * The `roles` claim of an app-only token — the application permissions the tenant actually
 * granted. Read without verifying: it is our own token, fresh from the token endpoint over TLS, and
 * it is only displayed; Graph enforces the real thing.
 */
export function tokenRoles(accessToken: string): string[] {
  const payload = accessToken.split('.')[1]
  if (!payload) return []
  try {
    const json = JSON.parse(
      atob(
        payload
          .replace(/-/g, '+')
          .replace(/_/g, '/')
          .padEnd(Math.ceil(payload.length / 4) * 4, '=')
      )
    ) as { roles?: unknown }
    return Array.isArray(json.roles)
      ? json.roles.filter((r): r is string => typeof r === 'string')
      : []
  } catch {
    return []
  }
}
