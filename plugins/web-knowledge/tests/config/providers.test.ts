/**
 * The provider adapters and the page fetcher, with no database and no network: each adapter is
 * handed a fake client, so these pin the request each provider is sent, the normalisation of what
 * comes back, and the status → error-code mapping the tools' hints depend on. Where a key goes is the
 * integration's to say and the kit's to hold: `tests/api/web-search.test.ts`.
 */
import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import { describe, expect, it, vi } from 'vitest'
import { fetchPageDirect, guardUrl, htmlToText, titleOf } from '../../src/services/fetch-page'
import { SEARCH_ADAPTERS, WebSearchError } from '../../src/services/providers'

type Captured = { url: string; init: RequestInit | undefined }

/** What an adapter calls through, answering every request with `body`. */
function fakeClient(body: unknown, status = 200) {
  const calls: Captured[] = []
  const client = {
    async fetch(input: string | URL, init?: RequestInit) {
      calls.push({ url: String(input), init })
      return Response.json(body, { status })
    },
  }
  return { client, calls }
}

const refuses = (error: unknown) => ({
  fetch: async (): Promise<Response> => {
    throw error
  },
})
const bodyOf = (c: Captured | undefined) => JSON.parse(String(c?.init?.body))

describe('search adapters', () => {
  it('tavily', async () => {
    const { client, calls } = fakeClient({
      results: [
        { title: 'T', url: 'https://t.example', content: 'snip', published_date: '2026-01-01' },
      ],
    })
    const hits = await SEARCH_ADAPTERS.tavily.search(client, 'q', 4)
    expect(calls[0]?.url).toBe('https://api.tavily.com/search')
    expect(bodyOf(calls[0])).toMatchObject({ query: 'q', max_results: 4 })
    expect(hits).toEqual([
      { title: 'T', url: 'https://t.example', snippet: 'snip', publishedAt: '2026-01-01' },
    ])
  })

  it('brave', async () => {
    const { client, calls } = fakeClient({
      web: { results: [{ title: 'B', url: 'https://b.example', description: 'd', page_age: 'x' }] },
    })
    const hits = await SEARCH_ADAPTERS.brave.search(client, 'hello world', 2)
    const url = new URL(calls[0]?.url ?? '')
    expect(url.origin + url.pathname).toBe('https://api.search.brave.com/res/v1/web/search')
    expect(url.searchParams.get('q')).toBe('hello world')
    expect(url.searchParams.get('count')).toBe('2')
    expect(hits[0]).toMatchObject({ title: 'B', url: 'https://b.example', snippet: 'd' })
  })

  it('exa joins highlights into the snippet', async () => {
    const { client, calls } = fakeClient({
      results: [{ title: 'E', url: 'https://e.example', highlights: ['one', 'two'] }],
    })
    const hits = await SEARCH_ADAPTERS.exa.search(client, 'q', 3)
    expect(calls[0]?.url).toBe('https://api.exa.ai/search')
    expect(bodyOf(calls[0])).toMatchObject({ query: 'q', numResults: 3 })
    expect(hits[0]?.snippet).toBe('one … two')
  })

  it('serper', async () => {
    const { client, calls } = fakeClient({
      organic: [{ title: 'S', link: 'https://s.example', snippet: 's' }],
    })
    const hits = await SEARCH_ADAPTERS.serper.search(client, 'q', 5)
    expect(calls[0]?.url).toBe('https://google.serper.dev/search')
    expect(bodyOf(calls[0])).toEqual({ q: 'q', num: 5 })
    expect(hits[0]).toMatchObject({ url: 'https://s.example', snippet: 's' })
  })

  it('firecrawl reads v2 `data.web` and v1 `data`', async () => {
    const v2 = fakeClient({
      data: { web: [{ title: 'F', url: 'https://f.example', description: 'f' }] },
    })
    expect(await SEARCH_ADAPTERS.firecrawl.search(v2.client, 'q', 1)).toHaveLength(1)
    expect(v2.calls[0]?.url).toBe('https://api.firecrawl.dev/v2/search')
    const v1 = fakeClient({ data: [{ title: 'F', url: 'https://f.example' }] })
    expect(await SEARCH_ADAPTERS.firecrawl.search(v1.client, 'q', 1)).toHaveLength(1)
  })

  it('drops hits with no URL', async () => {
    const { client } = fakeClient({
      organic: [{ title: 'no link' }, { link: 'https://ok.example' }],
    })
    const hits = await SEARCH_ADAPTERS.serper.search(client, 'q', 5)
    expect(hits).toEqual([{ title: 'https://ok.example', url: 'https://ok.example', snippet: '' }])
  })

  it.each([
    [401, 'key_rejected'],
    [403, 'key_rejected'],
    [429, 'rate_limited'],
    [500, 'provider_error'],
  ] as const)('HTTP %i → %s on every provider', async (status, code) => {
    for (const adapter of Object.values(SEARCH_ADAPTERS)) {
      const { client } = fakeClient({}, status)
      await expect(adapter.search(client, 'q', 1)).rejects.toMatchObject({ code })
    }
  })

  it('reads a bad key from the body when the status does not say so (Brave: 422)', async () => {
    const { client } = fakeClient(
      { error: { code: 'SUBSCRIPTION_TOKEN_INVALID', status: 422 }, type: 'ErrorResponse' },
      422
    )
    await expect(SEARCH_ADAPTERS.brave.search(client, 'q', 1)).rejects.toMatchObject({
      code: 'key_rejected',
    })
    const other = fakeClient({ error: { code: 'VALIDATION', detail: 'q too long' } }, 422)
    await expect(SEARCH_ADAPTERS.brave.search(other.client, 'q', 1)).rejects.toMatchObject({
      code: 'provider_error',
    })
  })

  it.each([
    ['rate_limited', 'rate_limited'],
    ['timeout', 'timeout'],
    ['needs_reconnect', 'key_rejected'],
    ['request_failed', 'provider_error'],
    ['host_not_allowed', 'provider_error'],
  ] as const)('the client’s own %s is %s, in words that name the provider', async (from, code) => {
    const search = SEARCH_ADAPTERS.tavily.search(
      refuses(new IntegrationError(from, 'x')) as never,
      'q',
      1
    )
    await expect(search).rejects.toBeInstanceOf(WebSearchError)
    await expect(search).rejects.toMatchObject({ code, message: expect.stringMatching(/^Tavily/) })
  })

  it.each([402, 432])('HTTP %i, no credit left, is a spent quota', async status => {
    const { client } = fakeClient({}, status)
    await expect(SEARCH_ADAPTERS.tavily.search(client, 'q', 1)).rejects.toMatchObject({
      code: 'rate_limited',
    })
  })
})

/** Each check, and what the provider answered a key that was nobody's on 2026-12-27. */
const CHECKS = [
  ['tavily', 'GET https://api.tavily.com/usage', 401, { detail: { error: 'Unauthorized' } }],
  [
    'brave',
    'GET https://api.search.brave.com/res/v1/web/search',
    422,
    { error: { code: 'SUBSCRIPTION_TOKEN_INVALID' } },
  ],
  ['exa', 'POST https://api.exa.ai/search', 401, { tag: 'INVALID_API_KEY' }],
  ['serper', 'POST https://google.serper.dev/search', 403, { message: 'Unauthorized.' }],
  ['firecrawl', 'GET https://api.firecrawl.dev/v2/team/credit-usage', 401, { success: false }],
] as const

describe.each(CHECKS)('the check of a key with %s', (provider, request, status, refusal) => {
  const check = (answer: number, body: unknown) => {
    const { client, calls } = fakeClient(body, answer)
    return { done: SEARCH_ADAPTERS[provider].check(client), calls }
  }

  it('is one request that searches nothing', async () => {
    const { done, calls } = check(200, {})
    await expect(done).resolves.toBeUndefined()
    expect(calls.map(c => `${c.init?.method ?? 'GET'} ${c.url}`)).toEqual([request])
    if (calls[0]?.init?.body) expect(bodyOf(calls[0])).toEqual({})
  })

  it('refuses the key the provider refuses', async () => {
    await expect(check(status, refusal).done).rejects.toMatchObject({ code: 'key_rejected' })
  })

  it('takes "your request is incomplete" and "no credit left" as a good key', async () => {
    for (const answer of [400, 422, 402]) {
      await expect(check(answer, { error: 'query is required' }).done).resolves.toBeUndefined()
    }
  })

  it('does not take an outage, a missing page or a rate limit for an answer', async () => {
    for (const answer of [404, 429, 500]) {
      await expect(check(answer, {}).done).rejects.toBeInstanceOf(WebSearchError)
    }
  })
})

describe('extract adapters', () => {
  it('tavily answers raw_content, and a failed result is an error', async () => {
    const ok = fakeClient({ results: [{ url: 'https://x.example', raw_content: '# Hi' }] })
    expect(await SEARCH_ADAPTERS.tavily.extract?.(ok.client, 'https://x.example')).toEqual({
      url: 'https://x.example',
      content: '# Hi',
    })
    const failed = fakeClient({ results: [], failed_results: [{ url: 'u', error: 'blocked' }] })
    await expect(
      SEARCH_ADAPTERS.tavily.extract?.(failed.client, 'https://x.example')
    ).rejects.toThrow(/blocked/)
  })

  it('firecrawl answers data.markdown', async () => {
    const { client, calls } = fakeClient({ data: { markdown: 'md', metadata: { title: 'T' } } })
    expect(await SEARCH_ADAPTERS.firecrawl.extract?.(client, 'https://x.example')).toEqual({
      url: 'https://x.example',
      content: 'md',
      title: 'T',
    })
    expect(calls[0]?.url).toBe('https://api.firecrawl.dev/v2/scrape')
  })

  it('brave and serper have no extraction', () => {
    expect(SEARCH_ADAPTERS.brave.extract).toBeUndefined()
    expect(SEARCH_ADAPTERS.serper.extract).toBeUndefined()
  })
})

describe('guardUrl', () => {
  it.each([
    'http://localhost/',
    'http://LOCALHOST./x',
    'http://api.localhost/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://0x7f.0.0.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://10.0.0.5/',
    'http://router/',
    'http://printer.local/',
    'http://db.internal/',
    'http://nas.lan/',
    'http://box.home.arpa/',
    'http://wiki.intranet/',
    'http://169.254.169.254/latest/meta-data/',
    'https://example.com:8443/',
    'ftp://example.com/',
    'file:///etc/passwd',
    'https://user:pw@example.com/',
    'not a url',
  ])('refuses %s', url => {
    expect(guardUrl(url).ok).toBe(false)
  })

  it.each(['https://example.com/a?b=c', 'http://news.example.co.uk:80/', 'https://x.example:443/'])(
    'allows %s',
    url => {
      expect(guardUrl(url).ok).toBe(true)
    }
  )
})

describe('fetchPageDirect', () => {
  it('re-checks every redirect hop, so a public page cannot bounce to localhost', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: 'http://localhost:8080/admin' } })
    ) as unknown as typeof globalThis.fetch
    await expect(
      fetchPageDirect('https://example.com/', { fetch, converter: null })
    ).rejects.toThrow(/localhost/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('follows a public redirect and converts HTML with the platform converter when there is one', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === 'https://example.com/'
        ? new Response(null, { status: 301, headers: { location: '/final' } })
        : new Response('<html><title>Hi</title><body><p>Body</p></body></html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          })
    ) as unknown as typeof globalThis.fetch
    const converter = { convert: vi.fn(async () => ({ format: 'markdown', data: '# Body' })) }
    const page = await fetchPageDirect('https://example.com/', { fetch, converter })
    expect(page).toEqual({ url: 'https://example.com/final', title: 'Hi', content: '# Body' })
  })

  it('falls back to plain text without a converter', async () => {
    const fetch = (async () =>
      new Response('<p>A &amp; B</p><script>evil()</script><p>C</p>', {
        headers: { 'content-type': 'text/html' },
      })) as unknown as typeof globalThis.fetch
    const page = await fetchPageDirect('https://example.com/', { fetch, converter: null })
    expect(page.content).toBe('A & B\nC')
  })

  it('checks every hop with the same guard, by hand, and carries nothing that names us', async () => {
    const seen: [string, RequestInit | undefined][] = []
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push([String(input), init])
      return seen.length === 1
        ? new Response(null, { status: 307, headers: { location: 'https://other.example.org/x' } })
        : new Response('ok', { headers: { 'content-type': 'text/plain' } })
    }) as typeof globalThis.fetch
    await fetchPageDirect('https://example.com/', { fetch, converter: null })
    expect(seen.map(([url]) => url)).toEqual([
      'https://example.com/',
      'https://other.example.org/x',
    ])
    for (const [, init] of seen) {
      expect(init?.redirect).toBe('manual')
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      expect([...new Headers(init?.headers).keys()].sort()).toEqual(['accept', 'user-agent'])
    }
  })

  it('gives up after five redirects', async () => {
    let hop = 0
    const fetch = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: `https://example.com/${++hop}` } })
    ) as unknown as typeof globalThis.fetch
    await expect(
      fetchPageDirect('https://example.com/', { fetch, converter: null })
    ).rejects.toThrow(/5 redirects/)
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('reads two megabytes of a page and no more', async () => {
    const chunk = new Uint8Array(500_000).fill(97)
    let pulled = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++
        controller.enqueue(chunk)
      },
    })
    const fetch = (async () =>
      new Response(endless, {
        headers: { 'content-type': 'text/plain' },
      })) as unknown as typeof globalThis.fetch
    const page = await fetchPageDirect('https://example.com/', { fetch, converter: null })
    expect(page.content).toHaveLength(2_000_000)
    expect(pulled).toBeLessThan(10)
  })

  it('says a page timed out when it did', async () => {
    const fetch = (async () => {
      throw new DOMException('too slow', 'TimeoutError')
    }) as unknown as typeof globalThis.fetch
    await expect(
      fetchPageDirect('https://example.com/', { fetch, converter: null })
    ).rejects.toMatchObject({ code: 'timeout' })
  })

  it('refuses a PDF where nothing can convert it', async () => {
    const fetch = (async () =>
      new Response('%PDF', {
        headers: { 'content-type': 'application/pdf' },
      })) as unknown as typeof globalThis.fetch
    await expect(
      fetchPageDirect('https://example.com/', { fetch, converter: null })
    ).rejects.toThrow(/PDF/)
  })

  it('refuses a binary type it cannot read', async () => {
    const fetch = (async () =>
      new Response('x', {
        headers: { 'content-type': 'image/png' },
      })) as unknown as typeof globalThis.fetch
    await expect(
      fetchPageDirect('https://example.com/', { fetch, converter: null })
    ).rejects.toThrow(/image\/png/)
  })
})

describe('page text extraction on a large page', () => {
  const size = 1_000_000
  const repeated = (fragment: string) => fragment.repeat(Math.floor(size / fragment.length))

  it.each([
    ['unclosed title tags', '<title>'],
    ['unclosed script tags', '<script>'],
    ['unclosed comments', '<!-- '],
    ['open angle brackets', '<'],
  ])('reads %s in one pass (more than one takes minutes, past any limit)', (_label, fragment) => {
    expect(() => {
      htmlToText(repeated(fragment))
      titleOf(repeated(fragment))
    }).not.toThrow()
  })

  it('finds a title only within the leading part of a page', () => {
    expect(titleOf(`<html><head><title>Near the top</title></head>`)).toBe('Near the top')
    expect(titleOf(`${' '.repeat(200_000)}<title>Too far down</title>`)).toBeUndefined()
  })

  it('keeps content that follows an unclosed non-content tag', () => {
    expect(htmlToText('<script>alert(1)')).toBe('alert(1)')
    expect(htmlToText('<head><title>T</title></head><p>Body text</p>')).toBe('Body text')
    expect(htmlToText('a < b > c <br>d')).toBe('a c\nd')
  })
})

describe('htmlToText', () => {
  it('keeps block breaks and decodes entities', () => {
    expect(htmlToText('<h1>T</h1><p>a&nbsp;b &#39;c&#x27;</p><style>x{}</style>')).toBe(
      "T\na b 'c'"
    )
  })
})
