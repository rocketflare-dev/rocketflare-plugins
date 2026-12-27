/**
 * Where a report is filed and as whom, through the kit's real run engine, integration client and
 * vault: the organisation's repository with the organisation's account or nowhere, never the
 * deployment's instead, never anybody's own account, and once.
 */

import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { issueReportsSettings } from '../../src/schema/index'
import { FakeGithub } from '../../src/testing'
import {
  choose,
  connectGithub,
  DEPLOYMENT_REPO,
  DEPLOYMENT_TOKEN,
  DRAFT,
  db,
  LOG_IT,
  organisation,
  posts,
  report,
  reportsEnv,
  withGithubIntegration,
} from './issue-reports-fixtures'

withGithubIntegration()

let github: FakeGithub
const env = reportsEnv()

beforeEach(() => {
  github = new FakeGithub({
    [DEPLOYMENT_REPO]: { id: 1, writers: [DEPLOYMENT_TOKEN] },
    // The deployment's token can write here too: were it ever used, the post would succeed.
    'acme/app': { id: 2, writers: ['org-a', DEPLOYMENT_TOKEN, 'personal'] },
    'acme/public': { id: 3, isPublic: true, writers: ['org-a'] },
    'other/app': { id: 4, writers: ['org-b', 'org-a'] },
  })
  vi.stubGlobal('fetch', github.fetch)
})
afterEach(() => void vi.unstubAllGlobals())

/** An organisation that chose `acme/app` and has GitHub connected. */
async function acme() {
  const org = await organisation()
  const { connection } = await connectGithub(org.tenantId, org.adminId, 'org-a')
  await choose(org.tenantId, 'acme/app', 2)
  return { ...org, connectionId: connection.id }
}

describe('where a report goes', () => {
  it('to the repository the organisation chose, as the organisation', async () => {
    const run = await report(env, await acme())
    expect((await run.go()).status).toBe('awaiting_input')
    const ask = await run.asked()
    expect(ask.title).toContain('acme/app')
    expect(ask.options[0]?.label).toBe('Log it in acme/app')
    expect(posts(github)).toEqual([])

    await run.answer(LOG_IT)
    expect((await run.go()).status).toBe('succeeded')
    expect(github.issues).toMatchObject([{ repo: 'acme/app', title: DRAFT.title, by: 'org-a' }])
    expect(new Set(github.calls.map(c => c.token))).toEqual(new Set(['org-a']))
  })

  it('to the deployment’s, with its token, when none was chosen, connected or not', async () => {
    const org = await organisation()
    await connectGithub(org.tenantId, org.adminId, 'org-a')
    const run = await report(env, org)
    await run.go()
    expect((await run.asked()).title).toContain(DEPLOYMENT_REPO)
    await run.answer(LOG_IT)
    await run.go()
    expect(github.issues).toMatchObject([{ repo: DEPLOYMENT_REPO, by: DEPLOYMENT_TOKEN }])
    expect(new Set(github.calls.map(c => c.token))).toEqual(new Set([DEPLOYMENT_TOKEN]))
  })

  it('never as a person: the reporter and the reviewer have their own GitHub accounts', async () => {
    const org = await acme()
    await connectGithub(org.tenantId, org.reporterId, 'personal', 'user')
    await connectGithub(org.tenantId, org.adminId, 'personal', 'user')
    const run = await report(env, org)
    await run.go()
    await run.answer(LOG_IT, org.adminId)
    await run.go()
    expect(github.issues).toMatchObject([{ repo: 'acme/app', by: 'org-a' }])
    expect(github.calls.map(c => c.token)).not.toContain('personal')
  })

  it('nowhere when only a person has connected GitHub', async () => {
    const org = await organisation()
    await connectGithub(org.tenantId, org.reporterId, 'personal', 'user')
    await choose(org.tenantId, 'acme/app', 2)
    const run = await report(env, org)
    expect((await run.go()).status).toBe('failed')
    expect((await run.read()).run.error).toMatch(/GitHub account is not connected/)
    expect(github.calls).toEqual([])
  })

  it('warns that a public repository can be read by anybody', async () => {
    const org = await acme()
    await choose(org.tenantId, 'acme/public', 3)
    const run = await report(env, org)
    await run.go()
    expect((await run.asked()).message).toContain('acme/public is public')
  })
})

describe('a connection that breaks', () => {
  const breaks: [string, (org: { tenantId: string; connectionId: string }) => Promise<unknown>][] =
    [
      [
        'needs connecting again',
        org =>
          db()
            .update(integrationConnections)
            .set({ state: 'needs_reconnect' })
            .where(eq(integrationConnections.id, org.connectionId)),
      ],
      [
        'is removed',
        org =>
          db()
            .delete(integrationConnections)
            .where(eq(integrationConnections.id, org.connectionId)),
      ],
      [
        'is turned off',
        org =>
          db()
            .update(integrationInstallations)
            .set({ enabled: false })
            .where(eq(integrationInstallations.tenantId, org.tenantId)),
      ],
    ]

  it.each(breaks)('%s: nothing is posted anywhere, and it says why', async (_, breakIt) => {
    const org = await acme()
    const run = await report(env, org)
    await run.go()
    await breakIt(org)
    await run.answer(LOG_IT)
    expect((await run.go()).status).toBe('awaiting_input')
    const ask = await run.asked()
    expect(ask.message).toMatch(/has not been logged yet\. .*GitHub/)
    expect(ask.title).toContain('acme/app')
    expect(github.issues).toEqual([])
    // A new conversation is refused before it asks the model anything.
    const next = await report(env, org)
    expect((await next.go()).status).toBe('failed')
    expect(next.client.calls).toEqual([])
    expect(github.calls.map(c => c.token)).not.toContain(DEPLOYMENT_TOKEN)
  })

  it('can be tried again once it is put right, and files one issue', async () => {
    const org = await acme()
    const run = await report(env, org)
    await run.go()
    const set = (state: 'needs_reconnect' | 'healthy') =>
      db()
        .update(integrationConnections)
        .set({ state })
        .where(eq(integrationConnections.id, org.connectionId))
    await set('needs_reconnect')
    await run.answer(LOG_IT)
    await run.go()
    await set('healthy')
    await run.answer(LOG_IT)
    expect((await run.go()).status).toBe('succeeded')
    expect(github.issues).toHaveLength(1)
  })
})

describe('what was approved is what is posted', () => {
  it('asks again when the repository changes in between', async () => {
    const org = await acme()
    const run = await report(env, org)
    await run.go()
    await choose(org.tenantId, 'other/app', 4)
    await run.answer(LOG_IT)
    expect((await run.go()).status).toBe('awaiting_input')
    expect(posts(github)).toEqual([])
    const ask = await run.asked()
    expect(ask.title).toContain('other/app')
    expect(ask.message).toContain('not acme/app')
    await run.answer(LOG_IT)
    await run.go()
    expect(github.issues).toMatchObject([{ repo: 'other/app' }])
  })

  it('asks again when the choice is given up, before the deployment’s gets it', async () => {
    const org = await acme()
    const run = await report(env, org)
    await run.go()
    await db()
      .update(issueReportsSettings)
      .set({ repository: null, repositoryId: null })
      .where(eq(issueReportsSettings.tenantId, org.tenantId))
    await run.answer(LOG_IT)
    await run.go()
    expect(posts(github)).toEqual([])
    expect((await run.asked()).title).toContain(DEPLOYMENT_REPO)
  })

  it('asks again when the repository has become public', async () => {
    const run = await report(env, await acme())
    await run.go()
    const repo = github.repositories['acme/app']
    if (repo) repo.isPublic = true
    await run.answer(LOG_IT)
    await run.go()
    expect(posts(github)).toEqual([])
    expect((await run.asked()).message).toContain('acme/app is public')
  })

  it('refuses a name that is another repository now', async () => {
    const run = await report(env, await acme())
    await run.go()
    const repo = github.repositories['acme/app']
    if (repo) repo.id = 99
    await run.answer(LOG_IT)
    await run.go()
    expect(posts(github)).toEqual([])
    expect((await run.asked()).message).toContain('no longer the repository')
  })

  it('does not carry a comment’s issue number into another repository', async () => {
    const org = await acme()
    const { issueMarkerFor } = await import('../../src/services/github')
    const body = `<!-- ${await issueMarkerFor(org.tenantId)} -->`
    github.seed('acme/app', { title: 'Calendar', body })
    github.seed('other/app', { title: 'Something else', body })
    const run = await report(env, org, [
      { action: 'draft', draft: { ...DRAFT, mode: 'comment', existingIssueNumber: 1 } },
      { action: 'draft', draft: DRAFT },
    ])
    await run.go()
    expect((await run.asked()).title).toContain('#1 in acme/app')
    await choose(org.tenantId, 'other/app', 4)
    await run.answer(LOG_IT)
    await run.go()
    // The person is shown what #1 is there, or a fresh draft; nothing was posted either way.
    expect((await run.asked()).title).toContain('other/app')
    expect(posts(github)).toEqual([])
  })
})

it('a comment’s issue is looked up only in the repository the person is about to be shown', async () => {
  const org = await acme()
  const { issueMarkerFor } = await import('../../src/services/github')
  const body = `<!-- ${await issueMarkerFor(org.tenantId)} -->`
  github.seed('other/app', { title: 'Something else', body })
  const run = await report(env, org, [
    { action: 'draft', draft: { ...DRAFT, mode: 'comment', existingIssueNumber: 1 } },
    { action: 'draft', draft: DRAFT },
  ])
  // The choice changes after the target is read (the second read of it) and before the lookup.
  let reads = 0
  github.before = async call => {
    if (call.path === '/repos/acme/app' && ++reads === 2) await choose(org.tenantId, 'other/app', 4)
    return undefined
  }
  await run.go()
  expect((await run.asked()).title).toBe('Log this bug in other/app on GitHub?')
})

describe('one report, one issue', () => {
  it.each(['acme/app', DEPLOYMENT_REPO])(
    'an answer lost after the post finds the issue it made (%s)',
    async repo => {
      const org = repo === 'acme/app' ? await acme() : await organisation()
      const run = await report(env, org)
      await run.go()
      github.afterPost = () => {
        github.afterPost = null
        throw new TypeError('fetch failed')
      }
      await run.answer(LOG_IT)
      expect((await run.go()).status).toBe('awaiting_input')
      expect(github.issues).toHaveLength(1)
      await run.answer(LOG_IT)
      expect((await run.go()).status).toBe('succeeded')
      expect(github.issues).toHaveLength(1)
      expect((await run.read()).run.output).toMatchObject({ outcome: 'created', issueNumber: 1 })
    }
  )

  it('after a lost answer, a change the person asked for rewrites that issue', async () => {
    const org = await acme()
    const run = await report(env, org, [
      { action: 'draft', draft: DRAFT },
      { action: 'draft', draft: { ...DRAFT, title: 'A better title' } },
    ])
    await run.go()
    github.afterPost = () => {
      github.afterPost = null
      throw new TypeError('fetch failed')
    }
    await run.answer(LOG_IT)
    await run.go()
    await run.answer('Give it a better title.')
    await run.go()
    expect(github.issues).toMatchObject([{ title: DRAFT.title }])
    await run.answer(LOG_IT)
    await run.go()
    expect(github.issues).toMatchObject([{ title: 'A better title' }])
  })

  it('a comment too', async () => {
    const org = await acme()
    const { issueMarkerFor } = await import('../../src/services/github')
    const seeded = github.seed('acme/app', {
      title: 'Calendar',
      body: `<!-- ${await issueMarkerFor(org.tenantId)} -->`,
    })
    const run = await report(env, org, [
      { action: 'draft', draft: { ...DRAFT, mode: 'comment', existingIssueNumber: 1 } },
    ])
    await run.go()
    github.afterPost = () => {
      github.afterPost = null
      throw new TypeError('fetch failed')
    }
    await run.answer(LOG_IT)
    await run.go()
    await run.answer(LOG_IT)
    expect((await run.go()).status).toBe('succeeded')
    expect(seeded.comments).toHaveLength(1)
  })

  it('two reports in the same words are two issues', async () => {
    const org = await acme()
    for (let i = 0; i < 2; i++) {
      const run = await report(env, org)
      await run.go()
      await run.answer(LOG_IT)
      await run.go()
    }
    expect(github.issues).toHaveLength(2)
  })
})

describe.each(['enforce', 'off'] as const)('another organisation (row security %s)', mode => {
  const scoped = reportsEnv({ TENANT_SCOPE_MODE: mode })

  it('its choice and its account are never used', async () => {
    const a = await acme()
    const b = await organisation()
    // B has neither: the deployment's, though A chose a repository first.
    const run = await report(scoped, b)
    await run.go()
    expect((await run.asked()).title).toContain(DEPLOYMENT_REPO)
    // B chose one and has no account: A's is not borrowed.
    await choose(b.tenantId, 'other/app', 4)
    const refused = await report(scoped, b)
    expect((await refused.go()).status).toBe('failed')
    expect(github.calls.map(c => c.token)).not.toContain('org-a')
    // Each with its own.
    await connectGithub(b.tenantId, b.adminId, 'org-b')
    for (const org of [a, b]) {
      const own = await report(scoped, org)
      await own.go()
      await own.answer(LOG_IT)
      await own.go()
    }
    expect(github.issues.map(i => [i.repo, i.by])).toEqual([
      ['acme/app', 'org-a'],
      ['other/app', 'org-b'],
    ])
  })

  it('its issues in a shared repository are neither found nor read, whatever the query says', async () => {
    const { issueMarkerFor } = await import('../../src/services/github')
    const a = await acme()
    const marker = await issueMarkerFor(a.tenantId)
    github.seed('acme/app', { title: 'Ours', body: `<!-- ${marker} -->` })
    github.seed('acme/app', { title: 'Theirs', body: '<!-- rftenantffffffffffffffff -->' })
    github.seed('acme/public', { title: 'Elsewhere', body: `<!-- ${marker} -->` })
    const run = await report(scoped, a, [
      { action: 'search', query: 'calendar repo:acme/public' },
      { action: 'draft', draft: DRAFT },
    ])
    await run.go()
    const told = JSON.stringify(run.client.calls[1])
    expect(told).toContain('Ours')
    expect(told).not.toContain('Theirs')
    expect(told).not.toContain('Elsewhere')
  })
})
