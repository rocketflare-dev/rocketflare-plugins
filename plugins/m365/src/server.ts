/**
 * `m365` — SERVER entry (D34).
 *
 * Two lines of substance: the Microsoft 365 integration the kit connects (`integrations`), and the
 * provider contributed to the `connectors` plugin through `extensions`. No mounts (the consent
 * callback is the kit's), no jobs, no cron, no tables — every row a sync writes belongs to
 * `connectors`.
 * That is why `plugin.json` REQUIRES `connectors` and `package.json` depends on its package:
 * installed alone, this would contribute to a registry nobody reads.
 */

import { type EventHandler, eventCtx } from '@rocketflare/kit-sdk/emit'
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { connectorExtensions, requestSync } from '@rocketflare/plugin-connectors/server'
import { m365Shared } from './contracts/index'
import { m365Integration } from './integration'
import { m365Provider } from './provider'

/**
 * A Graph change notification (`./notifications.ts`, turned into an event by the kit) asks
 * `connectors` to sync that collection now: its delta query returns what changed, so the data
 * arrives in seconds rather than at the next hourly tick, which stays the fallback. The integration's
 * events are the kit's (`kit:integrations`), so the names are cast like an `eventTrigger`'s.
 */
const syncOnChange = (event: string, name: string, resource: 'users' | 'groups'): EventHandler =>
  ({
    event,
    name,
    handle: async (...[delivered, ctx]: Parameters<EventHandler['handle']>) => {
      const { connectionId } = delivered.payload as { connectionId?: string }
      if (connectionId) await requestSync(eventCtx(ctx), { connectionId, resource })
    },
  }) as unknown as EventHandler

/**
 * The contract and its typed builder come from `connectors`' provider entry
 * (`@rocketflare/plugin-connectors/server`), the one module of that package a provider imports.
 * `connectors` reads the contribution from each caller's context (`ctx.units`), never at module
 * scope, so building it here is safe.
 */
export const m365Server = {
  shared: m365Shared,
  integrations: [m365Integration],
  extensions: connectorExtensions({ providers: [m365Provider] }),
  eventHandlers: [
    syncOnChange('m365.user_changed', 'sync-users-on-change', 'users'),
    syncOnChange('m365.group_changed', 'sync-groups-on-change', 'groups'),
  ],
} satisfies ServerPlugin<typeof m365Shared>
