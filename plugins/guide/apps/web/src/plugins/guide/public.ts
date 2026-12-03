/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`rocketflare-plugin.json`
 * `entries.server`).
 *
 * The manifest sorts every file: the routes (`api/**`), the reader's page and its parts
 * (`ui/pages/**`) and the route table (`ui/routes.ts`), and the tests that drive them, are
 * SCAFFOLD — the example an app is handed to rewrite when plugins move into packages. Everything
 * else is ENGINE. A scaffold file imports the engine only from here (or `ui/public.ts`, or the
 * shared contracts), and the engine imports the scaffold only through the two mounts
 * (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check` warns on any other edge.
 *
 * So this lists what the routes call — one service per handler, each taking the request context
 * whole — and what their tests reach. It is not the door OTHER units use: that is `./index.ts`.
 */
export { askGuideAs, getGuidePageAs, getGuideTocAs, searchGuideAs } from './services/reader'
export { GUIDE_CRON, resetGuideIndexMemo, syncGuide } from './services/sync'
