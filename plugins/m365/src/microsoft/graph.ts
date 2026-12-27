/**
 * Microsoft Graph as one person, for the tools of `microsoft`.
 *
 * **`/me` and nothing else.** An id in a tool's input may have come from a mail or a file name, and a
 * link from Graph's own answer, so neither may take a call anywhere else: a path is built only by
 * {@link path}, which encodes what it is given, and {@link meUrl} checks the finished address, page
 * links included.
 */
import {
  type IntegrationClient,
  IntegrationError,
  type IntegrationErrorCode,
} from '@rocketflare/kit-sdk/integrations'
import { z } from 'zod'
import { GRAPH_ORIGIN } from '../graph'

export type Client = Pick<IntegrationClient, 'fetch'>

const ME = '/v1.0/me'

/** What went wrong, as the model and the person may read it. `hint` says what to do. */
export class MicrosoftError extends Error {
  constructor(
    readonly code: string,
    readonly hint: string
  ) {
    super(hint)
    this.name = 'MicrosoftError'
  }
}

/** An id as Graph gives one: never a dot, a slash or a percent sign, so it cannot be a path. */
export const idSchema = z
  .string()
  .max(1_000)
  .regex(/^[A-Za-z0-9_=!+-]+$/, 'An id exactly as an earlier answer gave it')

const outside = () =>
  new MicrosoftError('refused_address', 'That is not an address in this person’s own account.')

/** path`/messages/${id}`: a path under `/me`, each value encoded as one segment. */
export function path(strings: TemplateStringsArray, ...values: readonly string[]): string {
  return String.raw({ raw: strings }, ...values.map(encodeURIComponent))
}

/** The address of a path under `/me`, or of a page link Graph sent; refuses every other. */
export function meUrl(target: string): URL {
  const text = target.startsWith('https://') ? target : `${GRAPH_ORIGIN}${ME}${target}`
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw outside()
  }
  const { origin, pathname } = url
  const mine = pathname === ME || pathname.startsWith(`${ME}/`)
  // `..` is resolved by now, so a path that climbed is caught by `mine`; an encoded one is not.
  if (origin !== GRAPH_ORIGIN || url.username || url.password || !mine) throw outside()
  if (/%(2e|2f|5c|25)/i.test(pathname) || pathname.includes('//')) throw outside()
  return url
}

/** What a call is for, as the person knows it: the words of its failures. */
export type Product = 'calendar' | 'mail' | 'files'

const LIMIT_MS: Record<Product, number> = {
  calendar: 15_000,
  mail: 15_000,
  // OneDrive answered in up to 22 seconds when tried.
  files: 28_000,
}

export interface Call {
  readonly product: Product
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  readonly query?: Readonly<Record<string, string>>
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, string>>
  /** Less than the product's own limit. */
  readonly timeoutMs?: number
}

const CLIENT_FAILURES: Partial<Record<IntegrationErrorCode, string>> = {
  rate_limited: 'Microsoft is limiting requests for this account. Try again in a few minutes.',
  needs_reconnect:
    'Microsoft no longer accepts this sign-in. The person reconnects it under My connections.',
  response_too_large: 'Microsoft’s answer was too large to read. Ask for less.',
}

const NOT_FOUND: Record<Product, string> = {
  calendar: 'Not found in this person’s calendar. List the events again for a current id.',
  mail: 'Not found in this person’s mailbox. Search again for a current id.',
  files: 'Not found in this person’s own OneDrive. They may have none, or the file is gone.',
}

/** A write that got no answer may have happened all the same. */
const unknownOutcome = () =>
  new MicrosoftError(
    'unknown_outcome',
    'Microsoft did not answer, so this may or may not have happened. Look before trying again, and tell the person.'
  )

async function failure(res: Response, { product, method = 'GET' }: Call): Promise<MicrosoftError> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null
  const code = String(body?.error?.code ?? '')
  if (/MailboxNotEnabled|MailboxNotSupported|MailboxNotHosted/i.test(code)) {
    return new MicrosoftError(
      'no_mailbox',
      'This Microsoft account has no Outlook mailbox or calendar.'
    )
  }
  if (res.status === 404) return new MicrosoftError('not_found', NOT_FOUND[product])
  if (res.status === 403) {
    return new MicrosoftError(
      'not_permitted',
      'Microsoft did not allow this for the account. Its organisation may block it: their Microsoft administrator can say.'
    )
  }
  if (res.status >= 500 && method !== 'GET') return unknownOutcome()
  if (res.status >= 500) {
    return new MicrosoftError(
      'microsoft_unavailable',
      'Microsoft had a problem of its own. Try again later.'
    )
  }
  // Graph's own message may quote what it was sent, so only its code is passed on.
  const said = /^[A-Za-z]{1,60}$/.test(code) ? ` (${code})` : ''
  return new MicrosoftError('refused', `Microsoft did not accept the request${said}.`)
}

/** One call as the person. Answers the response, or throws a {@link MicrosoftError}. */
export async function send(client: Client, target: string, call: Call): Promise<Response> {
  const { product, method = 'GET', query, body, headers } = call
  const url = meUrl(target)
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
  const signal = AbortSignal.timeout(call.timeoutMs ?? LIMIT_MS[product])
  let res: Response
  try {
    res = await client.fetch(url, {
      method,
      signal,
      // One product's trouble is not the account's: `health` asks for that on its own.
      countsForHealth: false,
      headers: {
        Accept: 'application/json',
        ...headers,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
  } catch (error) {
    throw inWords(error, call, signal)
  }
  if (!res.ok) throw await failure(res, call)
  return res
}

/** A failure to get an answer at all, in words; an error that is not the network's stays as it is. */
export function inWords(error: unknown, call: Call, signal?: AbortSignal): unknown {
  const code = error instanceof IntegrationError ? error.code : null
  if (signal?.aborted || code === 'timeout' || code === 'request_failed') {
    if ((call.method ?? 'GET') !== 'GET') return unknownOutcome()
    return new MicrosoftError(
      'timeout',
      `Microsoft took too long to answer about ${call.product}. Say so, and offer to try again.`
    )
  }
  const hint = code ? CLIENT_FAILURES[code] : undefined
  return code && hint ? new MicrosoftError(code, hint) : error
}

export async function read<T>(client: Client, target: string, call: Call): Promise<T> {
  const res = await send(client, target, call)
  try {
    return (await res.json()) as T
  } catch (error) {
    // The time limit covers the body too.
    const late = error instanceof DOMException
    throw inWords(error, call, late ? AbortSignal.abort() : undefined)
  }
}

/**
 * Up to `max` rows of a list, following Graph's page links while they stay under `/me`. `more` when
 * there are others, or when a link led anywhere else and was not followed.
 */
export async function list<T>(
  client: Client,
  target: string,
  call: Call,
  max: number
): Promise<{ items: T[]; more: boolean }> {
  const items: T[] = []
  let next: string | undefined = target
  let page = call
  while (next && items.length < max) {
    const answer: { value?: T[]; '@odata.nextLink'?: string } = await read(client, next, page)
    items.push(...(answer.value ?? []))
    next = answer['@odata.nextLink']
    try {
      if (next) meUrl(next)
    } catch {
      return { items: items.slice(0, max), more: true }
    }
    // The link carries the query already.
    page = { ...call, query: undefined }
  }
  return { items: items.slice(0, max), more: items.length > max || Boolean(next) }
}
