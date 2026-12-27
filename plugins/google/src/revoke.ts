/**
 * Ending a sign-in at Google when it is disconnected here.
 *
 * Google has no narrower way than this: it "removes all OAuth 2.0 scopes previously granted to a
 * project", for every client of that project, whichever token is sent
 * (https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke). So the same
 * person's connection in another organisation of this app ends with it, and asks to be reconnected.
 *
 * A hook and not `revocationUrl`, for one answer: that other connection, and a sign-in Google ended
 * by itself, is `invalid_token` here. There is nothing left to end, so nobody is told it failed.
 */
import type { IntegrationDefinition } from '@rocketflare/kit-sdk/integrations'

type RevokeContext = Parameters<NonNullable<IntegrationDefinition['revoke']>>[0]

export async function endSignIn({
  refreshToken,
  accessToken,
  fetch,
  signal,
}: RevokeContext): Promise<void> {
  const token = refreshToken ?? accessToken
  if (!token) return
  const response = await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
  })
  if (response.ok) {
    void response.body?.cancel().catch(() => {})
    return
  }
  const { error } = (await response.json().catch(() => ({}))) as { error?: unknown }
  if (response.status === 400 && error === 'invalid_token') return
  throw new Error(`Google answered ${response.status}`)
}
