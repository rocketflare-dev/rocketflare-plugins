/**
 * Posting into Echo with an organisation's connection. The words are `@rocketflare/echo`'s; every
 * request goes through the kit's client, which pins it to the address the admin gave, attaches the
 * app's key and records the call.
 */
import { createEcho, type Echo, EchoError, type Post } from '@rocketflare/echo'
import {
  type IntegrationClient,
  IntegrationError,
  type IntegrationHealth,
} from '@rocketflare/kit-sdk/integrations'
import { ECHO_ID } from './contracts/index'

/** What the connection's form holds: `channel` is where a post goes that names none. */
interface EchoCredentials {
  readonly apiKey?: string
  readonly channel?: string
}

const channelOf = (name: string) => name.trim().replace(/^#/, '')

/** Echo, over one connection. Throws the client's `IntegrationError` or an `EchoError`; neither holds the key. */
export async function echoOver(client: IntegrationClient): Promise<Echo & { channel: string }> {
  if (!client.baseUrl) throw new IntegrationError('base_url_missing', 'Enter the address first')
  const { apiKey = '', channel = '' }: EchoCredentials = await client.credentials()
  // What the kit's client refused: the SDK only sees a call that did not go through.
  let refused: IntegrationError | undefined
  const echo = createEcho({
    url: client.baseUrl,
    key: apiKey,
    fetch: async (input, init) => {
      try {
        return await client.fetch(String(input), init)
      } catch (error) {
        if (error instanceof IntegrationError) refused = error
        throw error
      }
    },
  })
  const call = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (error) {
      if (error instanceof EchoError && error.status === 0 && refused) throw refused
      throw error
    }
  }
  const usual = channelOf(channel)
  return {
    channel: usual,
    post: post =>
      call(echo.post({ ...post, channel: post.channel ? channelOf(post.channel) : usual })),
    remove: (key, options) => call(echo.remove(key, { channel: usual, ...options })),
    me: () => call(echo.me()),
  }
}

/** Any context bound to an organisation: an event's, a cron task's, a tool's. From a job, `{ ...ctx, tenantId }`. */
export interface EchoContext {
  readonly tenantId: string
  readonly integrations: {
    client(target: { integration: string; tenantId: string }): Promise<IntegrationClient>
  }
}

/**
 * Post from your own code, as the app in Echo that this organisation connected:
 *
 * ```ts
 * const echo = await echoFor(ctx)
 * await echo.post({ key: `deal-${deal.id}`, card: card(deal.name).link(url).status('Won', 'good') })
 * ```
 *
 * Give a `key`: posting it again changes the message, so a job that runs twice posts once. Throws
 * `NotConnectedError` where Echo is not connected. A channel's members read what you post, whatever
 * they may open in this app.
 */
export async function echoFor(ctx: EchoContext): Promise<Echo> {
  const { tenantId } = ctx
  return echoOver(await ctx.integrations.client({ integration: ECHO_ID, tenantId }))
}

/** Are the address, the key and the channel right? Run on connecting, on Test, and hourly. */
export async function checkEcho(client: IntegrationClient): Promise<IntegrationHealth> {
  try {
    const echo = await echoOver(client)
    const { channels } = await echo.me()
    if (channels.some(c => c.name === echo.channel || c.id === echo.channel)) return { ok: true }
    return {
      ok: false,
      code: 'channel_refused',
      message: `The app in Echo may not post to a channel called “${echo.channel.slice(0, 80)}”. Add that channel to the app in Echo, or reconnect with another.`,
    }
  } catch (error) {
    if (!(error instanceof EchoError)) throw error
    if (error.status === 401 || error.code === 'bad_key') {
      return {
        ok: false,
        code: 'app_key_refused',
        message: 'Echo refused this key. Make a new one in Echo (Settings, Apps) and reconnect.',
        needsReconnect: true,
      }
    }
    return {
      ok: false,
      code: 'echo_unreachable',
      message:
        'Echo did not answer at this address. Check it is Echo’s own address, then try again.',
    }
  }
}

export type { Echo, Post }
