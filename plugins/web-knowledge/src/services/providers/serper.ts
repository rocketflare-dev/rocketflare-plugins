/** Serper (Google results): `POST google.serper.dev/search`. Snippets only. */
import { hit, hits, keyAccepted, path, postJson, providerJson, type SearchAdapter } from './types'

const SEARCH = 'https://google.serper.dev/search'

export const serper: SearchAdapter = {
  async search(client, query, maxResults) {
    const body = await providerJson(
      client,
      'Serper',
      SEARCH,
      postJson({ q: query, num: maxResults })
    )
    return hits(path(body, 'organic'), r =>
      hit({ title: r.title, url: r.link, snippet: r.snippet, publishedAt: r.date })
    )
  },
  /** It documents no account call: a search with no words. */
  check: client => keyAccepted(client, 'Serper', SEARCH, postJson({})),
}
