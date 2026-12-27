/**
 * `m365.sync` — advance ONE sync cursor (see `./engine.ts`).
 *
 * The tenant comes from the payload, as every job's does; the handler re-reads the cursor, its
 * connection and its installation under that tenant, so a job enqueued before a disconnect finds
 * nothing and acks. Everything is awaited — there is no `waitUntil` in a consumer — and only an
 * UNEXPECTED failure throws; throttling, expired cursors and revoked consent are answered, not
 * retried blindly. `jobCtx` adapts the kit's context once, at the registration boundary below.
 */
import type { JobOf } from '@rocketflare/kit-contracts/plugins/api'
import type { JobCtx, JobHandler } from '@rocketflare/kit-sdk/jobs'
import { jobCtx } from '@rocketflare/kit-sdk/jobs'
import type { M365_SYNC_JOB } from '../contracts/index'
import { runSync } from './engine'
import { startConnection, syncChanged } from './start'

export async function syncCursor(job: JobOf<typeof M365_SYNC_JOB>, ctx: JobCtx): Promise<void> {
  const { payload } = job
  if ('resource' in payload) {
    const outcome = await syncChanged(ctx, payload)
    ctx.logger.debug({ connectionId: payload.connectionId, outcome }, 'm365.sync: changed')
    return
  }
  if ('connectionId' in payload) {
    const queued = await startConnection(ctx, payload)
    ctx.logger.debug({ connectionId: payload.connectionId, queued }, 'm365.sync: started')
    return
  }
  const outcome = await runSync(ctx, payload)
  ctx.logger.debug({ cursorId: payload.cursorId, outcome }, 'm365.sync')
}

export const handleM365Sync: JobHandler<typeof M365_SYNC_JOB> = (job, ctx) =>
  syncCursor(job, jobCtx(ctx))
