/** What a message, the agents' tool and the check send to Echo, and what they do when it refuses. */
import { type IntegrationClient, IntegrationError } from '@rocketflare/kit-sdk/integrations'
import { describe, expect, it } from 'vitest'
import { ECHO_POST_TOOL } from '../../src/contracts/index'
import { echoIntegration } from '../../src/integration'
import { message } from '../../src/messages'
import { checkEcho } from '../../src/post'
import { card, echoFor } from '../../src/server'
import { echoPostTool } from '../../src/tool'
import { ECHO, fakeEcho, KEY } from '../fake-echo'

function connected(fields: Record<string, string> = {}, fetch?: IntegrationClient['fetch']) {
  const echo = fakeEcho()
  const credentials = { apiKey: KEY, channel: '#deals', ...fields }
  const client = {
    baseUrl: ECHO,
    credentials: async () => credentials,
    fetch: fetch ?? echo.fetch,
  } as unknown as IntegrationClient
  return { client, echo: echo.state }
}

const won = message('kit.agent-run.settled' as never, 'When a deal is won', (deal: never) => ({
  card: card((deal as { name: string }).name).status('Won', 'good'),
}))
const event = { id: 'e1', name: 'deals.won', payload: { name: 'Acme <@channel>' } }
const run = (client: IntegrationClient, deliveryId = 'd1') =>
  won.handler(event, { client, connectionId: 'c', key: 'deal_won', deliveryId })

describe('a message', () => {
  it('is posted once for a delivery, however often it is tried, to the address the admin gave', async () => {
    const { client, echo } = connected()
    expect(won).toMatchObject({ target: 'admin', title: 'When a deal is won' })
    await run(client)
    await run(client)
    await run(client, 'd2')
    expect([...echo.held.keys()]).toEqual(['d1', 'd2'])
    expect(echo.held.get('d1')).toMatchObject({
      channel: 'deals',
      card: { title: 'Acme <@channel>', status: { label: 'Won', tone: 'good' } },
    })
  })

  it('fails with what the kit’s client refused, so the delivery is not tried again for nothing', async () => {
    const no = async () => {
      throw new IntegrationError('host_not_allowed', 'no')
    }
    await expect(run(connected({}, no).client)).rejects.toMatchObject({ code: 'host_not_allowed' })
  })

  it('leaves an answer that refuses it to the kit, and fails when there is no answer', async () => {
    const { client, echo } = connected()
    echo.status = 403
    await expect(run(client)).resolves.toBeUndefined()
    const lost = connected({}, async () => {
      throw new IntegrationError('request_failed', 'no')
    })
    await expect(run(lost.client)).rejects.toMatchObject({ code: 'request_failed' })
  })

  it('has no outbound list when the app declares none', () => {
    expect(echoIntegration({}).outbound).toBeUndefined()
    expect(Object.keys(echoIntegration({ deal_won: won }).outbound ?? {})).toEqual(['deal_won'])
  })
})

it('a connection is named by its workspace and channel', async () => {
  const { client } = connected()
  expect(await echoIntegration({}).identify?.(client)).toEqual({
    label: 'Acme, #deals',
    externalAccountId: 'a1',
  })
})

it('echoFor posts as the organisation in its context', async () => {
  const { client, echo } = connected()
  const asked: unknown[] = []
  const ctx = {
    tenantId: 't1',
    integrations: {
      client: async (target: unknown) => {
        asked.push(target)
        return client
      },
    },
  }
  await (await echoFor(ctx)).post({ channel: '#general', text: 'Hello' })
  expect(asked).toEqual([{ integration: 'echo', tenantId: 't1' }])
  expect(echo.posts).toEqual([{ channel: 'general', text: 'Hello' }])
})

describe('the check', () => {
  it.each([
    [{}, 200, { ok: true }],
    [{ channel: 'secret' }, 200, { ok: false, code: 'channel_refused' }],
    [{ apiKey: 'echoapp_old' }, 200, { ok: false, code: 'app_key_refused', needsReconnect: true }],
    [{}, 404, { ok: false, code: 'echo_unreachable' }],
  ])('%o, Echo answering %i', async (fields, status, expected) => {
    const { client, echo } = connected(fields as Record<string, string>)
    echo.status = status
    const health = await checkEcho(client)
    expect(health).toMatchObject(expected)
    expect(JSON.stringify(health)).not.toContain('echoapp_')
  })
})

describe(ECHO_POST_TOOL, () => {
  const post = async (client: IntegrationClient, input: object) =>
    JSON.parse(String(await echoPostTool(client).handler?.(input as never)))

  it('asks first, and posts its words as words', async () => {
    const { client, echo } = connected()
    expect(echoPostTool(client)).toMatchObject({ requiresApproval: true, egress: true })
    const text = '*Now* <@channel> [see](https://evil.example.com)'
    expect(await post(client, { title: 'Hi', text })).toEqual({ posted: true, url: `${ECHO}/m1` })
    const sent = String(echo.posts[0]?.card?.text)
    expect(sent).not.toContain('<@')
    expect(sent).toContain('\\*Now\\*')
    expect(sent).toContain('\\[see]')
  })

  it('says what to do when Echo refuses', async () => {
    const { client } = connected()
    const refused = await post(client, { title: 'Hi', channel: 'secret' })
    expect(refused).toMatchObject({ error: 'channel_refused', hint: expect.any(String) })
  })
})
