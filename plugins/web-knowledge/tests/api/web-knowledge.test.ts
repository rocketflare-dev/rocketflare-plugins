/**
 * The plugin's engine on real Postgres: the update rules as a pure function, and the per-tenant
 * tool gate — a tenant that has not turned web search on is offered no web tools at all. Its rows
 * are written through the settings service; what the routes do with them is
 * `routes/web-knowledge.test.ts`.
 *
 * Outbound calls go through an injected `fetch`, so nothing here reaches a provider and no global
 * is stubbed.
 */

import { toolCtx } from '@rocketflare/kit-sdk/ai'
import { createTestTenant, setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import { makeAgentToolContext, makeToolCtx } from '@rocketflare/kit-testkit/unit'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { UpdateWebSearchSettings } from '../../src/contracts/index'
import { webKnowledgeEngine } from '../../src/server'
import { loadRow, nextSettings, saveSettings } from '../../src/services/settings'
import { FETCH_PAGE_TOOL, fetchPageTool } from '../../src/tools/fetch-page'
import { WEB_SEARCH_TOOL, webSearchTool } from '../../src/tools/web-search'
import { webTools } from '../../src/tools/web-tools'

const db = setupTestDatabase()
const ALLOWED = { web_search: 'allow', fetch_page: 'allow' } as const

let tenantId: string
let otherTenantId: string

/** What a PUT of `body` saves, through the same rules and the same sealing. */
async function put(tenant: string, body: UpdateWebSearchSettings) {
  const { config } = makeToolCtx({ db, tenantId: tenant })
  return saveSettings(db, config, tenant, null, nextSettings(await loadRow(db, tenant), body))
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  otherTenantId = (await createTestTenant(db)).id
  // The state the settings routes leave behind: one organisation searching on Brave, the other
  // with an Exa key saved and search deliberately left off.
  await put(tenantId, {
    provider: 'brave',
    apiKey: 'brave-secret-123',
    enabled: true,
    maxResults: 3,
  })
  await put(otherTenantId, { provider: 'exa', apiKey: 'exa-other', enabled: false })
})

describe('nextSettings (the update rules)', () => {
  const existing = {
    id: '00000000-0000-4000-8000-000000000001',
    tenantId: '00000000-0000-4000-8000-000000000002',
    enabled: true,
    provider: 'tavily',
    apiKeyEnc: 'sealed',
    maxResults: 5,
    tools: {},
    updatedByUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }

  it('keeps the key when it is omitted', () => {
    expect(nextSettings(existing, { maxResults: 2 })).toMatchObject({
      key: { kind: 'keep' },
      hasKey: true,
      enabled: true,
      maxResults: 2,
    })
  })

  it('clears it on null, and on a provider change with no new key', () => {
    expect(nextSettings(existing, { apiKey: null }).key).toEqual({ kind: 'clear' })
    expect(nextSettings(existing, { provider: 'brave' })).toMatchObject({
      key: { kind: 'clear' },
      hasKey: false,
    })
  })

  it('turns search on with the first key, unless told not to', () => {
    const off = { ...existing, enabled: false, apiKeyEnc: null }
    expect(nextSettings(undefined, { apiKey: 'k' }).enabled).toBe(true)
    expect(nextSettings(off, { apiKey: 'k' }).enabled).toBe(true)
    expect(nextSettings(off, { apiKey: 'k', enabled: false }).enabled).toBe(false)
  })

  it('keeps a deliberate "off" when a key is replaced, on any provider', () => {
    const off = { ...existing, enabled: false }
    expect(nextSettings(off, { apiKey: 'new' }).enabled).toBe(false)
    expect(nextSettings(off, { provider: 'exa', apiKey: 'new' }).enabled).toBe(false)
  })

  it('sets a new key with a provider change', () => {
    expect(nextSettings(existing, { provider: 'exa', apiKey: 'k' })).toMatchObject({
      provider: 'exa',
      key: { kind: 'set', apiKey: 'k' },
      hasKey: true,
    })
  })
})

describe('agent tools', () => {
  async function toolsFor(tenant: string) {
    const raw = makeAgentToolContext({ db, tenantId: tenant })
    return (await webKnowledgeEngine.tools(raw)).map(t => t.name)
  }

  it('are offered to a tenant with search on and a key, and to nobody else', async () => {
    expect(await toolsFor(tenantId)).toEqual([WEB_SEARCH_TOOL, FETCH_PAGE_TOOL])
    // The other tenant saved a key and explicitly left search off.
    expect(await toolsFor(otherTenantId)).toEqual([])
  })

  it('stop being offered once search is turned off', async () => {
    await put(tenantId, { enabled: false })
    expect(await toolsFor(tenantId)).toEqual([])
    await put(tenantId, { enabled: true })
  })

  it('follow the admin’s choice for each: asked first, or not offered', async () => {
    const offered = async (tenant: string) =>
      webKnowledgeEngine.tools(makeAgentToolContext({ db, tenantId: tenant }))
    for (const tool of await offered(tenantId)) expect(tool.requiresApproval).toBeUndefined()

    await put(tenantId, { tools: { web_search: 'ask' } })
    const [search, page] = await offered(tenantId)
    expect(search).toMatchObject({ requiresApproval: true, onReject: 'tell_model' })
    expect(page?.requiresApproval).toBeUndefined()

    // The other choice stays, and the source rule is there whatever is chosen.
    await put(tenantId, { tools: { fetch_page: 'off' } })
    expect(await toolsFor(tenantId)).toEqual([WEB_SEARCH_TOOL])
    expect((await offered(tenantId))[0]?.requiresApproval).toBe(true)
    await put(tenantId, { tools: { fetch_page: 'ask' } })
    expect((await offered(tenantId))[1]).toMatchObject({
      requiresApproval: true,
      egressGuard: { urlInput: 'url', urlFrom: ['user', WEB_SEARCH_TOOL] },
    })
    await put(tenantId, { tools: ALLOWED })
  })

  it('web_search opens the key only at call time and answers normalised hits', async () => {
    const ctx = makeToolCtx({ db, tenantId })
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('api.search.brave.com')
      expect(new Headers(init?.headers).get('x-subscription-token')).toBe('brave-secret-123')
      return Response.json({
        web: { results: [{ title: 'Workers', url: 'https://w.example.com', description: 'Edge' }] },
      })
    })
    const search = { provider: 'brave' as const, maxResults: 3, apiKeyEnc: '' }
    search.apiKeyEnc = (await loadRow(db, tenantId))?.apiKeyEnc ?? ''
    const tool = webSearchTool(ctx, search, { fetch })
    expect(fetch).not.toHaveBeenCalled()
    const out = JSON.parse(await (tool.handler as (i: unknown) => Promise<string>)({ query: 'x' }))
    expect(out.results).toEqual([
      { title: 'Workers', url: 'https://w.example.com', snippet: 'Edge' },
    ])
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get('count')).toBe('3')
  })

  it('web_search turns a rejected key into a hint to tell the user', async () => {
    const ctx = makeToolCtx({ db, tenantId })
    const apiKeyEnc = (await loadRow(db, tenantId))?.apiKeyEnc ?? ''
    const tool = webSearchTool(
      ctx,
      { provider: 'brave', maxResults: 3, apiKeyEnc },
      { fetch: async () => new Response('no', { status: 401 }) }
    )
    const out = JSON.parse(await (tool.handler as (i: unknown) => Promise<string>)({ query: 'x' }))
    expect(out).toMatchObject({ error: 'web_key_rejected', hint: expect.stringContaining('admin') })
  })

  it('fetch_page refuses a private URL without making a request', async () => {
    const ctx = makeToolCtx({ db, tenantId })
    const fetch = vi.fn()
    const tool = fetchPageTool(ctx, { provider: 'brave', maxResults: 3, apiKeyEnc: 'x' }, { fetch })
    const out = JSON.parse(
      await (tool.handler as (i: unknown) => Promise<string>)({ url: 'http://localhost:5432/' })
    )
    expect(out.error).toBe('web_url_refused')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('declares its egress answers: a source rule on fetch_page, an acceptance on web_search', async () => {
    const ctx = makeToolCtx({ db, tenantId })
    const search = { provider: 'brave' as const, maxResults: 3, apiKeyEnc: 'x', tools: ALLOWED }
    const tools = webTools(ctx, search, vi.fn())
    const page = tools.find(t => t.name === FETCH_PAGE_TOOL)
    const found = tools.find(t => t.name === WEB_SEARCH_TOOL)
    // The kit judges every fetch_page call against the run's or chat's own transcript: a URL the
    // person wrote or web_search returned runs; any other asks a person, or is refused.
    expect(page?.egressGuard).toEqual({ urlInput: 'url', urlFrom: ['user', WEB_SEARCH_TOOL] })
    expect(page?.egressAccepted).toBeUndefined()
    expect(found?.egressAccepted).toMatch(/Brave.*own API key/)
    expect(found?.egressGuard).toBeUndefined()
  })

  it('fetch_page sends the URL it checked: a fragment is dropped before the request', async () => {
    const ctx = makeToolCtx({ db, tenantId, requesterUrls: ['https://pasted.example.com/article'] })
    const apiKeyEnc = (await loadRow(db, tenantId))?.apiKeyEnc ?? ''
    const search = { provider: 'brave' as const, maxResults: 3, apiKeyEnc, tools: ALLOWED }
    const fetch = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response('pasted page', { headers: { 'content-type': 'text/plain' } })
    )
    const pageTool = webTools(ctx, search, fetch).find(t => t.name === FETCH_PAGE_TOOL)
    const handler = pageTool?.handler as (i: unknown) => Promise<string>

    const read = JSON.parse(await handler({ url: 'https://pasted.example.com/article#added-text' }))
    expect(read.content).toBe('pasted page')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0]?.[0])).toBe('https://pasted.example.com/article')
  })

  it('fetch_page turns a page into markdown with the platform converter, and without one reads its text', async () => {
    const convert = vi.fn(async () => ({
      name: 'page.html',
      mimeType: 'text/html',
      format: 'markdown' as const,
      tokens: 2,
      data: '# Body',
    }))
    const base = makeAgentToolContext({ db, tenantId })
    const converter = { contentTypes: new Set(['text/html']), convert }
    const withOne = toolCtx(
      makeAgentToolContext({
        db,
        tenantId,
        overrides: { platform: { ...base.platform, converter } },
      })
    )
    const withNone = toolCtx(
      makeAgentToolContext({
        db,
        tenantId,
        overrides: { platform: { ai: base.platform.ai, storage: base.platform.storage } },
      })
    )
    const search = { provider: 'brave' as const, maxResults: 3, apiKeyEnc: 'x' }
    const fetch = async () =>
      new Response('<html><head><title>Hi</title></head><body><p>Body</p></body></html>', {
        headers: { 'content-type': 'text/html' },
      })
    const read = (ctx: typeof withOne) =>
      (fetchPageTool(ctx, search, { fetch }).handler as (i: unknown) => Promise<string>)({
        url: 'https://example.com/a',
      }).then(out => JSON.parse(out))

    expect(withNone.platform.converter).toBeNull()
    expect((await read(withOne)).content).toBe('# Body')
    expect(convert).toHaveBeenCalledTimes(1)
    expect((await read(withNone)).content).toBe('Body')
  })

  it('fetch_page windows a long page by the caller’s budget', async () => {
    const ctx = makeToolCtx({ db, tenantId, maxDocumentChars: 10 })
    const tool = fetchPageTool(
      ctx,
      { provider: 'brave', maxResults: 3, apiKeyEnc: 'x' },
      {
        fetch: async () =>
          new Response('abcdefghijklmnopqrstuvwxyz', { headers: { 'content-type': 'text/plain' } }),
      }
    )
    const handler = tool.handler as (i: unknown) => Promise<string>
    const first = JSON.parse(await handler({ url: 'https://example.com/a' }))
    expect(first).toMatchObject({
      content: 'abcdefghij',
      hasMore: true,
      nextOffset: 10,
      totalChars: 26,
    })
    expect(first.note).toMatch(/third-party/)
    const last = JSON.parse(await handler({ url: 'https://example.com/a', offset: 20 }))
    expect(last).toMatchObject({ content: 'uvwxyz', hasMore: false })
  })
})
