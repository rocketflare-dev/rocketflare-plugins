/**
 * `connectors` — SERVER entry (D34).
 *
 * Read top to bottom: one job, one hourly cron, one CASL subject. The routes (status, the synced
 * data) are scaffold, behind the `connectors` flag. The connection itself — consent, credentials,
 * refresh, health — is the kit's (`kit:integrations`, Settings → Integrations); this plugin syncs
 * through it. No provider lives here — `m365` and, later,
 * `google-workspace` contribute theirs through `extensions`, which is why this file also publishes
 * `connectorExtensions` and the provider contract: they are part of this plugin's four-entry API,
 * and its semver covers them.
 *
 * The adapters (`jobCtx`, `cronCtx`, `requestCtx`, `publicCtx`) are called once each, at the
 * registration boundaries, and nowhere else.
 */

import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { CONNECTOR_SUBJECT, CONNECTORS_SYNC_JOB, connectorsShared } from './contracts/index'
import { handleConnectorsSync } from './jobs/sync'
import { CONNECTORS_CRON, enqueueDueSyncsTask } from './services/scheduled'

export const connectorsEngine = {
  shared: connectorsShared,
  jobHandlers: { [CONNECTORS_SYNC_JOB]: handleConnectorsSync },
  scheduledTasks: { [CONNECTORS_CRON]: [enqueueDueSyncsTask] },
  /**
   * Additive, over this plugin's own subject. Owners and admins connect and see everything synced;
   * `support` may see that a connection exists and how it is doing, never anybody's calendar;
   * members have no grant at all — they read their OWN events, which needs no subject.
   */
  grants: {
    owner: can => can('manage', CONNECTOR_SUBJECT),
    admin: can => can('manage', CONNECTOR_SUBJECT),
    support: can => can('read', CONNECTOR_SUBJECT),
  },
} satisfies ServerPlugin<typeof connectorsShared>

export {
  type CalendarEventItem,
  type CalendarSource,
  type CalendarWindow,
  CONNECTOR_EXTENSION_KEYS,
  type ConnectionView,
  ConnectorAuthError,
  type ConnectorProvider,
  CursorExpiredError,
  connectorExtensions,
  type DirectoryGroupItem,
  type DirectorySource,
  type DirectoryUserItem,
  RetryLaterError,
  type SourceCtx,
  type SubjectView,
  type SyncPage,
} from './providers'
/**
 * What a PROVIDER plugin imports (D31 decision 6): the contract it implements, the errors it throws
 * to steer the engine, and the helper that builds its `extensions` record.
 */
export { requestSync, startFirstSync } from './services/start'
