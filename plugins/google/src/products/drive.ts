import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, scope } from './product'

/**
 * `drive.readonly` reads every file the person can open; `drive.file` changes only files made or
 * opened through this app, so a change to any other is refused by Google. The permission that would
 * lift that, `drive`, is every file's to change and delete, and is not asked for.
 */
export const drive: McpIntegrationServer = {
  title: 'Drive',
  url: 'https://drivemcp.googleapis.com/mcp/v1',
  scopes: [scope('drive.readonly'), scope('drive.file')],
  permissions: [
    'Can find and read the files you can open',
    'Can create files, and change, share or bin the ones it created',
  ],
  startsOn: false,
  tools: [
    ...reads(
      'search_files',
      'list_recent_files',
      'list_shared_drives',
      'get_shared_drive_metadata',
      'get_file_metadata',
      'get_file_permissions',
      'read_file_content'
    ),
    ...changes(
      'create_file',
      'copy_file',
      'update_file',
      'trash_file',
      'share_file',
      'request_access',
      'add_comment_reply',
      'resolve_comment_thread'
    ),
  ],
}
