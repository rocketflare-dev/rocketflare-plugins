/**
 * The registry over a unit list: this plugin's own four providers parse and are read from the
 * context's units (`extensions(ctx, key)`), memoised per unit list. The host's REAL installed set
 * (whatever other plugins it has) is proved by the scaffold's route test, which reads it through
 * `GET /api/global-search/providers`.
 */
import { describe, expect, it } from 'vitest'
import { globalSearchEngine } from '../../src/server'
import {
  claimedSources,
  InvalidSearchProviderError,
  installedProviders,
} from '../../src/services/registry'

const own = { id: 'global-search', extensions: globalSearchEngine.extensions }

describe('the installed providers', () => {
  it('all parse, and include this plugin’s own four', () => {
    const ids = installedProviders({ units: [own] as never }).map(p => p.id)
    expect(ids).toEqual([
      'global-search:people',
      'global-search:agents',
      'global-search:chats',
      'global-search:documents',
    ])
  })

  it('reads the context’s units, not a list it holds: no units, no providers', () => {
    expect(installedProviders({ units: [] })).toEqual([])
  })

  it('memoises per unit list, and refuses a provider registered in another plugin’s name', () => {
    const units = [own] as never
    expect(installedProviders({ units })).toBe(installedProviders({ units }))
    const thief = {
      id: 'acme',
      extensions: {
        'global-search.providers': [
          { ...globalSearchEngine.extensions['global-search.providers'][0], id: 'other:people' },
        ],
      },
    }
    expect(() => installedProviders({ units: [thief] as never })).toThrow(
      InvalidSearchProviderError
    )
  })
})

describe('claimsSources', () => {
  const people = globalSearchEngine.extensions['global-search.providers'][0]
  const unit = (claims: unknown, id = 'acme') => ({
    id,
    extensions: {
      'global-search.providers': [
        {
          ...people,
          id: `${id}:things`,
          kinds: [{ kind: `${id}-thing`, label: 'Things', order: 30 }],
          claimsSources: claims,
        },
      ],
    },
  })

  it('is the union of what every installed provider claims; none claims nothing', () => {
    expect(claimedSources({ units: [own] as never })).toEqual(new Set())
    const units = [own, unit(['acme:ticket', 'acme:note']), unit(['beta:case'], 'beta')]
    expect(claimedSources({ units: units as never })).toEqual(
      new Set(['acme:ticket', 'acme:note', 'beta:case'])
    )
  })

  it('refuses an empty source, one over 200 characters and more than 50', () => {
    for (const claims of [[''], ['x'.repeat(201)], Array.from({ length: 51 }, (_, i) => `s${i}`)]) {
      expect(() => installedProviders({ units: [unit(claims)] as never })).toThrow(
        InvalidSearchProviderError
      )
    }
    const edge = ['x'.repeat(200), ...Array.from({ length: 49 }, (_, i) => `s${i}`)]
    expect(claimedSources({ units: [unit(edge)] as never }).size).toBe(50)
  })
})
