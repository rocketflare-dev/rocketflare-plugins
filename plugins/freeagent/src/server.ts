/**
 * `freeagent` — the server entry: the ENGINE's unit. Read top to bottom: the public OAuth callback,
 * the one job, the hourly cron, the agent tools, the grants and the analytics contribution. The
 * authed routes (`/api/freeagent`) are scaffold, attached by the app's `server.ts` assembly.
 *
 * What it exports beyond the `ServerPlugin` is the service API another plugin builds on — a
 * receipts matcher explains transactions and attaches receipts through these, and rematches after
 * each sync through `FreeAgentSyncListener` (`freeagent:sync-listeners`). They are part of this
 * package's `./server` entry, and its semver covers them.
 */

import { toolCtx } from '@rocketflare/kit-sdk/ai'
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { freeagentHooksRouter } from './api/hooks'
import { FREEAGENT_SUBJECT, FREEAGENT_SYNC_JOB, freeagentShared } from './contracts/index'
import { FREEAGENT_ANALYTICS_EXTENSIONS } from './cubes'
import { handleFreeagentSync } from './jobs/sync'
import { enqueueSyncsTask, FREEAGENT_CRON } from './services/scheduled'
import { freeagentAgentTools } from './tools/freeagent-tools'

export type { FreeAgentErrorCode } from './contracts/errors'
export { FreeAgentError, isFreeAgentError } from './contracts/errors'
/** Behind the kill switch: each refuses while `freeagent` is off for the organisation (`./gated`). */
export {
  attachToExplanation,
  createBill,
  deleteExplanation,
  explainTransaction,
  freeagentClientFor,
  listUnexplainedTransactions,
} from './gated'
export type { FreeAgentClient, Query as FreeAgentQuery } from './services/client'
export type { FreeAgentCtx } from './services/connection'
export type { FreeAgentSyncListener, FreeAgentSyncSummary } from './services/sync'
export type {
  AttachmentInput,
  BillView,
  ExplanationView,
  UnexplainedTransaction,
} from './services/writes'

export const freeagentEngine = {
  shared: freeagentShared,
  /** `/api/hooks/<id>` is the only prefix a public mount may take — the kit's config test says so. */
  publicMounts: [['/api/hooks/freeagent', freeagentHooksRouter]],
  jobHandlers: { [FREEAGENT_SYNC_JOB]: handleFreeagentSync },
  scheduledTasks: { [FREEAGENT_CRON]: [enqueueSyncsTask] },
  tools: raw => freeagentAgentTools(toolCtx(raw)),
  /**
   * Additive, over this plugin's own subject. Owners and admins connect, disconnect and sync;
   * everyone may read the mirrored books (the read tools are offered to every member's runs, so
   * the page should not pretend otherwise). Writes through tools are admin-only and approved.
   */
  grants: {
    owner: can => can('manage', FREEAGENT_SUBJECT),
    admin: can => can('manage', FREEAGENT_SUBJECT),
    support: can => can('read', FREEAGENT_SUBJECT),
    member: can => can('read', FREEAGENT_SUBJECT),
  },
  /** Inert unless the analytics plugin is installed — see `cubes/index.ts`. */
  extensions: FREEAGENT_ANALYTICS_EXTENSIONS,
} satisfies ServerPlugin<typeof freeagentShared>
