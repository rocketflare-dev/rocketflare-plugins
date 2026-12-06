/**
 * The two tools one `tools` call offers. Not exported from the server entry: nothing outside this
 * plugin builds them, and the entry is what other units may call (kit 0.48.0 checks every function
 * there for `definePublic`).
 */
import type { Tool, ToolCtx } from '@rocketflare/kit-sdk/ai'
import type { EnabledSearch } from '../services/settings'
import { fetchPageTool } from './fetch-page'
import { type WebToolDeps, webSearchTool } from './web-search'

/** Unbound `fetch` throws "Illegal invocation" on Workers once it is called as a method. */
const boundFetch: WebToolDeps['fetch'] = (input, init) => fetch(input, init)

/**
 * The two tools for one `tools` call. Which URLs `fetch_page` may read is not decided here: its
 * source rule (`egressGuard`) names the person's own URLs and `web_search`'s results, and the kit
 * judges every call against the run's or the chat's own transcript.
 */
export function webTools(
  ctx: ToolCtx,
  search: EnabledSearch,
  fetch: WebToolDeps['fetch'] = boundFetch
): Tool[] {
  const deps: WebToolDeps = { fetch }
  return [webSearchTool(ctx, search, deps) as Tool, fetchPageTool(ctx, search, deps) as Tool]
}
