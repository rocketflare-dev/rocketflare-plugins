/**
 * GitHub's products, in the order the screens show them, one toolset of its hosted MCP server each.
 * Only Issues starts on: every tool's description goes with each chat message, and all four products
 * come to about 59,000 characters.
 */
import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { actions } from './actions'
import { issues } from './issues'
import { pulls } from './pulls'
import { repos } from './repos'

export const products = { issues, pulls, repos, actions } satisfies Record<
  string,
  McpIntegrationServer
>
