import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { missingNumbers } from './whole.js'

test('what a creature lacks is named as the API names it', () => {
  const whole = () => ({
    creature_type: { level: 3 }, senses: { perception: { value: 9 } }, statistics: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 },
    defense: { ac: { value: 18 }, hitpoints: [{ hp: 40 }], saves: { fort: { value: 8 }, ref: { value: 8 }, will: { value: 8 } } },
  })
  for (const { about, set, missing } of JSON.parse(readFileSync(new URL('../../service/internal/api/testdata/whole.json', import.meta.url)))) {
    const stat_block = whole()
    for (const [path, v] of Object.entries(set)) {
      const keys = path.split('.')
      const last = keys.pop()
      keys.reduce((o, k) => o[k], stat_block)[last] = v
    }
    assert.deepEqual(missingNumbers({ stat_block }), missing, about)
  }
  for (const none of [undefined, null, {}, { stat_block: null }]) assert.equal(missingNumbers(none).length, 6)
})
