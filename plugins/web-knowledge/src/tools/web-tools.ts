/**
 * The two tools. Building them calls nobody and reads nothing: Settings builds them too, to list
 * them. Whether an organisation is offered them, and each one's Always allow, Needs approval or Off,
 * is the kit's to apply; the provider, its key and the limit are read when a tool runs.
 */
import type { Tool, ToolCtx } from '@rocketflare/kit-sdk/ai'
import type { IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { fetchPageTool } from './fetch-page'
import { webSearchTool } from './web-search'

export function webTools(ctx: ToolCtx, client: IntegrationClient): Tool[] {
  return [webSearchTool(client) as Tool, fetchPageTool(ctx, client) as Tool]
}
