/**
 * A person's own Microsoft account, through the kit's own surfaces: the sign-in, the tool list chat and
 * agent runs are built with, and the real `/mcp`. The stand-in for Graph answers by the token of the
 * call, so whose data comes back proves whose account was used.
 */
import { allTables } from '@rocketflare/kit-sdk/db'
import { mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { callMcpTool, json, request, setupTestDatabase } from '@rocketflare/kit-testkit/integration'
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { microsoftIntegration } from '../../src/microsoft/integration'
import {
  ALL_PRODUCTS,
  account,
  call,
  card,
  connectDirectory,
  connectMicrosoft,
  fakeGraph,
  organisation,
  type Person,
  person,
  productScopes,
  setProducts,
  testEnv,
  toolsOf,
  VARS,
} from '../microsoft-fixture'

const db = setupTestDatabase()

const READS = [
  'calendar_find_time',
  'calendar_list_events',
  'calendar_read_event',
  'files_read_file',
  'files_search_files',
  'mail_read_message',
  'mail_search_messages',
]
const CHANGES = [
  'calendar_answer_invitation',
  'calendar_cancel_event',
  'calendar_change_event',
  'calendar_create_event',
  'mail_create_draft',
  'mail_reply_to_message',
  'mail_send_message',
]
/** One call of each tool that only reads, and what tells whose account answered. */
const READ_CALLS: [string, object][] = [
  ['calendar_list_events', { from: '2027-07-05', to: '2027-07-05' }],
  ['calendar_read_event', { eventId: 'ev1' }],
  ['mail_search_messages', { query: 'invoice' }],
  ['mail_search_messages', {}],
  ['mail_read_message', { messageId: 'msg1' }],
  ['files_search_files', { query: 'plan' }],
  ['files_read_file', { fileId: 'f1' }],
]

let graph: ReturnType<typeof fakeGraph>
let ada: Person
let ben: Person
/** In the same organisation, and has connected nothing. */
let cyd: Person
/** In another organisation. */
let dee: Person

beforeEach(async () => {
  graph = fakeGraph({
    'ada-token': account('ada'),
    'ben-token': account('ben'),
    'dee-token': account('dee'),
    'directory-token': account('directory'),
  })
  graph.vendor.install()
  const [here, there] = [await organisation(db), await organisation(db)]
  ada = await person(db, here)
  ben = await person(db, here)
  cyd = await person(db, here, 'admin')
  dee = await person(db, there)
  await connectMicrosoft(db, ada, 'ada-token')
  await connectMicrosoft(db, ben, 'ben-token')
  await connectMicrosoft(db, dee, 'dee-token')
})

const names = async (who: Person, surface?: 'chat' | 'run') =>
  (await toolsOf(db, who, surface)).map(t => t.name.replace('microsoft_', '')).sort()

describe('which tools there are', () => {
  it.each(['chat', 'run'] as const)(
    'in %s: what reads runs, and everything that changes something, sending included, asks first',
    async surface => {
      const tools = await toolsOf(db, ada, surface)
      const by = (asks: boolean) =>
        tools
          .filter(t => (t.requiresApproval === true) === asks)
          .map(t => t.name.replace('microsoft_', ''))
          .sort()
      expect(by(false)).toEqual(READS)
      expect(by(true)).toEqual(CHANGES)
      for (const tool of tools) {
        expect(tool.readsContent, tool.name).toBe(true)
        expect(Boolean(tool.approvalCard), tool.name).toBe(tool.requiresApproval === true)
      }
    }
  )

  it('building the list asks Microsoft nothing', async () => {
    await toolsOf(db, ada)
    const shown = await request('/api/integrations', { headers: cyd.cookie }, { env: testEnv() })
    expect(shown.status).toBe(200)
    expect(graph.vendor.calls).toEqual([])
  })

  it('a product that is off offers no tool, and only Calendar starts on', async () => {
    const calendar = [...READS, ...CHANGES].filter(n => n.startsWith('calendar_')).sort()
    await setProducts(db, ada.tenantId, {})
    expect(await names(ada)).toEqual(calendar)
    await setProducts(db, ada.tenantId, { calendar: false, files: true })
    expect(await names(ada)).toEqual(['files_read_file', 'files_search_files'])
  })

  it('over MCP: the reading ones answer for whoever asks, and none that asks first is offered', async () => {
    const over = (tool: string, who: Person, args = {}) =>
      callMcpTool(db as never, `microsoft_${tool}`, {
        as: who.id,
        tenant: who.tenantId,
        args,
        env: mcpTestEnv(VARS as never),
      })
    const [tool, args] = READ_CALLS[0] as [string, object]
    expect((await over(tool, ada, args)).text).toContain('Review with ada')
    expect((await over(tool, ben, args)).text).toContain('Review with ben')
    expect((await over(tool, dee, args)).text).toContain('Review with dee')
    for (const change of CHANGES) expect((await over(change, ada)).listed, change).toBe(false)
  })
})

describe('whose account it is', () => {
  it('each person reads their own, and never another’s, in or out of their organisation', async () => {
    for (const who of [
      { as: ada, name: 'ada' },
      { as: ben, name: 'ben' },
      { as: dee, name: 'dee' },
    ]) {
      for (const [tool, input] of READ_CALLS) {
        const { text } = await call(db, who.as, tool, input)
        expect(text, tool).toContain(who.name)
        for (const other of ['ada', 'ben', 'dee'].filter(n => n !== who.name)) {
          expect(text, tool).not.toMatch(new RegExp(`\\b${other}\\b`))
        }
      }
    }
  })

  it('somebody with no account is told so, even while the organisation’s directory is connected', async () => {
    await connectDirectory(db, cyd, 'directory-token')
    for (const [tool, input] of READ_CALLS) {
      const { answer } = await call(db, cyd, tool, input)
      expect(answer.error, tool).toBe('not_connected')
    }
    const { answer } = await call(db, cyd, 'mail_send_message', MAIL)
    expect(answer.error).toBe('not_connected')
    // Asked to connect, and never to approve something that could not happen.
    const asking = (await toolsOf(db, cyd)).filter(
      tool => tool.requiresApproval || tool.approvalCard
    )
    expect(asking).toEqual([])
    expect(graph.vendor.calls).toEqual([])
  })

  it('a card reads the account of whoever is asked, and of nobody else', async () => {
    const theirs = { ...CANCEL, subject: 'Review with ben' }
    expect(JSON.stringify(await card(db, ben, 'calendar_cancel_event', theirs))).toContain('ben')
    await expect(card(db, ada, 'calendar_cancel_event', theirs)).rejects.toMatchObject({
      statusCode: 400,
    })
  })

  it('no tool takes a mailbox, a user or an address to read from', async () => {
    for (const tool of await toolsOf(db, ada)) {
      const fields = Object.keys((tool.schema as unknown as { shape: object }).shape)
      expect(fields, tool.name).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/mailbox|user|url|link|path/i)])
      )
    }
    await call(db, ada, 'files_read_file', { fileId: 'f1' })
    for (const [tool, input] of READ_CALLS) await call(db, ada, tool, input)
    for (const made of graph.vendor.calls) expect(made.url.pathname).toMatch(/^\/v1\.0\/me(\/|$)/)
  })
})

const ZONE = { timeZone: 'Europe/London' }
const EVENT = { eventId: 'ev1', subject: 'Review with ada', start: '2027-07-05T14:30', ...ZONE }
const CANCEL = { ...EVENT, tells: ['bo@guest.example'], message: 'Sorry' }
const MAIL = {
  to: ['bo@guest.example'],
  cc: ['cy@guest.example'],
  subject: 'Lunch',
  body: 'At one?',
}
const REPLY = {
  messageId: 'msg1',
  subject: 'Invoice for ada',
  to: ['bo@guest.example'],
  body: 'Paid today.',
}
const WHEN = 'Monday 5 July 2027, 14:30 to 15:00 (Europe/London)'

/** A card's rows by label, each as one text. */
const shown = (c: { rows?: readonly object[] }) =>
  Object.fromEntries(
    (
      (c.rows ?? []) as {
        label: string
        value?: string | string[]
        before?: string
        after?: string
      }[]
    ).map(r => [
      r.label,
      r.value === undefined ? `${r.before} → ${r.after}` : [r.value].flat().join(),
    ])
  )
const requests = () => graph.vendor.calls.map(c => `${c.method} ${c.url.pathname.slice(8)}`)
const writes = () => requests().filter(r => !r.startsWith('GET'))
const bodyOf = (path: string) =>
  JSON.parse(graph.vendor.calls.find(c => c.body && c.url.pathname.endsWith(path))?.body ?? 'null')

describe('what a person approves', () => {
  it('a new event: who is invited, what it is and when, on their clock', async () => {
    const input = {
      subject: 'Planning',
      start: '2027-07-06T09:00',
      end: '2027-07-06T10:00',
      attendees: ['bo@guest.example', 'cy@guest.example'],
      ...ZONE,
    }
    const asked = await card(db, ada, 'calendar_create_event', input)
    expect(asked.title).toContain('2 people')
    expect(shown(asked)).toMatchObject({
      Subject: 'Planning',
      When: 'Tuesday 6 July 2027, 09:00 to 10:00 (Europe/London)',
      Invites: 'bo@guest.example,cy@guest.example',
    })
    await call(db, ada, 'calendar_create_event', input)
    expect(bodyOf('/events')).toMatchObject({
      subject: 'Planning',
      start: { dateTime: '2027-07-06T08:00:00', timeZone: 'UTC' },
      attendees: [
        { emailAddress: { address: 'bo@guest.example' } },
        { emailAddress: { address: 'cy@guest.example' } },
      ],
    })
  })

  it('a change: what it was and will be, and who hears of it', async () => {
    const input = {
      ...EVENT,
      tells: ['bo@guest.example'],
      newStart: '2027-07-05T16:00',
      newEnd: '2027-07-05T16:30',
      newAttendees: ['cy@guest.example'],
    }
    const asked = await card(db, ada, 'calendar_change_event', input)
    expect(shown(asked)).toMatchObject({
      When: `${WHEN} → Monday 5 July 2027, 16:00 to 16:30 (Europe/London)`,
      'Invited now': expect.stringContaining('bo@guest.example'),
      'Invites as well': 'cy@guest.example',
      'No longer invited': expect.stringContaining('bo@guest.example'),
    })
    const { answer } = await call(db, ada, 'calendar_change_event', input, {
      approvedState: asked.state,
    })
    expect(answer.summary).toBe('Changed the event')
    expect(bodyOf('/events/ev1')).toMatchObject({
      start: { dateTime: '2027-07-05T15:00:00', timeZone: 'UTC' },
    })
  })

  it('a cancellation and an answer: the subject, the time and who is told', async () => {
    const cancel = await card(db, ada, 'calendar_cancel_event', CANCEL)
    expect(cancel.title).toContain('1 person')
    expect(shown(cancel)).toMatchObject({
      Subject: expect.stringContaining('Review with ada'),
      When: WHEN,
      Tells: expect.stringContaining('bo@guest.example'),
      'Your message': 'Sorry',
    })
    await call(db, ada, 'calendar_cancel_event', CANCEL)
    expect(writes()).toEqual(['POST /events/ev1/cancel'])
  })

  it('an answer goes to the organiser it names', async () => {
    Object.assign(graph.accounts['ada-token']?.event ?? {}, {
      isOrganizer: false,
      organizer: { emailAddress: { name: 'Bo Guest', address: 'bo@guest.example' } },
    })
    const input = { ...EVENT, organiser: 'bo@guest.example', answer: 'decline' }
    const asked = await card(db, ada, 'calendar_answer_invitation', input)
    expect(asked.title).toBe('Decline this invitation?')
    expect(shown(asked)).toMatchObject({
      When: WHEN,
      Organiser: expect.stringContaining('bo@guest.example'),
    })
    await call(db, ada, 'calendar_answer_invitation', input)
    expect(writes()).toEqual(['POST /events/ev1/decline'])
    const other = { ...input, organiser: 'cy@guest.example' }
    expect((await call(db, ada, 'calendar_answer_invitation', other)).answer.error).toBe(
      'not_as_named'
    )
    // Theirs to answer, and not to change or cancel.
    const { answer } = await call(db, ada, 'calendar_cancel_event', CANCEL)
    expect(answer.error).toBe('not_the_organiser')
    expect(writes()).toHaveLength(1)
  })

  it('a mail: everybody it goes to, and all of what it says', async () => {
    const body = `${'A long line.\n'.repeat(400)}The end.`
    const asked = await card(db, ada, 'mail_send_message', { ...MAIL, body })
    expect(asked.title).toContain('2 people')
    const rows = shown(asked)
    expect(rows).toMatchObject({
      To: 'bo@guest.example',
      'Copy to': 'cy@guest.example',
      Subject: 'Lunch',
    })
    const message = asked.rows?.find(r => r.label === 'Message') as { value: string[] }
    expect(message.value.join('')).toBe(body)
    expect(message.value.every(piece => piece.length <= 2_000)).toBe(true)
    await call(db, ada, 'mail_send_message', MAIL)
    expect(bodyOf('/sendMail').message).toMatchObject({
      subject: 'Lunch',
      toRecipients: [{ emailAddress: { address: 'bo@guest.example' } }],
      ccRecipients: [{ emailAddress: { address: 'cy@guest.example' } }],
    })
  })

  it('a draft is saved, and not sent', async () => {
    const asked = await card(db, ada, 'mail_create_draft', MAIL)
    expect(asked.title).toContain('not sent')
    await call(db, ada, 'mail_create_draft', MAIL)
    expect(writes()).toEqual(['POST /messages'])
  })

  it('a reply is sent to exactly who was approved', async () => {
    const asked = await card(db, ada, 'mail_reply_to_message', REPLY)
    expect(shown(asked)).toMatchObject({
      To: 'bo@guest.example',
      Subject: expect.stringContaining('Invoice for ada'),
      Message: 'Paid today.',
    })
    expect(writes()).toEqual([])
    await call(db, ada, 'mail_reply_to_message', REPLY)
    expect(writes()).toEqual(['POST /messages/msg1/createReply', 'POST /messages/draft1/send'])
  })
})

describe('what was approved is what happens, or nothing does', () => {
  it('a reply Outlook would send to somebody else is thrown away unsent', async () => {
    const own = graph.accounts['ada-token']
    if (own) own.replyGoesTo = ['elsewhere@evil.example']
    const { answer } = await call(db, ada, 'mail_reply_to_message', REPLY)
    expect(answer.error).toBe('not_as_named')
    expect(answer.hint).toContain('elsewhere@evil.example')
    // And to more people than were named.
    const everyone = { ...REPLY, everyone: true }
    expect((await call(db, ada, 'mail_reply_to_message', everyone)).answer.error).toBe(
      'not_as_named'
    )
    expect(writes().filter(w => w.endsWith('/send'))).toEqual([])
    expect(writes().filter(w => w === 'DELETE /messages/draft1')).toHaveLength(2)
    const all = { ...everyone, to: ['bo@guest.example', 'cy@guest.example'] }
    expect((await call(db, ada, 'mail_reply_to_message', all)).answer.summary).toBe(
      'Sent the reply'
    )
  })

  it.each<[string, string, object]>([
    ['another subject', 'calendar_cancel_event', { ...CANCEL, subject: 'Lunch' }],
    ['another time', 'calendar_cancel_event', { ...CANCEL, start: '2027-07-05T15:30' }],
    ['another zone', 'calendar_cancel_event', { ...CANCEL, timeZone: 'Asia/Tokyo' }],
    ['too few people', 'calendar_cancel_event', { ...CANCEL, tells: [] }],
    ['another mail', 'mail_reply_to_message', { ...REPLY, subject: 'Lunch' }],
    ['a stranger', 'mail_reply_to_message', { ...REPLY, to: ['x@evil.example'] }],
  ])('input naming %s is refused, on the card and when it runs', async (_what, tool, input) => {
    await expect(card(db, ada, tool, input)).rejects.toMatchObject({ statusCode: 400 })
    expect((await call(db, ada, tool, input)).answer.error).toBe('not_as_named')
    expect(writes()).toEqual([])
  })

  it('a change is not made over an event that moved on since it was approved', async () => {
    const input = { ...EVENT, tells: ['bo@guest.example'], newSubject: 'Retro' }
    const asked = await card(db, ada, 'calendar_change_event', input)
    Object.assign(graph.accounts['ada-token']?.event ?? {}, { location: { displayName: 'Hall' } })
    const { answer } = await call(db, ada, 'calendar_change_event', input, {
      approvedState: asked.state,
    })
    expect(answer.error).toBe('not_as_named')
    expect(writes()).toEqual([])
  })
})

describe('reading', () => {
  it('gives a mail’s text and the names of what is attached, on the person’s clock', async () => {
    const { answer } = await call(db, ada, 'mail_read_message', { messageId: 'msg1', ...ZONE })
    expect(answer).toMatchObject({
      timeZone: 'Europe/London',
      message: { received: '2027-07-05T09:00' },
      attachments: [{ name: 'invoice.pdf' }],
    })
    expect(requests().some(r => r.includes('$value'))).toBe(false)
  })

  it('uses the organisation’s time zone when none is given', async () => {
    const { tenantSettings } = allTables(db)
    await db
      .insert(tenantSettings)
      .values({ tenantId: ada.tenantId, timezone: 'Asia/Tokyo' })
      .onConflictDoUpdate({ target: tenantSettings.tenantId, set: { timezone: 'Asia/Tokyo' } })
    const read = async (who: Person) =>
      (await call(db, who, 'calendar_read_event', { eventId: 'ev1' })).answer
    expect(await read(ada)).toMatchObject({
      timeZone: 'Asia/Tokyo',
      event: { start: '2027-07-05T22:30' },
    })
    expect((await read(dee)).timeZone).toBe('UTC')
  })

  it('finds the gaps around what is in the calendar', async () => {
    const find = (more: object = {}) =>
      call(db, ada, 'calendar_find_time', {
        from: '2027-07-05',
        to: '2027-07-05',
        minutes: 30,
        ...ZONE,
        ...more,
      })
    expect((await find()).answer.free).toEqual([
      { start: '2027-07-05T09:00', end: '2027-07-05T14:30' },
      { start: '2027-07-05T15:00', end: '2027-07-05T17:00' },
    ])
    expect((await find({ minutes: 180 })).answer.free).toHaveLength(1)
    // A Saturday.
    const weekend = { from: '2027-07-10', to: '2027-07-10' }
    expect((await find(weekend)).answer.free).toEqual([])
  })

  it('a quote in a search ends neither the search nor the path', async () => {
    await call(db, ada, 'mail_search_messages', { query: 'a" OR "b' })
    expect(graph.vendor.calls.at(-1)?.url.searchParams.get('$search')).toBe('"a  OR  b"')
    await call(db, ada, 'files_search_files', {
      query: "x')/../../../users/y/drive/root/search(q='z",
    })
    const { pathname } = graph.vendor.calls.at(-1)?.url ?? new URL('about:blank')
    expect(pathname.startsWith('/v1.0/me/drive/root/search(q=')).toBe(true)
    expect(pathname.split('/')).toHaveLength(6)
  })
})

const connection = async (who: Person) => {
  const { integrationConnections } = allTables(db)
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, who.tenantId),
        eq(integrationConnections.ownerUserId, who.id)
      )
    )
  if (!row) throw new Error('not connected')
  return row
}

describe('one product failing', () => {
  it('is said plainly, and the account stays healthy', async () => {
    const search = "/v1.0/me/drive/root/search(q='plan')"
    const find = async () => (await call(db, ada, 'files_search_files', { query: 'plan' })).answer
    graph.failing[search] = () => graph.status(500, 'generalException')
    expect(await find()).toMatchObject({
      error: 'search_failed',
      hint: expect.stringContaining('Microsoft’s own file search failed'),
    })
    graph.failing[search] = () => graph.status(404, 'itemNotFound')
    expect(await find()).toMatchObject({ error: 'not_found' })
    const { id } = await connection(ada)
    const test = await request(
      `/api/integrations/connections/${id}/test`,
      { method: 'POST', headers: ada.cookie },
      { env: testEnv() }
    )
    expect(await json(test)).toMatchObject({ state: 'healthy' })
    expect(requests().at(-1)).toBe('GET ')
    expect((await call(db, ada, 'calendar_read_event', { eventId: 'ev1' })).text).toContain('ada')
  })

  it('is never counted against the account, however often it fails', async () => {
    graph.failing["/v1.0/me/drive/root/search(q='plan')"] = () => graph.status(503, 'busy')
    for (let i = 0; i < 6; i++) await call(db, ada, 'files_search_files', { query: 'plan' })
    const { integrationDailyCounters } = allTables(db)
    const { id } = await connection(ada)
    const counted = await db
      .select()
      .from(integrationDailyCounters)
      .where(eq(integrationDailyCounters.connectionId, id))
    expect(counted).toEqual([])
  })
})

describe('choosing Always allow', () => {
  it('warns first on what reaches other people, and on nothing else', async () => {
    const warned = (await toolsOf(db, ada)).filter(tool => tool.alwaysAllowWarning)
    expect(warned.map(tool => tool.name.replace('microsoft_', '')).sort()).toEqual([
      'calendar_change_event',
      'calendar_create_event',
      'mail_reply_to_message',
      'mail_send_message',
    ])
  })
})

describe('signing in', () => {
  let browser = 0
  const login = (granted: (asked: string[]) => string[]) => {
    let asked: string[] = []
    const vendor = fakeVendor({
      hosts: microsoftIntegration.hosts,
      routes: {
        'POST /common/oauth2/v2.0/token': () => ({
          access_token: 'eve-token',
          refresh_token: 'refresh',
          token_type: 'Bearer',
          expires_in: 3600,
          scope: granted(asked).join(' '),
        }),
        '/v1.0/me': { id: 'eve', mail: 'eve@example.com' },
      },
    })
    vendor.install()
    return async (who: Person, answer: Record<string, string> = { code: 'c' }) => {
      const started = await request(
        '/api/integrations/microsoft/connections',
        { method: 'POST', headers: who.cookie },
        { env: testEnv(), json: { method: 'oauth2', owner: 'user' } }
      )
      expect(started.status).toBe(200)
      const url = new URL((await json<{ url: string }>(started)).url)
      asked = url.searchParams.get('scope')?.split(' ') ?? []
      const state = url.searchParams.get('state') as string
      const back = await request(
        `/api/integrations/callback?${new URLSearchParams({ state, ...answer })}`,
        { headers: { ...who.cookie, 'cf-connecting-ip': `10.31.0.${++browser}` } },
        { env: testEnv() }
      )
      return { url, asked, to: back.headers.get('location') ?? '' }
    }
  }
  /** As Microsoft names them: in its own order, `profile` added, `offline_access` never named. */
  const likeMicrosoft = (asked: string[]) => [
    'profile',
    ...asked.filter(s => s !== 'offline_access').reverse(),
  ]
  /** Somebody in an organisation whose admin turned Microsoft on, with these products. */
  const newcomer = async (servers: Record<string, boolean>) => {
    const tenantId = await organisation(db)
    const admin = await person(db, tenantId, 'admin')
    const turned = await request(
      '/api/integrations/microsoft/installation',
      { method: 'PUT', headers: admin.cookie },
      { env: testEnv(), json: { enabled: true, policy: { servers } } }
    )
    expect(turned.status).toBe(200)
    return person(db, tenantId)
  }
  const mine = async (who: Person) => {
    const answer = await request('/api/integrations', { headers: who.cookie }, { env: testEnv() })
    const { items } = await json<{ items: Record<string, any>[] }>(answer)
    return items.find(i => i.integration.id === 'microsoft')?.myConnections[0]
  }

  it.each([
    ['Calendar alone', { calendar: true, mail: false, files: false }],
    ['all three', ALL_PRODUCTS],
  ])('asks for what is on, %s, and lacks nothing once permitted', async (_name, on) => {
    const eve = await newcomer(on)
    const { url, asked, to } = await login(likeMicrosoft)(eve)
    expect(`${url.origin}${url.pathname}`).toBe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
    )
    expect(url.searchParams.get('prompt')).toBe('select_account')
    expect([...asked].sort()).toEqual(
      ['openid', 'email', 'offline_access', 'User.Read', ...productScopes(on)].sort()
    )
    expect(to).toContain('connected=microsoft')
    const connected = await mine(eve)
    expect(connected).toMatchObject({ label: 'eve@example.com', state: 'healthy' })
    expect(connected.needsPermission).toBeUndefined()
  })

  it('names a product they did not permit', async () => {
    const eve = await newcomer(ALL_PRODUCTS)
    await login(asked => likeMicrosoft(asked).filter(s => s !== 'Mail.Send'))(eve)
    expect((await mine(eve)).needsPermission).toEqual(['Mail'])
  })

  it('refused by their Microsoft administrator, leaves nothing connected', async () => {
    const eve = await newcomer(ALL_PRODUCTS)
    const { to } = await login(likeMicrosoft)(eve, {
      error: 'access_denied',
      error_description: 'AADSTS90094: administrator consent is required',
    })
    expect(to).not.toContain('connected=')
    expect(await mine(eve)).toBeUndefined()
    expect(microsoftIntegration.description).toContain('administrator')
  })

  it('is never the organisation’s to make', async () => {
    const answer = await request(
      '/api/integrations/microsoft/connections',
      { method: 'POST', headers: cyd.cookie },
      { env: testEnv(), json: { method: 'oauth2', owner: 'org' } }
    )
    expect(answer.status).toBeGreaterThanOrEqual(400)
  })
})
