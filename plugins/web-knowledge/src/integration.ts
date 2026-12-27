/**
 * Web search as an integration of the kit: an admin picks one provider and gives the organisation's
 * key for it, and agents and chat get two tools.
 *
 * The key follows the provider (`apiKeyAuth({ follows })`): each provider names its own hosts and
 * header, the kit sends a key to those hosts alone, and choosing another provider deletes it.
 */
import { toolCtx } from '@rocketflare/kit-sdk/ai'
import { apiKeyAuth, defineIntegration } from '@rocketflare/kit-sdk/integrations'
import {
  WEB_INTEGRATION_ID,
  WEB_SEARCH_PROVIDER_INFO,
  WEB_SEARCH_PROVIDERS,
  WEB_SEARCH_RESULT_COUNTS,
  webSearchSettingsSchema,
} from './contracts/index'
import { WEB_ICON } from './icon'
import { checkKey, chosenSearch } from './services/search'
import { webTools } from './tools/web-tools'

export const webIntegration = defineIntegration({
  id: WEB_INTEGRATION_ID,
  title: 'Web search',
  description:
    "Agents and chat search the public web and read pages, on your organisation's own key with a search provider.",
  icon: WEB_ICON,
  permissions: [
    'Can send search words to the provider you choose, and read the results',
    'Can read a public page whose address a person wrote or a search found',
  ],
  hosts: [],
  auth: [
    apiKeyAuth({
      fields: [
        {
          name: 'apiKey',
          label: 'API key',
          secret: true,
          help: 'Your key with the provider chosen in Settings above. Each provider has its own.',
        },
      ],
      place: 'bearer',
      follows: {
        setting: 'provider',
        values: {
          tavily: { hosts: ['api.tavily.com'] },
          brave: {
            hosts: ['api.search.brave.com'],
            place: 'header',
            name: 'X-Subscription-Token',
          },
          exa: { hosts: ['api.exa.ai'], place: 'header', name: 'x-api-key' },
          serper: { hosts: ['google.serper.dev'], place: 'header', name: 'X-API-KEY' },
          firecrawl: { hosts: ['api.firecrawl.dev'] },
        },
      },
    }),
  ],
  ownership: 'org',
  settings: webSearchSettingsSchema,
  settingsForm: [
    {
      kind: 'choice',
      name: 'provider',
      label: 'Search provider',
      help: 'Get a key at app.tavily.com, api-dashboard.search.brave.com, dashboard.exa.ai, serper.dev or firecrawl.dev. Tavily, Exa and Firecrawl also read pages that need JavaScript.',
      options: WEB_SEARCH_PROVIDERS.map(value => ({
        value,
        label: WEB_SEARCH_PROVIDER_INFO[value].name,
      })),
    },
    {
      kind: 'choice',
      name: 'maxResults',
      label: 'Results per search',
      help: 'The most one search may return. Fewer keeps replies focused.',
      options: WEB_SEARCH_RESULT_COUNTS.map(value => ({ value, label: value })),
    },
  ],
  identify: async client => ({ label: (await chosenSearch(client)).name }),
  health: checkKey,
  tools: (ctx, client) => webTools(toolCtx(ctx), client),
})
