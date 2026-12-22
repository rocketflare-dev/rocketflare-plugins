/**
 * The agentic notebook's model seam: drizzle-cube's `LLMProvider` over the kit's chat client.
 *
 * drizzle-cube's agent handler (`handleAgentChat`) runs its own tool loop and takes an
 * `llmProvider` that wins over its built-in anthropic / openai / google providers and needs no API
 * key. This adapter is that provider, written against the kit's provider-neutral `ChatClient`, the
 * one `openChat(...).run` hands the loop: so the notebook runs on the model, key and routing the
 * organisation configured (or the platform's model), never on a vendor SDK of its own. The client
 * `run` hands over records every call's spend and re-checks the budgets itself, so nothing here
 * counts tokens.
 *
 * A call the kit refuses (a cap crossed between turns: the 429 `ai_budget_exceeded` the client
 * throws) surfaces in the handler's own catch, which yields one `error` event with
 * `formatError`'s text and ends the stream. That text says what happened; every other failure gets
 * the generic one, since a provider's own message may carry detail the reader should not see.
 *
 * Pure: no request, no database.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { ChatClient, ChatDelta, ChatParams } from '@rocketflare/kit-sdk/chat'
import type { InternalMessage, LLMProvider, NormalizedEvent } from 'drizzle-cube/server'

type Message = ChatParams['messages'][number]
type Block = Exclude<Message['content'], string>[number]
type ToolDefinition = NonNullable<ChatParams['tools']>[number]

export const NOTEBOOK_MODEL_FAILED =
  'The model could not answer just now. Please try again in a moment.'
export const NOTEBOOK_BUDGET_SPENT =
  "Today's AI budget is spent, so the notebook stopped. Try again tomorrow, or ask an admin to raise the limit."

/**
 * The kit's 429 `ai_budget_exceeded`, by its code: the error class is the kit's, not the SDK's,
 * and a provider's own rate limit (also a 429) is not a spent budget.
 */
function isBudgetRefusal(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === ERROR_CODES.aiBudgetExceeded
}

export function kitChatProvider(client: ChatClient, maxTokens: number): LLMProvider {
  return {
    async createStream(params) {
      const { messages, system } = this.formatMessages(params.messages, params.system)
      return client.stream({
        model: params.model,
        system,
        messages: messages as Message[],
        maxTokens: Math.min(params.maxTokens, maxTokens),
        tools: this.formatTools(params.tools) as ToolDefinition[],
      })
    },

    async *parseStreamEvents(stream) {
      let sawEnd = false
      for await (const delta of stream as AsyncIterable<ChatDelta>) {
        if (delta.type === 'text') {
          yield { type: 'text_delta', text: delta.text } satisfies NormalizedEvent
        } else if (delta.type === 'tool_use') {
          const input =
            delta.input && typeof delta.input === 'object'
              ? (delta.input as Record<string, unknown>)
              : {}
          yield { type: 'tool_use_start', id: delta.id, name: delta.name }
          yield { type: 'tool_use_end', id: delta.id, input }
        } else if (delta.type === 'end') {
          sawEnd = true
          yield {
            type: 'message_meta',
            inputTokens: delta.result.usage.inputTokens,
            outputTokens: delta.result.usage.outputTokens,
            stopReason: delta.result.stopReason,
          }
        }
      }
      if (!sawEnd) yield { type: 'message_meta', stopReason: 'end_turn' }
    },

    formatTools: tools =>
      tools.map(
        (t): ToolDefinition => ({
          name: t.name,
          description: t.description,
          inputSchema: t.parameters as Record<string, unknown>,
        })
      ),

    formatMessages: (messages: InternalMessage[], system: string) => ({
      messages: messages.map(
        (m): Message => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content:
            typeof m.content === 'string'
              ? m.content
              : (m.content as unknown as Block[]).map(
                  (b): Block =>
                    b.type === 'text'
                      ? { type: 'text', text: b.text ?? '' }
                      : b.type === 'tool_use'
                        ? { type: 'tool_use', id: b.id, name: b.name, input: b.input ?? {} }
                        : b
                ),
        })
      ),
      system,
    }),

    formatToolResults: results => ({
      role: 'user',
      content: results.map(r => ({
        type: 'tool_result',
        toolUseId: r.toolUseId,
        content: r.content,
        ...(r.isError ? { isError: true } : {}),
      })),
    }),

    shouldContinue: stopReason => stopReason === 'tool_use',
    isTruncated: stopReason => stopReason === 'max_tokens',
    formatError: err => (isBudgetRefusal(err) ? NOTEBOOK_BUDGET_SPENT : NOTEBOOK_MODEL_FAILED),
  }
}
