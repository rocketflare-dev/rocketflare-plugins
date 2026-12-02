/**
 * The plugin's second UI entry (`plugin.json` `entries.ui`, listed after `ui/public.ts`): the
 * same hooks and the dashboard form modal, WITHOUT the dashboard components. `ui/public.ts` also
 * exports `CubeClientProvider` and `DashboardLoader`, which import drizzle-cube and its stylesheets
 * at module scope, so a page importing it loads the library. The list page (`/analytics`) must
 * not: the library loads only with the dashboard and explore pages. It reaches the engine here.
 * Reached only from a lazy page, so it ships in that page's chunk, never the main bundle.
 */
export { DashboardFormModal, type DashboardFormValues } from './components/DashboardFormModal'
export {
  useAnalyticsPages,
  useAnalyticsTemplates,
  useCreateAnalyticsPage,
  useFactTableStatus,
  useRecreateTemplates,
} from './hooks/useAnalyticsPages'
