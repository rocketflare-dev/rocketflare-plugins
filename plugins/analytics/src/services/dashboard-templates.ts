/**
 * Templates → per-tenant dashboards (D19). `ensureDefaultDashboards` copies every template into
 * `analytics_pages` that the tenant does not have yet — idempotent via the `(tenant_id, slug)`
 * unique index (slug = template key) — and runs on tenant creation (the `onTenantCreated` hook)
 * and lazily on every `GET /api/analytics/pages`, so a template added later still reaches existing
 * tenants. `resetToTemplate` / `recreateTemplates` are the repair paths: `config` is a copy, so
 * template changes do not propagate on their own. Every function takes `tenantId` from the
 * caller's auth context.
 *
 * **The templates themselves are not here.** They are EXAMPLES — the plugin's own live in
 * `../dashboards/` (scaffold, the part an app rewrites) — and every one reaches this registry the
 * same way: through the `analytics:dashboardTemplates` extension key, which this plugin's own
 * `ServerPlugin` contributes to (from its mount) exactly as another plugin does. So the engine
 * never imports a template, and an app that replaces the examples changes no engine file.
 */

import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import { slugify } from '@rocketflare/kit-contracts/org/tenants'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { Database, PluginContext } from '@rocketflare/kit-sdk/types'
import type { DashboardConfig } from 'drizzle-cube/client'
import { and, eq, isNotNull } from 'drizzle-orm'
import type { AnalyticsPage as AnalyticsPageDto } from '../contracts/index'
import { contributedDashboardTemplates, type UnitsCtx } from '../extensions'
import { type AnalyticsPage, analyticsPages } from '../schema/analytics-pages'

/**
 * A dashboard template (D19): a named `DashboardConfig` copied into `analytics_pages` for every
 * tenant. `key` is also the page slug.
 */
export interface DashboardTemplate {
  key: string
  name: string
  description: string
  /** Position in the Analytics nav; unique across templates (the template test enforces). */
  order: number
  /** The page the Analytics section opens first; at most one template should set it. */
  isDefault?: boolean
  /**
   * Belongs to a feature that may ship dark (D30). A template whose feature the request does not
   * hold is never listed and never copied into a tenant, so an unreleased surface cannot appear in
   * Analytics. This is the sharpest of the feature doors: `ensureDefaultDashboards` runs lazily on
   * EVERY `GET /api/analytics/pages`, so without it the page would seed itself into every tenant on
   * the first load after deploy — a gate that creates rows, not one that merely reveals them.
   */
  feature?: string
  config: DashboardConfig
}

/** What seeding a tenant's dashboards reads: the database and the units whose templates it copies. */
export type TemplatesCtx = Pick<PluginContext, 'db' | 'units'>

// ---- The registry ---------------------------------------------------------------------------

/**
 * Every template an installed plugin contributed — this one's own first, since a contributor
 * `requires` analytics and so installs after it. The ONLY definition of "the dashboards every
 * tenant gets": `ensureDefaultDashboards`, `resetToTemplate`, `recreateTemplates`,
 * `GET /api/analytics/templates` and the template tests all read it.
 *
 * Read from the caller's units, as `allCubes(ctx)` is: `contributedDashboardTemplates` memoises
 * per unit list, so the walk is paid once per isolate. A key declared twice is a mistake with
 * consequences — `key` doubles as the page SLUG, which is unique per tenant — so it throws rather
 * than overwriting.
 */
export function DASHBOARD_TEMPLATES(ctx: UnitsCtx): Record<string, DashboardTemplate> {
  const all: Record<string, DashboardTemplate> = {}
  for (const template of contributedDashboardTemplates(ctx)) {
    if (all[template.key]) {
      throw new Error(`dashboard template key '${template.key}' is declared twice`)
    }
    all[template.key] = template
  }
  return all
}

export function getTemplate(ctx: UnitsCtx, key: string): DashboardTemplate | null {
  return DASHBOARD_TEMPLATES(ctx)[key] ?? null
}

/**
 * Every template the caller may see, in nav order. `features` is `AuthContext.features`; a template
 * declaring a `feature` nobody holds is omitted everywhere templates are read — listed, seeded,
 * reset and recreated — because those are the four ways a page reaches a tenant (D30).
 */
export function listTemplates(
  ctx: UnitsCtx,
  features: readonly string[] = []
): DashboardTemplate[] {
  return Object.values(DASHBOARD_TEMPLATES(ctx))
    .filter(t => t.feature === undefined || features.includes(t.feature))
    .sort((a, b) => a.order - b.order)
}

// ---- Pages from templates -------------------------------------------------------------------

/** `groups` comes from `grantsForResources` — the row alone cannot know it (D29). */
export function toAnalyticsPageDto(row: AnalyticsPage, groups: GroupRef[] = []): AnalyticsPageDto {
  return {
    id: row.id,
    tenantId: row.tenantId,
    slug: row.slug,
    name: row.name,
    description: row.description,
    templateKey: row.templateKey,
    config: row.config as unknown as AnalyticsPageDto['config'],
    isDefault: row.isDefault,
    order: row.sortOrder,
    createdBy: row.createdByUserId,
    visibility: row.visibility,
    groups,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * Insert every template the tenant lacks. Returns how many were created (0 = nothing to do).
 *
 * A template page is the system's, so it never has a human creator: the visibility predicate lets
 * a creator keep reading a page later restricted to groups. Rows written when the first reader was
 * recorded as creator are cleared here, on the path every list read takes; the update touches
 * nothing once a tenant's rows are clean.
 */
export async function ensureDefaultDashboards(
  ctx: TemplatesCtx,
  tenantId: string,
  features: readonly string[] = []
): Promise<number> {
  const { db } = ctx
  await db
    .update(analyticsPages)
    .set({ createdByUserId: null })
    .where(
      and(
        eq(analyticsPages.tenantId, tenantId),
        isNotNull(analyticsPages.templateKey),
        isNotNull(analyticsPages.createdByUserId)
      )
    )
  // D30: a template behind a feature this deployment does not ship must not be seeded. This runs
  // lazily on every `GET /pages`, so an ungated one would appear in every tenant after a deploy.
  const templates = listTemplates(ctx, features)
  if (templates.length === 0) return 0
  const created = await db
    .insert(analyticsPages)
    .values(
      templates.map(t => ({
        tenantId,
        slug: t.key,
        name: t.name,
        description: t.description,
        templateKey: t.key,
        config: t.config,
        isDefault: t.isDefault ?? false,
        sortOrder: t.order,
      }))
    )
    .onConflictDoNothing({ target: [analyticsPages.tenantId, analyticsPages.slug] })
    .returning({ id: analyticsPages.id })
  return created.length
}

/** Overwrite a template page's name/description/config/order from its template. */
export async function resetToTemplate(ctx: RequestCtx, pageId: string): Promise<AnalyticsPage> {
  const { db, tenantId } = ctx
  const [page] = await db
    .select()
    .from(analyticsPages)
    .where(and(eq(analyticsPages.id, pageId), eq(analyticsPages.tenantId, tenantId)))
    .limit(1)
  if (!page) ctx.notFound('Dashboard not found')
  if (!page.templateKey) {
    ctx.badRequest('Only template dashboards can be reset', 'not_a_template_page')
  }
  const template = getTemplate(ctx, page.templateKey)
  if (!template) {
    ctx.notFound(`Template "${page.templateKey}" no longer exists`, 'template_not_found')
  }
  const [row] = await db
    .update(analyticsPages)
    .set({
      name: template.name,
      description: template.description,
      config: template.config,
      sortOrder: template.order,
    })
    .where(and(eq(analyticsPages.id, pageId), eq(analyticsPages.tenantId, tenantId)))
    .returning()
  if (!row) ctx.notFound('Dashboard not found')
  return row
}

/** Create missing template pages AND reset the existing ones — the "repair everything" button. */
export async function recreateTemplates(
  ctx: TemplatesCtx,
  tenantId: string,
  features: readonly string[] = []
): Promise<{ created: number; reset: number }> {
  const { db } = ctx
  const created = await ensureDefaultDashboards(ctx, tenantId, features)
  let reset = 0
  for (const template of listTemplates(ctx, features)) {
    const rows = await db
      .update(analyticsPages)
      .set({
        name: template.name,
        description: template.description,
        config: template.config,
        sortOrder: template.order,
      })
      .where(
        and(eq(analyticsPages.tenantId, tenantId), eq(analyticsPages.templateKey, template.key))
      )
      .returning({ id: analyticsPages.id })
    reset += rows.length
  }
  return { created, reset: reset - created }
}

/** `slugify(name)` made unique within the tenant by a numeric suffix. */
export async function uniquePageSlug(
  db: Database,
  tenantId: string,
  name: string
): Promise<string> {
  const root = slugify(name, 'dashboard')
  const taken = new Set(
    (
      await db
        .select({ slug: analyticsPages.slug })
        .from(analyticsPages)
        .where(eq(analyticsPages.tenantId, tenantId))
    ).map(r => r.slug)
  )
  if (!taken.has(root)) return root
  for (let i = 2; i < 1000; i++) {
    const candidate = `${root}-${i}`.slice(0, 63)
    if (!taken.has(candidate)) return candidate
  }
  return `${root}-${Date.now().toString(36)}`
}
