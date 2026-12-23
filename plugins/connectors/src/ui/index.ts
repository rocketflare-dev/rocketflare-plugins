/**
 * `connectors` — the ENGINE, UI half (`./ui`). **Ships in the main bundle**, so it wires and renders
 * nothing: the calendar route and its nav item are scaffold, attached by the scaffold's UI assembly
 * (`apps/web/src/plugins/connectors/ui.ts`) with `withPages`. That file, not this one, is what the UI
 * barrel imports, and nothing here imports it back.
 *
 * **My calendar**, for every member while the flag is on: the events synced from THEIR mailbox. The
 * server returns only their own rows whatever the page asks for. The connection that feeds it is
 * managed in Settings → Integrations (the kit's); `/settings/connections` redirects there.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { connectorsShared } from '../contracts/index'
import { connectorsQueryKeys } from './query-keys'

export const connectorsUiEngine = {
  shared: connectorsShared,
  queryKeys: connectorsQueryKeys,
} satisfies Omit<UiPlugin<typeof connectorsShared>, 'routes'>
