/**
 * The reader's hooks: the server reads (through the query options in `../lib/queries`, so the
 * cache keys stay the plugin's own `guide:` families) and the reader's effects. The pages call
 * these and keep only layout and choices.
 */
import type { GuidePageResponse, GuideTocEntry } from '@rocketflare/shared/plugins/guide/index'
import { useQuery } from '@tanstack/react-query'
import { type RefObject, useEffect } from 'react'
import type { SetURLSearchParams } from 'react-router-dom'
import { guideConversation } from '../lib/conversation'
import { guidePageQuery, guideSearchQuery, guideTocQuery } from '../lib/queries'

/** The contents for this reader (and, for an admin, the index state). */
export function useGuideToc() {
  return useQuery(guideTocQuery())
}

/** One page; disabled until a path is chosen. */
export function useGuidePage(path: string) {
  return useQuery(guidePageQuery(path))
}

/** The guide's own search; disabled for a blank query. */
export function useGuideSearch(query: string) {
  return useQuery(guideSearchQuery(query))
}

/** The header's `?` focuses THIS pane while the reader is open, instead of opening the slide-over. */
export function useGuideAskPane(askRef: RefObject<HTMLTextAreaElement | null>) {
  useEffect(() => {
    guideConversation.registerAskPane(() => askRef.current?.focus())
    return () => guideConversation.registerAskPane(null)
  }, [askRef])
}

/** With no page chosen, open the first one (replacing the history entry). */
export function useOpenFirstGuidePage(
  selectedPath: string,
  first: GuideTocEntry | undefined,
  setSearchParams: SetURLSearchParams
) {
  useEffect(() => {
    if (!selectedPath && first) setSearchParams({ path: first.path }, { replace: true })
  }, [selectedPath, first, setSearchParams])
}

/** Once the page is in the DOM, scroll to the cited heading (if any), else to the top. */
export function useScrollToGuideHeading(
  data: GuidePageResponse | undefined,
  heading: string | null,
  bodyRef: RefObject<HTMLDivElement | null>,
  scrollRef: RefObject<HTMLDivElement | null>
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: data/heading are the triggers; refs are stable
  useEffect(() => {
    if (!data) return
    const target = heading ? bodyRef.current?.querySelector(`#${CSS.escape(heading)}`) : null
    if (target) {
      target.scrollIntoView?.({ block: 'start' })
      return
    }
    const el = scrollRef.current
    if (el) el.scrollTop = 0
  }, [data, heading])
}
