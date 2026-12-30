/** `echo`, the shared half: its ids and what the agents' tool takes. */
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

/** The plugin's id and its integration's: the page is `/settings/integrations/echo`. */
export const ECHO_ID = 'echo'

export const ECHO_POST_TOOL = 'echo_post'

export const echoPostInputSchema = z.object({
  title: z.string().trim().min(1).max(200).describe('One line: what happened, or what this is'),
  text: z
    .string()
    .trim()
    .max(3000)
    .optional()
    .describe('More, in a few short lines of plain words'),
  url: z
    .url({ protocol: /^https$/ })
    .max(1000)
    .optional()
    .describe('The https page the title leads to'),
  channel: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Another channel the app may post to, by name. Leave out for the usual one'),
})
export type EchoPostInput = z.infer<typeof echoPostInputSchema>

export const echoShared = {
  id: ECHO_ID,
  label: 'Echo',
  version: '0.1.0',
} as const satisfies SharedPlugin
