/**
 * Microsoft Graph change notifications for the Microsoft 365 integration: the declaration the kit's
 * webhooks slot (`kit:integrations`, `mode: 'endpoint'`) needs, and nothing else. The kit owns the
 * endpoint (its URL and secret), the inbox, deduplication, the 202, the hourly renewal and Replay;
 * this file holds only what is Graph's.
 *
 * - **What is subscribed**: `users` and `groups`, the two directory collections `connectors` syncs
 *   through delta queries (`updated` and `deleted`: Graph reports a created or soft-deleted user as
 *   `updated`). Calendars are NOT subscribed: Graph has no tenant-wide events subscription (each is
 *   `users/{id}/events`, one per mailbox) and the kit's slot holds one subscription per endpoint, so
 *   the hourly sync stays the calendar's only trigger.
 * - **Lifetime**: Microsoft's maximum for directory resources is 41 760 minutes (under 29 days;
 *   Outlook events, 10 080, would apply to calendars). We ask for 40 000 (about 27.8 days), and the kit's hourly task renews
 *   once a quarter of that, about seven days, is left.
 * - **Handshake**: Graph validates a new subscription by POSTing the URL with `?validationToken=…`,
 *   expecting it echoed as `text/plain` within ten seconds, before any signature exists.
 * - **Verify**: every notification of a batch carries the subscription's `clientState`, which is the
 *   endpoint's secret. The whole batch is refused if one item's is missing or wrong, or if there are
 *   none. `clientState` cannot be changed by a PATCH, so `renew` reads it back and re-creates the
 *   subscription when the endpoint's secret has since been rotated.
 * - **Delivery id**: Graph sends none. See `graphDeliveryId`.
 * - **Events carry ids and nothing else**: `m365.user_changed` and `m365.group_changed`, each with
 *   the Graph object id and the change type, never a name, an address or a title.
 */
import type {
  IntegrationClient,
  IntegrationWebhookSubscribeContext,
  IntegrationWebhookSubscription,
} from '@rocketflare/kit-sdk/integrations'
import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import { z } from 'zod'
import { GRAPH_ORIGIN } from './graph'

/** The resources subscribed, by the name a stored subscription id carries. */
export const GRAPH_SUBSCRIBED = { users: 'users', groups: 'groups' } as const
type Subscribed = keyof typeof GRAPH_SUBSCRIBED

/** Microsoft's maximum for user, group and other directory resources is 41 760 minutes. */
export const DIRECTORY_SUBSCRIPTION_MINUTES = 40_000

export const m365Events = {
  user_changed: z
    .object({ userId: z.string().min(1).max(100), changeType: z.string().min(1).max(40) })
    .strict(),
  group_changed: z
    .object({ groupId: z.string().min(1).max(100), changeType: z.string().min(1).max(40) })
    .strict(),
}

// ---- the notification batch ------------------------------------------------------------------

interface Notification {
  subscriptionId?: string
  subscriptionExpirationDateTime?: string
  changeType?: string
  resource?: string
  resourceData?: { id?: string }
  clientState?: string
  tenantId?: string
}

function notifications(raw: unknown): Notification[] | null {
  const value = (raw as { value?: unknown } | null)?.value
  if (!Array.isArray(value) || value.length === 0) return null
  return value.every(v => typeof v === 'object' && v !== null) ? (value as Notification[]) : null
}

/** Equal without leaking where they differ. */
function same(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** The batch is ours only if EVERY item carries a `clientState` the endpoint's secrets include. */
export function verifyNotifications(rawBody: string, secrets: readonly string[]) {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return { ok: false as const, reason: 'not JSON' }
  }
  const items = notifications(parsed)
  if (!items) return { ok: false as const, reason: 'no notifications' }
  for (const item of items) {
    const state = item.clientState
    if (typeof state !== 'string' || !secrets.some(s => same(s, state))) {
      return { ok: false as const, reason: 'clientState mismatch' }
    }
  }
  return { ok: true as const }
}

/** A 53-bit string hash (cyrb53): not a security boundary, only a short stable name for a batch. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/**
 * Graph gives a notification batch no id, and the same change to the same object is word for word
 * the same item each time. A retry of one delivery is the same body; a LATER change to the same
 * user is an identical body too, and must not be taken for the retry. So the id is a hash of every
 * item's `subscriptionId`, `changeType`, `resource` and `subscriptionExpirationDateTime`, sorted
 * (item order is not promised), plus the minute it arrived in. A retry within the minute is dropped
 * by the kit; one that crosses a minute boundary is processed again, which is harmless: a sync is
 * idempotent. What cannot be harmless is losing the second of two real changes, so the bucket errs
 * towards processing twice.
 */
export function graphDeliveryId(payload: unknown, now: number = Date.now()): string | null {
  const items = notifications(payload)
  if (!items) return null
  const parts = items
    .map(i =>
      [i.subscriptionId, i.changeType, i.resource, i.subscriptionExpirationDateTime ?? i.tenantId]
        .map(v => String(v ?? '').toLowerCase())
        .join('|')
    )
    .sort()
  return `graph:${Math.floor(now / 60_000)}:${hash53(parts.join('\n'))}`
}

/** Notifications → events: one per changed user or group, ids only. */
export function notificationEvents(payload: unknown) {
  const events = new Map<
    string,
    | { name: 'user_changed'; payload: { userId: string; changeType: string } }
    | { name: 'group_changed'; payload: { groupId: string; changeType: string } }
  >()
  for (const item of notifications(payload) ?? []) {
    const [collection, last] = String(item.resource ?? '')
      .split('/')
      .filter(Boolean)
    const id = item.resourceData?.id ?? last
    const changeType = item.changeType
    if (!id || !changeType) continue
    const kind = collection?.toLowerCase()
    if (kind === GRAPH_SUBSCRIBED.users) {
      events.set(`u:${id}:${changeType}`, {
        name: 'user_changed',
        payload: { userId: id, changeType },
      })
    } else if (kind === GRAPH_SUBSCRIBED.groups) {
      events.set(`g:${id}:${changeType}`, {
        name: 'group_changed',
        payload: { groupId: id, changeType },
      })
    }
  }
  return [...events.values()]
}

// ---- the subscriptions ----------------------------------------------------------------------

const encodeIds = (ids: Record<Subscribed, string>) =>
  Object.entries(ids)
    .map(([resource, id]) => `${resource}:${id}`)
    .join(',')

function decodeIds(stored: string): Partial<Record<Subscribed, string>> {
  const ids: Partial<Record<Subscribed, string>> = {}
  for (const part of stored.split(',')) {
    const [resource, id] = part.split(':')
    if (id && (resource === 'users' || resource === 'groups')) ids[resource] = id
  }
  return ids
}

const expiry = () => new Date(Date.now() + DIRECTORY_SUBSCRIPTION_MINUTES * 60_000)

async function graph(client: IntegrationClient, path: string, init: RequestInit = {}) {
  return client.fetch(`${GRAPH_ORIGIN}/v1.0${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...init.headers },
  })
}

function refused(what: string, res: Response): never {
  throw new IntegrationError('request_failed', `Microsoft refused to ${what} (${res.status})`, {
    status: res.status,
  })
}

async function create(
  ctx: Pick<IntegrationWebhookSubscribeContext, 'client' | 'url' | 'secret'>,
  resource: Subscribed,
  expiresAt: Date
): Promise<string> {
  const res = await graph(ctx.client, '/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      changeType: 'updated,deleted',
      notificationUrl: ctx.url,
      resource,
      expirationDateTime: expiresAt.toISOString(),
      clientState: ctx.secret,
    }),
  })
  if (!res.ok) refused(`subscribe to ${resource}`, res)
  const body = (await res.json()) as { id?: string }
  if (!body.id)
    throw new IntegrationError('request_failed', 'Microsoft returned no subscription id')
  return body.id
}

async function remove(client: IntegrationClient, id: string): Promise<void> {
  const res = await graph(client, `/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' })
  // Gone already is the goal.
  if (!res.ok && res.status !== 404) refused('end a subscription', res)
}

/** Both collections or neither: the one made is ended again if the other is refused. */
export async function subscribe(
  ctx: IntegrationWebhookSubscribeContext
): Promise<IntegrationWebhookSubscription> {
  const expiresAt = expiry()
  const users = await create(ctx, 'users', expiresAt)
  try {
    const groups = await create(ctx, 'groups', expiresAt)
    return { subscriptionId: encodeIds({ users, groups }), expiresAt }
  } catch (err) {
    await remove(ctx.client, users).catch(() => {})
    throw err
  }
}

/**
 * Extend both subscriptions. A PATCH can change only the expiry, not `clientState`, so each is first
 * read back: when it no longer carries the endpoint's secret (rotated since), or Graph has dropped
 * it, it is created afresh with the current secret and the old one ended.
 */
export async function renew(
  ctx: IntegrationWebhookSubscribeContext & { readonly subscriptionId: string }
): Promise<IntegrationWebhookSubscription> {
  const expiresAt = expiry()
  const stored = decodeIds(ctx.subscriptionId)
  const next: Record<string, string> = {}
  for (const resource of ['users', 'groups'] as const) {
    const id = stored[resource]
    let current: { clientState?: string } | null = null
    if (id) {
      const read = await graph(ctx.client, `/subscriptions/${encodeURIComponent(id)}`)
      if (read.ok) current = (await read.json()) as { clientState?: string }
      else if (read.status !== 404) refused(`read the ${resource} subscription`, read)
    }
    if (id && current && current.clientState === ctx.secret) {
      const res = await graph(ctx.client, `/subscriptions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ expirationDateTime: expiresAt.toISOString() }),
      })
      if (res.ok) {
        next[resource] = id
        continue
      }
      if (res.status !== 404) refused(`renew the ${resource} subscription`, res)
    }
    next[resource] = await create(ctx, resource, expiresAt)
    if (id && current) await remove(ctx.client, id).catch(() => {})
  }
  return {
    subscriptionId: encodeIds(next as Record<Subscribed, string>),
    expiresAt,
  }
}

export async function unsubscribe(ctx: {
  readonly client: IntegrationClient
  readonly subscriptionId: string
}): Promise<void> {
  for (const id of Object.values(decodeIds(ctx.subscriptionId))) {
    await remove(ctx.client, id).catch(() => {})
  }
}
