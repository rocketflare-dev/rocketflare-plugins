/**
 * `connectors` — an organisation connects its whole Microsoft 365 or Google Workspace to the app
 * (D34, kit `docs/CONNECTORS.md`). Shared half: the contracts, the sync job and the plugin itself.
 *
 * This is NOT login. The kit's arctic providers sign ONE person in with `openid email profile`;
 * a connection is an ADMIN granting the app access to the organisation's directory and calendars,
 * through an app the deployment's operator registered once (an Entra multi-tenant app, a Google
 * service account with domain-wide delegation). The CONNECTION is the kit's (`kit:integrations`,
 * Settings → Integrations: the consent, the credentials, their refresh, the health). This plugin
 * owns what is synced through it — sync cursors, the synced rows, the routes — and a PROVIDER
 * plugin (`m365`, later `google-workspace`) declares its integration and contributes one
 * `ConnectorProvider` through `extensions`. Installing this plugin alone syncs nothing; that is
 * correct.
 *
 * **Everything it keys carries the plugin's id**: tables `connectors_*`, the job
 * `connectors.sync`, `/api/connectors` and `/api/hooks/connectors`, query-key roots
 * `connectors:…`, the CLI command `rocketflare connectors`, activity `connectors.…`.
 *
 * **This module never imports a composer at runtime** — see the kit's `plugins/CLAUDE.md`.
 */

import { integrationConnectionStateSchema } from '@rocketflare/kit-contracts/integrations'
import type { FeatureDefinition } from '@rocketflare/kit-contracts/plugins/api'
import { paginatedResponse, paginationQuerySchema } from '@rocketflare/kit-contracts/plugins/api'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

/** The plugin's id — and the namespace for every key below. */
export const CONNECTORS_ID = 'connectors'

/**
 * The flag gating the mount, the nav item and the cron (D30). On by default: installing the plugin
 * is the decision to ship it, and the flag is the per-tenant kill switch.
 */
export const CONNECTORS_FLAG = 'connectors'

/** Admin-level roles manage connections; `support` may read their status, never the data. */
export const CONNECTOR_SUBJECT = 'Connector'

/** The one job: advance ONE sync cursor by up to a few pages. */
export const CONNECTORS_SYNC_JOB = 'connectors.sync'

/**
 * The `extensions` key a provider plugin contributes its `ConnectorProvider` under, and the untyped
 * helper that builds the record. A provider imports the TYPED form, `connectorExtensions` from the
 * provider entry (`@rocketflare/plugin-connectors/server`), which is this function narrowed; this
 * one stays for a caller that has only the contracts.
 */
export const CONNECTOR_EXTENSION_KEYS = { providers: `${CONNECTORS_ID}:providers` } as const

export function connectorExtensions(contribution: {
  providers: readonly unknown[]
}): Record<string, readonly unknown[]> {
  return { [CONNECTOR_EXTENSION_KEYS.providers]: contribution.providers }
}

/** Query-key roots, and the `entity.changed` entities the server nudges. */
export const CONNECTORS_CONNECTIONS_ENTITY = 'connectors:connections'
export const CONNECTORS_EVENTS_ENTITY = 'connectors:events'

// ---- Vocabulary ---------------------------------------------------------------------------------

/**
 * What a cursor syncs. `users` and `groups` ride the organisation's own connection; `calendar`
 * rides one connection per mailbox. Stored as text, so a new resource (`mail`, `files`) in a later
 * phase is not a migration.
 */
export const CONNECTOR_RESOURCES = ['users', 'groups', 'calendar'] as const
export const connectorResourceSchema = z.enum(CONNECTOR_RESOURCES)
export type ConnectorResource = z.infer<typeof connectorResourceSchema>

/** Provider ids are plugin-contributed, so the contract is a shape, not an enum. */
export const connectorProviderIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/)
  .max(40)

// ---- Contracts ----------------------------------------------------------------------------------

/** One cursor's progress, as the status view shows it. */
export const syncCursorStatusSchema = z.object({
  resource: connectorResourceSchema,
  /** Cursors of this resource (one per mailbox for `calendar`). */
  count: z.number().int(),
  /** Still paging through a first (or forced) full sync. */
  backfilling: z.number().int(),
  lastSyncedAt: z.coerce.date().nullable(),
  failing: z.number().int(),
  lastError: z.string().nullable(),
})
export type SyncCursorStatus = z.infer<typeof syncCursorStatusSchema>

/**
 * A kit connection, as the sync sees it: the organisation's connection to one provider and what has
 * been synced through it. `state` is the kit's (`healthy`, `degraded`, `error`, `needs_reconnect`,
 * `disconnected`); connecting, reconnecting and removing happen in Settings → Integrations.
 * Credentials never appear.
 */
export const connectorConnectionSchema = z.object({
  /** The kit connection's id. */
  id: z.string().uuid(),
  provider: connectorProviderIdSchema,
  label: z.string(),
  state: integrationConnectionStateSchema,
  /** The Entra tenant id / Google customer id the admin connected. */
  externalTenantId: z.string().nullable(),
  /** What the vendor says it granted, read back from the last token. */
  grantedScopes: z.array(z.string()),
  /** The kit's plain words for the last problem, when there is one. */
  problem: z.string().nullable(),
  counts: z.object({
    users: z.number().int(),
    matchedUsers: z.number().int(),
    groups: z.number().int(),
    mailboxes: z.number().int(),
    events: z.number().int(),
  }),
  cursors: z.array(syncCursorStatusSchema),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type ConnectorConnection = z.infer<typeof connectorConnectionSchema>

export const connectorConnectionListResponseSchema = z.object({
  items: z.array(connectorConnectionSchema),
})

export const syncConnectionRequestSchema = z.object({
  resource: connectorResourceSchema.optional(),
})
export type SyncConnectionRequest = z.infer<typeof syncConnectionRequestSchema>

export const syncConnectionResponseSchema = z.object({ queued: z.number().int() })
export type SyncConnectionResponse = z.infer<typeof syncConnectionResponseSchema>

/** A directory person, as an admin sees the synced list. */
export const directoryUserSchema = z.object({
  id: z.string().uuid(),
  externalId: z.string(),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  jobTitle: z.string().nullable(),
  accountEnabled: z.boolean(),
  matchedUserId: z.string().uuid().nullable(),
  deletedAt: z.coerce.date().nullable(),
})
export type DirectoryUser = z.infer<typeof directoryUserSchema>

export const directoryUserListQuerySchema = paginationQuerySchema.extend({
  /** The kit connection whose synced people to list. */
  connectionId: z.string().uuid(),
})
export const directoryUserListResponseSchema = paginatedResponse(directoryUserSchema)
export type DirectoryUserListResponse = z.infer<typeof directoryUserListResponseSchema>

export const calendarAttendeeSchema = z.object({
  email: z.string().nullable(),
  name: z.string().nullable(),
  response: z.string().nullable(),
})

/** One synced calendar event. Visible to the mailbox's owner and to admins, nobody else. */
export const calendarEventSchema = z.object({
  id: z.string().uuid(),
  provider: connectorProviderIdSchema,
  ownerUserId: z.string().uuid().nullable(),
  title: z.string(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  isAllDay: z.boolean(),
  location: z.string().nullable(),
  organizerEmail: z.string().nullable(),
  organizerName: z.string().nullable(),
  attendees: z.array(calendarAttendeeSchema),
  webLink: z.string().nullable(),
  isCancelled: z.boolean(),
})
export type CalendarEvent = z.infer<typeof calendarEventSchema>

/** The most a window may span, and the most one answer carries. */
export const CALENDAR_WINDOW_MAX_DAYS = 62
export const CALENDAR_EVENTS_MAX = 500

/**
 * `GET /api/connectors/events?from=&to=` — the caller's own events by default. `scope=all` is for
 * `manage Connector` (every synced mailbox in the organisation); `userId` narrows it to one person.
 */
export const calendarEventListQuerySchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    scope: z.enum(['mine', 'all']).default('mine'),
    userId: z.string().uuid().optional(),
  })
  .refine(q => q.to > q.from, { message: '`to` must be after `from`', path: ['to'] })
  .refine(q => q.to.getTime() - q.from.getTime() <= CALENDAR_WINDOW_MAX_DAYS * 86_400_000, {
    message: `The window may span at most ${CALENDAR_WINDOW_MAX_DAYS} days`,
    path: ['to'],
  })
export type CalendarEventListQuery = z.infer<typeof calendarEventListQuerySchema>

export const calendarEventListResponseSchema = z.object({
  items: z.array(calendarEventSchema),
  /** True when the window held more than `CALENDAR_EVENTS_MAX` — narrow it. */
  truncated: z.boolean(),
})
export type CalendarEventListResponse = z.infer<typeof calendarEventListResponseSchema>

/**
 * The job's payload. Ids only — the handler re-reads everything, including the connection. One
 * `cursorId` advances that cursor; one `connectionId` is the first sync `onConnected` starts: it
 * makes the connection's cursors and enqueues one job for each. A `connectionId` with a `resource`
 * is a provider's change notice: advance that connection's cursor for the resource now (for
 * `calendar`, the mailbox named by `mailbox`), not at the next hourly tick. The notice variant
 * comes first so a plain `connectionId` payload is not read as one.
 */
export const connectorsSyncPayloadSchema = z.union([
  z.object({
    tenantId: z.string().uuid(),
    connectionId: z.string().uuid(),
    resource: connectorResourceSchema,
    mailbox: z.string().min(1).max(200).optional(),
  }),
  z.object({ tenantId: z.string().uuid(), cursorId: z.string().uuid() }),
  z.object({ tenantId: z.string().uuid(), connectionId: z.string().uuid() }),
])
export type ConnectorsSyncPayload = z.infer<typeof connectorsSyncPayloadSchema>

// ---- The plugin ---------------------------------------------------------------------------------

export const connectorsShared = {
  id: CONNECTORS_ID,
  label: 'Connectors',
  version: '5.0.0',
  subjects: [CONNECTOR_SUBJECT],
  jobs: [z.object({ type: z.literal(CONNECTORS_SYNC_JOB), payload: connectorsSyncPayloadSchema })],
  features: {
    [CONNECTORS_FLAG]: {
      label: 'Connectors',
      description:
        'Directory and calendar sync from the organisation’s Microsoft 365 / Google Workspace ' +
        'connection (Settings → Integrations). Off stops the sync cron for the tenant and hides My calendar.',
      defaultState: 'on',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    } satisfies FeatureDefinition,
  },
} as const satisfies SharedPlugin
