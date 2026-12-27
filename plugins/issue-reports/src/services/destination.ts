/**
 * Where one organisation's reports go, and with whose credential. The only module that decides it.
 *
 * - **It chose a repository**: that repository, through the organisation's own GitHub connection,
 *   whoever reports or reviews. When that cannot be used, filing FAILS and says why. It never falls
 *   back: its reports would land in the deployment's repository, in front of other people.
 * - **It chose none**: the deployment's repository with the deployment's token, as before there was
 *   a choice, whether or not the organisation has connected GitHub.
 *
 * The deployment's token is only ever paired with the deployment's repository, never with a name
 * somebody typed: the two are read together, from config, in one function.
 */
import { type IntegrationClient, IntegrationError } from '@rocketflare/kit-sdk/integrations'
import type { Database, PluginConfig } from '@rocketflare/kit-sdk/types'
import { type IssueReportsConfig, issueReportsConfigSchema } from '../contracts/index'
import {
  connectionProblem,
  GITHUB_INTEGRATION,
  loadOrganisationConnection,
  type OrganisationConnection,
} from './connection'
import {
  createGithubClient,
  GITHUB_API,
  type GithubClient,
  GithubError,
  type GithubSend,
  issueMarkerFor,
  NO_ANSWER,
  readRepository,
} from './github'
import { type ChosenRepository, loadChosen } from './settings'

/** What a person is shown and approves: a report goes nowhere else. Plain data, kept on the run. */
export interface Target {
  via: 'organisation' | 'deployment'
  repo: string
  /** GitHub's id of a chosen repository; null for the deployment's, which is only a name. */
  repoId: string | null
  isPublic: boolean
}

/** Filing cannot go ahead, in words for the person reading them. */
export class DestinationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DestinationError'
  }
}

/** Would filing at `now` do what was approved at `approved`? */
export function sameTarget(approved: Target, now: Target): boolean {
  return (
    approved.via === now.via &&
    approved.repo === now.repo &&
    approved.repoId === now.repoId &&
    (approved.isPublic || !now.isPublic)
  )
}

/** What it takes from an agent run's context. */
export interface DestinationCtx {
  db: Database
  config: PluginConfig
  tenantId: string
  integrations: {
    client(target: { integration: string; connectionId: string }): Promise<IntegrationClient>
  }
}

export interface DestinationDeps {
  /** Tests hand the deployment's calls a recording `fetch`; the runtime never passes one. */
  fetch?: typeof fetch
  /** Tests without a database say what was chosen. */
  chosen?: () => Promise<ChosenRepository | null>
}

export interface Destination {
  /** As far as the app knows, without asking GitHub. */
  readonly target: Target
  /** Ask GitHub where that is now, and answer a client for it. Throws when it cannot be used. */
  open(): Promise<{ target: Target; github: GithubClient }>
}

export function issueReportsConfig(config: PluginConfig): IssueReportsConfig {
  return issueReportsConfigSchema.parse(config)
}

/** The deployment's own repository and token, or null unless it named both. */
function deploymentGithub(config: PluginConfig): { repo: string; token: string } | null {
  const { ISSUE_REPORTS_GITHUB_TOKEN: token, ISSUE_REPORTS_GITHUB_REPO: repo } =
    issueReportsConfig(config)
  return token && repo ? { repo, token } : null
}

export const deploymentRepo = (config: PluginConfig): string | null =>
  deploymentGithub(config)?.repo ?? null

/** Calls as the organisation. Refuses a client that turned out to be a person's. */
export function sendAsOrganisation(client: IntegrationClient): GithubSend {
  if (client.connection.ownerType !== 'org') {
    throw new DestinationError('Reports are filed with the organisation’s GitHub account only.')
  }
  return (path, init) => client.fetch(`${GITHUB_API}${path}`, init)
}

/** The organisation's connection, ready to call with; throws in plain words when it is not. */
export async function openConnection(
  connection: OrganisationConnection | null,
  client: (connectionId: string) => Promise<IntegrationClient>
): Promise<GithubSend> {
  const problem = connectionProblem(connection)
  if (problem || !connection) throw new DestinationError(problem ?? 'GitHub is not connected.')
  return sendAsOrganisation(await client(connection.id))
}

/** Where this organisation's reports go now, or null when neither it nor the deployment said. */
export async function destinationFor(
  ctx: DestinationCtx,
  deps: DestinationDeps = {}
): Promise<Destination | null> {
  const chosen = await (deps.chosen ?? (() => loadChosen(ctx.db, ctx.tenantId)))()
  const marker = await issueMarkerFor(ctx.tenantId)
  if (!chosen) {
    const deployment = deploymentGithub(ctx.config)
    if (!deployment) return null
    const { repo, token } = deployment
    const target: Target = { via: 'deployment', repo, repoId: null, isPublic: false }
    const doFetch = deps.fetch ?? fetch
    const send: GithubSend = (path, init) =>
      doFetch(`${GITHUB_API}${path}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
      }).catch(() => {
        throw new GithubError('GitHub did not answer', NO_ANSWER)
      })
    return {
      target,
      open: async () => ({ target, github: createGithubClient({ send, repo, marker }) }),
    }
  }
  return {
    target: {
      via: 'organisation',
      repo: chosen.repository,
      repoId: chosen.repositoryId,
      isPublic: chosen.isPublic,
    },
    async open() {
      const connection = await loadOrganisationConnection(ctx.db, ctx.tenantId)
      const send = await openConnection(connection, connectionId =>
        ctx.integrations.client({ integration: GITHUB_INTEGRATION, connectionId })
      )
      const { id, repo, isPublic } = await readRepository(send, chosen.repository)
      if (id !== chosen.repositoryId) {
        throw new DestinationError(
          `${chosen.repository} on GitHub is no longer the repository your admin chose. An admin has to choose it again on the Ideas & issues page.`
        )
      }
      return {
        target: { via: 'organisation', repo, repoId: id, isPublic },
        github: createGithubClient({ send, repo, marker, onlyThisRepository: true }),
      }
    },
  }
}

/** Codes of the kit's client that only connecting again puts right. */
const RECONNECT = new Set(['needs_reconnect', 'credential_missing', 'token_refused'])

/**
 * Why a call to GitHub failed, in words a reporter can act on or pass on. Null for anything that is
 * not GitHub or the connection failing: a fault of ours is thrown, never dressed up as theirs.
 */
export function explainFailure(err: unknown, target: Pick<Target, 'via' | 'repo'>): string | null {
  const organisation = target.via === 'organisation'
  const admin = organisation ? 'an admin of your organisation' : 'whoever runs this app'
  if (err instanceof DestinationError) return err.message
  if (err instanceof IntegrationError) {
    if (err.code === 'not_connected') {
      return 'hint' in err ? String(err.hint) : 'Your organisation’s GitHub is not connected.'
    }
    if (err.code === 'rate_limited') return 'GitHub is asking us to slow down. Try again shortly.'
    if (RECONNECT.has(err.code)) {
      return 'Your organisation’s GitHub account has to be connected again. An admin does that in Settings → Integrations → GitHub.'
    }
    return 'GitHub did not answer. Try again shortly.'
  }
  if (err instanceof GithubError) {
    if (err.rateLimited) return 'GitHub is asking us to slow down. Try again shortly.'
    if (err.status === 401) {
      return organisation
        ? 'GitHub no longer accepts your organisation’s account. An admin connects it again in Settings → Integrations → GitHub.'
        : `GitHub does not accept this app’s token. Tell ${admin}.`
    }
    if (err.status === 403)
      return `GitHub does not allow issues to be opened in ${target.repo}. Tell ${admin}.`
    if (err.status === 404)
      return `${target.repo} was not found on GitHub, or cannot be reached. Tell ${admin}.`
    if (err.status === 410) return `Issues are turned off in ${target.repo}. Tell ${admin}.`
    if (err.status === NO_ANSWER) return 'GitHub did not answer. Try again shortly.'
    if (err.status >= 500) return 'GitHub is having problems. Try again shortly.'
    return `GitHub refused it (${err.status}). Tell ${admin}.`
  }
  return null
}
