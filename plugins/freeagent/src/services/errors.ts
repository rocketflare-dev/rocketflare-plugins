/**
 * FreeAgent's failures, read on the server: the status → code map and the error-body reader.
 *
 * `FreeAgentError` and `isFreeAgentError` live in the contracts (`../contracts/errors.ts`,
 * re-exported by the package's `./server`), because another plugin may test a failure with them
 * and a pure guard needs no organisation; they are re-exported here so the server imports one
 * module.
 */
import { IntegrationError, NotConnectedError } from '@rocketflare/kit-sdk/integrations'
import {
  FREEAGENT_ERROR_CODES,
  FreeAgentError,
  type FreeAgentErrorCode,
  isFreeAgentError,
} from '../contracts/errors'

export { FREEAGENT_ERROR_CODES, FreeAgentError, type FreeAgentErrorCode, isFreeAgentError }

/** What the kit's client throws, by the code a caller of this plugin branches on. */
const KIT_CODES: Partial<Record<IntegrationError['code'], FreeAgentErrorCode>> = {
  not_connected: 'not_connected',
  needs_reconnect: 'needs_reconnect',
  // The app's own id or secret is missing or wrong: reconnecting would not fix it.
  credential_missing: 'unauthorized',
  token_refused: 'unauthorized',
  rate_limited: 'rate_limited',
  token_unavailable: 'network',
  timeout: 'network',
  request_failed: 'network',
}

/** Any failure of a call as a `FreeAgentError`; the kit's messages hold no secret. */
export function asFreeAgentError(err: unknown): FreeAgentError {
  if (err instanceof FreeAgentError) return err
  if (err instanceof IntegrationError) {
    const message = err instanceof NotConnectedError ? err.hint : err.message
    return new FreeAgentError(KIT_CODES[err.code] ?? 'bad_response', message, err.extra)
  }
  return new FreeAgentError(
    'network',
    `FreeAgent did not answer: ${err instanceof Error ? err.message : String(err)}`
  )
}

/** The code an HTTP status maps to, for a response that was not OK. */
export function codeForStatus(status: number): FreeAgentErrorCode {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not_found'
  if (status === 400 || status === 422) return 'validation'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'upstream'
  return 'bad_response'
}

/**
 * FreeAgent's error body, read loosely: `{ errors: { error: { message } } }`,
 * `{ errors: [{ message }] }`, `{ errors: { error: [...] } }`, or OAuth's
 * `{ error, error_description }`. Answers the first human message found, or null.
 */
export function freeagentErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  if (typeof record.error_description === 'string') return record.error_description
  const messages: string[] = []
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || messages.length >= 3) return
    if (typeof value === 'string') return
    if (Array.isArray(value)) {
      for (const v of value) visit(v, depth + 1)
      return
    }
    if (value && typeof value === 'object') {
      const v = value as Record<string, unknown>
      if (typeof v.message === 'string') messages.push(v.message)
      else for (const child of Object.values(v)) visit(child, depth + 1)
    }
  }
  visit(record.errors, 0)
  if (messages.length > 0) return messages.join('; ')
  return typeof record.error === 'string' ? record.error : null
}
