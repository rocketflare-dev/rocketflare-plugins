/**
 * The header's "I'm stuck" path (`UiPlugin.header`, placement `end`): a `?` button — and the `?`
 * key, when nobody is typing — that opens "Ask the Guide" in a right-hand slide-over floating over
 * the page. On `/guide` itself it focuses the reader's own Ask pane instead. The chat body is its
 * own lazy chunk: this control is in the top bar on every page.
 */
import { BookOpenIcon, QuestionMarkCircleIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { GUIDE_PATH } from '@rocketflare/shared/plugins/guide/index'
import { lazy, Suspense, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LoadingIndicator } from '@/plugins/api/ui'
import { useGuidePanelFocus, useGuideShortcut } from '../hooks/useGuideHeaderPanel'
import { guideConversation, useGuideConversation } from '../lib/conversation'

const GuideChat = lazy(() => import('../components/GuideChat'))

export default function GuideHeaderButton() {
  const { panelOpen } = useGuideConversation()
  const { pathname } = useLocation()
  const composerRef = useRef<HTMLTextAreaElement>(null)

  useGuidePanelFocus(panelOpen, composerRef)
  useGuideShortcut()

  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm btn-square"
        onClick={() => guideConversation.summon(pathname)}
        aria-label="Ask the Guide"
        aria-keyshortcuts="?"
        title="Ask the Guide (?)"
      >
        <QuestionMarkCircleIcon className="h-5 w-5" />
      </button>
      {panelOpen && (
        <aside
          aria-label="Ask the Guide"
          className="fixed inset-y-0 right-0 z-50 flex w-[420px] max-w-full flex-col border-l border-base-300 bg-base-100 shadow-xl"
        >
          <div className="flex flex-none items-center justify-between border-b border-base-300 px-4 py-2.5">
            <h2 className="text-sm font-semibold">Ask the Guide</h2>
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-square"
              onClick={() => guideConversation.closePanel()}
              aria-label="Close"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <Suspense fallback={<LoadingIndicator centered />}>
              <GuideChat onNavigate={() => guideConversation.closePanel()} inputRef={composerRef} />
            </Suspense>
          </div>
          <div className="flex-none border-t border-base-300 px-4 py-2.5">
            <Link
              to={GUIDE_PATH}
              onClick={() => guideConversation.closePanel()}
              className="link link-primary inline-flex items-center gap-1.5 text-sm"
            >
              <BookOpenIcon className="h-4 w-4" />
              Open the full guide
            </Link>
          </div>
        </aside>
      )}
    </>
  )
}
