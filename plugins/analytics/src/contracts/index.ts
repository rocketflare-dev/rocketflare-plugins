/**
 * `analytics` — the analytics plugin's SHARED entry (D31, Phase C).
 *
 * The package's `./contracts`: browser-safe, imported by the engine's both halves, the scaffold and
 * the CLI. It carries the wire contracts (`./contracts.ts`) plus the slots the seam needs from the
 * shared half:
 *
 *   subjects        `Dashboard` (an `analytics_pages` row) and `Analytics` (the cube API itself),
 *                   which leave the kit's `CORE_SUBJECTS` with this plugin.
 *   jobs            `analytics.refresh-facts` — what `rocketflare analytics refresh-facts` and
 *                   `POST /api/analytics/facts/refresh` enqueue, because a route never runs long
 *                   work and a fact rebuild is a full DELETE+INSERT per table.
 *   realtimeRoots   the dashboards query-key root, added to `access.changed` so somebody whose
 *                   group membership moved re-fetches the pages they may now no longer open (D29).
 *
 * **This module imports only zod and kit-contracts types**: it is a leaf, so the server assembly,
 * the browser and the CLI can all import it without pulling in the engine.
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

/** The plugin's id — and the namespace for every key below. */
export const ANALYTICS_PLUGIN_ID = 'analytics'

/**
 * The plugin's TanStack query-key family root, and the `entity.changed` entity that nudges it.
 * `<id>:<thing>`, which is the rule that keeps one plugin's invalidation out of another's cache —
 * and the kit's convention that an `entity.changed` entity IS a query-key family root is what makes
 * the socket wiring free.
 */
export const ANALYTICS_DASHBOARDS_ENTITY = 'analytics:dashboards'

/** `analytics_pages` rows: admin+ `manage`, every member `read`. */
export const DASHBOARD_SUBJECT = 'Dashboard'
/**
 * The cube API itself (`/cubejs-api`, the `analytics_*` tools): `read` for every role,
 * tenant-scoped by every cube.
 */
export const ANALYTICS_SUBJECT = 'Analytics'

/** Rebuild this organisation's fact tables. `<id>.<verb>`, so it cannot collide with a kit type. */
export const ANALYTICS_REFRESH_FACTS_JOB = 'analytics.refresh-facts'

/**
 * The refresh job's payload. **One tenant, always** — a job a tenant API key can enqueue must never
 * rebuild somebody else's rows. `table` narrows it to one fact table (the CLI's `--table`).
 * A Postgres table name, so at most 63 characters: a job payload carries identifiers, never text.
 */
export const analyticsRefreshFactsPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  table: z.string().min(1).max(63).optional(),
})
export type AnalyticsRefreshFactsPayload = z.infer<typeof analyticsRefreshFactsPayloadSchema>

/** `POST /api/analytics/facts/refresh` — the envelope the route enqueued, so a caller can find it. */
export const analyticsRefreshFactsResponseSchema = z.object({
  jobId: z.string().uuid(),
  type: z.literal(ANALYTICS_REFRESH_FACTS_JOB),
  enqueuedAt: z.string().datetime(),
})
export type AnalyticsRefreshFactsResponse = z.infer<typeof analyticsRefreshFactsResponseSchema>

export * from './contracts'

/**
 * The `extensions` keys another plugin contributes cubes, fact tables, dashboard templates and
 * cube-isolation cases under, and the builder for its `extensions` record. Here, in the shared
 * half, because the builder reads no organisation (so it needs no `definePublic`) and is called
 * at a contributor's MODULE scope, where only a leaf import cannot close the server barrel's
 * cycle. Untyped: the server entry's `analyticsExtensions` is this same function with the
 * contribution's types checked.
 */
export const ANALYTICS_EXTENSION_KEYS = {
  cubes: `${ANALYTICS_PLUGIN_ID}:cubes`,
  factTables: `${ANALYTICS_PLUGIN_ID}:factTables`,
  dashboardTemplates: `${ANALYTICS_PLUGIN_ID}:dashboardTemplates`,
  cubeIsolationCases: `${ANALYTICS_PLUGIN_ID}:cubeIsolationCases`,
} as const

export function analyticsExtensions(contribution: {
  cubes?: readonly unknown[]
  factTables?: readonly unknown[]
  dashboardTemplates?: readonly unknown[]
  cubeIsolationCases?: readonly unknown[]
}): Record<string, readonly unknown[]> {
  const out: Record<string, readonly unknown[]> = {}
  if (contribution.cubes) out[ANALYTICS_EXTENSION_KEYS.cubes] = contribution.cubes
  if (contribution.factTables) out[ANALYTICS_EXTENSION_KEYS.factTables] = contribution.factTables
  if (contribution.dashboardTemplates) {
    out[ANALYTICS_EXTENSION_KEYS.dashboardTemplates] = contribution.dashboardTemplates
  }
  if (contribution.cubeIsolationCases) {
    out[ANALYTICS_EXTENSION_KEYS.cubeIsolationCases] = contribution.cubeIsolationCases
  }
  return out
}

/**
 * `as const satisfies SharedPlugin` on both halves: `satisfies` checks the shape here, where the
 * author is looking, and `as const` keeps `subjects` a tuple of literals so the composed subject
 * union names `'Dashboard' | 'Analytics'` rather than widening to `string`.
 */
export const analyticsShared = {
  id: ANALYTICS_PLUGIN_ID,
  label: 'Analytics',
  version: '1.0.2',
  subjects: [DASHBOARD_SUBJECT, ANALYTICS_SUBJECT],
  jobs: [
    z.object({
      type: z.literal(ANALYTICS_REFRESH_FACTS_JOB),
      payload: analyticsRefreshFactsPayloadSchema,
    }),
  ],
  realtimeRoots: [ANALYTICS_DASHBOARDS_ENTITY],
} as const satisfies SharedPlugin
