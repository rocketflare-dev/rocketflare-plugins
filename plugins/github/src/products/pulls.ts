import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, toolset } from './product'

export const pulls: McpIntegrationServer = {
  title: 'Pull requests',
  url: toolset('pull_requests'),
  permissions: [
    'Can read and search pull requests, with their changes and reviews',
    'Can open, change, review and merge pull requests',
  ],
  startsOn: false,
  tools: [
    ...reads('list_pull_requests', 'search_pull_requests', 'pull_request_read'),
    ...changes(
      'create_pull_request',
      'update_pull_request',
      'update_pull_request_branch',
      'merge_pull_request',
      'pull_request_review_write',
      'add_comment_to_pending_review',
      'add_reply_to_pull_request_comment'
    ),
  ],
}
