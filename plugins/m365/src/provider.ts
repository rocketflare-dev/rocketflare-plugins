/**
 * Microsoft 365 as a `ConnectorProvider` (D34, directory + calendar, org-wide, app-only).
 *
 * What is Microsoft's and nothing else lives here; the connection is the kit's, declared in
 * `./integration.ts` (consent, the app-only token, its refresh, health):
 *
 * - **Directory** — `users/delta` and `groups/delta` (with `members@delta`), `$select`ed down to
 *   what the tables hold.
 * - **Calendar** — `users/{id}/calendarView/delta` over a rolling window, in UTC. A delta chain is
 *   bound to the window it began with, so `maxChainDays` makes the engine start a fresh window
 *   weekly; otherwise "the next 90 days" drifts into the past.
 *
 * Nothing here touches the database, holds a token or holds state: every call is handed the kit's
 * client, which is what makes this file testable with a fake Graph (`@testkit/integrations`).
 */
import type {
  CalendarEventItem,
  ConnectorProvider,
  DirectoryGroupItem,
  DirectoryUserItem,
  SyncPage,
} from '@rocketflare/plugin-connectors/server'
import { M365_ID } from './contracts/index'
import { graphGet } from './graph'

/** Delta pages Graph may send at once; it may send fewer. */
const PAGE_SIZE = 100

const USER_SELECT = 'id,displayName,mail,userPrincipalName,jobTitle,accountEnabled'
const GROUP_SELECT = 'id,displayName,mail,description,members'

interface GraphPage<T> {
  value: T[]
  '@odata.nextLink'?: string
  '@odata.deltaLink'?: string
}

interface Removed {
  '@removed'?: { reason?: string }
}

interface GraphUser extends Removed {
  id: string
  displayName?: string | null
  mail?: string | null
  userPrincipalName?: string | null
  jobTitle?: string | null
  accountEnabled?: boolean | null
}

interface GraphMember extends Removed {
  '@odata.type'?: string
  id: string
}

interface GraphGroup extends Removed {
  id: string
  displayName?: string | null
  mail?: string | null
  description?: string | null
  'members@delta'?: GraphMember[]
}

interface GraphDateTime {
  dateTime: string
  timeZone?: string
}

interface GraphEmail {
  emailAddress?: { name?: string | null; address?: string | null }
}

interface GraphEvent extends Removed {
  id: string
  subject?: string | null
  start?: GraphDateTime
  end?: GraphDateTime
  isAllDay?: boolean
  isCancelled?: boolean
  location?: { displayName?: string | null }
  organizer?: GraphEmail
  attendees?: (GraphEmail & { status?: { response?: string | null } })[]
  webLink?: string | null
}

function page<T>(raw: GraphPage<unknown>, items: T[], removed: string[]): SyncPage<T> {
  return {
    items,
    removed,
    next: raw['@odata.nextLink'] ?? null,
    final: raw['@odata.nextLink'] ? null : (raw['@odata.deltaLink'] ?? null),
  }
}

/** Only keys Graph actually sent — an absent key is "unchanged" on an incremental round. */
function has<T extends object>(obj: T, key: keyof T): boolean {
  return Object.hasOwn(obj, key)
}

/**
 * A person's address: `mail`, else a UPN that is a real address. A guest's UPN
 * (`name_contoso.com#EXT#@tenant.onmicrosoft.com`) is not one, and matching on it would never
 * find the member it belongs to.
 */
export function userEmail(user: Pick<GraphUser, 'mail' | 'userPrincipalName'>): string | null {
  if (user.mail) return user.mail
  const upn = user.userPrincipalName
  return upn && !upn.includes('#EXT#') ? upn : null
}

export function toDirectoryUser(user: GraphUser): DirectoryUserItem {
  const item: DirectoryUserItem = { externalId: user.id }
  if (has(user, 'mail') || has(user, 'userPrincipalName')) item.email = userEmail(user)
  if (has(user, 'displayName')) item.displayName = user.displayName ?? null
  if (has(user, 'jobTitle')) item.jobTitle = user.jobTitle ?? null
  if (has(user, 'accountEnabled')) item.accountEnabled = user.accountEnabled !== false
  return item
}

export function toDirectoryGroup(group: GraphGroup): DirectoryGroupItem {
  const item: DirectoryGroupItem = { externalId: group.id }
  if (has(group, 'displayName')) item.displayName = group.displayName ?? null
  if (has(group, 'mail')) item.email = group.mail ?? null
  if (has(group, 'description')) item.description = group.description ?? null
  const delta = group['members@delta']
  if (delta) {
    // People only: nested groups, devices and service principals are not directory users here.
    const people = delta.filter(
      m => !m['@odata.type'] || m['@odata.type'] === '#microsoft.graph.user'
    )
    item.members = {
      mode: 'delta',
      added: people.filter(m => !m['@removed']).map(m => m.id),
      removed: people.filter(m => m['@removed']).map(m => m.id),
    }
  }
  return item
}

/** Graph's `dateTime` has no offset; with `Prefer: outlook.timezone="UTC"` it IS UTC. */
function utc(value: GraphDateTime | undefined): Date | null {
  if (!value?.dateTime) return null
  const zone = (value.timeZone ?? 'UTC').toUpperCase()
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value.dateTime)
    ? value.dateTime
    : `${value.dateTime}${zone === 'UTC' ? 'Z' : ''}`
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

export function toCalendarEvent(event: GraphEvent): CalendarEventItem | null {
  const startsAt = utc(event.start)
  const endsAt = utc(event.end)
  if (!startsAt || !endsAt) return null
  return {
    externalId: event.id,
    title: event.subject ?? '',
    startsAt,
    endsAt,
    isAllDay: event.isAllDay === true,
    location: event.location?.displayName || null,
    organizerEmail: event.organizer?.emailAddress?.address ?? null,
    organizerName: event.organizer?.emailAddress?.name ?? null,
    attendees: (event.attendees ?? []).map(a => ({
      email: a.emailAddress?.address ?? null,
      name: a.emailAddress?.name ?? null,
      response: a.status?.response ?? null,
    })),
    webLink: event.webLink ?? null,
    isCancelled: event.isCancelled === true,
  }
}

export const m365Provider: ConnectorProvider = {
  id: M365_ID,
  label: 'Microsoft 365',
  description:
    'Your organisation’s Entra ID directory (people and groups) and your members’ Outlook calendars.',

  directory: {
    async users(ctx, cursor) {
      const raw = await graphGet<GraphPage<GraphUser>>(
        ctx.client,
        cursor ?? `/v1.0/users/delta?$select=${USER_SELECT}`,
        'directory',
        { Prefer: `odata.maxpagesize=${PAGE_SIZE}` }
      )
      const live = raw.value.filter(u => !u['@removed'])
      const gone = raw.value.filter(u => u['@removed']).map(u => u.id)
      return page(raw, live.map(toDirectoryUser), gone)
    },
    async groups(ctx, cursor) {
      const raw = await graphGet<GraphPage<GraphGroup>>(
        ctx.client,
        cursor ?? `/v1.0/groups/delta?$select=${GROUP_SELECT}`,
        'directory',
        { Prefer: `odata.maxpagesize=${PAGE_SIZE}` }
      )
      const live = raw.value.filter(g => !g['@removed'])
      const gone = raw.value.filter(g => g['@removed']).map(g => g.id)
      return page(raw, live.map(toDirectoryGroup), gone)
    },
  },

  calendar: {
    windowDays: { past: 30, future: 90 },
    maxChainDays: 7,
    async events(ctx, cursor) {
      const first = new URL(
        `/v1.0/users/${encodeURIComponent(ctx.subject.externalId)}/calendarView/delta`,
        'https://graph.microsoft.com'
      )
      first.searchParams.set('startDateTime', ctx.window.start.toISOString())
      first.searchParams.set('endDateTime', ctx.window.end.toISOString())
      const raw = await graphGet<GraphPage<GraphEvent>>(
        ctx.client,
        cursor ?? `${first.pathname}${first.search}`,
        'mailbox',
        { Prefer: `outlook.timezone="UTC", odata.maxpagesize=${PAGE_SIZE}` }
      )
      const items: CalendarEventItem[] = []
      const removed: string[] = []
      for (const event of raw.value) {
        if (event['@removed']) {
          removed.push(event.id)
          continue
        }
        const item = toCalendarEvent(event)
        if (item) items.push(item)
      }
      return page(raw, items, removed)
    },
  },
}
