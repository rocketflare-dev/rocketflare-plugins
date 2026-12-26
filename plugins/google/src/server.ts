/**
 * `google`, SERVER entry: one integration, declared. The card, the sign-in, the sealed credentials,
 * the tool choices and the chat card are all the kit's; this plugin has no route, table, page or job.
 */
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { googleShared } from './contracts/index'
import { googleIntegration } from './integration'

export const googleServer = {
  shared: googleShared,
  integrations: [googleIntegration],
} satisfies ServerPlugin<typeof googleShared>
