import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, scope } from './product'

export const slides: McpIntegrationServer = {
  title: 'Slides',
  url: 'https://slidesmcp.googleapis.com/mcp/v1',
  scopes: [scope('presentations')],
  permissions: ['Can read and change your presentations'],
  startsOn: false,
  tools: [
    ...reads('read_presentation', 'read_slide_page', 'read_slide_page_thumbnail'),
    ...changes('update_presentation'),
  ],
}
