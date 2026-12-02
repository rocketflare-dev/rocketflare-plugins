/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`rocketflare-plugin.json`
 * `entries.server`).
 *
 * The manifest sorts every file: the routes (`api/**`), the settings page (`ui/pages/**`), the UI
 * mount (`ui/routes.ts`), the CLI commands and the tests that drive them are SCAFFOLD — the
 * example an app is handed to rewrite when plugins move into packages. Everything else is ENGINE.
 * A scaffold file imports the engine only from here (or `ui/public.ts`, or the shared contracts),
 * and the engine imports the scaffold only through the two mounts (`api/mount.ts`,
 * `ui/routes.ts`); `pnpm plugin check` warns on any other edge.
 *
 * So this lists what the routes call — one service per handler, each taking the request context
 * whole — and what their tests read. It is not the door OTHER units use: that is `./index.ts`.
 */
export { webSearchSettings } from './db/schema'
export {
  getWebSearchSettingsAs,
  testWebSearchAs,
  updateWebSearchSettingsAs,
} from './services/requests'
export { loadRow } from './services/settings'
