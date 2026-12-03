/**
 * The door the plugin's UI SCAFFOLD (its pages) reaches its UI ENGINE through (`plugin.json`
 * `entries.ui`): the hooks that call the server and own the cache. A page imports them from here,
 * never from `./hooks/` directly, so the pages can be copied into an app while the hooks stay
 * behind. Reached only from the lazy pages, so it ships in their chunks, never the main bundle.
 */
export { useCallbackToast } from './hooks/useCallbackToast'
export {
  useCalendarEvents,
  useConnectorInstallations,
  useConnectorProviders,
  useDeleteInstallation,
  useStartInstallation,
  useSyncInstallation,
} from './hooks/useConnectors'
