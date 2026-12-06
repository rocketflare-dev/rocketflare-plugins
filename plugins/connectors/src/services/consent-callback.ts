/**
 * The provider's admin-consent redirect, finished: what `GET /api/hooks/connectors/:provider/callback`
 * does, so the public route stays thin. It answers WHERE the browser goes next — always a redirect,
 * never a stack and never a hint beyond an error code.
 *
 * What makes an unauthenticated call safe is that it trusts nothing the request says except what it
 * can VERIFY: the `state`, signed by `startInstallationAs` for one tenant, one admin, one
 * installation and one provider, and expiring. The state says who started the round trip; that the
 * admin still holds `manage Connector` is read again here, and the organisation on the other end
 * comes from the provider's own proof, never from the query. The checks run in this order, each
 * with its own code: the state, who may finish, the provider, the flag, the installation, its
 * credentials, the consent itself, then binding the external organisation.
 */

import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import { memberCan, type PublicCtx } from '@rocketflare/kit-sdk/public'
import { signState, verifyState } from '@rocketflare/kit-sdk/secrets'
import {
  CONNECTOR_SUBJECT,
  CONNECTORS_FLAG,
  CONNECTORS_INSTALLATIONS_ENTITY,
} from '../contracts/index'
import { ConsentError, type ConsentResult, connectorProvider } from '../providers'
import {
  CONSENT_STATE_PURPOSE,
  CONSENT_STATE_TTL_SECONDS,
  consentRedirectUri,
  consentStateSchema,
  settingsReturnUrl,
} from './consent'
import {
  activateInstallation,
  credentialsFor,
  ExternalTenantInUseError,
  ExternalTenantMismatchError,
  loadInstallation,
} from './installations'
import { defaultSyncDeps, enqueueCursors, redact } from './sync'

/**
 * Finish (or continue) one consent round trip and answer the URL to redirect to: the Connections
 * tab with `?connected=<provider>` or `?connectError=<code>`, or the provider's next step.
 */
export async function completeConsentAs(
  ctx: PublicCtx,
  providerId: string,
  query: URLSearchParams
): Promise<string> {
  const back = (outcome: { connected: string } | { error: string }) =>
    settingsReturnUrl(ctx.appUrl, outcome)

  // Parsed even though it is signed: a signature proves who wrote it, not what shape it has.
  const parsed = consentStateSchema.safeParse(
    await verifyState(ctx.config, CONSENT_STATE_PURPOSE, query.get('state') ?? '')
  )
  if (!parsed.success || parsed.data.provider !== providerId)
    return back({ error: 'invalid_state' })
  const state = parsed.data
  // The state proves who started this, and when. Whether they may still finish it is read now.
  const allowed = await memberCan(
    ctx,
    { tenantId: state.tenantId, userId: state.userId },
    'manage',
    CONNECTOR_SUBJECT
  )
  if (!allowed) return back({ error: 'invalid_state' })

  const provider = connectorProvider(ctx, providerId)
  if (!provider) return back({ error: 'provider_unknown' })
  if (!(await ctx.features(state.tenantId)).includes(CONNECTORS_FLAG)) {
    return back({ error: 'feature_disabled' })
  }
  const installation = await loadInstallation(ctx.db, state.tenantId, state.installationId)
  if (!installation || installation.provider !== providerId) {
    return back({ error: 'installation_missing' })
  }

  const credentials = await credentialsFor(ctx.config, provider, installation).catch(() => null)
  if (!credentials) return back({ error: 'consent_failed' })

  let result: ConsentResult
  try {
    result = await provider.completeConsent({
      query,
      credentials,
      redirectUri: consentRedirectUri(ctx.appUrl, providerId),
      fetch: defaultSyncDeps.fetch,
      continuation: state.continuation,
    })
  } catch (err) {
    const code = err instanceof ConsentError ? err.code : 'consent_failed'
    ctx.logger.warn({ provider: providerId, code }, 'connectors: consent was not granted')
    return back({ error: code })
  }

  if ('continueAt' in result) {
    const next = await signState(
      ctx.config,
      CONSENT_STATE_PURPOSE,
      { ...state, continuation: result.continuation },
      { ttlSeconds: CONSENT_STATE_TTL_SECONDS }
    )
    return result.continueAt(next)
  }
  const consent = result

  try {
    const { cursorIds } = await activateInstallation(
      ctx.db,
      state.tenantId,
      installation.id,
      providerId,
      consent,
      provider.tokenPerSubject ? 'dwd' : 'app_only'
    )
    // The first directory pass starts now; calendars follow once it has matched members.
    await enqueueCursors(ctx, state.tenantId, cursorIds)
  } catch (err) {
    if (err instanceof ExternalTenantMismatchError)
      return back({ error: 'external_tenant_mismatch' })
    if (err instanceof ExternalTenantInUseError) return back({ error: 'external_tenant_in_use' })
    ctx.logger.error(
      { provider: providerId, err: redact(err instanceof Error ? err.message : String(err)) },
      'connectors: completing the installation failed'
    )
    return back({ error: 'consent_failed' })
  }

  // Awaited rather than deferred: both are one cheap write, and this response is a redirect the
  // admin is already waiting on. Written as the context's actor, the public one (nobody proved who
  // is calling); the person is the state's, verified above.
  await recordActivityAs(
    ctx.db,
    {
      tenantId: state.tenantId,
      userId: state.userId,
      type: 'connectors.installation.connected',
      subjectType: 'Connector',
      subjectId: installation.id,
      metadata: { provider: providerId, externalTenantId: consent.externalTenantId },
    },
    ctx.actor
  ).catch(() => {})
  await ctx.nudge(state.tenantId, CONNECTORS_INSTALLATIONS_ENTITY).catch(() => {})
  return back({ connected: providerId })
}
