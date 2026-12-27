/** What no database is needed for: where a call may go, what a failure says, and the clock. */
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { describe, expect, it } from 'vitest'
import { idSchema, list, meUrl, path, read, send } from '../../src/microsoft/graph'
import { microsoftIntegration } from '../../src/microsoft/integration'
import { instant, localTime, localTimeSchema, sayWhen, zoneSchema } from '../../src/microsoft/time'

const GRAPH = 'https://graph.microsoft.com'
const mail = { product: 'mail' } as const

describe('where a call may go', () => {
  it.each([
    '/messages/AAMk=',
    `${GRAPH}/v1.0/me/messages?$skip=10`,
    `${GRAPH}/v1.0/me`,
    "/drive/root/search(q='two%20words')",
  ])('%s is the person’s own', target => {
    expect(meUrl(target).href.startsWith(`${GRAPH}/v1.0/me`)).toBe(true)
  })

  it.each([
    'https://evil.example/v1.0/me/messages',
    'https://graph.microsoft.com.evil.example/v1.0/me/messages',
    'https://graph.microsoft.com@evil.example/v1.0/me/messages',
    'https://graph.microsoft.com:8443/v1.0/me/messages',
    `${GRAPH}/v1.0/users/someone@example.com/messages`,
    `${GRAPH}/beta/me/messages`,
    `${GRAPH}/v1.0/members`,
    `${GRAPH}/v1.0/me/../users/x/messages`,
    `${GRAPH}/v1.0/me/%2e%2e/users/x/messages`,
    `${GRAPH}/v1.0/me/messages/x%2F..%2F..%2Fusers`,
    `${GRAPH}/v1.0/me/messages/x%252F..`,
    `${GRAPH}/v1.0/me/messages\\..\\..\\users`,
    '/../users/x/messages',
    '//evil.example/x',
  ])('%s is refused', target => {
    expect(() => meUrl(target)).toThrow('That is not an address in this person’s own account.')
  })

  it('an id is one segment of a path, whatever is in it', () => {
    expect(path`/messages/${'a/b?c#d'}/send`).toBe('/messages/a%2Fb%3Fc%23d/send')
    for (const id of ['../users/x', 'a/b', 'a%2Fb', 'a b', '..', 'a?b', '']) {
      expect(idSchema.safeParse(id).success, id).toBe(false)
    }
    expect(idSchema.safeParse('AAMkAGI2_-TG93AAA=').success).toBe(true)
    expect(idSchema.safeParse('01BYE5RZ!101').success).toBe(true)
  })

  it('a page link that leads elsewhere is not followed, and the list says it is not whole', async () => {
    const next = { to: `${GRAPH}/v1.0/users/somebody/messages` }
    const vendor = fakeVendor({
      hosts: microsoftIntegration.hosts,
      routes: {
        '/v1.0/me/messages': (call: { url: URL }) =>
          call.url.searchParams.has('$skip')
            ? { value: [2] }
            : { value: [1], '@odata.nextLink': next.to },
      },
    })
    const all = () => list<number>(vendor.client(), '/messages', mail, 10)
    expect(await all()).toEqual({ items: [1], more: true })
    expect(vendor.calls).toHaveLength(1)
    next.to = `${GRAPH}/v1.0/me/messages?$skip=1`
    expect(await all()).toEqual({ items: [1, 2], more: false })
  })
})

describe('what a failure says', () => {
  const answering = (status: number, code = 'x') =>
    ({
      fetch: async () => new Response(JSON.stringify({ error: { code } }), { status }),
    }) as never

  it.each([
    [404, 'x', 'not_found'],
    [403, 'x', 'not_permitted'],
    [404, 'MailboxNotEnabledForRESTAPI', 'no_mailbox'],
    [500, 'generalException', 'microsoft_unavailable'],
    [400, 'x', 'refused'],
  ])('a read that gets %s %s is %s', async (status, code, said) => {
    await expect(read(answering(status, code), '/messages', mail)).rejects.toMatchObject({
      code: said,
    })
  })

  it('a change that got no clear answer is never reported as not done', async () => {
    const change = { ...mail, method: 'POST', body: {} } as const
    await expect(send(answering(502), '/sendMail', change)).rejects.toMatchObject({
      code: 'unknown_outcome',
    })
  })

  it('a call past its time limit is stopped, and says so', async () => {
    const hanging = {
      fetch: (_url: URL, init: RequestInit) =>
        new Promise((_ok, fail) => {
          init.signal?.addEventListener('abort', () => fail(init.signal?.reason))
        }),
    } as never
    await expect(
      read(hanging, '/drive/root', { product: 'files', timeoutMs: 1 })
    ).rejects.toMatchObject({ code: 'timeout' })
  })
})

describe('the clock', () => {
  it('reads and writes a time in the person’s zone, summer and winter', () => {
    for (const [local, zone, utc] of [
      ['2027-01-05T14:30', 'Europe/London', '2027-01-05T14:30:00.000Z'],
      ['2027-07-05T14:30', 'Europe/London', '2027-07-05T13:30:00.000Z'],
      ['2027-07-05T14:30', 'Asia/Kolkata', '2027-07-05T09:00:00.000Z'],
      ['2027-01-05T14:30', 'Pacific/Auckland', '2027-01-05T01:30:00.000Z'],
    ] as const) {
      expect(instant(local, zone)?.toISOString()).toBe(utc)
      expect(localTime(new Date(utc), zone)).toBe(local)
    }
  })

  it('refuses a time the clocks skip, and takes the first of one they repeat', () => {
    expect(instant('2027-03-28T01:30', 'Europe/London')).toBeNull()
    expect(instant('2027-10-31T01:30', 'Europe/London')?.toISOString()).toBe(
      '2027-10-31T00:30:00.000Z'
    )
  })

  it('takes real dates and zones only', () => {
    expect(localTimeSchema.safeParse('2027-02-30T10:00').success).toBe(false)
    expect(localTimeSchema.safeParse('2027-02-03T10:00Z').success).toBe(false)
    expect(zoneSchema.safeParse('Mars/Base').success).toBe(false)
  })

  it('says when in words', () => {
    const say = (start: string, end: string, allDay = false) =>
      sayWhen(start, end, allDay, 'Europe/London')
    expect(say('2027-01-05T14:30', '2027-01-05T15:00')).toBe(
      'Tuesday 5 January 2027, 14:30 to 15:00 (Europe/London)'
    )
    expect(say('2027-01-05T00:00', '2027-01-06T00:00', true)).toBe(
      'Tuesday 5 January 2027, all day'
    )
    expect(say('2027-01-05T00:00', '2027-01-07T00:00', true)).toBe(
      'Tuesday 5 January 2027 to Wednesday 6 January 2027, all day'
    )
  })
})
