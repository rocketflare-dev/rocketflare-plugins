/**
 * The 4.x → 5.0 move onto `kit:integrations`, in place: a pre-migration installation with a sealed
 * token and a sync cursor is run through the data fragment (`migrations/plugin-connectors-on-
 * integrations.sql`, what the host pastes into `pnpm db:generate --custom`), then synced against a
 * fake vendor with NO reconnect — the sealed token opens under the kit's keyring, an expired one is
 * minted anew by the kit from the installation (no `grant` is stored, by anybody), the cursor resumes
 * where 4.x left it, and the kit's
 * Settings → Integrations shows and manages the connection. 4.x sealed before the kit had a keyring:
 * its values are unprefixed and unbound ("version 0"), and the kit's vault opens them and binds them
 * to their new rows itself; this plugin re-seals nothing.
 */
import { readFileSync } from 'node:fs'
import { rows } from '@rocketflare/kit-sdk/db'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import { openSecret, sealSecret } from '@rocketflare/kit-sdk/secrets'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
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
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  connectorsCalendarEvents,
  connectorsConnections,
  connectorsDirectoryUsers,
  connectorsInstallations,
  connectorsSyncCursors,
} from '../../src/schema'
import { runSync } from '../../src/services/sync'
import {
  FAKE_HOSTS,
  FAKE_ROUTES,
  fakeIntegration,
  fakeProvider,
  resetScript,
  script,
  setConnectorProvidersForTests,
} from '../../src/testing'

const db = setupTestDatabase()

/** The credentials the kit holds for a connection (no schema symbol offers the table: read by name). */
async function credentialsOf(where: { tenantId?: string; connectionId?: string }) {
  return rows<{ id: string; name: string; valueEnc: string }>(
    await db.execute(
      sql`select id, name, value_enc as "valueEnc" from integration_credentials
          where (${where.tenantId ?? null}::uuid is null or tenant_id = ${where.tenantId ?? null}::uuid)
            and (${where.connectionId ?? null}::uuid is null or connection_id = ${where.connectionId ?? null}::uuid)`
    )
  )
}
const vendor = fakeVendor({ hosts: FAKE_HOSTS, routes: FAKE_ROUTES })
const FRAGMENT = readFileSync(
  new URL('../../migrations/plugin-connectors-on-integrations.sql', import.meta.url),
  'utf8'
)

withServerPlugins([
  { shared: { id: 'connectors-migration-fake' }, integrations: [fakeIntegration] },
])

const KEY = 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz'
const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })

/** A value as 4.x sealed it: the keyring's output without its `v1.<kid>.` prefix, bound to nothing. */
async function sealedLike4x(config: Parameters<typeof sealSecret>[0], value: string) {
  return (await sealSecret(config, value)).replace(/^v1\.[^.]+\./, '')
}

const suffix = crypto.randomUUID().slice(0, 8)
const aliceEmail = `alice-${suffix}@contoso.test`
const bobEmail = `bob-${suffix}@contoso.test`

let tenantId: string
let ownerId: string
let ownerCookie: Record<string, string>
let installationId: string
let connectionId: string
let mailboxConnectionId: string
let usersCursorId: string
let mailboxCursorId: string
let directoryUserId: string
const OLD_TOKEN = `old-4x-token-${suffix}`

async function runFragment() {
  for (const statement of FRAGMENT.split('--> statement-breakpoint')) {
    if (statement.trim()) await db.execute(sql.raw(statement))
  }
}

/** The tables the fragment writes and reads, as counts: a re-run must change none. */
async function shape() {
  const rows = await Promise.all([
    db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, tenantId)),
    db.select().from(integrationConnections).where(eq(integrationConnections.tenantId, tenantId)),
    credentialsOf({ tenantId }),
    db.select().from(connectorsInstallations).where(eq(connectorsInstallations.tenantId, tenantId)),
    db.select().from(connectorsConnections).where(eq(connectorsConnections.tenantId, tenantId)),
  ])
  return rows.map(r => r.length)
}

beforeAll(async () => {
  setConnectorProvidersForTests([fakeProvider])
  tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db, { email: `owner-${suffix}@example.test` })
  ownerId = owner.id
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenantId))
  for (const email of [aliceEmail, bobEmail]) {
    const user = await createTestUser(db, { email })
    await linkUserToTenant(db, user.id, tenantId, 'member')
  }

  // ---- What a 4.x organisation holds: its installation, a sealed token, a cursor mid-delta. ----
  const config = makeJobCtx({ db, env }).config
  const [installation] = await db
    .insert(connectorsInstallations)
    .values({
      tenantId,
      provider: 'fake',
      status: 'active',
      appMode: 'byo',
      byoClientId: 'their-app',
      byoSecretEnc: await sealedLike4x(config, 'their-secret'),
      externalTenantId: `ext-${suffix}`,
      displayName: 'Contoso',
      grantedScopes: ['Everything.Read'],
      settings: { note: 'kept' },
      installedByUserId: ownerId,
    })
    .returning()
  installationId = installation?.id ?? ''
  const [org] = await db
    .insert(connectorsConnections)
    .values({
      tenantId,
      installationId,
      ownerType: 'tenant',
      authKind: 'app_only',
      subject: '*',
      accessTokenEnc: await sealedLike4x(config, OLD_TOKEN),
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      scopes: ['Everything.Read'],
    })
    .returning()
  connectionId = org?.id ?? ''
  const [alice] = await db
    .insert(connectorsDirectoryUsers)
    .values({
      tenantId,
      installationId,
      externalId: 'u-alice',
      email: aliceEmail,
      displayName: 'Alice',
    })
    .returning()
  directoryUserId = alice?.id ?? ''
  const [mailbox] = await db
    .insert(connectorsConnections)
    .values({
      tenantId,
      installationId,
      ownerType: 'tenant',
      authKind: 'app_only',
      subject: 'u-alice',
      directoryUserId,
      scopes: [],
    })
    .returning()
  mailboxConnectionId = mailbox?.id ?? ''
  const [users] = await db
    .insert(connectorsSyncCursors)
    .values({ tenantId, connectionId, resource: 'users', cursor: 'users-delta-1' })
    .returning()
  usersCursorId = users?.id ?? ''
  const [cal] = await db
    .insert(connectorsSyncCursors)
    .values({ tenantId, connectionId: mailboxConnectionId, resource: 'calendar', cursor: 'ev-a-1' })
    .returning()
  mailboxCursorId = cal?.id ?? ''
  await db.insert(connectorsCalendarEvents).values({
    tenantId,
    connectionId: mailboxConnectionId,
    externalId: 'e-old',
    ownerUserId: ownerId,
    title: 'Old meeting',
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3_600_000),
  })
})

afterAll(() => setConnectorProvidersForTests(null))

describe('the data fragment', () => {
  it('copies the installation, the connection and the sealed token, and re-points the sync’s rows', async () => {
    await runFragment()

    const [kitInstallation] = await db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, tenantId),
          eq(integrationInstallations.integrationId, 'fake')
        )
      )
    expect(kitInstallation).toMatchObject({
      enabled: true,
      appMode: 'own_app',
      ownAppClientId: 'their-app',
      externalTenantId: `ext-${suffix}`,
      settings: { note: 'kept' },
      updatedByUserId: ownerId,
    })
    // The bring-your-own secret is copied as sealed, never opened by the migration.
    expect(kitInstallation?.ownAppSecretEnc).toBeTruthy()
    expect(kitInstallation?.ownAppSecretEnc).not.toContain('their-secret')

    const [kitConnection] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, connectionId))
    expect(kitConnection).toMatchObject({
      tenantId,
      integrationId: 'fake',
      ownerType: 'org',
      ownerUserId: null,
      state: 'healthy',
      label: 'Contoso',
      createdByUserId: ownerId,
    })
    const credentials = await credentialsOf({ connectionId })
    expect(credentials.map(c => c.name)).toEqual(['access'])
    expect(credentials[0]?.valueEnc).not.toContain(OLD_TOKEN)

    // The sync's rows: same cursor position, now on the kit's connection; the mailbox is a subject.
    const cursors = await db
      .select()
      .from(connectorsSyncCursors)
      .where(eq(connectorsSyncCursors.tenantId, tenantId))
    const users = cursors.find(c => c.id === usersCursorId)
    const calendar = cursors.find(c => c.id === mailboxCursorId)
    expect(users).toMatchObject({
      integrationConnectionId: connectionId,
      subject: '*',
      cursor: 'users-delta-1',
    })
    expect(calendar).toMatchObject({
      integrationConnectionId: connectionId,
      subject: 'u-alice',
      directoryUserId,
      cursor: 'ev-a-1',
    })
    const [person] = await db
      .select()
      .from(connectorsDirectoryUsers)
      .where(eq(connectorsDirectoryUsers.id, directoryUserId))
    expect(person?.integrationConnectionId).toBe(connectionId)
    const [event] = await db
      .select()
      .from(connectorsCalendarEvents)
      .where(eq(connectorsCalendarEvents.tenantId, tenantId))
    expect(event).toMatchObject({ integrationConnectionId: connectionId, subject: 'u-alice' })

    // The legacy tables are emptied now and dropped in the next release.
    expect(await shape()).toEqual([1, 1, 1, 0, 0])
  })

  it('is idempotent: a second run changes nothing', async () => {
    const before = await shape()
    await runFragment()
    await runFragment()
    expect(await shape()).toEqual(before)
  })
})

describe('after the move, with no reconnect', () => {
  it('syncs from the cursor 4.x left, opening the sealed token it carried', async () => {
    resetScript(suffix, aliceEmail, bobEmail)
    vendor.install()
    const ctx = makeJobCtx({ db, env })
    const config = ctx.config
    script.users.set('users-delta-1', {
      items: [{ externalId: 'u-bob', email: bobEmail, displayName: 'Bob' }],
      removed: [],
      next: null,
      final: 'users-delta-2',
    })
    const outcome = await runSync(ctx, { tenantId, cursorId: usersCursorId })
    expect(outcome).toMatchObject({ kind: 'done' })
    const [after] = await db
      .select()
      .from(connectorsSyncCursors)
      .where(eq(connectorsSyncCursors.id, usersCursorId))
    expect(after).toMatchObject({ cursor: 'users-delta-2', lastError: null })
    // The vendor saw the token 4.x sealed, presented by the kit's client.
    expect(vendor.calls.length).toBeGreaterThan(0)
    expect(vendor.calls[0]?.headers.get('authorization')).toBe(`Bearer ${OLD_TOKEN}`)
    // Nothing asked anybody to reconnect, and nothing but the cached token is stored: the plugin
    // writes no credential (the kit mints the next token from the installation).
    const names = (await credentialsOf({ connectionId })).map(c => c.name).sort()
    expect(names).toEqual(['access'])
    // The kit's vault sealed the cached token again, bound to its new row (a v1 value now), and the
    // organisation's own app secret, sealed as 4.x left it, still opens for the kit's own opening.
    const access = (await credentialsOf({ connectionId })).find(c => c.name === 'access')
    expect(access?.valueEnc).toMatch(/^v1\.[0-9a-f]{8}\./)
    expect(
      await openSecret(config, access?.valueEnc ?? '', {
        aad: `integration_credentials:${access?.id}`,
      })
    ).toBe(OLD_TOKEN)
    const [own] = await db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, tenantId))
    expect(
      await openSecret(config, own?.ownAppSecretEnc ?? '', {
        aad: `integration_installations:${own?.id}:own_app_secret`,
      })
    ).toBe('their-secret')
    const [conn] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, connectionId))
    expect(conn?.state).toBe('healthy')
  })

  it('R2 an expired migrated token is minted anew by the kit from the installation, with no grant stored', async () => {
    resetScript(suffix, aliceEmail, bobEmail)
    vendor.reset()
    vendor.install()
    await db.execute(
      sql`update integration_credentials set expires_at = now() - interval '1 hour'
          where connection_id = ${connectionId}::uuid and name = 'access'`
    )
    script.users.set('users-delta-2', {
      items: [],
      removed: [],
      next: null,
      final: 'users-delta-3',
    })
    const outcome = await runSync(makeJobCtx({ db, env }), { tenantId, cursorId: usersCursorId })
    expect(outcome).toMatchObject({ kind: 'done' })
    const mint = vendor.calls.find(c => c.url.pathname === '/token')
    expect(new URLSearchParams(mint?.body ?? '').get('grant_type')).toBe('client_credentials')
    expect(new URLSearchParams(mint?.body ?? '').get('client_id')).toBe('their-app')
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer fresh-token')
    expect((await credentialsOf({ connectionId })).map(c => c.name)).toEqual(['access'])
  })

  it('R2 the migrated connection is the kit’s to manage: Settings → Integrations lists it, and removing it removes what was synced', async () => {
    const list = await json<{ items: { id: string; integrationId: string; state: string }[] }>(
      await request('/api/integrations/connections', { headers: ownerCookie }, { env })
    )
    expect(list.items.find(c => c.id === connectionId)).toMatchObject({
      integrationId: 'fake',
      state: 'healthy',
    })
    const removed = await request(
      `/api/integrations/connections/${connectionId}`,
      { method: 'DELETE', headers: ownerCookie },
      { env }
    )
    expect(removed.status).toBe(204)
    for (const table of [
      connectorsSyncCursors,
      connectorsDirectoryUsers,
      connectorsCalendarEvents,
    ]) {
      expect(await db.select().from(table).where(eq(table.tenantId, tenantId))).toEqual([])
    }
  })
})
