import test from 'node:test'
import assert from 'node:assert/strict'
import { tag } from './engine.js'
import { endAt, itemAt, removeParams } from './items.js'
import { replay, stepLabel } from './replay.js'
import { addEntry, addSpell, changeFocus, changeOften, changeSlots, entryAt, fixedRank, kindOf, oftenChoices, oftenOf, ranksWith, slotsOf, spellAt, spellNote, startNumbers } from './spells.js'

const ACTIONS = '/stat_block/offense/offensive_actions'
const spell = (name, more = { count: 1 }) => ({ name, links: [], ...more })
const raw = () => ({
  name: 'Mage', 'game-id': 'g', schema_version: '1.4', edition: 'remastered',
  stat_block: {
    creature_type: { level: 7, traits: [] }, statistics: {}, senses: { perception: { value: 7 } },
    offense: { offensive_actions: [
      { name: 'Arcane Spontaneous Spells', offensive_action_type: 'spells', spells: { name: 'Arcane Spontaneous Spells', spell_type: 'Spontaneous Spells', spell_tradition: 'Arcane', saving_throw: { dc: 25 }, spell_attack: 17, spell_list: [
        { level: 4, level_text: '4th', spells: [spell('fly'), spell('slow', { count_text: '3 slots' })] },
        { level: 1, level_text: '1st', spells: [spell('fear', { count_text: 'self only; 1 slot' })] },
        { level: 4, level_text: '(4th)', cantrips: true, spells: [spell('light')] },
      ] } },
      { name: 'Divine Innate Spells', offensive_action_type: 'spells', spells: { name: 'Divine Innate Spells', saving_throw: { dc: 23 }, spell_list: [
        { level: 5, level_text: '5th', spells: [spell('scrying', { count_text: 'at will, to one plane, or two' })] },
        { level: 2, level_text: '(2nd)', constant: true, spells: [spell('see invisibility')] },
      ] } },
    ] },
  },
})
const creature = tag(raw(), 'base')
const run = (doc, ...steps) => replay(doc, steps.map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map())
const [own, innate] = [0, 1].map((i) => `${ACTIONS}/${i}/spells`)
const at = (path) => spellAt(creature, path)

test('a spell and an entry are found on the stat block, and named in the history', () => {
  const found = itemAt(creature, `${own}/spell_list/0/spells/1`)
  assert.deepEqual([found.what, found.name, found.rank, found.item.name], ['spell', 'slow', '4th', 'slow'])
  assert.equal(stepLabel({ kind: 'remove', params: removeParams(found) }), 'Removed slow (4th)')
  assert.equal(removeParams(itemAt(creature, `${own}/spell_list/2/spells/0`)).name, 'light (cantrip, 4th)')
  assert.equal(removeParams(itemAt(creature, `${ACTIONS}/0`)).name, 'Arcane Spontaneous Spells')
  assert.equal(endAt(creature, `${innate}/spell_list/-`).label, 'Add a spell to Divine Innate Spells')
  assert.equal(endAt(creature, `${ACTIONS}/-/spells`).what, 'spells')
})

test('kinds are read from the names books use', () => {
  const kinds = { 'Arcane Prepared Spells': 'prepared', 'Divine Spells Prepared': 'prepared', 'Bard Composition Spells': 'focus', 'Occult Witch Hexes': 'focus', 'Monk Ki Spells': 'focus', 'Divine Rituals': 'ritual', 'Primal Innate Spells': 'innate', Spells: 'innate', 'Spells Known': 'spontaneous' }
  for (const [name, kind] of Object.entries(kinds)) assert.equal(kindOf({ name }), kind, name)
})

test('how often is read and changed without losing the note after it', async () => {
  assert.deepEqual([{ count: 1 }, { count: 3 }, { count_text: 'x2' }, { count_text: '×3; self only' }, { count_text: 'self only; at will' }, { count_text: 'self only' }, { count: 2, count_text: 'x2' }, { count_text: 'at will self only' }].map(oftenOf), ['1', '3', '2', '3', 'at will', '1', '2', 'at will'])
  const counted = { ...at(`${own}/spell_list/0/spells/0`), spell: spell('fly', { count: 3, count_text: 'x3' }) }
  assert.equal(changeOften('t', counted, '1').params.value.count, 1) // else "(x3)" would show again
  const path = `${innate}/spell_list/0/spells/0`
  const { target } = itemAt(creature, path)
  assert.equal(changeOften(target, at(path), 'at will'), null)
  const step = changeOften(target, at(path), '3')
  assert.equal(stepLabel(step), 'Scrying at will → ×3')
  const { creature: c } = await run(raw(), step)
  const [now] = c.stat_block.offense.offensive_actions[1].spells.spell_list[0].spells
  assert.equal(now.count_text, '×3; to one plane, or two')
  assert.deepEqual(changeOften(target, at(path), '1').params.value, 'to one plane, or two')
  assert.deepEqual(oftenChoices('prepared', '7'), ['1', '2', '3', '4', '5', '7'])
  assert.deepEqual(oftenChoices('focus'), [])
})

test('making a spell constant moves it to a list of its own, as one step', () => {
  const [once, constant] = [`${innate}/spell_list/0/spells/0`, `${innate}/spell_list/1/spells/0`].map((p) => [itemAt(creature, p).target, at(p)])
  const on = changeOften(...once, 'constant')
  assert.equal(stepLabel(on), 'Scrying at will → constant')
  assert.deepEqual([on.params.replaces, on.params.item.constant, on.params.item.level_text, on.params.item.spells[0].count_text], [once[1].spell.lab_id, true, '(5th)', 'to one plane, or two'])
  const off = changeOften(...constant, 'at will')
  assert.deepEqual([off.params.item.constant, off.params.item.level_text, off.params.item.spells[0].count_text], [undefined, '2nd', 'at will'])
  assert.equal(changeOften(...constant, 'constant'), null)
})

test('the engine puts spells in book order, and moves slots with the end of a rank', async () => {
  const ends = (c, i) => c.stat_block.offense.offensive_actions[i].spells.spell_list.map((l) => `${l.constant ? 'constant ' : ''}${l.level_text} ${l.spells.map((s) => s.name + (s.count_text ? ` (${s.count_text})` : '')).join(', ')}`)
  const { section } = endAt(creature, `${own}/spell_list/-`)
  const add = (name, level, cantrip) => addSpell(section, entryAt(creature, section), { name, cantrip }, { level })
  const on = changeOften(itemAt(creature, `${innate}/spell_list/0/spells/0`).target, at(`${innate}/spell_list/0/spells/0`), 'constant')
  const { creature: c, rows } = await run(raw(), add('Vampiric Touch', 4), add('Fireball', 3), add('Daze', 4, true), on, addEntry({ tradition: 'primal', kind: 'innate', dc: 20, attack: null }))
  for (const r of rows) assert.ok(r.after, r.waiting || r.error?.message)
  assert.deepEqual(ends(c, 0), ['4th fly, slow, vampiric touch (3 slots)', '3rd fireball', '1st fear (self only; 1 slot)', '(4th) daze, light'])
  assert.deepEqual(ends(c, 1), ['constant (5th) scrying (to one plane, or two)', 'constant (2nd) see invisibility'])
  const moved = changeOften('x', { ...at(`${own}/spell_list/1/spells/0`), kind: 'innate' }, 'constant')
  assert.equal(moved.params.item.spells[0].count_text, 'self only')
})

test('a spell is added by its rank, and cantrips and focus spells take the entry’s', () => {
  const { section } = endAt(creature, `${innate}/spell_list/-`)
  const entry = entryAt(creature, section)
  const fireball = { name: 'Fireball', aonid: 1530, level: 3, traditions: ['arcane', 'primal'] }
  const step = addSpell(section, entry, fireball, { level: 5, often: 'at will' })
  assert.equal(stepLabel(step), 'Added fireball (5th, at will) to Divine Innate Spells')
  assert.deepEqual(step.params.item.spells[0].links[0], { alt: 'fireball', aonid: 1530, 'game-obj': 'Spells', name: 'fireball', type: 'link' })
  assert.equal(step.params.item.level_text, '5th')
  assert.equal(addSpell(section, entry, { name: 'geas' }, { level: 3 }).params.item.spells[0].count, 1)
  assert.equal(stepLabel(addSpell(section, entry, fireball, { level: 3, often: 'constant' })), 'Added fireball (constant, 3rd) to Divine Innate Spells')
  assert.equal(spellNote(fireball, entry), '3rd · arcane, primal · not divine')
  assert.equal(spellNote({ level: 1, focus: true, traditions: [] }, entry), 'focus, 1st')
  assert.equal(ranksWith(entry, 'Scrying'), '5th')
  assert.equal(fixedRank(creature, entry, fireball), null)
  assert.equal(fixedRank(creature, entry, { cantrip: true }), 4) // half of 7, rounded up
  assert.equal(fixedRank(creature, { name: 'Focus Spells', spell_list: [{ level: 2, spells: [] }] }, fireball), 2)
})

test('slots and Focus Points are changed for the rank, beside a spell’s own note', async () => {
  const { section } = endAt(creature, `${own}/spell_list/-`)
  const rows = slotsOf(section, entryAt(creature, section))
  assert.deepEqual(rows.map((r) => [r.name, r.slots]), [['4th', 3], ['1st', 1]])
  const steps = [changeSlots(rows[0], 4), changeSlots(rows[1], 2)]
  assert.deepEqual(steps.map(stepLabel), ['4th slots 3 → 4', '1st slots 1 → 2'])
  const { creature: c, rows: ran } = await run(raw(), ...steps)
  for (const r of ran) assert.ok(r.after, r.error?.message)
  const lists = c.stat_block.offense.offensive_actions[0].spells.spell_list
  assert.deepEqual([lists[0].spells[1].count_text, lists[1].spells[0].count_text], ['4 slots', 'self only; 2 slots'])
  assert.deepEqual([changeSlots(rows[0], null).params.value, changeSlots(rows[0], 1).params.value], ['', '1 slot'])
  const { creature: f } = await run(raw(), changeFocus(section, entryAt(creature, section), 2))
  assert.equal(f.stat_block.offense.offensive_actions[0].spells.focus_points, 2)
})

test('an entry starts with the creature’s own numbers, or the book’s for its level', async () => {
  assert.deepEqual(startNumbers(creature), { tradition: 'arcane', dc: 25, attack: 17 })
  const divine = raw()
  divine.stat_block.offense.offensive_actions.shift()
  assert.equal(startNumbers(divine).tradition, 'divine')
  const none = raw()
  none.stat_block.offense.offensive_actions = []
  assert.deepEqual(startNumbers(none), { tradition: 'arcane', dc: 25, attack: 17 }) // level 7, high
  none.stat_block.creature_type.level = 30
  assert.deepEqual(startNumbers(none), { tradition: 'arcane', dc: '', attack: '' })
  const step = addEntry({ tradition: 'divine', kind: 'focus', dc: 22, attack: null, points: 2 })
  assert.equal(stepLabel(step), 'Added Divine Focus Spells, DC 22')
  const { creature: c } = await run(raw(), step, addEntry({ tradition: 'occult', kind: 'ritual', dc: null, attack: null, points: 1 }))
  const all = c.stat_block.offense.offensive_actions.filter((a) => a.spells)
  assert.deepEqual([all.length, all[2].spells.focus_points, all[2].spells.spell_attack, all[3].spells.saving_throw, all[3].spells.name], [4, 2, undefined, undefined, 'Occult Rituals'])
})
