import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, toolset } from './product'

export const actions: McpIntegrationServer = {
  title: 'Actions',
  url: toolset('actions'),
  permissions: [
    'Can read workflows, their runs and their logs',
    'Can start, run again and cancel workflows, and delete a run’s logs',
  ],
  startsOn: false,
  tools: [
    ...reads('actions_list', 'actions_get', 'get_job_logs'),
    ...changes('actions_run_trigger'),
  ],
}
