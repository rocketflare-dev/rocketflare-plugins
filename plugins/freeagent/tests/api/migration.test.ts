/**
 * 4.0.1 → 5.0.0, in place: what a connected 4.x organisation holds is put through the data fragment
 * the host pastes into `pnpm db:generate --custom` (`migrations/plugin-freeagent-on-integrations.sql`),
 * then used with NOBODY reconnecting: the copied access token goes out as it was, an expired one is
 * refreshed with the copied refresh token, and the sync goes on from its cursors.
 *
 * The tokens are sealed here with the kit's own `sealSecret`, as 4.x sealed them, in both of the forms
 * a deployment can hold: `v1.<key id>.…`, and the older one with no label.
 */
import { readFileSync } from 'node:fs'
import { rows } from '@rocketflare/kit-sdk/db'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import { sealSecret } from '@rocketflare/kit-sdk/secrets'
import { json, request, setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  freeagentBankTransactions,
  freeagentBooks,
  freeagentConnections,
  freeagentSyncState,
} from '../../src/schema'
import { freeagentClientFor, loadConnection } from '../../src/services/connection'
import { syncTenant } from '../../src/services/sync'
import {
  ACCOUNT,
  API,
  booksRoutes,
  company,
  freeagentAnswers,
  freeagentEnv,
  reply,
  TX1,
  tenantWithOwner,
  tokenReply,
} from './freeagent-fixtures'

const db = setupTestDatabase()
const env = freeagentEnv()
const FRAGMENT = readFileSync(
  new URL('../../migrations/plugin-freeagent-on-integrations.sql', import.meta.url),
  'utf8'
)
const VERBATIM = FRAGMENT.replace(
  "regexp_replace(t.value_enc, '^v1\\.[^.]+\\.', '')",
  't.value_enc'
)

afterEach(() => void vi.unstubAllGlobals())

async function migrate(fragment = FRAGMENT) {
  for (const statement of fragment.split('--> statement-breakpoint')) {
    if (statement.trim()) await db.execute(sql.raw(statement))
  }
}

const CURSOR = new Date('2026-10-01T00:00:00Z')

/** What a 4.x organisation holds. `labelled: false` is a value from before the kit's key ring. */
async function connected4x(
  over: Partial<typeof freeagentConnections.$inferInsert> = {},
  labelled = true
) {
  const who = await tenantWithOwner()
  const { config } = makeJobCtx({ db, env })
  const seal = async (value: string) => {
    const sealed = await sealSecret(config, value)
    expect(sealed).toMatch(/^v1\.[^.]+\./)
    return labelled ? sealed : sealed.replace(/^v1\.[^.]+\./, '')
  }
  const [row] = await db
    .insert(freeagentConnections)
    .values({
      tenantId: who.tenantId,
      environment: 'sandbox',
      refreshTokenEnc: await seal('refresh-4x'),
      accessTokenEnc: await seal('access-4x'),
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      companyUrl: `${API}/v2/company`,
      companyName: 'GuideMode Ltd',
      companyCurrency: 'GBP',
      connectedByUserId: who.userId,
      lastSyncAt: CURSOR,
      ...over,
    })
    .returning()
  await db.insert(freeagentSyncState).values({
    tenantId: who.tenantId,
    resource: `bank_transactions:${ACCOUNT}`,
    updatedSince: CURSOR,
  })
  await db.insert(freeagentBankTransactions).values({
    tenantId: who.tenantId,
    url: TX1,
    bankAccountUrl: ACCOUNT,
    datedOn: '2026-10-01',
    amount: '-42.50',
  })
  return { ...who, id: row?.id ?? '' }
}

const credentials = async (connectionId: string) =>
  rows<{ name: string; valueEnc: string; kid: string | null }>(
    await db.execute(
      sql`select name, value_enc as "valueEnc", kid from integration_credentials
          where connection_id = ${connectionId}::uuid order by name`
    )
  )

/** The bearer FreeAgent is called with for this organisation. */
async function bearerOf(tenantId: string, routes = {}) {
  const vendor = freeagentAnswers({ 'GET /v2/company': () => reply(company), ...routes })
  await (await freeagentClientFor(makeJobCtx({ db, env }), tenantId)).get('/v2/company')
  return vendor.calls.find(c => c.url.pathname === '/v2/company')?.headers.get('Authorization')
}

describe('the upgrade from 4.x', () => {
  it.each([
    ['as 4.x seals them now', true],
    ['from before the key ring', false],
  ])('opens the copied tokens in their new place, sealed %s', async (_, labelled) => {
    const { tenantId, id } = await connected4x({}, labelled)
    await migrate()
    expect(await loadConnection(db, tenantId)).toMatchObject({
      id,
      status: 'connected',
      environment: 'sandbox',
    })
    expect((await credentials(id)).map(c => c.kid)).toEqual([null, null])
    expect(await bearerOf(tenantId)).toBe('Bearer access-4x')
    // Read once, they are bound to their rows, and still open.
    for (const c of await credentials(id)) expect(c.valueEnc, c.name).toMatch(/^v1\./)
    expect(await bearerOf(tenantId)).toBe('Bearer access-4x')
  })

  it('refreshes an expired token with the copied refresh token, and the next one after it', async () => {
    const { tenantId, id } = await connected4x({ accessTokenExpiresAt: new Date(0) })
    await migrate()
    const sent: (string | null)[] = []
    let n = 0
    const refreshes = {
      'POST /v2/token_endpoint': ({ body }: { body: string | null }) => {
        sent.push(new URLSearchParams(body ?? '').get('refresh_token'))
        return tokenReply(++n)
      },
    }
    expect(await bearerOf(tenantId, refreshes)).toBe('Bearer access-1')
    await db.execute(
      sql`update integration_credentials set expires_at = now() - interval '1 hour'
          where connection_id = ${id}::uuid and name = 'access'`
    )
    expect(await bearerOf(tenantId, refreshes)).toBe('Bearer access-2')
    expect(sent).toEqual(['refresh-4x', 'refresh-1'])
  })

  it('needs the label left off: copied with it, no token opens', async () => {
    const { tenantId } = await connected4x()
    expect(VERBATIM).not.toBe(FRAGMENT)
    await migrate(VERBATIM)
    await expect(bearerOf(tenantId)).rejects.toThrow()
  })

  it('goes on syncing from the cursors, and the books belong to the connection', async () => {
    const { tenantId, id, cookie } = await connected4x()
    await migrate()
    const [books] = await db
      .select()
      .from(freeagentBooks)
      .where(eq(freeagentBooks.tenantId, tenantId))
    expect(books).toMatchObject({
      connectionId: id,
      environment: 'sandbox',
      companyName: 'GuideMode Ltd',
      companyCurrency: 'GBP',
      lastSyncAt: CURSOR,
    })
    const vendor = freeagentAnswers(booksRoutes({ pass: 1 }))
    const synced = await syncTenant(makeJobCtx({ db, env }), tenantId, { listeners: [] })
    expect(synced.status).toBe('synced')
    const asked = vendor.calls.find(c => c.url.pathname === '/v2/bank_transactions')
    expect(asked?.url.searchParams.get('updated_since')).toBeTruthy()

    const gone = await request(
      `/api/integrations/connections/${id}`,
      { method: 'DELETE', headers: cookie },
      { env }
    )
    expect(gone.status).toBe(204)
    expect(
      await db.$count(freeagentBankTransactions, eq(freeagentBankTransactions.tenantId, tenantId))
    ).toBe(0)
  })

  it('stays in the environment it was made in, whatever the deployment says now', async () => {
    const { tenantId } = await connected4x({ environment: 'production' })
    await migrate()
    const vendor = freeagentAnswers(
      { 'GET /v2/company': () => reply(company) },
      'https://api.freeagent.com'
    )
    await (await freeagentClientFor(makeJobCtx({ db, env }), tenantId)).get('/v2/company')
    expect(vendor.calls[0]?.url.origin).toBe('https://api.freeagent.com')
  })

  it('a connection FreeAgent had refused is moved without its dead tokens, and asks to be made again', async () => {
    const { tenantId, id, cookie } = await connected4x({ status: 'needs_reconnect' })
    await migrate()
    expect((await loadConnection(db, tenantId))?.status).toBe('needs_reconnect')
    expect(await credentials(id)).toEqual([])
    const seen = await request('/api/integrations', { headers: cookie }, { env })
    expect(JSON.stringify(await json(seen))).toContain('needs_reconnect')
  })

  it('empties the 4.x table, leaves everyone else alone, and changes nothing the second time', async () => {
    // Rows of this test's organisation only: the database is shared by every file of the run.
    const own = <T extends { tenantId: PgColumn }>(t: T) => eq(t.tenantId, mine.tenantId)
    const mine = await connected4x()
    const never = await tenantWithOwner()
    await migrate()
    const all = async () => ({
      old: await db.$count(freeagentConnections, own(freeagentConnections)),
      installations: await db
        .select()
        .from(integrationInstallations)
        .where(own(integrationInstallations)),
      connections: await db
        .select()
        .from(integrationConnections)
        .where(own(integrationConnections)),
      credentials: await credentials(mine.id),
      books: await db.select().from(freeagentBooks).where(own(freeagentBooks)),
      unowned: await db.$count(
        freeagentBankTransactions,
        and(
          eq(freeagentBankTransactions.tenantId, mine.tenantId),
          isNull(freeagentBankTransactions.connectionId)
        )
      ),
    })
    const once = await all()
    expect(once).toMatchObject({ old: 0, unowned: 0, connections: [{ id: mine.id }] })
    expect(await loadConnection(db, never.tenantId)).toBeUndefined()
    await migrate()
    expect(await all()).toEqual(once)
  })
})
