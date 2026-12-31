import test from 'node:test'
import assert from 'node:assert/strict'
import { tag } from './engine.js'
import { endAt, itemAt, removeParams } from './items.js'
import { replay, stepLabel } from './replay.js'
import { LANGUAGES, SENSES, TELEPATHY, addLanguage, addSense, addTelepathy, changeSense, fieldsOf, languagesFor, senseText, sensesFor, spelled, startOf, visionInstead } from './senses.js'

const raw = (languages) => ({
  name: 'Wolf', 'game-id': 'g', schema_version: '1.4', edition: 'remastered',
  stat_block: {
    creature_type: { level: 1, traits: [] }, statistics: { str: 2, ...(languages ? { languages } : {}) },
    senses: { perception: { value: 7 }, special_senses: [{ name: 'low-light vision' }, { name: 'scent', link: { aonid: 74 }, modifiers: [{ name: 'imprecise' }, { name: 'blood only' }], range: { range: 30, text: '30 feet', unit: 'feet' } }] },
  },
})
const creature = tag(raw(), 'base')
const run = (doc, ...steps) => replay(doc, steps.map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map())
const senses = (c) => c.stat_block.senses.special_senses.map(senseText)

test('a sense is added, or takes the place of the vision it improves on', async () => {
  assert.deepEqual(startOf('scent'), { range: '30', precision: 'imprecise' })
  assert.deepEqual(sensesFor(creature, 'vis'), []) // it has low-light vision; "darkvision" has no word that starts so
  assert.deepEqual(sensesFor(creature, 'dark'), ['darkvision', 'greater darkvision'])
  const old = visionInstead(creature, 'darkvision')
  assert.deepEqual([old.name, visionInstead(creature, 'scent'), visionInstead(creature, 'low-light vision')], ['low-light vision', null, null])
  const none = { range: null, precision: '' }
  const swap = addSense('darkvision', none, old)
  const more = addSense('tremorsense', { range: 60, precision: 'imprecise' })
  const { creature: c, rows } = await run(raw(), swap, more)
  for (const r of rows) assert.ok(r.after, r.error?.message)
  assert.deepEqual(senses(c), ['darkvision', 'scent (imprecise, blood only) 30 feet', 'tremorsense (imprecise) 60 feet'])
  assert.deepEqual([swap, more, addSense('darkvision', none)].map(stepLabel), ['Swapped low-light vision for darkvision', 'Added tremorsense (imprecise) 60 feet', 'Added darkvision'])
})

test("a sense's range and precision change in one step that keeps the rest of it", async () => {
  const found = itemAt(creature, `${SENSES}/1`)
  assert.deepEqual([found.what, fieldsOf(found.item)], ['sense', { range: '30', precision: 'imprecise' }])
  const label = (range, precision) => { const s = changeSense(found.target, found.item, { range, precision }); return s && stepLabel(s) }
  assert.deepEqual([label(30, 'imprecise'), label(60, 'imprecise'), label(30, 'precise'), label(60, ''), label(null, 'imprecise')],
    [null, 'Scent 30 → 60 feet', 'Scent imprecise → precise', 'Scent imprecise → no precision, 30 → 60 feet', 'Scent 30 feet → no range'])
  const { creature: c } = await run(raw(), changeSense(found.target, found.item, { range: 60, precision: 'precise' }), { kind: 'remove', params: { target: `${SENSES}/@base.low-light-vision.0` } })
  assert.deepEqual(senses(c), ['scent (precise, blood only) 60 feet'])
  assert.equal(c.stat_block.senses.special_senses[0].link.aonid, 74)
  assert.equal(stepLabel({ kind: 'remove', params: removeParams(found) }), 'Removed scent (imprecise, blood only) 30 feet')
})

test('what is not changed stays as printed, and miles stay miles', () => {
  const note = (name) => ({ name })
  const change = (item, fields) => { const s = changeSense('/x', { name: 'scent', ...item }, fields); return [senseText(s.params.value), stepLabel(s)] }
  const mile = { modifiers: [note('imprecise')], range: { range: 1, text: '1 mile', unit: 'miles' } }
  assert.deepEqual(change(mile, { range: 1, precision: 'vague' }), ['scent (vague) 1 mile', 'Scent imprecise → vague'])
  assert.deepEqual(change(mile, { range: 2, precision: 'imprecise' }), ['scent (imprecise) 2 miles', 'Scent 1 → 2 miles'])
  assert.equal(change({ modifiers: [note('imprecise')], range: { range: 300, text: '300 ft.', unit: 'ft.' } }, { range: 300, precision: '' })[0], 'scent 300 ft.')
  assert.equal(change({ modifiers: [note('1 mile'), note('imprecise')] }, { range: 1, precision: 'vague' })[0], 'scent (1 mile, vague)')
  assert.equal(change({ modifiers: [note('1 mile'), note('imprecise')] }, { range: 3, precision: 'imprecise' })[0], 'scent (imprecise) 3 miles')
  assert.deepEqual(['vague', ''].map((precision) => change({ modifiers: [note('imprecise; within its bound home')] }, { range: null, precision })[0]), ['scent (vague; within its bound home)', 'scent (within its bound home)'])
  // Two precisions, one for a place: the one picked is for everywhere.
  const both = { modifiers: [note('precise in area B2'), note('otherwise imprecise')], range: { range: 60, text: '60 feet', unit: 'feet' } }
  assert.deepEqual(['imprecise', ''].map((precision) => change(both, { range: 60, precision })[0]), ['scent (imprecise) 60 feet', 'scent 60 feet'])
  assert.equal(change(both, { range: 30, precision: 'precise' })[0], 'scent (precise in area B2, otherwise imprecise) 30 feet')
})

test('a creature without languages can learn one, and telepathy', async () => {
  assert.equal(endAt(creature, `${LANGUAGES}/-`).label, 'Add a language')
  const { creature: c, rows } = await run(raw(), addTelepathy(100), addLanguage('Empyrean'))
  for (const r of rows) assert.ok(r.after, r.waiting || r.error?.message)
  const { languages, communication_abilities: talk } = c.stat_block.statistics.languages
  assert.deepEqual([languages.map((l) => l.name), talk.map(senseText)], [['Empyrean'], ['telepathy 100 feet']])
  assert.equal(itemAt(c, `${TELEPATHY}/0`).what, 'telepathy')
  assert.equal(itemAt(tag(raw({ communication_abilities: [{ name: 'tongues' }] }), 'base'), `${TELEPATHY}/0`), null)
  assert.deepEqual([addLanguage('Fey'), addTelepathy(100)].map(stepLabel), ['Added Fey', 'Added telepathy 100 feet'])
})

test("languages are suggested by the creature's own edition's names", () => {
  assert.deepEqual([languagesFor(creature, 'remastered', 'em'), languagesFor(creature, 'legacy', 'ce'), languagesFor(creature, 'remastered', 'cele')], [['Empyrean'], ['Celestial'], []])
  assert.deepEqual(languagesFor(creature, 'legacy', 'tele'), ['telepathy'])
  assert.deepEqual([spelled('remastered', 'fey'), spelled('remastered', 'Celestial')], ['Fey', 'Celestial'])
  assert.equal(languagesFor(tag(raw({ languages: [{ name: 'Common' }] }), 'base'), 'remastered', 'comm').length, 0)
})
