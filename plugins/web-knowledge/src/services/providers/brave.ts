/** Brave Search: `GET /res/v1/web/search`. Snippets only, no extraction. */
import { hit, hits, keyAccepted, path, providerJson, type SearchAdapter } from './types'

const SEARCH = 'https://api.search.brave.com/res/v1/web/search'
const NAME = 'Brave Search'

export const brave: SearchAdapter = {
  async search(client, query, maxResults) {
    const url = new URL(SEARCH)
    url.searchParams.set('q', query)
    url.searchParams.set('count', String(maxResults))
    const body = await providerJson(client, NAME, url.toString(), {
      headers: { accept: 'application/json' },
    })
    return hits(path(body, 'web', 'results'), r =>
      hit({ title: r.title, url: r.url, snippet: r.description, publishedAt: r.page_age ?? r.age })
    )
  },
  /** It has no account call: a search with no words. */
  check: client => keyAccepted(client, NAME, SEARCH, { headers: { accept: 'application/json' } }),
}
