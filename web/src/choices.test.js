import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answered, needsChoice, optionName, picked, toggled } from './choices.js'

const mindless = { id: 'm', selection: { min: 1, max: 1, options: [{ effects: [{ name: 'Mindless' }] }, { default: true, effects: [{ item: { name: 'Necril' } }] }] } }
const water = { id: 'w', selection: { min: 1, max: 1, options: [{ name: 'Amphibious' }, { name: 'Aquatic' }] } }
const spells = { id: 's', selection: { action: 'replace' } }

test('an unanswered choice uses its default, and a saved answer wins', () => {
  assert.deepEqual(picked({}, mindless), [1])
  assert.deepEqual(picked(answered({}, 'm', { option_indices: [0] }), mindless), [0])
  assert.equal(needsChoice({}, [mindless, spells]), false)
  assert.equal(needsChoice({}, [water]), true)
})

test('answering one choice keeps the others, and picking nothing clears it', () => {
  const both = answered(answered({ name: 'X' }, 'm', { option_indices: [0] }), 'c', { skill: 'Legal Lore' })
  assert.deepEqual(both, { name: 'X', selections: [{ id: 'm', option_indices: [0] }, { id: 'c', skill: 'Legal Lore' }] })
  assert.deepEqual(answered(answered(both, 'm', { option_indices: [] }), 'c', { skill: '' }), { name: 'X' })
})

test('options are named by what they add when they have no name', () => {
  assert.deepEqual(mindless.selection.options.map(optionName), ['Mindless', 'Necril'])
  assert.equal(optionName({ names: ['Howl'] }), 'Howl')
})

test('ticking adds, takes away, and stops at the most allowed', () => {
  const two = { id: 't', selection: { min: 0, max: 2, options: [{}, {}, {}] } }
  let p = toggled(toggled({}, two, 2), two, 0)
  assert.deepEqual(picked(p, two), [0, 2])
  assert.equal(toggled(p, two, 1), p)
  p = toggled(p, two, 0)
  assert.deepEqual(picked(p, two), [2])
  assert.deepEqual(picked(toggled({}, water, 1), water), [1])
})
