import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answered, cleared, howMany, needsChoice, notThere, optionName, picked, pickedSwaps, readable, spellsByRank, spellsFor, toggled, uneven } from './choices.js'

const mindless = { id: 'm', selection: { min: 1, max: 1, options: [{ effects: [{ name: 'Mindless' }] }, { default: true, effects: [{ item: { name: 'Necril' } }] }] } }
const water = { id: 'w', selection: { min: 1, max: 1, options: [{ name: 'Amphibious' }, { name: 'Aquatic' }] } }
const spells = { id: 's', selection: { action: 'replace', constraint: 'air' } }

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

test('where one is allowed or none, another takes its place and the same one again clears it', () => {
  const one = { id: 'o', selection: { min: 0, max: 1, options: [{}, {}] } }
  const first = toggled({}, one, 0)
  assert.deepEqual(picked(toggled(first, one, 1), one), [1])
  assert.deepEqual(picked(toggled(first, one, 0), one), [])
})

test('a spell swap is saved, never insisted on, and clears when undone', () => {
  const swap = [{ from: 'slow', replacement_game_id: 'g' }]
  const p = answered({ name: 'Air' }, 's', { spell_swaps: swap })
  assert.deepEqual(p, { name: 'Air', selections: [{ id: 's', spell_swaps: swap }] })
  assert.deepEqual(pickedSwaps(p, spells), swap)
  assert.equal(needsChoice({}, [spells]), false)
  assert.deepEqual(answered(p, 's', { spell_swaps: [] }), { name: 'Air' })
})

test('spells are listed once per rank, cantrips apart, and one at two ranks is mixed', () => {
  const list = (level, names, cantrips) => ({ level, cantrips, spells: names.map((name) => ({ name })) })
  const creature = { stat_block: { offense: { offensive_actions: [
    { name: 'Melee' },
    { spells: { spell_list: [list(3, ['slow', 'fear']), list(1, ['fear', 'bane']), list(3, ['light'], true)] } },
    { spells: { spell_list: [list(3, ['slow'])] } },
  ] } } }
  assert.deepEqual(spellsByRank(creature), [
    { rank: 0, spells: [{ name: 'light', mixed: false }] },
    { rank: 1, spells: [{ name: 'bane', mixed: false }, { name: 'fear', mixed: true }] },
    { rank: 3, spells: [{ name: 'fear', mixed: true }, { name: 'slow', mixed: false }] },
  ])
  assert.deepEqual(spellsByRank({ stat_block: {} }), [])
})

test('a cantrip slot takes cantrips of any rank, and a ranked slot none', () => {
  const found = [{ name: 'Gust', level: 1, attrs: { traits: ['Air'] } }, { name: 'Gale Blast', level: 1, attrs: { traits: ['Air', 'Cantrip'] } }]
  assert.deepEqual(spellsFor(0, found).map((s) => s.name), ['Gale Blast'])
  assert.deepEqual(spellsFor(1, found).map((s) => s.name), ['Gust'])
})

test('two choices with the same same_count are uneven when their pick counts differ, said once, on the last of them', () => {
  const options = [{ name: 'Alpha' }, { name: 'Beta' }]
  const c = (id, same_count) => ({ id, selection: { min: 0, max: 2, options, same_count } })
  const list = [c('new', 'heads'), c('plain'), c('old', 'heads')]
  const odd = (fresh, old, of = list) => of.map((x) => uneven({ selections: [{ id: 'new', option_indices: fresh }, { id: 'old', option_indices: old }] }, of, x))
  assert.deepEqual(odd([0, 1], [0]), [null, null, { here: 1, other: 2 }])
  assert.deepEqual(odd([0], []), [null, null, { here: 0, other: 1 }])
  assert.deepEqual([odd([0], [1]), odd([], [])], [[null, null, null], [null, null, null]])
  assert.deepEqual(odd([0], [], list.slice(0, 2)), [null, null]) // the other isn't listed
})

test('a choice whose condition is not met is not insisted on, and can be cleared whatever kind it is', () => {
  const c = { id: 'x', unmet: true, selection: { id: 'heads', min: 2, max: 2, options: [{ id: 'a' }, { id: 'b' }] } }
  const params = { name: 'T', selections: [{ id: 'x', option_indices: [0] }, { id: 'y', skill: 'Arcana' }] }
  assert.deepEqual([needsChoice(params, [c]), needsChoice(params, [{ ...c, unmet: undefined }])], [false, true])
  assert.deepEqual(cleared(params, c), { name: 'T', selections: [{ id: 'y', skill: 'Arcana' }] })
  assert.deepEqual(cleared(params, { id: 'y', selection: { action: 'choose_skill' } }), { name: 'T', selections: [{ id: 'x', option_indices: [0] }] })
  assert.deepEqual(cleared({ option: 'o', picks: { heads: ['a'], more: ['c'] } }, c), { option: 'o', picks: { heads: [], more: ['c'] } })
})

test('how many may be picked, in words', () => {
  const options = [{}, {}, {}]
  assert.equal(howMany({ min: 0, max: 3, options }), 'Choose any number, or none')
  assert.equal(howMany({ min: 0, max: 2, options }), 'Choose up to 2, or none')
  assert.equal(howMany({ min: 0, max: 1, options }), 'Choose 1, or none')
})

test("an ability with no words of its own has those of the rule it names, whatever they're in", () => {
  const item = (more) => ({ item: { subtype: 'ability', name: 'Mine', ...more } })
  const rule = { name: 'Rule', effect: 'It leaps.', requirement: 'Water.', links: [{ name: 'x' }] }
  const [a, b, ...rest] = readable({ effects: [item({ universal_monster_ability: rule }), item({ text: 'Own.', universal_monster_ability: rule }), item(), { operation: 'fill' }] })
  assert.deepEqual([a.name, a.effect, a.requirement, a.links], ['Mine', 'It leaps.', 'Water.', rule.links])
  assert.deepEqual([b.text, b.effect, rest.length], ['Own.', undefined, 0])
})

test('a pick says what it found nothing of, but not for traits, or for a pick that has since changed', () => {
  const c = { id: 'c1/e0', selection: { max: 2, options: [{ name: 'a' }, { name: 'b' }] } }
  const miss = (name, target, option_index = 0, selection_id = 'c1/e0') => ({ selection_id, option_index, name, target })
  const patches = { missing_removals: [miss('Portal Strike', '$.offense.offensive_actions'), miss('slashing', '$.defense.hitpoints[*].weaknesses'), miss('Tiny', '$.creature_type.traits'), miss('x', '$.senses', 1), miss('y', '$.senses', 0, 'c2/e0')] }
  const has = (...option_indices) => ({ selections: [{ id: 'c1/e0', option_indices }] })
  assert.deepEqual(notThere(has(0), patches, c), ['Portal Strike', 'weakness to slashing'])
  assert.deepEqual(notThere(has(1), patches, c), ['x'])
  assert.deepEqual([notThere({}, patches, c), notThere(has(0), { missing_removals: null }, c), notThere(has(0), undefined, c)], [[], [], []])
})
