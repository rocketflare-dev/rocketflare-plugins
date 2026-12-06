/**
 * The header's "Ask the Guide" slide-over behaviour: focus in and back out, and the `?` shortcut.
 */
import { type RefObject, useEffect, useRef } from 'react'
import { guideConversation } from '../lib/conversation'
import { isTypingTarget } from '../lib/keys'

/** Opening puts the caret in the composer; closing hands focus back to where it was summoned. */
export function useGuidePanelFocus(
  panelOpen: boolean,
  composerRef: RefObject<HTMLTextAreaElement | null>
) {
  const returnFocusRef = useRef<HTMLElement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: panelOpen is the trigger; refs are stable
  useEffect(() => {
    if (panelOpen) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      const id = window.setTimeout(() => composerRef.current?.focus(), 50)
      return () => window.clearTimeout(id)
    }
    const back = returnFocusRef.current
    returnFocusRef.current = null
    if (back?.isConnected) back.focus()
  }, [panelOpen])
}

/** `?` opens it from anywhere — never while typing, never with a modifier held. Escape closes. */
export function useGuideShortcut() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && guideConversation.getState().panelOpen) {
        guideConversation.closePanel()
        return
      }
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (isTypingTarget(e.target)) return
      e.preventDefault()
      guideConversation.summon(window.location.pathname)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
