/**
 * `web-knowledge`: web search and page reading for agents and chat, on each organisation's own
 * search API key. Shared half: the providers, what an admin chooses, and the plugin's declaration.
 *
 * The integration's id is `web`, so `web_search` keeps the name it has always had to a model.
 */
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

export const WEB_KNOWLEDGE_ID = 'web-knowledge'

/** The integration's id: its page is `/settings/integrations/web`, its tools are `web_…`. */
export const WEB_INTEGRATION_ID = 'web'

export const WEB_SEARCH_PROVIDERS = ['tavily', 'brave', 'exa', 'serper', 'firecrawl'] as const
export const webSearchProviderSchema = z.enum(WEB_SEARCH_PROVIDERS)
export type WebSearchProvider = z.infer<typeof webSearchProviderSchema>

/** What each provider is called, and where an admin gets a key. */
export const WEB_SEARCH_PROVIDER_INFO: Record<
  WebSearchProvider,
  { readonly name: string; readonly keyUrl: string }
> = {
  tavily: { name: 'Tavily', keyUrl: 'https://app.tavily.com/' },
  brave: { name: 'Brave Search', keyUrl: 'https://api-dashboard.search.brave.com/' },
  exa: { name: 'Exa', keyUrl: 'https://dashboard.exa.ai/' },
  serper: { name: 'Serper', keyUrl: 'https://serper.dev/' },
  firecrawl: { name: 'Firecrawl', keyUrl: 'https://www.firecrawl.dev/app' },
}

/** How many results one search may return. Text, because the kit's settings form holds text. */
export const WEB_SEARCH_RESULT_COUNTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const

/** What an admin chooses on the integration's page. The key belongs to the provider. */
export const webSearchSettingsSchema = z.strictObject({
  provider: webSearchProviderSchema.optional(),
  maxResults: z.enum(WEB_SEARCH_RESULT_COUNTS).default('5'),
})
export type WebSearchSettings = z.infer<typeof webSearchSettingsSchema>

export const webKnowledgeShared = {
  id: WEB_KNOWLEDGE_ID,
  label: 'Web knowledge',
  version: '5.0.0',
} as const satisfies SharedPlugin
