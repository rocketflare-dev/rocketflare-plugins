/**
 * How a Google product's tools are declared. Google's own servers ask the person before most
 * changes, and the kit shows that question in chat, so a tool that changes something starts with no
 * approval of ours in front of it: two questions for one change help nobody. It is offered in chat
 * alone, because a question cannot be answered in an agent run. Google does not ask before every
 * change; an admin can set any tool to Needs approval or Off.
 */
import type { McpIntegrationTool } from '@rocketflare/kit-sdk/integrations'

/** Tools that only read: they run without asking while Google says they only read. */
export const reads = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, reads: true }))

/** Tools that change something: in chat, where Google can put its question. */
export const changes = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, approval: 'never', surfaces: ['chat'] }))

export const scope = (name: string) => `https://www.googleapis.com/auth/${name}`
