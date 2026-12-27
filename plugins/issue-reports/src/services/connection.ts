/**
 * The organisation's own GitHub connection, which the kit holds. Found by the integration's id at
 * run time: this plugin neither imports nor requires the `github` plugin, and without it there is
 * simply no connection to find.
 *
 * **Only ever the organisation's** (`owner_type = 'org'`). Its id is handed to the kit's client,
 * because without one the client would use the requester's own account first.
 */
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, asc, eq } from 'drizzle-orm'
import type { IssueReportsConnectionStatus } from '../contracts/index'

export const GITHUB_INTEGRATION = 'github'

export interface OrganisationConnection {
  id: string
  /** The GitHub account's name, as the kit labels the connection. */
  account: string
  status: IssueReportsConnectionStatus
}

export async function loadOrganisationConnection(
  db: Database,
  tenantId: string
): Promise<OrganisationConnection | null> {
  const rows = await db
    .select({
      id: integrationConnections.id,
      account: integrationConnections.label,
      state: integrationConnections.state,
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
        eq(integrationConnections.integrationId, GITHUB_INTEGRATION),
        eq(integrationConnections.ownerType, 'org')
      )
    )
    .orderBy(asc(integrationConnections.createdAt), asc(integrationConnections.id))
  const connections = rows.map(({ state, enabled, ...row }) => ({
    ...row,
    status:
      state === 'needs_reconnect' || state === 'disconnected'
        ? state
        : enabled
          ? ('connected' as const)
          : ('turned_off' as const),
  }))
  return connections.find(c => c.status === 'connected') ?? connections[0] ?? null
}

const WHERE = 'Settings → Integrations → GitHub'

/** Why the organisation's GitHub account cannot be used, and who puts it right. Null: it can. */
export function connectionProblem(connection: OrganisationConnection | null): string | null {
  switch (connection?.status) {
    case 'connected':
      return null
    case 'needs_reconnect':
      return `Your organisation’s GitHub account has to be connected again. An admin does that in ${WHERE}.`
    case 'turned_off':
      return `GitHub is turned off for your organisation. An admin turns it on in ${WHERE}.`
    default:
      return `Your organisation’s GitHub account is not connected. An admin connects it in ${WHERE}.`
  }
}
