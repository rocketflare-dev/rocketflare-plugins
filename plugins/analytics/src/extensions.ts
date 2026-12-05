/**
 * How ANOTHER plugin contributes cubes, fact tables, dashboard templates and cube-isolation cases
 * to this one (D31 decision 6).
 *
 * The kit's core stays ignorant of drizzle-cube, which is the whole point: `ServerPlugin.extensions`
 * is `Record<string, readonly unknown[]>` — `unknown[]` AT THE CORE BOUNDARY deliberately, because
 * the host cannot know what anybody means by a "cube" and should not pretend to. The OWNING plugin
 * narrows, and **fails loudly**: an extension this file cannot parse throws at registry build time
 * naming the plugins that contributed under that key, rather than producing a cube that silently
 * returns nobody's rows or a template that silently does not appear.
 *
 * A contributor writes:
 *
 *     import { analyticsExtensions } from '@rocketflare/plugin-analytics/server'
 *     export const crmServer = {
 *       shared: crmShared,
 *       extensions: analyticsExtensions({ cubes: [dealsCube], cubeIsolationCases: [dealsCase] }),
 *     } satisfies ServerPlugin<typeof crmShared>
 *
 * and declares `requires: { plugins: ['analytics'] }` in its `plugin.json`, so installing it
 * without this plugin is refused rather than quietly doing nothing.
 *
 * **Everything here is read from the CALLER'S context**, `extensions(ctx, key)` over `ctx.units`
 * (`@rocketflare/kit-sdk/units`), never at module scope: the units are the app's `kit.units`,
 * which this package never imports. The memo below is per unit list (the same array for every
 * invocation of an isolate), so the walk and the validation are paid once.
 */

import type { PluginContext } from '@rocketflare/kit-sdk/types'
import { extensionSources, extensions } from '@rocketflare/kit-sdk/units'
import type { Cube } from 'drizzle-cube/server'
import { z } from 'zod'
import { ANALYTICS_EXTENSION_KEYS, analyticsExtensions as buildExtensions } from './contracts/index'
import type { DashboardTemplate } from './services/dashboard-templates'
import type { FactTableDefinition } from './services/fact-tables'
import type { CubeIsolationCase } from './testing'

/** The `extensions` keys this plugin reads. Namespaced, so two plugins can never collide. */
export { ANALYTICS_EXTENSION_KEYS }

export interface AnalyticsContribution {
  cubes?: readonly Cube[]
  factTables?: readonly FactTableDefinition[]
  dashboardTemplates?: readonly DashboardTemplate[]
  /**
   * One per contributed cube. **Not optional in practice**: the coverage assertion in this
   * plugin's isolation test compares the case keys to the registry, so a cube with no case fails
   * the host's suite — which is the only place a contributed cube's tenant scoping is ever proven.
   */
  cubeIsolationCases?: readonly CubeIsolationCase[]
}

/**
 * Build the `extensions` record for a contributing plugin's `ServerPlugin`. Typed here, `unknown[]`
 * there: it IS the shared builder, narrowed in type, and reads no organisation, so it needs no
 * `definePublic`.
 */
export const analyticsExtensions: (
  contribution: AnalyticsContribution
) => Record<string, readonly unknown[]> = buildExtensions

// ---- Narrowing ---------------------------------------------------------------------------------

/**
 * Structural, not exhaustive. A `Cube` is mostly functions and drizzle handles, which no schema can
 * meaningfully re-describe — so these check the shape THIS plugin reads and let the rest through.
 * The value of the check is not validation for its own sake: it is that a contributor who returns
 * the wrong thing (a cube factory instead of a cube, say) finds out by name at build time.
 */
const fn = z.custom<(...args: never[]) => unknown>(v => typeof v === 'function', {
  message: 'expected a function',
})
const obj = z.custom<object>(v => typeof v === 'object' && v !== null, {
  message: 'expected an object',
})

const cubeSchema = z.object({ name: z.string().min(1), sql: fn }).passthrough()

const factTableSchema = z
  .object({
    name: z.string().min(1),
    table: obj,
    refreshIntervalMinutes: z.number().int().positive(),
    source: z.object({ name: z.string().min(1), table: obj, timestampColumn: obj }).passthrough(),
    selectForTenant: fn,
  })
  .passthrough()

const dashboardTemplateSchema = z
  .object({
    key: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    order: z.number().int(),
    isDefault: z.boolean().optional(),
    feature: z.string().optional(),
    config: z.object({ portlets: z.array(z.unknown()) }).passthrough(),
  })
  .passthrough()

const cubeIsolationCaseSchema = z
  .object({ cube: z.string().min(1), query: obj, expect: fn, seed: fn.optional() })
  .passthrough()

/**
 * Narrow every contribution under one key, or throw naming the plugins that contributed it.
 *
 * `extensions(key)` flattens across plugins, so the contributor of a bad entry is not in the value
 * itself — `extensionSources(key)` is what names them. A list rather than the one culprit is the
 * honest answer to what the accessor can tell us, and it is still a name to go and look at rather
 * than "an extension failed to parse".
 */
function narrow<T>(ctx: UnitsCtx, key: string, schema: z.ZodType<unknown>): T[] {
  const out: T[] = []
  for (const [index, value] of extensions(ctx, key).entries()) {
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
      const from = extensionSources(ctx, key).join(', ') || 'an installed plugin'
      throw new Error(
        `${key}[${index}] from ${from} is unusable: ` +
          parsed.error.issues.map(i => `${i.path.join('.') || '<root>'} ${i.message}`).join('; ')
      )
    }
    out.push(value as T)
  }
  return out
}

/** What the registries read: the units of the invocation at hand (every context has them). */
export type UnitsCtx = Pick<PluginContext, 'units'>

/**
 * Memoised per unit list. The contributions come from `as const` module-scope objects, so they
 * cannot change for one list; and `cubesFor` runs per request, which is exactly where re-walking
 * and re-validating every plugin would be paid for. A list whose contributions do not parse is
 * never cached, so it throws again.
 */
function memo<T>(read: (ctx: UnitsCtx) => T[]): (ctx: UnitsCtx) => T[] {
  const cache = new WeakMap<object, T[]>()
  return ctx => {
    const hit = cache.get(ctx.units)
    if (hit) return hit
    const value = read(ctx)
    cache.set(ctx.units, value)
    return value
  }
}

export const contributedCubes = memo<Cube>(ctx =>
  narrow<Cube>(ctx, ANALYTICS_EXTENSION_KEYS.cubes, cubeSchema)
)
export const contributedFactTables = memo<FactTableDefinition>(ctx =>
  narrow<FactTableDefinition>(ctx, ANALYTICS_EXTENSION_KEYS.factTables, factTableSchema)
)
export const contributedDashboardTemplates = memo<DashboardTemplate>(ctx =>
  narrow<DashboardTemplate>(
    ctx,
    ANALYTICS_EXTENSION_KEYS.dashboardTemplates,
    dashboardTemplateSchema
  )
)
export const contributedCubeIsolationCases = memo<CubeIsolationCase>(ctx =>
  narrow<CubeIsolationCase>(
    ctx,
    ANALYTICS_EXTENSION_KEYS.cubeIsolationCases,
    cubeIsolationCaseSchema
  )
)
