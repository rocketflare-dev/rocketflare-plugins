/**
 * How a Google product's tools are declared. Google's own servers ask the person before most
 * changes, and the kit shows that question in chat and in an agent run, so a tool that changes
 * something starts with no approval of ours in front of it: two questions for one change is one too
 * many. Google does not ask before every change, and one it does not question happens at once. An
 * admin can set any tool to Needs approval or Off.
 */
import type { McpIntegrationTool } from '@rocketflare/kit-sdk/integrations'

/** Tools that only read: they run without asking while Google says they only read. */
export const reads = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, reads: true }))

/** Tools that change something: the only question is Google's own. */
export const changes = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, approval: 'never' }))

export const scope = (name: string) => `https://www.googleapis.com/auth/${name}`
