/**
 * `/api/issue-reports/repository`: an admin chooses where the organisation's reports go, GitHub is
 * asked as the organisation before it is used, and nobody else can see or change it.
 */

import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { kitDefaultRoleMatrix, withRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  runQueuedJobs,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { connectAs } from '@rocketflare/kit-testkit/integrations'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import {
  ISSUE_REPORTS_CHECK_JOB,
  type IssueReportsRepository,
  issueReportsRepositorySchema,
} from '@rocketflare/plugin-issue-reports/contracts'
import { checkRepository } from '@rocketflare/plugin-issue-reports/public'
import { issueReportsSettings } from '@rocketflare/plugin-issue-reports/schema'
import {
  FakeGithub,
  githubStandIn,
  githubStandInPlugin,
} from '@rocketflare/plugin-issue-reports/testing'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The rows this feature ships with, whatever cells the app has chosen since.
withRoleMatrix(kitDefaultRoleMatrix)
const githubInstalled = testHost.units.some(unit =>
  (unit as { integrations?: readonly { id: string }[] }).integrations?.some(i => i.id === 'github')
)
withServerPlugins(githubInstalled ? [] : [githubStandInPlugin])

const db = setupTestDatabase()
const PATH = '/api/issue-reports/repository'

const testEnv = (vars: Record<string, string> = {}) =>
  createTestEnv({
    FEATURES_ENABLED: 'integrations',
    OAUTH_ENCRYPTION_KEY: 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz',
    ISSUE_REPORTS_GITHUB_REPO: 'operator/reports',
    ISSUE_REPORTS_GITHUB_TOKEN: 'ghp_deployment',
    ...vars,
  } as Partial<TestEnv>)

let github: FakeGithub
beforeEach(() => {
  github = new FakeGithub({
    'acme/app': { id: 2, writers: ['org-token', 'ghp_deployment'] },
    'acme/public': { id: 3, isPublic: true, writers: ['org-token'] },
    // Anybody may read it, and this token may not write to it.
    'big/framework': { id: 4, isPublic: true, writers: [] },
    'acme/no-issues': { id: 5, writers: ['org-token'], hasIssues: false },
    'acme/old': { id: 6, writers: ['org-token'], archived: true },
    'person/own': { id: 7, writers: ['personal'] },
  })
  vi.stubGlobal('fetch', github.fetch)
})
afterEach(() => void vi.unstubAllGlobals())

async function person(tenantId: string, role: 'owner' | 'admin' | 'member') {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  const headers = {
    ...sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
    Origin: 'http://localhost:3000',
    'Content-Type': 'application/json',
  }
  return { id: user.id, headers }
}

async function organisation({ connected = true } = {}) {
  const tenantId = (await createTestTenant(db)).id
  const admin = await person(tenantId, 'admin')
  if (connected) {
    await connectAs(
      db as never,
      { id: tenantId },
      admin,
      githubStandIn,
      { token: 'org-token' },
      { owner: 'org' }
    )
  }
  return { tenantId, admin }
}

type Headers = Record<string, string>
const read = async (env: TestEnv, headers: Headers) =>
  issueReportsRepositorySchema.parse(await json(await request(PATH, { headers }, { env })))
const put = (env: TestEnv, headers: Headers, repository: string) =>
  request(PATH, { method: 'PUT', headers, body: JSON.stringify({ repository }) }, { env })

/** Ask for a repository and let the queued check run. */
async function chooseAndCheck(
  env: TestEnv,
  headers: Headers,
  repository: string
): Promise<IssueReportsRepository> {
  expect((await put(env, headers, repository)).status).toBe(202)
  await runQueuedJobs(env, db as never, ISSUE_REPORTS_CHECK_JOB)
  return read(env, headers)
}

describe('choosing a repository', () => {
  it('is checked as the organisation, then used, and the old one holds until then', async () => {
    const env = testEnv()
    const { admin } = await organisation()
    expect(await read(env, admin.headers)).toMatchObject({
      deploymentRepo: 'operator/reports',
      connection: { status: 'connected' },
      chosen: null,
      check: null,
    })
    const res = await put(env, admin.headers, 'https://github.com/acme/app')
    expect(await json(res)).toMatchObject({
      chosen: null,
      check: { repository: 'acme/app', problem: null },
    })
    expect(github.calls).toEqual([])
    await runQueuedJobs(env, db as never, ISSUE_REPORTS_CHECK_JOB)
    expect(await read(env, admin.headers)).toMatchObject({
      chosen: { repository: 'acme/app', isPublic: false, problem: null },
      check: null,
    })
    expect(new Set(github.calls.map(c => c.token))).toEqual(new Set(['org-token']))
    // Asking whether issues may be opened opened none.
    expect(github.issues).toEqual([])
    const status = await request('/api/issue-reports/status', { headers: admin.headers }, { env })
    expect(await json(status)).toEqual({ configured: true, repo: 'acme/app' })
  })

  it('says a public one is public', async () => {
    const { admin } = await organisation()
    const after = await chooseAndCheck(testEnv(), admin.headers, 'acme/public')
    expect(after.chosen).toMatchObject({ repository: 'acme/public', isPublic: true })
  })

  it.each([
    ['acme/missing', /no acme\/missing/],
    ['person/own', /no person\/own/],
    ['big/framework', /may not open issues/],
    ['acme/no-issues', /Issues are turned off/],
    ['acme/old', /archived/],
  ])('refuses %s, says why, and keeps the one in use', async (repository, why) => {
    const env = testEnv()
    const { admin } = await organisation()
    await chooseAndCheck(env, admin.headers, 'acme/app')
    const after = await chooseAndCheck(env, admin.headers, repository)
    expect(after.chosen?.repository).toBe('acme/app')
    expect(after.check).toEqual({ repository, problem: expect.stringMatching(why) })
    expect(github.issues).toEqual([])
    expect(github.calls.map(c => c.token)).not.toContain('ghp_deployment')
  })

  it('an older check that runs late changes nothing', async () => {
    const env = testEnv()
    const { admin } = await organisation()
    await put(env, admin.headers, 'acme/public')
    await put(env, admin.headers, 'acme/app')
    // Both are delivered; only the second still names a check.
    await runQueuedJobs(env, db as never, ISSUE_REPORTS_CHECK_JOB)
    expect((await read(env, admin.headers)).chosen?.repository).toBe('acme/app')
    expect(github.calls.map(c => c.path)).not.toContain('/repos/acme/public')
  })

  it('one given up while GitHub is being asked stays given up', async () => {
    const env = testEnv()
    const { admin } = await organisation()
    await put(env, admin.headers, 'acme/app')
    github.before = async call => {
      if (call.method !== 'POST') return undefined
      await request(PATH, { method: 'DELETE', headers: admin.headers }, { env })
      return undefined
    }
    await runQueuedJobs(env, db as never, ISSUE_REPORTS_CHECK_JOB)
    expect((await read(env, admin.headers)).chosen).toBeNull()
  })

  it('refuses a name that is not one, and an organisation with no account', async () => {
    const env = testEnv()
    const { admin } = await organisation()
    expect((await put(env, admin.headers, '../..')).status).toBe(400)
    const without = await organisation({ connected: false })
    const res = await put(env, without.admin.headers, 'acme/app')
    expect(res.status).toBe(409)
    expect((await json<{ error: string }>(res)).error).toMatch(/not connected/)
    expect(stubs(env).queue.messages).toEqual([])
  })

  it('giving it up goes back to the deployment’s', async () => {
    const env = testEnv()
    const { admin } = await organisation()
    await chooseAndCheck(env, admin.headers, 'acme/app')
    const res = await request(PATH, { method: 'DELETE', headers: admin.headers }, { env })
    expect(await json(res)).toMatchObject({ chosen: null, deploymentRepo: 'operator/reports' })
  })
})

describe('a chosen repository that cannot be used', () => {
  it('is said to everybody, and never replaced by the deployment’s', async () => {
    const env = testEnv()
    const { tenantId, admin } = await organisation()
    await chooseAndCheck(env, admin.headers, 'acme/app')
    const member = await person(tenantId, 'member')
    // The feature off is the operator's own way to break every connection at once.
    const off = testEnv({ FEATURES_DISABLED: 'integrations' })
    const status = await request(
      '/api/issue-reports/status',
      { headers: member.headers },
      { env: off }
    )
    expect(await json(status)).toEqual({
      configured: false,
      repo: null,
      problem: expect.stringMatching(/turned off/),
    })
  })
})

describe('who may', () => {
  it('a member reads and changes nothing, and nothing is queued', async () => {
    const env = testEnv()
    const { tenantId, admin } = await organisation()
    await chooseAndCheck(env, admin.headers, 'acme/app')
    const queued = stubs(env).queue.messages.length
    const { headers } = await person(tenantId, 'member')
    expect((await request(PATH, { headers }, { env })).status).toBe(403)
    expect((await put(env, headers, 'acme/public')).status).toBe(403)
    expect((await request(PATH, { method: 'DELETE', headers }, { env })).status).toBe(403)
    expect(stubs(env).queue.messages).toHaveLength(queued)
    expect((await read(env, admin.headers)).chosen?.repository).toBe('acme/app')
  })

  it('401 without a session', async () => {
    expect((await request(PATH, {}, { env: testEnv() })).status).toBe(401)
  })
})

describe.each(['enforce', 'off'] as const)('tenant isolation (row security %s)', mode => {
  it('another organisation’s admin sees, changes and borrows nothing', async () => {
    const env = testEnv({ TENANT_SCOPE_MODE: mode })
    // A first, so that a query with no tenant in it finds A's rows.
    const a = await organisation()
    await chooseAndCheck(env, a.admin.headers, 'acme/app')
    const b = await organisation({ connected: false })
    expect(await read(env, b.admin.headers)).toEqual({
      deploymentRepo: 'operator/reports',
      connection: null,
      chosen: null,
      check: null,
    })
    const status = await request('/api/issue-reports/status', { headers: b.admin.headers }, { env })
    expect(await json(status)).toEqual({ configured: true, repo: 'operator/reports' })
    expect((await put(env, b.admin.headers, 'acme/public')).status).toBe(409)
    await request(PATH, { method: 'DELETE', headers: b.admin.headers }, { env })
    expect((await read(env, a.admin.headers)).chosen?.repository).toBe('acme/app')
  })

  it('a check for one organisation neither reads nor writes another’s row', async () => {
    const env = testEnv({ TENANT_SCOPE_MODE: mode })
    const a = await organisation()
    const b = await organisation()
    await put(env, a.admin.headers, 'acme/app')
    await put(env, b.admin.headers, 'acme/public')
    const [ofA] = await db
      .select()
      .from(issueReportsSettings)
      .where(eq(issueReportsSettings.tenantId, a.tenantId))
    // The worst case: B's check carries the same id as A's.
    const checkId = ofA?.checkId ?? ''
    await db
      .update(issueReportsSettings)
      .set({ checkId })
      .where(eq(issueReportsSettings.tenantId, b.tenantId))
    await checkRepository(makeJobCtx({ db, env }), { tenantId: b.tenantId, checkId })
    expect((await read(env, b.admin.headers)).chosen?.repository).toBe('acme/public')
    expect((await read(env, a.admin.headers)).chosen).toBeNull()
  })
})
