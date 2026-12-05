/**
 * A plugin package's `release.json`, as this repository's release script needs it: check it
 * against the package's files, and move it to a new version without rebuilding it.
 *
 * `release.json` is written by the kit, `pnpm plugin export plugins/<id>` (kit-tools'
 * `exportPackage` → `buildPluginRelease`), and read by `pnpm plugin add` / `kit:verify` in every
 * app that installs the release. The kit is the only writer of a whole manifest here. This file
 * only (1) checks one, and (2) carries one across a version stamp, which changes exactly
 * `package.json`, `plugin.json`, the two `version` fields and the digest.
 *
 * Copied from the kit (rocketflare-dev/rocketflare, `packages/kit-tools/src/upgrade/
 * release-manifest.mjs` at b0e3c2aba): `hashBytes`, `hashPath`, `byteOrder`, `packageDigest` and
 * the git lister (`gitFiles`, `walk`, `WALK_SKIP`). When the kit's change, copy them again. The
 * release notes (`docs/upgrades/`) are not files of the package (kit-tools `withoutNotes`), so they
 * are left out here as there.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import path from 'node:path'

export const RELEASE_FILE = 'release.json'
export const PACKAGE_MANIFEST = 'plugin.json'
const NOTES_DIR = 'docs/upgrades/'
const SCAFFOLD_DIR = 'scaffold/'
const WALK_SKIP = ['node_modules', 'dist', '.wrangler', 'coverage', '.turbo', '.DS_Store']

/** The command that rebuilds `release.json`, run from a kit checkout (kit 1.0 or later). */
export const exportCommand = dir => `pnpm plugin export <this checkout>/${dir}`

export const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex')

function hashPath(abs) {
  let st
  try {
    st = lstatSync(abs)
  } catch {
    return null
  }
  if (st.isSymbolicLink()) return hashBytes(Buffer.from(readlinkSync(abs), 'utf8'))
  if (!st.isFile()) return null
  return hashBytes(readFileSync(abs))
}

const byteOrder = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))

/** A package's digest: sha256 of its `<hash>  <path>\n` listing in byte order. */
export function packageDigest(files) {
  const listing = Object.keys(files)
    .sort(byteOrder)
    .map(file => `${files[file]}  ${file}\n`)
    .join('')
  return hashBytes(Buffer.from(listing, 'utf8'))
}

function walk(absDir, relDir, out) {
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (WALK_SKIP.includes(entry.name) || /\.(?:tsbuildinfo|log)$/.test(entry.name)) continue
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name
    if (entry.isDirectory()) walk(path.join(absDir, entry.name), rel, out)
    else if (entry.isFile() || entry.isSymbolicLink()) out.push(rel)
  }
}

/** The package's files as the kit lists them (git: tracked and untracked, not ignored), less notes. */
export function packageFiles(absDir) {
  let listed
  try {
    const out = execFileSync(
      'git',
      ['-c', 'core.quotePath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: absDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    )
    listed = [...new Set(out.split('\0').filter(Boolean))]
  } catch {
    listed = []
    walk(absDir, '', listed)
  }
  return listed
    .filter(rel => rel !== RELEASE_FILE && !rel.startsWith(NOTES_DIR))
    .filter(rel => hashPath(path.join(absDir, rel)) !== null)
    .sort(byteOrder)
}

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

/**
 * Why `release.json` in the package at `absDir` (shown as `dir`) is not this package's release,
 * one sentence each; empty when every file hashes as listed, nothing is missing or extra, the
 * digest and the scaffold map agree, and name and version are `package.json`'s (and `version`,
 * when given). It does not check `plugin.json`'s `uses`: that needs the kit's API table, so the
 * kit's `plugin export --check` (and CI's gate) holds it.
 */
export function releaseProblems(absDir, dir, { version = null } = {}) {
  const label = `${dir}/${RELEASE_FILE}`
  const fix = `run \`${exportCommand(dir)}\` and commit`
  if (!existsSync(path.join(absDir, RELEASE_FILE))) return [`${label} is missing: ${fix}`]
  let manifest
  try {
    manifest = readJson(path.join(absDir, RELEASE_FILE))
  } catch (err) {
    return [`${label} is not JSON (${err instanceof Error ? err.message : err})`]
  }
  const pkg = readJson(path.join(absDir, 'package.json'))
  const pluginJson = readJson(path.join(absDir, PACKAGE_MANIFEST))
  const problems = []
  const id = pluginJson.id
  const pkgId = `plugin-${id}`
  if (manifest.plugin?.id !== id) problems.push(`${label} names the plugin ${manifest.plugin?.id}, not ${id}`)
  if (manifest.plugin?.name !== pkg.name)
    problems.push(`${label} names the package ${manifest.plugin?.name}, package.json ${pkg.name}`)
  const want = version ?? pkg.version
  for (const [what, v] of [
    [`${label} plugin.version`, manifest.plugin?.version],
    [`${dir}/package.json version`, pkg.version],
    [`${dir}/${PACKAGE_MANIFEST} version`, pluginJson.version],
  ])
    if (v !== want) problems.push(`${what} is ${v}, expected ${want}`)
  const keys = Object.keys(manifest.packages ?? {})
  const entry = manifest.packages?.[pkgId]
  if (keys.length !== 1 || !entry) {
    problems.push(`${label} must list exactly one package, ${pkgId}; it lists ${keys.join(', ') || 'none'}`)
    return problems
  }
  if (entry.name !== pkg.name || entry.version !== pkg.version)
    problems.push(`${label} packages.${pkgId} is ${entry.name}@${entry.version}, package.json ${pkg.name}@${pkg.version}`)
  const listed = entry.files ?? {}
  const actual = packageFiles(absDir)
  const stale = []
  for (const rel of actual) {
    if (!(rel in listed)) stale.push(`${rel} is not listed`)
    else if (hashPath(path.join(absDir, rel)) !== listed[rel]) stale.push(`${rel} has changed`)
  }
  for (const rel of Object.keys(listed)) if (!actual.includes(rel)) stale.push(`${rel} is listed but not in the package`)
  if (packageDigest(listed) !== entry.digest) stale.push('the digest is not its files\'')
  const scaffold = {}
  for (const rel of Object.keys(listed))
    if (rel.startsWith(SCAFFOLD_DIR)) scaffold[rel.slice(SCAFFOLD_DIR.length)] = listed[rel]
  const declared = manifest.scaffold ?? {}
  if (
    Object.keys(scaffold).length !== Object.keys(declared).length ||
    Object.entries(scaffold).some(([app, h]) => declared[app] !== h)
  )
    stale.push('its scaffold map is not its scaffold/ files')
  if (stale.length > 0) {
    const shown = stale.slice(0, 5)
    if (stale.length > 5) shown.push(`… and ${stale.length - 5} more`)
    problems.push(`${label} is stale (${shown.join('; ')}): ${fix}`)
  }
  return problems
}

/**
 * `release.json`'s text moved to `version`, after `package.json` and `plugin.json` are stamped to
 * `texts` (`{ 'package.json': text, 'plugin.json': text }`): the two files' hashes, the digest and
 * the two `version` fields replaced in place, every other byte as the kit wrote it. The caller has
 * checked the manifest current first (`releaseProblems`); this throws if the result does not hold
 * exactly the fields expected, so a layout the kit changes fails loudly rather than ships.
 */
export function restampRelease(releaseText, { id, from, version, texts }) {
  const manifest = JSON.parse(releaseText)
  const entry = manifest.packages[`plugin-${id}`]
  const files = { ...entry.files }
  let text = releaseText
  for (const [rel, body] of Object.entries(texts)) {
    const next = hashBytes(Buffer.from(body, 'utf8'))
    if (files[rel] !== next) text = text.split(`"${files[rel]}"`).join(`"${next}"`)
    files[rel] = next
  }
  const digest = packageDigest(files)
  text = text.split(`"${entry.digest}"`).join(`"${digest}"`)
  if (from !== version) {
    const re = new RegExp(`("version":\\s*)"${from.replace(/\./g, '\\.')}"`, 'g')
    text = text.replace(re, `$1"${version}"`)
  }
  const expected = structuredClone(manifest)
  expected.plugin.version = version
  Object.assign(expected.packages[`plugin-${id}`], { version, digest, files })
  if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(expected))
    throw new Error(
      `could not move ${RELEASE_FILE} to ${version} in place: stamp the versions, then rebuild it with the kit's \`pnpm plugin export\``
    )
  return text
}
