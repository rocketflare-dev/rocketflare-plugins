/**
 * `web-knowledge`, SERVER entry: one integration, declared. The page, the key, its checks, the
 * admin's choice for each tool and the record of each call are the kit's.
 */
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { webKnowledgeShared } from './contracts/index'
import { webIntegration } from './integration'

export const webKnowledgeServer = {
  shared: webKnowledgeShared,
  integrations: [webIntegration],
} satisfies ServerPlugin<typeof webKnowledgeShared>
