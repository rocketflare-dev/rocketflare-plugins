/**
 * The type registrations this package's own typecheck compiles against, in place of an app's
 * `src/env.ts`: the kit's schema and config (the SDK's names for them), the plugin's tables
 * beside the kit's, and its contract unit, so its job types, events, features and subjects are
 * the closed unions its code is written against. Test-only: no entry exports it, and an app
 * never loads it.
 *
 * The plugins it depends on are registered first: their sources compile under this
 * registry too.
 */
import type { KitConfig, KitSchema } from '@rocketflare/kit-sdk/types'
import type { connectorsShared } from '@rocketflare/plugin-connectors/contracts'
import type * as connectorsTables from '@rocketflare/plugin-connectors/schema'
import type { m365Shared } from './contracts'

declare module '@rocketflare/kit-core/db/client' {
  interface DatabaseRegistry {
    schema: KitSchema & typeof connectorsTables
  }
}

declare module '@rocketflare/kit-core/config/registry' {
  interface ConfigRegistry {
    config: KitConfig
  }
}

declare module '@rocketflare/kit-contracts/registry/registry' {
  interface KitRegistry {
    units: readonly [typeof connectorsShared, typeof m365Shared]
  }
}
