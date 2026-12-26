import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, scope } from './product'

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
    ...changes('create_event', 'update_event', 'respond_to_event', 'delete_event'),
  ],
}
