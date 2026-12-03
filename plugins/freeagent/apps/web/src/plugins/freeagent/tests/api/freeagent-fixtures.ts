import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  setupTestDatabase,
  type TestEnv,
} from '@testkit/integration'
import { makeJobCtx } from '@testkit/unit'
import { saveConnection } from '../../services/connection'
import type { FetchLike, FreeAgentDeps } from '../../services/env'

/**
 * The test database, asked for at each use. Not a handle held at module scope: the api project
 * shares one module registry per worker, so this module outlives the file that first imported it,
 * and `tests/api-setup.ts` ends every database handle after each file. A handle kept here was the
 * ended one in whichever freeagent file ran second in a worker (`CONNECTION_ENDED`).
 */
const db = () => setupTestDatabase()
export const API = 'https://api.sandbox.freeagent.com'
export const ORIGIN = { Origin: 'http://localhost:3000' }

export function freeagentEnv(): TestEnv {
  return createTestEnv({
    FREEAGENT_CLIENT_ID: 'test-client',
    FREEAGENT_CLIENT_SECRET: 'test-secret',
    FREEAGENT_ENVIRONMENT: 'sandbox',
  } as Partial<TestEnv>)
}

// ---- A fake FreeAgent -----------------------------------------------------------------------------

export interface Call {
  method: string
  url: URL
  headers: Headers
  body: string | null
}
export type Handler = (call: Call) => Response | Promise<Response>

export function reply(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  })
}

/** Routes keyed `METHOD /path`; records every call. An unknown route is a 404 the test will see. */
export function fakeFreeAgent(routes: Record<string, Handler>) {
  const calls: Call[] = []
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(String(input))
    const call: Call = {
      method: init?.method ?? 'GET',
      url,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    }
    calls.push(call)
    const handler = routes[`${call.method} ${url.pathname}`]
    return handler
      ? handler(call)
      : reply({ errors: { error: { message: 'no route' } } }, { status: 404 })
  }
  const deps: FreeAgentDeps = { fetch, sleep: async () => {} }
  return { deps, calls, routes }
}

export function tokenReply(n: number) {
  return reply({
    access_token: `access-${n}`,
    token_type: 'bearer',
    expires_in: 3600,
    refresh_token: `refresh-${n}`,
    refresh_token_expires_in: 631151957,
  })
}

export const company = {
  company: { url: `${API}/v2/company`, name: 'GuideMode Ltd', currency: 'GBP' },
}

/** Connect a tenant directly (no browser): a fresh access token, so no refresh on first use. */
export async function connect(
  tenantId: string,
  userId: string,
  env: TestEnv,
  expiresInMs = 3_600_000
) {
  const ctx = makeJobCtx({ db: db(), env })
  await saveConnection(ctx, {
    tenantId,
    userId,
    environment: 'sandbox',
    tokens: {
      accessToken: 'access-0',
      refreshToken: 'refresh-0',
      expiresAt: new Date(Date.now() + expiresInMs),
    },
    company: {
      companyUrl: `${API}/v2/company`,
      companyName: 'GuideMode Ltd',
      companyCurrency: 'GBP',
    },
  })
}

export async function tenantWithOwner() {
  const tenantId = (await createTestTenant(db())).id
  const owner = await createTestUser(db())
  await linkUserToTenant(db(), owner.id, tenantId, 'owner')
  const cookie = {
    ...sessionCookieHeader(await createTestSession(db(), owner.id, tenantId)),
    ...ORIGIN,
  }
  return { tenantId, userId: owner.id, cookie }
}

// ---- The books the fake serves --------------------------------------------------------------------

export const ACCOUNT = `${API}/v2/bank_accounts/1`
export const TX1 = `${API}/v2/bank_transactions/101`
export const TX2 = `${API}/v2/bank_transactions/102`
export const EXP1 = `${API}/v2/bank_transaction_explanations/501`
export const CATEGORY = `${API}/v2/categories/285`

export function booksRoutes(state: { pass: number }): Record<string, Handler> {
  return {
    'GET /v2/company': () => reply(company),
    'GET /v2/bank_accounts': () =>
      reply({
        bank_accounts: [
          {
            url: ACCOUNT,
            name: 'Business Current',
            type: 'StandardBankAccount',
            currency: 'GBP',
            current_balance: '1500.25',
            is_primary: true,
          },
        ],
      }),
    'GET /v2/categories': () =>
      reply({
        admin_expenses_categories: [{ url: CATEGORY, description: 'Travel', nominal_code: '285' }],
        income_categories: [
          { url: `${API}/v2/categories/001`, description: 'Sales', nominal_code: '001' },
        ],
      }),
    // Two pages, to prove the sync follows Link.
    'GET /v2/contacts': ({ url }) =>
      url.searchParams.get('page') === '2'
        ? reply({ contacts: [{ url: `${API}/v2/contacts/2`, organisation_name: 'Rail Co' }] })
        : reply(
            { contacts: [{ url: `${API}/v2/contacts/1`, organisation_name: 'Acme Ltd' }] },
            { headers: { Link: `<${API}/v2/contacts?page=2&per_page=100>; rel="next"` } }
          ),
    'GET /v2/bank_transactions': () =>
      state.pass === 1
        ? reply({
            bank_transactions: [
              {
                url: TX1,
                bank_account: ACCOUNT,
                dated_on: '2026-10-01',
                amount: '-42.50',
                description: 'TRAINLINE',
                unexplained_amount: '-42.50',
                bank_transaction_explanations: [],
              },
              {
                url: TX2,
                bank_account: ACCOUNT,
                dated_on: '2026-10-02',
                amount: '1200.00',
                description: 'ACME PAYMENT',
                unexplained_amount: '0.0',
                bank_transaction_explanations: [
                  {
                    url: EXP1,
                    bank_account: ACCOUNT,
                    dated_on: '2026-10-02',
                    entry_type: 'Invoice Receipt',
                    gross_value: '1200.0',
                  },
                ],
              },
            ],
          })
        : // Second pass: the explanation on TX2 was deleted in FreeAgent.
          reply({
            bank_transactions: [
              {
                url: TX2,
                bank_account: ACCOUNT,
                dated_on: '2026-10-02',
                amount: '1200.00',
                description: 'ACME PAYMENT',
                unexplained_amount: '1200.00',
                bank_transaction_explanations: [],
              },
            ],
          }),
    'GET /v2/bank_transaction_explanations': () =>
      reply({
        bank_transaction_explanations:
          state.pass === 1
            ? [
                {
                  url: EXP1,
                  bank_transaction: TX2,
                  bank_account: ACCOUNT,
                  category: `${API}/v2/categories/001`,
                  gross_value: '1200.0',
                  sales_tax_rate: '20.0',
                  sales_tax_value: '200.0',
                  dated_on: '2026-10-02',
                  attachments: [],
                },
              ]
            : [],
      }),
    'GET /v2/bills': () =>
      reply({
        bills: [
          {
            url: `${API}/v2/bills/1`,
            contact: `${API}/v2/contacts/2`,
            reference: 'B-1',
            dated_on: '2026-09-01',
            due_on: '2026-09-30',
            status: 'Open',
            total_value: '60.0',
            due_value: '60.0',
          },
        ],
      }),
    'GET /v2/invoices': () =>
      reply({
        invoices: [
          {
            url: `${API}/v2/invoices/1`,
            contact: `${API}/v2/contacts/1`,
            reference: 'INV-001',
            dated_on: '2026-09-01',
            due_on: '2026-09-15',
            status: 'Open',
            total_value: '1200.0',
            paid_value: '0.0',
            due_value: '1200.0',
          },
        ],
      }),
  }
}
