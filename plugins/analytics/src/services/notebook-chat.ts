/**
 * `POST /cubejs-api/v1/agent/chat`: drizzle-cube's agentic notebook, answered by the organisation's
 * own chat model.
 *
 * drizzle-cube's `handleAgentChat` runs the loop; this file supplies what it must not choose:
 *
 * - **the model and its spend**: the route's `openChat` (the kit) checks the unit is open to the
 *   reader, the chat and unit budgets (429 `ai_budget_exceeded`) and that a model resolves (503
 *   `ai_not_configured`) BEFORE the stream opens, so each is the kit's JSON envelope. Inside the
 *   stream, `chat.run` hands over a client that records every call's spend as chat, labelled
 *   `analytics`, and re-checks the budgets before each later call; `kitChatProvider` is the
 *   `llmProvider` over it. No vendor, key or endpoint is named here or sent by the browser.
 * - **a refusal mid-answer**: a cap crossed between two turns is the client's 429, thrown into the
 *   library's loop, which ends the stream with one `error` event saying the budget is spent
 *   (`kitChatProvider`'s `formatError`). A failure outside the loop ends it the same way.
 * - **the tenant**: the cube tools run under the READER's security context (`buildSecurityContext`,
 *   the one `/cubejs-api` uses) over the plugin's one semantic layer, so another organisation's
 *   rows are as unreachable as on every other door.
 * - **the time**: each query the agent runs is limited to `CUBE_STATEMENT_TIMEOUT_MS`, like every
 *   cube request, and the loop to `MAX_TURNS` model turns.
 *
 * The stream outlives the request, so it uses the database client `run` hands over, closed when
 * the loop settles.
 */

import type { OpenedChat } from '@rocketflare/kit-sdk/chat'
import type { DetachedCtx, RequestCtx } from '@rocketflare/kit-sdk/http'
import type { SemanticLayerCompiler } from 'drizzle-cube/server'
import { ANALYTICS_SUBJECT, type NotebookChatRequest } from '../contracts/index'
import { buildSecurityContext } from '../cubes/security'
import { kitChatProvider, NOTEBOOK_MODEL_FAILED } from './agent-provider'
import { CUBE_STATEMENT_TIMEOUT_MS, withStatementTimeout } from './cube-limits'
import { buildSemanticLayer } from './semantic-layer'

export const NOTEBOOK_CHAT_UNIT_ID = 'analytics'
const MAX_TURNS = 12

/** Library methods that run SQL: each one is given a transaction with a statement timeout. */
const SQL_METHODS = new Set([
  'execute',
  'executeMultiCubeQuery',
  'executeQuery',
  'dryRun',
  'dryRunFunnel',
  'dryRunFlow',
  'dryRunRetention',
  'explainQuery',
])

/**
 * The semantic layer for a stream: a view whose SQL-running methods each open their own short
 * transaction with the statement timeout (`withStatementTimeout` is transaction-scoped, and a
 * transaction held across a model's turns would pin a connection), compile on that transaction's
 * handle, and commit. Everything else (metadata, validation) answers from one metadata-only layer.
 */
function limitedLayer(
  detached: DetachedCtx,
  features: RequestCtx['features'],
  streamDb: Parameters<typeof withStatementTimeout>[0]
): SemanticLayerCompiler {
  const base = buildSemanticLayer(detached, streamDb, features)
  return new Proxy(base, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      if (typeof prop === 'string' && SQL_METHODS.has(prop)) {
        return (...args: unknown[]) =>
          withStatementTimeout(
            streamDb,
            CUBE_STATEMENT_TIMEOUT_MS,
            tx =>
              (
                buildSemanticLayer(detached, tx, features) as unknown as Record<
                  string,
                  (...a: unknown[]) => Promise<unknown>
                >
              )[prop]?.(...args) as Promise<unknown>
          )
      }
      return value.bind(target)
    },
  })
}

/** `data: <json>\n\n`, the framing drizzle-cube's notebook client reads. */
function sse(event: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)
}

/**
 * Answer one agent chat request for the caller. `open` is the route's `openChat`, called here
 * after the guard and before the stream, so its 404 / 429 / 503 land as the kit's envelopes.
 */
export async function streamNotebookChatAs(
  ctx: RequestCtx,
  open: () => Promise<OpenedChat>,
  body: NotebookChatRequest
): Promise<Response> {
  ctx.guard('read', ANALYTICS_SUBJECT)
  const chat = await open()
  const { handleAgentChat } = await import('drizzle-cube/server')
  // Read off the request now: the stream body runs after the handler has returned.
  const detached = ctx.detached()
  const features = ctx.features
  const securityContext = buildSecurityContext(detached)
  const logger = ctx.logger

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        await chat.run(async ({ client, db }) => {
          const events = handleAgentChat({
            message: body.message,
            sessionId: body.sessionId,
            history: body.history as never,
            semanticLayer: limitedLayer(detached, features, db),
            securityContext,
            agentConfig: {
              llmProvider: kitChatProvider(client, chat.maxOutputTokens),
              model: chat.model,
              maxTurns: MAX_TURNS,
            },
            apiKey: '',
            systemContext:
              "The data is the signed-in person's own organisation; answer only from it.",
          })
          for await (const event of events) controller.enqueue(sse(event))
        })
      } catch (err) {
        logger.warn({ err }, 'notebook agent chat failed')
        controller.enqueue(sse({ type: 'error', data: { message: NOTEBOOK_MODEL_FAILED } }))
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  })
}
