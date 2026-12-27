/**
 * `web_search`: ranked results from the provider this organisation chose. The input has no provider
 * and no key for the model to choose; the kit's client holds the key.
 */
import type { Tool } from '@rocketflare/kit-sdk/ai'
import { defineTool } from '@rocketflare/kit-sdk/ai'
import type { IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { z } from 'zod'
import { chosenSearch } from '../services/search'
import { toolFailure } from './errors'

export const WEB_SEARCH_TOOL = 'web_search'

export const webSearchInputSchema = z.object({
  query: z.string().trim().min(1).max(400).describe('What to search the public web for'),
  maxResults: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe('How many results (default and maximum are set by the organisation)'),
})
export type WebSearchInput = z.infer<typeof webSearchInputSchema>

export function webSearchTool(client: IntegrationClient): Tool<WebSearchInput> {
  return defineTool({
    name: WEB_SEARCH_TOOL,
    label: 'Searching the web',
    description:
      'Search the public web for current information that is not in this workspace’s knowledge ' +
      'base: news, recent releases, public documentation, prices. ' +
      'Answers titles, URLs and snippets; call web_fetch_page on a result to read it in full. ' +
      'Cite the URLs you use.',
    schema: webSearchInputSchema,
    approvalMessage: 'Search the web?',
    mcp: { title: 'Search the web' },
    // Sends the query to the organisation's search provider.
    egress: true,
    readsContent: true,
    // Never an address the model picks, and its results are the URLs web_fetch_page may read.
    egressAccepted:
      'the query goes to the search provider this organisation chose, on its own API key, ' +
      'and to nobody else',
    async handler(input) {
      try {
        const { adapter, provider, maxResults } = await chosenSearch(client)
        const limit = Math.min(input.maxResults ?? maxResults, maxResults)
        const results = await adapter.search(client, input.query, limit)
        return JSON.stringify({
          query: input.query,
          provider,
          results,
          ...(results.length === 0 && {
            hint: 'Nothing matched. Try fewer or broader terms once, then answer without the web.',
          }),
        })
      } catch (err) {
        return toolFailure(err, 'Web search failed')
      }
    },
  })
}
