/**
 * What `/api/freeagent` does, so its routes stay thin: each handler calls ONE of these with the
 * request context whole and answers.
 *
 * Each takes `RequestCtx` WHOLE (never a `Pick` of it) and asserts its own action before it touches
 * a row, so a route rewritten in an app cannot drop the check. The order inside is the one the
 * routes always had: the role first, then the connection, then its state, then the body — so a
 * caller who may not sync learns nothing about the connection, and a malformed body is only read
 * once there is something to sync. Every read filters by the session's tenant.
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, count, desc, eq, type SQL } from 'drizzle-orm'
import {
  FREEAGENT_SUBJECT,
  FREEAGENT_SYNC_JOB,
  type FreeAgentInvoice,
  type FreeAgentInvoiceListQuery,
  type FreeAgentTransaction,
  type FreeAgentTransactionListQuery,
  freeagentSyncRequestSchema,
} from '../contracts/index'
import {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentContacts,
  freeagentInvoices,
} from '../schema'
import { loadConnection } from './connection'
import { isOverdue } from './mapping'
import { overdueSql } from './overdue'
import { loadStatus } from './status'

/** Is this organisation connected, and how are its books. */
export async function freeagentStatusAs(ctx: RequestCtx) {
  ctx.guard('read', FREEAGENT_SUBJECT)
  const status = await loadStatus(ctx.db, ctx.config, ctx.tenantId)
  // Without the kit's integrations no call goes out, whatever the connection's own state says.
  if (!status.connected || ctx.hasFeature('integrations')) return status
  return { ...status, connected: false, status: 'turned_off' as const }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * "Sync now": enqueue a sync of this organisation's books. `rawBody` is the request's text: the body
 * is optional (the CLI and the page send none), so it is parsed here, after the connection checks,
 * rather than by the route's `validate()`.
 */
export async function requestSyncAs(
  ctx: RequestCtx,
  rawBody: string
): Promise<{ jobId: string; type: typeof FREEAGENT_SYNC_JOB }> {
  ctx.guard('manage', FREEAGENT_SUBJECT)
  const connection = await loadConnection(ctx.db, ctx.tenantId)
  if (connection?.status === 'needs_reconnect') {
    ctx.conflict('Reconnect to FreeAgent before syncing', 'freeagent_needs_reconnect')
  }
  if (connection?.status !== 'connected') {
    ctx.notFound('FreeAgent is not connected', 'freeagent_not_connected')
  }
  const body = freeagentSyncRequestSchema.safeParse(rawBody.trim() ? safeJson(rawBody) : {})
  if (!body.success) ctx.badRequest('Invalid sync request', 'validation_error', body.error.issues)
  const job = await ctx.enqueue({
    type: FREEAGENT_SYNC_JOB,
    payload: {
      tenantId: ctx.tenantId,
      requestedBy: ctx.userId,
      ...(body.data.full ? { full: true } : {}),
    },
  })
  return { jobId: job.id, type: FREEAGENT_SYNC_JOB }
}

/** A page of the mirrored bank transactions, newest first. */
export async function listTransactionsAs(ctx: RequestCtx, query: FreeAgentTransactionListQuery) {
  ctx.guard('read', FREEAGENT_SUBJECT)
  const { items, total } = await listTransactions(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

/** A page of the mirrored invoices, newest first, each marked overdue or not as of today. */
export async function listInvoicesAs(ctx: RequestCtx, query: FreeAgentInvoiceListQuery) {
  ctx.guard('read', FREEAGENT_SUBJECT)
  const { items, total } = await listInvoices(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

// ---- The queries -------------------------------------------------------------------------------

export async function listTransactions(
  db: Database,
  tenantId: string,
  query: FreeAgentTransactionListQuery
): Promise<{ items: FreeAgentTransaction[]; total: number }> {
  const filters: SQL[] = [eq(freeagentBankTransactions.tenantId, tenantId)]
  if (query.unexplained !== undefined) {
    filters.push(eq(freeagentBankTransactions.isUnexplained, query.unexplained))
  }
  if (query.bankAccountUrl) {
    filters.push(eq(freeagentBankTransactions.bankAccountUrl, query.bankAccountUrl))
  }
  const where = and(...filters)
  const [rows, totals] = await Promise.all([
    db
      .select({ tx: freeagentBankTransactions, accountName: freeagentBankAccounts.name })
      .from(freeagentBankTransactions)
      .leftJoin(
        freeagentBankAccounts,
        and(
          eq(freeagentBankAccounts.tenantId, freeagentBankTransactions.tenantId),
          eq(freeagentBankAccounts.url, freeagentBankTransactions.bankAccountUrl)
        )
      )
      .where(where)
      .orderBy(desc(freeagentBankTransactions.datedOn), desc(freeagentBankTransactions.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(freeagentBankTransactions).where(where),
  ])
  const items = rows.map(
    ({ tx, accountName }): FreeAgentTransaction => ({
      id: tx.id,
      url: tx.url,
      bankAccountUrl: tx.bankAccountUrl,
      bankAccountName: accountName,
      datedOn: tx.datedOn,
      amount: tx.amount,
      unexplainedAmount: tx.unexplainedAmount,
      isUnexplained: tx.isUnexplained,
      description: tx.description,
    })
  )
  return { items, total: totals[0]?.total ?? 0 }
}

export async function listInvoices(
  db: Database,
  tenantId: string,
  query: FreeAgentInvoiceListQuery
): Promise<{ items: FreeAgentInvoice[]; total: number }> {
  const filters: SQL[] = [eq(freeagentInvoices.tenantId, tenantId)]
  if (query.overdue) filters.push(overdueSql(freeagentInvoices))
  const where = and(...filters)
  const [rows, totals] = await Promise.all([
    db
      .select({ inv: freeagentInvoices, contactName: freeagentContacts.displayName })
      .from(freeagentInvoices)
      .leftJoin(
        freeagentContacts,
        and(
          eq(freeagentContacts.tenantId, freeagentInvoices.tenantId),
          eq(freeagentContacts.url, freeagentInvoices.contactUrl)
        )
      )
      .where(where)
      .orderBy(desc(freeagentInvoices.datedOn), desc(freeagentInvoices.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(freeagentInvoices).where(where),
  ])
  const today = new Date().toISOString().slice(0, 10)
  const items = rows.map(
    ({ inv, contactName }): FreeAgentInvoice => ({
      id: inv.id,
      url: inv.url,
      reference: inv.reference,
      contactName,
      status: inv.status,
      datedOn: inv.datedOn,
      dueOn: inv.dueOn,
      currency: inv.currency,
      totalValue: inv.totalValue,
      paidValue: inv.paidValue,
      dueValue: inv.dueValue,
      overdue: isOverdue(inv, today),
    })
  )
  return { items, total: totals[0]?.total ?? 0 }
}
