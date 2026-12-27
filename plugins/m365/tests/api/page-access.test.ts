/**
 * What the pages and the CLI read of the directory sync, as each role and from another organisation.
 * These run on the database's own handle, which row-level security does not narrow, so each proves the
 * query's own filter; the scaffold's route tests run the same reads with the policies on.
 */
import { setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import { makeCronCtx, makeRequestCtx } from '@rocketflare/kit-testkit/unit'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  listCalendarEventsAs,
  listConnectionsAs,
  listDirectoryUsersAs,
  syncConnectionAs,
} from '../../src/public'
import { m365CalendarEvents, m365DirectoryUsers } from '../../src/schema'
import { enqueueDueSyncs } from '../../src/sync/scheduled'
import {
  connectDirectory,
  connectMicrosoft,
  organisation,
  type Person,
  person,
  testEnv,
} from '../microsoft-fixture'

const db = setupTestDatabase()
const ROLES = ['owner', 'admin', 'support', 'member'] as const
type Who = Record<(typeof ROLES)[number], Person> & { connectionId: string }
let here: Who
let there: Who

/** An organisation with one person of each role, its directory connected and one event for each. */
async function seed(name: string): Promise<Who> {
  const tenantId = await organisation(db)
  const roles = Object.fromEntries(
    await Promise.all(ROLES.map(async role => [role, await person(db, tenantId, role)] as const))
  ) as Record<(typeof ROLES)[number], Person>
  const { connection } = await connectDirectory(db, roles.admin, 'directory-token')
  const at = { tenantId, integrationConnectionId: connection.id }
  await db
    .insert(m365DirectoryUsers)
    .values({ ...at, externalId: 'u-1', email: `${name}@contoso.test`, displayName: name })
  await db.insert(m365CalendarEvents).values(
    ROLES.map(role => ({
      ...at,
      subject: role,
      externalId: `e-${role}`,
      ownerUserId: roles[role].id,
      title: `${name} ${role}`,
      startsAt: new Date('2027-07-05T10:00:00Z'),
      endsAt: new Date('2027-07-05T11:00:00Z'),
    }))
  )
  return { ...roles, connectionId: connection.id }
}

beforeAll(async () => {
  here = await seed('here')
  there = await seed('there')
})

const as = (who: Person) =>
  makeRequestCtx({
    db,
    env: testEnv(),
    tenantId: who.tenantId,
    userId: who.id,
    role: who.role as never,
  })
const status = async (run: () => Promise<unknown>) => {
  try {
    await run()
    return 200
  } catch (error) {
    return (error as { statusCode?: number }).statusCode
  }
}
const page = (connectionId: string) => ({ connectionId, page: 1, pageSize: 25 })
const window = { from: new Date('2027-07-05T00:00:00Z'), to: new Date('2027-07-06T00:00:00Z') }
const titles = async (who: Person, more: object = {}) =>
  (await listCalendarEventsAs(as(who), { ...window, scope: 'mine', ...more } as never)).items
    .map(e => e.title)
    .sort()

describe('which role reads what', () => {
  it.each([
    ['owner', 200, 200, 200],
    ['admin', 200, 200, 200],
    ['support', 200, 403, 403],
    ['member', 403, 403, 403],
  ] as const)('%s', async (role, connections, directory, sync) => {
    // Its own organisation: a sync removes the events of a mailbox that belongs to nobody here.
    const org = await seed('roles')
    const who = org[role]
    expect(await status(() => listConnectionsAs(as(who)))).toBe(connections)
    expect(await status(async () => listDirectoryUsersAs(as(who), page(org.connectionId)))).toBe(
      directory
    )
    expect(await status(() => syncConnectionAs(as(who), org.connectionId, {}))).toBe(sync)
  })

  it('a calendar is its owner’s: only an owner or an admin may read somebody else’s', async () => {
    for (const role of ROLES) expect(await titles(here[role]), role).toEqual([`here ${role}`])
    const everyone = ROLES.map(role => `here ${role}`).sort()
    for (const role of ['owner', 'admin'] as const) {
      expect(await titles(here[role], { scope: 'all' })).toEqual(everyone)
      expect(await titles(here[role], { userId: here.member.id })).toEqual(['here member'])
    }
    for (const role of ['support', 'member'] as const) {
      expect(await titles(here[role], { scope: 'all' })).toEqual([`here ${role}`])
      expect(await titles(here[role], { userId: here.owner.id })).toEqual([`here ${role}`])
    }
  })
})

describe('another organisation', () => {
  it('sees its own connection, directory and events, and none of these', async () => {
    const mine = await listConnectionsAs(as(there.admin))
    expect(mine.items.map(c => c.id)).toEqual([there.connectionId])
    expect(mine.items[0]?.counts).toMatchObject({ users: 1, events: 4 })
    const directory = (id: string) => listDirectoryUsersAs(as(there.admin), page(id))
    expect((await directory(there.connectionId)).items.map(u => u.displayName)).toEqual(['there'])
    expect((await directory(here.connectionId)).items).toEqual([])
    expect(await titles(there.admin, { scope: 'all' })).toEqual(
      ROLES.map(role => `there ${role}`).sort()
    )
    expect(await titles(there.admin, { userId: here.member.id })).toEqual([])
    expect(await status(() => syncConnectionAs(as(there.admin), here.connectionId, {}))).toBe(404)
  })

  it('a person’s own Microsoft account is never synced, listed or counted as the directory', async () => {
    const tenantId = await organisation(db)
    const admin = await person(db, tenantId, 'admin')
    const own = await connectMicrosoft(db, admin, 'own-token')
    expect((await listConnectionsAs(as(admin))).items).toEqual([])
    expect(await status(() => syncConnectionAs(as(admin), own, {}))).toBe(404)
    const queued = await enqueueDueSyncs({
      ...makeCronCtx({ db, env: testEnv() }),
      tenantId,
      enqueueMany: async () => {
        throw new Error('nothing is due')
      },
    } as unknown as Parameters<typeof enqueueDueSyncs>[0])
    expect(queued).toBe(0)
  })
})
