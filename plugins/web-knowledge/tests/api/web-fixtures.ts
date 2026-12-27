/** What the engine's tests share: the fake providers, a page or two, and an organisation set up over HTTP. */
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { fakeVendor, type VendorRoutes } from '@rocketflare/kit-testkit/integrations'
import { vi } from 'vitest'
import { WEB_INTEGRATION_ID, type WebSearchProvider } from '../../src/contracts/index'

/** Asked for at each use: the api project ends every database handle after each file. */
const db = () => setupTestDatabase()

export const webEnv = (): TestEnv =>
  createTestEnv({
    FEATURES_ENABLED: 'integrations,mcp',
    OAUTH_ENCRYPTION_KEY: 'web-search-tests-0123456789-abcdefghijklmnopqrstuvwxyz',
  } as Partial<TestEnv>)

export const HOSTS: Record<WebSearchProvider, string> = {
  tavily: 'api.tavily.com',
  brave: 'api.search.brave.com',
  exa: 'api.exa.ai',
  serper: 'google.serper.dev',
  firecrawl: 'api.firecrawl.dev',
}

/** Where each provider takes its key. */
export const keyIn = (provider: WebSearchProvider, key: string): [string, string] =>
  provider === 'brave'
    ? ['x-subscription-token', key]
    : provider === 'exa' || provider === 'serper'
      ? ['x-api-key', key]
      : ['authorization', `Bearer ${key}`]

/** Every header of a call a key could be in. */
export const keysOf = (headers: Headers) =>
  ['authorization', 'x-api-key', 'x-subscription-token'].flatMap(name => {
    const value = headers.get(name)
    return value ? [[name, value]] : []
  })

const found = [{ title: 'Workers', url: 'https://w.example.com/a', description: 'Edge' }]
/** Every provider's own answers, enough to give a key and search. */
const ANSWERS: VendorRoutes = {
  'GET /usage': {},
  'GET /v2/team/credit-usage': {},
  'GET /res/v1/web/search': { web: { results: found } },
  'POST /search': {
    results: found,
    organic: [{ title: 'Workers', link: 'https://w.example.com/a', snippet: 'Edge' }],
  },
  'POST /v2/search': { data: { web: found } },
}

/**
 * The global `fetch` until the test's `afterEach` puts it back: the providers answer `routes`, and
 * `pages` (address → answer) are the web. A call anywhere else fails the test that made it.
 */
export function theWeb(routes: VendorRoutes = {}, pages: Record<string, () => Response> = {}) {
  const vendor = fakeVendor({
    hosts: Object.values(HOSTS),
    routes: { ...ANSWERS, ...routes },
  })
  const read: { url: string; headers: Headers }[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const page = pages[url]
    if (!page) return vendor.fetch(input as string, init)
    read.push({ url, headers: new Headers(init?.headers) })
    return page()
  })
  return { calls: vendor.calls, read }
}

export async function person(tenantId: string, role: string) {
  const user = await createTestUser(db())
  await linkUserToTenant(db(), user.id, tenantId, role as never)
  return {
    tenantId,
    role,
    userId: user.id,
    cookie: {
      ...sessionCookieHeader(await createTestSession(db(), user.id, tenantId)),
      Origin: 'http://localhost:3000',
    },
  }
}
export type Someone = Awaited<ReturnType<typeof person>>

export const organisation = async () => person((await createTestTenant(db())).id, 'admin')

export const api = (who: Pick<Someone, 'cookie'>, method: string, path: string, body?: unknown) =>
  request(
    `/api/integrations${path}`,
    { method, headers: who.cookie },
    { env: webEnv(), ...(body !== undefined && { json: body }) }
  )

/** The card's Save, as an admin's browser sends it. */
export const save = (who: Pick<Someone, 'cookie'>, body: object) =>
  api(who, 'PUT', `/${WEB_INTEGRATION_ID}/installation`, body)

export const giveKey = (who: Pick<Someone, 'cookie'>, apiKey: string, connectionId?: string) =>
  api(who, 'POST', `/${WEB_INTEGRATION_ID}/connections`, {
    method: 'api_key',
    owner: 'org',
    fields: { apiKey },
    ...(connectionId && { connectionId }),
  })

/** An organisation that searches: the provider chosen, its key given, all through the routes. */
export async function searching(provider: WebSearchProvider, apiKey: string, settings = {}) {
  const admin = await organisation()
  theWeb()
  const saved = await save(admin, { enabled: true, settings: { provider, ...settings } })
  if (saved.status !== 200) throw new Error(`settings: ${await saved.text()}`)
  const connected = await giveKey(admin, apiKey)
  if (!connected.ok) throw new Error(`key: ${await connected.text()}`)
  vi.unstubAllGlobals()
  return admin
}

/** The integration as this person's screen is given it. */
export async function card(who: Pick<Someone, 'cookie'>) {
  const { items } = (await json(await api(who, 'GET', ''))) as {
    items: {
      integration: { id: string }
      organisationConnections: { id: string; state: string; label: string }[]
      settingsForm?: { values: Record<string, string>; keyFollows?: string }
      needsSetting?: string
      declaredTools?: { tools: { name: string; agentName: string; approval: string }[] }
    }[]
  }
  return items.find(i => i.integration.id === WEB_INTEGRATION_ID)
}
