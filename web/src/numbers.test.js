import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, tag } from './engine.js'
import { LEVEL, abilityDamage, alsoMoves, alsoSays, changedNumbers, levelChoice, levelOf, readLevel, valueAt, difference, drift, isSigned, numberAt, targetAt, parse, parseFormula, parts, plus, shown, spanAt, staleDC, valueUnder, within } from './numbers.js'
import { replay } from './replay.js'

const raw = {
  'game-id': 'w', schema_version: 1.4, name: 'Wolf',
  stat_block: {
    creature_type: { level: 1 },
    senses: { perception: { value: 7 } },
    statistics: { str: 2, dex: 4, con: 1, int: -4, wis: 2, cha: -2, skills: [{ name: 'Athletics', value: 5 }, { name: 'Stealth', value: 7 }] },
    defense: {
      ac: { value: 15 },
      saves: { fort: { name: 'Fort', value: 6 }, ref: { name: 'Ref', value: 9 }, will: { name: 'Will', value: 5 } },
      hitpoints: [{ hp: 24, resistances: [{ name: 'fire', value: 5 }, { name: 'physical' }] }],
    },
    offense: { offensive_actions: [{ name: 'Melee', offensive_action_type: 'attack', attack: { name: 'Melee', weapon: 'jaws', attack_type: 'melee', bonus: { bonuses: [9, 4, -1] }, damage: [{ formula: '1d6+2', damage_type: 'piercing' }, { effect: 'Knockdown' }, { formula: '+2', damage_type: 'piercing', notes: 'Elite' }, { formula: '1', damage_type: 'fire', persistent: true }] } }],
      speed: { movement: [{ name: '35 feet', subtype: 'speed', movement_type: 'walk', value: 35 }, { name: 'fly 50 feet', subtype: 'speed', movement_type: 'fly', value: 50 }, { name: 'fly', movement_type: 'fly' }] } },
  },
}
const wolf = tag(raw, 'base')

test('names what a path shows, and targets it by lab_id', () => {
  const n = (p) => numberAt(wolf, `/stat_block${p}`)
  assert.deepEqual(n('/statistics/skills/1/value'), { path: '/stat_block/statistics/skills/1/value', target: '/stat_block/statistics/skills/@base.stealth.0/value', name: 'Stealth', value: 7, sign: true })
  assert.equal(n('/offense/offensive_actions/0/attack/bonus/bonuses').target, '/stat_block/offense/offensive_actions/@base.melee.0/attack/bonus/bonuses/0')
  assert.equal(n('/offense/offensive_actions/0/attack/bonus/bonuses').name, 'Jaws attack')
  assert.equal(n('/defense/hitpoints/0/resistances/0').name, 'Fire resistance')
  assert.equal(n('/defense/saves/ref/value').name, 'Reflex')
})

test('names an ability DC, and its save only if there is more than one', () => {
  const dc = (dc, save_type) => ({ dc, save_type })
  const c = tag({ name: 'Drake', stat_block: {
    creature_type: { level: 5 },
    interaction_abilities: [{ name: 'Lure', saving_throw: [dc(18, 'Will')] }],
    defense: { automatic_abilities: [{ name: 'frightful presence', saving_throw: [dc(20, 'Will')] }], reactive_abilities: [{ name: 'Wing Buffet', saving_throw: [dc(21, 'Fort'), { dc: 5 }, { save_type: 'Will' }] }] },
    offense: { offensive_actions: [{ name: 'Breath', offensive_action_type: 'ability', ability: { name: 'Breath Weapon', saving_throw: [dc(22, 'Ref'), dc(22, 'Fort')] } }] },
  } }, 'base')
  const n = (p) => numberAt(c, `/stat_block${p}`)
  assert.equal(n('/interaction_abilities/0/saving_throw/0').name, 'Lure DC')
  assert.equal(n('/defense/automatic_abilities/0/saving_throw/0').name, 'Frightful presence DC')
  assert.equal(n('/defense/reactive_abilities/0/saving_throw/0').name, 'Wing Buffet DC (Fortitude)')
  assert.equal(n('/defense/reactive_abilities/0/saving_throw/1').name, 'Wing Buffet DC')
  assert.equal(n('/defense/reactive_abilities/0/saving_throw/2'), null)
  const breath = n('/offense/offensive_actions/0/ability/saving_throw/0')
  assert.equal(breath.name, 'Breath Weapon DC (Reflex)')
  const { creature } = apply(c, { kind: 'bonus', id: 'x', v: 1, params: { target: breath.target, amount: 2, on: 'value' } })
  assert.deepEqual(creature.stat_block.offense.offensive_actions[0].ability.saving_throw.map((s) => s.dc), [24, 22])
})

test('names Speeds and damage, and an ability wherever it is', () => {
  const n = (p) => numberAt(wolf, `/stat_block/offense${p}`)
  assert.deepEqual(['0', '1'].map((i) => n(`/speed/movement/${i}`)).map((s) => [s.name, s.value, s.step, s.unit]), [['Speed', 35, 5, ' feet'], ['Fly Speed', 50, 5, ' feet']])
  assert.deepEqual(['0', '3'].map((i) => n(`/offensive_actions/0/attack/damage/${i}`)).map((s) => [s.name, s.value]), [['Jaws piercing damage', '1d6+2'], ['Jaws persistent fire damage', '1']])
  const aura = { name: 'Aura', subtype: 'ability', text: 'It deals 2d6 fire damage (DC 22 basic Reflex save).', saving_throw: [{ dc: 22, save_type: 'Ref', text: 'DC 22 basic Reflex' }], damage: [{ formula: '2d6', damage_type: 'fire' }] }
  const places = ['offense/offensive_actions/0/ability', 'defense/automatic_abilities/0', 'defense/reactive_abilities/0', 'defense/hitpoints/0/automatic_abilities/0', 'interaction_abilities/0']
  const c = tag({ name: 'Salamander', stat_block: {
    creature_type: { level: 5 },
    interaction_abilities: [aura],
    defense: { automatic_abilities: [aura], reactive_abilities: [aura], hitpoints: [{ hp: 9, automatic_abilities: [aura] }] },
    offense: { offensive_actions: [{ name: 'Aura', ability: aura }] },
  } }, 'base')
  for (const at of places.map((p) => `/stat_block/${p}`)) {
    assert.equal(numberAt(c, `${at}/saving_throw/0`)?.name, 'Aura DC', at)
    assert.equal(numberAt(c, `${at}/damage/0`)?.name, 'Aura fire damage', at)
    assert.deepEqual(spanAt(c, `${at}/damage/0`), { field: 'text', start: 9, end: 12 }, at)
    assert.deepEqual(spanAt(c, `${at}/saving_throw/0`), { field: 'text', start: 26, end: 31 }, at)
  }
  assert.equal(spanAt(wolf, '/stat_block/offense/offensive_actions/0/attack/damage/0'), null)
})

test("an ability's text follows its damage's type and persistence, or says it can't", () => {
  const make = (text, ...damage) => tag({ name: 'Dragon', stat_block: { creature_type: { level: 9 }, interaction_abilities: [{ name: 'Force Pulse', subtype: 'ability', text, damage }] } }, 'base')
  const at = '/stat_block/interaction_abilities/0/damage/0'
  const set = (c, field, value) => apply(c, { kind: 'set', id: 'x', v: 1, params: { target: `${targetAt(c, at)}/${field}`, value } }).creature
  const pulse = make('It deals 2d6+2 force damage.', { formula: '2d6+2', damage_type: 'force' })
  assert.deepEqual(abilityDamage(pulse, at), { name: 'Force Pulse', follows: true })
  const mental = set(pulse, 'damage_type', 'mental')
  assert.equal(valueAt(mental, '/stat_block/interaction_abilities/0/text'), 'It deals 2d6+2 mental damage.')
  assert.equal(valueAt(set(mental, 'persistent', true), '/stat_block/interaction_abilities/0/text'), 'It deals 2d6+2 persistent mental damage.')
  const vague = make('It deals 2d6+2 damage.', { formula: '2d6+2', damage_type: 'force' })
  assert.equal(abilityDamage(vague, at).follows, false)
  const both = make('2d6 spirit damage and 2d6 fire damage', { formula: '2d6', damage_type: 'spirit' }, { formula: '2d6', damage_type: 'fire' })
  assert.equal(abilityDamage(both, at).follows, true)
  assert.equal(abilityDamage(set(both, 'damage_type', 'fire'), at).follows, false) // the text stayed, and the box says so
  assert.equal(abilityDamage(wolf, '/stat_block/offense/offensive_actions/0/attack/damage/0'), null)
})

test('says where an ability still has the DC it was published with', () => {
  const curse = { name: 'Curse', subtype: 'ability', saving_throw: [{ dc: 32, text: 'DC 32 Fortitude' }], critical_failure: 'Immobilized (Escape DC 32).', failure: 'DC 320', stages: [{ name: 'Stage 1', text: 'drained 1' }, { name: 'Stage 2', text: 'a DC 32 Fortitude save' }] }
  const base = tag({ name: 'Augnagar', stat_block: { creature_type: { level: 14 }, interaction_abilities: [curse] } }, 'base')
  const { target } = numberAt(base, '/stat_block/interaction_abilities/0/saving_throw/0')
  assert.equal(staleDC(base, base, target), null)
  const { creature } = apply(base, { kind: 'bonus', id: 'x', v: 1, params: { target, amount: 1, on: 'value' } })
  assert.equal(staleDC(base, creature, target), null)
  const said = creature.stat_block.interaction_abilities[0]
  assert.deepEqual([said.critical_failure, said.failure, said.stages[1].text], ['Immobilized (Escape DC 33).', 'DC 320', 'a DC 33 Fortitude save'])
  // Two saves with one DC: whose the sentence gives can't be told, so it stays.
  const both = tag({ name: 'Cannon', stat_block: { creature_type: { level: 1 }, interaction_abilities: [{ name: 'Boom', subtype: 'ability', text: 'A DC 20 Reflex or Fortitude save.', failure: 'Stunned 1 (DC 20 to end).', saving_throw: [{ dc: 20 }, { dc: 20 }] }] } }, 'base')
  const one = numberAt(both, '/stat_block/interaction_abilities/0/saving_throw/0').target
  assert.deepEqual(staleDC(both, apply(both, { kind: 'bonus', id: 'x', v: 1, params: { target: one, amount: 1, on: 'value' } }).creature, one), { dc: 20, where: ['The description', "Failure's text"] })
  assert.equal(staleDC(wolf, wolf, '/stat_block/defense/ac/value'), null)
})

test('knows what is under the last step only from a replay of the same steps that all ran', () => {
  const [a, b] = [{ id: 'a', on: true }, { id: 'b', on: true, params: { value: '2d6' } }]
  const rows = [{ before: wolf }, { before: { hp: 7 } }]
  const at = (steps, r = rows) => valueUnder({ steps: [a, b], rows: r }, steps, '/hp')
  assert.equal(at([a, { ...b, params: { value: '3d6' } }]), 7)
  assert.equal(at([{ ...a, on: false }, b]), undefined)
  assert.equal(at([a, b, { id: 'c' }]), undefined)
  assert.equal(at([a, { id: 'c' }]), undefined)
  assert.equal(at([a, b], [{ error: 'down' }, rows[1]]), undefined)
  assert.equal(valueUnder(null, [a, b], '/hp'), undefined)
})

test('leaves out what is not a number, not there, or not offered yet', () => {
  for (const p of ['/defense/hitpoints/0/resistances/1', '/defense/hitpoints/0/weaknesses/0', '/creature_type/level', '/offense/offensive_actions/0/attack/damage/1', '/offense/offensive_actions/0/attack/damage/2', '/offense/speed/movement/2', '/creature_type/traits/0'])
    assert.equal(numberAt(wolf, `/stat_block${p}`), null, p)
})

test('reads whole numbers with any minus, and nothing else', () => {
  assert.deepEqual(['13', ' +3 ', '-4', '−4', '–4', '0'].map(parse), [13, 3, -4, -4, -4, 0])
  assert.deepEqual(['', '-', '1.5', '1d6', 'x', '1e3', '12345'].map(parse), Array(7).fill(null))
  assert.equal(parse(shown(-4, true)), -4)
})

test('reads a damage formula as the engine writes it, and nothing else', () => {
  assert.deepEqual(['2d8+4', ' 2D8 − 4', '02d08+0', '2d6', '+5', '−3', '0', '-0', '1d7+10'].map(parseFormula), ['2d8+4', '2d8-4', '2d8', '2d6', '5', '-3', '0', '0', '1d7+10'])
  assert.deepEqual(['', '2d', 'd6', '0d6', '2d0', '2d6+', '2d6+1d4', '2d6+1.5', '2d6 fire', undefined].map(parseFormula), Array(10).fill(null))
  assert.equal(parseFormula(shown('2d6-1')), '2d6-1')
  assert.deepEqual([plus('2d6', 1), plus('2d6+1', -1), plus('2d6+1', -2), plus('3', -4), plus(25, 5)], ['2d6+1', '2d6', '2d6-1', '-1', 30])
  assert.deepEqual([difference('2d8+4', '1d6-1'), difference('3', '1'), difference(30, 25)], [5, 2, 5])
})

test('says what damage is made of, through a change of dice', async () => {
  const target = numberAt(wolf, '/stat_block/offense/offensive_actions/0/attack/damage/0').target
  const steps = [
    { kind: 'bonus', params: { target: '/stat_block/statistics/str', name: 'Strength', amount: 1, on: 'value' } },
    { kind: 'bonus', params: { target, name: 'Jaws', amount: 2, on: 'value' } },
    { kind: 'set', params: { target, name: 'Jaws', value: '2d8+6' } },
  ].map((s, i) => ({ on: true, v: 1, id: `s${i}`, ...s }))
  const r = await replay(raw, steps, null, new Map())
  assert.deepEqual(r.rows.map((x) => x.after.stat_block.offense.offensive_actions[0].attack.damage[0].formula), ['1d6+3', '1d6+5', '2d8+6'])
  assert.deepEqual(parts(r.base, steps, r.rows, target), [[2, 'as published'], [1, 'Strength'], [3, 'your changes']])
  assert.deepEqual(parts(r.base, [], [], '/stat_block/offense/offensive_actions/@base.melee.0/attack/damage/@base.fire.0/formula'), [[1, 'as published']])
})

test('says what a number is made of', async () => {
  const id = (i, s) => ({ on: true, v: 1, id: `0${i}`, ...s })
  const HP = '/stat_block/defense/hitpoints/@base.item.0/hp'
  const steps = [
    { kind: 'template', params: { name: 'Elite' } },
    { kind: 'bonus', params: { target: '/stat_block/statistics/con', name: 'Constitution', amount: 1, on: 'value' } },
    { kind: 'bonus', params: { target: HP, name: 'HP', amount: 3, on: 'value' } },
    { kind: 'bonus', params: { target: HP, name: 'HP', amount: 2, on: 'value' }, on: false },
  ].map((s, i) => id(i, s))
  const apply = async (c) => {
    const creature = structuredClone(c)
    creature.stat_block.defense.hitpoints[0].hp += 10
    return { creature }
  }
  const r = await replay(raw, steps, apply, new Map())
  const at = r.creature.stat_block.defense.hitpoints[0].lab_id
  assert.deepEqual(parts(r.base, steps, r.rows, `/stat_block/defense/hitpoints/@${at}/hp`), [[24, 'as published'], [10, 'Elite template'], [1, 'Constitution'], [3, 'your changes']])
})

test('says what else an attribute moves, and by how much', () => {
  const moves = Object.fromEntries(alsoMoves(wolf, '/stat_block/statistics/str', 2))
  assert.deepEqual(moves, { Athletics: 2, 'Jaws attack': 2, 'Jaws piercing damage': 2 })
  assert.deepEqual(alsoMoves(wolf, '/stat_block/defense/ac/value', 2), [])
})

test('says where else an ability says its DC, but not the one on the button', () => {
  const c = tag({ name: 'Worm', stat_block: { creature_type: { level: 5 }, defense: { automatic_abilities: [{
    name: 'Engulf', subtype: 'ability', text: 'DC 25 Reflex or be engulfed (Escape DC 25).', failure: 'Take a DC 25 flat check. DC 250 is not it.', critical_failure: 'Nothing here.',
    stages: [{ name: 'Stage 1', text: 'sickened' }, { name: 'Stage 2', text: 'a DC 25 save' }], saving_throw: [{ dc: 25, save_type: 'Ref' }],
  }, {
    name: 'Gaze', subtype: 'ability', text: 'A DC 20 Will save.', saving_throw: [{ dc: 20, save_type: 'Will' }],
  }] } } }, 'base')
  const says = (i) => alsoSays(c, numberAt(c, `/stat_block/defense/automatic_abilities/${i}/saving_throw/0`).target, 1)
  assert.deepEqual(says(0), ['Escape DC 25', "Failure's text", "Stage 2's text"]) // the first in the text is the button
  assert.deepEqual(says(1), [])
  assert.deepEqual(alsoSays(c, '/stat_block/defense/ac/value', 1), [])
})

test('a level step moves the numbers or keeps them, and is a part of its own', async () => {
  const AC = '/stat_block/defense/ac/value'
  const steps = [
    { kind: 'bonus', params: { target: AC, name: 'AC', amount: 1, on: 'value' } },
    { kind: 'level', params: { by: 2, mode: 'move' } },
    { kind: 'level', params: { by: 1, mode: 'keep' } },
  ].map((s, i) => ({ on: true, v: 1, id: `s${i}`, ...s }))
  const r = await replay(raw, steps, null, new Map())
  assert.deepEqual(r.rows.map((x) => levelOf(x.after)), [1, 3, 4])
  assert.deepEqual(parts(r.base, steps, r.rows, LEVEL), [[1, 'as published'], [3, 'your changes']])
  const [published, own, moved] = parts(r.base, steps, r.rows, AC)
  assert.deepEqual([published, own, moved[1]], [[15, 'as published'], [1, 'your changes'], 'level change'])
  assert.equal(valueAt(r.creature, AC), 16 + moved[0])
  assert.ok(moved[0] > 0)
  assert.equal(readLevel(tag({ name: 'Bare', stat_block: { creature_type: { level: 1 } } }, 'base')), null)
})

test('says what a level change does, and what the GM asked for', () => {
  const pick = (...a) => { const { want, mode, noTable } = levelChoice(...a); return [want, mode, noTable] }
  assert.deepEqual(pick(null, 'move', 5, 0), ['move', 'move', undefined])
  assert.deepEqual(pick(null, 'move', 25, 0), ['move', 'keep', 25])
  assert.deepEqual(pick({ by: 21, mode: 'keep', auto: true }, 'keep', 5, 21), ['move', 'keep', 26])
  // Back in the tables with nothing saved since: the numbers are still kept, so it says so.
  assert.deepEqual(pick({ by: -1, mode: 'keep', auto: true }, 'move', 24, -1), ['move', 'keep', undefined])
  // A saved Move that a change under it took out of the tables: it isn't Keep until that is chosen.
  assert.deepEqual(pick({ by: 1, mode: 'move' }, 'keep', 24, 1), ['move', 'move', 25])
  const { how } = levelChoice(null, 'move', 24, 0)
  assert.deepEqual([how('move')(1), how('move')(-1), how('keep')(1)], [{ mode: 'keep', auto: true }, { mode: 'move' }, { mode: 'keep' }])
})

test('counts only the changes of your own in how far the numbers are from the level', async () => {
  const AC = '/stat_block/defense/ac/value'
  const template = async (c) => { const creature = structuredClone(c); creature.stat_block.defense.ac.value += 30; return { creature, patches: { applied_patches: [] } } }
  const elite = { on: true, v: 1, id: 't', kind: 'template', params: { game_id: 'e', name: 'Elite' } }
  const own = { on: true, v: 1, id: 'b', kind: 'bonus', params: { target: AC, name: 'AC', amount: 30, on: 'value' } }
  const by = async (...steps) => { const { rows, creature } = await replay(raw, steps, template, new Map()); return [drift(steps, rows), readLevel(creature) - levelOf(creature) - (readLevel(raw) - levelOf(raw))] }
  const [t, all] = await by(elite)
  assert.equal(t, 0)
  assert.ok(all > 0)
  const [n, same] = await by(own)
  assert.ok(n > 0 && n === same)
  assert.ok((await by(elite, own))[0] > 0)
  assert.equal((await by({ ...own, on: false }))[0], 0)
})

test('holds a stepped number to its range', () => {
  assert.equal(within(plus(0, -5), [0, 9999]), 0)
  assert.equal(within(plus(9998, 5), [0, 9999]), 9999)
  assert.equal(within(plus(3, -5), [0, 9999]), 0)
  assert.equal(within(plus(25, -5), [0, 9999]), 20)
  assert.equal(within(-2), -2)
  assert.equal(within('1d6+2'), '1d6+2')
})

test('says which numbers differ from an older version of the creature', () => {
  const now = structuredClone(raw)
  const { stat_block: b } = now
  b.creature_type.level = 2
  b.defense.ac.value = 17
  b.statistics.cha = 0
  b.statistics.skills = [{ name: 'Arcana', value: 3 }, { name: 'Athletics', value: 5 }, { name: 'Stealth', value: 9 }] // one more, which moves the rest
  b.defense.hitpoints[0].resistances[0].value = 10
  const { attack } = b.offense.offensive_actions[0]
  attack.bonus.bonuses = [11, 6, 1]
  attack.damage[0].formula = '1d8+2'
  b.offense.offensive_actions.unshift({ name: 'Melee', offensive_action_type: 'attack', attack: { name: 'Melee', weapon: 'claw', bonus: { bonuses: [7, 2, -3] }, damage: [] } })
  b.offense.speed.movement[0] = { name: '40 feet', movement_type: 'walk', value: 40 }
  const changed = (a, b) => changedNumbers(a, b).map((t) => t.replaceAll('\u00a0', ' '))
  assert.deepEqual(changed(raw, wolf), [])
  assert.deepEqual(changed(raw, now), ['Level 1 → 2', 'Stealth +7 → +9', 'Charisma −2 → +0', 'AC 15 → 17', 'Fire resistance 5 → 10', 'Speed 35 → 40', 'Jaws attack +9 → +11', 'Jaws piercing damage 1d6+2 → 1d8+2'])
  // In another order, nothing changed; with one name twice, only if both have it twice.
  const back = structuredClone(now)
  back.stat_block.offense.offensive_actions.reverse()
  back.stat_block.statistics.skills.reverse()
  assert.deepEqual(changed(now, back), [])
  back.stat_block.offense.offensive_actions.push({ ...back.stat_block.offense.offensive_actions[0], attack: { ...attack, bonus: { bonuses: [3, -2, -7] } } })
  assert.deepEqual(changed(now, back), [])
  assert.deepEqual(changed({ name: 'Wolf' }, now), [])
})

test('which numbers the stat block prints with a sign', () => {
  const c = tag({ stat_block: { statistics: { wis: 0, skills: [{ name: 'Stealth', value: 7 }] }, defense: { ac: { value: 15 }, saves: { ref: { value: 0 } } }, offense: { offensive_actions: [{ name: 'Melee', attack: { weapon: 'jaws', bonus: { bonuses: [9, 4, -1] }, damage: [{ formula: '1d6' }] } }] } } }, 'base')
  const at = (path) => isSigned(c, targetAt(c, `/stat_block${path}`))
  assert.deepEqual(['/statistics/wis', '/statistics/skills/0/value', '/defense/saves/ref/value', '/offense/offensive_actions/0/attack/bonus/bonuses/0'].map(at), [true, true, true, true])
  assert.deepEqual(['/defense/ac/value', '/offense/offensive_actions/0/attack/damage/0/formula', '/creature_type/level'].map(at), [false, false, false])
  assert.equal(isSigned(c, '/stat_block/statistics/skills/@base.gone.0/value'), false)
})
