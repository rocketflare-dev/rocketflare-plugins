/**
 * A stand-in for Microsoft Graph holding two people's accounts, told apart as Microsoft tells them: by
 * the token of the call. So an answer proves whose account a tool read.
 */
import { allTables } from '@rocketflare/kit-sdk/db'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  type setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { connectAs, fakeVendor, type VendorCall } from '@rocketflare/kit-testkit/integrations'
import { buildAgentTools, makeAgentToolContext } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { m365Integration } from '../src/integration'
import { microsoftIntegration } from '../src/microsoft/integration'

type Db = ReturnType<typeof setupTestDatabase>

export const KEY = 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz'
export const VARS = {
  FEATURES_ENABLED: 'integrations,m365',
  OAUTH_ENCRYPTION_KEY: KEY,
  M365_CLIENT_ID: 'operator-app',
  M365_CLIENT_SECRET: 'operator-secret',
}
export const testEnv = () => createTestEnv(VARS)

export const ALL_PRODUCTS = { calendar: true, mail: true, files: true }
export const productScopes = (on: Record<string, boolean>) =>
  Object.entries(microsoftIntegration.products ?? {}).flatMap(([key, p]) =>
    on[key] ? (p.scopes ?? []) : []
  )

const address = (name: string, at: string) => ({ emailAddress: { name, address: at } })

/** One account: what is in it carries its owner's name. */
export function account(who: string) {
  const own = `${who}@example.com`
  return {
    who,
    event: {
      id: 'ev1',
      subject: `Review with ${who}`,
      start: { dateTime: '2027-07-05T13:30:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2027-07-05T14:00:00.0000000', timeZone: 'UTC' },
      isOrganizer: true,
      responseRequested: true,
      type: 'singleInstance',
      showAs: 'busy',
      location: { displayName: 'Room 4' },
      organizer: address(who, own),
      attendees: [{ ...address('Bo Guest', 'bo@guest.example'), status: { response: 'none' } }],
      responseStatus: { response: 'organizer' },
      body: { content: `Notes of ${who}` },
    } as Record<string, unknown>,
    message: {
      id: 'msg1',
      subject: `Invoice for ${who}`,
      from: address('Bo Guest', 'bo@guest.example'),
      replyTo: [],
      toRecipients: [address(who, own), address('Cy', 'cy@guest.example')],
      ccRecipients: [],
      receivedDateTime: '2027-07-05T08:00:00Z',
      isRead: false,
      hasAttachments: true,
      bodyPreview: `Hello ${who}`,
      body: { content: `Hello ${who}, please pay.` },
    } as Record<string, unknown>,
    /** Who Outlook would send a reply to. */
    replyGoesTo: ['bo@guest.example'],
    file: {
      id: 'f1',
      name: `Plan of ${who}.txt`,
      size: 20,
      file: { mimeType: 'text/plain' },
    } as Record<string, unknown>,
    fileText: `The plan of ${who}`,
  }
}
export type Account = ReturnType<typeof account>

const status = (code: number, error: string) =>
  new Response(JSON.stringify({ error: { code: error } }), { status: code })

/** `accounts` by access token. `failing` answers instead, by path. */
export function fakeGraph(accounts: Record<string, Account>) {
  const failing: Record<string, () => Response> = {}
  const as = (answer: (a: Account, call: VendorCall) => unknown) => (call: VendorCall) => {
    const fail = failing[call.url.pathname]
    if (fail) return fail()
    const token = call.headers.get('authorization')?.replace('Bearer ', '') ?? ''
    const own = accounts[token]
    return own ? answer(own, call) : status(401, 'InvalidAuthenticationToken')
  }
  const done = as(() => new Response(null, { status: 202 }))
  const me = '/v1.0/me'
  const vendor = fakeVendor({
    hosts: microsoftIntegration.hosts,
    routes: {
      [me]: as(a => ({ id: a.who, mail: `${a.who}@example.com` })),
      [`${me}/calendarView`]: as(a => ({ value: [a.event] })),
      [`POST ${me}/events`]: as((a, call) => ({ ...a.event, ...JSON.parse(call.body ?? '{}') })),
      [`GET ${me}/events/ev1`]: as(a => a.event),
      [`PATCH ${me}/events/ev1`]: as(a => a.event),
      [`DELETE ${me}/events/ev1`]: as(() => new Response(null, { status: 204 })),
      ...Object.fromEntries(
        ['accept', 'decline', 'tentativelyAccept', 'cancel'].map(verb => [
          `POST ${me}/events/ev1/${verb}`,
          done,
        ])
      ),
      [`GET ${me}/messages`]: as(a => ({ value: [a.message] })),
      [`GET ${me}/mailFolders/inbox/messages`]: as(a => ({ value: [a.message] })),
      [`POST ${me}/messages`]: as(() => ({ id: 'draft1' })),
      [`GET ${me}/messages/msg1`]: as(a => a.message),
      [`GET ${me}/messages/msg1/attachments`]: as(() => ({
        value: [{ name: 'invoice.pdf', contentType: 'application/pdf', size: 9 }],
      })),
      [`POST ${me}/messages/msg1/createReply`]: as(a => ({
        id: 'draft1',
        toRecipients: a.replyGoesTo.map(to => address(to, to)),
      })),
      [`POST ${me}/messages/msg1/createReplyAll`]: as(a => ({
        id: 'draft1',
        toRecipients: [address('Bo', 'bo@guest.example')],
        ccRecipients: [address('Cy', 'cy@guest.example')],
        who: a.who,
      })),
      [`POST ${me}/messages/draft1/send`]: done,
      [`DELETE ${me}/messages/draft1`]: as(() => new Response(null, { status: 204 })),
      [`POST ${me}/sendMail`]: done,
      [`${me}/drive/root/search(q='plan')`]: as(a => ({ value: [a.file] })),
      [`${me}/drive/items/f1`]: as(a => a.file),
      [`${me}/drive/items/f1/content`]: as(a => new Response(a.fileText)),
    },
  })
  return { vendor, accounts, failing, status }
}

export async function person(db: Db, tenantId: string, role = 'member') {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  return {
    id: user.id,
    role,
    tenantId,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
  }
}
export type Person = Awaited<ReturnType<typeof person>>

export const organisation = async (db: Db) => (await createTestTenant(db)).id

/** Turn the products `on` for the organisation, as an admin does on the settings page. */
export async function setProducts(db: Db, tenantId: string, on: Record<string, boolean>) {
  const { integrationInstallations: installations } = allTables(db)
  await db
    .update(installations)
    .set({ policy: { allowUserConnections: true, extraScopes: [], servers: on } as never })
    .where(
      and(
        eq(installations.tenantId, tenantId),
        eq(installations.integrationId, microsoftIntegration.id)
      )
    )
}

/** `who` signs in to Microsoft, permitting what is on. */
export async function connectMicrosoft(
  db: Db,
  who: Person,
  token: string,
  on: Record<string, boolean> = ALL_PRODUCTS
) {
  const connected = await connectAs(db, { id: who.tenantId }, who, microsoftIntegration, {
    access: { value: token, expiresAt: new Date(Date.now() + 3_600_000) },
  })
  await setProducts(db, who.tenantId, on)
  const { integrationConnections } = allTables(db)
  await db
    .update(integrationConnections)
    .set({ scopes: ['User.Read', 'profile', ...productScopes(on)] })
    .where(
      and(
        eq(integrationConnections.tenantId, who.tenantId),
        eq(integrationConnections.id, connected.connection.id)
      )
    )
  return connected.connection.id
}

/** The organisation's own directory sync, connected by an admin. */
export const connectDirectory = (db: Db, admin: Person, token: string) =>
  connectAs(
    db,
    { id: admin.tenantId },
    admin,
    m365Integration,
    { access: { value: token, expiresAt: new Date(Date.now() + 3_600_000) } },
    { owner: 'org' }
  )

/** The tools `who` is offered: in chat, or in an agent run they started. */
export async function toolsOf(db: Db, who: Person, surface: 'chat' | 'run' = 'chat') {
  const options = {
    db,
    env: testEnv(),
    tenantId: who.tenantId,
    userId: who.id,
    role: who.role as never,
  }
  const chat = makeAgentToolContext({ ...options, asPerson: true })
  // A run is for whoever started it, and has nobody to act as.
  const run = makeAgentToolContext({ ...options, overrides: { requester: chat.requester } })
  const tools = await buildAgentTools(surface === 'chat' ? chat : run)
  return tools.filter(t => t.name.startsWith('microsoft_'))
}

export async function call(db: Db, who: Person, name: string, input: object, told?: object) {
  const tool = (await toolsOf(db, who)).find(t => t.name === `microsoft_${name}`)
  if (!tool?.handler) throw new Error(`${name} is not offered`)
  const text = String(await tool.handler(tool.schema.parse(input) as never, told as never))
  return { text, answer: JSON.parse(text) }
}

export async function card(db: Db, who: Person, name: string, input: object) {
  const tool = (await toolsOf(db, who)).find(t => t.name === `microsoft_${name}`)
  if (typeof tool?.approvalCard !== 'function') throw new Error(`${name} has no card`)
  return tool.approvalCard(tool.schema.parse(input) as never)
}
