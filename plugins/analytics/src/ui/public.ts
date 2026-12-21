/**
 * The door the plugin's UI SCAFFOLD (its pages) reaches its UI ENGINE through (`plugin.json`
 * `entries.ui`): the hooks that call the server and own the cache, and the components a dashboard
 * page is built from. A page imports them from here, never from `./hooks/` or `./components/`
 * directly, so the pages can be copied into an app while the hooks and components stay behind.
 * Reached only from a lazy page, so it ships in the pages' chunks, never the main bundle.
 *
 * **It loads drizzle-cube.** `CubeClientProvider` and `DashboardLoader` import the library and its
 * stylesheets at module scope, so every page that imports this file loads them. The dashboard and
 * explore pages need them anyway; the list page must not, and uses the second UI entry,
 * `./public-light.ts` (the hooks and the form modal only).
 */
export { CubeClientProvider } from './components/CubeClientProvider'
export { DashboardFormModal, type DashboardFormValues } from './components/DashboardFormModal'
export { asDashboardConfig, DashboardLoader } from './components/DashboardLoader'
export { DateRangeControl } from './components/DateRangeControl'
export {
  useAnalyticsPage,
  useAnalyticsPages,
  useAnalyticsTemplates,
  useCreateAnalyticsPage,
  useDeleteAnalyticsPage,
  useFactTableStatus,
  useRecreateTemplates,
  useResetAnalyticsPage,
  useSetPageVisibility,
  useUpdateAnalyticsPage,
} from './hooks/useAnalyticsPages'
export { useDashboardDateFilter } from './hooks/useDashboardDateFilter'
export {
  notebookTitleFromPrompt,
  useAnalyticsNotebook,
  useAnalyticsNotebooks,
  useAutosaveNotebook,
  useCreateAnalyticsNotebook,
  useDeleteAnalyticsNotebook,
  useSetNotebookVisibility,
  useUpdateAnalyticsNotebook,
} from './hooks/useNotebooks'
