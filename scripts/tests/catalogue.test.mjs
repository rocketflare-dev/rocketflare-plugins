// `node --test scripts/tests/`: catalogue.json, which every app's `pnpm plugin list --available` reads live.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('catalogue.json names each deprecated plugin with one line on what to use instead', () => {
  const { deprecated } = JSON.parse(readFileSync(new URL('../../catalogue.json', import.meta.url), 'utf8'))
  for (const [id, instead] of Object.entries(deprecated)) {
    assert.match(id, /^[a-z][a-z0-9-]*$/)
    assert.match(instead, /^\S.*\S$/, `${id}: one line, not empty`)
  }
})
