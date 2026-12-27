/** The provider the sync reads through: Microsoft Graph, or a test's own vendor. */
import { m365Provider } from './graph-provider'
import type { ConnectorProvider } from './provider-contract'

let override: ConnectorProvider | null = null

export const syncProvider = (): ConnectorProvider => override ?? m365Provider

/** Tests only: sync through `provider` until it is put back with `null`. */
export function setSyncProviderForTests(provider: ConnectorProvider | null): void {
  override = provider
}
