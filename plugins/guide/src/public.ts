/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`@rocketflare/plugin-guide/public`).
 *
 * The routes (`api/**`), the reader's page and its parts (`ui/pages/**`) and the tests that drive
 * them are SCAFFOLD, the app's own files; everything in this package is ENGINE. A scaffold file
 * imports the engine only from here (or `./ui/public`, `./contracts`, `./testing`), and the engine
 * never imports the scaffold.
 *
 * So this lists what the routes call — one service per handler, each taking the request context
 * whole and the bundle the assembly imports — and what their tests reach.
 */
export { askGuideAs, getGuidePageAs, getGuideTocAs, searchGuideAs } from './services/reader'
export { GUIDE_CRON, resetGuideIndexMemo, syncGuide } from './services/sync'
