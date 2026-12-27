/**
 * What `FreeAgentClient` adds to the kit's client: FreeAgent's headers, `Link` pagination, the refusal
 * of a URL that is not this connection's, and the error mapping. No database, no network. Tokens,
 * refresh and rate limits are the kit's, and tested there.
 */
import { IntegrationError, NotConnectedError } from '@rocketflare/kit-sdk/integrations'
import { fakeVendor, type VendorRoutes } from '@rocketflare/kit-testkit/integrations'
import { describe, expect, it } from 'vitest'
import { FreeAgentClient, parseLinkHeader } from '../../src/services/client'
import { asFreeAgentError, FreeAgentError } from '../../src/services/errors'

const BASE = 'https://api.sandbox.freeagent.com'

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  })
}

function over(routes: VendorRoutes) {
  const vendor = fakeVendor({ hosts: [new URL(BASE).hostname], routes })
  const c = new FreeAgentClient(
    vendor.client('system:test', { baseUrl: BASE, environment: 'sandbox' })
  )
  return { c, vendor }
}

it('parses Link headers, however FreeAgent quotes the relation', () => {
  expect(
    parseLinkHeader(
      `<${BASE}/v2/contacts?page=2&per_page=100>; rel="next", <${BASE}/v2/contacts?page=5>; rel="last"`
    )
  ).toEqual({
    next: `${BASE}/v2/contacts?page=2&per_page=100`,
    last: `${BASE}/v2/contacts?page=5`,
  })
  expect(parseLinkHeader(null)).toEqual({})
  expect(
    parseLinkHeader(
      `<${BASE}/v2/bank_transactions?page=2>; rel='next', <${BASE}/x?page=9>; rel=last`
    )
  ).toEqual({ next: `${BASE}/v2/bank_transactions?page=2`, last: `${BASE}/x?page=9` })
})

describe('requests', () => {
  it('always send the API version and a user agent, without which FreeAgent answers 400', async () => {
    const { c, vendor } = over({ '/v2/company': { company: { name: 'x' } } })
    await c.get('/v2/company')
    expect(vendor.calls[0]?.headers.get('X-Api-Version')).toBe('2026-09-01')
    expect(vendor.calls[0]?.headers.get('User-Agent')).toBeTruthy()
  })

  it('map FreeAgent errors to codes with FreeAgent’s message', async () => {
    const { c } = over({
      'POST /v2/bills': () =>
        json({ errors: [{ message: 'Gross value is not a number' }] }, { status: 422 }),
      '/v2/company': () => new Response('oops', { status: 503 }),
    })
    await expect(c.post('/v2/bills', {})).rejects.toMatchObject({
      code: 'validation',
      status: 422,
      message: 'Gross value is not a number',
    })
    await expect(c.get('/v2/company')).rejects.toMatchObject({ code: 'upstream' })
  })

  it('give what the kit’s client throws a code of this plugin', () => {
    expect(
      asFreeAgentError(new IntegrationError('rate_limited', 'x', { retryAfterSeconds: 9 }))
    ).toMatchObject({ code: 'rate_limited', retryAfterSeconds: 9 })
    expect(asFreeAgentError(new NotConnectedError('Ask an admin.'))).toMatchObject({
      code: 'not_connected',
      message: 'Ask an admin.',
    })
    expect(asFreeAgentError(new IntegrationError('needs_reconnect', 'x')).code).toBe(
      'needs_reconnect'
    )
    expect(asFreeAgentError(new TypeError('fetch failed')).code).toBe('network')
  })

  it('never leave the connection’s own environment', async () => {
    const { c, vendor } = over({})
    await expect(c.get('https://evil.example/v2/company')).rejects.toBeInstanceOf(FreeAgentError)
    await expect(c.get('https://api.freeagent.com/v2/company')).rejects.toMatchObject({
      code: 'bad_response',
    })
    expect(c.owns(`${BASE}/v2/bank_transactions/1`)).toBe(true)
    expect(c.owns(`${BASE}/elsewhere`)).toBe(false)
    expect(vendor.calls).toHaveLength(0)
  })
})

describe('pagination', () => {
  it("asks for 100 a page and follows rel='next' until it runs out", async () => {
    const { c, vendor } = over({
      '/v2/contacts': ({ url }: { url: URL }) => {
        const page = Number(url.searchParams.get('page') ?? '1')
        const next = `<${BASE}/v2/contacts?page=${page + 1}&per_page=100>; rel='next'`
        return json(
          { contacts: [{ url: `${BASE}/v2/contacts/${page}` }] },
          { headers: page < 3 ? { Link: next } : {} }
        )
      },
    })
    const all = await c.all<{ url: string }>('/v2/contacts', 'contacts', { view: 'all' })
    expect(all.map(x => x.url.split('/').pop())).toEqual(['1', '2', '3'])
    expect(vendor.calls[0]?.url.searchParams.get('per_page')).toBe('100')
    expect(vendor.calls[0]?.url.searchParams.get('view')).toBe('all')
  })

  it('stops at a next link pointing off-host', async () => {
    const { c } = over({
      '/v2/contacts': () =>
        json(
          { contacts: [] },
          { headers: { Link: '<https://evil.example/v2/contacts?page=2>; rel="next"' } }
        ),
    })
    await expect(c.all('/v2/contacts', 'contacts')).rejects.toMatchObject({ code: 'bad_response' })
  })
})
