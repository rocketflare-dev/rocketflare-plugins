/**
 * Who is offered which of the integration's tools, and what they answer, through the kit's own
 * surfaces: the list an agent run is built with, and the real `/mcp`. The books are copied by the
 * sync, so every "no figures" below is asserted beside a caller who does get them.
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { kitDefaultRoleMatrix, withRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { callMcpTool, setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import {
  buildAgentTools,
  makeAgentToolContext,
  makeJobCtx,
  makeRequestCtx,
  makeToolCtx,
} from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { freeagentClientFor } from '../../src/public'
import { freeagentBankTransactions, freeagentContacts } from '../../src/schema'
import {
  freeagentStatusAs,
  listInvoices,
  listInvoicesAs,
  listTransactions,
  listTransactionsAs,
} from '../../src/services/requests'
import { loadStatus } from '../../src/services/status'
import { syncTenant } from '../../src/services/sync'
import { freeagentAgentTools, FREEAGENT_TOOL_NAMES as NAMES } from '../../src/tools/freeagent-tools'
import {
  API,
  booksRoutes,
  connect,
  FREEAGENT_TEST_VARS,
  freeagentAnswers,
  freeagentEnv,
  person,
  TX1,
  tenantWithOwner,
} from './freeagent-fixtures'

const db = setupTestDatabase()
afterEach(() => void vi.unstubAllGlobals())

/** A role the app adds that is given nothing of a plugin's own: this plugin's `read` included. */
const ROLES = buildRoleContracts({
  noBooks: { label: 'No books', rank: 5, like: 'member', unitGrantsAs: null },
} as never)
withRoleMatrix(() => {
  const kit = kitDefaultRoleMatrix()
  const noBooks = { ...kit.roles.member, unitGrantsAs: null }
  return { ...kit, contracts: ROLES, roles: { ...kit.roles, noBooks } } as never
})

const READ = [
  NAMES.company,
  NAMES.searchTransactions,
  NAMES.listCategories,
  NAMES.listInvoices,
  NAMES.listBills,
].sort()
const WRITE = [NAMES.explainTransaction, NAMES.createBill].sort()

let a: Awaited<ReturnType<typeof tenantWithOwner>>
let b: Awaited<ReturnType<typeof tenantWithOwner>>
let memberId: string
let noBooksId: string

beforeAll(async () => {
  a = await tenantWithOwner()
  b = await tenantWithOwner()
  memberId = (await person(a.tenantId, 'member')).userId
  noBooksId = (await person(a.tenantId, 'noBooks')).userId
  await connect(a.tenantId, a.userId)
  freeagentAnswers(booksRoutes({ pass: 1 }))
  const synced = await syncTenant(makeJobCtx({ db, env: freeagentEnv() }), a.tenantId, {
    listeners: [],
  })
  vi.unstubAllGlobals()
  expect(synced.status).toBe('synced')
})

/** What an agent run for this person is offered, by name, with the ones that ask first. */
async function offered(tenantId: string, userId: string | null, role?: string) {
  const tools = await buildAgentTools(
    makeAgentToolContext({
      db,
      env: freeagentEnv(),
      tenantId,
      userId,
      ...(role ? { role: role as never, asPerson: true } : {}),
    })
  )
  const ours = tools.filter(t => t.name.startsWith('freeagent_'))
  return {
    names: ours.map(t => t.name).sort(),
    asking: ours
      .filter(t => t.requiresApproval)
      .map(t => t.name)
      .sort(),
  }
}

const overMcp = (tool: string, as: string, tenant = a.tenantId, args = {}) =>
  callMcpTool(db as never, tool, {
    as,
    tenant,
    args,
    env: mcpTestEnv({ ...FREEAGENT_TEST_VARS } as never),
  })

describe('who is offered the tools', () => {
  it('an admin is offered all seven, and only the two that write ask first', async () => {
    expect(await offered(a.tenantId, a.userId, 'owner')).toEqual({
      names: [...READ, ...WRITE].sort(),
      asking: WRITE,
    })
  })

  it('a member who may read the books is offered the five that read', async () => {
    expect(await offered(a.tenantId, memberId, 'member')).toEqual({ names: READ, asking: [] })
  })

  it('a member without `read FreeAgent` is offered none, and gets no figures', async () => {
    expect((await offered(a.tenantId, noBooksId, 'noBooks')).names).toEqual([])
    for (const tool of READ) {
      expect((await overMcp(tool, noBooksId)).listed, tool).toBe(false)
    }
    const seen = await overMcp(NAMES.searchTransactions, memberId)
    expect(seen.text).toContain(TX1)
  })

  it('nor from what the page and the CLI read', async () => {
    const as = (userId: string, role: string) =>
      makeRequestCtx({
        db,
        env: freeagentEnv(),
        tenantId: a.tenantId,
        userId,
        role: role as never,
      })
    const page = { page: 1, pageSize: 25 } as never
    const reads = [
      (ctx: RequestCtx) => freeagentStatusAs(ctx),
      (ctx: RequestCtx) => listTransactionsAs(ctx, page),
      (ctx: RequestCtx) => listInvoicesAs(ctx, page),
    ]
    for (const read of reads) {
      await expect(read(as(memberId, 'member'))).resolves.toBeTruthy()
      await expect((async () => read(as(noBooksId, 'noBooks')))()).rejects.toMatchObject({
        statusCode: 403,
      })
    }
  })

  it('a run nobody asked for reads, and never writes', async () => {
    expect((await offered(a.tenantId, null)).names).toEqual(READ)
  })

  it('a run whose person has lost their access is offered none', async () => {
    const gone = { db, env: freeagentEnv(), tenantId: a.tenantId, userId: crypto.randomUUID() }
    expect((await offered(gone.tenantId, gone.userId)).names).toEqual([])
    // The kit refuses them first; the plugin's own list does not mistake them for nobody either.
    expect(freeagentAgentTools(makeToolCtx(gone))).toEqual([])
  })

  it('a tool that asks first is not offered to a connected AI client at all', async () => {
    for (const tool of WRITE) expect((await overMcp(tool, a.userId)).listed, tool).toBe(false)
  })
})

describe('another organisation', () => {
  it('gets none of these books from any tool, even once it has connected itself', async () => {
    const before = await overMcp(NAMES.searchTransactions, b.userId, b.tenantId)
    expect(before.listed).toBe(false)
    await connect(b.tenantId, b.userId)
    for (const tool of READ) {
      const mine = await overMcp(tool, a.userId)
      const theirs = await overMcp(tool, b.userId, b.tenantId)
      expect(theirs.isError, tool).toBe(false)
      expect(mine.text, tool).not.toEqual(theirs.text)
      expect(theirs.text, tool).not.toMatch(/GuideMode|\/v2\/|Acme/)
    }
  })

  /**
   * On the database's own handle, which row-level security does not narrow, so what is proved here
   * is each query's own filter. Over `/mcp` and the routes the policy would hide a missing one.
   */
  it('is kept out by every read’s own filter, not by row-level security alone', async () => {
    const other = await tenantWithOwner()
    const forTenant = (tenantId: string, userId: string) =>
      freeagentAgentTools(
        makeToolCtx({ db, env: freeagentEnv(), tenantId, userId, role: 'member' as never })
      )
    const answers = async (who: { tenantId: string; userId: string }) =>
      Promise.all(
        forTenant(who.tenantId, who.userId).map(
          async t => [t.name, String(await t.handler?.({} as never))] as const
        )
      )
    const mine = Object.fromEntries(await answers(a))
    for (const [name, text] of await answers(other)) {
      expect(mine[name], name).toMatch(/GuideMode|\/v2\//)
      expect(text, name).not.toMatch(/GuideMode|\/v2\//)
    }
    const status = await loadStatus(
      db,
      makeJobCtx({ db, env: freeagentEnv() }).config,
      other.tenantId
    )
    expect(status).toMatchObject({
      status: null,
      companyName: null,
      counts: { bankAccounts: 0, transactions: 0, unexplained: 0, invoices: 0, bills: 0 },
    })
    const page = { page: 1, pageSize: 25 }
    expect((await listTransactions(db, a.tenantId, page as never)).total).toBeGreaterThan(0)
    expect((await listInvoices(db, a.tenantId, page as never)).total).toBeGreaterThan(0)
    expect(await listTransactions(db, other.tenantId, page as never)).toEqual({
      items: [],
      total: 0,
    })
    expect(await listInvoices(db, other.tenantId, page as never)).toEqual({ items: [], total: 0 })
  })

  it('cannot borrow a connection: a context of one organisation refuses another’s', async () => {
    // Connected itself, so a slip would hand it a working client and not merely nothing.
    const other = await tenantWithOwner()
    await connect(other.tenantId, other.userId)
    const outsider = makeToolCtx({ db, env: freeagentEnv(), tenantId: other.tenantId })
    await expect(freeagentClientFor(outsider, a.tenantId)).rejects.toMatchObject({
      code: 'not_connected',
    })
    const own = makeToolCtx({ db, env: freeagentEnv(), tenantId: a.tenantId })
    expect((await freeagentClientFor(own, a.tenantId)).environment).toBe('sandbox')
  })
})

describe('what a person is shown before a write', () => {
  const card = async (name: string, input: object, tenantId = a.tenantId) => {
    const tools = await buildAgentTools(
      makeAgentToolContext({
        db,
        env: freeagentEnv(),
        tenantId,
        userId: tenantId === a.tenantId ? a.userId : b.userId,
        role: 'owner',
        asPerson: true,
      })
    )
    const tool = tools.find(t => t.name === name)
    if (typeof tool?.approvalCard !== 'function') throw new Error(`${name} has no card`)
    return tool.approvalCard(input as never)
  }
  const explain = {
    bankTransactionUrl: TX1,
    categoryUrl: `${API}/v2/categories/285`,
    datedOn: '2026-09-01',
    description: 'Train',
    grossValue: '-12.50',
  }

  it('names the transaction and the category, not their addresses', async () => {
    const [tx] = await db
      .select()
      .from(freeagentBankTransactions)
      .where(
        and(
          eq(freeagentBankTransactions.tenantId, a.tenantId),
          eq(freeagentBankTransactions.url, TX1)
        )
      )
    const shown = JSON.stringify(await card(NAMES.explainTransaction, explain))
    expect(shown).toContain(tx?.amount)
    expect(shown).toContain(tx?.description)
    expect(shown).not.toContain('/v2/')
  })

  it('is refused for a transaction or a supplier that is not in this organisation’s books', async () => {
    await expect(card(NAMES.explainTransaction, explain, b.tenantId)).rejects.toMatchObject({
      statusCode: 400,
    })
    const [contact] = await db
      .select()
      .from(freeagentContacts)
      .where(eq(freeagentContacts.tenantId, a.tenantId))
    const bill = {
      contactUrl: contact?.url,
      reference: 'B-1',
      datedOn: '2026-09-01',
      dueOn: '2026-09-30',
      items: [{ categoryUrl: explain.categoryUrl, description: 'Paper', totalValue: '9.99' }],
    }
    expect(JSON.stringify(await card(NAMES.createBill, bill))).toContain(contact?.displayName)
    await expect(card(NAMES.createBill, bill, b.tenantId)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('supplier'),
    })
  })
})
