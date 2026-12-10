/**
 * drizzle-cube stays out of Worker startup: nothing the server, public, contracts or schema entry
 * imports statically reaches a drizzle-cube runtime module (a type import is fine). The kit loads
 * the `/cubejs-api` router on its first request (`mounts` takes a loader since kit 1.2), and the
 * `tools` slot imports `tools/cube-tools.ts` when it is called. A static import of
 * `cubes/api.ts`, `tools/cube-tools.ts`, `services/cube-api.ts`, `services/semantic-layer.ts` or a
 * cube from one of the entries fails this.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyticsEngine } from '../../src/server'

const SRC = path.resolve(import.meta.dirname, '../../src')
/** The server-side entries: what the server barrel, the schema barrel and the scaffold import. */
const ENTRIES = ['server.ts', 'public.ts', 'contracts/index.ts', 'schema/index.ts']
/** A value import or re-export (never `import type`/`export type`), or a bare side-effect import. */
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/gm

function resolveLocal(from: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(from), specifier)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    try {
      readFileSync(candidate)
      return candidate
    } catch {
      // not this one
    }
  }
  return null
}

/** Each bare specifier the entries reach with static imports, and the module that imports it. */
function staticPackages(entries: string[]): Map<string, string> {
  const files = new Set<string>()
  const packages = new Map<string, string>()
  const walk = (file: string) => {
    if (files.has(file)) return
    files.add(file)
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      if (!specifier.startsWith('.')) {
        if (!packages.has(specifier)) packages.set(specifier, path.relative(SRC, file))
        continue
      }
      const next = resolveLocal(file, specifier)
      if (next) walk(next)
    }
  }
  for (const entry of entries) walk(path.join(SRC, entry))
  return packages
}

describe('the startup graph', () => {
  it('reaches no drizzle-cube runtime module from a server-side entry', () => {
    const reached = staticPackages(ENTRIES)
    const cube = [...reached].filter(([specifier]) => specifier.startsWith('drizzle-cube'))
    expect(cube.map(([specifier, by]) => `${specifier} (imported by ${by})`)).toEqual([])
    // The walk itself works: the entries do reach their ordinary dependencies.
    expect(reached.has('drizzle-orm')).toBe(true)
  })

  it('mounts /cubejs-api as a loader that resolves to the cube router', async () => {
    const [[prefix, router]] = analyticsEngine.mounts
    expect(prefix).toBe('/cubejs-api')
    expect(typeof router).toBe('function')
    const { cubeApiRouter } = await import('../../src/cubes/api')
    expect(await (router as () => Promise<unknown>)()).toBe(cubeApiRouter)
  })
})
