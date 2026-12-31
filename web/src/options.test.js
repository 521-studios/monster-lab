import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsChoice, picked, toggled } from './choices.js'
import { option } from './engine.js'
import { alreadyIn, asksOf, brought, choicesOf, givenTwice, giversOf, placesOf, stepOf, templatesOf } from './options.js'
import { drift } from './numbers.js'
import { changeLabel, replay, stepLabel } from './replay.js'

const skymetal = {
  id: 'skymetal', name: 'Skymetal', changes: [
    { effects: [{ operation: 'remove_item' }] },
    { effects: [{ operation: 'add_item' }, { operation: 'select', selection: { id: 'metal', min: 1, max: 2, options: [{ id: 'abysium', name: 'Abysium' }, { id: 'djezet', name: 'Djezet' }, { id: 'noqual', name: 'Noqual' }] } }] },
  ],
}
const jacks = { id: 'greater', name: 'Greater Jacks', templates: [{ name: 'Elite' }], changes: [{ effects: [{ operation: 'add_items' }] }] }
const hydra = { 'game-id': 'g', schema_version: 1.4, options: [skymetal, jacks], stat_block: {} }

test('a choice in an option is kept by id, and sent by place', () => {
  const [metal] = choicesOf(skymetal)
  assert.equal(metal.id, 'c1/e1')
  const none = { option: 'skymetal', name: 'Skymetal' }
  assert.equal(needsChoice(none, [metal]), true)
  const two = toggled(toggled(none, metal, 2), metal, 0)
  assert.deepEqual(two, { ...none, picks: { metal: ['abysium', 'noqual'] } })
  assert.deepEqual([picked(two, metal), needsChoice(two, [metal])], [[0, 2], false])
  assert.equal(toggled(two, metal, 1), two) // the most allowed
  assert.deepEqual(option(hydra, two).selections, [{ id: 'c1/e1', option_indices: [0, 2] }])
  assert.deepEqual(option(hydra, toggled(toggled(two, metal, 0), metal, 2)).selections, [])
  assert.deepEqual(picked({ ...none, picks: { metal: ['gone', 'djezet'] } }, metal), [1])
  // One that's picked unless the GM says otherwise.
  const usual = structuredClone(skymetal)
  usual.changes[1].effects[1].selection.options[2].default = true
  const [m] = choicesOf(usual)
  assert.deepEqual([picked(none, m), option({ options: [usual] }, none).selections], [[2], []])
  const cleared = toggled(none, m, 2)
  assert.deepEqual([picked(cleared, m), option({ options: [usual] }, cleared).selections], [[], [{ id: 'c1/e1', option_indices: [] }]])
  assert.deepEqual(option(hydra, { option: 'skymetal', picks: null }).selections, [])
  assert.deepEqual(option({ options: [usual] }, { ...none, picks: { metal: null } }).selections, []) // as picked() has it
})

test('an option is applied from the entry as published, and one with a pick that is gone can be chosen again', async () => {
  const sent = []
  const apply = async (creature, { template, selections }) => { sent.push([template.name, template.monster_template.changes, selections]); return { creature, patches: { selections: choicesOf(skymetal) } } }
  const run = async (params) => (await replay(hydra, [{ id: '01S', kind: 'option', on: true, params }], apply, new Map())).rows[0]
  assert.ok((await run({ option: 'skymetal', picks: { metal: ['djezet'] } })).after)
  assert.deepEqual(sent, [['Skymetal', skymetal.changes, [{ id: 'c1/e1', option_indices: [1] }]]]) // without lab_ids
  const gone = await run({ option: 'skymetal', picks: { metal: ['lead'] } })
  assert.deepEqual([gone.refused, gone.choices.length, gone.error.message], [true, 1, 'Skymetal has no such choice: metal, lead'])
  assert.match((await run({ option: 'gone' })).error.message, /no option “gone”/)
})

test('an option knows the templates printed with it, while it is on', () => {
  const step = { kind: 'option', on: true, params: { option: 'greater', name: 'Greater Jacks' } }
  const elite = { kind: 'template', on: true, params: { name: 'Elite' } }
  assert.deepEqual(brought([jacks], step), ['Elite'])
  assert.deepEqual(brought([jacks], { ...step, on: false }), [])
  assert.deepEqual(brought([jacks], elite), [])
  assert.deepEqual([stepOf([step], jacks), stepOf([{ ...step, on: false }], jacks)], [step, undefined])
  assert.equal(changeLabel([step, elite]), 'Greater Jacks, with Elite')
  assert.equal(stepLabel({ kind: 'option', params: { option: 'scorpion-tails' } }), 'Scorpion tails')
  const metals = (...metal) => ({ kind: 'option', on: true, params: { option: 'skymetal', name: 'Skymetal', picks: { metal } } })
  assert.equal(changeLabel([metals('djezet'), elite], [skymetal]), 'Skymetal: Djezet, with Elite')
  assert.deepEqual([metals('abysium', 'noqual'), metals(), metals('gone')].map((s) => stepLabel(s, [skymetal])), ['Skymetal: Abysium and Noqual', 'Skymetal', 'Skymetal'])
  const two = structuredClone(skymetal) // one that asks two things
  two.changes.push({ effects: [{ operation: 'select', selection: { id: 'type', min: 0, max: 1, options: [{ id: 'fire', name: 'Fire' }] } }] })
  const both = metals('abysium', 'noqual')
  both.params.picks.type = ['fire']
  assert.equal(stepLabel(both, [two]), 'Skymetal: Abysium and Noqual; Fire')
})

test('a choice that another option has on already says so, once', () => {
  const two = [skymetal, { ...skymetal, id: 'more', name: 'More metal' }]
  const step = (option, ...metal) => ({ id: option, kind: 'option', on: true, params: { option, picks: { metal } } })
  const [abysium] = choicesOf(skymetal)[0].selection.options
  const says = (steps) => steps.map((s) => alreadyIn(two, steps, s)(abysium))
  assert.deepEqual(says([step('more'), step('skymetal', 'abysium')]), ['Skymetal', undefined])
  assert.deepEqual(says([step('more', 'abysium'), step('skymetal')]), [undefined, 'More metal'])
  assert.deepEqual(says([step('more', 'abysium'), step('skymetal', 'abysium')]), ['Skymetal', undefined]) // the last one put on is first
  assert.deepEqual(says([step('more'), { ...step('skymetal', 'abysium'), on: false }]), [undefined, undefined])
})

test('a choice can bring a template of its own', () => {
  const [Elite, Weak] = [{ name: 'Elite' }, { name: 'Weak' }]
  const worm = { id: 'brood', name: 'Brood', changes: [{ effects: [{ operation: 'select', selection: { id: 'worm', min: 1, max: 2, options: [{ id: 'azure' }, { id: 'crimson', templates: [Elite] }, { id: 'pale', templates: [Elite, Weak] }] } }] }] }
  const on = (...worm) => ({ option: 'brood', picks: { worm } })
  const names = (ts) => ts.map((t) => t.name)
  assert.deepEqual([names(templatesOf(worm, on('azure'))), names(templatesOf(worm, on('crimson', 'pale')))], [[], ['Elite', 'Weak']])
  assert.deepEqual(names(templatesOf({ ...worm, templates: [Weak] }, on('crimson'))), ['Weak', 'Elite'])
  assert.deepEqual(names(asksOf(worm)(on('crimson'), on('azure', 'crimson')).adds), [])
  assert.deepEqual(names(asksOf(worm)(on('azure'), on('azure', 'crimson')).adds), ['Elite'])
  // A stored pick without its template says so.
  const step = { kind: 'option', on: true, params: on('crimson') }
  assert.deepEqual([brought([worm], step), brought([worm], { ...step, params: on('azure') })], [['Elite'], []])
  // The usual choice counts until the GM says otherwise.
  const usual = structuredClone(worm)
  usual.changes[0].effects[0].selection.options[1].default = true
  assert.deepEqual([names(templatesOf(usual, { option: 'brood' })), names(templatesOf(usual, on()))], [['Elite'], []])
})

test("what a printed option does to the numbers isn't the GM's own drift", () => {
  const at = (ac) => ({ stat_block: { creature_type: { level: 1 }, defense: { ac: { value: ac } } } })
  const rows = [{ before: at(15), after: at(30) }]
  assert.equal(drift([{ kind: 'option' }], rows), 0)
  assert.notEqual(drift([{ kind: 'set' }], rows), 0)
})

test('finds where an option is printed: a sidebar of its name, or else a plain section', () => {
  const [winter, spring, jacks, own] = [{ name: 'Winter Horai', subtype: 'sidebar' }, { name: 'Spring And Autumn Horai', subtype: 'sidebar' }, { name: 'Greater Jacks' }, { name: 'Simurgh', subtype: 'sidebar' }]
  const hora = { name: 'Hora', sections: [winter, spring] }
  const simurgh = { name: 'Simurgh', sections: [own] }
  const all = [hora, simurgh, jacks]
  assert.deepEqual(placesOf(all, { name: 'Season', sidebars: ['Winter Horai', 'Spring And Autumn Horai', 'Gone'] }), [[hora, winter], [hora, spring]])
  assert.deepEqual(placesOf(all, { name: 'Simurgh' }), [[simurgh, own]])
  assert.deepEqual(placesOf(all, { name: 'Greater Jacks' }), [[jacks]])
  assert.deepEqual(placesOf(undefined, { name: 'Gone' }), [])
})

test('one thing given up for two options is a break from the book, and one added by two is not', () => {
  const choice = (id, ...ops) => ({ id, effects: ops.map((operation) => ({ operation })) })
  const [rear, horned] = [choice('rear-back', 'remove_item'), choice('horned', 'remove_item', 'add_item')]
  const option = (id) => ({ id, name: id, changes: [{ effects: [{ operation: 'select', selection: { id: 'replaces', options: [rear, horned, choice('yank', 'remove_item')] } }] }] })
  const all = [option('Block'), option('Blows')]
  const step = (name, pick, on = true) => ({ id: name, kind: 'option', on, params: { option: name, picks: { replaces: [pick] } } })
  const says = (steps, c = rear) => [giversOf(all, steps)(c), steps.map((s) => givenTwice(all, steps, s))]
  assert.deepEqual(says([step('Blows', 'rear-back'), step('Block', 'rear-back')]), [['Block', 'Blows'], [true, true]])
  assert.deepEqual(says([step('Blows', 'yank'), step('Block', 'rear-back')]), [['Block'], [false, false]])
  assert.deepEqual(says([step('Blows', 'rear-back', false), step('Block', 'rear-back')])[0], ['Block'])
  assert.deepEqual(says([step('Blows', 'horned'), step('Block', 'horned')], horned), [[], [false, false]])
})
