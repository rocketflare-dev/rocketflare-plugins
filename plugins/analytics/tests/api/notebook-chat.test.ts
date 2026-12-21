/**
 * `POST /cubejs-api/v1/agent/chat`: the agentic notebook answered by the organisation's own chat
 * model (`openChat`), through the real app, the real resolve seam and the Workers AI stub.
 * Pinned here as well: `openChat`'s refusals (503 with no model, 429 over the chat budget) land as
 * JSON envelopes before any stream opens; every call's spend counts as chat's, labelled
 * `analytics`; and a budget crossed between two turns ends the stream with a clear error event.
 */

import { rows } from '@rocketflare/kit-sdk/db'
import {
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  scriptPlatformChat,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { NOTEBOOK_BUDGET_SPENT } from '../../src/services/agent-provider'

const db = setupTestDatabase()
const ORIGIN = { Origin: 'http://localhost:3001' }
const PATH = '/cubejs-api/v1/agent/chat'

async function memberOf(tenantId: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, 'member')
  return { user, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)) }
}

function ask(
  cookie: Record<string, string>,
  env: ReturnType<typeof createTestEnv>,
  message = 'hi'
) {
  return request(
    PATH,
    { method: 'POST', headers: { ...cookie, ...ORIGIN } },
    { env, json: { message } }
  )
}

const MEMBERS_QUERY = { measures: ['TenantUsers.count'] }

describe('notebook agent chat', () => {
  it('a member streams an answer; the tool runs for their own organisation only', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { tenant: other } = await createTestTenantWithUser(db, 'owner')
    for (let i = 0; i < 3; i++)
      await linkUserToTenant(db, (await createTestUser(db)).id, other.id, 'member')
    const m = await memberOf(tenant.id) // tenant now has owner + member = 2
    const env = createTestEnv()
    const calls = scriptPlatformChat(env, [
      { toolCalls: [{ name: 'execute_query', input: MEMBERS_QUERY }] },
      { text: 'Two people.' },
    ])
    const res = await ask(m.cookie, env, 'how many members?')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const body = await res.text()
    expect(body).toContain('"type":"tool_use_result"')
    expect(body).toContain('[{\\"TenantUsers.count\\":2}]')
    expect(body).not.toContain('TenantUsers.count\\":5')
    expect(body).toContain('Two')
    expect(calls.length).toBeGreaterThanOrEqual(2)
  })

  it('the spend of every call is recorded as chat, labelled with the plugin', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const m = await memberOf(tenant.id)
    const env = createTestEnv()
    scriptPlatformChat(env, [
      {
        toolCalls: [{ name: 'discover_cubes', input: {} }],
        usage: { inputTokens: 40, outputTokens: 7 },
      },
      { text: 'Hello.', usage: { inputTokens: 60, outputTokens: 3 } },
    ])
    await (await ask(m.cookie, env)).text()
    const used = rows<{ feature: string; domain: string; input_tokens: number }>(
      await db.execute(
        sql`select feature, domain, input_tokens from ai_usage where tenant_id = ${tenant.id} and user_id = ${m.user.id} order by input_tokens`
      )
    )
    expect(used.map(r => [r.feature, r.domain, Number(r.input_tokens)])).toEqual([
      ['chat', 'analytics', 40],
      ['chat', 'analytics', 60],
    ])
  })

  it('401 without a session, as a JSON envelope', async () => {
    const res = await request(
      PATH,
      { method: 'POST', headers: ORIGIN },
      { json: { message: 'hi' } }
    )
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ statusCode: 401 })
  })

  it('503 ai_not_configured before any stream when no model resolves', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const m = await memberOf(tenant.id)
    const res = await ask(m.cookie, createTestEnv({ AI: undefined }))
    expect(res.status).toBe(503)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await json(res)).toMatchObject({ code: 'ai_not_configured' })
  })

  it('429 ai_budget_exceeded before any stream once the chat budget is spent', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const m = await memberOf(tenant.id)
    await db.execute(
      sql`insert into ai_usage (tenant_id, user_id, feature, domain, provider, model, input_tokens, output_tokens, cost_microcents)
          values (${tenant.id}, ${m.user.id}, 'chat', 'analytics', 'anthropic', 'claude-sonnet-4-5', 1, 1, ${10 * 100_000_000})`
    )
    const env = createTestEnv({ CHAT_TENANT_DAILY_COST_USD: '5' } as never)
    const calls = scriptPlatformChat(env, [{ text: 'never' }])
    const res = await ask(m.cookie, env)
    expect(res.status).toBe(429)
    expect(await json(res)).toMatchObject({ code: 'ai_budget_exceeded' })
    expect(calls).toHaveLength(0)
  })

  it('a message that is empty is refused before the model is touched', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const m = await memberOf(tenant.id)
    const env = createTestEnv()
    const calls = scriptPlatformChat(env, [{ text: 'never' }])
    const res = await ask(m.cookie, env, '')
    expect(res.status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('a budget crossed between two turns ends the stream with one clear error event', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const m = await memberOf(tenant.id)
    // Room for the first call; the first call's own spend (priced, recorded as it completes) then
    // crosses the cap, so the kit's client refuses the second.
    const env = createTestEnv({ CHAT_TENANT_DAILY_COST_USD: '0.1' } as never)
    const calls = scriptPlatformChat(env, [
      {
        toolCalls: [{ name: 'discover_cubes', input: {} }],
        usage: { inputTokens: 10_000_000, outputTokens: 10 },
      },
      { text: 'never' },
    ])
    const res = await ask(m.cookie, env, 'what can I ask?')
    expect(res.status).toBe(200)
    const events = (await res.text())
      .split('\n\n')
      .filter(f => f.startsWith('data: '))
      .map(f => JSON.parse(f.slice(6)) as { type: string; data?: { message?: string } })
    expect(calls).toHaveLength(1)
    expect(events.at(-1)).toEqual({ type: 'error', data: { message: NOTEBOOK_BUDGET_SPENT } })
    expect(events.map(e => e.type)).not.toContain('done')
  })
})
