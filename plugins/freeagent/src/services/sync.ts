/**
 * `freeagent.sync`: one organisation's books → the mirror, incrementally.
 *
 * FreeAgent has no webhooks, so this polls. Order, and why:
 *
 * 1. **Claim** — one conditional UPDATE on the organisation's books (`sync_claimed_until`). A second job for
 *    the same tenant (the cron overlapping "Sync now", a redelivery) sees the claim and acks
 *    without work. The claim expires on its own, so a job that died never wedges the tenant.
 * 2. **Company** — name and currency, so the page stays right after a rename. Another company, or
 *    another environment, than the mirror was read from (an admin reconnected with a different
 *    login) clears the mirror first: two companies' books are never mixed under one organisation.
 * 3. **Bank accounts, categories** — small, and FreeAgent offers no `updated_since` for either,
 *    so both are listed whole and anything no longer listed is removed.
 * 4. **Contacts, then per bank account: transactions and explanations, then bills, invoices** —
 *    incremental by `updated_since`, paged, one cursor each in `freeagent_sync_state`.
 *    Transactions run across EVERY bank account. Each transaction carries its explanation list,
 *    which reconciles deletions (`pruneExplanations`); the explanations endpoint then fills in the
 *    category and tax the embedded copy lacks.
 * 5. **Listeners** — every `freeagent:sync-listeners` contribution, so a receipts matcher can
 *    rematch against what just changed. A listener's throw is logged; it fails nothing.
 *
 * **Cursors.** A cursor is the moment its pass STARTED, less a five-minute overlap for clock skew
 * between us and FreeAgent, written only when that resource's pass completed. Upserts are
 * idempotent, so the overlap costs a few re-read rows and never a missed one; a pass that failed
 * half-way leaves its cursor where it was and the next run repeats it.
 *
 * **First sync.** Transactions and explanations start `FIRST_SYNC_LOOKBACK_DAYS` back
 * (`from_date`) rather than at the company's beginning: a matcher wants this year's unexplained
 * lines, and a decade of history would cost the rate limit an afternoon.
 *
 * **Failure.** A `rate_limited` or `upstream` error is rethrown so the queue retries with backoff;
 * `needs_reconnect` and `not_connected` are NOT retried — no retry can fix them, and the kit already
 * shows why in Settings → Integrations.
 */

import type { JobCtx } from '@rocketflare/kit-sdk/jobs'
import { extensions } from '@rocketflare/kit-sdk/units'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import {
  FREEAGENT_BOOKS_ENTITY,
  FREEAGENT_CONNECTION_ENTITY,
  FREEAGENT_EXTENSION_KEYS,
} from '../contracts/index'
import {
  type FreeAgentBooksRow,
  freeagentBankAccounts,
  freeagentBooks,
  freeagentCategories,
  freeagentSyncState,
} from '../schema'
import type { FreeAgentClient, Query } from './client'
import { clearMirror, freeagentClientFor, loadConnection } from './connection'
import type { FreeAgentDeps } from './env'
import { FreeAgentError } from './errors'
import {
  mapBankAccount,
  mapBankTransaction,
  mapBill,
  mapCategories,
  mapCompany,
  mapContact,
  mapExplanation,
  mapInvoice,
} from './mapping'
import {
  deleteMissing,
  MIRROR_TABLES,
  type MirrorOwner,
  pruneExplanations,
  upsertMirror,
} from './mirror'

/** How long one sync may hold the tenant before another may take over. */
export const SYNC_CLAIM_MS = 15 * 60_000
/** Overlap subtracted from a pass's start when it becomes the next `updated_since`. */
export const CURSOR_OVERLAP_MS = 5 * 60_000
export const FIRST_SYNC_LOOKBACK_DAYS = 400

/** What a listener is handed after a successful sync. */
export interface FreeAgentSyncSummary {
  tenantId: string
  startedAt: Date
  finishedAt: Date
  /** Rows upserted per resource family in this pass. */
  counts: Record<string, number>
}

/**
 * A plugin that wants to react to fresh books contributes one of these under
 * `freeagent:sync-listeners` (`extensions: freeagentExtensions({ syncListeners: [l] })`). Called
 * after every successful sync. Keep it quick — enqueue your own job — and idempotent: a sync with
 * nothing new still calls it. A throw is logged; it does not stop the other listeners.
 */
export interface FreeAgentSyncListener {
  id: string
  onSync(summary: FreeAgentSyncSummary, ctx: JobCtx): Promise<void>
}

const listenerSchema = z.object({
  id: z.string().min(1),
  onSync: z.custom<FreeAgentSyncListener['onSync']>(v => typeof v === 'function'),
})

/**
 * Every installed listener, narrowed — a malformed contribution fails loudly, by plugin. Read from
 * the context's own units at call time, so the list is the one this invocation was built with.
 */
export function freeagentSyncListeners(ctx: Pick<JobCtx, 'units'>): FreeAgentSyncListener[] {
  return extensions(ctx, FREEAGENT_EXTENSION_KEYS.syncListeners).map(raw => {
    const parsed = listenerSchema.safeParse(raw)
    if (!parsed.success) {
      throw new Error(
        `freeagent: a contributed sync listener is malformed: ${parsed.error.message}`
      )
    }
    return parsed.data as FreeAgentSyncListener
  })
}

export type SyncOutcome =
  | { status: 'synced'; summary: FreeAgentSyncSummary }
  | { status: 'skipped'; reason: 'not_connected' | 'claimed' }
  | { status: 'needs_reconnect' | 'not_connected'; message: string }

interface SyncOptions {
  deps?: FreeAgentDeps
  listeners?: readonly FreeAgentSyncListener[]
  now?: () => Date
  /**
   * Forget the tenant's cursors once the claim is held, so every resource is read again from its
   * first pass — what re-reads rows an earlier sync never reached.
   */
  full?: boolean
}

/** Take the organisation's sync claim, or answer why not. */
async function claim(
  ctx: JobCtx,
  tenantId: string,
  now: Date
): Promise<FreeAgentBooksRow | 'not_connected' | 'claimed'> {
  const connection = await loadConnection(ctx.db, tenantId)
  if (connection?.status !== 'connected') return 'not_connected'
  const taken = {
    connectionId: connection.id,
    syncClaimedUntil: new Date(now.getTime() + SYNC_CLAIM_MS),
    lastSyncStartedAt: now,
  }
  const [row] = await ctx.db
    .insert(freeagentBooks)
    .values({ tenantId, ...taken })
    .onConflictDoUpdate({
      target: freeagentBooks.tenantId,
      set: taken,
      setWhere: or(
        isNull(freeagentBooks.syncClaimedUntil),
        lt(freeagentBooks.syncClaimedUntil, now)
      ),
    })
    .returning()
  return row ?? 'claimed'
}

async function cursorFor(ctx: JobCtx, tenantId: string, resource: string): Promise<Date | null> {
  const [row] = await ctx.db
    .select({ updatedSince: freeagentSyncState.updatedSince })
    .from(freeagentSyncState)
    .where(
      and(eq(freeagentSyncState.tenantId, tenantId), eq(freeagentSyncState.resource, resource))
    )
    .limit(1)
  return row?.updatedSince ?? null
}

async function saveCursor(
  ctx: JobCtx,
  { tenantId, connectionId }: MirrorOwner,
  resource: string,
  updatedSince: Date,
  items: number,
  now: Date
): Promise<void> {
  const values = { connectionId, updatedSince, lastSyncedAt: now, itemsSynced: items }
  await ctx.db
    .insert(freeagentSyncState)
    .values({ tenantId, resource, ...values })
    .onConflictDoUpdate({
      target: [freeagentSyncState.tenantId, freeagentSyncState.resource],
      set: { ...values, updatedAt: now },
    })
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/**
 * One incremental resource: page through `path` from its cursor, hand each page to `onPage`, and
 * move the cursor only once every page has landed.
 */
async function syncIncremental(
  ctx: JobCtx,
  client: FreeAgentClient,
  owner: MirrorOwner,
  spec: {
    resource: string
    path: string
    key: string
    query?: Query
    /** On the first pass only — bounds history (`from_date`). */
    firstPassQuery?: Query
    onPage: (items: unknown[]) => Promise<number>
  },
  passStartedAt: Date
): Promise<number> {
  const since = await cursorFor(ctx, owner.tenantId, spec.resource)
  const query: Query = {
    ...spec.query,
    ...(since ? { updated_since: since.toISOString() } : spec.firstPassQuery),
  }
  let count = 0
  for await (const page of client.pages(spec.path, spec.key, query)) {
    count += await spec.onPage(page)
  }
  const next = new Date(passStartedAt.getTime() - CURSOR_OVERLAP_MS)
  await saveCursor(ctx, owner, spec.resource, next, count, new Date())
  return count
}

/** Every step after the claim. Throws; `syncTenant` records the outcome. */
async function runSync(
  ctx: JobCtx,
  client: FreeAgentClient,
  books: FreeAgentBooksRow,
  startedAt: Date
): Promise<Record<string, number>> {
  const { tenantId, connectionId } = books
  const owner: MirrorOwner = { tenantId, connectionId }
  const counts: Record<string, number> = {}

  const { companyId, companyName, companyCurrency } = mapCompany(await client.get('/v2/company'))
  const { environment } = client
  // A book that names no company yet (new, or moved from 4.x) is this one's.
  const changed = (was: string | null, is: string | null) =>
    was !== null && is !== null && was !== is
  if (changed(books.companyId, companyId) || changed(books.environment, environment)) {
    await clearMirror(ctx.db, tenantId)
  }
  await ctx.db
    .update(freeagentBooks)
    .set({ companyId, companyName, companyCurrency, environment })
    .where(and(eq(freeagentBooks.tenantId, tenantId), eq(freeagentBooks.id, books.id)))

  // Listed whole: no updated_since on either endpoint.
  const accounts = (await client.all('/v2/bank_accounts', 'bank_accounts')).map(mapBankAccount)
  counts.bankAccounts = await upsertMirror(ctx.db, MIRROR_TABLES.bankAccounts, owner, accounts)
  await deleteMissing(
    ctx.db,
    freeagentBankAccounts,
    tenantId,
    accounts.map(a => a.url)
  )

  const categories = mapCategories(await client.get('/v2/categories'))
  counts.categories = await upsertMirror(ctx.db, MIRROR_TABLES.categories, owner, categories)
  await deleteMissing(
    ctx.db,
    freeagentCategories,
    tenantId,
    categories.map(c => c.url)
  )

  counts.contacts = await syncIncremental(
    ctx,
    client,
    owner,
    {
      resource: 'contacts',
      path: '/v2/contacts',
      key: 'contacts',
      query: { view: 'all' },
      onPage: items => upsertMirror(ctx.db, MIRROR_TABLES.contacts, owner, items.map(mapContact)),
    },
    startedAt
  )

  const firstPass: Query = {
    from_date: isoDate(new Date(startedAt.getTime() - FIRST_SYNC_LOOKBACK_DAYS * 86_400_000)),
  }
  counts.bankTransactions = 0
  counts.explanations = 0
  for (const account of accounts) {
    counts.bankTransactions += await syncIncremental(
      ctx,
      client,
      owner,
      {
        resource: `bank_transactions:${account.url}`,
        path: '/v2/bank_transactions',
        key: 'bank_transactions',
        query: { bank_account: account.url, view: 'all' },
        firstPassQuery: firstPass,
        onPage: async items => {
          const mapped = items.map(mapBankTransaction)
          await upsertMirror(
            ctx.db,
            MIRROR_TABLES.bankTransactions,
            owner,
            mapped.map(m => m.row)
          )
          for (const m of mapped) {
            if (m.explanations === null) continue
            await upsertMirror(ctx.db, MIRROR_TABLES.explanations, owner, m.explanations)
            await pruneExplanations(
              ctx.db,
              tenantId,
              m.row.url,
              m.explanations.map(e => e.url)
            )
          }
          return mapped.length
        },
      },
      startedAt
    )
    counts.explanations += await syncIncremental(
      ctx,
      client,
      owner,
      {
        resource: `bank_transaction_explanations:${account.url}`,
        path: '/v2/bank_transaction_explanations',
        key: 'bank_transaction_explanations',
        query: { bank_account: account.url },
        firstPassQuery: firstPass,
        onPage: items =>
          upsertMirror(ctx.db, MIRROR_TABLES.explanations, owner, items.map(mapExplanation)),
      },
      startedAt
    )
  }

  counts.bills = await syncIncremental(
    ctx,
    client,
    owner,
    {
      resource: 'bills',
      path: '/v2/bills',
      key: 'bills',
      query: { view: 'all' },
      onPage: items => upsertMirror(ctx.db, MIRROR_TABLES.bills, owner, items.map(mapBill)),
    },
    startedAt
  )
  counts.invoices = await syncIncremental(
    ctx,
    client,
    owner,
    {
      resource: 'invoices',
      path: '/v2/invoices',
      key: 'invoices',
      query: { view: 'all' },
      onPage: items => upsertMirror(ctx.db, MIRROR_TABLES.invoices, owner, items.map(mapInvoice)),
    },
    startedAt
  )
  return counts
}

export async function syncTenant(
  ctx: JobCtx,
  tenantId: string,
  opts: SyncOptions = {}
): Promise<SyncOutcome> {
  const now = opts.now ?? (() => new Date())
  const startedAt = now()
  const claimed = await claim(ctx, tenantId, startedAt)
  if (claimed === 'not_connected' || claimed === 'claimed') {
    return { status: 'skipped', reason: claimed }
  }
  const release = (patch: Partial<typeof freeagentBooks.$inferInsert>) =>
    ctx.db
      .update(freeagentBooks)
      .set({ syncClaimedUntil: null, ...patch })
      .where(and(eq(freeagentBooks.tenantId, tenantId), eq(freeagentBooks.id, claimed.id)))

  let counts: Record<string, number>
  try {
    if (opts.full) {
      await ctx.db.delete(freeagentSyncState).where(eq(freeagentSyncState.tenantId, tenantId))
    }
    const client = await freeagentClientFor(ctx, tenantId, opts.deps)
    counts = await runSync(ctx, client, claimed, startedAt)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (
      err instanceof FreeAgentError &&
      (err.code === 'needs_reconnect' || err.code === 'not_connected')
    ) {
      // The kit has already marked the connection; just let go of the claim.
      await release({})
      await ctx.nudge(tenantId, FREEAGENT_CONNECTION_ENTITY)
      ctx.logger.warn(
        { tenantId, code: err.code },
        'freeagent.sync: an admin has to connect FreeAgent'
      )
      return { status: err.code, message }
    }
    await release({ lastError: message.slice(0, 1000), lastErrorAt: now() })
    await ctx.nudge(tenantId, FREEAGENT_CONNECTION_ENTITY)
    ctx.logger.error(
      { tenantId, code: err instanceof FreeAgentError ? err.code : 'internal', err: message },
      'freeagent.sync failed'
    )
    throw err
  }

  const finishedAt = now()
  await release({ lastSyncAt: finishedAt, lastError: null, lastErrorAt: null })
  const summary: FreeAgentSyncSummary = { tenantId, startedAt, finishedAt, counts }
  for (const listener of opts.listeners ?? freeagentSyncListeners(ctx)) {
    try {
      await listener.onSync(summary, ctx)
    } catch (err) {
      ctx.logger.error(
        { tenantId, listener: listener.id, err: err instanceof Error ? err.message : String(err) },
        'freeagent: sync listener failed'
      )
    }
  }
  await ctx.nudge(tenantId, FREEAGENT_CONNECTION_ENTITY)
  await ctx.nudge(tenantId, FREEAGENT_BOOKS_ENTITY)
  return { status: 'synced', summary }
}
