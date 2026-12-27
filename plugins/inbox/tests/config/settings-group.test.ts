/**
 * Where the scaffold, as this release ships it, puts Settings → Inbox. An app may move its own copy, so
 * this reads the package's. As text: the file imports what only an app has.
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const ui = readFileSync(
  new URL('../../scaffold/apps/web/src/plugins/inbox/ui.ts', import.meta.url),
  'utf8'
)

it('is beside the organisation’s own settings, not under Integrations', () => {
  const tab = ui.slice(ui.indexOf('inboxSettingsTabs'))
  // A plugin's tab that names no group is put under Integrations.
  expect(/label: 'Inbox',[\s\S]*?\bgroup: '([^']+)'/.exec(tab)?.[1]).toBe('Workspace')
})
