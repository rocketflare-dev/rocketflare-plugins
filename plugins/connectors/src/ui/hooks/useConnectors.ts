/**
 * The data layer: `api.*` with the shared schema on every request. The connection itself (connect,
 * reconnect, remove) is the kit's, in Settings → Integrations; what is read here is what has been
 * synced through it.
 */

import { api } from '@rocketflare/kit-sdk/ui-kit'
import { useQuery } from '@tanstack/react-query'
import { type CalendarEventListQuery, calendarEventListResponseSchema } from '../../contracts/index'
import { connectorsEventKeys } from '../query-keys'

const BASE = '/api/connectors'

export function useCalendarEvents(range: Pick<CalendarEventListQuery, 'from' | 'to'>) {
  const from = range.from.toISOString()
  const to = range.to.toISOString()
  return useQuery({
    queryKey: connectorsEventKeys.window(from, to),
    queryFn: () =>
      api.get(`${BASE}/events?${new URLSearchParams({ from, to })}`, {
        schema: calendarEventListResponseSchema,
      }),
  })
}
