/**
 * FreeAgent's approval redirect, finished: what `GET /api/hooks/freeagent/callback` does, so the
 * public route stays thin. It answers WHERE the browser goes next, or throws the one 401.
 *
 * What makes an unauthenticated call safe is that it trusts nothing the request says except what it
 * can VERIFY: `state`, signed by `startConnectAs` for one tenant and one admin, for this purpose
 * only, expiring in fifteen minutes (FreeAgent's own code lifetime). A missing, tampered or expired
 * state is a 401 and nothing else — no hint which part failed. Only after that does it know which
 * organisation it is acting for, and it then re-reads that the admin who started the round trip
 * still holds `manage FreeAgent`.
 *
 * Then: exchange the code (Basic auth with the operator's app), read `GET /v2/company` with the
 * new token, store both tokens SEALED, enqueue the first sync and send the admin back to
 * Settings → FreeAgent. The code and the tokens are never logged; a failure is logged by code.
 */

import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import { memberCan, type PublicCtx } from '@rocketflare/kit-sdk/public'
import { verifyState } from '@rocketflare/kit-sdk/secrets'
import { z } from 'zod'
import {
  FREEAGENT_CONNECTION_ENTITY,
  FREEAGENT_SUBJECT,
  FREEAGENT_SYNC_JOB,
} from '../contracts/index'
import { FreeAgentClient } from './client'
import { saveConnection } from './connection'
import {
  appCredentials,
  FREEAGENT_HOSTS,
  freeagentConfig,
  freeagentHttp,
  redirectUri,
  settingsReturnUrl,
} from './env'
import { FreeAgentError } from './errors'
import { mapCompany } from './mapping'
import { exchangeCode } from './tokens'

export const CONNECT_STATE_PURPOSE = 'freeagent.connect'
/** FreeAgent's approval code lives 15 minutes; the state need not outlive it. */
export const CONNECT_STATE_TTL_SECONDS = 15 * 60

export const connectStateSchema = z.object({
  tenantId: z.string().uuid(),
  userId: z.string().uuid(),
})

/**
 * Finish one approval round trip and answer the URL to redirect to: Settings → FreeAgent with
 * `?connected=freeagent` or `?connectError=<code>`. Throws 401 for a state it cannot verify.
 */
export async function completeConnectAs(ctx: PublicCtx, query: URLSearchParams): Promise<string> {
  // Parsed even though it is signed: a signature proves who wrote it, not what shape it has.
  const state = connectStateSchema.safeParse(
    await verifyState(ctx.config, CONNECT_STATE_PURPOSE, query.get('state') ?? '')
  )
  if (!state.success) ctx.unauthorized('Invalid or expired FreeAgent approval')
  const { tenantId, userId } = state.data
  const back = (outcome: { connected: true } | { error: string }) =>
    settingsReturnUrl(ctx.appUrl, outcome)

  // The state proves who started this, and when. Whether they may still finish it is read now.
  if (!(await memberCan(ctx, { tenantId, userId }, 'manage', FREEAGENT_SUBJECT))) {
    return back({ error: 'approval_failed' })
  }

  // The admin clicked "Deny" (or FreeAgent refused): FreeAgent sends `error`, no code.
  const denied = query.get('error')
  if (denied)
    return back({ error: denied === 'access_denied' ? 'access_denied' : 'approval_failed' })
  const code = query.get('code')
  if (!code) return back({ error: 'missing_code' })
  const credentials = appCredentials(ctx.config)
  if (!credentials) return back({ error: 'not_configured' })

  const environment = freeagentConfig(ctx.config).FREEAGENT_ENVIRONMENT
  const deps = freeagentHttp
  let connectionId: string
  let companyName: string | null
  try {
    const tokens = await exchangeCode(
      environment,
      credentials,
      { code, redirectUri: redirectUri(ctx.appUrl) },
      deps
    )
    const client = new FreeAgentClient({
      baseUrl: FREEAGENT_HOSTS[environment],
      accessToken: async () => tokens.accessToken,
      deps,
    })
    const company = mapCompany(await client.get('/v2/company'))
    companyName = company.companyName
    const row = await saveConnection(ctx, { tenantId, userId, environment, tokens, company })
    connectionId = row.id
  } catch (err) {
    const codeName = err instanceof FreeAgentError ? err.code : 'internal'
    ctx.logger.warn({ tenantId, code: codeName }, 'freeagent: completing the connection failed')
    return back({ error: codeName === 'invalid_grant' ? 'code_expired' : 'exchange_failed' })
  }

  await ctx.enqueue({ type: FREEAGENT_SYNC_JOB, payload: { tenantId, requestedBy: userId } })
  // Awaited rather than deferred: both are one cheap write, and the admin is waiting on a redirect.
  // Written as the public actor (nobody signed in made this request); `userId` names the admin the
  // signed state proved.
  await recordActivityAs(
    ctx.db,
    {
      tenantId,
      userId,
      type: 'freeagent.connected',
      subjectType: FREEAGENT_SUBJECT,
      subjectId: connectionId,
      metadata: { companyName, environment },
    },
    ctx.actor
  ).catch(() => {})
  await ctx.nudge(tenantId, FREEAGENT_CONNECTION_ENTITY).catch(() => {})
  return back({ connected: true })
}
