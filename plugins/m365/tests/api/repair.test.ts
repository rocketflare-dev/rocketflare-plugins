/**
 * An app that ran the connectors 5.0.0 data migration (`migrations/plugin-m365-repair-…sql`): its
 * sealed values open again, what the kit sealed itself is left alone, and the hourly tick starts the
 * first sync of a connection that has none. Every value is sealed by the kit's own `sealSecret`.
 */
import { readFileSync } from 'node:fs'
import { rows } from '@rocketflare/kit-sdk/db'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import { sealSecret } from '@rocketflare/kit-sdk/secrets'
import {
  createTestEnv,
  createTestTenant,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { makeCronCtx, makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { M365_FLAG, M365_ID, M365_SYNC_JOB } from '../../src/contracts/index'
import { m365Integration } from '../../src/integration'
import { m365DirectoryUsers } from '../../src/schema'
import { runSync } from '../../src/sync/engine'
import { enqueueDueSyncs } from '../../src/sync/scheduled'

const db = setupTestDatabase()
const env = createTestEnv({
  FEATURES_ENABLED: `integrations,${M365_FLAG}`,
  OAUTH_ENCRYPTION_KEY: 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz',
  M365_CLIENT_ID: 'operator-app',
  M365_CLIENT_SECRET: 'operator-secret',
})
const { config } = makeJobCtx({ db, env })
const FRAGMENT = readFileSync(
  new URL('../../migrations/plugin-m365-repair-sealed-values.sql', import.meta.url),
  'utf8'
)
const MIGRATED = { allowUserConnections: false, extraScopes: [], mcpServers: 'off' }

const routes: Record<string, unknown> = {
  '/v1.0/users/delta': {
    value: [{ id: 'u-1', displayName: 'Ada', mail: 'ada@contoso.test' }],
    '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/users/delta?$deltatoken=1',
  },
  '/v1.0/groups/delta': {
    value: [],
    '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/groups/delta?$deltatoken=1',
  },
}
const vendor = fakeVendor({ hosts: m365Integration.hosts, routes })
beforeEach(() => {
  vendor.reset()
  vendor.install()
})

async function repair() {
  for (const statement of FRAGMENT.split('--> statement-breakpoint')) {
    await db.execute(sql.raw(statement))
  }
}

interface Row {
  /** Bound to its row, as the kit writes one, and not as the migration copied one. */
  readonly kitSealed?: boolean
  readonly integrationId?: string
  readonly ownApp?: 'migrated' | 'saved-since' | 'other-policy'
  readonly expired?: boolean
}

/** An organisation as that migration left it, or with a value the kit has sealed since. */
async function organisation({ kitSealed, integrationId = M365_ID, ownApp, expired }: Row = {}) {
  const tenantId = (await createTestTenant(db)).id
  const installationId = crypto.randomUUID()
  const externalTenantId = crypto.randomUUID()
  routes[`POST /${externalTenantId}/oauth2/v2.0/token`] = {
    access_token: 'fresh',
    token_type: 'Bearer',
    expires_in: 3600,
  }
  const before = new Date(Date.now() - 86_400_000)
  const saved = ownApp === 'saved-since'
  const secret = saved
    ? await sealSecret(config, 'their-secret', {
        aad: `integration_installations:${installationId}:own_app_secret`,
      })
    : await sealSecret(config, 'their-secret')
  await db.insert(integrationInstallations).values({
    id: installationId,
    tenantId,
    integrationId,
    enabled: true,
    externalTenantId,
    policy: ownApp === 'other-policy' ? { ...MIGRATED, extraScopes: ['X'] } : MIGRATED,
    settings: {},
    createdAt: before,
    updatedAt: saved ? new Date(Date.now() + 60_000) : before,
    ...(ownApp && { appMode: 'own_app', ownAppClientId: 'their-app', ownAppSecretEnc: secret }),
  } as typeof integrationInstallations.$inferInsert)
  const connectionId = crypto.randomUUID()
  await db.insert(integrationConnections).values({
    id: connectionId,
    tenantId,
    installationId,
    integrationId,
    ownerType: 'org',
    label: 'Contoso',
    state: 'healthy',
  } as typeof integrationConnections.$inferInsert)
  const id = crypto.randomUUID()
  const token = await sealSecret(
    config,
    'migrated-token',
    kitSealed ? { aad: `integration_credentials:${id}` } : undefined
  )
  const kid = kitSealed ? token.split('.')[1] : null
  await db.execute(
    sql`insert into integration_credentials (id, tenant_id, connection_id, name, value_enc, kid, expires_at)
        values (${id}, ${tenantId}, ${connectionId}, 'access', ${token}, ${kid},
                now() + ${expired ? '-1 hour' : '1 hour'}::interval)`
  )
  const stored = async () => {
    const [credential] = rows<{ value: string }>(
      await db.execute(
        sql`select value_enc as value from integration_credentials where id = ${id}::uuid`
      )
    )
    const [installation] = await db
      .select({ secret: integrationInstallations.ownAppSecretEnc })
      .from(integrationInstallations)
      .where(eq(integrationInstallations.id, installationId))
    return { token: credential?.value, secret: installation?.secret }
  }
  return { tenantId, connectionId, stored, was: { token, secret: ownApp ? secret : null } }
}

/** One hourly tick for the organisation, and the jobs it queued. */
async function hourlyTick(tenantId: string) {
  const ctx = makeCronCtx({ db, env })
  const queued: { type: string; payload: { cursorId: string } }[] = []
  await enqueueDueSyncs({
    ...ctx,
    tenantId,
    enqueueMany: async (jobs: never[]) => void queued.push(...jobs),
  } as unknown as Parameters<typeof enqueueDueSyncs>[0])
  const outcomes = []
  for (const { type, payload } of queued) {
    expect(type).toBe(M365_SYNC_JOB)
    outcomes.push(await runSync(makeJobCtx({ db, env }), { tenantId, cursorId: payload.cursorId }))
  }
  return outcomes.map(o => o.kind)
}

const authorization = (path: string) =>
  vendor.calls.find(c => c.url.pathname === path)?.headers.get('authorization')

describe('a value the connectors 5.0.0 migration left unreadable', () => {
  it('a token opens again, is sealed to its row, and the first sync starts with nobody reconnecting', async () => {
    const org = await organisation()
    await repair()
    expect(await hourlyTick(org.tenantId)).toEqual(['done', 'done'])
    expect(authorization('/v1.0/users/delta')).toBe('Bearer migrated-token')
    expect(vendor.calls.some(c => c.url.pathname.endsWith('/token'))).toBe(false)
    expect((await org.stored()).token).toMatch(/^v1\./)
    const people = await db
      .select()
      .from(m365DirectoryUsers)
      .where(eq(m365DirectoryUsers.tenantId, org.tenantId))
    expect(people.map(p => p.email)).toEqual(['ada@contoso.test'])
  })

  it('an organisation’s own app secret opens again, for the next token', async () => {
    const org = await organisation({ ownApp: 'migrated', expired: true })
    await repair()
    expect(await hourlyTick(org.tenantId)).toEqual(['done', 'done'])
    const minted = vendor.calls.find(c => c.url.pathname.endsWith('/token'))
    const sent = `${minted?.body} ${minted?.headers.get('authorization')}`
    expect(sent).toContain('their-app')
    expect(sent).toContain('their-secret')
    expect(authorization('/v1.0/users/delta')).toBe('Bearer fresh')
  })

  it('is repaired once: a second run changes nothing', async () => {
    const org = await organisation({ ownApp: 'migrated' })
    await repair()
    const once = await org.stored()
    expect(once.token).not.toMatch(/^v1\./)
    expect(once.secret).not.toMatch(/^v1\./)
    await repair()
    expect(await org.stored()).toEqual(once)
  })
})

describe('everything else is left alone', () => {
  it.each<[string, Row]>([
    ['a token and secret the kit sealed', { kitSealed: true, ownApp: 'saved-since' }],
    ['a secret beside a token the kit has sealed since', { kitSealed: true, ownApp: 'migrated' }],
    ['another integration', { integrationId: 'example', ownApp: 'migrated' }],
  ])('%s', async (_name, row) => {
    const org = await organisation(row)
    await repair()
    expect(await org.stored()).toEqual(org.was)
  })

  it.each(['saved-since', 'other-policy'] as const)(
    'a secret on an installation %s, though its token is repaired',
    async ownApp => {
      const org = await organisation({ ownApp })
      await repair()
      const now = await org.stored()
      expect(now.secret).toBe(org.was.secret)
      expect(now.token).not.toBe(org.was.token)
    }
  )
})
