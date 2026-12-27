/**
 * `rocketflare freeagent …` — the plugin's CLI half.
 *
 *   rocketflare freeagent status [--json]   GET  /api/freeagent/status
 *   rocketflare freeagent sync [--json]     POST /api/freeagent/sync   (queues a sync; admin)
 */

import type { CliPlugin, CommandContext } from '@rocketflare/kit-cli/plugins/api'
import { formatDate, neutralise, requireClient } from '@rocketflare/kit-cli/plugins/api'
import {
  FREEAGENT_ID,
  freeagentShared,
  freeagentStatusSchema,
  freeagentSyncResponseSchema,
} from '@rocketflare/plugin-freeagent/contracts'

export async function runFreeagentStatus(ctx: CommandContext): Promise<void> {
  const { data, raw } = await requireClient(ctx).request('GET', '/api/freeagent/status', {
    schema: freeagentStatusSchema,
  })
  const connection = {
    connected: 'connected',
    needs_reconnect: 'needs reconnecting (Settings → Integrations)',
    disconnected: 'disconnected; the books below are as last copied',
    turned_off: 'turned off (Settings → Integrations)',
    none: 'not connected (Settings → Integrations)',
  }[data.status ?? 'none']
  ctx.out.data(raw, () =>
    [
      `Environment:   ${data.connectionEnvironment ?? data.environment}`,
      `Connection:    ${connection}`,
      `Company:       ${neutralise(data.companyName ?? '-')}${data.companyCurrency ? ` (${neutralise(data.companyCurrency)})` : ''}`,
      `Last sync:     ${formatDate(data.lastSyncAt)}`,
      `Mirrored:      ${data.counts.transactions} transactions (${data.counts.unexplained} unexplained), ${data.counts.invoices} invoices, ${data.counts.bills} bills`,
      ...(data.lastError
        ? [`Last error:    ${neutralise(data.lastError)} (${formatDate(data.lastErrorAt)})`]
        : []),
    ].join('\n')
  )
}

export async function runFreeagentSync(ctx: CommandContext): Promise<void> {
  const { data, raw } = await requireClient(ctx).request('POST', '/api/freeagent/sync', {
    schema: freeagentSyncResponseSchema,
  })
  ctx.out.data(raw, () => `Sync queued (job ${neutralise(data.jobId)}).`)
}

export const freeagentCli: CliPlugin<typeof freeagentShared> = {
  shared: freeagentShared,
  register(program, action) {
    const root = program.command(FREEAGENT_ID).description('FreeAgent accounting (a plugin)')
    root
      .command('status', { isDefault: true })
      .description('show the connection, company and last sync')
      .action(action(ctx => runFreeagentStatus(ctx)))
    root
      .command('sync')
      .description('queue a sync of the FreeAgent books now')
      .action(action(ctx => runFreeagentSync(ctx)))
  },
}
