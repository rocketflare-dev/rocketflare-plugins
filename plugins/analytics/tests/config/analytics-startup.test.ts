/**
 * drizzle-cube stays out of Worker startup: nothing the server, public, contracts or schema entry
 * imports statically reaches a drizzle-cube runtime module (a type import is fine). The kit loads
 * the `/cubejs-api` router on its first request (`mounts` takes a loader since kit 1.2), and the
 * `tools` slot imports `tools/cube-tools.ts` when it is called. A static import of
 * `cubes/api.ts`, `tools/cube-tools.ts`, `services/cube-api.ts`, `services/semantic-layer.ts` or a
 * cube from one of the entries fails this.
 *
 * The engine's bodies load on first use too (`lazyHandler`, kit 1.2): the refresh job, the hourly
 * task and the two hooks, so the fact-table rebuild, the default dashboards and the dashboards
 * service are not compiled at startup either. A static import of one of them from an entry fails
 * the second test, and a module both imported statically and loaded with `import()` (a lazy body
 * that moves nothing) fails the third.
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
/**
 * The entries the Worker imports at startup: the server barrel (through the assembly), the shared
 * barrel and the schema barrel. `./public` is what the routes import: they load on first use.
 */
const STARTUP_ENTRIES = ['server.ts', 'contracts/index.ts', 'schema/index.ts']
/** A dynamic `import('./x')` of a module of this package: a body loaded on first use. */
const DYNAMIC_IMPORT = /\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g
/** The engine's bodies, each loaded on first use: none may be in the startup graph. */
const LAZY_BODIES = [
  'jobs/refresh-facts.ts',
  'services/scheduled.ts',
  'services/hooks.ts',
  'services/dashboard-templates.ts',
  'services/fact-tables/index.ts',
  'services/pages.ts',
  'cubes/api.ts',
  'tools/cube-tools.ts',
]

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

/** The package's own modules the entries reach with static imports, relative to `src/`. */
function staticFiles(entries: string[]): Set<string> {
  const files = new Set<string>()
  const walk = (file: string) => {
    if (files.has(file)) return
    files.add(file)
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      const next = specifier.startsWith('.') ? resolveLocal(file, specifier) : null
      if (next) walk(next)
    }
  }
  for (const entry of entries) walk(path.join(SRC, entry))
  return files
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

  it('reaches none of the engine bodies the slots load on first use', () => {
    const reached = [...staticFiles(STARTUP_ENTRIES)].map(f => path.relative(SRC, f))
    // The walk itself works: the server entry reaches its declarations.
    expect(reached).toEqual(expect.arrayContaining(['server.ts', 'tasks.ts', 'visibility.ts']))
    expect(reached.filter(f => LAZY_BODIES.includes(f))).toEqual([])
  })

  it('loads every lazy body from a module outside the startup graph', () => {
    const files = staticFiles(STARTUP_ENTRIES)
    const targets: string[] = []
    for (const file of files) {
      for (const [, specifier] of readFileSync(file, 'utf8').matchAll(DYNAMIC_IMPORT)) {
        const target = resolveLocal(file, specifier)
        expect(target, `${path.relative(SRC, file)}: import('${specifier}')`).not.toBeNull()
        targets.push(target as string)
      }
    }
    // The cube router, the tools, the job, the task and the hooks.
    expect(new Set(targets).size).toBe(5)
    expect(targets.filter(t => files.has(t)).map(t => path.relative(SRC, t))).toEqual([])
  })

  it('mounts /cubejs-api as a loader that resolves to the cube router', async () => {
    const [[prefix, router]] = analyticsEngine.mounts
    expect(prefix).toBe('/cubejs-api')
    expect(typeof router).toBe('function')
    const { cubeApiRouter } = await import('../../src/cubes/api')
    expect(await (router as () => Promise<unknown>)()).toBe(cubeApiRouter)
  })
})
