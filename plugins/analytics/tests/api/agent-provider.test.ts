/**
 * The notebook's model seam: drizzle-cube's agent handler run over `kitChatProvider`, with the kit's
 * scripted fake chat model behind it. No vendor is reached (`fetch` is spied), the tool call runs
 * under the READER's security context, another organisation's rows never appear in a result, and a
 * call the kit refuses (its 429 `ai_budget_exceeded`) ends the answer with one clear error event.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
import { ApiError } from '@rocketflare/kit-sdk/errors'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { handleAgentChat, SemanticLayerCompiler } from 'drizzle-cube/server'
import { describe, expect, it, vi } from 'vitest'
import { cubesFor } from '../../src/cubes'
import { analyticsSecurityContext } from '../../src/cubes/security'
import {
  kitChatProvider,
  NOTEBOOK_BUDGET_SPENT,
  NOTEBOOK_MODEL_FAILED,
} from '../../src/services/agent-provider'

const db = setupTestDatabase()

async function run(client: FakeChatClient, tenantId: string, message: string) {
  const layer = new SemanticLayerCompiler({
    // The library's own handle type, as `semantic-layer.ts` passes it.
    drizzle: db as never,
    schema: allTables(db),
    engineType: 'postgres',
  })
  for (const cube of cubesFor({ units: [] }, [])) layer.registerCube(cube)
  const provider = kitChatProvider(client, 4096)
  const events: Array<{ type: string; data?: unknown }> = []
  for await (const e of handleAgentChat({
    message,
    semanticLayer: layer,
    securityContext: analyticsSecurityContext({
      tenantId,
      userId: 'u',
      role: 'member',
      isAdmin: false,
    }),
    agentConfig: { llmProvider: provider, model: 'kit' },
    apiKey: '',
  })) {
    events.push(e)
  }
  return { events }
}

describe('the notebook agent over the kit chat client', () => {
  it('maps a scripted kit model through a tool call and a final answer, reaching no vendor', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const client = new FakeChatClient([
      { toolUses: [{ name: 'discover_cubes', input: {} }] },
      { text: 'There are cubes to explore.' },
    ])
    const { events } = await run(client, tenant.id, 'what can I ask?')

    expect(client.calls).toHaveLength(2)
    expect(client.calls[0]?.tools?.map(t => t.name)).toContain('discover_cubes')
    // The second turn carries the tool's answer back as a kit tool_result block.
    const second = client.calls[1]?.messages.at(-1)
    expect(second?.role).toBe('user')
    expect(JSON.stringify(second?.content)).toContain('tool_result')
    const types = events.map(e => e.type)
    expect(types).toContain('tool_use_result')
    expect(
      events
        .filter(e => e.type === 'text_delta')
        .map(e => e.data)
        .join('')
    ).toContain('cubes to explore')
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it("a tool result holds only the reader's organisation, never another's", async () => {
    const { tenant: a } = await createTestTenantWithUser(db, 'owner')
    const { tenant: b } = await createTestTenantWithUser(db, 'owner')
    for (let i = 0; i < 4; i++) {
      await linkUserToTenant(db, (await createTestUser(db)).id, b.id, 'member')
    }
    const client = new FakeChatClient([
      {
        toolUses: [
          {
            name: 'execute_query',
            input: { measures: ['TenantUsers.count'] },
          },
        ],
      },
      { text: 'done' },
    ])
    const { events } = await run(client, a.id, 'how many members?')
    const result = events.find(e => e.type === 'tool_use_result')
    const text = JSON.stringify(result)
    // Organisation A has one member (its owner); B's five never count.
    expect(text).toContain('[{\\"TenantUsers.count\\":1}]')
    expect(text).not.toContain('TenantUsers.count\\":5')
  })

  it('a call the kit refuses mid-answer ends the stream with the budget error, and nothing after it', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const spent = new ApiError(429, 'Daily chat budget reached', 'ai_budget_exceeded')
    const client = new FakeChatClient([
      { toolUses: [{ name: 'discover_cubes', input: {} }] },
      { error: spent },
    ])
    const { events } = await run(client, tenant.id, 'what can I ask?')
    expect(events.at(-1)).toEqual({ type: 'error', data: { message: NOTEBOOK_BUDGET_SPENT } })
    expect(events.map(e => e.type)).not.toContain('done')
  })

  it("any other failure is the generic message, never the provider's own text", async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const client = new FakeChatClient([{ error: new Error('upstream said: key sk-123 invalid') }])
    const { events } = await run(client, tenant.id, 'hi')
    expect(events.at(-1)).toEqual({ type: 'error', data: { message: NOTEBOOK_MODEL_FAILED } })
    expect(JSON.stringify(events)).not.toContain('sk-123')
  })
})
