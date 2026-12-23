/**
 * `m365` — Microsoft 365 as a `connectors` provider (D34). Shared half: the plugin's id and the two
 * secrets its operator sets.
 *
 * There is almost nothing here, deliberately. The connection — the card in Settings → Integrations,
 * its consent, credentials and health — is the kit's (`kit:integrations`), declared by this plugin's
 * `integrations` slot; everything a reader sees of what is synced — the directory, My calendar —
 * belongs to the `connectors` plugin, which this one REQUIRES, and to which `m365` contributes only
 * the conversation with Microsoft Graph, through `extensions`. So it has no routes, no UI and no
 * CLI of its own.
 *
 * `M365_CLIENT_ID` and `M365_CLIENT_SECRET` are the deployment's multi-tenant Entra app (kit
 * `docs/CONNECTORS.md` → "Operator setup"). Both optional: without them the Integrations card says
 * the deployment has no app, and an organisation may still bring its own.
 *
 * **This module never imports a composer at runtime**: it is the contract unit every barrel reads.
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

export const M365_ID = 'm365'

/** The application permissions the admin's consent must grant (Graph `roles`). */
export const M365_REQUIRED_ROLES = ['User.Read.All', 'Group.Read.All', 'Calendars.Read'] as const

export const m365Shared = {
  id: M365_ID,
  label: 'Microsoft 365',
  version: '5.0.0',
  config: {
    M365_CLIENT_ID: z.string().trim().min(1).optional(),
    M365_CLIENT_SECRET: z.string().trim().min(1).optional(),
  },
} as const satisfies SharedPlugin
