/**
 * The organisation's FreeAgent connection, which the kit holds (`kit:integrations`): read it, and
 * build a client for it. Connecting, the sealed tokens, their refresh, health and removal are the
 * kit's; nothing here writes its tables or sees a token.
 *
 * `freeagentClientFor` is the front door every write and the sync use, and the one exported to
 * other plugins (behind the kill switch, `../gated.ts`): it answers a client for THIS organisation's
 * connection, or throws a `FreeAgentError` saying why it cannot (`not_connected`,
 * `needs_reconnect`). Every query here names the tenant.
 */

import { type IntegrationClient, IntegrationError } from '@rocketflare/kit-sdk/integrations'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, eq } from 'drizzle-orm'
import { FREEAGENT_ID, type FreeAgentConnectionStatus } from '../contracts/index'
import {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentBills,
  freeagentCategories,
  freeagentContacts,
  freeagentExplanations,
  freeagentInvoices,
  freeagentSyncState,
} from '../schema'
import { FreeAgentClient } from './client'
import type { FreeAgentDeps } from './env'
import { asFreeAgentError, FreeAgentError } from './errors'

/**
 * What every service here needs from whichever context called it. `integrations` is the context's own
 * (`JobCtx`, `CronCtx`, `ToolCtx`, `EventCtx`, …): it decides who the call runs as, and a context
 * bound to one organisation can only ever reach that organisation's connection.
 */
export interface FreeAgentCtx {
  db: Database
  integrations: {
    client(target: {
      integration: string
      tenantId: string
      connectionId?: string
    }): Promise<IntegrationClient>
  }
}

/** The kit's connection, as this plugin reads it. */
export interface FreeAgentConnection {
  id: string
  status: FreeAgentConnectionStatus
  environment: string | null
  connectedAt: Date
}

/** An organisation has at most one: FreeAgent is connected by the organisation, never by a person. */
export async function loadConnection(
  db: Database,
  tenantId: string
): Promise<FreeAgentConnection | undefined> {
  const [row] = await db
    .select({
      id: integrationConnections.id,
      state: integrationConnections.state,
      environment: integrationConnections.environment,
      connectedAt: integrationConnections.createdAt,
      enabled: integrationInstallations.enabled,
    })
    .from(integrationConnections)
    .innerJoin(
      integrationInstallations,
      and(
        eq(integrationInstallations.id, integrationConnections.installationId),
        eq(integrationInstallations.tenantId, integrationConnections.tenantId)
      )
    )
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.integrationId, FREEAGENT_ID),
        eq(integrationConnections.ownerType, 'org')
      )
    )
    .limit(1)
  if (!row) return undefined
  const { state, enabled, ...connection } = row
  const status =
    state === 'needs_reconnect' || state === 'disconnected'
      ? state
      : enabled
        ? 'connected'
        : 'turned_off'
  return { ...connection, status }
}

/**
 * A FreeAgent client for one organisation — the exported entry point for other plugins.
 * Throws `FreeAgentError` (`not_connected` | `needs_reconnect`).
 */
export async function freeagentClientFor(
  ctx: FreeAgentCtx,
  tenantId: string,
  deps?: FreeAgentDeps
): Promise<FreeAgentClient> {
  const connection = await loadConnection(ctx.db, tenantId)
  if (connection?.status === 'needs_reconnect') {
    throw new FreeAgentError('needs_reconnect', 'Reconnect FreeAgent in Settings → Integrations')
  }
  if (connection?.status !== 'connected') {
    throw new FreeAgentError('not_connected', 'This organisation has not connected FreeAgent')
  }
  try {
    // Naming the connection is what refuses a context of another organisation: it has no such one.
    const client = await ctx.integrations.client({
      integration: FREEAGENT_ID,
      tenantId,
      connectionId: connection.id,
    })
    return new FreeAgentClient(client, deps)
  } catch (err) {
    // Anything else is a fault of ours, not FreeAgent not answering.
    throw err instanceof IntegrationError ? asFreeAgentError(err) : err
  }
}

/** Every mirrored row and cursor of one organisation. */
export async function clearMirror(db: Database, tenantId: string): Promise<void> {
  for (const table of [
    freeagentExplanations,
    freeagentBankTransactions,
    freeagentBankAccounts,
    freeagentCategories,
    freeagentContacts,
    freeagentBills,
    freeagentInvoices,
    freeagentSyncState,
  ]) {
    await db.delete(table).where(eq(table.tenantId, tenantId))
  }
}
