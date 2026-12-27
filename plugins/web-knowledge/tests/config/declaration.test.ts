/** What the declaration promises that no run of a tool shows: each provider's hosts, and the old address. */
import { expect, it } from 'vitest'
import { webIntegration } from '../../src/integration'
import { webKnowledgeUi } from '../../src/ui/index'

it('gives a key to the provider it was made for, and to no host by default', () => {
  const [key, ...others] = webIntegration.auth
  expect(others).toEqual([])
  expect(webIntegration.hosts).toEqual([])
  expect(webIntegration.ownership).toBe('org')
  const follows = key?.kind === 'api_key' ? key.follows : undefined
  expect(follows?.setting).toBe('provider')
  expect(
    Object.fromEntries(Object.entries(follows?.values ?? {}).map(([id, v]) => [id, v.hosts]))
  ).toEqual({
    tavily: ['api.tavily.com'],
    brave: ['api.search.brave.com'],
    exa: ['api.exa.ai'],
    serper: ['google.serper.dev'],
    firecrawl: ['api.firecrawl.dev'],
  })
})

it('keeps the old settings address for whoever may open the page it leads to', () => {
  // A tab with no `group` is what the kit takes for its unit's integration, and redirects.
  expect(webKnowledgeUi.settingsTabs()).toEqual([
    {
      id: 'web-search',
      label: 'Web search',
      content: null,
      guard: [{ feature: 'integrations' }, { action: 'manage', subject: 'Integration' }],
    },
  ])
})
