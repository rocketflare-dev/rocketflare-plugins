/**
 * The door the plugin's UI SCAFFOLD (Settings → Web search) reaches its UI ENGINE through
 * (`rocketflare-plugin.json` `entries.ui`): the hooks that call the server and own the cache. The
 * page imports them from here, never from `./hooks/` directly, so the page can be copied into an
 * app while the hooks stay behind. Reached only from the lazy page, so it ships in that page's
 * chunk, never the main bundle.
 */
export {
  useTestWebSearch,
  useUpdateWebSearchSettings,
  useWebSearchSettings,
} from './hooks/useWebSearchSettings'
