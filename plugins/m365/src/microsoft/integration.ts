/**
 * A person's own Microsoft account, work or personal, for agents: they sign in once, and an admin
 * chooses which products people may use.
 *
 * - **Ownership is the person's**, so nobody without an account of their own reaches one, the
 *   organisation's directory sync (`../integration.ts`) included.
 * - **`common`** is the address that takes both kinds of account. `offline_access` is asked for here
 *   and not on a product, because Microsoft grants it and never names it in its answer.
 * - **Unhealthy means the account**, so `health` asks only who it is: a person with no OneDrive, or a
 *   file search that fails, says nothing about the sign-in.
 */

import { type Tool, type ToolCtx, toolCtx } from '@rocketflare/kit-sdk/ai'
import {
  defineIntegration,
  type IntegrationClient,
  type IntegrationHealth,
  type IntegrationProduct,
  oauth2Auth,
} from '@rocketflare/kit-sdk/integrations'
import { MICROSOFT_ID } from '../contracts/index'
import { GRAPH_ORIGIN, LOGIN_ORIGIN } from '../graph'
import { MICROSOFT_ICON } from '../icon'
import { CALENDAR, calendarTools } from './calendar'
import { FILES, fileTools } from './files'
import type { Client } from './graph'
import { MAIL, mailTools } from './mail'

const product = (
  about: Omit<IntegrationProduct, 'tools'>,
  tools: (ctx: ToolCtx, client: Client) => Tool[]
): IntegrationProduct => ({ ...about, tools: (ctx, client) => tools(toolCtx(ctx), client) })

const whoAmI = (client: Pick<IntegrationClient, 'fetch'>) =>
  client.fetch(`${GRAPH_ORIGIN}/v1.0/me?$select=id,mail,userPrincipalName`)

export const microsoftIntegration = defineIntegration({
  id: MICROSOFT_ID,
  title: 'Microsoft 365',
  description:
    'Use your own Microsoft account in chat. If Microsoft says an administrator must approve this app, ask whoever runs Microsoft at your organisation.',
  icon: MICROSOFT_ICON,
  hosts: [new URL(LOGIN_ORIGIN).hostname, new URL(GRAPH_ORIGIN).hostname],
  ownership: 'user',
  auth: [
    oauth2Auth({
      // Somebody signed in to several accounts picks one, rather than getting whichever is first.
      authorizeUrl: `${LOGIN_ORIGIN}/common/oauth2/v2.0/authorize?prompt=select_account`,
      tokenUrl: `${LOGIN_ORIGIN}/common/oauth2/v2.0/token`,
      scopes: ['openid', 'email', 'offline_access', 'User.Read'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'M365_CLIENT_ID', clientSecretKey: 'M365_CLIENT_SECRET' },
    }),
  ],
  products: {
    calendar: product(CALENDAR, calendarTools),
    mail: product(MAIL, mailTools),
    files: product(FILES, fileTools),
  },
  async identify(client) {
    const res = await whoAmI(client)
    if (!res.ok) return {}
    const me = (await res.json()) as {
      id?: string
      mail?: string | null
      userPrincipalName?: string
    }
    const label = me.mail ?? me.userPrincipalName
    return { ...(label && { label }), ...(me.id && { externalAccountId: me.id }) }
  },
  async health(client): Promise<IntegrationHealth> {
    const { ok, status } = await whoAmI(client)
    if (ok) return { ok }
    if (status === 401 || status === 403) {
      return {
        ok: false,
        code: 'microsoft_refused',
        message: 'Microsoft no longer accepts this sign-in. Connect the account again.',
        needsReconnect: true,
      }
    }
    return {
      ok: false,
      code: 'microsoft_unavailable',
      message: 'Microsoft did not answer as expected. Try again in a moment.',
    }
  },
})
