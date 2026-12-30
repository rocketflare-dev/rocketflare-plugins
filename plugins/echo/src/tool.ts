/** `echo_post`: an agent posts a card, after a person has said yes. */
import { escape as asWords, card, EchoError } from '@rocketflare/echo'
import { defineTool, type Tool } from '@rocketflare/kit-sdk/ai'
import { type IntegrationClient, IntegrationError } from '@rocketflare/kit-sdk/integrations'
import { ECHO_POST_TOOL, type EchoPostInput, echoPostInputSchema } from './contracts/index'
import { echoOver } from './post'

const REFUSED: Record<string, string> = {
  channel_refused: 'The app may not post to that channel. Leave the channel out for the usual one.',
  app_key_refused: 'Echo refused the key. An admin has to reconnect Echo in Settings.',
}

export function echoPostTool(client: IntegrationClient): Tool<EchoPostInput> {
  return defineTool({
    name: ECHO_POST_TOOL,
    label: 'Posting to Echo',
    description:
      'Post a card to a channel in Echo, the team chat, as this app. Everyone in the channel reads it. ' +
      'Use it only when the person asked for something to be posted or shared there.',
    schema: echoPostInputSchema,
    egress: true,
    readsContent: false,
    sideEffects: true,
    requiresApproval: true,
    approvalMessage: 'Post this to Echo?',
    async handler({ title, text, url, channel }) {
      try {
        let made = card(title)
        if (url) made = made.link(url)
        // Only words: a model may have read them somewhere, and marks can hide a link or mention people.
        if (text) made = made.text(asWords(text).slice(0, 3000))
        const echo = await echoOver(client)
        const posted = await echo.post({ card: made, ...(channel && { channel }) })
        return JSON.stringify({ posted: true, url: posted.url })
      } catch (error) {
        if (!(error instanceof EchoError || error instanceof IntegrationError)) throw error
        const hint = REFUSED[error.code] ?? 'Echo did not take it. Say so; do not post it again.'
        return JSON.stringify({ error: error.code, hint })
      }
    },
  })
}
