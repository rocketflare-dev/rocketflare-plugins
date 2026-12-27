/**
 * The provider seam: one adapter per search API, each normalising to the same `SearchHit`.
 *
 * An adapter calls through the integration's client, which attaches the key where that provider
 * takes it and refuses any host but the provider's own: no adapter ever sees a key. Every failure is
 * a `WebSearchError` with a code the tool turns into a hint the model can act on: "the key was
 * rejected" means "tell the user", "rate limited" means "stop searching".
 */
import { type IntegrationClient, IntegrationError } from '@rocketflare/kit-sdk/integrations'

export interface SearchHit {
  title: string
  url: string
  snippet: string
  /** ISO date or the provider's own relative age ("2 days ago"), when it gives one. */
  publishedAt?: string
}

export interface ExtractedPage {
  url: string
  title?: string
  /** Markdown or plain text. */
  content: string
}

export type WebSearchErrorCode = 'key_rejected' | 'rate_limited' | 'timeout' | 'provider_error'

export class WebSearchError extends Error {
  constructor(
    readonly code: WebSearchErrorCode,
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'WebSearchError'
  }
}

/** What an adapter calls the provider with. */
export type ProviderClient = Pick<IntegrationClient, 'fetch'>

export interface SearchAdapter {
  search(client: ProviderClient, query: string, maxResults: number): Promise<SearchHit[]>
  /** Present only where the provider can fetch a page for us. */
  extract?(client: ProviderClient, url: string): Promise<ExtractedPage>
  /** Resolves when the provider accepts the key; the cheapest request that says so. */
  check(client: ProviderClient): Promise<void>
}

const INVALID_KEY_RE = /token_invalid|invalid[ _-]?(api[ _-]?)?(key|token)|unauthori[sz]ed/i
const SNIPPET_MAX_CHARS = 1_000
/** The account behind a good key has no credit left (Tavily answers 432, the others 402). */
const NO_CREDIT = new Set([402, 432])

function notAnswered(err: unknown, name: string): WebSearchError {
  const code = err instanceof IntegrationError ? err.code : null
  if (code === 'rate_limited') {
    return new WebSearchError('rate_limited', `${name} rate limit or quota reached`, 429)
  }
  if (code === 'needs_reconnect' || code === 'credential_missing' || code === 'not_connected') {
    return new WebSearchError('key_rejected', `${name} needs a new key`)
  }
  if (code === 'timeout') {
    return new WebSearchError('timeout', `${name} did not answer in time`)
  }
  return new WebSearchError('provider_error', `${name} could not be reached`)
}

/**
 * One provider request, and its status → code. `name` goes into the messages because the
 * model relays them to a person who needs to know WHICH service said no.
 */
async function answer(
  client: ProviderClient,
  name: string,
  url: string,
  init: RequestInit
): Promise<Response> {
  const res = await client.fetch(url, init).catch((err: unknown) => {
    throw notAnswered(err, name)
  })
  if (res.status === 401 || res.status === 403) {
    throw new WebSearchError('key_rejected', `${name} rejected the API key`, res.status)
  }
  if (res.status === 429 || NO_CREDIT.has(res.status)) {
    throw new WebSearchError('rate_limited', `${name} rate limit or quota reached`, res.status)
  }
  if (!res.ok) {
    // Not every provider says "bad key" with a 401: Brave answers 422 `SUBSCRIPTION_TOKEN_INVALID`.
    // The body is the only place that says so, and the hint the model gets depends on it.
    const detail = await res.text().catch(() => '')
    if (INVALID_KEY_RE.test(detail)) {
      throw new WebSearchError('key_rejected', `${name} rejected the API key`, res.status)
    }
    throw new WebSearchError('provider_error', `${name} answered HTTP ${res.status}`, res.status)
  }
  return res
}

export async function providerJson(
  client: ProviderClient,
  name: string,
  url: string,
  init: RequestInit
): Promise<unknown> {
  const res = await answer(client, name, url, init)
  try {
    return await res.json()
  } catch {
    throw new WebSearchError('provider_error', `${name} answered something that is not JSON`)
  }
}

/**
 * Resolves when the provider lets the key past. All five look at the key before they read the rest
 * of a request (seen 2026-12-27), so a request that names no search, refused for that, proves the
 * key and searches nothing. An account with no credit left has a good key too.
 */
export async function keyAccepted(
  client: ProviderClient,
  name: string,
  url: string,
  init: RequestInit
): Promise<void> {
  try {
    await (await answer(client, name, url, init)).body?.cancel()
  } catch (err) {
    const { code, status = 0 } = err as WebSearchError
    const refusedTheRequest = code === 'provider_error' && (status === 400 || status === 422)
    if (!refusedTheRequest && !NO_CREDIT.has(status)) throw err
  }
}

export const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

/** Keep a hit only when it has a URL; trim the snippet to what a model can use. */
export function hit(input: {
  title?: unknown
  url?: unknown
  snippet?: unknown
  publishedAt?: unknown
}): SearchHit | null {
  if (typeof input.url !== 'string' || input.url.length === 0) return null
  const snippet = typeof input.snippet === 'string' ? input.snippet.trim() : ''
  return {
    title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : input.url,
    url: input.url,
    snippet:
      snippet.length > SNIPPET_MAX_CHARS ? `${snippet.slice(0, SNIPPET_MAX_CHARS)}…` : snippet,
    ...(typeof input.publishedAt === 'string' &&
      input.publishedAt && { publishedAt: input.publishedAt }),
  }
}

export function hits(items: unknown, map: (item: Record<string, unknown>) => SearchHit | null) {
  if (!Array.isArray(items)) return []
  return items
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map(map)
    .filter((h): h is SearchHit => h !== null)
}

/** Read `obj.a.b.c` from an unknown JSON body without a cascade of casts. */
export function path(obj: unknown, ...keys: string[]): unknown {
  let cur = obj
  for (const key of keys) {
    if (typeof cur !== 'object' || cur === null) return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}
