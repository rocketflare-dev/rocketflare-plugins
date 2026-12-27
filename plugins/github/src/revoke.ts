/**
 * Ending a sign-in at GitHub when it is disconnected here: that one token and no more. GitHub can also
 * end everything the person ever allowed the app (`/grant`), which would take down the organisation's
 * account when the same person connected it.
 *
 * A fine-grained token has no app to end it with: the person deletes it on GitHub.
 */
import type { IntegrationDefinition } from '@rocketflare/kit-sdk/integrations'

type RevokeContext = Parameters<NonNullable<IntegrationDefinition['revoke']>>[0]

export async function endSignIn({ app, accessToken, fetch, signal }: RevokeContext): Promise<void> {
  if (!app?.clientSecret || !accessToken) return
  const response = await fetch(
    `https://api.github.com/applications/${encodeURIComponent(app.clientId)}/token`,
    {
      method: 'DELETE',
      signal,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Basic ${btoa(`${app.clientId}:${app.clientSecret}`)}`,
        'content-type': 'application/json',
        'user-agent': 'rocketflare-plugin-github',
      },
      body: JSON.stringify({ access_token: accessToken }),
    }
  )
  void response.body?.cancel().catch(() => {})
  // 404 and 422: GitHub no longer knows the token, as after its eight hours. There is nothing to end.
  if (!response.ok && response.status !== 404 && response.status !== 422) {
    throw new Error(`GitHub answered ${response.status}`)
  }
}
