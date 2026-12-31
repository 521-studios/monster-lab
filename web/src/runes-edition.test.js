// A rune's ids follow the creature's edition, not the weapon's.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pfsrd2 } from './api/pfsrd2.js'

test('a rune is taken in the edition asked for, if it has that one', async (t) => {
  const docs = {
    '/entries/old/full': { edition: 'legacy', alternate_link: { 'game-obj': 'Equipment', aonid: 7 } },
    '/entries/by-aonid/Equipment/7': { entry: { entry_id: 'new', game_id: 'g-new', name: 'Flaming', current_schema_version: '1' } },
    '/entries/new/full': { edition: 'remastered', stat_block: { variants: [{ level: 8 }, { level: 15 }] } },
    '/entries/only/full': { edition: 'legacy' },
  }
  t.mock.method(globalThis, 'fetch', async (url) => Response.json(docs[String(url).replace(/^.*\/api\/pfsrd2/, '').replace(/\?.*/, '')]))
  const row = { name: 'Flaming', entry_id: 'old', game_id: 'g-old', slot: 'property', grades: [{ level: 9 }] }
  assert.deepEqual(await pfsrd2.inEdition(row, 'remastered'), { ...row, entry_id: 'new', game_id: 'g-new', grades: [{ level: 8 }, { level: 15 }] })
  assert.equal(await pfsrd2.inEdition(row, 'legacy'), row)
  const only = { ...row, entry_id: 'only' }
  assert.equal(await pfsrd2.inEdition(only, 'remastered'), only)
})
