/**
 * `m365`, SERVER entry: two integrations (each person's own Microsoft account, and the
 * organisation's directory sync), and the sync's job, hourly cron and grants. The routes are
 * scaffold, attached by the app's `server.ts`.
 */

import { type EventHandler, eventCtx } from '@rocketflare/kit-sdk/emit'
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { M365_SUBJECT, M365_SYNC_JOB, m365Shared } from './contracts/index'
import { m365Integration } from './integration'
import { microsoftIntegration } from './microsoft/integration'
import { handleM365Sync } from './sync/job'
import { enqueueDueSyncsTask, M365_CRON } from './sync/scheduled'
import { requestSync } from './sync/start'

/**
 * A Graph change notification (`./notifications.ts`, turned into an event by the kit) syncs that
 * collection now rather than at the next hourly tick, which stays the fallback. The integration's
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

export const m365Engine = {
  shared: m365Shared,
  integrations: [microsoftIntegration, m365Integration],
  jobHandlers: { [M365_SYNC_JOB]: handleM365Sync },
  scheduledTasks: { [M365_CRON]: [enqueueDueSyncsTask] },
  eventHandlers: [
    syncOnChange('m365.user_changed', 'sync-users-on-change', 'users'),
    syncOnChange('m365.group_changed', 'sync-groups-on-change', 'groups'),
  ],
  /**
   * Over the synced data only. `support` may see that the sync runs and how it is doing, never
   * anybody's calendar; members have no grant, and read their OWN events without one.
   */
  grants: {
    owner: can => can('manage', M365_SUBJECT),
    admin: can => can('manage', M365_SUBJECT),
    support: can => can('read', M365_SUBJECT),
  },
} satisfies ServerPlugin<typeof m365Shared>
