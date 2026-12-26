import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tag } from './engine.js'
import { endAt, itemAt, writtenBy } from './items.js'
import { marksOn } from './marks.js'
import { numberAt } from './numbers.js'
import { replay, stepLabel } from './replay.js'
import { ACTIONS, NEW_STRIKE, bestBonus, fieldsFrom, ownStrike, previewStrike, strikeFields, strikeStep, strikeText, swappable, weaponStep } from './strikes.js'

const strike = (weapon, bonuses, formula, traits = []) => ({
  name: 'Melee', offensive_action_type: 'attack',
  attack: { name: 'Melee', attack_type: 'melee', weapon, bonus: { bonuses }, damage: [{ formula, damage_type: 'slashing' }], traits: traits.map((name) => ({ name })) },
})
const raw = {
  'game-id': 'g', schema_version: '1.4', edition: 'remastered',
  stat_block: {
    creature_type: { level: 2, traits: [] }, statistics: { str: 3, dex: 2 }, gear: [{ name: 'bastard sword' }],
    offense: { offensive_actions: [strike('bastard sword', [11, 6, 1], '1d8+3'), strike('claw', [11, 7, 3], '1d8+3', ['Agile']), { name: 'Leap', offensive_action_type: 'ability', ability: { name: 'Leap' } }] },
  },
}
const creature = tag(raw, 'base')
const weapon = (name, mode) => ({ name, 'game-obj': 'Weapons', aonid: 1, stat_block: { traits: [], offense: { weapon_modes: [mode] } } })
const rapier = weapon('Rapier', { subtype: 'melee', damage: [{ formula: '1d6', die_size: 6, damage_type: 'piercing' }], traits: [{ name: 'Deadly', value: 'd8' }, { name: 'Finesse' }] })
const bow = weapon('Longbow', { subtype: 'ranged', range: { range: 100 }, damage: [{ formula: '1d8', die_size: 8, damage_type: 'piercing' }], traits: [{ name: 'Uncommon' }, { name: 'Volley', value: '30 ft.' }] })
const row = { game_id: 'r', version: '1.0', name: 'Rapier' }
const run = (...steps) => replay(raw, steps.map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map(), async ({ game_id }) => ({ r: rapier, b: bow })[game_id])
const weapons = (c) => c.stat_block.offense.offensive_actions.map((a) => a.attack?.weapon || a.name)

test('a weapon is shown as the Strike this creature gets from it, or why not', () => {
  assert.deepEqual(previewStrike(creature, rapier), { lines: ['+11 [+6/+1], 1d6+3 piercing · deadly d8, finesse'] })
  assert.equal(previewStrike(creature, bow).refused[0], 'no ranged Strike to work from')
  const [sword] = creature.stat_block.offense.offensive_actions
  assert.deepEqual(previewStrike(creature, rapier, sword).lines, ['+11 [+6/+1], 1d6+3 piercing · deadly d8, finesse'])
  assert.equal(previewStrike(creature, bow, sword).refused[0], 'a ranged weapon')
  assert.equal(strikeText({ bonus: { bonuses: [5, 0, -5] }, damage: [{ formula: '1d4' }] }), '+5 [+0/−5], 1d4')
})

test('a weapon joins the Strikes of its kind and the gear as one change, and can be changed', async () => {
  const { creature: c, rows } = await run(weaponStep(row), { kind: 'bonus', params: { target: `${ACTIONS}/@S0.melee.0/attack/damage/@S0.piercing.0/formula`, amount: 2, on: 'value' } })
  for (const r of rows) assert.ok(r.after, r.error?.message || r.waiting)
  assert.deepEqual([weapons(c), c.stat_block.gear.map((g) => g.name), c.stat_block.offense.offensive_actions[2].attack.damage[0].formula], [['bastard sword', 'claw', 'rapier', 'Leap'], ['bastard sword', 'rapier'], '1d6+5'])
  const marked = marksOn(c, rows[0]).applied_patches[0].operations.map((o) => o.path.replace('/stat_block/', ''))
  assert.ok(marked.includes('offense/offensive_actions/2') && !marked.some((p) => /actions\/[013]/.test(p)), marked.join())
  assert.equal(stepLabel(weaponStep(row)), 'Added Strike rapier')
})

test('a weapon can take the place of one, and waits if that is gone', async () => {
  const [sword, , leap] = creature.stat_block.offense.offensive_actions
  const swap = weaponStep(row, sword)
  assert.equal(stepLabel(swap), 'Swapped Strike bastard sword → rapier')
  const { creature: c } = await run(swap)
  assert.deepEqual([weapons(c), c.stat_block.gear.map((g) => g.name)], [['rapier', 'claw', 'Leap'], ['rapier']])
  const { rows } = await run({ kind: 'remove', params: { target: `${ACTIONS}/@${sword.lab_id}` } }, swap, weaponStep({ ...row, game_id: 'b' }))
  assert.ok(rows[1].waiting)
  assert.match(rows[2].error.message, /ranged/)
  assert.deepEqual([swappable(sword), swappable(leap)], [true, false])
})

test('a hand-written Strike is stored, shown, and opened again as written', async () => {
  const end = endAt(creature, `${ACTIONS}/-/attack`)
  assert.deepEqual([end.what, endAt(creature, `${ACTIONS}/-`).what], ['Strike', 'ability'])
  const fields = { name: 'tail', kind: 'ranged', bonus: '+9', damage: '2d8+4', type: 'bludgeoning', traits: 'agile, reach 10 feet', range: '30' }
  const step = strikeStep(end.section, fields)
  assert.deepEqual([stepLabel(step), strikeFields(step.params)], ['Added Strike tail', fields])
  assert.equal(step.params.from, undefined)
  const row = { game_id: 'b', version: '1.4', name: 'Longbow', item: bow }
  assert.deepEqual(strikeStep(end.section, fields, row).params, { ...step.params, from: { game_id: 'b', version: '1.4', name: 'Longbow' } })
  const { creature: c } = await run(step)
  const at = c.stat_block.offense.offensive_actions.findIndex((a) => a.attack?.weapon === 'tail')
  assert.equal(strikeText(c.stat_block.offense.offensive_actions[at].attack), '+9 [+5/+1], 2d8+4 bludgeoning · agile, reach 10 feet, range increment 30 feet')
  assert.equal(writtenBy([{ id: 'S0', ...step }], itemAt(c, `${ACTIONS}/${at}`)).id, 'S0')
  assert.equal(numberAt(c, `${ACTIONS}/${at}/attack/bonus/bonuses`)?.value, 9)
  // Stored with its keys in another order it's still the form's; with more in it than the form holds, it isn't.
  const { item } = step.params
  const own = (more) => ownStrike({ section: ACTIONS, item: { ...Object.fromEntries(Object.entries(item).reverse()), attack: { ...item.attack, ...more } } })
  assert.deepEqual([own(), own({ damage: [...item.attack.damage, { formula: '1d6' }] }), own({ traits: undefined }), own({ bonus: undefined })], [true, false, false, false])
  assert.ok(ownStrike(strikeStep(ACTIONS, { ...NEW_STRIKE, name: 'fist', bonus: '-1', damage: '1' }).params))
})

test('what the form refuses, and what it starts with', () => {
  const ok = { ...NEW_STRIKE, name: 'jaws', bonus: '8', damage: '1d6' }
  assert.ok(strikeStep(ACTIONS, ok))
  for (const bad of [{ name: ' ' }, { bonus: 'x' }, { bonus: '' }, { damage: '2d' }, { kind: 'ranged', range: 'far' }, { kind: 'ranged', range: '0' }]) assert.equal(strikeStep(ACTIONS, { ...ok, ...bad }), null, JSON.stringify(bad))
  assert.deepEqual([bestBonus(creature, 'melee'), bestBonus(creature, 'ranged')], ['+11', ''])
  assert.deepEqual(fieldsFrom(bow), { name: 'longbow', kind: 'ranged', bonus: '', damage: '1d8', type: 'piercing', traits: 'volley 30 feet', range: '100' })
})
