/** The messages an app sends to Echo when something happens in it. */
import { EchoError } from '@rocketflare/echo'
import type { EventName, EventPayload } from '@rocketflare/kit-sdk/emit'
import { type IntegrationOutboundWebhook, on } from '@rocketflare/kit-sdk/integrations'
import { echoOver, type Post } from './post'

/** By key, such as `deal_won`. A key is what an admin's switch is stored under: never rename one. */
export type EchoMessages = Readonly<Record<string, IntegrationOutboundWebhook>>

/**
 * One message: the event it follows, its title beside the admin's switch, and what it says.
 *
 * ```ts
 * deal_won: message('deals.won', 'When a deal is won', deal => ({
 *   card: card(deal.name).link(deal.url).status('Won', 'good').field('Value', deal.value),
 * })),
 * ```
 *
 * `write` is given the event and nothing else, so the event must carry every word the message shows,
 * its link included. Where an event holds only ids, listen to it in your domain, read the rows, and
 * emit a second one that says it all.
 *
 * Without a `key` of its own a message is posted once for each event, however often it is retried.
 * With one (`deal-42`) a later event changes the message already there, quietly.
 */
export function message<Name extends EventName>(
  event: Name,
  title: string,
  write: (payload: EventPayload<Name>) => Post
): IntegrationOutboundWebhook {
  return on(
    event,
    title,
    async ({ payload }, { client, deliveryId }) => {
      const echo = await echoOver(client)
      // The kit checked the payload against the event's own contract before this runs.
      try {
        await echo.post({ key: deliveryId, ...write(payload as EventPayload<Name>) })
      } catch (error) {
        // An answer that refuses it is the kit's to judge, by its status: a throw is always tried again.
        if (!(error instanceof EchoError && error.status >= 400)) throw error
      }
    },
    { target: 'admin' }
  )
}
