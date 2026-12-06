/**
 * The provider contract bound to the kit's own types — what a provider's `search` receives on the
 * server. The contracts module (`./contracts`) carries the same shape generically, because a
 * contracts module may name no server type. Re-exported from the server entry.
 *
 * A plugin registering a provider does NOT import either: it declares an object of this shape under
 * `ServerPlugin.extensions['global-search.providers']`, and the registry validates it at runtime.
 */

import type { AccessScope } from '@rocketflare/kit-sdk/access'
import type {
  Database,
  PluginBindings,
  PluginConfig,
  PluginContext,
} from '@rocketflare/kit-sdk/types'
import type { SearchProviderCtxOf, SearchProviderOf } from './contracts/index'

/**
 * The generic shape, bound to the kit's types, plus what a kit-sdk helper reads off a context:
 * `units` (`listAgents`), `platform` (`searchKnowledge`'s embedder) and `actor` (who reads). A
 * provider that declares only the generic shape still type-checks: it is handed more, not less.
 */
export type SearchProviderCtx = SearchProviderCtxOf<
  Database,
  PluginConfig,
  PluginBindings,
  AccessScope
> &
  Pick<PluginContext, 'units' | 'platform' | 'actor'>
export type SearchProvider = SearchProviderOf<SearchProviderCtx>
