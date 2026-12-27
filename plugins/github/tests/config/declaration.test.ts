/** The declaration against what GitHub's servers listed, and the account a connection is to. No network. */
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { describe, expect, it } from 'vitest'
import { githubAccount } from '../../src/account'
import { githubIntegration } from '../../src/integration'
import { products } from '../../src/products/index'
import listed from '../github-tools.json'

/** What the plugin leaves out on purpose; anything else GitHub lists must be declared. */
const LEFT_OUT: Record<string, string[]> = { repos: ['delete_repository'] }

const github = listed as Record<string, Record<string, string>>

it('has a product for each of GitHub’s four servers, and only Issues starts on', () => {
  expect(Object.keys(products).sort()).toEqual(Object.keys(github).sort())
  const on = Object.entries(products).filter(([, p]) => !('startsOn' in p) || p.startsOn !== false)
  expect(on.map(([key]) => key)).toEqual(['issues'])
})

describe.each(Object.entries(products))('%s', (key, product) => {
  it('declares every tool GitHub lists, or leaves it out on purpose', () => {
    const declared = product.tools.map(t => t.name)
    expect([...declared, ...(LEFT_OUT[key] ?? [])].sort()).toEqual(
      Object.keys(github[key] ?? {}).sort()
    )
  })

  it('starts every tool that changes something on asking first, and reads freely', () => {
    for (const tool of product.tools) {
      if (github[key]?.[tool.name] === 'read') {
        expect(tool, tool.name).toEqual({ name: tool.name, reads: true })
      } else {
        expect(tool, tool.name).toEqual({ name: tool.name, approval: 'ask' })
      }
    }
  })

  it('is one toolset of GitHub’s hosted server, and says what it may do', () => {
    expect(product.url).toMatch(/^https:\/\/api\.githubcopilot\.com\/mcp\/x\/[a-z_]+$/)
    expect(product.permissions).toHaveLength(2)
    // GitHub answers a sign-in with an empty scope: a product that asked for one would never work.
    expect(product.scopes).toBeUndefined()
  })
})

it('lets either kind of account connect, by signing in or with a token, and code call the REST API', () => {
  expect(githubIntegration.ownership).toBe('both')
  expect(githubIntegration.auth.map(a => a.kind)).toEqual(['oauth2', 'api_key'])
  expect(githubIntegration.hosts).toContain('api.github.com')
})

describe('the account a connection is to', () => {
  const asked = (answer: unknown) =>
    fakeVendor({ hosts: githubIntegration.hosts, routes: { 'GET /user': answer } })

  it('is GitHub’s own name and number for it, asked with the User-Agent GitHub requires', async () => {
    const vendor = asked({ id: 583231, login: 'octocat', name: 'Ada' })
    expect(await githubAccount(vendor.client())).toEqual({
      label: 'octocat',
      externalAccountId: '583231',
    })
    expect(vendor.calls[0]?.headers.get('user-agent')).toBeTruthy()
  })

  it('is no account when GitHub refuses or names nobody', async () => {
    const refused = asked(new Response('{"message":"Bad credentials"}', { status: 401 }))
    await expect(githubAccount(refused.client())).rejects.toThrow('GitHub answered 401')
    await expect(githubAccount(asked({}).client())).rejects.toThrow('did not name')
  })
})
