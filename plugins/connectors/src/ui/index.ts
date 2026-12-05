/**
 * `connectors` — the ENGINE, UI half (`./ui`). **Ships in the main bundle**, so it wires and renders
 * nothing: the calendar route, its nav item and the Connections tab are scaffold, attached by the
 * scaffold's UI assembly (`apps/web/src/plugins/connectors/ui.ts`) with `withPages`. That file, not
 * this one, is what the UI barrel imports, and nothing here imports it back.
 *
 * Two surfaces:
 *
 * - Settings → **Connections**, for anyone who may `read Connector` (owner, admin, support): connect
 *   a provider, watch the sync, disconnect. Read-only without `manage`.
 * - **My calendar**, for every member while the flag is on: the events synced from THEIR mailbox.
 *   The server returns only their own rows whatever the page asks for.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { connectorsShared } from '../contracts/index'
import { connectorsQueryKeys } from './query-keys'

export const connectorsUiEngine = {
  shared: connectorsShared,
  queryKeys: connectorsQueryKeys,
} satisfies Omit<UiPlugin<typeof connectorsShared>, 'routes'>
