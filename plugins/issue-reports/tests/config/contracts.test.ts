/** Names that go into a GitHub path: none may leave `/repos/<owner>/<name>`. */
import { describe, expect, it } from 'vitest'
import { chosenRepositorySchema, GITHUB_REPO_RE } from '../../src/contracts/index'

const ESCAPES = [
  '../..',
  '../user',
  'acme/..',
  'acme/.',
  './app',
  'acme',
  'acme/app/issues',
  'acme/a?b',
  'acme/a#b',
  'acme/a%2f',
  'acme/a b',
  '',
]

describe('repository names', () => {
  it.each(ESCAPES)('refuses %j, typed or configured', name => {
    expect(chosenRepositorySchema.safeParse(name).success).toBe(false)
    expect(GITHUB_REPO_RE.test(name)).toBe(false)
  })

  it.each([
    ['acme/app', 'acme/app'],
    [' acme/my.app-1_x ', 'acme/my.app-1_x'],
    ['https://github.com/acme/app', 'acme/app'],
    ['https://github.com/acme/app.git', 'acme/app'],
    ['https://github.com/acme/app/', 'acme/app'],
    ['acme/.github', 'acme/.github'],
  ])('takes %j as %j', (typed, name) => {
    expect(chosenRepositorySchema.parse(typed)).toBe(name)
  })

  it('takes no other site’s address', () => {
    for (const url of ['https://gitlab.com/acme/app', 'https://github.com.evil.test/acme/app']) {
      expect(chosenRepositorySchema.safeParse(url).success).toBe(false)
    }
  })
})
