import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reachesPeople, reads, scope } from './product'

const SENDS =
  'Mail can contain text written to trick the assistant into sending something. Google asks you before most mail goes out, but not every time.'

/**
 * Filters are left out, reading them too: one can forward or hide mail long after the chat that made
 * it is forgotten, and mail is where an instruction aimed at the assistant is easiest to plant.
 */
export const gmail: McpIntegrationServer = {
  title: 'Gmail',
  url: 'https://gmailmcp.googleapis.com/mcp/v1',
  scopes: [scope('gmail.readonly'), scope('gmail.compose'), scope('gmail.modify')],
  permissions: ['Can read your mail', 'Can write, send, label and bin mail'],
  startsOn: false,
  tools: [
    ...reads(
      'search_threads',
      'get_thread',
      'get_message',
      'list_drafts',
      'get_draft',
      'list_labels'
    ),
    ...reachesPeople(SENDS, 'send_message', 'reply', 'forward'),
    ...changes(
      'create_draft',
      'update_draft',
      'label_thread',
      'unlabel_thread',
      'label_message',
      'unlabel_message',
      'update_message_labels',
      'create_label',
      'update_label',
      'trash_thread',
      'untrash_thread',
      'trash_message',
      'untrash_message',
      'mark_thread_spam',
      'unmark_thread_spam',
      'mark_message_spam',
      'unmark_message_spam'
    ),
  ],
}
