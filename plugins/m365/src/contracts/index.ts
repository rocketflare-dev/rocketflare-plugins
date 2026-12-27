/**
 * `m365`: Microsoft 365, shared half. Two integrations of the kit under one plugin (Settings →
 * Integrations holds both connections, their credentials and their health):
 *
 * - `microsoft`: each person signs in with their own account, and agents work in their calendar,
 *   mail and files as them. It stores nothing here.
 * - `m365`: an admin connects the organisation once, and its people, groups and members' calendars
 *   are copied into `m365_*` and kept up to date. The contracts below are for that copy.
 */

import { integrationConnectionStateSchema } from '@rocketflare/kit-contracts/integrations'
import type { FeatureDefinition } from '@rocketflare/kit-contracts/plugins/api'
import { paginatedResponse, paginationQuerySchema } from '@rocketflare/kit-contracts/plugins/api'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

/** The plugin's id, and the id of its directory sync integration. */
export const M365_ID = 'm365'

/** The integration each person connects themselves. */
export const MICROSOFT_ID = 'microsoft'

/** The application permissions the admin's consent must grant for the directory sync (Graph `roles`). */
export const M365_REQUIRED_ROLES = ['User.Read.All', 'Group.Read.All', 'Calendars.Read'] as const

/** Gates `/api/m365`, My calendar and the sync. The personal sign-in is turned on in Integrations. */
export const M365_FLAG = 'm365'

/** Admin-level roles manage the sync; `support` may read its status, never the data. */
export const M365_SUBJECT = 'Microsoft365'

/** The one job: advance ONE sync cursor by up to a few pages. */
export const M365_SYNC_JOB = 'm365.sync'

/** Query-key roots, and the `entity.changed` entities the server nudges. */
export const M365_CONNECTIONS_ENTITY = 'm365:connections'
export const M365_EVENTS_ENTITY = 'm365:events'

// ---- Vocabulary ---------------------------------------------------------------------------------

/**
 * What a cursor syncs. `users` and `groups` ride the organisation's own connection; `calendar`
 * rides one connection per mailbox. Stored as text, so a new resource (`mail`, `files`) in a later
 * phase is not a migration.
 */
export const M365_RESOURCES = ['users', 'groups', 'calendar'] as const
export const m365ResourceSchema = z.enum(M365_RESOURCES)
export type M365Resource = z.infer<typeof m365ResourceSchema>

// ---- Contracts ----------------------------------------------------------------------------------

/** One cursor's progress, as the status view shows it. */
export const syncCursorStatusSchema = z.object({
  resource: m365ResourceSchema,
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
 * A kit connection, as the sync sees it: the organisation's connection and what has
 * been synced through it. `state` is the kit's (`healthy`, `degraded`, `error`, `needs_reconnect`,
 * `disconnected`); connecting, reconnecting and removing happen in Settings → Integrations.
 * Credentials never appear.
 */
export const m365ConnectionSchema = z.object({
  /** The kit connection's id. */
  id: z.string().uuid(),
  label: z.string(),
  state: integrationConnectionStateSchema,
  /** The Entra tenant id the admin connected. */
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
export type M365Connection = z.infer<typeof m365ConnectionSchema>

export const m365ConnectionListResponseSchema = z.object({
  items: z.array(m365ConnectionSchema),
})

export const syncConnectionRequestSchema = z.object({
  resource: m365ResourceSchema.optional(),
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
 * `GET /api/m365/events?from=&to=` — the caller's own events by default. `scope=all` is for
 * `manage Microsoft365` (every synced mailbox in the organisation); `userId` narrows it to one person.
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
export const m365SyncPayloadSchema = z.union([
  z.object({
    tenantId: z.string().uuid(),
    connectionId: z.string().uuid(),
    resource: m365ResourceSchema,
    mailbox: z.string().min(1).max(200).optional(),
  }),
  z.object({ tenantId: z.string().uuid(), cursorId: z.string().uuid() }),
  z.object({ tenantId: z.string().uuid(), connectionId: z.string().uuid() }),
])
export type M365SyncPayload = z.infer<typeof m365SyncPayloadSchema>

// ---- The plugin ---------------------------------------------------------------------------------

export const m365Shared = {
  id: M365_ID,
  label: 'Microsoft 365',
  version: '5.0.0',
  subjects: [M365_SUBJECT],
  jobs: [z.object({ type: z.literal(M365_SYNC_JOB), payload: m365SyncPayloadSchema })],
  config: {
    M365_CLIENT_ID: z.string().trim().min(1).optional(),
    M365_CLIENT_SECRET: z.string().trim().min(1).optional(),
  },
  features: {
    [M365_FLAG]: {
      label: 'Microsoft 365 directory sync',
      description:
        'Copies the organisation’s people, groups and members’ calendars from Microsoft 365. ' +
        'Off stops the sync and hides My calendar.',
      defaultState: 'on',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    } satisfies FeatureDefinition,
  },
} as const satisfies SharedPlugin
