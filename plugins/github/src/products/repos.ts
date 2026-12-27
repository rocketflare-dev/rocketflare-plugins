import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, toolset } from './product'

/** `delete_repository` is left out: it cannot be undone, and an approval is one press. */
export const repos: McpIntegrationServer = {
  title: 'Repositories',
  url: toolset('repos'),
  permissions: [
    'Can read files, history, branches and releases, and search code',
    'Can add, change and delete files, and create branches, forks and repositories',
  ],
  startsOn: false,
  tools: [
    ...reads(
      'search_repositories',
      'search_code',
      'search_commits',
      'get_file_contents',
      'list_commits',
      'get_commit',
      'list_branches',
      'list_tags',
      'get_tag',
      'list_releases',
      'get_latest_release',
      'get_release_by_tag',
      'list_repository_collaborators'
    ),
    ...changes(
      'create_or_update_file',
      'push_files',
      'delete_file',
      'create_branch',
      'create_repository',
      'fork_repository'
    ),
  ],
}
