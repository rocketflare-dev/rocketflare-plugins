/**
 * The door the plugin's UI SCAFFOLD (the reader page and its parts) reaches its UI ENGINE through
 * (`rocketflare-plugin.json` `entries.ui`): the hooks that call the server and own the cache, the
 * conversation store, and the two components the reader composes (the Ask pane and the markdown
 * renderer). A page imports them from here, never from `./hooks/` or `./components/` directly, so
 * the page can be copied into an app while the engine stays behind. Reached only from the lazy
 * reader, so it ships in that page's chunk, never the main bundle.
 */
export { default as GuideChat } from './components/GuideChat'
export { GuideMarkdown } from './components/GuideMarkdown'
export {
  useGuideAskPane,
  useGuidePage,
  useGuideSearch,
  useGuideToc,
  useOpenFirstGuidePage,
  useScrollToGuideHeading,
} from './hooks/useGuide'
export { guideConversation } from './lib/conversation'
