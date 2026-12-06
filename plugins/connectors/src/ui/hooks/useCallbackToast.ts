/**
 * The provider's consent redirect lands on Settings → Connections with the outcome in the query
 * (`?connected=` or `?connectError=`): say it once as a toast, then drop it from the address bar.
 */

import { showToast } from '@rocketflare/kit-sdk/ui-kit'
import { useEffect } from 'react'

/** What the callback's error codes mean to the admin who just clicked through consent. */
const CONNECT_ERRORS: Record<string, string> = {
  invalid_state: 'The connection link expired or was not ours. Start again from this page.',
  consent_not_granted: 'Consent was not granted, so nothing was connected.',
  admin_consent_required: 'An administrator of that organisation has to grant consent.',
  external_tenant_mismatch:
    'This organisation is already connected to a different directory. Disconnect it first.',
  external_tenant_in_use:
    'That organisation is already connected to another workspace on this app.',
  feature_disabled: 'Connections are turned off for this organisation.',
}

export function useCallbackToast() {
  useEffect(() => {
    const url = new URL(window.location.href)
    const connected = url.searchParams.get('connected')
    const error = url.searchParams.get('connectError')
    if (!connected && !error) return
    if (connected) showToast('Connected. The first sync has started.', 'success')
    if (error) showToast(CONNECT_ERRORS[error] ?? `Connecting failed (${error}).`, 'error')
    url.searchParams.delete('connected')
    url.searchParams.delete('connectError')
    window.history.replaceState(null, '', url.toString())
  }, [])
}
