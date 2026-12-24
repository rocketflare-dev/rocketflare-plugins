/**
 * The kit's side of a connection, as the sync reads it (`kit:integrations`): the connection row, its
 * installation and what its credentials carry. The kit owns these tables and every write to them;
 * this plugin only READS them, by tenant and id, through the SDK's `schema-symbols`, and writes its own tables
 * (cursors, the synced rows) keyed by the connection.
 *
 * Whether a connection may sync is the kit's `state`: `disconnected` and `needs_reconnect` do not
 * (the client would refuse the call), the others do.
 */
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import type { Database, PluginContext } from '@rocketflare/kit-sdk/types'
import { and, eq, inArray } from 'drizzle-orm'
import type { ConnectionView } from '../providers'
import { connectorProviders } from '../providers'

export type KitConnectionRow = typeof integrationConnections.$inferSelect
export type KitInstallationRow = typeof integrationInstallations.$inferSelect

/** A connection the sync may use. */
export const SYNCABLE_STATES = ['healthy', 'degraded', 'error'] as const

export interface LoadedConnection {
  connection: KitConnectionRow
  installation: KitInstallationRow
}

/** One connection of this organisation with its installation, or undefined. */
export async function loadConnection(
  db: Database,
  tenantId: string,
  connectionId: string
): Promise<LoadedConnection | undefined> {
  const [row] = await db
    .select({ connection: integrationConnections, installation: integrationInstallations })
    .from(integrationConnections)
    .innerJoin(
      integrationInstallations,
      eq(integrationInstallations.id, integrationConnections.installationId)
    )
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.id, connectionId),
        eq(integrationInstallations.tenantId, tenantId)
      )
    )
    .limit(1)
  return row
}

/**
 * The organisation's connections to the providers that are installed here, oldest first. A
 * disconnected one stays in the list (its data stays until it is removed), so the status view can
 * say so; `onlySyncable` is what the cron wants.
 */
export async function listConnections(
  ctx: Pick<PluginContext, 'db' | 'units'>,
  tenantId: string,
  options: { onlySyncable?: boolean } = {}
): Promise<LoadedConnection[]> {
  const ids = [...connectorProviders(ctx).keys()]
  if (ids.length === 0) return []
  return ctx.db
    .select({ connection: integrationConnections, installation: integrationInstallations })
    .from(integrationConnections)
    .innerJoin(
      integrationInstallations,
      eq(integrationInstallations.id, integrationConnections.installationId)
    )
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationConnections.ownerType, 'org'),
        inArray(integrationConnections.integrationId, ids),
        options.onlySyncable
          ? inArray(integrationConnections.state, [...SYNCABLE_STATES])
          : undefined
      )
    )
    .orderBy(integrationConnections.createdAt, integrationConnections.id)
}

/** What a provider may see of a connection: no secrets, no row internals. */
export function toConnectionView({ connection, installation }: LoadedConnection): ConnectionView {
  return {
    id: connection.id,
    tenantId: connection.tenantId,
    externalTenantId: installation.externalTenantId,
    settings: installation.settings,
  }
}
