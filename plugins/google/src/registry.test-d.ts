/**
 * The type registrations this package's own typecheck compiles against, in place of an app's
 * `src/env.ts`. Test-only: no entry exports it, and an app never loads it.
 */
import type { KitConfig, KitSchema } from '@rocketflare/kit-sdk/types'
import type { googleShared } from './contracts'

declare module '@rocketflare/kit-core/db/client' {
  interface DatabaseRegistry {
    schema: KitSchema
  }
}

declare module '@rocketflare/kit-core/config/registry' {
  interface ConfigRegistry {
    config: KitConfig
  }
}

declare module '@rocketflare/kit-contracts/registry/registry' {
  interface KitRegistry {
    units: readonly [typeof googleShared]
  }
}
