/**
 * What the engine's api tests share: organisations with a GitHub account and a chosen repository, and
 * a conversation driven through the kit's real run engine, client, vault and tables.
 */

import {
  answerRun,
  continueRun,
  readRun,
  startRun,
} from '@rocketflare/kit-testkit/fixtures/agent-runs'
import { FakeChatClient, scriptChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import {
  createTestEnv,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  setupTestDatabase,
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { connectAs } from '@rocketflare/kit-testkit/integrations'
import { ISSUE_REPORT_FILE_CHOICE, ISSUE_REPORTS_AGENT_KEY } from '../../src/contracts/index'
import { issueReportsSettings } from '../../src/schema/index'
import { type FakeGithub, githubStandIn, githubStandInPlugin } from '../../src/testing'

/** Asked for at each use: this module outlives the file that first imported it. */
export const db = () => setupTestDatabase()

export const DEPLOYMENT_TOKEN = 'ghp_deployment'
export const DEPLOYMENT_REPO = 'operator/reports'

/** The stand-in, unless the app has the `github` plugin: then its own declaration is what is tested. */
export function withGithubIntegration(): void {
  const installed = testHost.units.some(unit =>
    (unit as { integrations?: readonly { id: string }[] }).integrations?.some(
      i => i.id === 'github'
    )
  )
  withServerPlugins(installed ? [] : [githubStandInPlugin])
}

export function reportsEnv(vars: Record<string, string> = {}): TestEnv {
  return createTestEnv({
    FEATURES_ENABLED: 'integrations',
    OAUTH_ENCRYPTION_KEY: 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz',
    ISSUE_REPORTS_GITHUB_REPO: DEPLOYMENT_REPO,
    ISSUE_REPORTS_GITHUB_TOKEN: DEPLOYMENT_TOKEN,
    ...vars,
  } as Partial<TestEnv>)
}

export async function organisation() {
  const tenantId = (await createTestTenant(db())).id
  const [admin, reporter] = [await createTestUser(db()), await createTestUser(db())]
  await linkUserToTenant(db(), admin.id, tenantId, 'admin')
  await linkUserToTenant(db(), reporter.id, tenantId, 'member')
  return { tenantId, adminId: admin.id, reporterId: reporter.id }
}

export const connectGithub = (
  tenantId: string,
  userId: string,
  token: string,
  owner: 'org' | 'user' = 'org'
) => connectAs(db() as never, { id: tenantId }, { id: userId }, githubStandIn, { token }, { owner })

/** A repository in force, as a passed check leaves it. */
export const choose = (
  tenantId: string,
  repository: string,
  repositoryId: number,
  isPublic = false
) => {
  const chosen = { repository, repositoryId: String(repositoryId), isPublic }
  return db()
    .insert(issueReportsSettings)
    .values({ tenantId, ...chosen })
    .onConflictDoUpdate({ target: issueReportsSettings.tenantId, set: chosen })
}

export const DRAFT = {
  mode: 'new',
  kind: 'bug',
  title: 'Moved order still shows on its old day',
  body: 'Summary.',
}

/** A conversation whose model says `turns` in order, one per round. */
export async function report(
  env: TestEnv,
  who: { tenantId: string; reporterId: string },
  turns: unknown[] = [{ action: 'draft', draft: DRAFT }]
) {
  const client = new FakeChatClient(params => ({
    toolUses: [
      {
        name: params.tools?.[0]?.name ?? '',
        input: turns[client.calls.length - 1] as Record<string, unknown>,
      },
    ],
  }))
  scriptChatClient(() => client)
  const { ref } = await startRun(env, db() as never, {
    tenantId: who.tenantId,
    agentKey: ISSUE_REPORTS_AGENT_KEY,
    input: { description: 'The calendar is wrong after I move an order.' },
    userId: who.reporterId,
  })
  const read = () => readRun(db() as never, ref.tenantId, ref.runId)
  return {
    ref,
    client,
    read,
    /** On to the next ask, or the end. */
    go: () => continueRun(env, db() as never, ref),
    answer: (value: string, userId = who.reporterId) =>
      answerRun(db() as never, { ...ref, userId, payload: { value } }),
    /** The ask the run is waiting on. */
    asked: async () => {
      const pending = (await read()).interrupts.filter(i => i.status === 'pending')
      return pending[0]?.spec as {
        title: string
        message: string
        options: { value: string; label: string }[]
      }
    },
  }
}

export const LOG_IT = ISSUE_REPORT_FILE_CHOICE

export const posts = (github: FakeGithub) => github.calls.filter(c => c.method !== 'GET')
