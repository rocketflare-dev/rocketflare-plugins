/**
 * The GitHub REST calls this plugin makes, and nothing else. A plain module over a `send` its caller
 * gives it (`./destination.ts`), which carries the credential: the kit's client for an
 * organisation's own connection, or `fetch` with the deployment's token. No Octokit, which would be
 * a dependency for a handful of requests, and no credential here to leak.
 *
 * One repository may serve several organisations, so the client is bound to a tenant: an issue it
 * files carries that tenant's marker in a hidden comment, and search, lookup and comment touch only
 * issues carrying it. An issue without the marker does not exist here.
 *
 * What it files also carries the REPORT's marker, and it looks for that before it files: an answer
 * that was lost on the way back, or a step run twice, finds the first one instead of adding a second.
 * The TEXT's marker says whether that one holds what was approved now; if not, it is rewritten.
 */

import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import { GITHUB_REPO_RE } from '../contracts/index'

export const GITHUB_API = 'https://api.github.com'

export interface GithubIssueRef {
  number: number
  title: string
  state: 'open' | 'closed'
  url: string
}

/** `GithubError.status` when no whole answer came: what was asked for may have happened. */
export const NO_ANSWER = 0

/** GitHub refused, or did not answer. The message is for the log: never the request. */
export class GithubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly rateLimited = false
  ) {
    super(message)
    this.name = 'GithubError'
  }
}

export interface GithubClient {
  readonly repo: string
  searchIssues(query: string, limit?: number): Promise<GithubIssueRef[]>
  /** `null` for an issue that does not exist (or is a pull request). */
  getIssue(issueNumber: number): Promise<GithubIssueRef | null>
  /** Opens it, or answers the one this report already opened. */
  createIssue(input: { title: string; body: string }, report: ReportRef): Promise<GithubIssueRef>
  commentOnIssue(issueNumber: number, body: string, report: ReportRef): Promise<{ url: string }>
}

/** The report being filed: its marker, and when it began, which is as far back as a copy can be. */
export interface ReportRef {
  marker: string
  since: string
}

/** One request to `path` on `api.github.com`, with whatever credential its maker attaches. */
export type GithubSend = (path: string, init: RequestInit) => Promise<Response>

async function markerFor(prefix: string, id: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  return `${prefix}${hex.slice(0, 16)}`
}

/**
 * What ties an issue to the organisation that filed it: a hash of the tenant id, opaque on a
 * public repository, as one search-friendly token.
 */
export const issueMarkerFor = (tenantId: string) => markerFor('rftenant', tenantId)
const textMarkerFor = (text: string) => markerFor('rftext', text)
/** What ties it to one report, the same way: a hash of the run's id. */
export const reportMarkerFor = (runId: string) => markerFor('rfreport', runId)

/** GitHub's own sentence in a refusal, when it sent one. */
function saidBy(body: string): string {
  try {
    const { message } = JSON.parse(body) as { message?: unknown }
    return typeof message === 'string' ? `: ${message.slice(0, 200)}` : ''
  } catch {
    return ''
  }
}

async function call<T>(
  send: GithubSend,
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<T> {
  const res = await send(path, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      // GitHub refuses a request with no User-Agent.
      'User-Agent': 'rocketflare-issue-reports',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  })
  const body = await res.text().catch(err => {
    // The kit's own refusal (an answer too large) says more than this can.
    if (err instanceof IntegrationError) throw err
    throw new GithubError('GitHub’s answer was cut off', NO_ANSWER)
  })
  if (!res.ok) {
    throw new GithubError(
      `GitHub ${res.status}${saidBy(body)}`,
      res.status,
      res.status === 429 ||
        (res.status === 403 &&
          (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')))
    )
  }
  try {
    return JSON.parse(body) as T
  } catch {
    throw new GithubError('GitHub’s answer could not be read', NO_ANSWER)
  }
}

// ---- The repository itself -----------------------------------------------------------------------

export interface GithubRepository {
  id: string
  /** `owner/name` as GitHub spells it now, after a rename or a transfer too. */
  repo: string
  isPublic: boolean
  hasIssues: boolean
  archived: boolean
}

export async function readRepository(send: GithubSend, repo: string): Promise<GithubRepository> {
  const raw = await call<{
    id: number
    full_name: string
    private: boolean
    has_issues: boolean
    archived: boolean
  }>(send, `/repos/${repo}`)
  if (!GITHUB_REPO_RE.test(raw.full_name)) {
    throw new GithubError('GitHub did not name the repository', NO_ANSWER)
  }
  return {
    id: String(raw.id),
    repo: raw.full_name,
    // Anything but a plain "private" is treated as something the world can read.
    isPublic: raw.private !== true,
    hasIssues: raw.has_issues === true,
    archived: raw.archived === true,
  }
}

/**
 * May this credential open issues here? What GitHub says of a repository describes the account, not
 * what a token was limited to, so it is asked the only way that tells: an issue with no title, which
 * GitHub never opens. Allowed, it answers 422 for the missing title; not allowed, it refuses first.
 */
export async function mayOpenIssues(send: GithubSend, repo: string): Promise<boolean> {
  try {
    await call(send, `/repos/${repo}/issues`, { method: 'POST', body: {} })
    return false
  } catch (err) {
    if (err instanceof GithubError && !err.rateLimited) {
      if (err.status === 422) return true
      if (err.status === 403 || err.status === 404) return false
    }
    throw err
  }
}

// ---- Its issues ----------------------------------------------------------------------------------

interface RawIssue {
  number: number
  title: string
  state: 'open' | 'closed'
  html_url: string
  body?: string | null
  pull_request?: unknown
}

const toRef = (issue: RawIssue): GithubIssueRef => ({
  number: issue.number,
  title: issue.title,
  state: issue.state,
  url: issue.html_url,
})

/** An issue may be 65 kB and the kit's client caps an answer, so not GitHub's most, 100. */
const PAGE = 50
/** As many pages as are read looking for a report already filed. */
const MAX_PAGES = 20

export function createGithubClient(options: {
  send: GithubSend
  repo: string
  marker: string
  /** Drop search results from any other repository: the query is the model's, and may name one. */
  onlyThisRepository?: boolean
}): GithubClient {
  const { send, repo, marker } = options
  const ours = (issue: RawIssue) => Boolean(issue.body?.includes(marker))
  const here = (issue: RawIssue) =>
    !options.onlyThisRepository ||
    issue.html_url.toLowerCase().startsWith(`https://github.com/${repo}/`.toLowerCase())

  /** The first row of a list that `found` accepts, a page at a time. */
  async function find<T>(path: string, found: (row: T) => boolean): Promise<T | undefined> {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const rows = await call<T[]>(send, `${path}&per_page=${PAGE}&page=${page}`)
      const row = rows.find(found)
      if (row || rows.length < PAGE) return row
    }
    return undefined
  }

  return {
    repo,
    async searchIssues(query, limit = 8) {
      const q = `repo:${repo} is:issue "${marker}" in:body ${query.replace(/\s+/g, ' ').trim()}`
      const params = new URLSearchParams({ q, per_page: String(limit) })
      const body = await call<{ items: RawIssue[] }>(send, `/search/issues?${params}`)
      return body.items.filter(item => !item.pull_request && ours(item) && here(item)).map(toRef)
    },
    async getIssue(issueNumber) {
      try {
        const issue = await call<RawIssue>(send, `/repos/${repo}/issues/${issueNumber}`)
        return issue.pull_request || !ours(issue) ? null : toRef(issue)
      } catch (err) {
        if (err instanceof GithubError && (err.status === 404 || err.status === 410)) return null
        throw err
      }
    },
    async createIssue({ title, body }, report) {
      // The list, not the search: GitHub's search index is minutes behind.
      const since = encodeURIComponent(report.since)
      const already = await find<RawIssue>(
        `/repos/${repo}/issues?state=all&sort=created&direction=desc&since=${since}`,
        issue => !issue.pull_request && ours(issue) && Boolean(issue.body?.includes(report.marker))
      )
      const text = await textMarkerFor(`${title}\n${body}`)
      if (already?.body?.includes(text)) return toRef(already)
      return toRef(
        await call<RawIssue>(send, `/repos/${repo}/issues${already ? `/${already.number}` : ''}`, {
          method: already ? 'PATCH' : 'POST',
          body: { title, body: `${body}\n\n<!-- ${marker} ${report.marker} ${text} -->` },
        })
      )
    },
    async commentOnIssue(issueNumber, body, report) {
      const issue = `/repos/${repo}/issues/${issueNumber}`
      if (!ours(await call<RawIssue>(send, issue))) {
        throw new GithubError('GitHub 404: not found', 404)
      }
      const already = await find<{ id: number; html_url: string; body?: string | null }>(
        `${issue}/comments?since=${encodeURIComponent(report.since)}`,
        comment => Boolean(comment.body?.includes(report.marker))
      )
      const text = await textMarkerFor(body)
      if (already?.body?.includes(text)) return { url: already.html_url }
      const comment = await call<{ html_url: string }>(
        send,
        already ? `/repos/${repo}/issues/comments/${already.id}` : `${issue}/comments`,
        {
          method: already ? 'PATCH' : 'POST',
          body: { body: `${body}\n\n<!-- ${report.marker} ${text} -->` },
        }
      )
      return { url: comment.html_url }
    },
  }
}
