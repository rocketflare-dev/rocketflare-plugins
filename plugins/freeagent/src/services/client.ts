/**
 * `FreeAgentClient`: FreeAgent's own rules over the kit's client for one connection.
 *
 * The kit's client (`ctx.integrations.client`) holds the token, refreshes it, pins the host, waits
 * out a short 429 and records the call. This adds what is FreeAgent's:
 *
 * - **Headers.** A `User-Agent` (FreeAgent answers 400 without one) and ALWAYS
 *   `X-Api-Version: 2026-09-01`, which opts into multiple attachments per explanation
 *   (`attachments[]`; the single `attachment` field goes on 1 Dec 2026).
 * - **Pagination.** `per_page=100` (the maximum) and the `Link` header's `rel="next"`.
 * - **Scope of a URL.** Every URL it fetches (a path, a resource URL a caller passed in, a `Link` it
 *   was handed) must be under this connection's `/v2/`. Anything else is refused before the request.
 * - **Errors.** Anything not OK is a `FreeAgentError` with a code and FreeAgent's own message.
 */
import type { IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { FREEAGENT_API_VERSION } from '../contracts/index'
import type { FreeAgentDeps } from './env'
import { asFreeAgentError, codeForStatus, FreeAgentError, freeagentErrorMessage } from './errors'

export const FREEAGENT_USER_AGENT = 'Rocketflare FreeAgent plugin (+https://rocketflare.dev)'
export const FREEAGENT_PER_PAGE = 100
/** A runaway `Link` chain is a bug upstream, not a reason to page forever. */
const MAX_PAGES = 500

/** What every request to FreeAgent carries beside the credential. */
export const FREEAGENT_HEADERS = {
  Accept: 'application/json',
  'User-Agent': FREEAGENT_USER_AGENT,
  'X-Api-Version': FREEAGENT_API_VERSION,
} as const

export type QueryValue = string | number | boolean | null | undefined
export type Query = Record<string, QueryValue>

/**
 * `<https://…?page=2>; rel="next", <…>; rel="last"` → `{ next, last }`. Pure. FreeAgent may quote
 * the relation with single quotes (`rel='next'`), and reading those as part of the name stopped
 * every list after its first page.
 */
export function parseLinkHeader(header: string | null): Record<string, string> {
  const links: Record<string, string> = {}
  if (!header) return links
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel=["']?([^"';]+)["']?/.exec(part.trim())
    if (match?.[1] && match[2]) links[match[2]] = match[1]
  }
  return links
}

export class FreeAgentClient {
  readonly baseUrl: string
  /** The kit's connection this client calls as: what a mirrored row is keyed to. */
  readonly connectionId: string
  /** `sandbox` or `production`: where the connection was made, whatever the config says now. */
  readonly environment: string | null
  readonly #origin: string
  readonly #client: IntegrationClient
  readonly #fetch: FreeAgentDeps['fetch']

  constructor(client: IntegrationClient, deps: FreeAgentDeps = {}) {
    if (!client.baseUrl) {
      // A connection that names no environment calls nowhere until it is made again.
      throw new FreeAgentError('needs_reconnect', 'FreeAgent has to be connected again')
    }
    this.baseUrl = client.baseUrl.replace(/\/+$/, '')
    this.connectionId = client.connection.id
    this.environment = client.environment
    this.#origin = new URL(this.baseUrl).origin
    this.#client = client
    this.#fetch = deps.fetch
  }

  /**
   * A path (`/v2/company`) or a full URL on this connection's host → a URL. Throws `bad_response`
   * for anything off-host: a resource URL is caller-supplied, and the token must never leave.
   */
  resolve(pathOrUrl: string, query: Query = {}): URL {
    let url: URL
    try {
      url = new URL(pathOrUrl, `${this.baseUrl}/`)
    } catch {
      throw new FreeAgentError('bad_response', `Not a FreeAgent URL: ${pathOrUrl}`)
    }
    if (url.origin !== this.#origin || !url.pathname.startsWith('/v2/')) {
      throw new FreeAgentError(
        'bad_response',
        `Refusing a URL outside this connection's FreeAgent API (${this.#origin}/v2/)`
      )
    }
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
    return url
  }

  /** True when `url` is a resource on this connection's API — for validating caller input. */
  owns(url: string): boolean {
    try {
      this.resolve(url)
      return true
    } catch {
      return false
    }
  }

  /** `resolve` has already held the URL to this connection's host. */
  async #send(url: URL, init: RequestInit & { headers: Record<string, string> }) {
    if (!this.#fetch) return this.#client.fetch(url, init)
    const { access } = await this.#client.credentials()
    const headers = { ...init.headers, Authorization: `Bearer ${access}` }
    return this.#fetch(url.toString(), { ...init, headers, redirect: 'error' })
  }

  async request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    pathOrUrl: string,
    opts: { query?: Query; body?: unknown } = {}
  ): Promise<{ data: T; response: Response }> {
    const url = this.resolve(pathOrUrl, opts.query)
    const hasBody = opts.body !== undefined
    let response: Response
    let text: string
    try {
      response = await this.#send(url, {
        method,
        headers: { ...FREEAGENT_HEADERS, ...(hasBody && { 'Content-Type': 'application/json' }) },
        ...(hasBody && { body: JSON.stringify(opts.body) }),
      })
      text = await response.text()
    } catch (err) {
      throw asFreeAgentError(err)
    }
    let body: unknown = null
    if (text) {
      try {
        body = JSON.parse(text)
      } catch {
        if (response.ok) {
          throw new FreeAgentError('bad_response', 'FreeAgent answered with something not JSON', {
            status: response.status,
          })
        }
      }
    }
    if (!response.ok) {
      const message =
        freeagentErrorMessage(body) ?? `FreeAgent answered ${response.status} for ${method}`
      throw new FreeAgentError(codeForStatus(response.status), message, { status: response.status })
    }
    return { data: body as T, response }
  }

  async get<T = unknown>(pathOrUrl: string, query?: Query): Promise<T> {
    return (await this.request<T>('GET', pathOrUrl, { query })).data
  }

  async post<T = unknown>(pathOrUrl: string, body: unknown): Promise<T> {
    return (await this.request<T>('POST', pathOrUrl, { body })).data
  }

  async put<T = unknown>(pathOrUrl: string, body: unknown): Promise<T> {
    return (await this.request<T>('PUT', pathOrUrl, { body })).data
  }

  async delete(pathOrUrl: string): Promise<void> {
    await this.request('DELETE', pathOrUrl)
  }

  /**
   * Every page of a list endpoint, one array per page. `key` is the list's root element
   * (`bank_transactions`). Follows `Link: rel="next"` through `resolve`, so a next link pointing
   * anywhere else stops the walk with an error rather than being followed.
   */
  async *pages<T = unknown>(path: string, key: string, query: Query = {}): AsyncGenerator<T[]> {
    let next: string | null = this.resolve(path, {
      per_page: FREEAGENT_PER_PAGE,
      ...query,
    }).toString()
    for (let page = 0; next && page < MAX_PAGES; page++) {
      const { data, response }: { data: unknown; response: Response } = await this.request(
        'GET',
        next
      )
      const items = (data as Record<string, unknown> | null)?.[key]
      if (!Array.isArray(items)) {
        throw new FreeAgentError('bad_response', `FreeAgent's ${path} answer has no "${key}" list`)
      }
      yield items as T[]
      next = parseLinkHeader(response.headers.get('Link')).next ?? null
    }
  }

  /** Every item of a list endpoint, all pages. For small lists; the sync walks `pages`. */
  async all<T = unknown>(path: string, key: string, query: Query = {}): Promise<T[]> {
    const out: T[] = []
    for await (const page of this.pages<T>(path, key, query)) out.push(...page)
    return out
  }
}
