import test from 'node:test'
import assert from 'node:assert/strict'
import { asks, fittedWords, fittingsOf, leftOut, NONE, printed, readFittings, sameFittings } from './fittings.js'

const rune = (name, slot, ...levels) => ({ name, slot, game_id: name.toLowerCase(), grades: levels.map((level) => ({ level })) })
const all = {
  fundamental: [rune('Mythic Armor Potency', 'armor_potency', 20), rune('Armor Potency', 'armor_potency', 5, 11, 18), rune('Resilient', 'resilient', 8, 14, 20), rune('Mythic Resilent', 'resilient', 20)],
  property: [rune('Energy-Resistant', 'property', 8, 12), rune('Fortification', 'property', 12, 18), rune('Slick', 'property', 5, 8, 16)],
  material: [{ name: 'Cold Iron Armor', game_id: 'iron' }],
}
const shield = { fundamental: [rune('Reinforcing Rune', 'reinforcing', 4, 7, 10, 13, 16, 19)], property: [], material: [] }
const read = (name, item = 'Chain Mail', more = {}, slot = 'armor', from = all) => readFittings({ name, ...more }, item, slot, from)
const words = (now, slot = 'armor', from = all) => fittedWords(fittingsOf(now, slot, from))

test('a printed line is read, and gives what a step names', () => {
  const { now, unknown } = read('+2 greater resilient slick greater fortification low-grade cold iron chain mail')
  assert.equal(unknown, '')
  assert.equal(words(now), '+2 greater resilient slick greater fortification cold iron')
  const { runes, material } = fittingsOf(now, 'armor', all)
  assert.deepEqual(runes.map((r) => [r.name, r.grade]), [['Armor Potency (+2)', 11], ['Resilient (Greater)', 14], ['Slick', 5], ['Fortification (Greater)', 18]])
  assert.deepEqual([material.name, material.grade], ['Cold Iron Armor', 'low'])
  for (const [name, item] of [['+1 studded leather', 'Studded Leather Armor'], ['+1 half-plate', 'Half Plate'], ['+1 chainmail', 'Chain Mail'], ['chain mail', 'Chain Mail']]) assert.equal(read(name, item).unknown, '', name)
  assert.equal(words(read('+4 mythic resilient chain mail').now), '+4 mythic resilient')
  assert.ok(sameFittings(read('chain mail').now, NONE))
  assert.deepEqual(fittingsOf(NONE, 'armor', all), { runes: [], material: null })
})

test('a shield takes a reinforcing rune, by its grade', () => {
  const { now } = read('minor reinforcing steel shield', 'Steel Shield', {}, 'shield', shield)
  assert.equal(now.tough, 1)
  assert.equal(words({ ...now, tough: 6 }, 'shield', shield), 'supreme reinforcing')
  assert.deepEqual(fittingsOf({ ...now, tough: 6 }, 'shield', shield).runes.map((r) => [r.name, r.grade]), [['Reinforcing Rune (Supreme)', 19]])
})

test('the ids on a line go before its name, with what was chosen', () => {
  const choices = { damage_type: 'fire' }
  const runes = [{ game_id: 'armor potency', grade: 5 }, { game_id: 'energy-resistant', grade: 12, choices }]
  const { now } = read('odd words', 'Chain Mail', { runes })
  assert.equal(words(now), '+1 greater energy-resistant (fire)')
  assert.deepEqual(fittingsOf(now, 'armor', all).runes[1].choices, choices)
  assert.ok(!sameFittings(now, { ...now, property: [{ ...now.property[0], choices: { damage_type: 'cold' } }] }))
  // One the catalog doesn't have: the name is read, and what was chosen is said to be lost.
  assert.deepEqual(read('+1 energy-resistant chain mail', 'Chain Mail', { runes: [...runes, { game_id: 'x' }] }).unknown, 'what was chosen for its runes')
  assert.equal(read('+1 chain mail', 'Chain Mail', { runes, pending: 'rune' }).now.property.length, 0)
})

test('a word that is no rune is told', () => {
  assert.equal(read('+1 glamered chain mail').unknown, 'glamered')
  assert.equal(read('+1 true fortification chain mail').unknown, 'true fortification')
})

test('runes that ask for something say what', () => {
  assert.deepEqual([asks('Energy-Resistant'), asks('greater energy-resistant')].map((a) => a.key), ['damage_type', 'damage_type'])
  assert.equal(asks('bane').key, 'creature_trait')
  assert.equal(asks('Slick'), undefined)
  assert.equal(printed('Reinforcing Rune (Minor)'), 'minor reinforcing')
})

test("legacy dread's grades have names of their own", () => {
  const legacy = { ...all, property: [...all.property, rune('Dread', 'property', 6, 12, 18)] }
  for (const [grade, level] of [['lesser', 6], ['moderate', 12], ['greater', 18]]) {
    const { now, unknown } = read(`+2 ${grade} dread chain mail`, 'Chain Mail', {}, 'armor', legacy)
    assert.equal(unknown, '')
    const { grade: got, name } = fittingsOf(now, 'armor', legacy).runes[1]
    assert.deepEqual([got, name], [level, `Dread (${grade[0].toUpperCase()}${grade.slice(1)})`])
  }
  assert.equal(read('+2 dread chain mail', 'Chain Mail', {}, 'armor', legacy).unknown, 'dread')
})

test('the box says what a rune does that the stat block will not', () => {
  const put = (name, at, damage_type) => ({ row: rune(name, 'property', 8, 12), at, ...(damage_type ? { choices: { damage_type } } : {}) })
  const fire = put('Energy-Resistant', 0, 'fire')
  assert.equal(leftOut(fire, NONE), '') // the engine adds it
  assert.match(leftOut(put('Energy-Resistant', 0), NONE), /^Choose a damage type/)
  assert.match(leftOut(put('Energy-Absorbing', 0, 'acid'), NONE), /^Its reaction/)
  assert.match(leftOut(put('Slick', 0), NONE), /^What slick does/)
  assert.equal(leftOut(fire, { ...NONE, property: [fire] }), '')
})

test("a shield's reinforcing rune is unknown in an edition that has none, so the box says it would go", () => {
  const { now, unknown } = read('lesser reinforcing steel shield', 'Steel Shield', {}, 'shield', { fundamental: [], property: [], material: [] })
  assert.equal(now.tough, 0)
  assert.equal(unknown, 'lesser reinforcing')
})

test('the box says a mythic rune goes in an edition that has none', () => {
  const legacy = { ...all, fundamental: all.fundamental.filter((r) => !r.name.startsWith('Mythic')) }
  assert.equal(read('mythic resilient chain mail').unknown, '')
  assert.equal(read('mythic resilient chain mail').now.tough, 4)
  assert.equal(read('mythic resilient chain mail', 'Chain Mail', {}, 'armor', legacy).unknown, 'mythic')
  assert.equal(read('+4 chain mail').now.potency, 4)
  assert.equal(read('+4 chain mail', 'Chain Mail', {}, 'armor', legacy).unknown, '+4')
})

test("a printed suit's resistance type is read from its name, by its ids or without", () => {
  const types = (name, more) => { const { now, unknown } = read(name, 'Leather Armor', more); return [now.property.map((p) => [p.at, p.choices?.damage_type]), unknown] }
  const ids = { runes: [{ game_id: 'armor potency', grade: 11 }, { game_id: 'energy-resistant', grade: 12 }] }
  assert.deepEqual(types('+2 greater cold-resistant leather armor', ids), [[[1, 'cold']], ''])
  assert.deepEqual(types('+2 greater fire resistant greater resilient leather armor'), [[[1, 'fire']], ''])
  assert.deepEqual(types('+1 lightning-resistant leather armor'), [[[0, 'electricity']], ''])
  assert.deepEqual(types('+2 greater energy-resistant leather armor', ids), [[[1, undefined]], ''])
  const { now } = read('+2 greater cold-resistant leather armor', 'Leather Armor', ids)
  assert.match(leftOut({ ...now.property[0], choices: undefined }, now), /^Choose a damage type/)
  assert.equal(leftOut(now.property[0], now), '')
})
