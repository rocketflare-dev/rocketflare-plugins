/**
 * The `issue-reports` agent: from "the calendar is annoying" to a GitHub issue somebody can act on.
 *
 * One ROUND is one model decision — ask the person something, search the repository's issues, or
 * draft — and the loop below is plain code, not a model-driven tool loop, for one reason: a run
 * that parks on a person RE-ENTERS `run()` from the top when they answer, so every step before the
 * park must replay exactly. Each decision is recorded with `ctx.once('turn:<n>')` and each question
 * is asked with `ctx.interrupt({ key: 'ask:<n>' })`, both keyed by the round number this code
 * controls — never by model text, which could differ on a replay and ask the person twice.
 *
 * Nothing reaches GitHub until the person picks "Log it" on the review ask; anything else they
 * type there is a change the agent redrafts from. Searches are read-only and happen whenever the
 * agent wants to check for a duplicate.
 *
 * **What was approved is what is posted.** The review names the repository, and filing compares it
 * with where reports go at that moment: a difference asks again and posts nothing. So does GitHub
 * refusing or not answering, with the reason, so the conversation is never lost to it. Each attempt
 * is behind its own `ctx.once('github:file…')`, and `services/github.ts` looks for this report on
 * GitHub before it posts, so an attempt whose answer was lost does not file it twice.
 */
import {
  choicePayloadSchema,
  INTERRUPT_TITLE_MAX_CHARS,
} from '@rocketflare/kit-contracts/ai/interrupts'
import type { AgentCtx, PluginAgent } from '@rocketflare/kit-sdk/ai'
import { agentCtx, recordUsage } from '@rocketflare/kit-sdk/ai'
import { users } from '@rocketflare/kit-sdk/schema-symbols'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import {
  ISSUE_REPORT_FILE_CHOICE,
  ISSUE_REPORT_MAX_ROUNDS,
  ISSUE_REPORT_QUESTION_MAX,
  ISSUE_REPORT_REVIEW_NOTE,
  ISSUE_REPORT_TITLE_MAX,
  ISSUE_REPORTS_AGENT_KEY,
  ISSUE_REPORTS_PROMPT_KEY,
  type IssueReportDraft,
  type IssueReportInput,
  type IssueReportOutput,
  issueReportDraftSchema,
  issueReportInputSchema,
  issueReportOutputSchema,
} from '../contracts/index'
import {
  type Destination,
  type DestinationDeps,
  DestinationError,
  destinationFor,
  explainFailure,
  sameTarget,
  type Target,
} from '../services/destination'
import { type GithubClient, type GithubIssueRef, reportMarkerFor } from '../services/github'
import { buildIssueBody, type TranscriptEntry } from '../services/issue-body'

/** What happened in one round, replayed from the run's own records on every re-entry. */
export type Step =
  | { kind: 'ask'; question: string; answer: string | null }
  | { kind: 'search'; query: string; results: GithubIssueRef[] | null; error?: string }
  | { kind: 'missing'; issueNumber: number; error?: string }
  | { kind: 'review'; draft: IssueReportDraft; changes: string }

export function respondSchemaFor(lastRound: boolean) {
  const draft = issueReportDraftSchema.describe(
    'The issue as you would file it. `body` is Markdown written for the developer who picks it up.'
  )
  if (lastRound) return z.object({ action: z.literal('draft'), draft })
  return z
    .object({
      action: z
        .enum(['ask', 'search', 'draft'])
        .describe(
          'ask = one question to the person; search = look for existing issues; draft = show them the issue'
        ),
      question: z
        .string()
        .trim()
        .min(1)
        .max(ISSUE_REPORT_QUESTION_MAX)
        .optional()
        .describe('action=ask: ONE short question, in plain language.'),
      query: z
        .string()
        .trim()
        .min(2)
        .max(200)
        .optional()
        .describe(
          'action=search: a few keywords, as you would type them into GitHub issue search.'
        ),
      draft: draft.optional().describe('action=draft: the issue.'),
    })
    .superRefine((value, issue) => {
      const needed = { ask: 'question', search: 'query', draft: 'draft' } as const
      const field = needed[value.action]
      if (value[field] === undefined) {
        issue.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `action "${value.action}" needs ${field}`,
        })
      }
      if (value.draft?.mode === 'comment' && !value.draft.existingIssueNumber) {
        issue.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['draft', 'existingIssueNumber'],
          message: 'a comment needs the existing issue number',
        })
      }
    })
}

type Respond = z.infer<ReturnType<typeof respondSchemaFor>>

const draftText = (draft: IssueReportDraft): string =>
  `${draft.mode === 'comment' ? `Comment on #${draft.existingIssueNumber}` : 'New issue'} (${draft.kind}): ${draft.title}\n\n${draft.body}`

/** The conversation as the model reads it: strictly alternating, starting and ending with `user`. */
export function buildMessages(
  input: IssueReportInput,
  reporterName: string,
  steps: readonly Step[]
): { role: 'user' | 'assistant'; content: string }[] {
  const where = input.pagePath ? ` (they were on the page ${input.pagePath})` : ''
  const messages: { role: 'user' | 'assistant'; content: string }[] = [
    { role: 'user', content: `${reporterName} reported this${where}:\n\n${input.description}` },
  ]
  for (const step of steps) {
    switch (step.kind) {
      case 'ask':
        messages.push({ role: 'assistant', content: step.question })
        messages.push({
          role: 'user',
          content: step.answer ?? '(They chose not to answer. Carry on without it.)',
        })
        break
      case 'search': {
        messages.push({
          role: 'assistant',
          content: `(Searching existing issues for "${step.query}".)`,
        })
        const found = step.results
          ? step.results.length
            ? step.results.map(r => `#${r.number} [${r.state}] ${r.title}`).join('\n')
            : 'No matching issues.'
          : `The search failed (${step.error ?? 'unknown error'}). Do not search again; carry on.`
        messages.push({
          role: 'user',
          content: `[Search results — from GitHub, not from the person]\n${found}`,
        })
        break
      }
      case 'missing':
        messages.push({ role: 'assistant', content: `(Looking up #${step.issueNumber}.)` })
        messages.push({
          role: 'user',
          content: step.error
            ? `[From GitHub] Issue #${step.issueNumber} could not be looked up (${step.error}). Do not comment on it; draft a new issue instead.`
            : `[From GitHub] Issue #${step.issueNumber} does not exist. Do not comment on it.`,
        })
        break
      case 'review':
        messages.push({ role: 'assistant', content: `I drafted:\n\n${draftText(step.draft)}` })
        messages.push({ role: 'user', content: `Please change this: ${step.changes}` })
        break
    }
  }
  return messages
}

/** The conversation as it is filed: what the person said and what they were asked. */
export function transcriptOf(input: IssueReportInput, steps: readonly Step[]): TranscriptEntry[] {
  const out: TranscriptEntry[] = [{ speaker: 'reporter', text: input.description }]
  for (const step of steps) {
    if (step.kind === 'ask') {
      out.push({ speaker: 'agent', text: step.question })
      out.push({ speaker: 'reporter', text: step.answer ?? '_(skipped)_' })
    } else if (step.kind === 'review') {
      out.push({ speaker: 'agent', text: `Drafted: ${step.draft.title}` })
      out.push({ speaker: 'reporter', text: step.changes })
    }
  }
  return out
}

async function reporterNameOf(ctx: AgentCtx<IssueReportInput>): Promise<string> {
  if (!ctx.userId) return 'A teammate'
  const [row] = await ctx.db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1)
  return row?.name?.trim() || row?.email?.split('@')[0] || 'A teammate'
}

async function decide(
  ctx: AgentCtx<IssueReportInput>,
  system: string,
  messages: ReturnType<typeof buildMessages>,
  lastRound: boolean
): Promise<Respond> {
  let usage: Parameters<typeof recordUsage>[1]['usage'] | null = null
  const answer = await ctx.structured({
    system: lastRound
      ? `${system}\n\nThis is your LAST turn: draft the issue now from what you have.`
      : system,
    messages,
    tool: {
      name: 'respond',
      description: 'Your next move in this conversation.',
      schema: respondSchemaFor(lastRound) as z.ZodType<Respond>,
    },
    onUsage: u => {
      usage = u
    },
  })
  if (usage) {
    await recordUsage(ctx.db, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      feature: `agent:${ISSUE_REPORTS_AGENT_KEY}`,
      provider: ctx.chatModel.provider,
      model: ctx.chatModel.model,
      usage,
    }).catch(err => ctx.logger.warn({ err }, 'issue-reports: usage write failed'))
  }
  return answer
}

/** Ask GitHub something, or say in plain words why it could not be asked. */
async function ask<T>(
  ctx: AgentCtx<IssueReportInput>,
  destination: Destination,
  question: (github: GithubClient, target: Target) => Promise<T>
): Promise<{ answer: T } | { error: string }> {
  try {
    const { github, target } = await destination.open()
    return { answer: await question(github, target) }
  } catch (err) {
    const error = explainFailure(err, destination.target)
    if (error === null) throw err
    ctx.logger.warn({ err }, 'issue-reports: GitHub could not be used')
    return { error }
  }
}

const discarded = (draft: IssueReportDraft | null): IssueReportOutput => ({
  outcome: 'discarded',
  kind: draft?.kind ?? null,
  title: draft?.title ?? null,
  issueNumber: null,
  issueUrl: null,
})

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** Leaves the whole draft room in the ask's own limit: what is approved is never cut. */
const REVIEW_NOTE_MAX = 500

/** The review ask: the draft, where it goes, and anything to know before saying yes. */
function reviewSpec(draft: IssueReportDraft, target: Target, problem: string | null) {
  // The public warning first, so that a long reason never pushes it out.
  const notes = clip(
    [
      target.isPublic ? `${target.repo} is public: anyone on the internet can read it.` : null,
      problem,
    ]
      .filter(Boolean)
      .join(' '),
    REVIEW_NOTE_MAX
  )
  const comment = draft.mode === 'comment'
  return {
    kind: 'choice' as const,
    title: clip(
      comment
        ? `Add this to #${draft.existingIssueNumber} in ${target.repo} — ${draft.title}?`
        : `Log this ${draft.kind} in ${target.repo} on GitHub?`,
      INTERRUPT_TITLE_MAX_CHARS
    ),
    message: notes ? `${draftText(draft)}${ISSUE_REPORT_REVIEW_NOTE}${notes}` : draftText(draft),
    options: [
      {
        value: ISSUE_REPORT_FILE_CHOICE,
        label: comment
          ? `Add it to #${draft.existingIssueNumber} in ${target.repo}`
          : `Log it in ${target.repo}`,
      },
    ],
    allowOther: true,
  }
}

/** Neither the organisation nor the deployment names a repository. */
const NOWHERE: Destination = {
  target: { via: 'deployment', repo: 'your repository', repoId: null, isPublic: false },
  open: async () => {
    throw new DestinationError(
      'Ideas & issues is not set up: it needs a repository your organisation chose, or both ISSUE_REPORTS_GITHUB_REPO and ISSUE_REPORTS_GITHUB_TOKEN.'
    )
  },
}

export async function runIssueReport(
  ctx: AgentCtx<IssueReportInput>,
  /** Tests stand in for GitHub and the chosen repository; the runtime never passes any. */
  deps: DestinationDeps = {}
): Promise<IssueReportOutput> {
  /** Read afresh each time: an admin may change it while somebody is thinking. */
  const destinationNow = async () => (await destinationFor(ctx, deps)) ?? NOWHERE
  const input = ctx.input
  const first = await destinationNow()
  // Say it cannot be filed before asking anything, not after. Only once: a conversation already
  // under way is worth keeping, and its review says what is wrong.
  const ready = await ctx.once('ready', () => ask(ctx, first, async () => null))
  if ('error' in ready) throw new Error(ready.error)
  const since = await ctx.once('started', async () =>
    // An hour's grace for GitHub's clock and ours differing.
    new Date(Date.now() - 3_600_000).toISOString()
  )
  const system = await ctx.prompt({ repo: first.target.repo })
  const reporterName = await reporterNameOf(ctx)
  const steps: Step[] = []
  let lastDraft: IssueReportDraft | null = null
  /** How many times filing was tried and did not happen, over the whole conversation. */
  let tries = 0

  for (let round = 0; round < ISSUE_REPORT_MAX_ROUNDS; round++) {
    await ctx.checkCancelled()
    const lastRound = round === ISSUE_REPORT_MAX_ROUNDS - 1
    const next = await ctx.once(`turn:${round}`, () =>
      decide(ctx, system, buildMessages(input, reporterName, steps), lastRound)
    )

    if (next.action === 'search' && 'query' in next && next.query) {
      const query = next.query
      const step = await ctx.once(`search:${round}`, async (): Promise<Step> => {
        const found = await ask(ctx, await destinationNow(), github => github.searchIssues(query))
        return 'error' in found
          ? { kind: 'search', query, results: null, error: found.error }
          : { kind: 'search', query, results: found.answer }
      })
      const found =
        step.kind === 'search' && step.results ? `${step.results.length} found` : 'failed'
      await ctx.step(`search:${round}`, `Searched GitHub for “${query}”`, 'done', found)
      steps.push(step)
      continue
    }

    if (next.action === 'ask' && 'question' in next && next.question) {
      const answer = await ctx.interrupt({
        key: `ask:${round}`,
        spec: {
          kind: 'input',
          title: 'A question about your report',
          message: next.question,
          multiline: true,
          placeholder: 'Your answer',
        },
      })
      const text =
        answer.status === 'resolved'
          ? (z.object({ text: z.string() }).safeParse(answer.payload).data?.text ?? null)
          : null
      steps.push({ kind: 'ask', question: next.question, answer: text })
      continue
    }

    if (!next.draft) continue
    let draft: IssueReportDraft = next.draft
    let problem: string | null = null

    // One pass per review of this draft: again when it could not be filed as approved.
    for (let review = 0; ; review++) {
      const nth = review === 0 ? `${round}` : `${round}:${review}`
      const target = await ctx.once(`target:${nth}`, async () => {
        const destination = await destinationNow()
        const live = await ask(ctx, destination, async (_, now) => now)
        return 'error' in live ? destination.target : live.answer
      })
      if (draft.mode === 'comment' && draft.existingIssueNumber) {
        const issueNumber = draft.existingIssueNumber
        const existing = await ctx.once(`issue:${nth}`, async () =>
          // The number means another issue in another repository.
          ask(ctx, await destinationNow(), (github, now) =>
            sameTarget(target, now) ? github.getIssue(issueNumber) : Promise.resolve(null)
          )
        )
        const found = existingIssue(existing)
        // Approved once already and GitHub is still not answering: keep the draft, and ask again.
        const keep = found.error !== undefined && review > 0
        if (!found.issue && !keep) {
          steps.push({ kind: 'missing', issueNumber, ...(found.error && { error: found.error }) })
          break
        }
        if (found.issue) {
          draft = { ...draft, title: clip(found.issue.title, ISSUE_REPORT_TITLE_MAX) }
        }
      }
      lastDraft = draft

      const answer = await ctx.interrupt({
        // The deployment's keeps 4.x's key: a review parked across the upgrade is still answered,
        // and one of a repository chosen since is asked again, naming it.
        key: `review:${nth}${target.via === 'organisation' ? ':organisation' : ''}`,
        spec: reviewSpec(draft, target, problem),
      })
      if (answer.status !== 'resolved') return discarded(draft)
      const choice = choicePayloadSchema.safeParse(answer.payload)
      if (!choice.success) return discarded(draft)
      if (choice.data.value !== ISSUE_REPORT_FILE_CHOICE) {
        steps.push({ kind: 'review', draft, changes: choice.data.value })
        break
      }
      const approved = draft
      const body = buildIssueBody({
        draft: approved,
        reporterName,
        pagePath: input.pagePath,
        transcript: transcriptOf(input, steps),
      })
      const outcome = await ctx.once(
        tries === 0 ? 'github:file' : `github:file:${tries}`,
        async () => file(ctx, await destinationNow(), { draft: approved, target, body, since })
      )
      if ('issueNumber' in outcome) return await filed(ctx, approved, outcome)
      tries++
      problem = outcome.notFiled
    }
  }
  return discarded(lastDraft)
}

/** What a lookup recorded, in 4.x's shape too: the issue or null, with nothing around it. */
function existingIssue(
  recorded: { answer: GithubIssueRef | null } | { error: string } | GithubIssueRef | null
): { issue: GithubIssueRef | null; error?: string } {
  if (recorded === null) return { issue: null }
  if ('error' in recorded) return { issue: null, error: recorded.error }
  return { issue: 'answer' in recorded ? recorded.answer : recorded }
}

type Filing = { issueNumber: number; url: string } | { notFiled: string }

/** Post what was approved where it was approved, or say why nothing was posted. */
async function file(
  ctx: AgentCtx<IssueReportInput>,
  destination: Destination,
  report: { draft: IssueReportDraft; target: Target; body: string; since: string }
): Promise<Filing> {
  const { draft, target, body } = report
  const ref = { marker: await reportMarkerFor(ctx.runId), since: report.since }
  const result = await ask(ctx, destination, async (github, now): Promise<Filing> => {
    if (!sameTarget(target, now)) return { notFiled: changedWords(target, now) }
    if (draft.mode === 'comment' && draft.existingIssueNumber) {
      const comment = await github.commentOnIssue(draft.existingIssueNumber, body, ref)
      return { issueNumber: draft.existingIssueNumber, url: comment.url }
    }
    const issue = await github.createIssue({ title: draft.title, body }, ref)
    return { issueNumber: issue.number, url: issue.url }
  })
  return 'error' in result
    ? {
        notFiled: `This has not been logged yet. ${result.error} Trying again will not log it twice.`,
      }
    : result.answer
}

function changedWords(approved: Target, now: Target): string {
  return approved.repo === now.repo && approved.via === now.via
    ? `Nothing was logged: ${now.repo} changed since you approved this, so please check again.`
    : `Nothing was logged: reports now go to ${now.repo}, not ${approved.repo}, so please check again.`
}

async function filed(
  ctx: AgentCtx<IssueReportInput>,
  draft: IssueReportDraft,
  issue: { issueNumber: number; url: string }
): Promise<IssueReportOutput> {
  await ctx.step(
    'github:file',
    draft.mode === 'comment'
      ? `Commented on #${issue.issueNumber}`
      : `Opened #${issue.issueNumber}`,
    'done',
    issue.url
  )
  return {
    outcome: draft.mode === 'comment' ? 'commented' : 'created',
    kind: draft.kind,
    title: draft.title,
    issueNumber: issue.issueNumber,
    issueUrl: issue.url,
  }
}

export const issueReportsAgent: PluginAgent<IssueReportInput, IssueReportOutput> = {
  meta: {
    key: ISSUE_REPORTS_AGENT_KEY,
    title: 'Ideas & issues',
    description:
      'Talks through an idea for an improvement or a problem you found, asks until it is clear, checks for an existing issue, and logs it on GitHub once you approve the draft.',
    inputSchema: issueReportInputSchema,
    outputSchema: issueReportOutputSchema,
    promptKey: ISSUE_REPORTS_PROMPT_KEY,
    // One person's conversation: several people may be mid-way at once.
    exclusive: false,
  },
  run: ctx => runIssueReport(agentCtx(ctx)),
}
