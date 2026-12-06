/**
 * `/cubejs-api` characterised (written green on 3.17.0, BEFORE the handler moved into a service,
 * and unchanged after): what `cube-isolation.test.ts` and `cube-limits.test.ts` do not already pin
 * — the batch refusal's exact envelope, that only a readable over-long `POST …/batch` is refused
 * (any other path, method or unreadable body goes to the library), and the cube answer's shape.
 */
import {
  createTestSession,
  createTestTenantWithUser,
  json,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { describe, expect, it } from 'vitest'
import { CUBE_BATCH_MAX } from '../../src/services/cube-limits'

const db = setupTestDatabase()
const ORIGIN = { Origin: 'http://localhost:3001' }
const QUERY = { measures: ['ActivityEvents.count'] }

async function reader() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  return { ...sessionCookieHeader(await createTestSession(db, user.id, tenant.id)), ...ORIGIN }
}

const post = (path: string, headers: Record<string, string>, body: unknown) =>
  request(path, { method: 'POST', headers }, { json: body })

describe('/cubejs-api', () => {
  it('refuses an over-long batch with the plugin’s own envelope', async () => {
    const res = await post('/cubejs-api/v1/batch', await reader(), {
      queries: Array.from({ length: CUBE_BATCH_MAX + 1 }, () => QUERY),
    })
    expect(res.status).toBe(400)
    expect(await json(res)).toEqual({
      error: `A batch may hold at most ${CUBE_BATCH_MAX} queries`,
      statusCode: 400,
      code: 'cube_batch_too_large',
    })
  })

  it('counts only a POST to …/batch: the same body to /load is the library’s to answer', async () => {
    const res = await post('/cubejs-api/v1/load', await reader(), {
      queries: Array.from({ length: CUBE_BATCH_MAX + 1 }, () => QUERY),
    })
    expect(res.status).not.toBe(200)
    expect(await res.text()).not.toContain('cube_batch_too_large')
  })

  it('accepts a trailing slash on /batch as the same path', async () => {
    const res = await post('/cubejs-api/v1/batch/', await reader(), {
      queries: Array.from({ length: CUBE_BATCH_MAX + 1 }, () => QUERY),
    })
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ code: 'cube_batch_too_large' })
  })

  it('leaves an unreadable batch body to the library', async () => {
    const res = await request('/cubejs-api/v1/batch', {
      method: 'POST',
      headers: { ...(await reader()), 'Content-Type': 'application/json' },
      body: '{not json',
    })
    expect(await res.text()).not.toContain('cube_batch_too_large')
  })

  it('answers a load for a reader with the library’s shape', async () => {
    const res = await post('/cubejs-api/v1/load', await reader(), { query: QUERY })
    expect(res.status).toBe(200)
    const body = await json<Record<string, unknown>>(res)
    expect(body).toHaveProperty('results')
    expect(body).toHaveProperty('queryType')
  })
})
