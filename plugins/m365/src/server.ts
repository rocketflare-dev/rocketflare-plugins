/**
 * `m365` — SERVER entry (D34).
 *
 * One line of substance: the Microsoft 365 provider, contributed to the `connectors` plugin through
 * `extensions`. No mounts (the consent callback is `connectors`' public mount, parameterised by
 * provider id), no jobs, no cron, no tables — every row a sync writes belongs to `connectors`.
 * That is why `plugin.json` REQUIRES `connectors` and `package.json` depends on its package:
 * installed alone, this would contribute to a registry nobody reads.
 */

import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { connectorExtensions } from '@rocketflare/plugin-connectors/server'
import { m365Shared } from './contracts/index'
import { m365Provider } from './provider'

/**
 * The contract and its typed builder come from `connectors`' provider entry
 * (`@rocketflare/plugin-connectors/server`), the one module of that package a provider imports.
 * `connectors` reads the contribution from each caller's context (`ctx.units`), never at module
 * scope, so building it here is safe.
 */
export const m365Server = {
  shared: m365Shared,
  extensions: connectorExtensions({ providers: [m365Provider] }),
} satisfies ServerPlugin<typeof m365Shared>
