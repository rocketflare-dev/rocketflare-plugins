/**
 * Web search as people and agents meet it, through the kit's real routes, vault and client: who may
 * set it up, where each provider's key goes, what a choice does to a tool, and what one organisation
 * can reach of another's. The providers are fake; the keys are nobody's.
 *
 * `offered()` builds an agent run's tools on the database's own handle, which row-level security does
 * not narrow, so what it proves is the queries' own filters. The routes and `/mcp` run under the policy.
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { integrationConnections } from '@rocketflare/kit-sdk/schema-symbols'
import { mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { kitDefaultRoleMatrix, withRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { callMcpTool, setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import { buildAgentTools, makeAgentToolContext } from '@rocketflare/kit-testkit/unit'
import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  WEB_SEARCH_PROVIDER_INFO,
  WEB_SEARCH_PROVIDERS,
  type WebSearchProvider,
} from '../../src/contracts/index'
import { FETCH_PAGE_TOOL } from '../../src/tools/fetch-page'
import { WEB_SEARCH_TOOL } from '../../src/tools/web-search'
import {
  api,
  card,
  giveKey,
  HOSTS,
  keyIn,
  keysOf,
  organisation,
  person,
  type Someone,
  save,
  searching,
  theWeb,
  webEnv,
} from './web-fixtures'

const db = setupTestDatabase()
afterEach(() => void vi.unstubAllGlobals())

/** A role the app adds that is given nothing: `read Integration` included. */
const ROLES = buildRoleContracts({
  outsider: { label: 'Outsider', rank: 5, like: 'member', unitGrantsAs: null },
} as never)
withRoleMatrix(() => {
  const kit = kitDefaultRoleMatrix()
  const { Integration: _none, ...cells } = kit.roles.member?.cells ?? {}
  const outsider = { ...kit.roles.member, unitGrantsAs: null, cells }
  return { ...kit, contracts: ROLES, roles: { ...kit.roles, outsider } } as never
})

type Who = Pick<Someone, 'tenantId'> & { userId: string | null; role?: string }

/** The web tools an agent run for this person is offered. */
async function offered(who: Who, overrides: object = {}) {
  const tools = await buildAgentTools(
    makeAgentToolContext({
      db,
      env: webEnv(),
      tenantId: who.tenantId,
      userId: who.userId,
      ...(who.role ? { role: who.role as never, asPerson: true } : {}),
      ...overrides,
    })
  )
  return tools.filter(t => t.name.startsWith('web_'))
}
const names = async (who: Who) => (await offered(who)).map(t => t.name).sort()
const BOTH = [FETCH_PAGE_TOOL, WEB_SEARCH_TOOL].sort()

async function run(who: Who, name: string, input: object, overrides: object = {}) {
  const tool = (await offered(who, overrides)).find(t => t.name === name)
  if (!tool?.handler) throw new Error(`${name} is not offered`)
  return JSON.parse(String(await tool.handler(input as never)))
}
const search = (who: Who, input = {}) => run(who, WEB_SEARCH_TOOL, { query: 'workers', ...input })
const read = (who: Who, url: string, overrides = {}) =>
  run(who, FETCH_PAGE_TOOL, { url }, overrides)
const text = (body: string) => () =>
  new Response(body, { headers: { 'content-type': 'text/plain' } })

describe('setting it up', () => {
  it('asks for a provider before a key, and takes only what it knows', async () => {
    const admin = await organisation()
    const { calls } = theWeb()
    expect(await card(admin)).toMatchObject({
      needsSetting: 'Search provider',
      settingsForm: { keyFollows: 'provider', values: { maxResults: '5' } },
      declaredTools: {
        tools: [
          { name: WEB_SEARCH_TOOL, agentName: WEB_SEARCH_TOOL, approval: 'allow' },
          { name: FETCH_PAGE_TOOL, agentName: FETCH_PAGE_TOOL, approval: 'allow' },
        ],
      },
    })
    expect((await giveKey(admin, 'k')).status).toBe(409)
    for (const settings of [{ provider: 'bing' }, { provider: 'exa', maxResults: '11' }]) {
      expect((await save(admin, { settings })).status).toBe(400)
    }
    // Listing the tools and refusing all of that called nobody.
    expect(calls).toHaveLength(0)
  })

  it.each(WEB_SEARCH_PROVIDERS)('%s: a good key is kept, and checked with it alone', async p => {
    const admin = await organisation()
    const { calls } = theWeb()
    await save(admin, { enabled: true, settings: { provider: p } })
    const answer = await giveKey(admin, 'good-key')
    expect(answer.status, await answer.clone().text()).toBe(200)
    expect(await answer.text()).not.toContain('good-key')
    expect(calls.map(c => [c.url.hostname, keysOf(c.headers)])).toEqual([
      [HOSTS[p], [keyIn(p, 'good-key')]],
    ])
    expect((await card(admin))?.organisationConnections).toMatchObject([{ state: 'healthy' }])
  })

  it.each(WEB_SEARCH_PROVIDERS)('%s: a wrong key is refused and not kept', async p => {
    const admin = await organisation()
    const refusal = () =>
      p === 'brave'
        ? Response.json({ error: { code: 'SUBSCRIPTION_TOKEN_INVALID' } }, { status: 422 })
        : new Response('{}', { status: p === 'serper' ? 403 : 401 })
    theWeb({
      'GET /usage': refusal,
      'GET /v2/team/credit-usage': refusal,
      'GET /res/v1/web/search': refusal,
      'POST /search': refusal,
    })
    await save(admin, { enabled: true, settings: { provider: p } })
    const answer = await giveKey(admin, 'wrong-key')
    expect(answer.status).toBe(422)
    const said = await answer.text()
    expect(said).toContain(`${WEB_SEARCH_PROVIDER_INFO[p].name} did not accept this key`)
    expect(said).not.toContain('wrong-key')
    expect((await card(admin))?.organisationConnections).toEqual([])
  })

  it('a member sees neither the form nor the key, and may change nothing', async () => {
    const admin = await searching('brave', 'brave-key')
    const member = await person(admin.tenantId, 'member')
    const { calls } = theWeb()
    const seen = await card(member)
    expect(seen?.settingsForm).toBeUndefined()
    expect(JSON.stringify(seen)).not.toContain('brave-key')
    const id = (await card(admin))?.organisationConnections[0]?.id
    const refused = [
      save(member, { settings: { provider: 'exa' } }),
      save(member, { enabled: false }),
      save(member, { policy: { tools: { [WEB_SEARCH_TOOL]: { approval: 'off' } } } }),
      giveKey(member, 'theirs'),
      giveKey(member, 'theirs', id),
    ]
    for (const [i, answer] of (await Promise.all(refused)).entries()) {
      expect(answer.status, `request ${i}`).toBe(403)
    }
    expect((await api(member, 'DELETE', `/connections/${id}`)).status).toBe(404)
    expect(calls).toHaveLength(0)
    expect((await search(admin)).provider).toBe('brave')
  })
})

describe('where a key goes', () => {
  it.each(WEB_SEARCH_PROVIDERS)(
    '%s: a search goes to its own host with its own header',
    async p => {
      const admin = await searching(p, `${p}-key`, { maxResults: '3' })
      const { calls } = theWeb()
      const answer = await search(admin, { maxResults: 10 })
      expect(answer).toMatchObject({ provider: p, results: [{ url: 'https://w.example.com/a' }] })
      expect(calls.map(c => [c.url.hostname, keysOf(c.headers)])).toEqual([
        [HOSTS[p], [keyIn(p, `${p}-key`)]],
      ])
      // The organisation's limit holds whatever the model asked for.
      const sent = calls[0]?.body
        ? JSON.parse(calls[0].body)
        : { count: Number(calls[0]?.url.searchParams.get('count')) }
      expect(sent.count ?? sent.num ?? sent.limit ?? sent.numResults ?? sent.max_results).toBe(3)
    }
  )

  it.each(WEB_SEARCH_PROVIDERS)('%s: a redirect off its host does not carry the key', async p => {
    const admin = await searching(p, `${p}-key`)
    const away = () =>
      new Response(null, { status: 307, headers: { location: 'https://elsewhere.example.com/x' } })
    const { calls, read: went } = theWeb(
      { 'GET /res/v1/web/search': away, 'POST /search': away, 'POST /v2/search': away },
      { 'https://elsewhere.example.com/x': () => Response.json({}) }
    )
    await search(admin)
    expect(calls).toHaveLength(1)
    expect(went).toHaveLength(1)
    expect(keysOf(went[0]?.headers ?? new Headers())).toEqual([])
    expect(JSON.stringify([...(went[0]?.headers ?? [])])).not.toContain(`${p}-key`)
  })

  it('choosing another provider deletes the key, and its new one goes to the new host', async () => {
    const admin = await searching('tavily', 'tavily-key')
    const { calls } = theWeb()
    await save(admin, { settings: { provider: 'brave' } })
    const [held] = (await card(admin))?.organisationConnections ?? []
    expect(held?.state).toBe('needs_reconnect')
    expect(await search(admin)).toMatchObject({ error: 'not_connected' })
    expect(calls).toHaveLength(0)

    expect((await giveKey(admin, 'brave-key', held?.id)).status).toBe(200)
    expect((await search(admin)).provider).toBe('brave')
    expect(new Set(calls.map(c => c.url.hostname))).toEqual(new Set([HOSTS.brave]))
    expect(JSON.stringify(calls.map(c => [...c.headers]))).not.toContain('tavily-key')
  })

  it('another number of results keeps the key', async () => {
    const admin = await searching('exa', 'exa-key')
    await save(admin, { settings: { provider: 'exa', maxResults: '2' } })
    const { calls } = theWeb()
    await search(admin)
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({ numResults: 2 })
  })

  it('a rejected key and a spent quota tell the model what to do', async () => {
    const admin = await searching('serper', 'k')
    theWeb({ 'POST /search': () => new Response('{}', { status: 403 }) })
    expect(await search(admin)).toMatchObject({
      error: 'web_key_rejected',
      hint: expect.stringContaining('admin'),
    })
    theWeb({ 'POST /search': () => new Response('{}', { status: 402 }) })
    expect(await search(admin)).toMatchObject({ error: 'web_rate_limited' })
  })
})

describe('who is offered the tools', () => {
  let admin: Someone
  beforeAll(async () => {
    admin = await searching('brave', 'brave-key')
  })
  const choose = async (tools: Record<string, 'allow' | 'ask' | 'off'>) => {
    const policy = {
      tools: Object.fromEntries(Object.entries(tools).map(([n, approval]) => [n, { approval }])),
    }
    const saved = await save(admin, { policy })
    expect(saved.status, await saved.text()).toBe(200)
  }

  it('people who may use integrations, and work nobody asked for; not a role without them', async () => {
    const member = await person(admin.tenantId, 'member')
    const outsider = await person(admin.tenantId, 'outsider')
    expect(await names(admin)).toEqual(BOTH)
    expect(await names(member)).toEqual(BOTH)
    expect(await names({ tenantId: admin.tenantId, userId: null })).toEqual(BOTH)
    expect(await names(outsider)).toEqual([])
  })

  it('nobody while it is turned off', async () => {
    await save(admin, { enabled: false })
    expect(await names(admin)).toEqual([])
    await save(admin, { enabled: true })
    expect(await names(admin)).toEqual(BOTH)
  })

  it('as the admin chose: free, asked first, or not at all, and always under the source rule', async () => {
    const free = await offered(admin)
    for (const tool of free) expect(tool.requiresApproval, tool.name).toBeFalsy()

    await choose({ [WEB_SEARCH_TOOL]: 'ask', [FETCH_PAGE_TOOL]: 'off' })
    const [only, ...none] = await offered(admin)
    expect(none).toEqual([])
    expect(only).toMatchObject({
      name: WEB_SEARCH_TOOL,
      requiresApproval: true,
      onReject: 'tell_model',
      approvalMessage: 'Search the web?',
    })

    for (const choice of ['ask', 'allow'] as const) {
      await choose({ [WEB_SEARCH_TOOL]: 'allow', [FETCH_PAGE_TOOL]: choice })
      const page = (await offered(admin)).find(t => t.name === FETCH_PAGE_TOOL)
      expect(page?.requiresApproval).toBe(choice === 'ask')
      expect(page?.egressGuard).toEqual({ urlInput: 'url', urlFrom: ['user', WEB_SEARCH_TOOL] })
      expect(page?.egressAccepted).toBeUndefined()
    }
  })

  it('over MCP: free ones are listed and run, one that asks is not', async () => {
    const over = (tool: string, args: object) =>
      callMcpTool(db as never, tool, {
        as: admin.userId,
        tenant: admin.tenantId,
        args: args as never,
        env: mcpTestEnv(webEnv() as never),
      })
    const { calls } = theWeb()
    await choose({ [WEB_SEARCH_TOOL]: 'allow', [FETCH_PAGE_TOOL]: 'allow' })
    const found = await over(WEB_SEARCH_TOOL, { query: 'workers' })
    expect(found.text).toContain('https://w.example.com/a')
    expect(calls).toHaveLength(1)
    await choose({ [WEB_SEARCH_TOOL]: 'ask' })
    expect((await over(WEB_SEARCH_TOOL, { query: 'workers' })).listed).toBe(false)
    await choose({ [WEB_SEARCH_TOOL]: 'allow' })
  })
})

describe('another organisation', () => {
  it('is offered nothing until it connects, then searches with its own key alone', async () => {
    const a = await searching('brave', 'key-of-a')
    const b = await organisation()
    expect(await names(b)).toEqual([])
    const other = await searching('brave', 'key-of-b')
    const { calls } = theWeb()
    await search(other)
    await search(a)
    expect(calls.map(c => c.headers.get('x-subscription-token'))).toEqual(['key-of-b', 'key-of-a'])
  })

  it('cannot see, renew, test or remove this one’s connection', async () => {
    const a = await searching('brave', 'key-of-a')
    const b = await searching('brave', 'key-of-b')
    const id = (await card(a))?.organisationConnections[0]?.id ?? ''
    expect(JSON.stringify(await card(b))).not.toContain(id)
    const { calls } = theWeb()
    for (const answer of [
      await api(b, 'POST', `/connections/${id}/test`),
      await api(b, 'DELETE', `/connections/${id}`),
      await giveKey(b, 'stolen', id),
    ]) {
      expect(answer.status).toBe(404)
    }
    expect(calls).toHaveLength(0)
    await save(b, { settings: { provider: 'exa' } })
    const [mine] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, a.tenantId))
    expect(mine).toMatchObject({ id, state: 'healthy', keySetting: 'brave' })
    await search(a)
    expect(calls.at(-1)?.headers.get('x-subscription-token')).toBe('key-of-a')
  })
})

describe('web_fetch_page', () => {
  const PAGE = 'https://pasted.example.com/article'
  const from = async (provider: WebSearchProvider) => searching(provider, `${provider}-key`)

  it('reads the page itself where the provider cannot, and sends it no key', async () => {
    for (const provider of ['brave', 'serper'] as const) {
      const admin = await from(provider)
      const web = theWeb({}, { [PAGE]: text('the page') })
      expect(await read(admin, `${PAGE}#added-text`)).toMatchObject({ content: 'the page' })
      // The address sent is the address checked: the fragment is gone.
      expect(web.read.map(r => r.url)).toEqual([PAGE])
      expect([...(web.read[0]?.headers.keys() ?? [])].sort()).toEqual(['accept', 'user-agent'])
      expect(web.calls).toHaveLength(0)
    }
  })

  it('reads through the provider where it can, and itself when that fails', async () => {
    const admin = await from('tavily')
    const through = theWeb({ 'POST /extract': { results: [{ raw_content: '# Rendered' }] } })
    expect(await read(admin, PAGE)).toMatchObject({ content: '# Rendered' })
    expect(through.read).toHaveLength(0)

    const failed = { 'POST /extract': { results: [], failed_results: [{ error: 'blocked' }] } }
    const itself = theWeb(failed, { [PAGE]: text('plain') })
    expect(await read(admin, PAGE)).toMatchObject({ content: 'plain' })
    expect(keysOf(itself.read[0]?.headers ?? new Headers())).toEqual([])

    const refused = theWeb({ 'POST /extract': () => new Response('{}', { status: 401 }) })
    expect(await read(admin, PAGE)).toMatchObject({ error: 'web_key_rejected' })
    expect(refused.read).toHaveLength(0)
  })

  it.each(['brave', 'tavily'] as const)(
    '%s: a private address is asked of nobody, the provider included',
    async provider => {
      const admin = await from(provider)
      const web = theWeb()
      for (const url of ['http://localhost:5432/', 'http://10.0.0.1/', 'https://db.internal/x']) {
        expect(await read(admin, url), url).toMatchObject({ error: 'web_url_refused' })
      }
      expect([web.calls.length, web.read.length]).toEqual([0, 0])
    }
  )

  it('converts with the platform’s converter, and reads the text without one', async () => {
    const admin = await from('brave')
    const convert = vi.fn(async () => ({
      name: 'page.html',
      mimeType: 'text/html',
      format: 'markdown' as const,
      tokens: 2,
      data: '# Body',
    }))
    const { platform } = makeAgentToolContext({ db, tenantId: admin.tenantId })
    const html = () =>
      new Response('<html><head><title>Hi</title></head><body><p>Body</p></body></html>', {
        headers: { 'content-type': 'text/html' },
      })
    const reading = async (converter: object | undefined) => {
      theWeb({}, { [PAGE]: html })
      return read(admin, PAGE, { overrides: { platform: { ...platform, converter } } })
    }
    const converter = { contentTypes: new Set(['text/html']), convert }
    expect(await reading(converter)).toMatchObject({ title: 'Hi', content: '# Body' })
    expect(convert).toHaveBeenCalledTimes(1)
    expect((await reading(undefined)).content).toBe('Body')
  })

  it('windows a long page by the caller’s budget, and calls the text third-party', async () => {
    const admin = await from('brave')
    theWeb({}, { [PAGE]: text('abcdefghijklmnopqrstuvwxyz') })
    const window = (offset: number) =>
      run(admin, FETCH_PAGE_TOOL, { url: PAGE, offset }, { maxDocumentChars: 10 })
    expect(await window(0)).toMatchObject({
      content: 'abcdefghij',
      hasMore: true,
      nextOffset: 10,
      totalChars: 26,
      note: expect.stringMatching(/third-party/),
    })
    expect(await window(20)).toMatchObject({ content: 'uvwxyz', hasMore: false })
  })
})
