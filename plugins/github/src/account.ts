/**
 * Whose GitHub account a connection is to, asked of GitHub's own API: neither a sign-in nor a
 * fine-grained token says it otherwise. `/user` answers for both, whatever repositories they reach.
 */
import type { IntegrationClient, IntegrationIdentity } from '@rocketflare/kit-sdk/integrations'

export async function githubAccount(
  client: Pick<IntegrationClient, 'fetch'>
): Promise<IntegrationIdentity> {
  const response = await client.fetch('https://api.github.com/user', {
    // GitHub refuses a request with no User-Agent, and a Worker sends none of its own.
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'rocketflare-plugin-github' },
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
  const { id, login } = (await response.json()) as { id?: unknown; login?: unknown }
  if (typeof id !== 'number' || typeof login !== 'string' || !login) {
    throw new Error('GitHub did not name the account')
  }
  return { label: login, externalAccountId: String(id) }
}
