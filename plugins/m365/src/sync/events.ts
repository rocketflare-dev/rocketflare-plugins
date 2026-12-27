/**
 * Reading synced calendar events — the one place the intra-tenant visibility rule is applied.
 *
 * Two predicates on every query, always both: the organisation (`tenant_id`) AND the reader. A
 * member reads `owner_user_id = themselves` and nothing else, whatever they asked for; only a
 * `manage Microsoft365` reader (owner, admin) may widen to the organisation or name another person.
 * `listCalendarEventsAs` decides `mayReadAll` from the ability and hands it in — this module never
 * sees a role.
 */

import type { Database } from '@rocketflare/kit-sdk/types'
import { and, asc, eq, gt, lt } from 'drizzle-orm'
import {
  CALENDAR_EVENTS_MAX,
  type CalendarEvent,
  type CalendarEventListQuery,
  type CalendarEventListResponse,
} from '../contracts/index'
import { m365CalendarEvents } from '../schema'

export async function listEvents(
  db: Database,
  reader: { tenantId: string; userId: string; mayReadAll: boolean },
  query: CalendarEventListQuery
): Promise<CalendarEventListResponse> {
  // A member's `scope=all` or `userId=` is not an error — it is simply their own calendar.
  const owner = reader.mayReadAll
    ? query.userId
      ? eq(m365CalendarEvents.ownerUserId, query.userId)
      : query.scope === 'all'
        ? undefined
        : eq(m365CalendarEvents.ownerUserId, reader.userId)
    : eq(m365CalendarEvents.ownerUserId, reader.userId)
  const rows = await db
    .select()
    .from(m365CalendarEvents)
    .where(
      and(
        eq(m365CalendarEvents.tenantId, reader.tenantId),
        owner,
        // Overlap, not containment: an event that started yesterday and runs into the window shows.
        lt(m365CalendarEvents.startsAt, query.to),
        gt(m365CalendarEvents.endsAt, query.from)
      )
    )
    .orderBy(asc(m365CalendarEvents.startsAt), asc(m365CalendarEvents.id))
    .limit(CALENDAR_EVENTS_MAX + 1)
  const truncated = rows.length > CALENDAR_EVENTS_MAX
  return {
    items: rows.slice(0, CALENDAR_EVENTS_MAX).map(toEvent),
    truncated,
  }
}

function toEvent(row: typeof m365CalendarEvents.$inferSelect): CalendarEvent {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    title: row.title,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    isAllDay: row.isAllDay,
    location: row.location,
    organizerEmail: row.organizerEmail,
    organizerName: row.organizerName,
    attendees: row.attendees,
    webLink: row.webLink,
    isCancelled: row.isCancelled,
  }
}
