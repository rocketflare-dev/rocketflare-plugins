import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, scope } from './product'

export const docs: McpIntegrationServer = {
  title: 'Docs',
  url: 'https://docsmcp.googleapis.com/mcp/v1',
  scopes: [scope('documents')],
  permissions: ['Can read and change your documents'],
  startsOn: false,
  tools: [...reads('read_doc'), ...changes('update_doc')],
}
