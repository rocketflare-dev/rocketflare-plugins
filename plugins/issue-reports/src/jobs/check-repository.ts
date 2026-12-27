/**
 * `issue-reports.check-repository`: the adapter; the work is `services/repository.ts`. Anything
 * GitHub or the connection says no to is written down for the admin and acked, because a retry would
 * hear the same; a throw (Postgres, a fault of ours) retries, and the check is safe to run again.
 */
import type { JobOf } from '@rocketflare/kit-contracts/plugins/api'
import type { JobHandler } from '@rocketflare/kit-sdk/jobs'
import { jobCtx } from '@rocketflare/kit-sdk/jobs'
import type { ISSUE_REPORTS_CHECK_JOB } from '../contracts/index'
import { checkRepository } from '../services/repository'

export const handleCheckRepository: JobHandler<typeof ISSUE_REPORTS_CHECK_JOB> = (
  job: JobOf<typeof ISSUE_REPORTS_CHECK_JOB>,
  ctx
) => checkRepository(jobCtx(ctx), job.payload)
