/**
 * The drizzle-cube API's one service (D19): what `/cubejs-api/v1/{load,meta,sql,batch,dry-run}`
 * does for a request, so its router (`../cubes/api.ts`) stays thin.
 *
 * A fresh `createCubeApp` is built per request because the drizzle handle comes from the request's
 * client (`ctx.db` — postgres.js via Hyperdrive, or the Neon serverless driver from kit 0.15.0),
 * which does not exist at module scope in Workers; the adapter registers absolute paths, so the
 * raw request is forwarded rather than a prefix-stripped one. The semantic layer itself comes from
 * `./semantic-layer.ts`, the same one the MCP and agent cube tools compile against.
 *
 * **The security context is built HERE and handed to the library as a closure** (D31). drizzle-cube
 * calls `extractSecurityContext` per query, from a place with no Hono context — so it gets
 * `ctx.detached()`, the kit's snapshot of a request that outlives the handler. Building a
 * `RequestCtx` in there is not possible and deliberately so: half of it is about a request.
 *
 * Access = tenant membership + `read Analytics`, asserted first; row scoping happens inside every
 * cube via `tenantIdOf(ctx)` (`../cubes/security.ts`) — see `../cubes/CLAUDE.md`. drizzle-cube's
 * own MCP endpoint is OFF (`mcp: { enabled: false }`): MCP clients reach the cubes through the
 * app's `/mcp`, which lists this plugin's cube tools (`../tools/cube-tools.ts`). Each request is
 * limited in batch length and in how long one statement may run (`./cube-limits.ts`).
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { Database } from '@rocketflare/kit-sdk/types'
import { createCubeApp } from 'drizzle-cube/adapters/hono'
import { ANALYTICS_SUBJECT } from '../contracts/index'
import { buildSecurityContext } from '../cubes/security'
import { CUBE_BATCH_MAX, CUBE_STATEMENT_TIMEOUT_MS, withStatementTimeout } from './cube-limits'
import { buildSemanticLayer } from './semantic-layer'

/** Answer one `/cubejs-api` request for the caller: the guard, the batch limit, then the library. */
export async function serveCubeApiAs(ctx: RequestCtx, request: Request): Promise<Response> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  if (await batchTooLong(request)) {
    ctx.badRequest(`A batch may hold at most ${CUBE_BATCH_MAX} queries`, 'cube_batch_too_large')
  }
  const securityContext = buildSecurityContext(ctx.detached())
  const serve = async (db: Database) =>
    createCubeApp({
      semanticLayer: buildSemanticLayer(ctx, db, ctx.features),
      extractSecurityContext: () => securityContext,
      mcp: { enabled: false },
    }).fetch(request)
  return withStatementTimeout(ctx.db, CUBE_STATEMENT_TIMEOUT_MS, serve)
}

/** Malformed JSON is the library's to answer; only a readable, over-long batch is refused here. */
async function batchTooLong(request: Request): Promise<boolean> {
  if (request.method !== 'POST' || !/\/batch\/?$/.test(new URL(request.url).pathname)) return false
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as { queries?: unknown } | null
  return Array.isArray(body?.queries) && body.queries.length > CUBE_BATCH_MAX
}
