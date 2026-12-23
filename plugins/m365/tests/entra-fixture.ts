/**
 * A fake Microsoft Entra for the consent round trip: a token endpoint that answers with an
 * `id_token` signed by a key this fixture holds, and the JWKS that verifies it.
 */

import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import type { FetchLike } from '../src/graph'

export const ENTRA_CLIENT_ID = 'operator-app'
export const ENTRA_NONCE = 'n-1'
/** Global Administrator's role template id. */
export const GLOBAL_ADMIN_ROLE = '62e90394-69f5-4237-9190-012177145e10'

export async function fakeEntra(
  tenant: string,
  claims: Record<string, unknown> = {},
  options: { signWith?: 'other-key' } = {}
) {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true })
  const other = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  const payload = {
    tid: tenant,
    wids: [GLOBAL_ADMIN_ROLE],
    nonce: ENTRA_NONCE,
    iss: `https://login.microsoftonline.com/${tenant}/v2.0`,
    aud: ENTRA_CLIENT_ID,
    ...claims,
  } as Record<string, unknown>
  const { iss, aud, ...rest } = payload
  const signed = new SignJWT(rest)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(String(iss))
    .setAudience(aud as string)
    .setIssuedAt()
    .setExpirationTime('5m')
  const idToken = await signed.sign(options.signWith ? other.privateKey : privateKey)

  const tokenRequests: string[] = []
  const fetch: FetchLike = async input => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/oauth2/v2.0/token')) {
      tokenRequests.push(url.pathname)
      return Response.json({ id_token: idToken, access_token: 'unused', expires_in: 3600 })
    }
    if (url.pathname.endsWith('/discovery/v2.0/keys')) return Response.json({ keys: [jwk] })
    throw new Error(`unexpected request to ${url.toString()}`)
  }
  return { fetch, tokenRequests }
}

function unsignedJwt(payload: object): string {
  const b64 = (o: object) =>
    btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`
}

export const M365_ROLES = ['User.Read.All', 'Group.Read.All', 'Calendars.Read']

/** A Graph subscription as the fake keeps it. */
export interface GraphSubscription {
  id: string
  resource: string
  changeType: string
  notificationUrl: string
  clientState?: string
  expirationDateTime: string
}

/** Reaches the app's notification URL with Graph's validation request. */
export type SubscriptionValidator = (notificationUrl: string, token: string) => Promise<Response>

/** Microsoft's maximum subscription lifetime, in minutes, by resource (docs, 2026-12). */
export const MAX_MINUTES: Record<string, number> = { users: 41_760, groups: 41_760, events: 10_080 }

export interface MicrosoftOptions {
  /** The tenant Microsoft will vouch for at its token and key endpoints. */
  tenant: string
  clientId: string
  /** `tid` and `roles` of the app's own token (`client_credentials`) in that tenant. */
  appToken?: { tid?: string; roles?: string[] }
  /** Claims of the `id_token` the second sign-in yields, over `{ tid, wids, nonce }`. */
  idClaims?: Record<string, unknown>
  /** Sign the `id_token` with a key that is not the one the tenant publishes. */
  signWith?: 'other-key'
}

/**
 * A fake Microsoft for the whole connect: Entra's token endpoint (the app's `client_credentials`
 * token, and the `id_token` of a sign-in), its keys, and Graph's `organization`. `nonce` is what the
 * kit asked Entra to echo: the test reads it from the sign-in URL the kit sent the browser to.
 */
export async function fakeMicrosoft(options: MicrosoftOptions) {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true })
  const other = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  const state = { nonce: '' }
  const calls: { path: string; grant: string | null; method: string }[] = []
  const subscriptions = new Map<string, GraphSubscription>()
  let validator: SubscriptionValidator | null = null

  async function idToken(): Promise<string> {
    const { iss, aud, ...rest } = {
      tid: options.tenant,
      wids: [GLOBAL_ADMIN_ROLE],
      nonce: state.nonce,
      iss: `https://login.microsoftonline.com/${options.tenant}/v2.0`,
      aud: options.clientId,
      ...options.idClaims,
    } as Record<string, unknown>
    return new SignJWT(rest)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(String(iss))
      .setAudience(aud as string)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(options.signWith ? other.privateKey : privateKey)
  }

  /** Graph's `/subscriptions`: the limits, the validation round trip and `clientState` echoed back. */
  async function subscriptionApi(method: string, url: URL, rawBody: string): Promise<Response> {
    const id = url.pathname.split('/')[3] ?? null
    const bad = (message: string) =>
      Response.json({ error: { code: 'InvalidRequest', message } }, { status: 400 })
    const tooLong = (resource: string, expires: string) =>
      Date.parse(expires) - Date.now() >
      (MAX_MINUTES[resource.split('/').pop() ?? ''] ?? 4230) * 60_000
    if (method === 'POST' && !id) {
      const body = JSON.parse(rawBody) as Omit<GraphSubscription, 'id'>
      if (!body.notificationUrl?.startsWith('https://')) return bad('notificationUrl must be https')
      if (!body.expirationDateTime || tooLong(body.resource, body.expirationDateTime)) {
        return bad('expirationDateTime is beyond the maximum for this resource')
      }
      if (validator) {
        const token = `validate-${crypto.randomUUID()}`
        const answer = await validator(body.notificationUrl, token)
        if (answer.status !== 200 || (await answer.text()) !== token) {
          return bad('The notification endpoint did not echo the validation token')
        }
      }
      const created = { ...body, id: crypto.randomUUID() }
      subscriptions.set(created.id, created)
      return Response.json(created, { status: 201 })
    }
    const existing = id ? subscriptions.get(id) : undefined
    if (!existing) return Response.json({ error: { code: 'ResourceNotFound' } }, { status: 404 })
    if (method === 'GET') return Response.json(existing)
    if (method === 'DELETE') {
      subscriptions.delete(existing.id)
      return new Response(null, { status: 204 })
    }
    if (method === 'PATCH') {
      const patch = JSON.parse(rawBody) as { expirationDateTime?: string }
      if (!patch.expirationDateTime || tooLong(existing.resource, patch.expirationDateTime)) {
        return bad('expirationDateTime is beyond the maximum for this resource')
      }
      existing.expirationDateTime = patch.expirationDateTime
      return Response.json(existing)
    }
    return new Response('{}', { status: 405 })
  }

  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const grant = new URLSearchParams(String(init?.body ?? '')).get('grant_type')
    const method = (init?.method ?? 'GET').toUpperCase()
    calls.push({ path: url.pathname, grant, method })
    if (url.pathname.startsWith('/v1.0/subscriptions')) {
      return subscriptionApi(method, url, String(init?.body ?? ''))
    }
    if (url.pathname.endsWith('/oauth2/v2.0/token')) {
      if (grant === 'authorization_code') {
        return Response.json({
          id_token: await idToken(),
          access_token: 'unused',
          expires_in: 3600,
        })
      }
      return Response.json({
        access_token: unsignedJwt({
          tid: options.appToken?.tid ?? options.tenant,
          roles: options.appToken?.roles ?? M365_ROLES,
        }),
        token_type: 'Bearer',
        expires_in: 3600,
      })
    }
    if (url.pathname.endsWith('/discovery/v2.0/keys')) return Response.json({ keys: [jwk] })
    if (url.pathname === '/v1.0/organization') {
      return Response.json({ value: [{ id: options.tenant, displayName: 'Contoso' }] })
    }
    return new Response('{}', { status: 404 })
  }) as typeof globalThis.fetch

  return {
    fetch,
    calls,
    /** Graph's subscriptions by id: what is registered right now. */
    subscriptions,
    /**
     * Graph validates a new subscription by POSTing `?validationToken=` to its `notificationUrl`.
     * Give it the way to reach the app; it is asked to echo the token as Graph does.
     */
    validateWith(fn: SubscriptionValidator) {
      validator = fn
    },
    /** What the kit asked Entra to echo; set it from the sign-in URL. */
    setNonce(nonce: string) {
      state.nonce = nonce
    },
    get signIns() {
      return calls.filter(c => c.grant === 'authorization_code').length
    },
  }
}
