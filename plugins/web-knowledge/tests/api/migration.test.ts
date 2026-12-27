/**
 * 4.x → 5.0.0, in place: what a 4.x organisation saved is put through the data fragment the host
 * pastes into `pnpm db:generate --custom`, then searched with, NOBODY having given a key again.
 *
 * The keys are sealed here with the kit's own `sealSecret` under the config the app runs with, as 4.x
 * sealed them, in both forms a deployment can hold: `v1.<key id>.…`, and the older one with no label.
 */
import { readFileSync } from 'node:fs'
import { rows } from '@rocketflare/kit-sdk/db'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import { sealSecret } from '@rocketflare/kit-sdk/secrets'
import { setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import { buildAgentTools, makeAgentToolContext, makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WEB_SEARCH_PROVIDERS } from '../../src/contracts/index'
import { webSearchSettings } from '../../src/schema'
import {
  card,
  giveKey,
  HOSTS,
  keyIn,
  keysOf,
  organisation,
  save,
  theWeb,
  webEnv,
} from './web-fixtures'

const db = setupTestDatabase()
const FRAGMENT = readFileSync(
  new URL('../../migrations/plugin-web-knowledge-on-integrations.sql', import.meta.url),
  'utf8'
)
const VERBATIM = FRAGMENT.replace(
  "regexp_replace(s.api_key_enc, '^v1\\.[^.]+\\.', '')",
  's.api_key_enc'
)

afterEach(() => void vi.unstubAllGlobals())

async function migrate(fragment = FRAGMENT) {
  for (const statement of fragment.split('--> statement-breakpoint')) {
    if (statement.trim()) await db.execute(sql.raw(statement))
  }
}

type Row = typeof webSearchSettings.$inferInsert

/** An organisation as 4.x left it. `key: null` for one that never saved one. */
async function on4x(
  { key = 'key-4x', ...row }: Partial<Row> & { key?: string | null } = {},
  labelled = true
) {
  const admin = await organisation()
  let apiKeyEnc: string | null = null
  if (key !== null) {
    const { config } = makeJobCtx({ db, env: webEnv() })
    apiKeyEnc = await sealSecret(config, key)
    expect(apiKeyEnc).toMatch(/^v1\.[^.]+\./)
    if (!labelled) apiKeyEnc = apiKeyEnc.replace(/^v1\.[^.]+\./, '')
  }
  const [saved] = await db
    .insert(webSearchSettings)
    .values({
      tenantId: admin.tenantId,
      enabled: true,
      provider: 'brave',
      maxResults: 3,
      updatedByUserId: admin.userId,
      ...row,
      apiKeyEnc,
    })
    .returning()
  return { ...admin, id: saved?.id ?? '' }
}

/** What the organisation's agents are offered, and a search with it. */
async function tools(tenantId: string) {
  const built = await buildAgentTools(
    makeAgentToolContext({ db, env: webEnv(), tenantId, userId: null })
  )
  return built.filter(t => t.name.startsWith('web_'))
}
async function searchWith(tenantId: string) {
  const { calls } = theWeb()
  const tool = (await tools(tenantId)).find(t => t.name === 'web_search')
  const answer = JSON.parse(String(await tool?.handler?.({ query: 'q' } as never)))
  return { answer, calls }
}

const stored = async (tenantId: string) => ({
  old: await db.$count(webSearchSettings, eq(webSearchSettings.tenantId, tenantId)),
  installations: await db
    .select()
    .from(integrationInstallations)
    .where(eq(integrationInstallations.tenantId, tenantId)),
  connections: await db
    .select()
    .from(integrationConnections)
    .where(eq(integrationConnections.tenantId, tenantId)),
  credentials: rows<{ name: string; valueEnc: string; kid: string | null }>(
    await db.execute(
      sql`select name, value_enc as "valueEnc", kid from integration_credentials
          where tenant_id = ${tenantId}::uuid order by name`
    )
  ),
})

describe('the upgrade from 4.x', () => {
  it.each(WEB_SEARCH_PROVIDERS)('%s: the moved key searches, on its own host', async provider => {
    const { tenantId, id } = await on4x({ provider })
    await migrate()
    const { answer, calls } = await searchWith(tenantId)
    expect(answer).toMatchObject({ provider, results: [{ url: 'https://w.example.com/a' }] })
    expect(calls.map(c => [c.url.hostname, keysOf(c.headers)])).toEqual([
      [HOSTS[provider], [keyIn(provider, 'key-4x')]],
    ])
    expect(await stored(tenantId)).toMatchObject({
      old: 0,
      installations: [{ enabled: true, settings: { provider, maxResults: '3' } }],
      connections: [{ id, ownerType: 'org', keySetting: provider, state: 'healthy' }],
    })
  })

  it.each([
    ['as 4.x seals them now', true],
    ['from before the key ring', false],
  ])('opens a key sealed %s, and binds it to its row on the first read', async (_, labelled) => {
    const { tenantId } = await on4x({}, labelled)
    await migrate()
    expect((await stored(tenantId)).credentials).toMatchObject([{ name: 'apiKey', kid: null }])
    expect((await searchWith(tenantId)).answer.provider).toBe('brave')
    expect((await stored(tenantId)).credentials[0]?.valueEnc).toMatch(/^v1\./)
    expect((await searchWith(tenantId)).answer.provider).toBe('brave')
  })

  it('needs the label left off: copied with it, the key does not open', async () => {
    const { tenantId } = await on4x()
    expect(VERBATIM).not.toBe(FRAGMENT)
    await migrate(VERBATIM)
    const { calls } = theWeb()
    const [tool] = await tools(tenantId)
    const outcome = await Promise.resolve(tool?.handler?.({ query: 'q' } as never)).catch(
      () => 'threw'
    )
    expect(String(outcome)).not.toContain('w.example.com')
    expect(calls).toHaveLength(0)
  })

  it('carries each tool’s choice under its name now, and one it cannot read asks first', async () => {
    const chose = async (choices: Row['tools']) => {
      const { tenantId } = await on4x({ tools: choices })
      await migrate()
      const built = await tools(tenantId)
      return built.map(t => [t.name, t.requiresApproval === true])
    }
    expect(await chose({})).toEqual([
      ['web_search', false],
      ['web_fetch_page', false],
    ])
    expect(await chose({ web_search: 'ask', fetch_page: 'off' })).toEqual([['web_search', true]])
    expect(await chose({ web_search: 'off', fetch_page: 'allow' })).toEqual([
      ['web_fetch_page', false],
    ])
    expect(await chose({ fetch_page: 'perhaps' })).toEqual([
      ['web_search', false],
      ['web_fetch_page', true],
    ])
  })

  it('one that was turned off stays off, with its key', async () => {
    const admin = await on4x({ enabled: false })
    await migrate()
    expect(await tools(admin.tenantId)).toEqual([])
    expect((await save(admin, { enabled: true })).status).toBe(200)
    expect((await searchWith(admin.tenantId)).answer.provider).toBe('brave')
  })

  it('one that never saved a key keeps its choices, and only needs one', async () => {
    const admin = await on4x({ key: null, enabled: false, provider: 'exa', maxResults: 7 })
    await migrate()
    expect(await card(admin)).toMatchObject({
      organisationConnections: [],
      settingsForm: { values: { provider: 'exa', maxResults: '7' } },
    })
    expect((await stored(admin.tenantId)).old).toBe(0)
    theWeb()
    await save(admin, { enabled: true })
    expect((await giveKey(admin, 'first-key')).status).toBe(200)
  })

  it('an admin sees it connected, and changes the provider as anyone would', async () => {
    const admin = await on4x()
    await migrate()
    expect(await card(admin)).toMatchObject({
      organisationConnections: [{ id: admin.id, label: 'Brave Search', state: 'healthy' }],
      settingsForm: { values: { provider: 'brave', maxResults: '3' } },
    })
    await save(admin, { settings: { provider: 'exa' } })
    expect((await stored(admin.tenantId)).credentials).toEqual([])
  })

  it('leaves everyone else alone, and changes nothing the second time', async () => {
    const mine = await on4x({ tools: { web_search: 'ask' } })
    const never = await organisation()
    await migrate()
    const once = await stored(mine.tenantId)
    expect(once).toMatchObject({ old: 0, connections: [{ id: mine.id }] })
    await migrate()
    expect(await stored(mine.tenantId)).toEqual(once)
    expect(await stored(never.tenantId)).toEqual({
      old: 0,
      installations: [],
      connections: [],
      credentials: [],
    })
  })

  it('does not take the place of what an admin set up on 5.0.0 before it ran', async () => {
    const admin = await on4x({ provider: 'exa' })
    theWeb()
    await save(admin, { enabled: true, settings: { provider: 'brave' } })
    await giveKey(admin, 'new-key')
    await migrate()
    const { answer, calls } = await searchWith(admin.tenantId)
    expect(answer.provider).toBe('brave')
    expect(calls[0]?.headers.get('x-subscription-token')).toBe('new-key')
    // The old key is not thrown away either.
    expect((await stored(admin.tenantId)).old).toBe(1)
  })

  it('does not join a key to another provider an admin has chosen since', async () => {
    const admin = await on4x({ provider: 'exa' })
    await save(admin, { enabled: true, settings: { provider: 'brave' } })
    await migrate()
    expect(await stored(admin.tenantId)).toMatchObject({ old: 1, connections: [], credentials: [] })
  })

  it('leaves a row it could not have written where it is', async () => {
    const { tenantId } = await on4x({ provider: 'altavista' })
    await migrate()
    expect(await stored(tenantId)).toMatchObject({ old: 1, installations: [], connections: [] })
  })
})
