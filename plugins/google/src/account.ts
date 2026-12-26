/**
 * Whose Google account signed in, from the `id_token` the sign-in returned. It is read and not
 * verified: the kit took it from Google's token endpoint over TLS a moment before, in answer to a
 * code only this app could spend (OpenID Connect Core 3.1.3.7).
 *
 * The organisation is Google's `hd` claim and nothing else. A personal account has none, though its
 * address may end in any company's domain.
 */
import type { IntegrationAccount } from '@rocketflare/kit-sdk/integrations'
import { decodeJwt } from 'jose'

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

export function googleAccount({ idToken }: { readonly idToken: string }): IntegrationAccount {
  const claims = decodeJwt<{ email?: unknown; hd?: unknown }>(idToken)
  if (!claims.sub || !ISSUERS.includes(claims.iss ?? '')) {
    throw new Error('This is not a Google sign-in')
  }
  return {
    id: claims.sub,
    ...(typeof claims.email === 'string' && { label: claims.email }),
    domain: typeof claims.hd === 'string' && claims.hd ? claims.hd : null,
  }
}
