/**
 * `issue-reports` — the shared half (D31): a teammate describes a problem or an idea, an agent asks
 * until it understands what they need, and — once they say so — logs it as a GitHub issue (or a
 * comment on the issue it duplicates): in the repository the organisation chose, through its own
 * GitHub connection, else in the one the deployment names.
 *
 * Each conversation is ONE agent run of the `issue-reports` agent, which is **non-exclusive**: a
 * person's conversation parks on their answer, and a dozen people may be mid-way at once. The run is the
 * record: its input is what they first said, its asks and answers are the conversation, its output
 * is the issue it filed. The one table holds the repository an organisation chose.
 *
 * Everything keyed carries the id: the agent and prompt key `issue-reports`, the API prefix
 * `/api/issue-reports`, the query-key roots `issue-reports:…`, the config keys `ISSUE_REPORTS_*`.
 * (Not `feedback` — the kit already owns `/api/feedback`, the `Feedback` subject and that CLI word.)
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

export const ISSUE_REPORTS_ID = 'issue-reports'
export const ISSUE_REPORTS_AGENT_KEY = 'issue-reports'
export const ISSUE_REPORTS_PROMPT_KEY = 'issue-reports'
export const ISSUE_REPORTS_API_ROOT = '/api/issue-reports'
/** CASL subject: where an organisation's reports go. `manage` chooses the repository. */
export const ISSUE_REPORTS_SUBJECT = 'IssueReports'

/** Settings → Ideas & issues, where an admin chooses the repository. */
export const ISSUE_REPORTS_SETTINGS_TAB = 'issue-reports'
export const ISSUE_REPORTS_SETTINGS_PATH = `/settings?tab=${ISSUE_REPORTS_SETTINGS_TAB}`
/** Checks a repository an admin asked for, and puts it in force when it passes. */
export const ISSUE_REPORTS_CHECK_JOB = 'issue-reports.check-repository'
/** Query-key roots, and the `entity.changed` entities the server nudges. */
export const ISSUE_REPORTS_STATUS_ENTITY = 'issue-reports:status'
export const ISSUE_REPORTS_REPOSITORY_ENTITY = 'issue-reports:repository'

/** What a person may type as the opening description. */
export const ISSUE_REPORT_DESCRIPTION_MAX = 4_000
/** Where they were when they opened it — a path inside the app, never a full URL. */
export const ISSUE_REPORT_PAGE_PATH_MAX = 300
/** One agent question shown in the conversation. Well under the interrupt's own 4 000 cap. */
export const ISSUE_REPORT_QUESTION_MAX = 1_500
export const ISSUE_REPORT_TITLE_MAX = 120
/** The drafted summary. The review ask carries it, so it stays under the interrupt's 4 000 cap. */
export const ISSUE_REPORT_DRAFT_BODY_MAX = 3_200
/** Model turns per conversation: questions, searches and redrafts together. */
export const ISSUE_REPORT_MAX_ROUNDS = 16

/** The review ask's one offered answer; anything else typed there is a requested change. */
export const ISSUE_REPORT_FILE_CHOICE = 'file'

/** Sets what a person should know before saying yes apart from the draft, in the review's message. */
export const ISSUE_REPORT_REVIEW_NOTE = '\n\n---\n\n**Before you log it:** '

export const ISSUE_REPORT_KINDS = ['bug', 'enhancement', 'question'] as const
export const issueReportKindSchema = z.enum(ISSUE_REPORT_KINDS)
export type IssueReportKind = z.infer<typeof issueReportKindSchema>

/**
 * `owner/name`, the only shape that goes into a GitHub REST path. Neither half may be `.` or `..`,
 * which a URL resolves away: `../..` would turn a repository's path into another endpoint's.
 */
export const GITHUB_REPO_RE = /^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/

/** What an organisation may type: GitHub's own limits, stricter than a deployment's own config. */
const OWNER_AND_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/

/** The address of a repository's page is taken as its name, which is what people copy. */
export const chosenRepositorySchema = z
  .string()
  .trim()
  .max(200)
  .transform(value => value.replace(/^https:\/\/github\.com\//i, '').replace(/(?:\.git)?\/?$/, ''))
  .pipe(z.string().regex(OWNER_AND_NAME_RE, 'Enter it as owner/name, such as acme/app'))

// ---- Config --------------------------------------------------------------------------------------

const optional = z
  .string()
  .trim()
  .optional()
  .transform(value => (value ? value : undefined))

/**
 * Used for every organisation that has not chosen a repository of its own. Either unset, and none
 * chosen → the feature is off: the page says so, and an agent run fails before asking anything.
 * Both are declared as secrets (`wrangler secret put`), so the plugin needs no toml edit; the repo is
 * not sensitive and a host may put it under `[vars]` instead. The token is never a `[vars]` entry.
 */
export const issueReportsConfigShape = {
  /** Fine-grained PAT (or GitHub App token) with Issues: read & write on the one repository. */
  ISSUE_REPORTS_GITHUB_TOKEN: optional,
  /** `owner/name` of the repository issues are logged in. */
  ISSUE_REPORTS_GITHUB_REPO: optional.refine(value => !value || GITHUB_REPO_RE.test(value), {
    message: 'must be owner/name',
  }),
} satisfies z.ZodRawShape

export const issueReportsConfigSchema = z.object(issueReportsConfigShape)
export type IssueReportsConfig = z.infer<typeof issueReportsConfigSchema>

// ---- The agent's contract ---------------------------------------------------------------------

export const issueReportInputSchema = z.object({
  description: z.string().trim().min(1).max(ISSUE_REPORT_DESCRIPTION_MAX),
  /** The in-app path they came from (`/orders/calendar`), when the page knew it. */
  pagePath: z
    .string()
    .trim()
    .max(ISSUE_REPORT_PAGE_PATH_MAX)
    .regex(/^\//, 'must be a path inside the app')
    .optional(),
})
export type IssueReportInput = z.infer<typeof issueReportInputSchema>

export const issueReportOutputSchema = z.object({
  /** `created` a new issue, `commented` on the one it duplicates, or `discarded` by the person. */
  outcome: z.enum(['created', 'commented', 'discarded']),
  kind: issueReportKindSchema.nullable(),
  title: z.string().nullable(),
  issueNumber: z.number().int().positive().nullable(),
  issueUrl: z.string().url().nullable(),
})
export type IssueReportOutput = z.infer<typeof issueReportOutputSchema>

/**
 * The draft as the review ask shows it. `comment` adds to an existing issue the agent found and
 * the person agreed is the same thing; its `title` is that issue's.
 */
export const issueReportDraftSchema = z.object({
  mode: z.enum(['new', 'comment']),
  kind: issueReportKindSchema,
  title: z.string().trim().min(1).max(ISSUE_REPORT_TITLE_MAX),
  body: z.string().trim().min(1).max(ISSUE_REPORT_DRAFT_BODY_MAX),
  existingIssueNumber: z.number().int().positive().optional(),
})
export type IssueReportDraft = z.infer<typeof issueReportDraftSchema>

// ---- Routes ------------------------------------------------------------------------------------

/** `GET /api/issue-reports/status` — whether a conversation can end in an issue at all. */
export const issueReportsStatusSchema = z.object({
  configured: z.boolean(),
  repo: z.string().nullable(),
  /** Why the repository the organisation chose cannot be used now. Absent otherwise. */
  problem: z.string().optional(),
})
export type IssueReportsStatus = z.infer<typeof issueReportsStatusSchema>

export const issueReportsConnectionStatusSchema = z.enum([
  'connected',
  'needs_reconnect',
  'disconnected',
  'turned_off',
])
export type IssueReportsConnectionStatus = z.infer<typeof issueReportsConnectionStatusSchema>

/** `PUT /api/issue-reports/repository` */
export const chooseRepositoryRequestSchema = z.object({ repository: chosenRepositorySchema })
export type ChooseRepositoryRequest = z.infer<typeof chooseRepositoryRequestSchema>

/** `GET`, `PUT` and `DELETE /api/issue-reports/repository`: where this organisation's reports go. */
export const issueReportsRepositorySchema = z.object({
  /** The deployment's own repository, used while the organisation has chosen none. */
  deploymentRepo: z.string().nullable(),
  /** The organisation's GitHub account; null when it has none, and there is nothing to choose with. */
  connection: z
    .object({ account: z.string(), status: issueReportsConnectionStatusSchema })
    .nullable(),
  chosen: z
    .object({
      repository: z.string(),
      /** Could anybody read it when it was checked. */
      isPublic: z.boolean(),
      /** Why reports cannot be filed there now; null when they can. */
      problem: z.string().nullable(),
    })
    .nullable(),
  /** A repository being checked (`problem` null) or refused. What was chosen before still holds. */
  check: z.object({ repository: z.string(), problem: z.string().nullable() }).nullable(),
})
export type IssueReportsRepository = z.infer<typeof issueReportsRepositorySchema>

// ---- The plugin ----------------------------------------------------------------------------------

export const issueReportsShared = {
  id: ISSUE_REPORTS_ID,
  label: 'Issue reports',
  subjects: [ISSUE_REPORTS_SUBJECT],
  jobs: [
    z.object({
      type: z.literal(ISSUE_REPORTS_CHECK_JOB),
      payload: z.object({ tenantId: z.string().uuid(), checkId: z.string().uuid() }),
    }),
  ],
  agentKeys: [ISSUE_REPORTS_AGENT_KEY],
  promptKeys: [ISSUE_REPORTS_PROMPT_KEY],
  config: issueReportsConfigShape,
} as const satisfies SharedPlugin
