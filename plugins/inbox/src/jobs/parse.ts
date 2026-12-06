/**
 * `inbox.parse` — registered in `ServerPlugin.jobHandlers`. The work is `services/parse.ts`; this
 * is the adapter. A throw (R2 or Postgres unavailable, a malformed consumer contribution) retries
 * with the kit's backoff, which is safe because the parse is idempotent.
 */
import type { JobOf } from '@rocketflare/kit-contracts/plugins/api'
import type { JobHandler } from '@rocketflare/kit-sdk/jobs'
import { jobCtx } from '@rocketflare/kit-sdk/jobs'
import type { INBOX_PARSE_JOB } from '../contracts/index'
import { parseMessage } from '../services/parse'

export const handleInboxParse: JobHandler<typeof INBOX_PARSE_JOB> = (
  job: JobOf<typeof INBOX_PARSE_JOB>,
  ctx
) => parseMessage(jobCtx(ctx), job.payload.tenantId, job.payload.messageId)
