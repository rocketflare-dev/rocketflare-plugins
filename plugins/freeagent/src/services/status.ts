/**
 * What the FreeAgent page, the CLI and the `freeagent_company` tool all show: is this organisation
 * connected, to which company, when did its books last sync and what went wrong.
 */

import type { Database, PluginConfig } from '@rocketflare/kit-sdk/types'
import { and, count, eq } from 'drizzle-orm'
import { type FreeAgentStatus, freeagentEnvironmentSchema } from '../contracts/index'
import {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentBills,
  freeagentBooks,
  freeagentInvoices,
} from '../schema'
import { loadConnection } from './connection'
import { configuredEnvironment } from './env'

export async function loadStatus(
  db: Database,
  config: PluginConfig,
  tenantId: string
): Promise<FreeAgentStatus> {
  const total = async (
    table:
      | typeof freeagentBills
      | typeof freeagentInvoices
      | typeof freeagentBankAccounts
      | typeof freeagentBankTransactions
  ) => {
    const t = table as typeof freeagentBills
    const [row] = await db.select({ n: count() }).from(t).where(eq(t.tenantId, tenantId))
    return row?.n ?? 0
  }
  const [connection, [books], bankAccounts, transactions, invoices, bills, [open]] =
    await Promise.all([
      loadConnection(db, tenantId),
      db.select().from(freeagentBooks).where(eq(freeagentBooks.tenantId, tenantId)).limit(1),
      total(freeagentBankAccounts),
      total(freeagentBankTransactions),
      total(freeagentInvoices),
      total(freeagentBills),
      db
        .select({ n: count() })
        .from(freeagentBankTransactions)
        .where(
          and(
            eq(freeagentBankTransactions.tenantId, tenantId),
            eq(freeagentBankTransactions.isUnexplained, true)
          )
        ),
    ])
  return {
    environment: configuredEnvironment(config),
    connected: connection?.status === 'connected',
    status: connection?.status ?? null,
    connectionEnvironment:
      freeagentEnvironmentSchema.safeParse(connection?.environment).data ?? null,
    companyName: books?.companyName ?? null,
    companyCurrency: books?.companyCurrency ?? null,
    connectedAt: connection?.connectedAt ?? null,
    lastSyncAt: books?.lastSyncAt ?? null,
    lastSyncStartedAt: books?.lastSyncStartedAt ?? null,
    lastError: books?.lastError ?? null,
    lastErrorAt: books?.lastErrorAt ?? null,
    counts: { bankAccounts, transactions, unexplained: open?.n ?? 0, invoices, bills },
  }
}
