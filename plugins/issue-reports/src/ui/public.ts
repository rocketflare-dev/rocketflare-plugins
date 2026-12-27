/**
 * The door the plugin's UI SCAFFOLD (its two pages) reaches its UI ENGINE through
 * (`./ui/public`): the hooks that call the server and own the cache, the
 * conversation read off a run, and the review step's two parts. A page imports them from here,
 * never from `./hooks/`, `./lib/` or `./components/` directly, so the pages can be copied into an
 * app while the engine stays behind. Reached only from lazy pages, so it ships in their chunks,
 * never the main bundle.
 */
export { DraftBody, FilingNotice } from './components/ReportParts'
export { RepositoryPanel, useCanChooseRepository } from './components/RepositoryPanel'
export {
  useAnswerIssueReport,
  useDiscardIssueReport,
  useIssueReport,
  useIssueReportsStatus,
  useMyIssueReports,
  useStartIssueReport,
} from './hooks/useIssueReports'
export { type ConversationItem, conversationOf } from './lib/conversation'
