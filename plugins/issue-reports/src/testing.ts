/**
 * For tests only (`./testing`): a GitHub that remembers what was posted to it and by whom, and a
 * stand-in for the `github` integration in an app that has not installed that plugin.
 */
import { apiKeyAuth, defineIntegration } from '@rocketflare/kit-sdk/integrations'

/** The same id, host, ownership and token field as the `github` plugin's: what this one relies on. */
export const githubStandIn = defineIntegration({
  id: 'github',
  title: 'GitHub',
  description: 'GitHub, for tests.',
  hosts: ['api.github.com'],
  ownership: 'both',
  auth: [
    apiKeyAuth({
      fields: [{ name: 'token', label: 'Token', secret: true }],
      place: 'bearer',
    }),
  ],
})

/** A plugin that is nothing but that integration, for `withServerPlugins`. */
export const githubStandInPlugin = {
  shared: { id: 'github-stand-in', version: '0.0.0' },
  integrations: [githubStandIn],
}

export interface FakeRepository {
  id: number
  isPublic?: boolean
  hasIssues?: boolean
  archived?: boolean
  /** Tokens that may open issues here. Any other token that can see it may only read. */
  writers: string[]
  readers?: string[]
}

export interface FakeIssue {
  number: number
  repo: string
  title: string
  body: string
  state: 'open' | 'closed'
  /** The token that posted it. */
  by: string
  comments: { body: string; by: string }[]
}

export interface FakeCall {
  method: string
  path: string
  url: string
  token: string
}

export class FakeGithub {
  readonly calls: FakeCall[] = []
  readonly issues: FakeIssue[] = []
  /** Runs before each call is answered; a `Response` (or a throw) is the answer instead. */
  before: ((call: FakeCall) => Response | undefined | Promise<Response | undefined>) | null = null
  /** Runs once a post has taken effect, to lose its answer. */
  afterPost: ((call: FakeCall) => void) | null = null

  constructor(readonly repositories: Record<string, FakeRepository>) {}

  seed(repo: string, issue: { title: string; body: string }): FakeIssue {
    const number = this.issues.filter(i => i.repo === repo).length + 1
    const made: FakeIssue = { number, repo, state: 'open', by: 'seed', comments: [], ...issue }
    this.issues.push(made)
    return made
  }

  readonly fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.origin !== 'https://api.github.com') {
      throw new Error(`FakeGithub: a call went to ${url.origin}`)
    }
    const call: FakeCall = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      url: url.href,
      token: (new Headers(init?.headers).get('authorization') ?? '').replace(/^Bearer /, ''),
    }
    this.calls.push(call)
    const instead = await this.before?.(call)
    if (instead) return instead
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const answer = this.#answer(call, url, body)
    if (call.method !== 'GET' && answer.ok) this.afterPost?.(call)
    return answer
  }) as typeof fetch

  #answer(call: FakeCall, url: URL, body: { title?: string; body?: string } | undefined): Response {
    if (call.path === '/search/issues') return this.#search(call, url.searchParams.get('q') ?? '')
    const [, owner, name, issues, number, comments] =
      /^\/repos\/([^/]+)\/([^/]+)(?:\/(issues)(?:\/(\d+)(?:\/(comments))?)?)?$/.exec(call.path) ??
      []
    const repo = `${owner}/${name}`
    const found = this.repositories[repo]
    if (!found || !this.#sees(found, call.token)) return reply({ message: 'Not Found' }, 404)
    if (!issues) {
      return reply({
        id: found.id,
        full_name: repo,
        private: !found.isPublic,
        has_issues: found.hasIssues !== false,
        archived: found.archived === true,
      })
    }
    if (found.hasIssues === false) return reply({ message: 'Issues are disabled' }, 410)
    const here = this.issues.filter(i => i.repo === repo)
    const issue = here.find(i => i.number === Number(number))
    if (number && !issue) return reply({ message: 'Not Found' }, 404)
    if (call.method === 'GET') {
      if (issue && comments) {
        return reply(issue.comments.map((c, i) => ({ ...c, html_url: `${web(issue)}#${i + 1}` })))
      }
      return reply(issue ? raw(issue) : here.map(raw).reverse())
    }
    if (!found.writers.includes(call.token)) {
      return reply({ message: 'Resource not accessible by personal access token' }, 403)
    }
    if (issue && call.method === 'PATCH') {
      issue.title = body?.title ?? issue.title
      issue.body = body?.body ?? issue.body
      return reply(raw(issue))
    }
    if (issue && comments) {
      issue.comments.push({ body: body?.body ?? '', by: call.token })
      return reply({ html_url: `${web(issue)}#${issue.comments.length}` }, 201)
    }
    if (!body?.title) return reply({ message: 'Validation Failed' }, 422)
    const made = this.seed(repo, { title: body.title, body: body.body ?? '' })
    made.by = call.token
    return reply(raw(made), 201)
  }

  #sees(repo: FakeRepository, token: string): boolean {
    return (
      repo.isPublic === true || repo.writers.includes(token) || (repo.readers ?? []).includes(token)
    )
  }

  /** As loose as GitHub's: any repository named in the query, whatever else it says. */
  #search(call: FakeCall, q: string): Response {
    const repos = [...q.matchAll(/repo:(\S+)/g)].map(m => m[1])
    return reply({
      items: this.issues
        .filter(i => repos.includes(i.repo))
        .filter(i => {
          const repo = this.repositories[i.repo]
          return repo !== undefined && this.#sees(repo, call.token)
        })
        .map(raw),
    })
  }
}

const web = (issue: FakeIssue) => `https://github.com/${issue.repo}/issues/${issue.number}`
const raw = (issue: FakeIssue) => ({
  number: issue.number,
  title: issue.title,
  body: issue.body,
  state: issue.state,
  html_url: web(issue),
})
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
