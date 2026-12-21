/**
 * The provider registry: everything installed plugins contributed under
 * `extensions['global-search.providers']`, validated.
 *
 * The kit's rule for a cross-plugin registry is that the OWNING plugin narrows with zod and fails
 * loudly, so a registration that does not parse is an error naming who contributed under the key
 * and what is wrong — never a provider that silently does not appear. Three rules beyond the
 * schema:
 *
 * - a provider id is `<plugin id>:<list>`, and the plugin half must be one of the plugins that
 *   contributed (a plugin cannot register a list in another's name);
 * - provider ids are unique;
 * - a kind belongs to ONE provider, so its label, badge and tone have one owner.
 *
 * Read from the CALLER'S context (`extensions(ctx, key)` over `ctx.units`), never at module scope,
 * and memoised per unit list: contributions are module-scope constants, and the list is the app's
 * `kit.units`, the same array for every invocation of an isolate.
 */

import type { PluginContext } from '@rocketflare/kit-sdk/types'
import { extensionSources, extensions } from '@rocketflare/kit-sdk/units'
import {
  SEARCH_PROVIDER_ID_RE,
  SEARCH_PROVIDERS_EXTENSION,
  searchProviderRegistrationSchema,
} from '../contracts/index'
import type { SearchProvider } from '../types'

export class InvalidSearchProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidSearchProviderError'
  }
}

function describe(value: unknown): string {
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return `'${value.id}'`
  }
  return 'an entry with no id'
}

/**
 * Validate every contribution, in order. `sources` are the plugin ids that contributed under the
 * key (`extensionSources`). Throws `InvalidSearchProviderError` on the first problem. Pure.
 */
export function buildRegistry(
  contributions: readonly unknown[],
  sources: readonly string[]
): SearchProvider[] {
  const from = sources.length > 0 ? sources.join(', ') : 'no plugin'
  const fail = (what: string): never => {
    throw new InvalidSearchProviderError(
      `global-search: refused a registration under '${SEARCH_PROVIDERS_EXTENSION}' (contributed by ${from}): ${what}`
    )
  }
  const providers: SearchProvider[] = []
  const ids = new Set<string>()
  const kindOwner = new Map<string, string>()
  contributions.forEach((entry, index) => {
    const parsed = searchProviderRegistrationSchema.safeParse(entry)
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map(i => `${i.path.length > 0 ? i.path.join('.') : '(root)'}: ${i.message}`)
        .join('; ')
      fail(`entry ${index} (${describe(entry)}) — ${issues}`)
      return
    }
    const provider = entry as SearchProvider
    const pluginId = SEARCH_PROVIDER_ID_RE.exec(provider.id)?.[1] ?? ''
    if (!sources.includes(pluginId)) {
      fail(
        `provider '${provider.id}' is namespaced '${pluginId}', which is not a plugin that registered providers`
      )
    }
    if (ids.has(provider.id)) fail(`provider '${provider.id}' is registered twice`)
    ids.add(provider.id)
    for (const { kind } of provider.kinds) {
      const owner = kindOwner.get(kind)
      if (owner) fail(`kind '${kind}' is declared by both '${owner}' and '${provider.id}'`)
      kindOwner.set(kind, provider.id)
    }
    providers.push(provider)
  })
  return providers
}

/** What the registry reads: the units of the invocation at hand (any context has them). */
export type ProvidersCtx = Pick<PluginContext, 'units'>

/** Contributions a test adds after the installed ones; read at call time like the rest. */
interface ExtraProviders {
  contributions: readonly unknown[]
  sources: readonly string[]
}
let extra: ExtraProviders | null = null

/**
 * **Tests only.** Adds `next`'s contributions (and the plugin ids they claim to come from) after
 * the installed ones, read at every call, so a test registers third-party providers without
 * mocking the kit's units and shares the host's `api` registry. `null` removes them.
 */
export function setExtraProvidersForTests(next: ExtraProviders | null): void {
  extra = next
}

/** Per unit list; a list whose registration does not parse is never cached, so it throws again. */
const cache = new WeakMap<object, SearchProvider[]>()

/**
 * Every provider the context's units contribute, validated. Throws loudly on a bad registration.
 * Test extras (`setExtraProvidersForTests`) bypass the cache while set.
 */
export function installedProviders(ctx: ProvidersCtx): SearchProvider[] {
  if (extra) {
    return buildRegistry(
      [...extensions(ctx, SEARCH_PROVIDERS_EXTENSION), ...extra.contributions],
      [...extensionSources(ctx, SEARCH_PROVIDERS_EXTENSION), ...extra.sources]
    )
  }
  const hit = cache.get(ctx.units)
  if (hit) return hit
  const providers = buildRegistry(
    extensions(ctx, SEARCH_PROVIDERS_EXTENSION),
    extensionSources(ctx, SEARCH_PROVIDERS_EXTENSION)
  )
  cache.set(ctx.units, providers)
  return providers
}

/**
 * The knowledge-base sources some installed provider claims as its own records (`claimsSources`).
 * The documents provider leaves them out; an app's own document search may do the same.
 */
export function claimedSources(ctx: ProvidersCtx): Set<string> {
  return new Set(installedProviders(ctx).flatMap(p => p.claimsSources ?? []))
}
