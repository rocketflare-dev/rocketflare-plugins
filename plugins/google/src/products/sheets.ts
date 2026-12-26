import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { changes, reads, scope } from './product'

export const sheets: McpIntegrationServer = {
  title: 'Sheets',
  url: 'https://sheetsmcp.googleapis.com/mcp/v1',
  scopes: [scope('spreadsheets')],
  permissions: ['Can read and change your spreadsheets'],
  startsOn: false,
  tools: [
    ...reads('get_spreadsheet', 'get_values'),
    ...changes(
      'append_values',
      'update_values',
      'update_formulas',
      'insert_dimension',
      'copy_sheet_to_another_spreadsheet',
      'batch_clear_values',
      'update_spreadsheet'
    ),
  ],
}
