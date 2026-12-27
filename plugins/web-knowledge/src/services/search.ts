/** The provider an admin chose, as the running call sees it, and the check of its key. */
import type { IntegrationClient, IntegrationHealth } from '@rocketflare/kit-sdk/integrations'
import { WEB_SEARCH_PROVIDER_INFO, webSearchSettingsSchema } from '../contracts/index'
import { SEARCH_ADAPTERS, type SearchAdapter, WebSearchError } from './providers'

export interface ChosenSearch {
  readonly provider: keyof typeof SEARCH_ADAPTERS
  readonly name: string
  readonly keyUrl: string
  readonly adapter: SearchAdapter
  readonly maxResults: number
}

/** Read at each call, never kept: an admin may have chosen another provider since. */
export async function chosenSearch(
  client: Pick<IntegrationClient, 'settings'>
): Promise<ChosenSearch> {
  const { provider, maxResults } = webSearchSettingsSchema.parse(await client.settings())
  if (!provider) throw new WebSearchError('key_rejected', 'No search provider is chosen')
  return {
    provider,
    ...WEB_SEARCH_PROVIDER_INFO[provider],
    adapter: SEARCH_ADAPTERS[provider],
    maxResults: Number(maxResults),
  }
}

/**
 * Is the key good? Run when it is given, on Test, and hourly while nothing searches, so each
 * provider's check (`SearchAdapter.check`) is a request that searches nothing.
 */
export async function checkKey(client: IntegrationClient): Promise<IntegrationHealth> {
  try {
    const { adapter, name, keyUrl } = await chosenSearch(client)
    try {
      await adapter.check(client)
      return { ok: true }
    } catch (err) {
      if (!(err instanceof WebSearchError) || err.code !== 'key_rejected') throw err
      return {
        ok: false,
        code: err.code,
        message: `${name} did not accept this key. Copy it again from ${keyUrl} and reconnect.`,
        needsReconnect: true,
      }
    }
  } catch (err) {
    if (!(err instanceof WebSearchError)) throw err
    return { ok: false, code: err.code, message: `${err.message}. Try again in a few minutes.` }
  }
}
