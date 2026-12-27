/**
 * The two tools one `tools` call offers. Not exported from the server entry: nothing outside this
 * plugin builds them, and the entry is what other units may call (kit 0.48.0 checks every function
 * there for `definePublic`).
 */
import type { Tool, ToolCtx } from '@rocketflare/kit-sdk/ai'
import type { WebToolModes, WebToolName } from '../contracts/index'
import type { EnabledSearch } from '../services/settings'
import { fetchPageTool } from './fetch-page'
import { type WebToolDeps, webSearchTool } from './web-search'

/** Unbound `fetch` throws "Illegal invocation" on Workers once it is called as a method. */
const boundFetch: WebToolDeps['fetch'] = (input, init) => fetch(input, init)

/**
 * The two tools for one `tools` call. Which URLs `fetch_page` may read is not decided here: its
 * source rule (`egressGuard`) names the person's own URLs and `web_search`'s results, and the kit
 * judges every call against the run's or the chat's own transcript.
 *
 * An admin's choice for each tool is applied here, so every caller gets it: one turned off is never
 * offered, and one on Needs approval stops for a person before its handler runs.
 */
export function webTools(
  ctx: ToolCtx,
  { tools: modes, ...search }: EnabledSearch & { tools: WebToolModes },
  fetch: WebToolDeps['fetch'] = boundFetch
): Tool[] {
  const deps: WebToolDeps = { fetch }
  const built: [WebToolName, Tool, string][] = [
    ['web_search', webSearchTool(ctx, search, deps) as Tool, 'Search the web?'],
    ['fetch_page', fetchPageTool(ctx, search, deps) as Tool, 'Read this web page?'],
  ]
  return built.flatMap(([name, tool, approvalMessage]) => {
    if (modes[name] === 'off') return []
    if (modes[name] === 'allow') return [tool]
    // Declining is an answer the model works with, not a reason to end the run.
    return [{ ...tool, requiresApproval: true, approvalMessage, onReject: 'tell_model' as const }]
  })
}
