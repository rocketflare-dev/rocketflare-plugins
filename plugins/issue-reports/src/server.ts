/**
 * `issue-reports` — the SERVER entry (D31): talk a bug or an idea through with an agent, then log
 * it on GitHub.
 *
 * Read this file and you have the whole server half: one non-exclusive agent (each person's
 * conversation is its own run, parked on their answers), its prompt, and a status route. No table,
 * no job, no grants — starting and answering a run is the kit's `AgentRun` permission, which every
 * role has for its own runs. The GitHub token is a secret read from config at the moment of use.
 */

import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { issueReportsAgent } from './agent/refine'
import {
  ISSUE_REPORTS_AGENT_KEY,
  ISSUE_REPORTS_PROMPT_KEY,
  issueReportsShared,
} from './contracts/index'
import { issueReportsPrompt } from './prompts'

export const issueReportsEngine = {
  shared: issueReportsShared,
  agents: { [ISSUE_REPORTS_AGENT_KEY]: issueReportsAgent },
  prompts: { [ISSUE_REPORTS_PROMPT_KEY]: issueReportsPrompt },
} satisfies ServerPlugin<typeof issueReportsShared>
