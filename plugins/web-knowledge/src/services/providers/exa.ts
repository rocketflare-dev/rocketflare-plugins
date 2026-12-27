/** Exa: `POST /search` (with highlights) and `POST /contents`. https://exa.ai/docs */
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

const BASE = 'https://api.exa.ai'

function snippetOf(r: Record<string, unknown>): unknown {
  const highlights = r.highlights
  if (Array.isArray(highlights) && highlights.length > 0) return highlights.join(' … ')
  return r.summary ?? r.text
}

export const exa: SearchAdapter = {
  async search(client, query, maxResults) {
    const body = await providerJson(
      client,
      'Exa',
      `${BASE}/search`,
      postJson({
        query,
        numResults: maxResults,
        type: 'auto',
        contents: { highlights: true },
      })
    )
    return hits(path(body, 'results'), r =>
      hit({ title: r.title, url: r.url, snippet: snippetOf(r), publishedAt: r.publishedDate })
    )
  },
  async extract(client, url) {
    const body = await providerJson(
      client,
      'Exa',
      `${BASE}/contents`,
      postJson({ urls: [url], text: true })
    )
    const first = path(body, 'results', '0')
    const content = path(first, 'text')
    if (typeof content !== 'string') {
      throw new WebSearchError('provider_error', 'Exa returned no contents for the page')
    }
    const title = path(first, 'title')
    return { url, content, ...(typeof title === 'string' && { title }) }
  },
  /** Its account call wants another kind of key: a search with no words. */
  check: client => keyAccepted(client, 'Exa', `${BASE}/search`, postJson({})),
}
