/**
 * What `ServerPlugin.scheduledTasks` registers: the hourly per-organisation fact-table rebuild
 * (`./services/scheduled.ts` says why it is per tenant). Its name and tenancy are read at Worker
 * startup; its body loads on the task's first run (`lazyHandler`, kit 1.2), so the rebuild's code
 * is not part of startup.
 */
import type { ScheduledTask } from '@rocketflare/kit-sdk/jobs'
import { perTenantTask } from '@rocketflare/kit-sdk/jobs'
import { lazyHandler } from '@rocketflare/kit-sdk/units'

export const refreshFactTablesTask: ScheduledTask = perTenantTask(
  'analytics.refreshFactTables',
  lazyHandler(() => import('./services/scheduled'), 'refreshFactTables')
)
