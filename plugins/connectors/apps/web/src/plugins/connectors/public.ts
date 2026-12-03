/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`plugin.json` `entries.server`).
 *
 * The manifest sorts every file: the routes (`api/**`), the pages (`ui/pages/**`), the nav, route
 * table and settings tab (`ui/routes.ts`), the CLI commands and the tests that drive them are
 * SCAFFOLD — the example an app is handed to rewrite when plugins move into packages. Everything
 * else is ENGINE, the part that becomes the sealed package. A scaffold file imports the engine only
 * from here (or `ui/public.ts`, or the shared contracts), and the engine imports the scaffold only
 * through the two mounts (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check` warns on any other
 * edge.
 *
 * So this file lists what the example is allowed to call: the services a route calls with its
 * context whole, and what the route tests read and swap (the tables, the provider registry). It is
 * not the door OTHER units use — that is the plugin's server entry, `./index.ts`.
 */
export {
  connectorsCalendarEvents,
  connectorsConnections,
  connectorsDirectoryGroups,
  connectorsDirectoryUsers,
  connectorsGroupMembers,
  connectorsInstallations,
  connectorsSyncCursors,
} from './db/schema'
export {
  ConnectorAuthError,
  type ConnectorProvider,
  setConnectorProvidersForTests,
} from './providers'
export {
  type DirectoryUserListQuery,
  disconnectInstallationAs,
  listCalendarEventsAs,
  listConnectorProvidersAs,
  listDirectoryUsersAs,
  listInstallationsAs,
  startInstallationAs,
  syncInstallationAs,
} from './services/connections'
export { CONSENT_STATE_PURPOSE } from './services/consent'
export { completeConsentAs } from './services/consent-callback'
export { runSync } from './services/sync'
