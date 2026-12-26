/**
 * How a Google product's tools are declared. Google's own servers ask the person before most
 * changes, and the kit shows that question in chat, so a tool that changes something starts with no
 * approval of ours in front of it there. Google does not ask before every change, and nobody watches
 * an agent run, so a run asks first whatever Google does, until an admin chooses Always allow for the
 * tool. An admin can set any tool to Needs approval or Off.
 */
import type { McpIntegrationTool } from '@rocketflare/kit-sdk/integrations'

/** Tools that only read: they run without asking while Google says they only read. */
export const reads = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, reads: true }))

/** Tools that change something: Google's own question in chat, and ours first in an agent run. */
export const changes = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, approval: 'never', approvalInRuns: 'ask' }))

export const scope = (name: string) => `https://www.googleapis.com/auth/${name}`
