/**
 * What `/api/connectors` does, so its routes stay thin: each handler validates, calls ONE of these
 * with the request context whole and the RAW path id, and answers.
 *
 * Each takes `RequestCtx` WHOLE (never a `Pick` of it) and asserts its own action before it touches
 * a row, so a route rewritten in an app cannot drop the check. The order inside is the kit's: the
 * role first, then the id's shape, then the row, then its state — a 403 before a 404 never says an
 * installation exists. The body or query was validated by the route's `validate()` before any of
 * this runs, as it always was.
 *
 * The queries they call stay where they were (`./installations.ts`, `./events.ts`, `./sync.ts`):
 * plain `(db, tenantId, …)` functions a job, the cron and these share.
 */

import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { pageWindow } from '@rocketflare/kit-sdk/http'
import { signState } from '@rocketflare/kit-sdk/secrets'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, asc, count, eq } from 'drizzle-orm'
import {
  type CalendarEventListQuery,
  CONNECTOR_SUBJECT,
  CONNECTORS_INSTALLATIONS_ENTITY,
  CONNECTORS_SYNC_JOB,
  type ConnectorProviderInfo,
  type StartInstallationRequest,
  type SyncInstallationRequest,
} from '../contracts/index'
import { connectorProvider, connectorProviders, providerResources } from '../providers'
import { connectorsDirectoryUsers } from '../schema'
import { CONSENT_STATE_PURPOSE, CONSENT_STATE_TTL_SECONDS, consentRedirectUri } from './consent'
import { listEvents } from './events'
import {
  credentialsFor,
  deleteInstallation,
  listInstallations,
  loadInstallation,
  reactivateInstallation,
  upsertPendingInstallation,
} from './installations'
import { installationCursorIds } from './sync'

/** The directory list's query, as `directoryUserListQuerySchema` parses it. */
export interface DirectoryUserListQuery {
  installationId: string
  page: number
  pageSize: number
}

/**
 * What the installed provider plugins offer. Each audience is sent only what it can act on: the
 * operator's steps need the deployment's secrets, so they go to a global admin and nobody else.
 * Whether the app is configured is a boolean, never the credential.
 */
export function listConnectorProvidersAs(ctx: RequestCtx) {
  ctx.guard('read', CONNECTOR_SUBJECT)
  const isOperator = ctx.isGlobalAdmin
  const items: ConnectorProviderInfo[] = [...connectorProviders(ctx).values()].map(p => ({
    id: p.id,
    label: p.label,
    description: p.description,
    operatorConfigured: p.operatorCredentials(ctx.config) !== null,
    supportsByo: p.supportsByo,
    resources: providerResources(p),
    adminSteps: [...p.adminSteps],
    operatorSteps: isOperator ? [...p.operatorSteps] : [],
    permissions: [...p.permissions],
    docsUrl: p.docsUrl,
    redirectUri: consentRedirectUri(ctx.config.APP_URL, p.id),
  }))
  return { items, viewer: { isOperator } }
}

/** The organisation's installations: status, counts, cursor progress. */
export async function listInstallationsAs(ctx: RequestCtx) {
  ctx.guard('read', CONNECTOR_SUBJECT)
  return { items: await listInstallations(ctx.db, ctx.tenantId) }
}

/**
 * Start the admin-consent round trip: the pending installation the signed state points at, and the
 * provider's consent URL. Records who started it (what was chosen, never a credential).
 */
export async function startInstallationAs(ctx: RequestCtx, body: StartInstallationRequest) {
  ctx.guard('manage', CONNECTOR_SUBJECT)
  const provider = connectorProvider(ctx, body.provider)
  if (!provider) ctx.notFound(`No installed plugin provides "${body.provider}"`, 'provider_unknown')
  if (body.appMode === 'byo' && !provider.supportsByo) {
    ctx.badRequest(`${provider.label} does not support bring-your-own apps`, 'byo_unsupported')
  }
  if (body.appMode === 'operator' && !provider.operatorCredentials(ctx.config)) {
    ctx.unavailable(
      `The ${provider.label} app is not configured on this deployment — ask the operator, or connect your own app`,
      'connector_not_configured'
    )
  }
  const row = await upsertPendingInstallation(ctx.db, ctx.config, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    provider: provider.id,
    appMode: body.appMode,
    clientId: body.clientId,
    clientSecret: body.clientSecret,
  })
  const credentials = await credentialsFor(ctx.config, provider, row)
  if (!credentials)
    ctx.unavailable('The app credentials could not be read', 'connector_not_configured')
  const state = await signState(
    ctx.config,
    CONSENT_STATE_PURPOSE,
    { tenantId: ctx.tenantId, userId: ctx.userId, provider: provider.id, installationId: row.id },
    { ttlSeconds: CONSENT_STATE_TTL_SECONDS }
  )
  const consentUrl = provider.consentUrl({
    credentials,
    redirectUri: consentRedirectUri(ctx.config.APP_URL, provider.id),
    state,
  })
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'connectors.installation.started',
        subjectType: CONNECTOR_SUBJECT,
        subjectId: row.id,
        // What was chosen, never a credential.
        metadata: { provider: provider.id, appMode: body.appMode },
      },
      ctx.actor
    )
  )
  ctx.nudge(CONNECTORS_INSTALLATIONS_ENTITY)
  return { installationId: row.id, consentUrl }
}

/** Disconnect: delete the installation and, by cascade, every row synced through it. */
export async function disconnectInstallationAs(ctx: RequestCtx, rawId: string): Promise<void> {
  ctx.guard('manage', CONNECTOR_SUBJECT)
  const row = await deleteInstallation(ctx.db, ctx.tenantId, installationId(ctx, rawId))
  if (!row) ctx.notFound('Installation not found')
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'connectors.installation.removed',
        subjectType: CONNECTOR_SUBJECT,
        subjectId: row.id,
        metadata: { provider: row.provider, externalTenantId: row.externalTenantId },
      },
      ctx.actor
    )
  )
  ctx.nudge(CONNECTORS_INSTALLATIONS_ENTITY)
}

/**
 * "Sync now": enqueue the installation's cursors (one resource, or all). It is also the retry for a
 * broken installation: the next token mint proves it either way. Answers how many were queued.
 */
export async function syncInstallationAs(
  ctx: RequestCtx,
  rawId: string,
  body: SyncInstallationRequest
): Promise<{ queued: number }> {
  ctx.guard('manage', CONNECTOR_SUBJECT)
  const row = await loadInstallation(ctx.db, ctx.tenantId, installationId(ctx, rawId))
  if (!row) ctx.notFound('Installation not found')
  if (row.status === 'pending') {
    ctx.conflict('Finish connecting before syncing', 'installation_pending')
  }
  if (row.status === 'error') await reactivateInstallation(ctx.db, ctx.tenantId, row.id)
  const ids = await installationCursorIds(ctx.db, ctx.tenantId, row.id, body.resource)
  if (ids.length > 0) {
    await ctx.enqueueMany(
      ids.map(cursorId => ({
        type: CONNECTORS_SYNC_JOB,
        payload: { tenantId: ctx.tenantId, cursorId },
      }))
    )
  }
  ctx.nudge(CONNECTORS_INSTALLATIONS_ENTITY)
  return { queued: ids.length }
}

/** A page of the synced directory, admins only, by display name then id. */
export async function listDirectoryUsersAs(ctx: RequestCtx, query: DirectoryUserListQuery) {
  ctx.guard('manage', CONNECTOR_SUBJECT)
  const { items, total } = await listDirectoryUsers(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

/**
 * The reader's calendar. Needs no grant: every member reads their OWN events; `manage Connector`
 * may widen to the organisation or name another person (`./events.ts` applies the rule).
 */
export async function listCalendarEventsAs(ctx: RequestCtx, query: CalendarEventListQuery) {
  return listEvents(
    ctx.db,
    {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      mayReadAll: ctx.can('manage', CONNECTOR_SUBJECT),
    },
    query
  )
}

// ---- The query -------------------------------------------------------------------------------

/** One installation's synced people, a page of them, and how many there are in all. */
export async function listDirectoryUsers(
  db: Database,
  tenantId: string,
  query: DirectoryUserListQuery
) {
  const where = and(
    eq(connectorsDirectoryUsers.tenantId, tenantId),
    eq(connectorsDirectoryUsers.installationId, query.installationId)
  )
  const { limit, offset } = pageWindow(query)
  const rows = await db
    .select()
    .from(connectorsDirectoryUsers)
    .where(where)
    .orderBy(asc(connectorsDirectoryUsers.displayName), asc(connectorsDirectoryUsers.id))
    .limit(limit)
    .offset(offset)
  const [total] = await db.select({ n: count() }).from(connectorsDirectoryUsers).where(where)
  return {
    items: rows.map(r => ({
      id: r.id,
      externalId: r.externalId,
      email: r.email,
      displayName: r.displayName,
      jobTitle: r.jobTitle,
      accountEnabled: r.accountEnabled,
      matchedUserId: r.matchedUserId,
      deletedAt: r.deletedAt,
    })),
    total: Number(total?.n ?? 0),
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A raw path id that must be a UUID: anything else is the kit's own 404 for a `:id` (what
 * `ctx.uuid('id')` answers), never a database error — and checked AFTER the role, so a caller who
 * may not manage connectors learns nothing from the shape of an id.
 */
function installationId(ctx: RequestCtx, rawId: string): string {
  if (!UUID_RE.test(rawId)) ctx.notFound('Not found: id')
  return rawId
}
