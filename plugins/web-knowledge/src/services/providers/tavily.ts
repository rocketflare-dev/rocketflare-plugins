/** Tavily: `POST /search` and `POST /extract`. https://docs.tavily.com */
import {
  hit,
  hits,
  keyAccepted,
  path,
  postJson,
  providerJson,
  type SearchAdapter,
  WebSearchError,
} from './types'

const BASE = 'https://api.tavily.com'

export const tavily: SearchAdapter = {
  async search(client, query, maxResults) {
    const body = await providerJson(
      client,
      'Tavily',
      `${BASE}/search`,
      postJson({ query, max_results: maxResults, search_depth: 'basic' })
    )
    return hits(path(body, 'results'), r =>
      hit({ title: r.title, url: r.url, snippet: r.content, publishedAt: r.published_date })
    )
  },
  async extract(client, url) {
    const body = await providerJson(
      client,
      'Tavily',
      `${BASE}/extract`,
      postJson({ urls: [url], format: 'markdown' })
    )
    const first = path(body, 'results', '0')
    const content = path(first, 'raw_content')
    if (typeof content !== 'string') {
      const reason = path(body, 'failed_results', '0', 'error')
      throw new WebSearchError(
        'provider_error',
        `Tavily could not extract the page${typeof reason === 'string' ? `: ${reason}` : ''}`
      )
    }
    return { url, content }
  },
  /** What the key has used: no search is made. */
  check: client => keyAccepted(client, 'Tavily', `${BASE}/usage`, {}),
}
