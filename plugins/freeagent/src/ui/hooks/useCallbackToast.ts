/**
 * FreeAgent's approval redirect lands on Settings → FreeAgent with the outcome in the query
 * (`?connected=freeagent` or `?connectError=`): say it once as a toast, then drop it from the
 * address bar.
 */

import { showToast } from '@rocketflare/kit-sdk/ui-kit'
import { useEffect } from 'react'

const CONNECT_ERRORS: Record<string, string> = {
  access_denied: 'FreeAgent access was not granted.',
  approval_failed: 'FreeAgent did not approve the connection.',
  missing_code: 'FreeAgent sent no approval code. Try again.',
  not_configured: 'This deployment has no FreeAgent app configured.',
  code_expired: 'The approval expired before it was used. Try again.',
  exchange_failed: 'Completing the connection with FreeAgent failed. Try again.',
}

export function useCallbackToast() {
  useEffect(() => {
    const url = new URL(window.location.href)
    const connected = url.searchParams.get('connected')
    const error = url.searchParams.get('connectError')
    if (connected !== 'freeagent' && !error) return
    if (connected === 'freeagent')
      showToast('FreeAgent connected. The first sync has started.', 'success')
    if (error) showToast(CONNECT_ERRORS[error] ?? `Connecting failed (${error}).`, 'error')
    url.searchParams.delete('connected')
    url.searchParams.delete('connectError')
    window.history.replaceState(null, '', url.toString())
  }, [])
}
