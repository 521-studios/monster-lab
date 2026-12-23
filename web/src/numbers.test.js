import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, tag } from './engine.js'
import { alsoMoves, numberAt, parse, parts, shown } from './numbers.js'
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
    offense: { offensive_actions: [{ name: 'Melee', offensive_action_type: 'attack', attack: { name: 'Melee', weapon: 'jaws', attack_type: 'melee', bonus: { bonuses: [9, 4, -1] }, damage: [{ formula: '1d6+2', damage_type: 'piercing' }] } }] },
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

test('leaves out what is not a number, not there, or not offered yet', () => {
  for (const p of ['/defense/hitpoints/0/resistances/1', '/defense/hitpoints/0/weaknesses/0', '/creature_type/level', '/offense/offensive_actions/0/attack/damage/0', '/creature_type/traits/0'])
    assert.equal(numberAt(wolf, `/stat_block${p}`), null, p)
})

test('reads whole numbers with any minus, and nothing else', () => {
  assert.deepEqual(['13', ' +3 ', '-4', '−4', '–4', '0'].map(parse), [13, 3, -4, -4, -4, 0])
  assert.deepEqual(['', '-', '1.5', '1d6', 'x', '1e3', '12345'].map(parse), Array(7).fill(null))
  assert.equal(parse(shown(-4, true)), -4)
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
  assert.deepEqual(moves, { Athletics: 2, 'Jaws attack': 2, 'Jaws damage': 2 })
  assert.deepEqual(alsoMoves(wolf, '/stat_block/defense/ac/value', 2), [])
})
