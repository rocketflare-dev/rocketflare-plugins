/**
 * The sync engine: advance ONE cursor by up to `MAX_PAGES_PER_JOB` pages, for any provider.
 *
 * The shape of one run:
 *
 *   load cursor + kit connection + installation (tenant from the payload) → skip unless it may sync
 *   → CLAIM the cursor (one conditional UPDATE; a second job for it acks and leaves)
 *   → start a FULL pass if there is no cursor, or the provider says the chain is too old
 *   → page: provider turns cursor → items; `apply*` upserts them; the cursor is saved after EVERY
 *     page, so a job that dies resumes where it stopped rather than starting over
 *   → `final` ends the pass: store the delta token, sweep what a full pass did not see
 *   → release the claim; more pages than one job may take → enqueue the continuation.
 *
 * Failure mapping — each outcome is a DIFFERENT instruction to the queue:
 *
 * - `CursorExpiredError` → reset for a full pass and continue now (not a failure).
 * - `RetryLaterError`    → release, re-enqueue after `Retry-After`, ack (throttling is normal).
 * - `ConnectorAuthError` → recorded on the cursor, ack (retrying cannot fix a revoked consent or a
 *   connection that needs reconnecting; the kit has already flagged it for an admin).
 * - anything else        → record on the cursor, release, THROW so the queue retries with backoff.
 */

import { IntegrationError, NotConnectedError } from '@rocketflare/kit-sdk/integrations'
import type { JobCtx, JobInput } from '@rocketflare/kit-sdk/jobs'
import type { Database, PluginLogger } from '@rocketflare/kit-sdk/types'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { CONNECTORS_SYNC_JOB } from '../contracts/index'
import {
  ConnectorAuthError,
  type ConnectorProvider,
  CursorExpiredError,
  connectorProvider,
  RetryLaterError,
  type SourceCtx,
  type SubjectView,
  type SyncPage,
} from '../providers'
import {
  CONNECTORS_ORGANISATION_SUBJECT,
  type ConnectorsSyncCursorRow,
  connectorsDirectoryUsers,
  connectorsSyncCursors,
} from '../schema'
import { applyEvents, applyGroups, applyUsers, sweepEvents, sweepGroups, sweepUsers } from './apply'
import { type LoadedConnection, loadConnection, SYNCABLE_STATES, toConnectionView } from './kit'
import { reconcileConnection } from './reconcile'

/** Pages one job may take before it hands over to a continuation (keeps a message well inside limits). */
export const MAX_PAGES_PER_JOB = 10
/** How long a claim holds. Longer than any one job; short enough that a crash self-heals. */
export const CLAIM_MS = 10 * 60_000
/** A throttled job never waits less than this, whatever `Retry-After` said. */
const MIN_RETRY_SECONDS = 5
/** …nor more than a Queue delay allows. */
const MAX_RETRY_SECONDS = 12 * 60 * 60

export interface SyncDeps {
  now?: () => Date
}

export type SyncOutcome =
  | { kind: 'skipped'; reason: string }
  | { kind: 'done'; items: number; pages: number }
  | { kind: 'continued'; items: number; pages: number }
  | { kind: 'reset' }
  | { kind: 'throttled'; retryAfterSeconds: number }
  | { kind: 'auth_failed'; message: string }

interface Loaded {
  cursor: ConnectorsSyncCursorRow
  loaded: LoadedConnection
  provider: ConnectorProvider
}

async function load(
  ctx: Pick<JobCtx, 'db' | 'units'>,
  tenantId: string,
  cursorId: string
): Promise<Loaded | string> {
  const { db } = ctx
  const [cursor] = await db
    .select()
    .from(connectorsSyncCursors)
    .where(
      and(eq(connectorsSyncCursors.id, cursorId), eq(connectorsSyncCursors.tenantId, tenantId))
    )
    .limit(1)
  if (!cursor?.integrationConnectionId) {
    return 'cursor not found (disconnected since the job was enqueued)'
  }
  const loaded = await loadConnection(db, tenantId, cursor.integrationConnectionId)
  if (!loaded) return 'connection not found (removed since the job was enqueued)'
  const state = loaded.connection.state
  if (!(SYNCABLE_STATES as readonly string[]).includes(state)) return `connection is ${state}`
  const provider = connectorProvider(ctx, loaded.connection.integrationId)
  if (!provider) return `no installed plugin provides "${loaded.connection.integrationId}"`
  return { cursor, loaded, provider }
}

/** One conditional UPDATE: the claim is ours, or somebody else's and we leave. */
async function claim(
  db: Database,
  cursor: ConnectorsSyncCursorRow,
  now: Date
): Promise<string | null> {
  const token = crypto.randomUUID()
  const [row] = await db
    .update(connectorsSyncCursors)
    .set({ claimedUntil: new Date(now.getTime() + CLAIM_MS), claimToken: token })
    .where(
      and(
        eq(connectorsSyncCursors.id, cursor.id),
        eq(connectorsSyncCursors.tenantId, cursor.tenantId),
        or(isNull(connectorsSyncCursors.claimedUntil), lt(connectorsSyncCursors.claimedUntil, now))
      )
    )
    .returning({ id: connectorsSyncCursors.id })
  return row ? token : null
}

async function saveCursor(
  db: Database,
  cursor: ConnectorsSyncCursorRow,
  token: string,
  patch: Partial<typeof connectorsSyncCursors.$inferInsert>
): Promise<void> {
  await db
    .update(connectorsSyncCursors)
    .set(patch)
    .where(
      and(
        eq(connectorsSyncCursors.id, cursor.id),
        eq(connectorsSyncCursors.tenantId, cursor.tenantId),
        eq(connectorsSyncCursors.claimToken, token)
      )
    )
}

const release = { claimedUntil: null, claimToken: null } as const

/** Who a mailbox cursor reads, from its directory row. */
async function subjectOf(
  db: Database,
  cursor: ConnectorsSyncCursorRow
): Promise<(SubjectView & { ownerUserId: string | null; directoryUserId: string }) | null> {
  if (cursor.subject === CONNECTORS_ORGANISATION_SUBJECT || !cursor.directoryUserId) return null
  const [person] = await db
    .select({
      externalId: connectorsDirectoryUsers.externalId,
      email: connectorsDirectoryUsers.email,
      ownerUserId: connectorsDirectoryUsers.matchedUserId,
    })
    .from(connectorsDirectoryUsers)
    .where(
      and(
        eq(connectorsDirectoryUsers.id, cursor.directoryUserId),
        eq(connectorsDirectoryUsers.tenantId, cursor.tenantId)
      )
    )
    .limit(1)
  return person ? { ...person, directoryUserId: cursor.directoryUserId } : null
}

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000)
}

/**
 * Advance one cursor. Answers what happened rather than throwing for the expected outcomes — only
 * an UNEXPECTED failure throws, and that throw is the queue's cue to retry.
 */
export async function runSync(
  ctx: Pick<JobCtx, 'db' | 'config' | 'logger' | 'enqueue' | 'units' | 'integrations'>,
  payload: { tenantId: string; cursorId: string },
  deps: SyncDeps = {}
): Promise<SyncOutcome> {
  const { db, logger } = ctx
  const now = deps.now?.() ?? new Date()
  const loaded = await load(ctx, payload.tenantId, payload.cursorId)
  if (typeof loaded === 'string') return { kind: 'skipped', reason: loaded }
  const { provider } = loaded
  const { connection } = loaded.loaded
  let cursor = loaded.cursor

  const token = await claim(db, cursor, now)
  if (!token) return { kind: 'skipped', reason: 'another job holds this cursor' }

  const continuation = (delaySeconds?: number) =>
    ctx.enqueue(
      {
        type: CONNECTORS_SYNC_JOB,
        payload: { tenantId: payload.tenantId, cursorId: payload.cursorId },
      },
      delaySeconds ? { delaySeconds } : undefined
    )

  try {
    const subject = await subjectOf(db, cursor)
    const resource = cursor.resource
    if (resource === 'calendar' && (!provider.calendar || !subject)) {
      await saveCursor(db, cursor, token, release)
      return { kind: 'skipped', reason: 'calendar is not synced for this connection' }
    }

    // A chain that is too old (calendar windows) restarts as a full pass with a fresh window.
    const maxChainDays = resource === 'calendar' ? provider.calendar?.maxChainDays : undefined
    const chainExpired =
      maxChainDays !== undefined &&
      cursor.fullSyncAt !== null &&
      cursor.fullSyncAt < daysAgo(now, maxChainDays)
    if (chainExpired || (cursor.cursor === null && !cursor.inProgress)) {
      const patch = {
        cursor: null,
        inProgress: true,
        fullPass: true,
        generation: cursor.generation + 1,
        fullSyncAt: now,
      }
      await saveCursor(db, cursor, token, patch)
      cursor = { ...cursor, ...patch }
    }

    // The kit's client: host-pinned, the credential attached and refreshed, throttling honoured.
    // Who acts is the job's own (the organisation's connection, never a person's).
    const client = await ctx.integrations.client({
      tenantId: connection.tenantId,
      integration: provider.id,
      connectionId: connection.id,
    })
    const sourceCtx: SourceCtx = { connection: toConnectionView(loaded.loaded), client, logger }
    const window = {
      start: daysAgo(cursor.fullSyncAt ?? now, provider.calendar?.windowDays.past ?? 0),
      end: daysAgo(cursor.fullSyncAt ?? now, -(provider.calendar?.windowDays.future ?? 0)),
    }
    const scope = {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      generation: cursor.generation,
    }

    let items = 0
    for (let pages = 1; pages <= MAX_PAGES_PER_JOB; pages++) {
      let page: SyncPage<unknown>
      if (resource === 'users') {
        const p = await provider.directory.users(sourceCtx, cursor.cursor)
        items += await applyUsers(db, scope, p)
        page = p
      } else if (resource === 'groups') {
        const p = await provider.directory.groups(sourceCtx, cursor.cursor)
        items += await applyGroups(db, scope, p)
        page = p
      } else if (resource === 'calendar' && provider.calendar && subject) {
        const p = await provider.calendar.events({ ...sourceCtx, subject, window }, cursor.cursor)
        items += await applyEvents(
          db,
          {
            tenantId: connection.tenantId,
            connectionId: connection.id,
            subject: subject.externalId,
            directoryUserId: subject.directoryUserId,
            ownerUserId: subject.ownerUserId,
            generation: cursor.generation,
          },
          p
        )
        page = p
      } else {
        await saveCursor(db, cursor, token, release)
        return { kind: 'skipped', reason: `unknown resource "${resource}"` }
      }

      if (page.final !== null || page.next === null) {
        // The pass is over. Only a FULL pass may sweep: an incremental one saw only changes.
        if (cursor.fullPass) {
          if (resource === 'users') await sweepUsers(db, scope)
          if (resource === 'groups') await sweepGroups(db, scope)
          if (resource === 'calendar') {
            await sweepEvents(db, { ...scope, subject: cursor.subject })
          }
        }
        await saveCursor(db, cursor, token, {
          cursor: page.final,
          inProgress: false,
          fullPass: false,
          lastSyncedAt: now,
          itemsSynced: cursor.itemsSynced + items,
          lastError: null,
          lastErrorAt: null,
          ...release,
        })
        if (resource === 'users') {
          const { newCursorIds } = await reconcileConnection(
            db,
            connection.tenantId,
            connection.id,
            provider
          )
          await enqueueCursors(ctx, connection.tenantId, newCursorIds)
        }
        return { kind: 'done', items, pages }
      }
      await saveCursor(db, cursor, token, {
        cursor: page.next,
        inProgress: true,
        itemsSynced: cursor.itemsSynced + items,
      })
      cursor = { ...cursor, cursor: page.next, inProgress: true }
    }
    await saveCursor(db, cursor, token, { ...release, itemsSynced: cursor.itemsSynced + items })
    await continuation()
    return { kind: 'continued', items, pages: MAX_PAGES_PER_JOB }
  } catch (err) {
    return handleFailure(db, logger, cursor, token, err, continuation)
  }
}

async function handleFailure(
  db: Database,
  logger: PluginLogger,
  cursor: ConnectorsSyncCursorRow,
  token: string,
  err: unknown,
  continuation: (delaySeconds?: number) => Promise<unknown>
): Promise<SyncOutcome> {
  if (err instanceof CursorExpiredError) {
    await saveCursor(db, cursor, token, { cursor: null, inProgress: false, ...release })
    await continuation()
    return { kind: 'reset' }
  }
  // The kit's client says what it cannot fix: a credential that needs the person, a throttle.
  if (err instanceof IntegrationError && err.code === 'rate_limited') {
    err = new RetryLaterError(err.extra.retryAfterSeconds ?? MIN_RETRY_SECONDS, err.message)
  } else if (
    err instanceof NotConnectedError ||
    (err instanceof IntegrationError &&
      (err.code === 'needs_reconnect' || err.code === 'token_refused'))
  ) {
    err = new ConnectorAuthError(err.message, err.code)
  }
  if (err instanceof RetryLaterError) {
    const retryAfterSeconds = Math.min(
      MAX_RETRY_SECONDS,
      Math.max(MIN_RETRY_SECONDS, Math.ceil(err.retryAfterSeconds))
    )
    await saveCursor(db, cursor, token, release)
    await continuation(retryAfterSeconds)
    return { kind: 'throttled', retryAfterSeconds }
  }
  const message = redact(err instanceof Error ? err.message : String(err))
  if (err instanceof ConnectorAuthError) {
    await saveCursor(db, cursor, token, { lastError: message, lastErrorAt: new Date(), ...release })
    logger.warn(
      { connectionId: cursor.integrationConnectionId, code: err.code },
      'connectors.sync: auth failed'
    )
    return { kind: 'auth_failed', message }
  }
  await saveCursor(db, cursor, token, { lastError: message, lastErrorAt: new Date(), ...release })
  throw err
}

/** A vendor's error text can echo a token or secret back; strip anything that looks like one. */
export function redact(message: string): string {
  return message
    .replace(/(bearer\s+)[\w.~+/=-]+/gi, '$1[redacted]')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted-jwt]')
    .replace(/(client_secret=)[^&\s]+/gi, '$1[redacted]')
    .slice(0, 500)
}

/** Enqueue one sync per cursor id. */
export async function enqueueCursors(
  ctx: Pick<JobCtx, 'enqueue'> & { enqueueMany?: JobCtx['enqueueMany'] },
  tenantId: string,
  cursorIds: readonly string[]
): Promise<void> {
  if (cursorIds.length === 0) return
  const jobs: JobInput[] = cursorIds.map(cursorId => ({
    type: CONNECTORS_SYNC_JOB,
    payload: { tenantId, cursorId },
  }))
  if (ctx.enqueueMany) await ctx.enqueueMany(jobs)
  else for (const job of jobs) await ctx.enqueue(job)
}
