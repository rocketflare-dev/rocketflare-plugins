/**
 * FreeAgent as an integration of the kit: one sign-in for the organisation, made by an admin, and
 * every tool this plugin gives an agent. The kit holds the connection, its tokens and their refresh,
 * the admin's choice for each tool, and the card in Settings → Integrations.
 *
 * FreeAgent's sandbox and production are two hosts, so they are two environments: a production token
 * never reaches the sandbox, whatever `FREEAGENT_ENVIRONMENT` says later.
 */
import { toolCtx } from '@rocketflare/kit-sdk/ai'
import {
  defineIntegration,
  type IntegrationClient,
  type IntegrationEnvironment,
  oauth2Auth,
} from '@rocketflare/kit-sdk/integrations'
import { FREEAGENT_ID, FREEAGENT_SYNC_JOB, type FreeAgentEnvironment } from './contracts/index'
import { FREEAGENT_ICON } from './icon'
import { FREEAGENT_HEADERS } from './services/client'
import { FREEAGENT_HOSTS } from './services/env'
import { mapCompany } from './services/mapping'
import { freeagentAgentTools } from './tools/freeagent-tools'

function environment(name: FreeAgentEnvironment): IntegrationEnvironment {
  const baseUrl = FREEAGENT_HOSTS[name]
  return {
    baseUrl,
    hosts: [new URL(baseUrl).hostname],
    oauth: {
      authorizeUrl: `${baseUrl}/v2/approve_app`,
      tokenUrl: `${baseUrl}/v2/token_endpoint`,
    },
  }
}

const company = (client: IntegrationClient) =>
  client.fetch('/v2/company', { headers: FREEAGENT_HEADERS })

export const freeagentIntegration = defineIntegration({
  id: FREEAGENT_ID,
  title: 'FreeAgent',
  icon: FREEAGENT_ICON,
  description:
    "Your company's books: bank transactions, invoices and bills, copied here every hour for your pages and agents.",
  permissions: [
    'Can read your bank transactions, categories, contacts, invoices and bills',
    'Can explain a bank transaction and create a bill',
  ],
  hosts: [],
  environments: {
    configKey: 'FREEAGENT_ENVIRONMENT',
    options: { sandbox: environment('sandbox'), production: environment('production') },
  },
  auth: [
    oauth2Auth({
      // FreeAgent has no scopes: a sign-in may do what the person who approved it may do.
      scopes: [],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: {
        clientIdKey: 'FREEAGENT_CLIENT_ID',
        clientSecretKey: 'FREEAGENT_CLIENT_SECRET',
      },
    }),
  ],
  ownership: 'org',
  async identify(client) {
    const response = await company(client)
    if (!response.ok) return {}
    const { companyId, companyName } = mapCompany(await response.json())
    return {
      ...(companyName && { label: companyName }),
      ...(companyId && { externalAccountId: companyId }),
    }
  },
  async health(client) {
    const response = await company(client)
    if (response.ok) return { ok: true }
    return {
      ok: false,
      code: `status_${response.status}`,
      message: `FreeAgent answered ${response.status}.`,
      needsReconnect: response.status === 401,
    }
  },
  onConnected: ctx =>
    ctx.enqueue({ type: FREEAGENT_SYNC_JOB, payload: { tenantId: ctx.tenantId } }),
  tools: ctx => freeagentAgentTools(toolCtx(ctx)),
})
