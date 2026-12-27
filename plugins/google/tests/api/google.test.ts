/**
 * Google through the whole app on real Postgres, with a stand-in for Google: an admin turns it on
 * without signing in, a person signs in as themselves, and what each may see. The kit proves the
 * client and the tool loop; this proves what the declaration asks of them.
 */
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
} from '@rocketflare/kit-testkit/integration'
import { fakeVendor, type VendorCall } from '@rocketflare/kit-testkit/integrations'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { googleIntegration } from '../../src/integration'
import { products } from '../../src/products/index'
import listed from '../google-tools.json'

const db = setupTestDatabase()
const env = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz',
  GOOGLE_APPS_CLIENT_ID: 'google-client',
  GOOGLE_APPS_CLIENT_SECRET: 'google-secret',
})
const scopeOf = (...keys: (keyof typeof products)[]) => keys.flatMap(k => products[k].scopes ?? [])

const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
const signedIn = { claims: {} as object, scopes: [] as string[] }
/** What Google answers to a request to end a sign-in. */
let ending: { status: number; body: object } = { status: 200, body: {} }

const vendor = fakeVendor({
  hosts: googleIntegration.hosts,
  routes: {
    'POST /token': () => ({
      access_token: 'access',
      refresh_token: 'refresh',
      expires_in: 3600,
      // Google answers `email` by its long name.
      scope: ['openid', 'https://www.googleapis.com/auth/userinfo.email', ...signedIn.scopes].join(
        ' '
      ),
      id_token: `${part({ alg: 'RS256' })}.${part({ iss: 'https://accounts.google.com', sub: '1', ...signedIn.claims })}.x`,
    }),
    'POST /revoke': () => Response.json(ending.body, { status: ending.status }),
    'POST /mcp/v1': (call: VendorCall) => {
      const key = Object.entries(products).find(
        ([, p]) => new URL(p.url).host === call.url.host
      )?.[0]
      const { id, method } = JSON.parse(call.body ?? '{}')
      const tools = Object.entries((listed as Record<string, object>)[key ?? ''] ?? {})
      return {
        jsonrpc: '2.0',
        id,
        result:
          method === 'tools/list'
            ? {
                resultType: 'complete',
                tools: tools.map(([name, kind]) => ({
                  name,
                  inputSchema: { type: 'object', properties: {} },
                  annotations: { readOnlyHint: kind === 'read' },
                })),
              }
            : { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: {} },
      }
    },
  },
})

afterEach(() => {
  vi.unstubAllGlobals()
  vendor.reset()
  ending = { status: 200, body: {} }
})

async function person(tenantId: string, role: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  return sessionCookieHeader(await createTestSession(db, user.id, tenantId))
}

async function organisation(policy: object = {}) {
  const { id } = await createTestTenant(db)
  const admin = await person(id, 'admin')
  const answer = await request(
    '/api/integrations/google/installation',
    { method: 'PUT', headers: admin },
    { env, json: { enabled: true, policy } }
  )
  expect(answer.status).toBe(200)
  return { id, admin, member: await person(id, 'member') }
}

async function google(cookie: Record<string, string>) {
  const answer = await request('/api/integrations', { headers: cookie }, { env })
  const { items } = await json<{ items: Record<string, any>[] }>(answer)
  const found = items.find(i => i.integration.id === 'google')
  if (!found) throw new Error('Google is not listed')
  return found
}

let browser = 0
/** Sign in to Google as `claims`, permitting `scopes`: what was asked for, and where it ended. */
async function connect(
  cookie: Record<string, string>,
  claims: object,
  scopes?: string[],
  connectionId?: string
) {
  vi.stubGlobal('fetch', vendor.fetch)
  const started = await request(
    '/api/integrations/google/connections',
    { method: 'POST', headers: cookie },
    { env, json: { method: 'oauth2', owner: 'user', ...(connectionId && { connectionId }) } }
  )
  const url = new URL((await json<{ url: string }>(started)).url)
  const asked = url.searchParams.get('scope')?.split(' ') ?? []
  signedIn.claims = claims
  signedIn.scopes = scopes ?? asked.filter(s => s.startsWith('https:'))
  const back = await request(
    `/api/integrations/callback?${new URLSearchParams({ state: url.searchParams.get('state') as string, code: 'c' })}`,
    { headers: { ...cookie, 'cf-connecting-ip': `10.30.0.${++browser}` } },
    { env }
  )
  return { url, asked, to: back.headers.get('location') ?? '' }
}

const WORK = { email: 'ada@acme.com', hd: 'acme.com' }
const PERSONAL = { email: 'ada@gmail.com' }

describe('setting Google up', () => {
  it('shows an admin every product and tool with nobody connected', async () => {
    const { admin } = await organisation()
    const seen = await google(admin)
    expect(seen.products.filter((p: { on: boolean }) => p.on)).toMatchObject([{ key: 'calendar' }])
    expect(seen.products).toHaveLength(8)
    expect(seen.declaredTools.tools).toHaveLength(
      Object.values(products).flatMap(p => p.tools).length
    )
  })

  it('says what only reads, and what runs without asking, before Google has been asked', async () => {
    const { admin } = await organisation()
    const { tools } = (await google(admin)).declaredTools
    const list = tools.find((t: { name: string }) => t.name === 'calendar.list_events')
    const create = tools.find((t: { name: string }) => t.name === 'calendar.create_event')
    expect(list).toMatchObject({ effectiveSideEffects: 'read', approval: 'allow' })
    expect(create).toMatchObject({ effectiveSideEffects: 'write', approval: 'ask' })
    // What an admin reads before Always allow.
    expect(create.warning).toContain('trick the assistant')
  })

  it('has no organisation sign-in, and is not a member’s to change', async () => {
    const { admin, member } = await organisation()
    const org = await request(
      '/api/integrations/google/connections',
      { method: 'POST', headers: admin },
      { env, json: { method: 'oauth2', owner: 'org' } }
    )
    expect(org.status).toBeGreaterThanOrEqual(400)
    const change = await request(
      '/api/integrations/google/installation',
      { method: 'PUT', headers: member },
      { env, json: { policy: { servers: { gmail: true } } } }
    )
    expect(change.status).toBe(403)
  })
})

describe('a person signs in', () => {
  it('is asked for the products that are on, with a sign-in that lasts', async () => {
    const { member } = await organisation({ servers: { tasks: true } })
    const { url, asked, to } = await connect(member, PERSONAL)
    expect(url.host).toBe('accounts.google.com')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(asked).toEqual(['openid', 'email', ...scopeOf('calendar', 'tasks')])
    expect(to).toContain('connected=google')
    const [mine] = (await google(member)).myConnections
    expect(mine).toMatchObject({ label: 'ada@gmail.com', state: 'healthy' })
    expect(mine.needsPermission).toBeUndefined()
    const test = await request(
      `/api/integrations/connections/${mine.id}/test`,
      { method: 'POST', headers: member },
      { env }
    )
    expect(await json(test)).toMatchObject({ state: 'healthy' })
    const hosts = new Set(vendor.calls.map(c => c.url.host))
    expect(hosts).toEqual(
      new Set(['oauth2.googleapis.com', 'calendarmcp.googleapis.com', 'tasksmcp.googleapis.com'])
    )
  })

  it('is told which product they left out, and asked again for it', async () => {
    const { member } = await organisation({ servers: { drive: true } })
    await connect(member, PERSONAL, scopeOf('calendar'))
    const [mine] = (await google(member)).myConnections
    expect(mine.needsPermission).toEqual(['Drive'])
    await connect(member, PERSONAL, undefined, mine.id)
    expect((await google(member)).myConnections[0].needsPermission).toBeUndefined()
  })

  it('needs an account of the organisation when an admin says so', async () => {
    const { member } = await organisation({ allowedDomains: ['acme.com'] })
    // A personal account may have any address: only Google's own word for the organisation counts.
    for (const claims of [PERSONAL, { email: 'ada@acme.com' }, { ...WORK, hd: 'other.com' }]) {
      const { to } = await connect(member, claims)
      expect(to).toContain('integration_error=account_not_allowed')
    }
    expect((await google(member)).myConnections).toEqual([])
    expect((await connect(member, WORK)).to).toContain('connected=google')
  })

  it('is seen by nobody else, in their organisation or another', async () => {
    const one = await organisation()
    const two = await organisation()
    await connect(one.member, WORK)
    const [mine] = (await google(one.member)).myConnections
    for (const cookie of [await person(one.id, 'member'), two.admin, two.member]) {
      const seen = await google(cookie)
      expect([...seen.myConnections, ...seen.organisationConnections]).toEqual([])
      const test = await request(
        `/api/integrations/connections/${mine.id}/test`,
        { method: 'POST', headers: cookie },
        { env }
      )
      expect(test.status).toBeGreaterThanOrEqual(400)
    }
  })
})

describe('disconnecting', () => {
  const disconnect = (cookie: Record<string, string>, id: string) =>
    request(
      `/api/integrations/connections/${id}/disconnect`,
      { method: 'POST', headers: cookie },
      { env }
    )
  const ended = () => vendor.calls.filter(c => c.url.pathname === '/revoke')

  it('disconnecting ends the sign-in at Google, by its own token and nothing else', async () => {
    const { member } = await organisation()
    await connect(member, PERSONAL)
    const [mine] = (await google(member)).myConnections
    expect((await disconnect(member, mine.id)).status).toBe(200)
    expect(ended().map(c => [c.url.host, c.body])).toEqual([
      ['oauth2.googleapis.com', 'token=refresh'],
    ])
    expect((await google(member)).myConnections[0]).toMatchObject({
      state: 'disconnected',
      lastProblem: null,
    })
  })

  it.each([
    ['has already ended it', 400, { error: 'invalid_token' }, false],
    ['refuses the request', 400, { error: 'invalid_request' }, true],
    ['is not working', 503, {}, true],
  ])('Google saying it %s never keeps it connected', async (_, status, body, told) => {
    const { member } = await organisation()
    await connect(member, PERSONAL)
    const [mine] = (await google(member)).myConnections
    ending = { status, body }
    expect((await disconnect(member, mine.id)).status).toBe(200)
    const [after] = (await google(member)).myConnections
    expect(after.state).toBe('disconnected')
    expect(after.lastProblem?.code === 'revoke_failed').toBe(told)
  })
})
