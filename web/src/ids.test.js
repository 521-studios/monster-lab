import { test } from 'node:test'
import assert from 'node:assert/strict'
import { borrowStep } from './borrow.js'
import { tag } from './engine.js'
import { gearStep, takeOff } from './gear.js'
import { idOf, refOf, sameEntry } from './ids.js'
import { traitItem } from './items.js'
import { replay } from './replay.js'
import { NEW_STRIKE, strikeStep, weaponStep } from './strikes.js'

const row = { entry_id: 'e', game_id: 'g', version: '1.0', name: 'Chain Mail', item: { 'game-obj': 'Armor' }, edition: 'remastered' }
const { entry_id, ...before } = row // as rows were before entry ids
const kept = { entry_id: 'e', game_id: 'g', version: '1.0', name: 'Chain Mail' }

test('every step that names a published entry keeps both its ids', () => {
  const old = { entry: { lab_id: 'x', name: 'leather armor' }, row: { ...row, entry_id: 'e2', name: 'Leather Armor' }, slot: 'armor' }
  const other = { ...old, entry: { lab_id: 'y', name: 'chain shirt' } }
  const has = (params, want = kept) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, params[k]])), want)
  const gear = gearStep(row, old, [old, other]).params
  has(gear)
  has(gear.replaced, { ...kept, entry_id: 'e2', name: 'Leather Armor' })
  assert.equal(gear.worn.y.entry_id, 'e2')
  has(takeOff({ ...old, row }), { ...kept, name: 'leather armor' })
  has(weaponStep(row).params)
  has(borrowStep(tag({ stat_block: {} }, 'base'), row, { what: 'sense', path: '/stat_block/senses/special_senses', name: 'scent', item: { name: 'scent' } }).params.from)
  has(strikeStep('/x', { ...NEW_STRIKE, name: 'fist', bonus: '1', damage: '1' }, row).params.from)
  assert.equal(traitItem({ name: 'Fire', entry_id: 'e', game_id: 'g', aonid: 1 }, 'remastered')['entry-id'], 'e')
  assert.ok(!('entry-id' in traitItem({ name: 'Fire', game_id: 'g', aonid: 1 }, 'remastered')))
  assert.ok(!('entry_id' in weaponStep(before).params))
})

test('an entry is looked up by its entry id first, then its game_id', async () => {
  assert.deepEqual([idOf(row), idOf(before)], ['e', 'g'])
  const asked = []
  const entry = async (id) => { asked.push(id); return {} }
  const steps = [row, before].map((r, i) => ({ id: `s${i}`, v: 1, on: true, kind: 'equip', params: { ...refOf(r), replaced: refOf(r), worn: { y: refOf(r) } } }))
  await replay({ 'game-id': 'b', schema_version: '1.4', stat_block: {} }, steps, null, new Map(), entry)
  assert.deepEqual(asked, ['e', 'e', 'e', 'g', 'g', 'g'])
})

test('two refs are the same entry by entry id, or by game_id when one has none', () => {
  assert.ok(sameEntry(row, { entry_id: 'e', game_id: 'moved' }))
  assert.ok(!sameEntry(row, { entry_id: 'other', game_id: 'g' }))
  assert.ok(sameEntry(row, before))
  assert.ok(!sameEntry(before, { game_id: 'other' }))
})
