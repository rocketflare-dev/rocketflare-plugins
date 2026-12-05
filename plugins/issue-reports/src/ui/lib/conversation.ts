/**
 * A report conversation as the page shows it, read entirely from the run: the opening description
 * is its input, each question and its answer is an `ask:<n>` interrupt, each draft and the
 * person's verdict a `review:<n>` one, searches are `step` events.
 */

import {
  type AgentRunInterrupt,
  choicePayloadSchema,
} from '@rocketflare/kit-contracts/ai/interrupts'
import type { AgentRunWithEvents } from '@rocketflare/kit-contracts/registry/agents'
import { agentStepEventDataSchema } from '@rocketflare/kit-contracts/registry/agents'
import { z } from 'zod'
import { ISSUE_REPORT_FILE_CHOICE, issueReportInputSchema } from '../../contracts/index'

export type ConversationItem =
  | { kind: 'reporter'; id: string; at: Date; text: string }
  | { kind: 'agent'; id: string; at: Date; text: string }
  | { kind: 'draft'; id: string; at: Date; title: string; heading: string; body: string }
  | { kind: 'note'; id: string; at: Date; text: string }

const textPayload = z.object({ text: z.string() })

function answerText(interrupt: AgentRunInterrupt): string | null {
  if (interrupt.status !== 'resolved') return null
  if (interrupt.kind === 'input') return textPayload.safeParse(interrupt.payload).data?.text ?? null
  const value = choicePayloadSchema.safeParse(interrupt.payload).data?.value
  if (!value) return null
  return value === ISSUE_REPORT_FILE_CHOICE ? 'Looks good — log it.' : value
}

/** The run, flattened into what was said, in the order it was said. */
export function conversationOf(run: AgentRunWithEvents): ConversationItem[] {
  const items: ConversationItem[] = []
  const input = issueReportInputSchema.safeParse(run.input)
  items.push({
    kind: 'reporter',
    id: 'opening',
    at: run.createdAt,
    text: input.success ? input.data.description : '',
  })
  for (const interrupt of run.interrupts) {
    if (interrupt.spec.kind === 'input') {
      items.push({
        kind: 'agent',
        id: interrupt.id,
        at: interrupt.createdAt,
        text: interrupt.spec.message,
      })
    } else if (interrupt.spec.kind === 'choice') {
      const [heading = '', ...body] = interrupt.spec.message.split('\n\n')
      items.push({
        kind: 'draft',
        id: interrupt.id,
        at: interrupt.createdAt,
        title: interrupt.spec.title ?? 'Draft',
        heading,
        body: body.join('\n\n'),
      })
    }
    const answer = answerText(interrupt)
    if (answer && interrupt.resolvedAt) {
      items.push({
        kind: 'reporter',
        id: `${interrupt.id}:answer`,
        at: interrupt.resolvedAt,
        text: answer,
      })
    } else if (interrupt.status === 'cancelled' || interrupt.status === 'expired') {
      items.push({
        kind: 'note',
        id: `${interrupt.id}:skipped`,
        at: interrupt.resolvedAt ?? interrupt.updatedAt,
        text: interrupt.status === 'expired' ? 'Nobody answered in time.' : 'Skipped.',
      })
    }
  }
  for (const event of run.events) {
    if (event.type !== 'step') continue
    const step = agentStepEventDataSchema.safeParse(event.data)
    if (!step.success || step.data.status !== 'done' || !step.data.key.startsWith('search:'))
      continue
    items.push({
      kind: 'note',
      id: event.id,
      at: event.at,
      text: `${step.data.label}${step.data.detail ? ` — ${step.data.detail}` : ''}`,
    })
  }
  return items.sort((a, b) => a.at.getTime() - b.at.getTime())
}
