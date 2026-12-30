/** Echo as an organisation meets it, through the kit's real routes, vault and client. Echo is fake. */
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
import { buildAgentTools, makeAgentToolContext } from '@rocketflare/kit-testkit/unit'
import { afterEach, expect, it, vi } from 'vitest'
import { ECHO_ID, ECHO_POST_TOOL } from '../../src/contracts/index'
import { ECHO, fakeEcho, KEY } from '../fake-echo'

const db = setupTestDatabase()
const env = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: 'echo-plugin-tests-0123456789-abcdefghijklmnopqrstuvwxyz',
} as Partial<TestEnv>)
afterEach(() => void vi.unstubAllGlobals())

async function person(tenantId: string, role: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  const session = await createTestSession(db, user.id, tenantId)
  const headers = { ...sessionCookieHeader(session), Origin: 'http://localhost:3000' }
  const call = (method: string, path: string, body?: unknown) =>
    request(
      `/api/integrations${path}`,
      { method, headers },
      { env, ...(body !== undefined && { json: body }) }
    )
  return { tenantId, userId: user.id, role, call }
}
type Someone = Awaited<ReturnType<typeof person>>

const connect = (who: Someone, fields = {}) =>
  who.call('POST', `/${ECHO_ID}/connections`, {
    method: 'api_key',
    owner: 'org',
    fields: { apiKey: KEY, channel: 'deals', ...fields },
  })

const tools = async (who: Someone) =>
  (
    await buildAgentTools(
      makeAgentToolContext({
        db,
        env,
        tenantId: who.tenantId,
        userId: who.userId,
        role: who.role as never,
        asPerson: true,
      })
    )
  ).filter(t => t.name.startsWith(ECHO_ID))

it('an admin connects it, their agents may post, and nobody else’s can', async () => {
  const echo = fakeEcho()
  vi.stubGlobal('fetch', echo.fetch)
  const admin = await person((await createTestTenant(db)).id, 'admin')
  const member = await person(admin.tenantId, 'member')
  const other = await person((await createTestTenant(db)).id, 'admin')

  const address = { enabled: true, baseUrl: ECHO }
  expect((await member.call('PUT', `/${ECHO_ID}/installation`, address)).status).toBe(403)
  for (const baseUrl of ['http://echo.example.com', 'https://10.0.0.1', 'https://localhost']) {
    const refused = await admin.call('PUT', `/${ECHO_ID}/installation`, { ...address, baseUrl })
    expect(refused.status).toBe(400)
  }
  expect((await admin.call('PUT', `/${ECHO_ID}/installation`, address)).status).toBe(200)
  expect((await connect(admin, { channel: '' })).status).toBe(400)
  const connected = await connect(admin)
  expect(connected.ok).toBe(true)

  const list = JSON.stringify(await json(await admin.call('GET', '')))
  expect(list).toContain('"state":"healthy"')
  expect(list).not.toContain(KEY)
  expect(JSON.stringify(await json(await other.call('GET', '')))).not.toContain('Acme')

  const [post] = await tools(member)
  expect(post).toMatchObject({ name: ECHO_POST_TOOL, requiresApproval: true })
  await post?.handler?.({ title: 'Hello' } as never)
  expect(echo.state.posts).toEqual([{ channel: 'deals', card: { title: 'Hello' } }])

  // Another organisation has no connection to post over.
  for (const tool of await tools(other)) {
    await Promise.resolve(tool.handler?.({ title: 'Hello' } as never)).catch(() => {})
  }
  expect(echo.state.posts).toHaveLength(1)
})
