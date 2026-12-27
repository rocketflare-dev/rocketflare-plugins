/**
 * The plugin's query families. Each root is the same string the server nudges, so a finished sync
 * pass refreshes every open tab without a poll.
 */
import { M365_CONNECTIONS_ENTITY, M365_EVENTS_ENTITY } from '../contracts/index'

export const m365ConnectionKeys = {
  all: [M365_CONNECTIONS_ENTITY] as const,
  list: () => [M365_CONNECTIONS_ENTITY, 'list'] as const,
}

export const m365EventKeys = {
  all: [M365_EVENTS_ENTITY] as const,
  window: (from: string, to: string) => [M365_EVENTS_ENTITY, from, to] as const,
}

export const m365QueryKeys = {
  [M365_CONNECTIONS_ENTITY]: m365ConnectionKeys,
  [M365_EVENTS_ENTITY]: m365EventKeys,
} as const
