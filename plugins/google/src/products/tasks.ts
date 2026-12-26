import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, scope } from './product'

export const tasks: McpIntegrationServer = {
  title: 'Tasks',
  url: 'https://tasksmcp.googleapis.com/mcp/v1',
  scopes: [scope('tasks')],
  permissions: ['Can see your tasks and task lists', 'Can create, change and delete tasks'],
  startsOn: false,
  tools: [
    ...reads('list_task_lists', 'list_tasks', 'get_task'),
    ...changes(
      'create_task',
      'update_task',
      'complete_task',
      'uncomplete_task',
      'move_task',
      'delete_task',
      'undelete_task',
      'create_task_list',
      'update_task_list'
    ),
  ],
}
