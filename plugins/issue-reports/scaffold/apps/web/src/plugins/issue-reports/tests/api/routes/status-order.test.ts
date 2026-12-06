/**
 * `GET /api/issue-reports/status`, pinned at the HTTP edge before its handler moved into a
 * service: the 401 envelope byte for byte, every built-in role's answer (each may start an agent
 * run, so each may ask), and the exact body for each half-configured deployment. Written against
 * the handler as it was and unchanged after.
 */
import {
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const STATUS = '/api/issue-reports/status'

async function signedIn(role: 'owner' | 'admin' | 'member' | 'support') {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
}

describe('GET /api/issue-reports/status', () => {
  it('without a session is the exact 401 envelope', async () => {
    const res = await request(STATUS, {}, { env: createTestEnv() })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({
      error: 'Authentication required',
      statusCode: 401,
      code: 'unauthorized',
    })
  })

  it('every built-in role may ask, and reads the same answer', async () => {
    const env = createTestEnv({
      ISSUE_REPORTS_GITHUB_REPO: 'acme/app',
      ISSUE_REPORTS_GITHUB_TOKEN: 'ghp_x',
    } as Partial<TestEnv>)
    for (const role of ['owner', 'admin', 'member', 'support'] as const) {
      const res = await request(STATUS, { headers: await signedIn(role) }, { env })
      expect(res.status, role).toBe(200)
      expect(await res.json(), role).toEqual({ configured: true, repo: 'acme/app' })
    }
  })

  it('a token without a repository, or neither, is not configured and names nothing', async () => {
    const headers = await signedIn('member')
    for (const vars of [{ ISSUE_REPORTS_GITHUB_TOKEN: 'ghp_x' }, {}]) {
      const env = createTestEnv(vars as Partial<TestEnv>)
      const res = await request(STATUS, { headers }, { env })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ configured: false, repo: null })
    }
  })
})
