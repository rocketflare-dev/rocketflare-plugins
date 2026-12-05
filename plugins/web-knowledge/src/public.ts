/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (the package's `./public`).
 *
 * The routes (`api/**`), the settings page (`ui/pages/**`), the two assembly files (`server.ts`,
 * `ui.ts`), the CLI commands and the tests that drive them are SCAFFOLD, laid into the app as its
 * own files. Everything in this package is ENGINE. A scaffold file imports the engine only from
 * here (or `./ui/public`, or `./contracts`), and the engine never imports the scaffold.
 *
 * So this lists what the routes call — one service per handler, each taking the request context
 * whole — and what their tests read. It is not the door OTHER units use: that is `./server`.
 */
export { webSearchSettings } from './schema'
export {
  getWebSearchSettingsAs,
  testWebSearchAs,
  updateWebSearchSettingsAs,
} from './services/requests'
export { loadRow } from './services/settings'
