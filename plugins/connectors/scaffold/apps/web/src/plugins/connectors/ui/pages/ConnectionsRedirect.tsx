/**
 * The address Settings → Connections had. The connection is the kit's now (Settings → Integrations),
 * so anyone arriving by an old link or bookmark is sent there.
 */
import { Navigate } from 'react-router'

export default function ConnectionsRedirect() {
  return <Navigate to="/settings?tab=integrations" replace />
}
