/**
 * What every tool of `microsoft` shares. A tool that changes something waits for a person until they or
 * an admin choose otherwise. In chat they read its card; in an agent run they read its input, so an
 * input names the people, the subject and the time in words, and the handler refuses one that does not
 * match what is there.
 */
import type { Tool, ToolApprovalCard, ToolCallInfo, ToolCtx } from '@rocketflare/kit-sdk/ai'
import { defineTool, isolateName } from '@rocketflare/kit-sdk/ai'
import { allTables } from '@rocketflare/kit-sdk/db'
import { BadRequestError } from '@rocketflare/kit-sdk/errors'
import { NotConnectedError } from '@rocketflare/kit-sdk/integrations'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { MICROSOFT_ID } from '../contracts/index'
import { type Client, MicrosoftError } from './graph'
import { zoneSchema } from './time'

type Answer = Readonly<Record<string, unknown>>

interface Spec<Schema extends z.ZodType> {
  readonly name: string
  readonly title: string
  readonly label: string
  readonly description: string
  readonly schema: Schema
  run(input: z.infer<Schema>, call?: ToolCallInfo): Promise<Answer>
}

async function answered(run: () => Promise<Answer>): Promise<string> {
  try {
    return JSON.stringify(await run())
  } catch (error) {
    if (error instanceof MicrosoftError) {
      return JSON.stringify({ error: error.code, hint: error.hint })
    }
    throw error
  }
}

/** A tool that only reads. What it returns was written by anybody who can send this person mail. */
export function readTool<Schema extends z.ZodType>(spec: Spec<Schema>): Tool {
  return defineTool({
    name: spec.name,
    mcp: { title: spec.title },
    label: spec.label,
    description: spec.description,
    schema: spec.schema as unknown as z.ZodType<z.infer<Schema>>,
    egress: true,
    egressAccepted: 'only Microsoft, about the account the person connected there',
    readsContent: true,
    handler: input => answered(() => spec.run(input)),
  }) as Tool
}

/** A tool that changes something, with what the person reads before they approve it. */
export function writeTool<Schema extends z.ZodType>(
  spec: Spec<Schema> & {
    /** The question where there is no card: an agent run. */
    readonly question: string
    /** What to know before nobody is asked any more. */
    readonly alwaysAllowWarning?: string
    card(input: z.infer<Schema>): Promise<ToolApprovalCard> | ToolApprovalCard
  }
): Tool {
  return defineTool({
    name: spec.name,
    mcp: { title: spec.title },
    label: spec.label,
    description: spec.description,
    schema: spec.schema as unknown as z.ZodType<z.infer<Schema>>,
    egress: true,
    readsContent: true,
    sideEffects: true,
    requiresApproval: true,
    onReject: 'tell_model',
    approvalMessage: spec.question,
    ...(spec.alwaysAllowWarning && { alwaysAllowWarning: spec.alwaysAllowWarning }),
    async approvalCard(input) {
      try {
        return await spec.card(input)
      } catch (error) {
        // The model reads the words of this one, and of no other.
        if (error instanceof MicrosoftError) throw new BadRequestError(error.hint)
        if (error instanceof NotConnectedError) {
          throw new BadRequestError(
            'Their Microsoft 365 account is not connected. They connect it, as M365 MCP, under My connections.'
          )
        }
        throw error
      }
    },
    handler: (input, call) => answered(() => spec.run(input, call)),
  }) as Tool
}

/** The person's own account, for a card: the builder's client works only while a tool runs. */
export const cardClient = (ctx: ToolCtx): Promise<Client> =>
  ctx.integrations.client({ integration: MICROSOFT_ID })

/** A card has ten seconds in all. */
export const CARD_MS = 8_000

/** The zone a tool speaks in: the one it was given, else the organisation's. */
export async function zoneOf(ctx: ToolCtx, given: string | undefined): Promise<string> {
  if (given) return given
  const { tenantSettings } = allTables(ctx.db)
  const [row] = await ctx.db
    .select({ zone: tenantSettings.timezone })
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, ctx.tenantId))
  return row && zoneSchema.safeParse(row.zone).success ? row.zone : 'UTC'
}

export const addressSchema = z.email().max(320)

/** An address as two are compared. */
export const plain = (address: string) => address.trim().toLowerCase()

export function sameAddresses(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a.map(plain))
  const right = new Set(b.map(plain))
  return left.size === right.size && [...left].every(address => right.has(address))
}

/** A person of Microsoft's on a card: the address always, for a name can say anything. */
export const person = (name: string | null | undefined, address: string) =>
  name && plain(name) !== plain(address) ? `${isolateName(name)} (${address})` : address

const PIECE = 1_900

/** Text a card shows whole, in pieces it can hold. */
export function pieces(text: string): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > PIECE) {
    const line = rest.lastIndexOf('\n', PIECE)
    const at = line > PIECE / 2 ? line + 1 : PIECE
    out.push(rest.slice(0, at))
    rest = rest.slice(at)
  }
  return [...out, rest]
}

export const people = (count: number) => (count === 1 ? '1 person' : `${count} people`)

/** `text`, cut at `max`, and whether it was. */
export function cut(text: string, max: number): { text: string; truncated: boolean } {
  return { text: text.slice(0, max), truncated: text.length > max }
}
