/**
 * Google as one integration: a person signs in once, with their own personal or Workspace account,
 * and every product goes through Google's own MCP servers (`./products/`).
 *
 * - **Ownership is the person's.** There is no organisation sign-in: an admin turns Google and its
 *   products on, and connects their own account like anyone else.
 * - **The endpoints are declared.** Google takes no client metadata document and no registration, so
 *   `discover` cannot find a sign-in; the client is the operator's, or an organisation's own.
 * - **One connection, not one per product.** Google ends every grant an account gave a project when
 *   any one of them is revoked (`./revoke.ts`), so a second connection would be ended by the first.
 */
import { defineIntegration, oauth2Auth } from '@rocketflare/kit-sdk/integrations'
import { googleAccount } from './account'
import { GOOGLE_ID } from './contracts/index'
import { GOOGLE_ICON } from './icon'
import { products } from './products/index'
import { endSignIn } from './revoke'

export const googleIntegration = defineIntegration({
  kind: 'mcp',
  id: GOOGLE_ID,
  title: 'Google',
  description: 'Use your own Google account in chat.',
  icon: GOOGLE_ICON,
  hosts: ['oauth2.googleapis.com', ...Object.values(products).map(p => new URL(p.url).hostname)],
  ownership: 'user',
  auth: [
    oauth2Auth({
      // Without `access_type=offline` there is no refresh token and the sign-in ends in an hour;
      // without `prompt=consent` Google gives one only the first time, so a reconnect has none.
      authorizeUrl:
        'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&prompt=consent',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scopes: ['openid', 'email'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: {
        clientIdKey: 'GOOGLE_APPS_CLIENT_ID',
        clientSecretKey: 'GOOGLE_APPS_CLIENT_SECRET',
      },
    }),
  ],
  account: googleAccount,
  revoke: endSignIn,
  servers: products,
})
