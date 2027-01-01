import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tag } from './engine.js'
import { SPEEDS, newSpeed, abilityFields, abilityStep, addedText, alignmentOf, alignmentStep, defenseItem, endAt, itemAt, itemText, removeParams, speedItem, staysOf, traitItem, traitStep, writtenBy } from './items.js'
import { numberAt, parts, pathAt, targetAt, valueAt } from './numbers.js'
import { marksOn } from './marks.js'
import { movedIds, withIds } from './strikes.js'
import { replay, stepLabel } from './replay.js'

const raw = {
  'game-id': 'g', schema_version: 1.4, name: 'Ghoul',
  stat_block: {
    creature_type: { level: 1, size: 'Medium', rarity: 'Common', creature_types: ['Undead'], traits: [{ name: 'Medium', classes: ['size'] }, { name: 'Undead', classes: ['creature_type'] }] },
    senses: { perception: { value: 7 } },
    statistics: { str: 1, dex: 4, con: 1, int: 1, wis: 2, cha: 2, skills: [] },
    interaction_abilities: [{ name: 'Stench' }],
    defense: { ac: { value: 16 }, saves: { fort: { value: 4 }, ref: { value: 9 }, will: { value: 5 } }, hitpoints: [{ hp: 20, immunities: [{ name: 'poison' }] }] },
    offense: { speed: { movement: [{ name: '30 feet', movement_type: 'walk', value: 30 }] }, offensive_actions: [
      { name: 'Melee', offensive_action_type: 'attack', attack: { name: 'Melee', weapon: 'jaws', attack_type: 'melee', bonus: { bonuses: [9, 5, 1] }, damage: [{ formula: '1d6+1', damage_type: 'piercing' }] } },
      { name: 'Paralysis', offensive_action_type: 'ability', ability: { name: 'Paralysis' } }] },
  },
}
const ghoul = tag(raw, 'base')
const TRAITS = '/stat_block/creature_type/traits'
const run = async (...steps) => {
  const r = await replay(raw, steps.map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map())
  for (const row of r.rows) assert.ifError(row.error)
  return r
}
const end = (path) => endAt(ghoul, `/stat_block/${path}/-`)

test('finds what a path shows, and names it', () => {
  const at = (p) => { const f = itemAt(ghoul, `/stat_block/${p}`); return f && [f.what, f.name, f.target.replace('/stat_block/', '')] }
  assert.deepEqual(at('creature_type/traits/1'), ['trait', 'Undead', 'creature_type/traits/@base.undead.0'])
  assert.deepEqual(at('defense/hitpoints/0/immunities/0'), ['immunity', 'poison', 'defense/hitpoints/@base.item.0/immunities/@base.poison.0'])
  assert.deepEqual(at('offense/offensive_actions/0'), ['Strike', 'jaws', 'offense/offensive_actions/@base.melee.0'])
  assert.deepEqual(at('offense/offensive_actions/1/ability'), ['ability', 'Paralysis', 'offense/offensive_actions/@base.paralysis.0'])
  for (const p of ['defense/ac/value', 'creature_type/creature_types', 'creature_type/traits/9', 'creature_type/traits/-']) assert.equal(at(p), null, p)
  assert.equal(end('defense/hitpoints/0/weaknesses').section, '/stat_block/defense/hitpoints/@base.item.0/weaknesses')
  assert.equal(end('statistics/skills'), null)
})

test('a second size takes the place of the first; other traits are added', async () => {
  const large = traitStep(ghoul, TRAITS, traitItem({ name: 'Large' }))
  assert.equal(stepLabel(large), 'Changed size Medium → Large')
  const rare = traitStep(ghoul, TRAITS, traitItem({ name: 'Rare' }))
  const evil = traitStep(ghoul, TRAITS, traitItem({ name: 'Evil', game_id: 'x', aonid: 3, edition: 'legacy', about: 'rules text' }))
  assert.deepEqual([rare, evil].map(stepLabel), ['Changed rarity Common → Rare', 'Added trait Evil'])
  assert.ok(!JSON.stringify(evil).includes('rules text'))
  const { creature_type: type } = (await run(large, rare, evil)).creature.stat_block
  assert.deepEqual(type.traits.map((t) => t.name), ['Rare', 'Evil', 'Large', 'Undead'])
  assert.deepEqual([type.size, type.rarity], ['Large', 'Rare'])
})

test('adds Speeds and defenses, which later changes can name', async () => {
  const fly = { kind: 'add', params: { section: end('offense/speed/movement').section, item: speedItem('fly', 20) } }
  const weak = { kind: 'add', params: { section: end('defense/hitpoints/0/weaknesses').section, item: defenseItem('weakness', { name: 'physical', value: 5, except: 'except silver' }) } }
  assert.deepEqual([fly, weak].map(stepLabel), ['Added fly Speed 20 feet', 'Added weakness physical 5'])
  assert.equal(itemText('Speed', speedItem('walk', 25)), 'Speed 25 feet')
  assert.deepEqual(defenseItem('immunity', { name: 'fire', value: 5 }), { name: 'fire', subtype: 'immunity', type: 'stat_block_section' })
  const { creature } = await run(fly, weak, { kind: 'bonus', params: { target: '/stat_block/offense/speed/movement/@S0.fly-20-feet.0/value', amount: 10, on: 'value' } })
  assert.equal(valueAt(creature, '/stat_block/offense/speed/movement/@S0.fly-20-feet.0/name'), 'fly 30 feet')
  assert.equal(creature.stat_block.defense.hitpoints[0].weaknesses[0].modifiers[0].name, 'except silver')
})

test('adds a weakness with no number, as the book prints some', async () => {
  const crabs = { kind: 'add', params: { section: end('defense/hitpoints/0/weaknesses').section, item: defenseItem('weakness', { name: 'fear of crabs', value: undefined, except: '' }) } }
  assert.equal(stepLabel(crabs), 'Added weakness fear of crabs')
  const { creature } = await run(crabs)
  const at = '/stat_block/defense/hitpoints/0/weaknesses/0'
  assert.ok(!('value' in valueAt(creature, at)))
  assert.equal(itemAt(creature, at).name, 'fear of crabs')
})

test('changes and removes what is on the HP line, and says what stays', async () => {
  const hydra = structuredClone(raw)
  const { defense } = hydra.stat_block
  defense.hitpoints = [
    { hp: 90, name: 'body', automatic_abilities: [{ name: 'stench' }, { name: 'fast healing', value: 10 }] },
    { hp: 15, automatic_abilities: [{ name: 'plus 5 temporary HP' }] },
  ]
  const c = tag(hydra, 'base')
  const at = (i, j) => `/stat_block/defense/hitpoints/${i}/automatic_abilities/${j}`
  const [stench, healing, temporary] = [[0, 0], [0, 1], [1, 0]].map(([i, j]) => itemAt(c, at(i, j)))
  assert.deepEqual([stench, healing, temporary].map((f) => f.name), ['stench, body', 'fast healing 10, body', 'plus 5 temporary HP'])
  assert.deepEqual([[0, 0], [0, 1], [1, 0]].map(([i, j]) => numberAt(c, at(i, j))?.name), [undefined, 'Fast healing, body', undefined])
  assert.deepEqual([0, 1].map((i) => endAt(c, at(i, '-')).label), ['Add to the HP line, body', 'Add to the HP line'])
  assert.equal(staysOf(c, stench), 'Its Stench ability stays: remove that on its own.')
  assert.equal(staysOf(c, itemAt(c, '/stat_block/interaction_abilities/0')), 'Stench stays on its HP line: remove that on its own.')
  assert.equal(staysOf(c, healing), null)
  const off = { kind: 'remove', params: removeParams(stench) }
  assert.equal(stepLabel(off), 'Removed stench, body')
  const r = await replay(hydra, [
    { kind: 'bonus', params: { target: numberAt(c, at(0, 1)).target, amount: -3, on: 'value' } }, off, { kind: 'remove', params: removeParams(temporary) },
  ].map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map())
  for (const row of r.rows) assert.ifError(row.error)
  const { stat_block: b } = r.creature
  assert.deepEqual(b.defense.hitpoints.map((h) => (h.automatic_abilities || []).map((a) => `${a.name} ${a.value}`)), [['fast healing 7'], []])
  assert.equal(b.interaction_abilities.length, 1)
})

test('an ability goes where the book puts it, and can be opened again', async () => {
  const fields = { name: 'Wing Buffet', action: 'Reaction', traits: ['mental'], trigger: 'It is hit.', text: 'It hits back.', save: '', dc: '', basic: false }
  const buffet = abilityStep(end('defense/automatic_abilities').section, fields)
  assert.equal(buffet.params.section, '/stat_block/defense/reactive_abilities')
  assert.equal(stepLabel(buffet), 'Added ability Wing Buffet')
  assert.deepEqual(abilityFields(buffet.params), fields)
  assert.equal(abilityStep(buffet.params.section, { ...fields, action: '' }).params.section, '/stat_block/defense/automatic_abilities')
  const howl = abilityStep(end('offense/offensive_actions').section, { name: 'Howl', action: 'Two Actions', traits: [], trigger: 'left over', text: 'Loud.' })
  assert.equal(addedText(howl.params), 'ability Howl')
  assert.deepEqual(abilityFields(howl.params), { name: 'Howl', action: 'Two Actions', traits: [], trigger: '', text: 'Loud.', save: '', dc: '', basic: false })
  const { creature } = await run(buffet, howl)
  const found = itemAt(creature, '/stat_block/offense/offensive_actions/2/ability')
  assert.equal(writtenBy([{ id: 'S0', ...buffet }, { id: 'S1', ...howl }], found).id, 'S1')
  assert.equal(writtenBy([{ id: 'S0', ...buffet }], itemAt(ghoul, '/stat_block/interaction_abilities/0')), null)
})

test('a written save is a number that moves, in the text too', async () => {
  const fields = { name: 'Tephra', action: '', traits: ['disease'], trigger: '', text: 'Whoever breathes it attempts a DC 17 save.', save: 'Fort', dc: 17, basic: true }
  const step = abilityStep(end('offense/offensive_actions').section, fields)
  assert.deepEqual(abilityFields(step.params), fields)
  assert.equal(step.params.item.ability.saving_throw[0].text, 'DC 17 basic Fortitude')
  const at = '/stat_block/offense/offensive_actions/2/ability'
  const number = numberAt((await run(step)).creature, `${at}/saving_throw/0`)
  assert.deepEqual([number.name, number.value], ['Tephra DC', 17])
  const { creature } = await run(step, { kind: 'bonus', params: { target: number.target, amount: -2, on: 'value' } })
  const { saving_throw: [save], text } = valueAt(creature, at)
  assert.deepEqual([save.dc, save.text, text], [15, 'DC 15 basic Fortitude', 'Whoever breathes it attempts a DC 15 save.'])
})

test('a change to a written ability\'s DC stays on it when it\'s renamed or becomes a reaction', async () => {
  const fields = { name: 'Aura', action: '', traits: ['aura'], trigger: '', text: 'Hot.', save: 'Ref', dc: 17, basic: false }
  const { section } = end('defense/automatic_abilities')
  const was = abilityStep(section, fields)
  const now = abilityStep(section, { ...fields, name: 'Other', action: 'Reaction' })
  const { target } = numberAt((await run(was)).creature, '/stat_block/defense/automatic_abilities/0/saving_throw/0')
  const follow = (params) => withIds(params, movedIds(was.params.item, now.params.item, 'S0', [was.params.section, now.params.section]))
  const { creature } = await run(now, { kind: 'bonus', params: follow({ target, amount: 3, on: 'value' }) }, { kind: 'remove', params: follow({ target: `${section}/@S0.aura.0/traits/@S0.aura.0` }) })
  const ability = valueAt(creature, '/stat_block/defense/reactive_abilities/0')
  assert.deepEqual([ability.saving_throw[0].dc, ability.traits], [20, []])
  assert.deepEqual(follow({ replaces: 'S0.aura.0' }), { replaces: 'S0.other.0' }) // a borrowed one in its place
})

test('removes an item, and what else names it', async () => {
  const step = { kind: 'remove', params: removeParams(itemAt(ghoul, `${TRAITS}/1`)) }
  assert.equal(stepLabel(step), 'Removed trait Undead')
  const { creature, rows } = await run(step, step)
  assert.deepEqual([creature.stat_block.creature_type.traits.length, creature.stat_block.creature_type.creature_types.length], [1, 0])
  assert.ok(rows[1].waiting)
})

test('a number on an added item says where it came from', async () => {
  const steps = [{ id: 'S0', on: true, v: 1, kind: 'add', params: { section: end('offense/speed/movement').section, item: speedItem('fly', 20) } }]
  const { rows, base } = await replay(raw, steps, null, new Map())
  assert.deepEqual(parts(base, steps, rows, '/stat_block/offense/speed/movement/@S0.fly-20-feet.0/value'), [[20, 'as added']])
})

test('an alignment changes as one, and says so', async () => {
  const legacy = tag({ ...raw, stat_block: { creature_type: { traits: ['Chaotic', 'Evil'].map((name) => ({ name, classes: ['alignment'] })) } } }, 'base')
  const says = (to) => stepLabel(alignmentStep(legacy, to))
  assert.deepEqual([says('Neutral Evil'), says('Neutral'), says('')], ['Changed alignment CE → NE', 'Changed alignment CE → N', 'Changed alignment CE → none'])
  // Fails with an engine that sets the field and leaves the traits.
  const { creature } = await replay(legacy, [{ id: 'A', on: true, v: 1, ...alignmentStep(legacy, 'Neutral Evil') }], null, new Map())
  assert.equal(alignmentOf(creature), 'Neutral Evil')
})

test('on a Remastered creature Evil is a trait like any other', async () => {
  const { creature } = await run(traitStep(ghoul, TRAITS, traitItem({ name: 'evil', edition: 'remastered' })))
  const { traits, alignment } = creature.stat_block.creature_type
  assert.deepEqual([traits[1].name, traits[1].classes, alignment], ['evil', undefined, undefined])
})

test('removing a rarity makes a creature Common', async () => {
  const rare = traitStep(ghoul, TRAITS, traitItem({ name: 'Rare' }))
  const { creature } = await run(rare)
  const back = { kind: 'remove', params: removeParams(itemAt(creature, `${TRAITS}/0`)) }
  assert.equal(stepLabel(back), 'Changed rarity Rare → Common')
  assert.equal((await run(rare, back)).creature.stat_block.creature_type.rarity, 'Common')
})

test('marks follow their item when one before it goes, and a removal marks nothing', async () => {
  const two = structuredClone(raw)
  const actions = two.stat_block.offense.offensive_actions
  actions.splice(1, 0, { ...structuredClone(actions[0]), attack: { ...structuredClone(actions[0].attack), weapon: 'claw' } })
  const steps = [
    { kind: 'bonus', params: { target: '/stat_block/offense/offensive_actions/@base.melee.1/attack/damage/@base.piercing.0/formula', amount: 2, on: 'value' } },
    { kind: 'remove', params: { target: '/stat_block/offense/offensive_actions/@base.melee.0' } },
    { kind: 'add', params: { section: end('defense/hitpoints/0/weaknesses').section, item: defenseItem('weakness', { name: 'fire', value: 5 }) } },
    { kind: 'add', params: { section: end('defense/hitpoints/0/weaknesses').section, item: defenseItem('weakness', { name: 'cold', value: 5 }) } },
    { kind: 'remove', params: { target: '/stat_block/defense/hitpoints/@base.item.0/weaknesses/@S2.fire.0' } },
  ].map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s }))
  const { creature, rows } = await replay(two, steps, null, new Map())
  for (const row of rows) assert.ok(row.after, row.error?.message || row.waiting)
  assert.equal(creature.stat_block.offense.offensive_actions[0].attack.weapon, 'claw')
  const paths = rows.map((r) => marksOn(creature, r).applied_patches[0].operations.map((o) => o.path.replace('/stat_block/', '')))
  assert.deepEqual(paths, [['offense/offensive_actions/0/attack/damage/0/formula'], [], [], ['defense/hitpoints/0/weaknesses/0'], []])
})

test('a place is found again after the items before it change', async () => {
  const at = `${TRAITS}/1`
  const target = targetAt(ghoul, at)
  assert.equal(pathAt(ghoul, target), at)
  const { creature } = await run({ kind: 'remove', params: removeParams(itemAt(ghoul, `${TRAITS}/0`)) })
  assert.equal(pathAt(creature, target), `${TRAITS}/0`)
  assert.equal(pathAt(creature, targetAt(ghoul, `${TRAITS}/0`)), null)
  assert.equal(pathAt(creature, `${TRAITS}/-`), `${TRAITS}/-`)
})

test("a Speed can be set to 0: the floor on penalties isn't for the GM", async () => {
  const slow = tag({ ...raw, stat_block: { ...raw.stat_block, offense: { speed: { movement: [speedItem('walk', 25)] } } } }, 'base')
  const target = targetAt(slow, '/stat_block/offense/speed/movement/0/value')
  const { creature } = await replay(slow, [{ id: 'A', on: true, kind: 'bonus', v: 1, params: { target, amount: -25, on: 'value' } }], null, new Map())
  assert.equal(creature.stat_block.offense.speed.movement[0].value, 0)
})

test('a new Speed starts as a kind the creature lacks', () => {
  const has = (...types) => newSpeed(types.map((movement_type) => ({ movement_type })))
  assert.deepEqual([newSpeed(undefined), has('walk'), has('walk', 'fly', 'climb'), has(undefined, 'teleport'), has(...SPEEDS)], ['walk', 'fly', 'swim', 'fly', 'other'])
})
