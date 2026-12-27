import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addEntry, changeWords, commonFor, entryNamed, takesWords, wordsLabel, wordsOf } from './hpline.js'
import { valueAt } from './numbers.js'
import { replay, stepLabel } from './replay.js'

const note = (name) => ({ name, type: 'stat_block_section', subtype: 'modifier' })
const uma = { name: 'Void Healing' }
const raw = {
  'game-id': 'h', schema_version: 1.4, name: 'Hydra',
  stat_block: { creature_type: { level: 6 }, defense: { hitpoints: [
    { hp: 90, name: 'body', automatic_abilities: [{ name: 'regeneration', value: 15, modifiers: [note('deactivated by fire')] }, { name: 'void healing', universal_monster_ability: uma }] },
    { hp: 15, name: 'head' },
  ] } },
}
const BODY = '/stat_block/defense/hitpoints/@base.body.0/automatic_abilities'
const HEAD = '/stat_block/defense/hitpoints/@base.head.0/automatic_abilities'
const run = async (...steps) => {
  const r = await replay(raw, steps.map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map())
  for (const row of r.rows) assert.ifError(row.error)
  return r.creature
}
const words = (item) => (item.modifiers || []).map((m) => m.name)

test('offers what one set of hit points lacks, by the edition, with void and negative healing the same', async () => {
  const c = await run()
  assert.deepEqual(commonFor(c, BODY, 'remastered'), ['fast healing'])
  assert.deepEqual(commonFor(c, BODY, 'legacy'), ['fast healing'])
  assert.deepEqual(commonFor(c, HEAD, 'legacy'), ['fast healing', 'regeneration', 'negative healing'])
  assert.equal(entryNamed(c, BODY, 'Negative Healing').name, 'void healing')
})

test('adds an entry, to a set of hit points with none, with its rules and its words', async () => {
  const row = { entry_id: 'e', game_id: 'g', version: '1.0', name: 'Regeneration', item: { name: 'Regeneration', text: 'x', type: 'monster_ability', schema_version: 1, license: {} } }
  for (const typed of ['fire or acid', ' deactivated by  fire or acid', '(Deactivated by fire or acid)']) {
    const step = addEntry(HEAD, { name: 'regeneration', value: 10, words: typed }, row)
    assert.equal(stepLabel(step), 'Added regeneration 10')
    assert.deepEqual(step.params.from, { entry_id: 'e', game_id: 'g', version: '1.0', name: 'Regeneration' })
    const [entry] = valueAt(await run(step), HEAD)
    assert.deepEqual(words(entry), ['deactivated by fire or acid'], typed)
    assert.deepEqual(entry.universal_monster_ability, { name: 'Regeneration', text: 'x' })
    assert.equal(entry.value, 10)
  }
  const own = addEntry(BODY, { name: 'plus 5 temporary HP', words: '(from armor (light))' })
  const entry = valueAt(await run(own), BODY)[2]
  assert.deepEqual(words(entry), ['(from armor (light))'])
  assert.ok(!('value' in entry) && !('universal_monster_ability' in entry) && !('from' in own.params))
  assert.deepEqual(words(addEntry(BODY, { name: 'regeneration', value: 1, words: 'deactivated by' }).params.item), [])
})

test('changes the words in brackets, empties them and brings them back', async () => {
  const [item] = valueAt(await run(), BODY)
  const at = `${BODY}/@base.regeneration.0`
  assert.deepEqual([wordsLabel(item), wordsOf(item)], ['Deactivated by', 'fire'])
  assert.equal(changeWords(at, item, 'deactivated by fire'), null)
  const acid = { kind: 'set', params: changeWords(at, item, 'acid') }
  assert.equal(stepLabel(acid), 'Changed regeneration (deactivated by fire) → (deactivated by acid)')
  const none = { kind: 'set', params: changeWords(at, item, '', item, 'acid') }
  assert.equal(stepLabel(none), 'Changed regeneration (deactivated by acid) → no brackets')
  const [emptied] = valueAt(await run(acid, none), BODY)
  assert.deepEqual([words(emptied), wordsOf(emptied), emptied.value], [[], '', 15])
  // Back to what it was before the last save has landed.
  assert.equal(changeWords(at, item, 'fire', item, 'acid').now, '(deactivated by fire)')
})

test('a phrase of another kind is kept whole', () => {
  const item = { name: 'regeneration', value: 20, modifiers: [note('reduced by 4 for each missing limb')] }
  assert.deepEqual([wordsLabel(item), wordsOf(item)], ['In brackets', 'reduced by 4 for each missing limb'])
  assert.equal(changeWords('/x', item, 'reduced by 5').now, '(reduced by 5)')
  assert.equal(wordsLabel({ name: 'fast healing' }), 'Only when')
  // Emptied, or given the usual words, it's still typed whole, so the printed words can come back.
  const emptied = { name: 'regeneration', value: 20 }
  assert.equal(wordsLabel(emptied, item), 'In brackets')
  assert.equal(changeWords('/x', emptied, wordsOf(item), item).now, '(reduced by 4 for each missing limb)')
  const usual = { ...item, modifiers: [note('deactivated by fire')] }
  assert.deepEqual([wordsLabel(usual, item), wordsOf(usual, item)], ['In brackets', 'deactivated by fire'])
})

test('says which entries have a field for the words', () => {
  const plain = { name: 'coffin restoration' }
  assert.ok(takesWords({ name: 'regeneration' }, undefined))
  assert.ok(takesWords(plain, { ...plain, modifiers: [note('as vampire')] })) // emptied
  assert.ok(takesWords(plain, undefined)) // the GM's own
  assert.ok(!takesWords(plain, plain))
  assert.ok(takesWords({ name: 'void healing', universal_monster_ability: uma }, undefined)) // added, with its rules
})
