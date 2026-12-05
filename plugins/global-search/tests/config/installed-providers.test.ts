/**
 * The registry over a unit list: this plugin's own four providers parse and are read from the
 * context's units (`extensions(ctx, key)`), memoised per unit list. The host's REAL installed set
 * (whatever other plugins it has) is proved by the scaffold's route test, which reads it through
 * `GET /api/global-search/providers`.
 */
import { describe, expect, it } from 'vitest'
import { globalSearchEngine } from '../../src/server'
import { InvalidSearchProviderError, installedProviders } from '../../src/services/registry'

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
