/** Every Google product, in the order the screens show them. Another is its own file and a line here. */
import type { McpIntegrationServer } from '@rocketflare/kit-sdk/integrations'
import { calendar } from './calendar'
import { contacts } from './contacts'
import { docs } from './docs'
import { drive } from './drive'
import { gmail } from './gmail'
import { sheets } from './sheets'
import { slides } from './slides'
import { tasks } from './tasks'

export const products = {
  calendar,
  tasks,
  contacts,
  drive,
  docs,
  sheets,
  slides,
  gmail,
} satisfies Record<string, McpIntegrationServer>
