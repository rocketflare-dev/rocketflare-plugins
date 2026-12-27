/**
 * What the plugin's scaffold (`apps/web/src/plugins/m365/`) may call: the services a route calls with
 * its context whole, and the tables the route tests read.
 */

export {
  m365CalendarEvents,
  m365DirectoryGroups,
  m365DirectoryUsers,
  m365GroupMembers,
  m365SyncCursors,
} from './schema'
export {
  type DirectoryUserListQuery,
  listCalendarEventsAs,
  listConnectionsAs,
  listDirectoryUsersAs,
  syncConnectionAs,
} from './sync/connections'
export { runSync } from './sync/engine'
