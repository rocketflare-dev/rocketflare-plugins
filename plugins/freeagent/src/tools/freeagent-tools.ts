/**
 * The integration's tools (`../integration.ts`), over the organisation's FreeAgent books.
 *
 * Five read tools answer from the MIRROR (no FreeAgent call, no rate limit spent): company and
 * sync status, transaction search, categories, invoices and bills. They are offered to whoever holds
 * `read FreeAgent`, and to a run nobody asked for (a schedule, an event), which works for the
 * organisation as the kit has it do with the organisation's account. Two write tools call FreeAgent,
 * are offered only to a person who holds `manage FreeAgent`, and start on Needs approval. Both are the
 * grants the page and its routes ask for.
 *
 * The list is built without asking whether FreeAgent is connected: Settings shows an admin the tools
 * before anyone has connected, and the kit answers `not_connected`, with a Connect card, for a call.
 *
 * Tools are bound to the RUN's tenant (`ctx.tenantId`); no input names a tenant.
 */

import type { Tool, ToolApprovalCard, ToolCtx } from '@rocketflare/kit-sdk/ai'
import { defineTool, isolateName } from '@rocketflare/kit-sdk/ai'
import { BadRequestError } from '@rocketflare/kit-sdk/errors'
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, type SQL, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  FREEAGENT_SUBJECT,
  freeagentCreateBillInputSchema,
  freeagentExplainInputSchema,
} from '../contracts/index'
import {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentBills,
  freeagentCategories,
  freeagentContacts,
  freeagentInvoices,
} from '../schema'
import { isFreeAgentError } from '../services/errors'
import { isOverdue } from '../services/mapping'
import { overdueSql } from '../services/overdue'
import { loadStatus } from '../services/status'
import { createBill, explainTransaction } from '../services/writes'

export const FREEAGENT_TOOL_NAMES = {
  company: 'freeagent_company',
  searchTransactions: 'freeagent_search_transactions',
  listCategories: 'freeagent_list_categories',
  listInvoices: 'freeagent_list_invoices',
  listBills: 'freeagent_list_bills',
  explainTransaction: 'freeagent_explain_transaction',
  createBill: 'freeagent_create_bill',
} as const

const DEFAULT_LIMIT = 25
const MAX_LIMIT = 200

const limitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_LIMIT)
  .optional()
  .describe(`How many to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT})`)
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
const amountSchema = z.string().regex(/^-?\d+(\.\d+)?$/, 'A decimal such as 12.50')

function escapeLike(text: string): string {
  return `%${text.replace(/[%_\\]/g, m => `\\${m}`)}%`
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/** A FreeAgent failure as something the model can act on, never a stack. */
function toolError(err: unknown): string {
  if (isFreeAgentError(err)) {
    return JSON.stringify({
      error: err.code,
      message: err.message,
      ...(err.code === 'needs_reconnect' && {
        hint: 'Tell the user an admin must reconnect FreeAgent in Settings → Integrations.',
      }),
      ...(err.code === 'rate_limited' && {
        hint: `FreeAgent is rate limiting; retry in about ${err.retryAfterSeconds ?? 60} seconds.`,
      }),
      ...(err.code === 'validation' && {
        hint: 'FreeAgent rejected the input. Check the URLs come from the freeagent_* tools and the amount is signed like the transaction.',
      }),
    })
  }
  throw err
}

export function companyTool(ctx: ToolCtx): Tool<Record<string, never>> {
  return defineTool({
    name: FREEAGENT_TOOL_NAMES.company,
    mcp: { title: 'Check the FreeAgent connection' },
    label: 'Checking the FreeAgent connection',
    description:
      "The organisation's FreeAgent connection: company name, currency, environment, when the books " +
      'were last synced, and how many accounts, transactions (and unexplained ones), invoices and bills are mirrored.',
    schema: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
    // Reads the mirror in this database; returns the company name and the last sync error.
    egress: false,
    readsContent: true,
    async handler() {
      const s = await loadStatus(ctx.db, ctx.config, ctx.tenantId)
      return JSON.stringify({
        company: s.companyName,
        currency: s.companyCurrency,
        environment: s.connectionEnvironment,
        status: s.status,
        lastSyncAt: s.lastSyncAt?.toISOString() ?? null,
        lastError: s.lastError,
        counts: s.counts,
        note: 'Figures come from a mirror synced every hour; recent changes in FreeAgent may not show yet.',
      })
    },
  })
}

export const searchTransactionsInputSchema = z.object({
  from: dateSchema.optional().describe('Earliest date, inclusive'),
  to: dateSchema.optional().describe('Latest date, inclusive'),
  amount: amountSchema
    .optional()
    .describe('Exact amount, signed (money out is negative, e.g. -12.50)'),
  minAmount: amountSchema.optional().describe('Smallest signed amount, inclusive'),
  maxAmount: amountSchema.optional().describe('Largest signed amount, inclusive'),
  text: z.string().trim().max(200).optional().describe('Match against the bank description'),
  unexplainedOnly: z.boolean().optional().describe('Only transactions not yet fully explained'),
  limit: limitSchema,
})
export type SearchTransactionsInput = z.infer<typeof searchTransactionsInputSchema>

export function searchTransactionsTool(ctx: ToolCtx): Tool<SearchTransactionsInput> {
  return defineTool({
    name: FREEAGENT_TOOL_NAMES.searchTransactions,
    mcp: { title: 'Search bank transactions' },
    label: 'Searching FreeAgent transactions',
    description:
      'Search bank transactions in FreeAgent by date range, signed amount (money out is negative), ' +
      'description text, or unexplained only. Answers each transaction URL (use it with ' +
      'freeagent_explain_transaction), date, amount, unexplained amount and bank account.',
    schema: searchTransactionsInputSchema,
    // Reads the mirror; returns bank descriptions.
    egress: false,
    readsContent: true,
    async handler(input) {
      const t = freeagentBankTransactions
      const filters: SQL[] = [eq(t.tenantId, ctx.tenantId)]
      if (input.from) filters.push(gte(t.datedOn, input.from))
      if (input.to) filters.push(lte(t.datedOn, input.to))
      if (input.amount) filters.push(eq(t.amount, input.amount))
      if (input.minAmount) filters.push(gte(t.amount, input.minAmount))
      if (input.maxAmount) filters.push(lte(t.amount, input.maxAmount))
      if (input.unexplainedOnly) filters.push(eq(t.isUnexplained, true))
      if (input.text) {
        const match = or(
          ilike(t.description, escapeLike(input.text)),
          ilike(t.fullDescription, escapeLike(input.text))
        )
        if (match) filters.push(match)
      }
      const rows = await ctx.db
        .select({ tx: t, account: freeagentBankAccounts.name })
        .from(t)
        .leftJoin(
          freeagentBankAccounts,
          and(
            eq(freeagentBankAccounts.tenantId, t.tenantId),
            eq(freeagentBankAccounts.url, t.bankAccountUrl)
          )
        )
        .where(and(...filters))
        .orderBy(desc(t.datedOn), asc(t.url))
        .limit(input.limit ?? DEFAULT_LIMIT)
      if (rows.length === 0) {
        return JSON.stringify({
          transactions: [],
          hint: 'No mirrored transaction matches. Widen the date range or drop a filter; the mirror holds about the last 400 days.',
        })
      }
      return JSON.stringify({
        transactions: rows.map(({ tx, account }) => ({
          url: tx.url,
          datedOn: tx.datedOn,
          amount: tx.amount,
          unexplainedAmount: tx.unexplainedAmount,
          unexplained: tx.isUnexplained,
          description: tx.description,
          bankAccount: account,
          bankAccountUrl: tx.bankAccountUrl,
        })),
      })
    },
  })
}

export const listCategoriesInputSchema = z.object({
  search: z.string().trim().max(100).optional().describe('Match description or nominal code'),
  kind: z
    .enum(['admin_expenses', 'cost_of_sales', 'income', 'general'])
    .optional()
    .describe('Which group of categories'),
})
export type ListCategoriesInput = z.infer<typeof listCategoriesInputSchema>

export function listCategoriesTool(ctx: ToolCtx): Tool<ListCategoriesInput> {
  return defineTool({
    name: FREEAGENT_TOOL_NAMES.listCategories,
    mcp: { title: 'List accounting categories' },
    label: 'Looking up FreeAgent categories',
    description:
      'List FreeAgent accounting categories (nominal codes): URL, description, code, group and ' +
      'automatic VAT rate. Use a category URL with freeagent_explain_transaction or freeagent_create_bill.',
    schema: listCategoriesInputSchema,
    // Reads the mirror; returns category descriptions.
    egress: false,
    readsContent: true,
    async handler(input) {
      const c = freeagentCategories
      const filters: SQL[] = [eq(c.tenantId, ctx.tenantId)]
      if (input.kind) filters.push(eq(c.kind, input.kind))
      if (input.search) {
        const match = or(
          ilike(c.description, escapeLike(input.search)),
          ilike(c.nominalCode, escapeLike(input.search))
        )
        if (match) filters.push(match)
      }
      const rows = await ctx.db
        .select()
        .from(c)
        .where(and(...filters))
        .orderBy(asc(c.nominalCode))
        .limit(300)
      return JSON.stringify({
        categories: rows.map(r => ({
          url: r.url,
          description: r.description,
          nominalCode: r.nominalCode,
          kind: r.kind,
          group: r.groupDescription,
          autoSalesTaxRate: r.autoSalesTaxRate,
        })),
        ...(rows.length === 0 && { hint: 'No category matches; try a shorter search or none.' }),
      })
    },
  })
}

export const listDocumentsInputSchema = z.object({
  overdueOnly: z.boolean().optional().describe('Only those still owed and past their due date'),
  status: z
    .string()
    .trim()
    .max(40)
    .optional()
    .describe('FreeAgent status, e.g. Open, Overdue, Paid, Draft'),
  limit: limitSchema,
})
export type ListDocumentsInput = z.infer<typeof listDocumentsInputSchema>

function documentsTool(ctx: ToolCtx, kind: 'invoices' | 'bills'): Tool<ListDocumentsInput> {
  const table = kind === 'invoices' ? freeagentInvoices : freeagentBills
  const t = table as typeof freeagentInvoices
  return defineTool({
    name: kind === 'invoices' ? FREEAGENT_TOOL_NAMES.listInvoices : FREEAGENT_TOOL_NAMES.listBills,
    mcp: { title: kind === 'invoices' ? 'List sales invoices' : 'List supplier bills' },
    label: kind === 'invoices' ? 'Looking up FreeAgent invoices' : 'Looking up FreeAgent bills',
    description:
      kind === 'invoices'
        ? 'List sales invoices from FreeAgent, newest first: reference, client, dates, total, paid, still due, and whether overdue.'
        : 'List supplier bills from FreeAgent, newest first: reference, supplier, dates, total, paid, still due, and whether overdue.',
    schema: listDocumentsInputSchema,
    // Reads the mirror; returns references and contact names.
    egress: false,
    readsContent: true,
    async handler(input) {
      const filters: SQL[] = [eq(t.tenantId, ctx.tenantId)]
      if (input.overdueOnly) filters.push(overdueSql(table))
      if (input.status) filters.push(sql`lower(${t.status}) = lower(${input.status})`)
      const rows = await ctx.db
        .select({ doc: t, contact: freeagentContacts.displayName })
        .from(t)
        .leftJoin(
          freeagentContacts,
          and(eq(freeagentContacts.tenantId, t.tenantId), eq(freeagentContacts.url, t.contactUrl))
        )
        .where(and(...filters))
        .orderBy(desc(t.datedOn), asc(t.url))
        .limit(input.limit ?? DEFAULT_LIMIT)
      const day = today()
      return JSON.stringify({
        [kind]: rows.map(({ doc, contact }) => ({
          url: doc.url,
          reference: doc.reference,
          contact,
          contactUrl: doc.contactUrl,
          status: doc.status,
          datedOn: doc.datedOn,
          dueOn: doc.dueOn,
          currency: doc.currency,
          total: doc.totalValue,
          paid: doc.paidValue,
          due: doc.dueValue,
          overdue: isOverdue(doc, day),
        })),
        ...(rows.length === 0 && { hint: `No ${kind} match. Say so rather than inventing any.` }),
      })
    },
  })
}

export const listInvoicesTool = (ctx: ToolCtx) => documentsTool(ctx, 'invoices')
export const listBillsTool = (ctx: ToolCtx) => documentsTool(ctx, 'bills')

/** The names behind the FreeAgent URLs a card is about, from the mirror. */
async function categoryNames(ctx: ToolCtx, urls: readonly string[]): Promise<Map<string, string>> {
  const c = freeagentCategories
  const rows = await ctx.db
    .select({ url: c.url, description: c.description, code: c.nominalCode })
    .from(c)
    .where(and(eq(c.tenantId, ctx.tenantId), inArray(c.url, [...urls])))
  return new Map(rows.map(r => [r.url, r.code ? `${r.description} (${r.code})` : r.description]))
}

/** The model named something the copy of the books does not hold: a person cannot judge a bare URL. */
const unknown = (what: string, tool: string) =>
  new BadRequestError(`That ${what} is not in the books here. Take its URL from ${tool}.`)

const taxRow = (rate: string | undefined) => ({
  label: 'VAT',
  value: rate === undefined ? "The category's own rate" : `${rate}%`,
})

async function explainCard(
  ctx: ToolCtx,
  input: ExplainTransactionToolInput
): Promise<ToolApprovalCard> {
  const t = freeagentBankTransactions
  const [[transaction], categories] = await Promise.all([
    ctx.db
      .select({
        datedOn: t.datedOn,
        amount: t.amount,
        unexplained: t.unexplainedAmount,
        description: t.description,
      })
      .from(t)
      .where(and(eq(t.tenantId, ctx.tenantId), eq(t.url, input.bankTransactionUrl))),
    categoryNames(ctx, [input.categoryUrl]),
  ])
  if (!transaction) throw unknown('transaction', FREEAGENT_TOOL_NAMES.searchTransactions)
  const category = categories.get(input.categoryUrl)
  if (!category) throw unknown('category', FREEAGENT_TOOL_NAMES.listCategories)
  return {
    title: 'Explain this bank transaction in FreeAgent?',
    rows: [
      {
        label: 'Transaction',
        value: `${transaction.datedOn}: ${isolateName(transaction.description ?? 'no description')}`,
      },
      { label: 'Amount', value: transaction.amount },
      { label: 'Not yet explained', value: transaction.unexplained },
      { label: 'Explain', value: input.grossValue },
      { label: 'Category', value: category },
      { label: 'Description', value: input.description },
      { label: 'Date', value: input.datedOn },
      taxRow(input.salesTaxRate),
      ...(input.receiptReference
        ? [{ label: 'Receipt reference', value: input.receiptReference }]
        : []),
    ],
    undo: 'Delete the explanation in FreeAgent.',
    confirmLabel: 'Explain',
  }
}

async function billCard(ctx: ToolCtx, input: CreateBillToolInput): Promise<ToolApprovalCard> {
  const c = freeagentContacts
  const [[contact], categories] = await Promise.all([
    ctx.db
      .select({ name: c.displayName })
      .from(c)
      .where(and(eq(c.tenantId, ctx.tenantId), eq(c.url, input.contactUrl))),
    categoryNames(
      ctx,
      input.items.map(i => i.categoryUrl)
    ),
  ])
  if (!contact) throw unknown('supplier', FREEAGENT_TOOL_NAMES.listBills)
  return {
    title: 'Create this bill in FreeAgent?',
    rows: [
      { label: 'Supplier', value: contact.name },
      { label: 'Reference', value: input.reference },
      { label: 'Date', value: input.datedOn },
      { label: 'Due', value: input.dueOn },
      {
        label: 'Items, each with its category and its total including VAT',
        // An amount has a line of its own: a name written right to left turns round what follows it.
        value: input.items.flatMap((item, i) => {
          const category = categories.get(item.categoryUrl)
          if (!category) throw unknown('category', FREEAGENT_TOOL_NAMES.listCategories)
          return [`${i + 1}. ${isolateName(item.description)}`, category, item.totalValue]
        }),
      },
    ],
    undo: 'Delete the bill in FreeAgent.',
    confirmLabel: 'Create bill',
  }
}

export type ExplainTransactionToolInput = z.infer<typeof freeagentExplainInputSchema>

export function explainTransactionTool(ctx: ToolCtx): Tool<ExplainTransactionToolInput> {
  return defineTool({
    name: FREEAGENT_TOOL_NAMES.explainTransaction,
    mcp: { title: 'Explain a bank transaction' },
    label: 'Preparing a transaction explanation',
    description:
      'Explain a bank transaction in FreeAgent (WRITES to the books; a person approves first): the ' +
      'transaction URL from freeagent_search_transactions, a category URL from freeagent_list_categories, ' +
      'the gross value signed like the transaction (money out negative), the date, a description, and optionally the VAT rate.',
    schema: freeagentExplainInputSchema,
    // Sends the explanation to the FreeAgent API: a web request out of the app.
    egress: true,
    readsContent: true,
    sideEffects: true,
    requiresApproval: true,
    approvalMessage: 'Explain this bank transaction in FreeAgent?',
    approvalCard: input => explainCard(ctx, input),
    allowEdits: true,
    async handler(input) {
      try {
        const explanation = await explainTransaction(ctx, ctx.tenantId, input)
        return JSON.stringify({ explained: true, explanation })
      } catch (err) {
        return toolError(err)
      }
    },
  })
}

export type CreateBillToolInput = z.infer<typeof freeagentCreateBillInputSchema>

export function createBillTool(ctx: ToolCtx): Tool<CreateBillToolInput> {
  return defineTool({
    name: FREEAGENT_TOOL_NAMES.createBill,
    mcp: { title: 'Create a bill' },
    label: 'Preparing a FreeAgent bill',
    description:
      'Create a supplier bill in FreeAgent (WRITES to the books; a person approves first): the ' +
      'supplier contact URL from freeagent_list_bills, a reference, dated and due dates, and one or more items each with a ' +
      'category URL, description and total including VAT.',
    schema: freeagentCreateBillInputSchema,
    // Sends the bill to the FreeAgent API: a web request out of the app.
    egress: true,
    readsContent: true,
    sideEffects: true,
    requiresApproval: true,
    approvalMessage: 'Create this bill in FreeAgent?',
    approvalCard: input => billCard(ctx, input),
    allowEdits: true,
    async handler(input) {
      try {
        const bill = await createBill(ctx, ctx.tenantId, input)
        return JSON.stringify({ created: true, bill })
      } catch (err) {
        return toolError(err)
      }
    },
  })
}

/** What the integration offers whoever asks: by what they may do with the books, not by their role. */
export function freeagentAgentTools(ctx: ToolCtx): Tool[] {
  // `scope.userId`, not `requester`: it still names a person who has since lost their access.
  const nobody = ctx.scope.userId === null
  return [
    ...(nobody || ctx.can('read', FREEAGENT_SUBJECT)
      ? [
          companyTool(ctx) as Tool,
          searchTransactionsTool(ctx) as Tool,
          listCategoriesTool(ctx) as Tool,
          listInvoicesTool(ctx) as Tool,
          listBillsTool(ctx) as Tool,
        ]
      : []),
    ...(ctx.can('manage', FREEAGENT_SUBJECT)
      ? [explainTransactionTool(ctx) as Tool, createBillTool(ctx) as Tool]
      : []),
  ]
}
