import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, tag } from './engine.js'
import { stepLabel } from './replay.js'
import { gearData, printed, readRunes, runeSteps, runedName, strikesOf, swapLoses, weaponLink } from './runes.js'

const known = { property: ['Flaming', 'Wounding', 'Ghost Touch', 'Returning'], material: ['Cold Iron Weapon', 'Silver Weapon'] }
const link = (type, name) => ({ type: 'link', 'game-obj': type, name, alt: name, aonid: 1 })
const line = (name, weapon = 'longsword', ...more) => ({ name, links: [...more, link('Weapons', weapon)] })
const strike = (weapon, traits = []) => ({ name: 'Melee', offensive_action_type: 'attack', attack: { name: 'Melee', attack_type: 'melee', weapon, bonus: { bonuses: [11, 6, 1] }, damage: [{ formula: '1d8+4', damage_type: 'slashing' }], traits: traits.map((name) => ({ name, type: 'trait' })) } })
const make = (gear, ...strikes) => tag({ 'game-id': 'g', schema_version: '1.4', edition: 'remastered', stat_block: { creature_type: { level: 2, traits: [] }, statistics: { str: 3, dex: 2 }, gear: [gear], offense: { offensive_actions: strikes } } }, 'base')
const run = (creature, steps, id = 'S') => steps.reduce((c, s, i) => {
  const r = apply(c, { id: `${id}${i}`, v: 1, ...s })
  assert.equal(r.status, 'applied', r.reason)
  return tag(r.creature, `${id}${i}`)
}, creature)

test('a printed name is read, and written back in the order the engine reads', () => {
  const same = (name, weapon) => assert.equal(runedName(readRunes(line(name, weapon), known)), name)
  for (const n of ['longsword', '+1 longsword', '+1 striking longsword', '+4 mythic striking longsword', '+3 major striking greater flaming ghost touch longsword', '+1 striking low-grade cold iron longsword', 'silver longsword']) same(n)
  same('+1 striking spiked longsword') // a word that isn't a rune stays
  same('+1 crossbow with 10 bolts', 'crossbow')
  same('+1 daggers', 'dagger')
  assert.deepEqual(readRunes(line('+2 greater striking wounding greater flaming cold iron longsword'), known), { potency: 2, striking: 'greater striking', property: ['wounding', 'greater flaming'], material: 'cold iron', other: '', base: 'longsword' })
  assert.equal(runedName(readRunes(line('returning striking dagger', 'dagger'), known)), 'striking returning dagger')
  assert.equal(readRunes(line('+1 longsword'), { property: [], material: [] }).potency, 1)
  assert.equal(readRunes({ name: '+1 fancy blade' }, known).base, 'fancy blade')
  assert.equal(printed('Called (Weapon Rune)'), 'called')
  assert.deepEqual(['Flaming (Greater)', 'Silver Weapon (Low-Grade)', 'Cold Iron Weapon', 'Ghost Touch'].map(printed), ['greater flaming', 'low-grade silver', 'cold iron', 'ghost touch'])
})

test('naming runes changes the line and the Strikes with it, but no number', () => {
  const c = make(line('longsword'), strike('longsword', ['versatile P']), strike('longsword'), strike('claw'))
  const [entry] = c.stat_block.gear
  const from = readRunes(entry, known)
  const to = { ...from, potency: 1, striking: 'striking', property: ['flaming'] }
  const after = run(c, runeSteps(c, entry, from, to, { striking: link('Equipment', 'Striking'), flaming: link('Equipment', 'Flaming') }))
  const [gear] = after.stat_block.gear
  assert.equal(gear.name, '+1 striking flaming longsword')
  assert.deepEqual(gear.links.map((l) => l.name).sort(), ['flaming', 'longsword', 'striking'])
  const attacks = after.stat_block.offense.offensive_actions.map((a) => a.attack)
  assert.deepEqual(attacks.map((a) => a.traits.map((t) => t.name)), [['magical', 'versatile P'], ['magical'], []])
  for (const a of attacks) assert.deepEqual([a.bonus.bonuses, a.damage[0].formula], [[11, 6, 1], '1d8+4'])

  // The run above named its steps S0 and on.
  const named = runeSteps(c, entry, from, to, { striking: link('Equipment', 'Striking'), flaming: link('Equipment', 'Flaming') }).map((s, i) => ({ ...s, id: `S${i}`, group: 'G' }))
  const back = run(after, runeSteps(after, gear, readRunes(gear, known), from, {}, named), 'T')
  assert.equal(back.stat_block.gear[0].name, 'longsword')
  assert.deepEqual(back.stat_block.gear[0].links.map((l) => l.name), ['longsword'])
  assert.deepEqual(back.stat_block.offense.offensive_actions.map((a) => a.attack.traits.map((t) => t.name)), [['versatile P'], [], []])
})

test('a link that names the runes too leaves the weapon its own name', () => {
  const entry = line('+1 hatchet', '+1 hatchet')
  assert.deepEqual([readRunes(entry, known).potency, readRunes(entry, known).base], [1, 'hatchet'])
  assert.equal(readRunes(line('+1 striking spiked gauntlet', '+1 striking spiked gauntlet'), known).striking, 'striking')
  const c = make(entry, strike('keen returning hatchet'), strike('keen returning hatchet'), strike('keen longsword'))
  assert.equal(strikesOf(c, c.stat_block.gear[0]).length, 2) // and finds its Strikes, which name other runes
})

const row = (name, id, ...levels) => ({ name, game_id: id, entry_id: `e-${id}`, slot: 'property', grades: levels.map((level) => ({ level })) })
const catalog = {
  fundamental: [row('Striking', 'str', 4, 12, 19), row('Weapon Potency', 'pot', 2, 10, 16), row('Mythic Striking', 'mstr', 20), row('Mythic Weapon Potency', 'mpot', 20)],
  property: [row('Flaming', 'fla', 8, 15), row('Returning', 'ret', 3)],
  material: [row('Cold Iron Weapon', 'iron'), row('Silver Weapon', 'silv')],
}
const obj = (id, grade) => ({ game_id: id, entry_id: `e-${id}`, entry_type: 'equipment', ...(grade ? { grade } : {}) })
const data = (entry, to) => { const from = readRunes(entry, known); return gearData(entry, from, { ...from, ...to }, catalog) }

test("the line's data gets the runes and material its name says", () => {
  const plain = { ...line('longsword'), game_id: 'w', qty: 1 }
  assert.deepEqual(data(plain, { potency: 2, striking: 'greater striking', property: ['greater flaming', 'returning'], material: 'low-grade cold iron' }), {
    runes: [obj('pot', 10), obj('str', 12), obj('fla', 15), obj('ret')], material: obj('iron', 'low'),
  })
  assert.deepEqual(data(plain, { potency: 4, striking: 'mythic striking', material: 'silver' }), { runes: [obj('mpot'), obj('mstr')], material: obj('silv') })
  assert.deepEqual(data(line('+1 longsword'), { striking: 'striking' }).runes, [obj('pot', 2), obj('str', 4)]) // before the data has any
})

test("a published line's own runes stay, and only what goes is taken off", () => {
  const own = { ...obj('pot', 2), note: 'its own', lab_id: 'x' }
  const entry = { ...line('+1 striking vicious silver longsword'), game_id: 'w', runes: [own, obj('str', 4), obj('vic')], material: obj('silv') }
  const { lab_id, ...kept } = own
  assert.deepEqual(data(entry, { striking: '' }), { runes: [kept, obj('vic')], material: obj('silv') }) // vicious isn't in this catalog
  assert.deepEqual(data(entry, { potency: 0, striking: '', material: '' }), { runes: [obj('vic')], material: null })
  const odd = { ...line('+1 mithral longsword'), game_id: 'w', runes: [obj('pot', 2)], material: obj('mith') } // nor is mithral
  assert.deepEqual(data(odd, { potency: 2 }), { runes: [obj('pot', 10)], material: obj('mith') })
})

test('no data when part of it is unknown, so that the engine marks the line', () => {
  const plain = { ...line('longsword'), game_id: 'w' }
  assert.equal(data(plain, { property: ['wounding'] }), undefined)
  assert.equal(data(plain, { property: ['greater returning'] }), undefined) // it has no such grade
  assert.equal(data(plain, { material: 'glass' }), undefined)
  assert.equal(data({ ...line('+1 longsword'), game_id: 'w', runes: [] }, { potency: 0 }), undefined) // the name and the data differ
  assert.equal(data({ ...line('+1 vicious longsword'), game_id: 'w', pending: 'rune' }, { potency: 2 }), undefined)
  assert.deepEqual(data({ ...line('+1 longsword'), game_id: 'w', pending: 'rune' }, { potency: 2 }).runes, [obj('pot', 10)]) // known again
  assert.equal(data(line('+1 vicious longsword'), { potency: 2 }), undefined) // no data of its own to go by
  const [step] = runeSteps(make(plain), make(plain).stat_block.gear[0], readRunes(plain, known), { ...readRunes(plain, known), potency: 1 })
  assert.ok(!('gear' in step.params))
})

test("the last rune off leaves a printed magical trait", () => {
  const c = make(line('+1 longsword'), strike('longsword', ['magical']))
  const [entry] = c.stat_block.gear
  const from = readRunes(entry, known)
  assert.deepEqual(runeSteps(c, entry, from, { ...from, potency: 0 }).map((s) => s.kind), ['set'])
})

test('a material alone is not magical, and nothing to change is no step', () => {
  const c = make(line('longsword'), strike('longsword'))
  const [entry] = c.stat_block.gear
  const from = readRunes(entry, known)
  assert.deepEqual(runeSteps(c, entry, from, from), [])
  assert.deepEqual(runeSteps(c, entry, from, { ...from, material: 'silver' }).map((s) => s.kind), ['set'])
})

test('the engine takes named runes off when the weapon is swapped', () => {
  const c = make(line('longsword'), strike('longsword'))
  const [entry] = c.stat_block.gear
  const from = readRunes(entry, known)
  const named = run(c, runeSteps(c, entry, from, { ...from, potency: 1 }))
  const club = { name: 'Club', 'game-obj': 'Weapons', aonid: 2, stat_block: { traits: [], offense: { weapon_modes: [{ subtype: 'melee', damage: [{ formula: '1d6', die_size: 6, damage_type: 'bludgeoning' }] }] } } }
  const r = apply(named, { id: 'X', v: 1, kind: 'equip', params: { item: club, replaces: named.stat_block.offense.offensive_actions[0].lab_id } })
  assert.equal(r.creature.stat_block.offense.offensive_actions[0].attack.bonus.bonuses[0], 10)
})

test('a swap says what it takes away: the runes, and changes the new Strike would not have', () => {
  const c = make(line('+1 striking longsword'), strike('longsword'))
  const [s] = c.stat_block.offense.offensive_actions
  const S = `/stat_block/offense/offensive_actions/@${s.lab_id}`
  const steps = [
    { id: 'A', on: true, group: 'G', params: { target: `/stat_block/gear/@${c.stat_block.gear[0].lab_id}/name` } },
    { id: 'B', on: true, group: 'G', params: { section: `${S}/attack/traits` } },
    { id: 'C', on: true, params: { target: `${S}/attack/damage/@A.fire.0/formula` } },
    { id: 'D', on: true, params: { target: `${S}/attack/bonus/bonuses/0` } },
  ]
  assert.deepEqual(swapLoses(c, steps, S, s, (x) => x.id), ['what is on its +1 striking longsword', '“C”'])
  const two = make(line('+1 dagger', 'dagger'), strike('dagger'), strike('dagger'))
  assert.deepEqual(swapLoses(two, [], S, two.stat_block.offense.offensive_actions[0], (x) => x.id), ['what is on its +1 dagger (its other Strike keeps it)'])
  const bare = make(line('longsword'), strike('longsword'))
  assert.deepEqual(swapLoses(bare, [], S, s, (x) => x.id), [])
})

test("a shield's boss or spikes are not a weapon to put runes on here", () => {
  assert.equal(weaponLink(line('greater sturdy shield with a +2 striking shield boss', 'shield boss')), null)
  assert.equal(weaponLink(line('+1 crossbow with 10 bolts', 'crossbow')).name, 'crossbow')
  assert.equal(weaponLink({ name: 'longsword' }), null)
})

test('what was chosen for a rune is a change of its own, on the line', () => {
  const runes = [{ game_id: 'a'.repeat(32), entry_type: 'equipment' }]
  const c = make({ ...line('bane longsword'), game_id: 'b'.repeat(32), entry_type: 'weapons', qty: 1, runes })
  const [entry] = c.stat_block.gear
  const all = { fundamental: [], property: [{ name: 'Bane', slot: 'property', game_id: 'a'.repeat(32), grades: [{ level: 4 }] }], material: [] }
  const from = readRunes(entry, { property: ['Bane'], material: [] })
  const chosen = (choices) => runeSteps(c, entry, from, from, {}, [], gearData(entry, from, from, all, { bane: choices }), true)
  const plants = { creature_trait: ['fungus', 'plant'] }
  assert.deepEqual(run(c, chosen(plants)).stat_block.gear[0].runes[0].choices, plants)
  assert.equal(run(c, chosen(null)).stat_block.gear[0].runes[0].choices, undefined)
  assert.deepEqual(runeSteps(c, entry, from, from), [])
  assert.equal(stepLabel(chosen(plants)[0]), 'Changed weapon bane longsword → bane (fungus and plant) longsword')
  assert.equal(stepLabel(chosen(null)[0]), "Changed what was chosen for bane longsword's runes")
})
