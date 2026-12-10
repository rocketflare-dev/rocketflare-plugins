/**
 * The server assembly (`../../../server.ts`): the dashboards router is attached at `/api/analytics`
 * as a loader, so its routes and the dashboards service are not built at Worker startup. A scaffold
 * test, because it reads the scaffold: an app that moves the mount edits this file with it.
 */
import { describe, expect, it } from 'vitest'
import { analyticsPagesRouter } from '../../../api/routes/analytics-pages'
import { analyticsServer } from '../../../server'

describe('the server assembly', () => {
  it('loads the dashboards router on first use', async () => {
    const mount = analyticsServer.mounts?.find(([prefix]) => prefix === '/api/analytics')
    const loader = mount?.[1]
    expect(loader).toBeTypeOf('function')
    expect(await (loader as () => Promise<unknown>)()).toBe(analyticsPagesRouter)
  })
})
