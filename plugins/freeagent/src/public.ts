/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (the package's `./public`).
 *
 * The routes (`api/routes.ts`), the pages (`ui/pages/**`), the two assembly files (`server.ts`,
 * `ui.ts`), the CLI commands and the tests that drive them are SCAFFOLD, laid into the app as its
 * own files. Everything in this package is ENGINE. A scaffold file imports the engine only from here
 * (or `./ui/public`, `./contracts`, `./testing`), and the engine never imports the scaffold.
 *
 * So this file lists what the routes may call: the services a route calls with its context whole,
 * and what the route tests read (the tables they seed and check, and the sync that fills the
 * mirror). `freeagentClientFor` is here for the app's own code; another plugin takes it, with the
 * rest of the service API, from `./server`.
 */
export { freeagentClientFor } from './gated'
export {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentBooks,
  freeagentContacts,
  freeagentInvoices,
} from './schema'
export {
  freeagentStatusAs,
  listInvoicesAs,
  listTransactionsAs,
  requestSyncAs,
} from './services/requests'
export { syncTenant } from './services/sync'
