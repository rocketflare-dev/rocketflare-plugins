/**
 * The engine half of `routes/analytics-pages.test.ts` (split out when the routes became scaffold):
 * a new organisation gets its template pages from the plugin's `onTenantCreated` hook, through the
 * KIT's own route, with no request to this plugin's mount.
 */

import {
  createTestSession,
  createTestUser,
  json,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { analyticsPages } from '../../src/schema'

const db = setupTestDatabase()
const ORIGIN = { Origin: 'http://localhost:3001' }

describe('tenant creation seeds dashboards', () => {
  it('POST /api/tenants → the new organisation already has its template pages', async () => {
    const user = await createTestUser(db)
    const cookie = { ...sessionCookieHeader(await createTestSession(db, user.id, null)), ...ORIGIN }
    const res = await request(
      '/api/tenants',
      { method: 'POST', headers: cookie },
      { json: { name: `Dash Org ${Date.now()}` } }
    )
    expect(res.status).toBe(201)
    const { id } = await json<{ id: string }>(res)
    const rows = await db.select().from(analyticsPages).where(eq(analyticsPages.tenantId, id))
    // A plugin that contributes templates seeds them too: assert this plugin's own entry only.
    expect(rows.map(r => r.templateKey)).toContain('tenant-overview')
    expect(rows.every(r => r.createdByUserId === null)).toBe(true)
  })
})
