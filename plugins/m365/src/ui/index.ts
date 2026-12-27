/**
 * `m365`, UI half (`./ui`). **Ships in the main bundle**, so it wires and renders nothing: My calendar
 * and its nav item are scaffold, attached by the app's `ui.ts` with `withPages`. Both connections are
 * the kit's, in Settings → Integrations.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { m365Shared } from '../contracts/index'
import { m365QueryKeys } from './query-keys'

export const m365UiEngine = {
  shared: m365Shared,
  queryKeys: m365QueryKeys,
} satisfies Omit<UiPlugin<typeof m365Shared>, 'routes'>
