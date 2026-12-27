/**
 * How a GitHub product's tools are declared: by name, never "whatever the server lists", so a tool
 * GitHub adds later is not offered, shown or choosable until a release of this plugin declares it.
 */
import type { McpIntegrationTool } from '@rocketflare/kit-sdk/integrations'

/** One toolset of GitHub's hosted MCP server. */
export const toolset = (name: string) => `https://api.githubcopilot.com/mcp/x/${name}`

/** Tools that only read: they start on Always allow, while GitHub too says they only read. */
export const reads = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, reads: true }))

/** Tools that change something: a person approves each call, until an admin or they choose otherwise. */
export const changes = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, approval: 'ask' }))
