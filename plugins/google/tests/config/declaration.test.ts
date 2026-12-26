/** The declaration against what Google's servers listed, and the account an `id_token` names. No network. */
import { describe, expect, it } from 'vitest'
import { googleAccount } from '../../src/account'
import { googleIntegration } from '../../src/integration'
import { products } from '../../src/products/index'
import listed from '../google-tools.json'

/** What the plugin leaves out on purpose; anything else Google lists must be declared. */
const LEFT_OUT: Record<string, string[]> = {
  drive: ['download_file_content', 'list_file_revisions', 'upload_file_revision'],
  // Filters outlive the chat that made them; the sensitive labels are the trash and spam tools again.
  gmail: [
    'create_filter',
    'list_filters',
    'apply_sensitive_message_label',
    'apply_sensitive_thread_label',
  ],
}

const google = listed as Record<string, Record<string, string>>

describe.each(Object.entries(products))('%s', (key, product) => {
  it('declares every tool Google lists, or leaves it out on purpose', () => {
    const declared = product.tools.map(t => t.name)
    expect([...declared, ...(LEFT_OUT[key] ?? [])].sort()).toEqual(
      Object.keys(google[key] ?? {}).sort()
    )
  })

  it('lets an agent run change nothing without asking, and read freely', () => {
    for (const tool of product.tools) {
      if (google[key]?.[tool.name] === 'read') {
        expect(tool, tool.name).toEqual({ name: tool.name, reads: true })
      } else {
        expect(tool, tool.name).toEqual({
          name: tool.name,
          approval: 'never',
          approvalInRuns: 'ask',
        })
      }
    }
  })

  it('uses the address whose server asks the person, and says what it may do', () => {
    // `/mcp/v1self` is for clients that cannot show Google's question: it asks nobody.
    expect(product.url).toMatch(/^https:\/\/[a-z]+\.googleapis\.com\/mcp\/v1$/)
    expect(product.permissions?.length).toBeGreaterThan(0)
    expect(product.scopes?.length).toBeGreaterThan(0)
  })
})

it('starts with Calendar alone, and only people connect', () => {
  const on = Object.entries(products).filter(([, p]) => !('startsOn' in p) || p.startsOn !== false)
  expect(on.map(([key]) => key)).toEqual(['calendar'])
  expect(googleIntegration.ownership).toBe('user')
})

describe('the account a sign-in is for', () => {
  const token = (claims: object) => {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    return `${part({ alg: 'RS256' })}.${part({ iss: 'https://accounts.google.com', sub: '1', ...claims })}.x`
  }

  it('is an organisation’s only by Google’s word, never by its address', () => {
    expect(googleAccount({ idToken: token({ email: 'ada@acme.com', hd: 'acme.com' }) })).toEqual({
      id: '1',
      label: 'ada@acme.com',
      domain: 'acme.com',
    })
    expect(googleAccount({ idToken: token({ email: 'ada@acme.com' }) }).domain).toBeNull()
  })

  it('is refused from anyone else, or unreadable', () => {
    expect(() => googleAccount({ idToken: token({ iss: 'https://evil.example.com' }) })).toThrow()
    expect(() => googleAccount({ idToken: 'nonsense' })).toThrow()
  })
})
