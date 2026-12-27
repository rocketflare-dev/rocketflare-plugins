/**
 * The engine tests' fixtures: the package's `./testing` (FreeAgent's canned books) plus what needs the
 * test kit: the fake vendor, an env with FreeAgent configured, a connection made without a browser, and
 * an organisation with its owner signed in.
 */
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  setupTestDatabase,
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { connectAs, fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { vi } from 'vitest'
import {
  API,
  FREEAGENT_TEST_VARS,
  freeagentIntegration,
  type Handler,
  ORIGIN,
} from '../../src/testing'

export * from '../../src/testing'

/**
 * The test database, asked for at each use. Not a handle held at module scope: the api project
 * shares one module registry per worker, so this module outlives the file that first imported it,
 * and `tests/api-setup.ts` ends every database handle after each file. A handle kept here was the
 * ended one in whichever freeagent file ran second in a worker (`CONNECTION_ENDED`).
 */
const db = () => setupTestDatabase()

export function freeagentEnv(vars: Record<string, string> = {}): TestEnv {
  return createTestEnv({ ...FREEAGENT_TEST_VARS, ...vars } as Partial<TestEnv>)
}

/**
 * FreeAgent's sandbox answering `routes`, as the global `fetch` the kit's client calls. The test's
 * `afterEach` puts the real one back (`vi.unstubAllGlobals()`). A call to any other host fails.
 */
export function freeagentAnswers(routes: Record<string, Handler>, host = API) {
  const vendor = fakeVendor({ hosts: [new URL(host).hostname], routes })
  vi.stubGlobal('fetch', vendor.fetch)
  return vendor
}

/** Connect an organisation without a browser: a fresh access token, so no refresh on first use. */
export async function connect(tenantId: string, userId: string, expiresInMs = 3_600_000) {
  const { connection } = await connectAs(
    db() as never,
    { id: tenantId },
    { id: userId },
    freeagentIntegration,
    {
      access: { value: 'access-0', expiresAt: new Date(Date.now() + expiresInMs) },
      refresh: 'refresh-0',
    },
    { owner: 'org', environment: 'sandbox' }
  )
  return connection
}

export async function person(tenantId: string, role: string) {
  const user = await createTestUser(db())
  await linkUserToTenant(db(), user.id, tenantId, role as never)
  return {
    userId: user.id,
    cookie: {
      ...sessionCookieHeader(await createTestSession(db(), user.id, tenantId)),
      ...ORIGIN,
    },
  }
}

export async function tenantWithOwner() {
  const tenantId = (await createTestTenant(db())).id
  return { tenantId, ...(await person(tenantId, 'owner')) }
}
