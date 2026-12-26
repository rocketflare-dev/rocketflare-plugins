import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { reads, scope } from './product'

export const contacts: McpIntegrationServer = {
  title: 'Contacts',
  url: 'https://people.googleapis.com/mcp/v1',
  scopes: [scope('contacts.readonly'), scope('directory.readonly'), scope('userinfo.profile')],
  permissions: ["Can look up your contacts, and your organisation's directory"],
  startsOn: false,
  // The directory is a Workspace account's; for a personal one Google answers that there is none.
  tools: reads('search_contacts', 'search_directory_people', 'get_user_profile'),
}
