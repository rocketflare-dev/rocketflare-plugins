/**
 * The notebooks service: everything `/api/analytics/notebooks` does, so its routes stay thin.
 *
 * Who may do what, in the dashboards' terms (`./pages.ts`, `../visibility.ts`):
 *
 * - **Read** is the visibility predicate, ANDed with the tenant one: a notebook shared with the
 *   organisation, with one of the reader's groups, or the reader's own; admin-level readers see
 *   every one. A new notebook is its author's alone until shared, because it holds answers computed
 *   under its author's access. A notebook the reader may not see is the SAME 404 as a missing one.
 * - **Write** (rename, autosave, share, delete) is its author's, or anyone who may
 *   `manage Dashboard`; a reader it is shared with gets 403 `not_notebook_author`. Creating one
 *   needs only `read Analytics`, since the notebook asks the cubes nothing a member could not.
 *
 * The order inside each is the pages service's: the action, the id's shape, the row (visible to
 * this reader, in this organisation), then the author rule. The tenant predicate is on every
 * statement, from the caller's context, never from a body.
 */

import type { SetVisibilityRequest } from '@rocketflare/kit-contracts/org/groups'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { users } from '@rocketflare/kit-sdk/schema-symbols'
import { and, desc, eq } from 'drizzle-orm'
import {
  ANALYTICS_DASHBOARDS_ENTITY,
  ANALYTICS_SUBJECT,
  type AnalyticsNotebook,
  type AnalyticsNotebookSummary,
  type CreateAnalyticsNotebookRequest,
  DASHBOARD_SUBJECT,
  type UpdateAnalyticsNotebookRequest,
} from '../contracts/index'
import { analyticsNotebooks } from '../schema'
import { ANALYTICS_NOTEBOOK_VISIBILITY, visibleAnalyticsNotebooks } from '../visibility'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Row = typeof analyticsNotebooks.$inferSelect
type Grants = AnalyticsNotebookSummary['groups']

function notebookId(ctx: RequestCtx, rawId: string): string {
  if (!UUID_RE.test(rawId)) ctx.notFound('Not found: id')
  return rawId
}

function summary(row: Row, createdByName: string | null, groups: Grants): AnalyticsNotebookSummary {
  return {
    id: row.id,
    title: row.title,
    createdBy: row.createdByUserId,
    createdByName,
    visibility: row.visibility,
    groups,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** The whole notebook as the API answers it: its author's name and its grants read alongside. */
async function full(ctx: RequestCtx, row: Row): Promise<AnalyticsNotebook> {
  const [author, grants] = await Promise.all([
    row.createdByUserId
      ? ctx.db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, row.createdByUserId))
          .then(r => r[0]?.name ?? null)
      : Promise.resolve(null),
    ctx.visibility.grantsFor(ANALYTICS_NOTEBOOK_VISIBILITY, [row.id]),
  ])
  return { ...summary(row, author, grants.get(row.id) ?? []), config: row.config }
}

/** A notebook THIS reader may see, in this organisation; anything else is 404. */
async function findVisible(ctx: RequestCtx, id: string): Promise<Row> {
  const [row] = await ctx.db
    .select()
    .from(analyticsNotebooks)
    .where(
      and(
        eq(analyticsNotebooks.tenantId, ctx.tenantId),
        eq(analyticsNotebooks.id, id),
        visibleAnalyticsNotebooks(ctx.scope)
      )
    )
    .limit(1)
  if (!row) ctx.notFound('Notebook not found')
  return row
}

/** Its author writes it, and so does anyone who manages dashboards; a reader it is shared with does not. */
function guardWrite(ctx: RequestCtx, row: Row, what: string): void {
  if (row.createdByUserId !== ctx.userId && !ctx.can('manage', DASHBOARD_SUBJECT)) {
    ctx.forbidden(`Only the author or an admin can ${what} this notebook`, 'not_notebook_author')
  }
}

/** `GET /notebooks`: the notebooks this reader may see, most recently changed first. */
export async function listAnalyticsNotebooksAs(
  ctx: RequestCtx
): Promise<{ items: AnalyticsNotebookSummary[] }> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  const rows = await ctx.db
    .select({ row: analyticsNotebooks, name: users.name })
    .from(analyticsNotebooks)
    .leftJoin(users, eq(users.id, analyticsNotebooks.createdByUserId))
    .where(and(eq(analyticsNotebooks.tenantId, ctx.tenantId), visibleAnalyticsNotebooks(ctx.scope)))
    .orderBy(desc(analyticsNotebooks.updatedAt), desc(analyticsNotebooks.id))
  const grants = await ctx.visibility.grantsFor(
    ANALYTICS_NOTEBOOK_VISIBILITY,
    rows.map(r => r.row.id)
  )
  return {
    items: rows.map(r => summary(r.row, r.name ?? null, grants.get(r.row.id) ?? [])),
  }
}

/** `GET /notebooks/:id`. */
export async function getAnalyticsNotebookAs(
  ctx: RequestCtx,
  rawId: string
): Promise<AnalyticsNotebook> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  return full(ctx, await findVisible(ctx, notebookId(ctx, rawId)))
}

/** `POST /notebooks`: an empty notebook, authored by the caller and visible to them alone. */
export async function createAnalyticsNotebookAs(
  ctx: RequestCtx,
  body: CreateAnalyticsNotebookRequest
): Promise<AnalyticsNotebook> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  const [row] = await ctx.db
    .insert(analyticsNotebooks)
    .values({
      tenantId: ctx.tenantId,
      title: body.title,
      config: {},
      visibility: 'groups',
      createdByUserId: ctx.userId,
    })
    .returning()
  if (!row) throw new Error('analytics notebook insert returned no row')
  ctx.nudge(ANALYTICS_DASHBOARDS_ENTITY, row.id)
  return full(ctx, row)
}

/** `PATCH /notebooks/:id`: the author's (or a dashboard manager's) rename or autosave. */
export async function updateAnalyticsNotebookAs(
  ctx: RequestCtx,
  rawId: string,
  patch: UpdateAnalyticsNotebookRequest
): Promise<AnalyticsNotebook> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  const existing = await findVisible(ctx, notebookId(ctx, rawId))
  guardWrite(ctx, existing, 'change')
  const [row] = await ctx.db
    .update(analyticsNotebooks)
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.config !== undefined ? { config: patch.config } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(eq(analyticsNotebooks.tenantId, ctx.tenantId), eq(analyticsNotebooks.id, existing.id))
    )
    .returning()
  if (!row) ctx.notFound('Notebook not found')
  ctx.nudge(ANALYTICS_DASHBOARDS_ENTITY, row.id)
  return full(ctx, row)
}

/**
 * `PUT /notebooks/:id/visibility`: who may read it. The author's (or a dashboard manager's). The
 * kit's `resolve` refuses a group outside this organisation and, for a plain member, a group they
 * are not in (403 `group_not_yours`), so a member shares only with their own groups or everyone.
 */
export async function setAnalyticsNotebookVisibilityAs(
  ctx: RequestCtx,
  rawId: string,
  body: SetVisibilityRequest
): Promise<AnalyticsNotebook> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  const existing = await findVisible(ctx, notebookId(ctx, rawId))
  guardWrite(ctx, existing, 'share')
  const requested = await ctx.visibility.resolve(body)
  await ctx.visibility.set(ANALYTICS_NOTEBOOK_VISIBILITY, existing.id, requested)
  ctx.nudge(ANALYTICS_DASHBOARDS_ENTITY, existing.id)
  const [row] = await ctx.db
    .select()
    .from(analyticsNotebooks)
    .where(
      and(eq(analyticsNotebooks.tenantId, ctx.tenantId), eq(analyticsNotebooks.id, existing.id))
    )
    .limit(1)
  if (!row) ctx.notFound('Notebook not found')
  return full(ctx, row)
}

/** `DELETE /notebooks/:id`. */
export async function deleteAnalyticsNotebookAs(ctx: RequestCtx, rawId: string): Promise<void> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  const existing = await findVisible(ctx, notebookId(ctx, rawId))
  guardWrite(ctx, existing, 'delete')
  await ctx.db
    .delete(analyticsNotebooks)
    .where(
      and(eq(analyticsNotebooks.tenantId, ctx.tenantId), eq(analyticsNotebooks.id, existing.id))
    )
  ctx.nudge(ANALYTICS_DASHBOARDS_ENTITY, existing.id)
}
