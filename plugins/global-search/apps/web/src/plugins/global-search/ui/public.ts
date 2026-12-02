/**
 * The door the plugin's UI SCAFFOLD (the results page and Settings → Search) reaches its UI ENGINE
 * through (`rocketflare-plugin.json` `entries.ui`): the hooks that call the server and own the
 * cache, the result-row parts the palette shares, and the ranking model's text helpers. A page
 * imports them from here, never from `./hooks/` or `./components/` directly, so the page can be
 * copied into an app while the engine stays behind. Reached only from lazy pages, so it ships in
 * their chunks, never the main bundle.
 */
export { KindBadge } from './components/KindBadge'
export { ScoringIndicators } from './components/ScoringIndicators'
export {
  useGlobalSearch,
  useGlobalSearchSettings,
  useSearchProviders,
  useTestRerank,
  useUpdateGlobalSearchSettings,
} from './hooks/useGlobalSearch'
export { degradedSummary, hitSnippet, kindIndex, rankingSummary } from './searchModel'
