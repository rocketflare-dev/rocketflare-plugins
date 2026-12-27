/**
 * How a Google product's tools are declared. A tool that changes something starts on Needs approval,
 * and Settings says so: Google's own servers ask the person before most changes, but not before
 * every one. Where Google asks too, its question comes next. An admin who wants only Google's sets
 * the tool to Always allow, which means that in chat and in an agent run alike.
 */
import type { McpIntegrationTool } from '@rocketflare/kit-sdk/integrations'

/** Tools that only read: they run without asking while Google says they only read. */
export const reads = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, reads: true }))

/** Tools that change something: a person approves each call, until an admin chooses Always allow. */
export const changes = (...names: string[]): McpIntegrationTool[] =>
  names.map(name => ({ name, approval: 'ask' }))

/**
 * {@link changes} that reach other people: a person reads `warning` before Always allow. Google asks
 * too before most of these, but not all, so its question is not what the warning can lean on.
 */
export const reachesPeople = (warning: string, ...names: string[]): McpIntegrationTool[] =>
  changes(...names).map(tool => ({ ...tool, alwaysAllowWarning: warning }))

export const scope = (name: string) => `https://www.googleapis.com/auth/${name}`
