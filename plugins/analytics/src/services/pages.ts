/**
 * The dashboard-pages service: everything `/api/analytics` does, so its routes stay thin.
 *
 * Each `…As(ctx, …)` is what ONE route calls. It takes the request context WHOLE (`RequestCtx`,
 * never a `Pick` of it) and asserts its own action before it touches a row, so a route rewritten
 * in an app cannot drop the check: the route reads the request, calls one of these, and answers.
 * The order inside is the order the routes always had: the role (`manage Dashboard`, or admin-level
 * for the fact tables), then the id's shape, then the row, then the template rule — a 403 before a
 * 404 never says a row exists. A path id arrives RAW and is checked here, answering exactly what
 * the kit's `ctx.uuid` answers for a malformed one.
 *
 * The three reads (`GET /pages`, `GET /pages/:id`, `GET /templates`) assert no action, as their
 * routes never did: every member may read a dashboard, and which ones is the visibility predicate's
 * answer, not a role's (D29). Group membership grants READ only; every write is `manage Dashboard`.
 *
 * **The tenant predicate is on every statement**, from the caller's auth context, never from a
 * body. The activity rows are written in `ctx.defer`, after the answer, as they always were.
 */

import type { SetVisibilityRequest } from '@rocketflare/kit-contracts/org/groups'
import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { DashboardConfig } from 'drizzle-cube/client'
import { and, asc, eq } from 'drizzle-orm'
import {
  ANALYTICS_DASHBOARDS_ENTITY,
  ANALYTICS_REFRESH_FACTS_JOB,
  type AnalyticsPage as AnalyticsPageDto,
  type CreateAnalyticsPageRequest,
  DASHBOARD_SUBJECT,
  type UpdateAnalyticsPageRequest,
} from '../contracts/index'
import { analyticsPages } from '../schema'
import { ANALYTICS_PAGE_VISIBILITY, visibleAnalyticsPages } from '../visibility'
import {
  ensureDefaultDashboards,
  listTemplates,
  recreateTemplates,
  resetToTemplate,
  toAnalyticsPageDto,
  uniquePageSlug,
} from './dashboard-templates'
import { checkFactTableFreshness } from './fact-tables'

/** What a user-created page starts as: an empty rows-mode dashboard the editor can fill. */
const EMPTY_DASHBOARD: DashboardConfig = { layoutMode: 'rows', rows: [], portlets: [] }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A raw path id that must be a UUID: anything else is the kit's own 404 for an `:id`. */
function pageId(ctx: RequestCtx, rawId: string): string {
  if (!UUID_RE.test(rawId)) ctx.notFound('Not found: id')
  return rawId
}

/** Admin-level, and said once so the two fact routes cannot drift apart. */
function guardFactTables(ctx: RequestCtx, action: string): void {
  if (!ctx.isAdmin) ctx.forbidden(`Only admins can ${action}`)
}

/** The page's groups, read through the visibility entry this plugin declared. */
async function withGroups(
  ctx: RequestCtx,
  row: Parameters<typeof toAnalyticsPageDto>[0]
): Promise<AnalyticsPageDto> {
  return toAnalyticsPageDto(
    row,
    (await ctx.visibility.grantsFor(ANALYTICS_PAGE_VISIBILITY, [row.id])).get(row.id) ?? []
  )
}

// ---- Pages --------------------------------------------------------------------------------

/**
 * `GET /pages`: ensures the tenant's template pages exist (the lazy repair path), then lists only
 * the ones this reader may SEE (D29 — template pages are tenant-wide, so nothing changes until
 * somebody restricts a page).
 */
export async function listAnalyticsPagesAs(
  ctx: RequestCtx
): Promise<{ items: AnalyticsPageDto[] }> {
  await ensureDefaultDashboards(ctx, ctx.tenantId, ctx.features)
  const rows = await ctx.db
    .select()
    .from(analyticsPages)
    .where(and(eq(analyticsPages.tenantId, ctx.tenantId), visibleAnalyticsPages(ctx.scope)))
    .orderBy(asc(analyticsPages.sortOrder), asc(analyticsPages.name))
  const grants = await ctx.visibility.grantsFor(
    ANALYTICS_PAGE_VISIBILITY,
    rows.map(r => r.id)
  )
  return { items: rows.map(row => toAnalyticsPageDto(row, grants.get(row.id) ?? [])) }
}

/** `POST /pages`: a user-created page, its slug unique within the tenant. */
export async function createAnalyticsPageAs(
  ctx: RequestCtx,
  body: CreateAnalyticsPageRequest
): Promise<AnalyticsPageDto> {
  ctx.guard('manage', DASHBOARD_SUBJECT)
  const [row] = await ctx.db
    .insert(analyticsPages)
    .values({
      tenantId: ctx.tenantId,
      slug: await uniquePageSlug(ctx.db, ctx.tenantId, body.name),
      name: body.name,
      description: body.description ?? null,
      templateKey: null,
      config: (body.config as unknown as DashboardConfig | undefined) ?? EMPTY_DASHBOARD,
      sortOrder: body.order ?? 100,
      createdByUserId: ctx.userId,
    })
    .returning()
  if (!row) throw new Error('analytics page insert returned no row')
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'dashboard.created',
        subjectType: 'Dashboard',
        subjectId: row.id,
        metadata: { name: row.name },
      },
      ctx.actor
    )
  )
  return toAnalyticsPageDto(row)
}

/**
 * `GET /pages/:id`. A dashboard this reader may not see is the SAME 404 as one that does not
 * exist. `select()`, not the relational query builder: it renames the table it selects from, and
 * the visibility predicate is raw SQL naming `analytics_pages`.
 */
export async function getAnalyticsPageAs(
  ctx: RequestCtx,
  rawId: string
): Promise<AnalyticsPageDto> {
  const id = pageId(ctx, rawId)
  const [row] = await ctx.db
    .select()
    .from(analyticsPages)
    .where(
      and(
        eq(analyticsPages.id, id),
        eq(analyticsPages.tenantId, ctx.tenantId),
        visibleAnalyticsPages(ctx.scope)
      )
    )
    .limit(1)
  if (!row) ctx.notFound('Dashboard not found')
  return withGroups(ctx, row)
}

/**
 * `PUT /pages/:id/visibility`: who may read this dashboard. `manage Dashboard` (admin+), like
 * every other write here — group membership grants READ only, so a member who can see a page
 * still cannot re-share it.
 */
export async function setAnalyticsPageVisibilityAs(
  ctx: RequestCtx,
  rawId: string,
  body: SetVisibilityRequest
): Promise<AnalyticsPageDto> {
  ctx.guard('manage', DASHBOARD_SUBJECT)
  const id = pageId(ctx, rawId)
  const [row] = await ctx.db
    .select({ id: analyticsPages.id })
    .from(analyticsPages)
    .where(and(eq(analyticsPages.id, id), eq(analyticsPages.tenantId, ctx.tenantId)))
    .limit(1)
  if (!row) ctx.notFound('Dashboard not found')
  // The kit's own helpers, through the registry entry this plugin declared: `resolve` refuses a
  // group outside this tenant and, for a plain member, one they are not in (403
  // `group_not_yours`); `set` writes the column and replaces the grants in one transaction.
  const requested = await ctx.visibility.resolve(body)
  await ctx.visibility.set(ANALYTICS_PAGE_VISIBILITY, id, requested)
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'dashboard.visibility_changed',
        subjectType: 'Dashboard',
        subjectId: id,
        metadata: { visibility: requested.visibility, groupIds: requested.groupIds },
      },
      ctx.actor
    )
  )
  // The entity string IS this plugin's query-key family root, so everyone in the tenant
  // re-queries and the socket wiring costs no hook-side code (D8).
  ctx.nudge(ANALYTICS_DASHBOARDS_ENTITY, id)
  const [updated] = await ctx.db
    .select()
    .from(analyticsPages)
    .where(and(eq(analyticsPages.id, id), eq(analyticsPages.tenantId, ctx.tenantId)))
    .limit(1)
  if (!updated) ctx.notFound('Dashboard not found')
  return withGroups(ctx, updated)
}

/** `PATCH /pages/:id`: name / description / config / order / isDefault. */
export async function updateAnalyticsPageAs(
  ctx: RequestCtx,
  rawId: string,
  patch: UpdateAnalyticsPageRequest
): Promise<AnalyticsPageDto> {
  ctx.guard('manage', DASHBOARD_SUBJECT)
  const id = pageId(ctx, rawId)
  const [row] = await ctx.db
    .update(analyticsPages)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.description !== undefined && { description: patch.description }),
      ...(patch.config !== undefined && { config: patch.config as unknown as DashboardConfig }),
      ...(patch.order !== undefined && { sortOrder: patch.order }),
      ...(patch.isDefault !== undefined && { isDefault: patch.isDefault }),
    })
    .where(and(eq(analyticsPages.id, id), eq(analyticsPages.tenantId, ctx.tenantId)))
    .returning()
  if (!row) ctx.notFound('Dashboard not found')
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'dashboard.updated',
        subjectType: 'Dashboard',
        subjectId: row.id,
        metadata: { fields: Object.keys(patch) },
      },
      ctx.actor
    )
  )
  return toAnalyticsPageDto(row)
}

/**
 * `DELETE /pages/:id`: user-created pages only. A template page would be re-created by the next
 * list, so deleting one is refused: 403 `template_page`.
 */
export async function deleteAnalyticsPageAs(ctx: RequestCtx, rawId: string): Promise<void> {
  ctx.guard('manage', DASHBOARD_SUBJECT)
  const id = pageId(ctx, rawId)
  const [row] = await ctx.db
    .select({
      id: analyticsPages.id,
      name: analyticsPages.name,
      templateKey: analyticsPages.templateKey,
    })
    .from(analyticsPages)
    .where(and(eq(analyticsPages.id, id), eq(analyticsPages.tenantId, ctx.tenantId)))
    .limit(1)
  if (!row) ctx.notFound('Dashboard not found')
  if (row.templateKey) {
    ctx.forbidden('Template dashboards cannot be deleted — reset them instead', 'template_page')
  }
  await ctx.db.delete(analyticsPages).where(eq(analyticsPages.id, id))
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'dashboard.deleted',
        subjectType: 'Dashboard',
        subjectId: id,
        metadata: { name: row.name },
      },
      ctx.actor
    )
  )
}

/** `POST /pages/:id/reset`: a template page back to its template. */
export async function resetAnalyticsPageAs(
  ctx: RequestCtx,
  rawId: string
): Promise<AnalyticsPageDto> {
  ctx.guard('manage', DASHBOARD_SUBJECT)
  const row = await resetToTemplate(ctx, pageId(ctx, rawId))
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'dashboard.reset',
        subjectType: 'Dashboard',
        subjectId: row.id,
        metadata: { templateKey: row.templateKey },
      },
      ctx.actor
    )
  )
  return toAnalyticsPageDto(row)
}

// ---- Templates ------------------------------------------------------------------------------

/** `GET /templates`: every template this request may see, as `{ key, name, description }`. */
export function listAnalyticsTemplatesAs(ctx: RequestCtx): {
  items: Array<{ key: string; name: string; description: string }>
} {
  return {
    items: listTemplates(ctx, ctx.features).map(t => ({
      key: t.key,
      name: t.name,
      description: t.description,
    })),
  }
}

/** `POST /templates/recreate`: create the missing template pages and reset the existing ones. */
export async function recreateAnalyticsTemplatesAs(
  ctx: RequestCtx
): Promise<{ created: number; reset: number }> {
  ctx.guard('manage', DASHBOARD_SUBJECT)
  return recreateTemplates(ctx, ctx.tenantId, ctx.features)
}

// ---- Fact tables ----------------------------------------------------------------------------

/** `GET /facts/status`: admin-level; this organisation's fact-table freshness. */
export async function analyticsFactStatusAs(
  ctx: RequestCtx
): Promise<{ items: Awaited<ReturnType<typeof checkFactTableFreshness>> }> {
  guardFactTables(ctx, 'read fact-table status')
  return { items: await checkFactTableFreshness(ctx, ctx.tenantId) }
}

/**
 * `POST /facts/refresh`: rebuild this organisation's fact tables now, out of band (D31). It
 * ENQUEUES — a route never runs long work, and a rebuild is a full DELETE+INSERT per table per
 * tenant. The `:15` cron is still the normal path; this is what `rocketflare analytics
 * refresh-facts` calls. Admin-level, and scoped to the CALLER's tenant by the context rather than
 * by anything in the body: the cross-tenant rebuild has no request behind it and lives in the cron.
 */
export async function refreshAnalyticsFactsAs(ctx: RequestCtx) {
  guardFactTables(ctx, 'rebuild fact tables')
  return ctx.enqueue({
    type: ANALYTICS_REFRESH_FACTS_JOB,
    payload: { tenantId: ctx.tenantId },
  })
}
