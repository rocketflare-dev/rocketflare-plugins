/**
 * What `/api/web-knowledge` does, so its routes stay thin: each `…As(ctx, …)` takes the request
 * context WHOLE, asserts its own action before it reads or writes anything, and returns the body
 * the route answers. The order inside each is the one the routes had: the guard first, then the
 * stored row, then the change and its activity row. A tenant id only ever comes from `ctx`.
 */

import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import {
  type TestWebSearchRequest,
  type TestWebSearchResponse,
  type UpdateWebSearchSettings,
  WEB_SEARCH_CONFIG_SUBJECT,
  WEB_SEARCH_SETTINGS_ENTITY,
  type WebSearchSettings,
  webSearchProviderSchema,
} from '../contracts/index'
import { SEARCH_ADAPTERS, WebSearchError } from './providers'
import { loadRow, nextSettings, openKey, saveSettings, toSettings } from './settings'

/** Any query that returns results on every provider; the answer is counted, never shown. */
const TEST_QUERY = 'Cloudflare Workers'

/** Unbound `fetch` throws "Illegal invocation" on Workers once it is called as a method. */
const outboundFetch: typeof fetch = (input, init) => fetch(input, init)

/** The settings, `hasCredential` never the key. `read WebSearchConfig`. */
export async function getWebSearchSettingsAs(ctx: RequestCtx): Promise<WebSearchSettings> {
  ctx.guard('read', WEB_SEARCH_CONFIG_SUBJECT)
  return toSettings(await loadRow(ctx.db, ctx.tenantId))
}

/**
 * A partial update: a new key is sealed, search is refused on without a key for the provider, and
 * the change is recorded (what changed, never the key). `manage WebSearchConfig`.
 */
export async function updateWebSearchSettingsAs(
  ctx: RequestCtx,
  body: UpdateWebSearchSettings
): Promise<WebSearchSettings> {
  ctx.guard('manage', WEB_SEARCH_CONFIG_SUBJECT)
  const existing = await loadRow(ctx.db, ctx.tenantId)
  const next = nextSettings(existing, body)
  if (next.enabled && !next.hasKey) {
    ctx.badRequest(
      'Add an API key for this provider before turning web search on',
      'web_search_key_required'
    )
  }
  const row = await saveSettings(ctx.db, ctx.config, ctx.tenantId, ctx.userId, next)
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'web-knowledge.settings.updated',
        subjectType: 'WebSearchConfig',
        subjectId: row.id,
        // What changed, never the key itself.
        metadata: {
          provider: row.provider,
          enabled: row.enabled,
          key: next.key.kind,
          tools: next.tools,
        },
      },
      ctx.actor
    )
  )
  ctx.nudge(WEB_SEARCH_SETTINGS_ENTITY)
  return toSettings(row)
}

/**
 * One live query against the provider `body` names (else the stored one, else Tavily) — always a
 * verdict, never an error. A stored key is used only for the provider it was saved under.
 * `manage WebSearchConfig`.
 */
export async function testWebSearchAs(
  ctx: RequestCtx,
  body: TestWebSearchRequest
): Promise<TestWebSearchResponse> {
  ctx.guard('manage', WEB_SEARCH_CONFIG_SUBJECT)
  const existing = await loadRow(ctx.db, ctx.tenantId)
  const stored = webSearchProviderSchema.safeParse(existing?.provider)
  const provider = body.provider ?? (stored.success ? stored.data : 'tavily')
  // A stored key is only good for the provider it was saved under.
  const apiKey =
    body.apiKey ??
    (existing?.apiKeyEnc && stored.success && stored.data === provider
      ? await openKey(ctx.config, existing.apiKeyEnc)
      : null)
  if (!apiKey) {
    return { ok: false, provider, error: 'No API key saved for this provider', code: 'no_key' }
  }
  const started = Date.now()
  try {
    const results = await SEARCH_ADAPTERS[provider].search(
      { apiKey, fetch: outboundFetch },
      TEST_QUERY,
      1
    )
    return { ok: true, provider, latencyMs: Date.now() - started, resultCount: results.length }
  } catch (err) {
    return err instanceof WebSearchError
      ? { ok: false, provider, error: err.message, code: err.code }
      : { ok: false, provider, error: 'The test failed unexpectedly', code: 'unknown' }
  }
}
