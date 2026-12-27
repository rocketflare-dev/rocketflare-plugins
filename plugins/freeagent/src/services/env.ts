/**
 * Where FreeAgent lives. Sandbox and production are two hosts with the same paths; the integration
 * declares both (`../integration.ts`) and the kit keeps each connection in the one it was made in.
 */
import type { PluginConfig } from '@rocketflare/kit-sdk/types'
import { type FreeAgentEnvironment, freeagentConfigSchema } from '../contracts/index'

export const FREEAGENT_HOSTS: Record<FreeAgentEnvironment, string> = {
  sandbox: 'https://api.sandbox.freeagent.com',
  production: 'https://api.freeagent.com',
}

/** The environment new connections are made in: `FREEAGENT_ENVIRONMENT`, or the sandbox. */
export function configuredEnvironment(config: PluginConfig): FreeAgentEnvironment {
  return freeagentConfigSchema.parse(config).FREEAGENT_ENVIRONMENT
}

/** `fetch` as a caller's test hands it in. */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/**
 * What a caller of the exported services may replace, for its own tests. Absent, every call goes
 * through the kit's client, which is what an app runs.
 */
export interface FreeAgentDeps {
  /** Sends the request in place of the kit's client, with the connection's access token attached. */
  fetch?: FetchLike
  /** No longer called: the kit waits out a rate limit. Still accepted, so 4.x callers compile. */
  sleep?: (ms: number) => Promise<void>
}
