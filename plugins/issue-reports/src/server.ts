/**
 * `issue-reports` — the SERVER entry (D31): talk a bug or an idea through with an agent, then log
 * it on GitHub.
 *
 * Read this file and you have the whole server half: one non-exclusive agent (each person's
 * conversation is its own run, parked on their answers), its prompt, and the job that checks a
 * repository an admin chose. Starting and answering a run is the kit's `AgentRun` permission, which
 * every role has for its own runs; the one grant is for choosing the repository. A credential is the
 * kit's (the organisation's GitHub connection) or a secret read from config at the moment of use.
 */

import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { issueReportsAgent } from './agent/refine'
import {
  ISSUE_REPORTS_AGENT_KEY,
  ISSUE_REPORTS_CHECK_JOB,
  ISSUE_REPORTS_PROMPT_KEY,
  ISSUE_REPORTS_SUBJECT,
  issueReportsShared,
} from './contracts/index'
import { handleCheckRepository } from './jobs/check-repository'
import { issueReportsPrompt } from './prompts'

export const issueReportsEngine = {
  shared: issueReportsShared,
  agents: { [ISSUE_REPORTS_AGENT_KEY]: issueReportsAgent },
  prompts: { [ISSUE_REPORTS_PROMPT_KEY]: issueReportsPrompt },
  jobHandlers: { [ISSUE_REPORTS_CHECK_JOB]: handleCheckRepository },
  /** Choosing where the organisation's reports go. A role the app adds has it as the role it is `like`. */
  grants: {
    owner: can => can('manage', ISSUE_REPORTS_SUBJECT),
    admin: can => can('manage', ISSUE_REPORTS_SUBJECT),
  },
} satisfies ServerPlugin<typeof issueReportsShared>
