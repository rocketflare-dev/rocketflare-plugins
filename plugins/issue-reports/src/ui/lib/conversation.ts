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
import {
  ISSUE_REPORT_FILE_CHOICE,
  ISSUE_REPORT_REVIEW_NOTE,
  issueReportInputSchema,
} from '../../contracts/index'

export type ConversationItem =
  | { kind: 'reporter'; id: string; at: Date; text: string }
  | { kind: 'agent'; id: string; at: Date; text: string }
  | {
      kind: 'draft'
      id: string
      at: Date
      title: string
      heading: string
      body: string
      /** What to know before saying yes, which is not part of what is posted. */
      note: string | null
    }
  | { kind: 'note'; id: string; at: Date; text: string }

const textPayload = z.object({ text: z.string() })

function answerText(interrupt: AgentRunInterrupt): string | null {
  if (interrupt.status !== 'resolved') return null
  if (interrupt.kind === 'input') return textPayload.safeParse(interrupt.payload).data?.text ?? null
  const value = choicePayloadSchema.safeParse(interrupt.payload).data?.value
  if (!value) return null
  return value === ISSUE_REPORT_FILE_CHOICE ? 'Looks good — log it.' : value
}

/** The agent puts its note last, so the last one is it. */
function splitNote(message: string): [string, string | null] {
  const at = message.lastIndexOf(ISSUE_REPORT_REVIEW_NOTE)
  if (at < 0) return [message, null]
  return [message.slice(0, at), message.slice(at + ISSUE_REPORT_REVIEW_NOTE.length)]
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
      const [message, note] = splitNote(interrupt.spec.message)
      const [heading = '', ...body] = message.split('\n\n')
      items.push({
        kind: 'draft',
        id: interrupt.id,
        at: interrupt.createdAt,
        title: interrupt.spec.title ?? 'Draft',
        heading,
        body: body.join('\n\n'),
        note,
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
