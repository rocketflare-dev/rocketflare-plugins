/** The status service asserts its own action, so an app that rewrites the route cannot drop it. */
import { ForbiddenError } from '@rocketflare/kit-sdk/errors'
import { makeRequestCtx } from '@rocketflare/kit-testkit/unit'
import { expect, it } from 'vitest'
import { issueReportsStatusAs } from '../../src/public'
import { db, organisation, reportsEnv } from './issue-reports-fixtures'

it('is refused to somebody who may not start a conversation', async () => {
  const { tenantId } = await organisation()
  const as = (role: 'member' | null) =>
    issueReportsStatusAs(makeRequestCtx({ db: db(), env: reportsEnv(), tenantId, role }))
  await expect(as(null)).rejects.toBeInstanceOf(ForbiddenError)
  expect((await as('member')).configured).toBe(true)
})
