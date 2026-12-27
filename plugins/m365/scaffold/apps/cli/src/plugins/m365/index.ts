/**
 * `rocketflare m365 …`: the directory sync from a shell. Connecting is the kit's (Settings →
 * Integrations): it is a browser round trip through Microsoft.
 *
 *   rocketflare m365 status [--json]        GET  /api/m365/connections
 *   rocketflare m365 sync [--resource r]    POST /api/m365/connections/:id/sync
 */

import type { CliPlugin, CommandContext } from '@rocketflare/kit-cli/plugins/api'
import {
  CliError,
  EXIT_ERROR,
  formatDate,
  neutralise,
  renderTable,
  requireClient,
} from '@rocketflare/kit-cli/plugins/api'
import {
  M365_ID,
  M365_RESOURCES,
  type M365Resource,
  m365ConnectionListResponseSchema,
  m365Shared,
  syncConnectionResponseSchema,
} from '@rocketflare/plugin-m365/contracts'

export async function runM365Status(ctx: CommandContext): Promise<void> {
  const { data, raw } = await requireClient(ctx).request('GET', '/api/m365/connections', {
    schema: m365ConnectionListResponseSchema,
  })
  ctx.out.data(raw, () => {
    if (data.items.length === 0)
      return 'Not connected. Connect Microsoft 365 directory sync in Settings → Integrations.'
    return data.items
      .map(i =>
        [
          `${neutralise(i.label)}: ${i.state}`,
          `  people ${i.counts.users} (${i.counts.matchedUsers} members) · groups ${i.counts.groups} · calendars ${i.counts.mailboxes} · events ${i.counts.events}`,
          ...(i.problem ? [`  problem: ${neutralise(i.problem)}`] : []),
          renderTable(i.cursors, [
            { header: 'Resource', value: c => c.resource },
            { header: 'Cursors', value: c => String(c.count) },
            {
              header: 'Last synced',
              value: c => (c.lastSyncedAt ? formatDate(c.lastSyncedAt) : 'never'),
            },
            { header: 'Backfilling', value: c => String(c.backfilling) },
            { header: 'Failing', value: c => String(c.failing) },
          ]),
        ].join('\n')
      )
      .join('\n\n')
  })
}

export async function runM365Sync(
  ctx: CommandContext,
  options: { resource?: string }
): Promise<void> {
  if (options.resource && !(M365_RESOURCES as readonly string[]).includes(options.resource)) {
    throw new CliError(`Unknown resource "${options.resource}"`, {
      exitCode: EXIT_ERROR,
      hint: `one of: ${M365_RESOURCES.join(', ')}`,
    })
  }
  const client = requireClient(ctx)
  const { data } = await client.request('GET', '/api/m365/connections', {
    schema: m365ConnectionListResponseSchema,
  })
  const targets = data.items.filter(i => i.state !== 'disconnected')
  if (targets.length === 0) {
    throw new CliError('Nothing is connected', {
      exitCode: EXIT_ERROR,
      hint: 'connect Microsoft 365 directory sync in Settings → Integrations',
    })
  }
  const results: { connection: string; queued: number }[] = []
  for (const connection of targets) {
    const body: { resource?: M365Resource } = options.resource
      ? { resource: options.resource as M365Resource }
      : {}
    const { data: queued } = await client.request(
      'POST',
      `/api/m365/connections/${connection.id}/sync`,
      { body, schema: syncConnectionResponseSchema }
    )
    results.push({ connection: connection.label, queued: queued.queued })
  }
  ctx.out.data(results, () =>
    results.map(r => `${neutralise(r.connection)}: queued ${r.queued} sync job(s)`).join('\n')
  )
}

export const m365Cli: CliPlugin<typeof m365Shared> = {
  shared: m365Shared,
  register(program, action) {
    const root = program.command(M365_ID).description('the Microsoft 365 directory sync (a plugin)')
    root
      .command('status', { isDefault: true })
      .description('the connection, its counts and its sync progress')
      .action(action(ctx => runM365Status(ctx)))
    root
      .command('sync')
      .description('enqueue a sync now')
      .option('--resource <resource>', `only one of: ${M365_RESOURCES.join(', ')}`)
      .action(action((ctx, command) => runM365Sync(ctx, command.opts<{ resource?: string }>())))
  },
}
