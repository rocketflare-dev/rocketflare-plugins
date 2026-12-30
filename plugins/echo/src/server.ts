/**
 * `echo`, SERVER entry: one integration, over the messages the app declares
 * (`apps/web/src/plugins/echo/app/messages.ts`). No route, table, page or job of its own.
 */
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { echoShared } from './contracts/index'
import { echoIntegration } from './integration'
import type { EchoMessages } from './messages'

export { type Card, type CardIcon, type CardTone, card, EchoError, escape } from '@rocketflare/echo'
export { type EchoMessages, message } from './messages'
export { type Echo, type EchoContext, echoFor, type Post } from './post'

export const echoEngine = (messages: EchoMessages) =>
  ({
    shared: echoShared,
    integrations: [echoIntegration(messages)],
  }) satisfies ServerPlugin<typeof echoShared>
