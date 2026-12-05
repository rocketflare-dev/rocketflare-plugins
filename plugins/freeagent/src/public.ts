/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (the package's `./public`).
 *
 * Not the door OTHER units use: that is `./server`, which also carries the service API another
 * plugin calls behind the kill switch (`./gated.ts`).
 *
 * The routes (`api/routes.ts`), the pages (`ui/pages/**`), the two assembly files (`server.ts`,
 * `ui.ts`), the CLI commands and the tests that drive them are SCAFFOLD, laid into the app as its
 * own files. Everything in this package is ENGINE, the public OAuth callback included: FreeAgent
 * redirects to the path the engine registers (`redirectUri`), so an app does not rewrite it. A
 * scaffold file imports the engine only from here (or `./ui/public`, `./contracts`, `./testing`),
 * and the engine never imports the scaffold.
 *
 * So this file lists what the routes may call: the services a route calls with its context whole,
 * and what the route tests read (the tables they seed and check, the signed state's purpose, the
 * fetch seam the fake FreeAgent replaces, and the sync that fills the mirror).
 */
export {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentConnections,
  freeagentContacts,
  freeagentInvoices,
} from './schema'
export { freeagentHttp } from './services/env'
export { CONNECT_STATE_PURPOSE } from './services/oauth-callback'
export {
  disconnectAs,
  freeagentStatusAs,
  listInvoicesAs,
  listTransactionsAs,
  requestSyncAs,
  startConnectAs,
} from './services/requests'
export { syncTenant } from './services/sync'
