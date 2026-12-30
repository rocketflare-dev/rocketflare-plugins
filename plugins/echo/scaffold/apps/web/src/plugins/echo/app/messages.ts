/**
 * What this app posts into Echo, and when. This file is the app's own: add a line for each message.
 * An admin turns each one on in Settings → Integrations → Echo; it is off until they do.
 *
 *     import { card, message } from '@rocketflare/plugin-echo/server'
 *
 *     deal_won: message('deals.won', 'When a deal is won', deal => ({
 *       card: card(deal.name).link(deal.url).status('Won', 'good').field('Value', deal.value),
 *     })),
 *
 * The event must carry every word the message shows, its https link too: a message reads no rows.
 * Everyone in the channel reads it, whatever they may open here.
 */
import type { EchoMessages } from '@rocketflare/plugin-echo/server'

export const messages = {} satisfies EchoMessages
