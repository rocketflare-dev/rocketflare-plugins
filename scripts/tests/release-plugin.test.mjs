// `node --test scripts/tests/`: the release script on a package plugin, in a throwaway repository.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { hashBytes, packageDigest, releaseProblems } from '../lib/package-release.mjs'

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let root

const note = (version, previous, what) => `---
version: ${version}
previous: ${previous}
date: ${version === 'unreleased' ? 'null' : '2026-01-01'}
breaking: false
migrations: []
areas: []
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

${what}

## How to apply

Nothing.

## Conflicts to expect

None.

## Verify

It runs.
`

function put(rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}
const read = rel => readFileSync(path.join(root, rel), 'utf8')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const run = (...args) =>
  spawnSync(process.execPath, ['scripts/release-plugin.mjs', ...args], { cwd: root, encoding: 'utf8' })

/** A release.json as the kit's `plugin export` would list it (any JSON layout restamps alike). */
function writeRelease(dir, version) {
  const files = {}
  for (const rel of ['package.json', 'plugin.json', 'src/server.ts', 'scaffold/apps/web/src/plugins/demo/server.ts'])
    files[rel] = hashBytes(readFileSync(path.join(root, dir, rel)))
  const manifest = {
    $purpose: 'test',
    format: 1,
    hash: 'sha256',
    plugin: { id: 'demo', name: '@rocketflare/plugin-demo', version },
    packages: {
      'plugin-demo': {
        name: '@rocketflare/plugin-demo',
        version,
        digest: packageDigest(files),
        dependencies: {},
        devDependencies: {},
        files,
      },
    },
    scaffold: { 'apps/web/src/plugins/demo/server.ts': files['scaffold/apps/web/src/plugins/demo/server.ts'] },
  }
  put(`${dir}/release.json`, `${JSON.stringify(manifest, null, 2)}\n`)
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'release-plugin-'))
  cpSync(path.join(SCRIPTS, 'release-plugin.mjs'), path.join(root, 'scripts/release-plugin.mjs'))
  cpSync(path.join(SCRIPTS, 'lib'), path.join(root, 'scripts/lib'), { recursive: true })
  const dir = 'plugins/demo'
  put(`${dir}/package.json`, '{\n  "name": "@rocketflare/plugin-demo",\n  "version": "1.0.0",\n  "private": true\n}\n')
  put(`${dir}/plugin.json`, '{\n  "format": 1,\n  "id": "demo",\n  "version": "1.0.0",\n  "package": "@rocketflare/plugin-demo"\n}\n')
  put(`${dir}/src/server.ts`, 'export const demo = 1\n')
  put(`${dir}/scaffold/apps/web/src/plugins/demo/server.ts`, 'export {}\n')
  put(`${dir}/docs/upgrades/1.0.0.md`, note('1.0.0', 'null', 'The first release.'))
  put(`${dir}/docs/upgrades/unreleased.md`, note('unreleased', '1.0.0', 'Demo learns a trick.'))
  put('CHANGELOG.md', '# Changelog\n\n## demo 1.0.0 — 2026-01-01\n\nFirst.\n')
  writeRelease(dir, '1.0.0')
  git('init', '-q')
  git('add', '.')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('a package release stamps package.json, plugin.json and release.json, and passes --check', () => {
  const r = run('demo@1.1.0', '--date', '2026-02-02')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /pnpm plugin export <this checkout>\/plugins\/demo --check/)
  assert.equal(JSON.parse(read('plugins/demo/package.json')).version, '1.1.0')
  assert.equal(JSON.parse(read('plugins/demo/plugin.json')).version, '1.1.0')
  const release = JSON.parse(read('plugins/demo/release.json'))
  assert.equal(release.plugin.version, '1.1.0')
  assert.equal(release.packages['plugin-demo'].version, '1.1.0')
  assert.match(read('plugins/demo/docs/upgrades/1.1.0.md'), /^previous: 1\.0\.0$/m)
  assert.match(read('CHANGELOG.md'), /^## demo 1\.1\.0 — 2026-02-02$/m)
  assert.deepEqual(releaseProblems(path.join(root, 'plugins/demo'), 'plugins/demo'), [])
  const check = run('--check', 'demo-v1.1.0')
  assert.equal(check.status, 0, check.stderr)
})

test('a dry run writes nothing and names release.json', () => {
  const before = read('plugins/demo/release.json')
  const r = run('demo@1.1.0', '--dry-run')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /plugins\/demo\/release\.json {2}version 1\.1\.0/)
  assert.equal(read('plugins/demo/release.json'), before)
})

test('a stale release.json refuses the release and names the kit command', () => {
  put('plugins/demo/src/server.ts', 'export const demo = 2\n')
  const r = run('demo@1.1.0')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /src\/server\.ts has changed/)
  assert.match(r.stderr, /pnpm plugin export <this checkout>\/plugins\/demo/)
  assert.equal(JSON.parse(read('plugins/demo/package.json')).version, '1.0.0')
})

test('--check fails a package whose files moved after the release, or a tag at another version', () => {
  assert.equal(run('demo@1.1.0', '--date', '2026-02-02').status, 0)
  put('plugins/demo/src/extra.ts', 'export {}\n')
  const stale = run('--check', 'demo-v1.1.0')
  assert.equal(stale.status, 1)
  assert.match(stale.stderr, /src\/extra\.ts is not listed/)
  rmSync(path.join(root, 'plugins/demo/src/extra.ts'))
  const other = run('--check', 'demo-v1.2.0')
  assert.equal(other.status, 1)
  assert.match(other.stderr, /package\.json version is 1\.1\.0, the tag is 1\.2\.0/)
  assert.match(other.stderr, /release\.json plugin\.version is 1\.1\.0, expected 1\.2\.0/)
})

test('a note edited after the release does not make release.json stale', () => {
  assert.equal(run('demo@1.1.0', '--date', '2026-02-02').status, 0)
  put('plugins/demo/docs/upgrades/README.md', 'Notes.\n')
  assert.deepEqual(releaseProblems(path.join(root, 'plugins/demo'), 'plugins/demo'), [])
})
