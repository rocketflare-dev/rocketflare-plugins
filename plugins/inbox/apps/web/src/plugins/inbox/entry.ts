/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`plugin.json` `entries.server`).
 *
 * Not `public.ts`: in this plugin that name is the readers OTHER plugins call, behind the kill
 * switch, which the server entry (`./index.ts`) re-exports.
 *
 * The manifest sorts every file: the routes (`api/**`), the pages (`ui/pages/**`), the nav, route
 * table and settings tab (`ui/routes.ts`), the CLI commands and the tests that drive the routes are
 * SCAFFOLD — the example an app is handed to rewrite when plugins move into packages. Everything
 * else is ENGINE, the part that becomes the sealed package. A scaffold file imports the engine only
 * from here (or `ui/public.ts`, or the shared contracts), and the engine imports the scaffold only
 * through the two mounts (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check` warns on any other
 * edge.
 *
 * So this file lists what the example is allowed to call: the services a route calls with its
 * context whole, and what the route tests read. Those tests drive the whole pipeline (receive,
 * parse, the consumers, the tools) and set the inbox up through `PUT /api/inbox/settings`, so they
 * are scaffold, and the receive and parse services, the tables they check, the tools and the gated
 * readers (as `inboxPublic`) are listed here for them.
 */
export {
  inboxAttachments,
  inboxLocalPartHolds,
  inboxMessages,
  inboxSettings,
} from './db/schema'
export * as inboxPublic from './public'
export type { InboxConsumer, InboxParsedMessage } from './services/parse'
export { parseMessage, readInboxAttachment } from './services/parse'
export { receiveMessage } from './services/receive'
export {
  deleteInboxMessageAs,
  inboxAttachmentAs,
  inboxMessageAs,
  inboxMessageHtmlAs,
  inboxMessageRawAs,
  inboxSettingsAs,
  listInboxMessagesAs,
  reprocessInboxMessageAs,
  updateInboxSettingsAs,
} from './services/requests'
export {
  GET_INBOX_MESSAGE_TOOL,
  getInboxMessageTool,
  listInboxMessagesTool,
} from './tools/inbox-tools'
