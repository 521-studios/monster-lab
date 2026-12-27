import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, tag } from './engine.js'
import { endAt, itemAt, removeParams, writtenBy } from './items.js'
import { partsIn } from './history.js'
import { changeLabel } from './replay.js'
import { ACTIONS, addDamage, addTrait, changeEffect, changeTrait, changed, effectSteps, effectsFor, hasOnce, laterAttacks, lostBySwap, movedIds, splitTrait, strikeStep, withIds } from './strikes.js'

const strike = {
  name: 'Melee', offensive_action_type: 'attack',
  attack: {
    name: 'Melee', attack_type: 'melee', weapon: 'Pincer', bonus: { bonuses: [27, 22, 17] },
    damage: [{ formula: '3d10+13', damage_type: 'bludgeoning', notes: 'on a hit' }, { formula: '+4' }, { effect: 'Grab' }],
    traits: [{ name: 'Deadly', value: '2d10', type: 'trait' }, { name: 'Magical', type: 'trait' }],
  },
}
const ability = (name, more) => ({ name, offensive_action_type: 'ability', ability: { name, ...more } })
const creature = tag({ stat_block: { offense: { offensive_actions: [strike, ability('Goblin Pox'), ability('Trample', { universal_monster_ability: {} }), ability('Knockdown')] } } }, 'base')
const S = `${ACTIONS}/@base.melee.0`
const run = (c, ...steps) => steps.reduce((c, s, i) => { const r = apply(c, { id: `s${i}`, v: 1, ...s }); assert.equal(r.status, 'applied', r.reason); return r.creature }, c)
const attack = (c) => c.stat_block.offense.offensive_actions.find((a) => a.attack).attack

test("a Strike's traits and damage are found, but not a template's bare number", () => {
  const at = (path) => itemAt(creature, `${ACTIONS}/0/attack/${path}`)
  assert.deepEqual(['traits/0', 'damage/0', 'damage/2'].map((p) => [at(p).what, at(p).name, at(p).on]), [['Strike trait', 'deadly 2d10', 'pincer'], ['damage', '3d10+13 bludgeoning damage', 'pincer'], ['damage', 'Grab', 'pincer']])
  assert.equal(at('damage/1'), null)
  assert.deepEqual(removeParams(at('traits/1')), { target: `${S}/attack/traits/@base.magical.0`, name: 'magical from its pincer' })
  assert.deepEqual(['traits', 'damage'].map((l) => endAt(creature, `${ACTIONS}/0/attack/${l}/-`).section), [`${S}/attack/traits`, `${S}/attack/damage`])
})

test('a type, a trait, an effect and more damage all go on, and say so', () => {
  const type = changed(`${S}/attack/damage/@base.bludgeoning.0/damage_type`, 'pincer damage', 'bludgeoning', 'fire', 'no type')
  const [value] = changeTrait(`${S}/attack/traits/@base.deadly.0`, 'pincer', { name: 'Deadly', value: '2d10' }, 'deadly', '3d10')
  const unholy = addTrait(`${S}/attack/traits`, 'pincer', { name: 'Unholy', game_id: 'g', aonid: 1, edition: 'remastered', about: 'x' })
  const bleed = addDamage(`${S}/attack/damage`, 'pincer', { formula: '1d6', type: 'bleed', persistent: true })
  const a = attack(run(creature, type, value, unholy, bleed))
  assert.deepEqual([a.damage[0].damage_type, a.damage[0].formula, a.damage[0].notes], ['fire', '3d10+13', 'on a hit'])
  assert.equal(a.traits.find((t) => t.name === 'Deadly').value, '3d10')
  assert.deepEqual(a.traits.find((t) => t.name === 'Unholy')['game-id'], 'g')
  assert.deepEqual(a.damage.map((d) => d.effect || d.damage_type || d.formula), ['fire', '+4', 'bleed', 'Grab'])
  assert.deepEqual(a.traits.map((t) => t.name), ['Deadly', 'Magical', 'Unholy'])
  assert.deepEqual([type, value, unholy, bleed].map((s) => changeLabel([s])), ['Changed pincer damage bludgeoning → fire', 'Changed pincer deadly 2d10 → 3d10', 'Added unholy to its pincer', 'Added 1d6 persistent bleed damage to its pincer'])
  assert.equal(lostBySwap([type, value, unholy, bleed].map((s) => ({ on: true, ...s })), S, creature.stat_block.offense.offensive_actions[0]).length, 4)
})

test('another name is another trait, told as one change', () => {
  const steps = changeTrait(`${S}/attack/traits/@base.magical.0`, 'pincer', { name: 'Magical' }, 'reach', '10 feet')
  assert.deepEqual(attack(run(creature, ...steps)).traits.map((t) => t.name).sort(), ['Deadly', 'reach'])
  assert.deepEqual([partsIn(steps).length, changeLabel(steps)], [1, 'Changed pincer magical → reach 10 feet'])
  assert.equal(changeTrait(S, 'pincer', { name: 'Magical' }, 'magical', ''), null)
})

test('a Strike without traits or damage can be given some', () => {
  const bare = structuredClone(creature)
  delete attack(bare).traits
  delete attack(bare).damage
  const a = attack(run(bare, addTrait(`${S}/attack/traits`, 'pincer', { name: 'agile' }), addDamage(`${S}/attack/damage`, 'pincer', { formula: '1' })))
  assert.deepEqual([a.traits.length, a.damage.length], [1, 1])
})

test("effects: the creature's own first, a published one with its link, and its ability only if asked for and missing", () => {
  assert.deepEqual(effectsFor(creature, creature.stat_block.offense.offensive_actions[0]), { own: ['goblin pox', 'Trample'], common: ['Improved Grab', 'Knockdown', 'Improved Knockdown', 'Push'] })
  const row = { entry_id: 'e', game_id: 'g', name: 'Push', version: '1.2', item: { name: 'Push', aonid: 9, 'game-obj': 'MonsterAbilities', type: 'ability', schema_version: 1.2, license: {}, text: 'x' } }
  const add = (name, row, too) => effectSteps(creature, `${S}/attack/damage`, 'pincer', name, row, too)
  assert.deepEqual([add('Push', row, false).length, add('Push', row, true).length, add('Push', null, true).length, add('Knockdown', row, true).length], [1, 2, 1, 1])
  const both = add('Push', row, true)
  assert.equal(both[0].params.item.links[0].aonid, 9)
  assert.equal(both[1].params.from.game_id, 'g')
  assert.equal(both[1].params.item.ability.universal_monster_ability.license, undefined)
  const c = run(creature, ...both)
  assert.ok(c.stat_block.offense.offensive_actions.some((a) => a.ability?.name === 'Push'))
  const at = c.stat_block.offense.offensive_actions.findIndex((a) => a.ability?.name === 'Push')
  assert.equal(writtenBy([{ id: 's1', ...both[1] }], itemAt(c, `${ACTIONS}/${at}`)), null) // its own form would drop its rules
})

test('reads a value typed after a trait that takes one', () => {
  assert.deepEqual([splitTrait('Reach 10 feet'), splitTrait('two-hand d10'), splitTrait('death effect')], [{ name: 'Reach', value: '10 feet' }, { name: 'two-hand', value: 'd10' }, { name: 'death effect', value: '' }])
})

test('says what the engine does to the later attacks', () => {
  const agile = addTrait(`${S}/attack/traits`, 'pincer', { name: 'agile' })
  assert.equal(laterAttacks(creature, 'base.melee.0', [agile]), 'its attacks go from +27/+22/+17 to +27/+23/+19.')
  assert.equal(laterAttacks(run(creature, agile), 'base.melee.0', [{ kind: 'remove', params: { target: `${S}/attack/traits/@s0.agile.0` } }]), 'its attacks go from +27/+23/+19 to +27/+22/+17.')
  assert.equal(laterAttacks(creature, 'base.melee.0', [addTrait(`${S}/attack/traits`, 'pincer', { name: 'reach' })]), 'its attacks stay +27/+22/+17.')
})

test('a Strike written again as another kind takes the later changes to it along', () => {
  const f = { name: 'claw', kind: 'melee', bonus: '+10', damage: '1d6', type: 'slashing', traits: 'agile', range: '' }
  const item = (f) => strikeStep(ACTIONS, f).params.item
  const now = item({ ...f, kind: 'ranged', type: 'piercing', traits: 'agile, reach 10 feet' })
  const moved = movedIds(item(f), now, 'x')
  assert.deepEqual(moved, [['x.melee.0', 'x.ranged.0'], ['x.slashing.0', 'x.piercing.0']])
  assert.deepEqual(movedIds(item(f), item({ ...f, name: 'talon', bonus: '+12' }), 'x'), [])
  const T = `${ACTIONS}/@x.melee.0/attack`
  const more = [changed(`${T}/damage/@x.slashing.0/persistent`, 'claw damage', 'no', true), addDamage(`${T}/damage`, 'claw', { formula: '1', type: 'fire' }), { kind: 'remove', params: { target: `${T}/traits/@x.agile.0` } }]
  const c = apply(tag({ stat_block: { offense: { offensive_actions: [] } } }, 'base'), { id: 'x', v: 1, kind: 'add', params: { section: ACTIONS, item: now } }).creature
  const a = attack(run(c, ...more.map((s) => ({ ...s, params: withIds(s.params, moved) }))))
  assert.deepEqual([a.damage.length, a.damage[0].persistent, a.traits.length], [2, true, 1])
  assert.deepEqual(withIds({ replaces: 'x.melee.0', target: '/@x.melee.01/a' }, moved), { replaces: 'x.ranged.0', target: '/@x.melee.01/a' })
})

test('a published effect given another name loses its link, as one change', () => {
  const on = { target: `${S}/attack/damage/@base.grab.0`, on: 'pincer', item: { effect: 'Grab' } }
  assert.deepEqual(changeEffect(on, 'pull').map((s) => s.kind), ['set'])
  const steps = changeEffect({ ...on, item: { effect: 'Grab', links: [{}] } }, 'pull')
  const last = attack(run(creature, ...steps)).damage.at(-1)
  assert.deepEqual([last.effect, last.links, changeLabel(steps)], ['pull', undefined, 'Changed pincer effect Grab → pull'])
})

test('only a trait with a value can come twice', () => {
  const strike = creature.stat_block.offense.offensive_actions[0]
  assert.deepEqual(['magical', 'deadly', 'agile'].map((n) => hasOnce(strike, n)), [true, false, false])
})
