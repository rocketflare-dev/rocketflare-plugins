import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, toolset } from './product'

export const issues: McpIntegrationServer = {
  title: 'Issues',
  url: toolset('issues'),
  permissions: [
    'Can read and search issues, with their comments and labels',
    'Can open and change issues, and comment on them',
  ],
  tools: [
    ...reads(
      'list_issues',
      'search_issues',
      'issue_read',
      'get_label',
      'list_issue_types',
      'list_issue_fields'
    ),
    ...changes(
      'issue_write',
      'add_issue_comment',
      'update_issue_comment',
      'update_issue_status',
      'sub_issue_write'
    ),
  ],
}
