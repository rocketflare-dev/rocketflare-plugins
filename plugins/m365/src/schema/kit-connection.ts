/**
 * The kit's `integration_connections`, as a foreign-key TARGET only: the two columns a composite
 * foreign key `(tenant_id, integration_connection_id)` needs, so drizzle-kit writes the constraint
 * the kit's design asks of a plugin's own tables (`ON DELETE CASCADE`: removing a connection
 * removes what was synced through it).
 *
 * **Not exported from `./index.ts`, so it is never part of this plugin's schema**: the kit owns the
 * table and its migration, and a second definition of it in the barrel would be a second
 * `CREATE TABLE`. The symbol comes from the SDK's `schema-symbols`, which offers the connection
 * table as a foreign-key target (never the credentials).
 */
import { integrationConnections as kitIntegrationConnections } from '@rocketflare/kit-sdk/schema-symbols'
import { foreignKey, type PgColumn } from 'drizzle-orm/pg-core'

/** The composite foreign key every synced table has to the kit's connection, cascading. */
export function connectionFk(
  name: string,
  table: { tenantId: PgColumn; integrationConnectionId: PgColumn }
) {
  return foreignKey({
    name,
    columns: [table.tenantId, table.integrationConnectionId],
    foreignColumns: [kitIntegrationConnections.tenantId, kitIntegrationConnections.id],
  }).onDelete('cascade')
}
