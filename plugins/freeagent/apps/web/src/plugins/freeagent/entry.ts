/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`plugin.json` `entries.server`).
 *
 * Not `public.ts`: in this plugin that name is the service API OTHER plugins call, behind the kill
 * switch, which the server entry (`./index.ts`) re-exports.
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
 * context whole, and what the route tests read (the tables they seed and check, the signed state's
 * purpose, the fetch seam the fake FreeAgent replaces, and the sync that fills the mirror).
 */
export {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentConnections,
  freeagentContacts,
  freeagentInvoices,
} from './db/schema'
export { freeagentHttp } from './services/env'
export { CONNECT_STATE_PURPOSE, completeConnectAs } from './services/oauth-callback'
export {
  disconnectAs,
  freeagentStatusAs,
  listInvoicesAs,
  listTransactionsAs,
  requestSyncAs,
  startConnectAs,
} from './services/requests'
export { syncTenant } from './services/sync'
