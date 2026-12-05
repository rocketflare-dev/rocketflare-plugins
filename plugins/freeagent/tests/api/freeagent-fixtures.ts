/**
 * The engine tests' fixtures: the package's `./testing` (the fake FreeAgent and its books) plus the
 * three helpers that need the test kit — an env with FreeAgent configured, a connection written
 * through a job context, and an organisation with its owner signed in.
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
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { connectWith, FREEAGENT_TEST_VARS, ORIGIN } from '../../src/testing'

export * from '../../src/testing'

/**
 * The test database, asked for at each use. Not a handle held at module scope: the api project
 * shares one module registry per worker, so this module outlives the file that first imported it,
 * and `tests/api-setup.ts` ends every database handle after each file. A handle kept here was the
 * ended one in whichever freeagent file ran second in a worker (`CONNECTION_ENDED`).
 */
const db = () => setupTestDatabase()

export function freeagentEnv(): TestEnv {
  return createTestEnv({ ...FREEAGENT_TEST_VARS } as Partial<TestEnv>)
}

/** Connect a tenant directly (no browser): a fresh access token, so no refresh on first use. */
export async function connect(
  tenantId: string,
  userId: string,
  env: TestEnv,
  expiresInMs = 3_600_000
) {
  await connectWith(makeJobCtx({ db: db(), env }), tenantId, userId, expiresInMs)
}

export async function tenantWithOwner() {
  const tenantId = (await createTestTenant(db())).id
  const owner = await createTestUser(db())
  await linkUserToTenant(db(), owner.id, tenantId, 'owner')
  const cookie = {
    ...sessionCookieHeader(await createTestSession(db(), owner.id, tenantId)),
    ...ORIGIN,
  }
  return { tenantId, userId: owner.id, cookie }
}
