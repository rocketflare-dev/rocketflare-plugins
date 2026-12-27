/**
 * What the sync engine (`./engine.ts`) asks of Microsoft Graph. The engine owns every row, cursor,
 * claim and schedule; `./graph-provider.ts` owns only the conversation with Graph and never touches
 * the database: it turns a cursor into a page of plain items. The seam lets the tests drive the
 * engine with a vendor of their own (`../testing.ts`).
 */

import type { IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import type { PluginLogger } from '@rocketflare/kit-sdk/types'

// ---- What a provider is handed -------------------------------------------------------------------

/** The kit connection a sync reads, as a provider may see it: no secrets, no row internals. */
export interface ConnectionView {
  id: string
  tenantId: string
  /** The vendor's id for the organisation (an Entra tenant id), bound by the consent. */
  externalTenantId: string | null
  settings: Readonly<Record<string, unknown>>
}

/** Whose data a call reads. `null` is the organisation (directory); otherwise one person. */
export interface SubjectView {
  externalId: string
  email: string | null
}

/** Everything one page of a sync is handed. Call `client.fetch` per request; it holds the credential. */
export interface SourceCtx {
  connection: ConnectionView
  client: IntegrationClient
  logger: PluginLogger
}

/**
 * One page. `next` is a page link to continue the SAME pass with; `final` is the delta token a
 * finished pass leaves behind. Exactly one of them is set. `removed` are external ids.
 */
export interface SyncPage<T> {
  items: T[]
  removed: string[]
  next: string | null
  final: string | null
}

/**
 * A directory person. **An absent field means "unchanged"**, not "cleared": Graph's incremental
 * delta rounds send an object's id with only the properties that moved, and treating the rest as
 * null would erase them. `null` is a real value (the person has no mail address).
 */
export interface DirectoryUserItem {
  externalId: string
  email?: string | null
  displayName?: string | null
  jobTitle?: string | null
  accountEnabled?: boolean
}

/** A directory group — absent fields unchanged, exactly as for `DirectoryUserItem`. */
export interface DirectoryGroupItem {
  externalId: string
  displayName?: string | null
  email?: string | null
  description?: string | null
  /**
   * `delta` — Graph's `members@delta`: additions and removals since the last page.
   * `replace` — the whole membership (a provider without membership deltas lists it).
   * Absent — membership unchanged on this page.
   */
  members?:
    | { mode: 'delta'; added: string[]; removed: string[] }
    | { mode: 'replace'; userExternalIds: string[] }
}

export interface CalendarEventItem {
  externalId: string
  title: string
  startsAt: Date
  endsAt: Date
  isAllDay: boolean
  location: string | null
  organizerEmail: string | null
  organizerName: string | null
  attendees: { email: string | null; name: string | null; response: string | null }[]
  webLink: string | null
  isCancelled: boolean
}

/** The window a calendar pass covers. A delta chain is bound to the window it started with. */
export interface CalendarWindow {
  start: Date
  end: Date
}

export interface DirectorySource {
  users(ctx: SourceCtx, cursor: string | null): Promise<SyncPage<DirectoryUserItem>>
  groups(ctx: SourceCtx, cursor: string | null): Promise<SyncPage<DirectoryGroupItem>>
}

export interface CalendarSource {
  events(
    ctx: SourceCtx & { subject: SubjectView; window: CalendarWindow },
    cursor: string | null
  ): Promise<SyncPage<CalendarEventItem>>
  /** Days before and after "now" a fresh pass covers. */
  windowDays: { past: number; future: number }
  /**
   * How long one delta chain may live before the engine forces a full pass with a fresh window —
   * the window is fixed when the chain starts, so without this "the next 90 days" slowly becomes
   * "the 90 days after the day we connected".
   */
  maxChainDays: number
}

/** One vendor's directory and calendars. `id` is the id of the integration whose connection it reads. */
export interface ConnectorProvider {
  id: string
  directory: DirectorySource
  calendar?: CalendarSource
}

// ---- What a provider throws ----------------------------------------------------------------------

/** The delta token is gone (Graph 410 / `syncStateNotFound`): start a full pass. */
export class CursorExpiredError extends Error {
  constructor(message = 'The sync cursor has expired') {
    super(message)
    this.name = 'CursorExpiredError'
  }
}

/** Throttled (429 / 503 with `Retry-After`): try again later, without counting it a failure. */
export class RetryLaterError extends Error {
  constructor(
    readonly retryAfterSeconds: number,
    message = 'Throttled by the provider'
  ) {
    super(message)
    this.name = 'RetryLaterError'
  }
}

/**
 * The app itself is refused — consent revoked, secret expired, the app deleted. Retrying cannot
 * help; the connection shows "Needs attention" in Settings → Integrations and an admin has to act.
 */
export class M365AuthError extends Error {
  constructor(
    message: string,
    readonly code = 'm365_auth_failed'
  ) {
    super(message)
    this.name = 'M365AuthError'
  }
}
