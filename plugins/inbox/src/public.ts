/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (the package's `./public`).
 *
 * Not the door OTHER units use: that is `./server`, which also re-exports the readers another
 * plugin calls behind the kill switch (`./gated.ts`).
 *
 * The routes (`api/routes.ts`), the pages (`ui/pages/**`), the two assembly files (`server.ts`,
 * `ui.ts`), the CLI commands and the tests that drive the routes are SCAFFOLD, laid into the app as
 * its own files. Everything in this package is ENGINE. A scaffold file imports the engine only from
 * here (or `./ui/public`, `./contracts`, `./schema`), and the engine never imports the scaffold.
 *
 * So this file lists what the routes may call: the services a route calls with its context whole,
 * and what the route tests read. Those tests drive the whole pipeline (receive, parse, the
 * consumers, the tools) and set the inbox up through `PUT /api/inbox/settings`, so the receive and
 * parse services, the tables they check, the tools and the gated readers (as `inboxPublic`) are
 * listed here for them.
 */

export * as inboxPublic from './gated'
export {
  inboxAttachments,
  inboxLocalPartHolds,
  inboxMessages,
  inboxSettings,
} from './schema'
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
