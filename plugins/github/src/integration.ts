/**
 * GitHub as one integration, over GitHub's own hosted MCP server (`./products/`).
 *
 * - **Either kind of account.** A person connects their own; an admin may connect one for the
 *   organisation. The kit lends the organisation's to nobody's chat until an admin shares it.
 * - **Two ways in**: signing in to a GitHub App, or a fine-grained token.
 * - **No product has scopes.** What a connection may do is the GitHub App's permissions, or the
 *   token's, within what the account itself may do; GitHub answers a sign-in with an empty `scope`.
 *   `offline_access` is the one it takes: it asks for a sign-in that can be renewed.
 * - **`api.github.com` is a host** so the app's own code can use a connection for GitHub's REST API.
 * - **Health is the kit's**: it opens each product that is on with the account's credential. Listing
 *   tools needs no repository, so a token limited to a few is healthy.
 */
import { apiKeyAuth, defineIntegration, oauth2Auth } from '@rocketflare/kit-sdk/integrations'
import { githubAccount } from './account'
import { GITHUB_ID } from './contracts/index'
import { GITHUB_ICON } from './icon'
import { products } from './products/index'
import { endSignIn } from './revoke'

export const githubIntegration = defineIntegration({
  kind: 'mcp',
  id: GITHUB_ID,
  title: 'GitHub',
  description: 'Work with GitHub issues, pull requests, repositories and Actions in chat.',
  icon: GITHUB_ICON,
  hosts: ['github.com', 'api.github.com', 'api.githubcopilot.com'],
  ownership: 'both',
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      scopes: ['offline_access'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'GITHUB_CLIENT_ID', clientSecretKey: 'GITHUB_CLIENT_SECRET' },
    }),
    apiKeyAuth({
      fields: [
        {
          name: 'token',
          label: 'Fine-grained token',
          secret: true,
          help: 'Made on GitHub under Settings, Developer settings, Personal access tokens. Choose only the repositories it needs.',
        },
      ],
      place: 'bearer',
    }),
  ],
  identify: githubAccount,
  revoke: endSignIn,
  servers: products,
})
