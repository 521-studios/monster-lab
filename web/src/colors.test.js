import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The editor carries the shared colours itself: another app installs it without @521studios/access.
test('the editor has the same colours as every other 521 app', async () => {
  const [ours, shared] = await Promise.all(['./editor.css', '../node_modules/@521studios/access/src/colors.css'].map(async (f) => {
    const css = await readFile(new URL(f, import.meta.url), 'utf8')
    return [...css.matchAll(/^ +(?:--[\w-]+: (?:light-dark\(.*?\)|#\w+); *)+/gm)].flatMap(([line]) => line.trim().split(/; */).filter(Boolean))
  }))
  assert.ok(shared.length > 15, shared.length)
  assert.deepEqual(ours, shared)
})
