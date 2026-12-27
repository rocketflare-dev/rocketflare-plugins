import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reachesPeople, reads, scope } from './product'

const INVITES =
  'An invitation can contain text written to trick the assistant. It could then invite people, and send them what it writes. Google asks you before most of these, but not every one.'

export const calendar: McpIntegrationServer = {
  title: 'Calendar',
  url: 'https://calendarmcp.googleapis.com/mcp/v1',
  scopes: [
    scope('calendar.calendarlist.readonly'),
    scope('calendar.events.freebusy'),
    scope('calendar.events.readonly'),
    scope('calendar.events'),
  ],
  permissions: [
    'Can see your calendars and events',
    'Can create, change, answer and delete events',
  ],
  tools: [
    ...reads('list_calendars', 'list_events', 'get_event', 'search_events', 'suggest_time'),
    ...reachesPeople(INVITES, 'create_event', 'update_event'),
    ...changes('respond_to_event', 'delete_event'),
  ],
}
