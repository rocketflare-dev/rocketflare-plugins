/**
 * The plugin's query families. Each root is the same string the server nudges, so a finished sync
 * pass refreshes every open tab without a poll.
 */
import { CONNECTORS_CONNECTIONS_ENTITY, CONNECTORS_EVENTS_ENTITY } from '../contracts/index'

export const connectorsConnectionKeys = {
  all: [CONNECTORS_CONNECTIONS_ENTITY] as const,
  list: () => [CONNECTORS_CONNECTIONS_ENTITY, 'list'] as const,
}

export const connectorsEventKeys = {
  all: [CONNECTORS_EVENTS_ENTITY] as const,
  window: (from: string, to: string) => [CONNECTORS_EVENTS_ENTITY, from, to] as const,
}

export const connectorsQueryKeys = {
  [CONNECTORS_CONNECTIONS_ENTITY]: connectorsConnectionKeys,
  [CONNECTORS_EVENTS_ENTITY]: connectorsEventKeys,
} as const
