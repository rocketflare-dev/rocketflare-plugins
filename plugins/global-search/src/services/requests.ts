/**
 * What `/api/global-search` does, so its routes stay thin: each `…As(ctx, …)` takes the request
 * context WHOLE, asserts its own action before it reads or writes anything, and returns the body
 * the route answers. The order inside each is the one the routes had: the guard first, then the
 * stored settings, then the change and its activity row. A tenant id only ever comes from `ctx`.
 */

import type { Actions, Subjects } from '@rocketflare/kit-sdk/auth'
import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { openSecret } from '@rocketflare/kit-sdk/secrets'
import {
  GLOBAL_SEARCH_CONFIG_SUBJECT,
  GLOBAL_SEARCH_SETTINGS_ENTITY,
  type GlobalSearchResult,
  type GlobalSearchSettings,
  type SearchProvidersResponse,
  type TestRerankRequest,
  type TestRerankResponse,
  type UpdateGlobalSearchSettings,
} from '../contracts/index'
import type { SearchProviderCtx } from '../types'
import { installedProviders } from './registry'
import { createRerankClient, RerankError } from './rerank'
import { globalSearch, usableProviders } from './search'
import {
  loadSettingsRow,
  nextSettings,
  resolveReranker,
  saveSettings,
  toSettings,
} from './settings'

/** Two documents any re-ranker can order; the answer is counted, never shown. */
const TEST_QUERY = 'reset a password'
const TEST_DOCUMENTS = [
  'Quarterly revenue grew in the northern region.',
  'To reset your password, open your profile and choose Reset password.',
]

/** The reader as a provider sees them: their tenant, their scope and their own `can`. */
function providerCtx(ctx: RequestCtx): SearchProviderCtx {
  return {
    db: ctx.db,
    config: ctx.config,
    env: ctx.env,
    units: ctx.units,
    platform: ctx.platform,
    actor: ctx.actor,
    scope: ctx.scope,
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    isAdmin: ctx.isAdmin,
    can: (action, subject) => ctx.can(action as Actions, subject as Subjects),
  }
}

/**
 * Search everything this reader may see: every installed provider their `can` allows, fused, and
 * re-ranked when the organisation configured one. Never throws for a provider or a re-ranker.
 */
export async function searchEverythingAs(
  ctx: RequestCtx,
  query: { q: string; limit: number; kinds?: string[] }
): Promise<GlobalSearchResult> {
  const search = providerCtx(ctx)
  const providers = usableProviders(installedProviders(ctx), search.can)
  return globalSearch(
    providers,
    search,
    { q: query.q, kinds: query.kinds, limit: query.limit },
    {
      logger: ctx.logger,
      reranker: () => resolveReranker(ctx.db, ctx.config, ctx.tenantId),
    }
  )
}

/** The providers this reader may use: ids, labels, kinds in order, and their snippet labels. */
export function listSearchProvidersAs(ctx: RequestCtx): SearchProvidersResponse {
  const providers = usableProviders(installedProviders(ctx), providerCtx(ctx).can)
  return {
    providers: providers.map(p => ({
      id: p.id,
      label: p.label,
      kinds: [...p.kinds].sort((a, b) => a.order - b.order),
      ...(p.snippetLabels
        ? {
            snippetLabels: {
              fields: [...p.snippetLabels.fields],
              ...(p.snippetLabels.noise ? { noise: [...p.snippetLabels.noise] } : {}),
              ...(p.snippetLabels.bare ? { bare: [...p.snippetLabels.bare] } : {}),
            },
          }
        : {}),
    })),
  }
}

/** The re-ranker settings, `hasCredential` rather than the key. `manage GlobalSearchConfig`. */
export async function getGlobalSearchSettingsAs(ctx: RequestCtx): Promise<GlobalSearchSettings> {
  ctx.guard('manage', GLOBAL_SEARCH_CONFIG_SUBJECT as Subjects)
  return toSettings(await loadSettingsRow(ctx.db, ctx.tenantId))
}

/**
 * A partial update: a new key is sealed, re-ranking is refused on until the URL, model and key are
 * all there, and the change is recorded (what changed, never the key). `manage GlobalSearchConfig`.
 */
export async function updateGlobalSearchSettingsAs(
  ctx: RequestCtx,
  body: UpdateGlobalSearchSettings
): Promise<GlobalSearchSettings> {
  ctx.guard('manage', GLOBAL_SEARCH_CONFIG_SUBJECT as Subjects)
  const existing = await loadSettingsRow(ctx.db, ctx.tenantId)
  const next = nextSettings(existing, body)
  if (next.rerankEnabled && !next.complete) {
    ctx.badRequest(
      'Add the re-ranker URL, model and API key before turning re-ranking on',
      'global_search_rerank_incomplete'
    )
  }
  const row = await saveSettings(ctx.db, ctx.config, ctx.tenantId, ctx.userId, next)
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'global-search.settings.updated',
        subjectType: GLOBAL_SEARCH_CONFIG_SUBJECT,
        subjectId: row.id,
        // What changed, never the key itself.
        metadata: { rerankEnabled: row.rerankEnabled, model: row.rerankModel, key: next.key.kind },
      },
      ctx.actor
    )
  )
  ctx.nudge(GLOBAL_SEARCH_SETTINGS_ENTITY)
  return toSettings(row)
}

/**
 * One live re-rank against the settings as they would be with `body` applied — always a verdict,
 * never an error. A stored key is used only for the URL it was saved under.
 * `manage GlobalSearchConfig`.
 */
export async function testGlobalSearchRerankAs(
  ctx: RequestCtx,
  body: TestRerankRequest
): Promise<TestRerankResponse> {
  ctx.guard('manage', GLOBAL_SEARCH_CONFIG_SUBJECT as Subjects)
  const existing = await loadSettingsRow(ctx.db, ctx.tenantId)
  const baseUrl = body.rerankBaseUrl ?? existing?.rerankBaseUrl ?? null
  const model = body.rerankModel ?? existing?.rerankModel ?? null
  // A stored key is only good for the URL it was saved under.
  const apiKey =
    body.rerankApiKey ??
    (existing?.rerankApiKeyEnc && baseUrl === existing.rerankBaseUrl
      ? await openSecret(ctx.config, existing.rerankApiKeyEnc)
      : null)
  if (!baseUrl || !model || !apiKey) {
    return { ok: false, error: 'Add a URL, a model and an API key first', code: 'incomplete' }
  }
  const started = Date.now()
  try {
    const client = createRerankClient({ baseUrl, model, apiKey })
    const { results } = await client.rerank(TEST_QUERY, TEST_DOCUMENTS, {
      signal: AbortSignal.timeout(5000),
    })
    return { ok: true, latencyMs: Date.now() - started, scored: results.length }
  } catch (err) {
    return err instanceof RerankError
      ? { ok: false, error: err.message, code: err.code }
      : { ok: false, error: 'The re-ranker did not answer in time', code: 'timeout' }
  }
}
