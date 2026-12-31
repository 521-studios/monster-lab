import test from 'node:test'
import assert from 'node:assert/strict'
import { tag, untagItems } from './engine.js'
import { gearStep, lineOf, mainOf, plainItem, previewGear, previewOff, sameItem, strikeWith, takeOff, wornBy, wornSteps, wornText } from './gear.js'
import { endAt, itemAt } from './items.js'
import { actions } from './history.js'
import { difference, parts } from './numbers.js'
import { replay, replayWorn, stepLabel } from './replay.js'

const link = (name, aonid, obj) => ({ name, links: [{ name, aonid, 'game-obj': obj, type: 'link' }] })
const raw = {
  name: 'Guard', 'game-id': 'g', schema_version: '1.4', edition: 'remastered',
  stat_block: {
    creature_type: { level: 2, traits: [] },
    statistics: { str: 1, dex: 3, skills: [{ name: 'Acrobatics', value: 8 }, { name: 'Religion', value: 5 }, { name: 'Stealth', value: 9 }] },
    defense: { ac: { value: 18 }, saves: { fort: { value: 8 }, ref: { value: 9 }, will: { value: 5 } } },
    gear: [link('longsword', 1, 'Weapons'), link('+1 resilient studded leather', 5, 'Armor'), { name: 'rope' }],
    offense: { speed: { movement: [{ name: '25 feet', movement_type: 'walk', value: 25 }] }, offensive_actions: [] },
  },
}
const creature = tag(raw, 'base')
const armor = (name, aonid, bonus, cap, more = {}) => ({ name, aonid, 'game-obj': 'Armor', stat_block: { defense: { ac_bonus: { bonus_type: 'armor', bonus_value: bonus }, dex_cap: { bonus_cap: cap }, ...more } } })
const items = {
  leather: armor('Studded Leather Armor', 5, 2, 3),
  chain: armor('Chain Mail', 6, 4, 1, { check_penalty: { bonus_value: -2 }, speed_penalty: { bonus_value: -5 } }),
  steel: { name: 'Steel Shield', aonid: 3, 'game-obj': 'Shields', stat_block: { subtype: 'shield', defense: { ac_bonus: { bonus_type: 'shield', bonus_value: 2 }, hitpoints: { hardness: 5, hp: 20, break_threshold: 10 } } } },
}
const row = (id) => ({ game_id: id, version: '1.0', name: items[id].name, item: items[id] })
const run = (...steps) => replay(raw, steps.map((s, i) => ({ id: `S${i}`, on: true, v: 1, ...s })), null, new Map(), async ({ game_id }) => items[game_id])
const gear = (c) => c.stat_block.gear.map((g) => g.name)
const old = { entry: creature.stat_block.gear[1], row: row('leather') }

test('armor says what it would change, taking the place of what is worn', () => {
  assert.deepEqual(wornBy(creature).map((w) => [w.entry.name, w.slot]), [['+1 resilient studded leather', 'armor']])
  assert.deepEqual(previewGear(creature, row('chain'), old), { text: 'AC 18 → 17, Fortitude, Reflex and Will −1, Speed 25 → 20 feet, Acrobatics and Stealth −2' })
  assert.deepEqual(previewGear(creature, row('steel')), { text: 'AC 18 (20 with shield raised), Hardness 5, HP 20, BT 10, adds Shield Block' })
  assert.equal(previewGear(creature, row('chain'), { entry: { ...old.entry, name: 'chain mail' }, row: row('chain') }).refused, 'It has this already')
  assert.match(previewGear(creature, { ...row('leather'), item: { ...items.leather, stat_block: {} } }).refused, /is not a weapon, armor or a shield/)
})

test('armor swaps in one change, and comes off with its numbers', async () => {
  const swap = gearStep(row('chain'), old)
  assert.equal(stepLabel(swap), 'Swapped +1 resilient studded leather for chain mail')
  const { creature: c } = await run(swap)
  assert.deepEqual([c.stat_block.defense.ac.value, gear(c)], [17, ['longsword', 'chain mail', 'rope']])
  const off = { kind: 'unequip', params: takeOff({ entry: c.stat_block.gear[1], row: row('chain') }) }
  const { creature: bare, rows } = await run(swap, off)
  assert.ok(rows[1].after, rows[1].error?.message)
  assert.deepEqual([bare.stat_block.defense.ac.value, bare.stat_block.offense.speed.movement[0].value, gear(bare)], [15, 25, ['longsword', 'rope']])
  assert.equal(previewOff(c, { entry: c.stat_block.gear[1], row: row('chain') }), 'AC 17 → 15, Speed 20 → 25 feet, Acrobatics and Stealth +2')
  assert.equal(stepLabel(off), 'Removed chain mail')
  assert.equal(stepLabel(gearStep(row('steel'))), 'Added steel shield')
  const runes = [{ game_id: 'p', version: '1.0', name: 'Armor Potency (+1)', grade: 5 }, { game_id: 'r', version: '1.0', name: 'Resilient', grade: 8 }]
  const material = { game_id: 'm', version: '1.0', name: 'Cold Iron Armor' }
  const again = gearStep({ ...row('leather'), runes, material }, old)
  assert.deepEqual([again.params.runes, again.params.material], [runes, material])
  assert.equal(stepLabel(again), 'Changed +1 resilient studded leather to +1 resilient cold iron studded leather armor')
  assert.equal(stepLabel(gearStep({ ...row('chain'), runes, material: null })), 'Added +1 resilient chain mail')
})

test('everything on the Items line can be opened, and a weapon leads to its Strike', async () => {
  const { creature: c } = await run(plainItem('silver key'))
  assert.deepEqual(c.stat_block.gear.map((_, i) => itemAt(c, `/stat_block/gear/${i}`)?.name ?? null), ['longsword', '+1 resilient studded leather', 'rope', 'silver key'])
  assert.equal(endAt(c, '/stat_block/gear/-').label, 'Add an item')
  const armed = { stat_block: { gear: [link('+1 striking longsword', 1, 'Weapons'), link('dagger', 2, 'Weapons'), { name: 'rope' }], offense: { offensive_actions: [{ name: 'Leap' }, { attack: { weapon: 'longsword' } }] } } }
  assert.deepEqual(armed.stat_block.gear.map((g) => strikeWith(armed, g)), ['/stat_block/offense/offensive_actions/1', null, null])
  const at = (strikes, name, weapon) => strikeWith({ stat_block: { offense: { offensive_actions: strikes.map((w) => ({ attack: { weapon: w } })) } } }, { ...link(weapon, 1, 'Weapons'), name })?.at(-1)
  assert.deepEqual([at(['crossbow', 'hand crossbow'], '+1 hand crossbow', 'hand crossbow'), at(['fist', 'holy warhammer'], 'warhammer', 'warhammer'), at(['javelin'], 'javelins (5)', 'javelins'), at(['fist'], 'dagger', 'dagger')], ['1', '1', '0', undefined])
  assert.equal(stepLabel(plainItem('silver key')), 'Added silver key')
})

test('a new one takes the place of what adds most to AC', () => {
  const worn = (id, slot) => ({ slot, row: id && row(id) })
  const [cloth, chain, steel] = [worn(null, 'armor'), worn('chain', 'armor'), worn('steel', 'shield')]
  assert.deepEqual([mainOf([cloth, chain, steel], 'armor'), mainOf([steel, chain], 'shield'), mainOf([cloth], 'armor'), mainOf([], 'armor')], [chain, steel, cloth, undefined])
})

test('a link to armor counts only if the names agree', () => {
  const agree = (name, item) => sameItem(link(name, 1, 'Armor'), { name: item })
  assert.deepEqual([agree('+1 hide armor', 'Hide Armor'), agree('studded leather', 'Studded Leather Armor'), agree('+1 invisibility studded leather', 'Studded Leather Armor'), agree('religious symbol', 'Gi'), agree('+1 half-plate', 'Half Plate'), agree('chainmail armor', 'Chain Mail'), agree('chain mail with palace insignia', 'Chain Mail'), agree('giant centipede venom', 'Gi')], [true, true, true, false, true, true, true, false])
})

test("an app's own gear is drawn over the record, and a typed number counts from what is shown", async () => {
  const AC = '/stat_block/defense/ac/value'
  const bare = { ...raw, stat_block: { ...raw.stat_block, gear: [], defense: { ...raw.stat_block.defense, ac: { value: 14 } } } }
  const worn = wornSteps([{ kind: 'equip', params: { item: items.leather } }]) // with no id, name or slot, as an app has it
  assert.equal(stepLabel(worn[0]), 'Added studded leather armor')
  const [on, off] = [worn[0], { kind: 'unequip', params: { name: 'Longsword' } }]
  assert.deepEqual([wornText([on]), wornText([on, on, off]), wornText([off]), wornText([])], ['Studded leather armor goes on after these changes.', 'Studded leather armor and studded leather armor go on after these changes; longsword comes off.', 'Longsword comes off after these changes.', ''])
  const cache = new Map()
  const show = (steps, over = worn) => replayWorn(bare, steps, over, null, cache, async () => { throw new Error('the item is in the step') })
  let record = { steps: [] }
  let n = 0
  const api = {
    addStep: async (_, s) => (record = { steps: [...record.steps, { on: true, v: 1, ...s, id: `S${n++}` }] }),
    editStep: async (_, id, { params }) => (record = { steps: record.steps.map((s) => (s.id === id ? { ...s, params } : s)) }),
    removeStep: async (_, id) => (record = { steps: record.steps.filter((s) => s.id !== id) }),
  }
  const act = actions(api, '', () => record)
  const ac = (c) => c.stat_block.defense.ac.value
  const type = async (to) => {
    const r = await show(record.steps)
    await act.number(AC, 'AC', difference(to, ac(r.dressed.creature))).do()
    return show(record.steps)
  }
  const first = await show([])
  const over = ac(first.dressed.creature)
  assert.ok(over > ac(first.creature))
  const r = await type(over + 2)
  assert.deepEqual(record.steps.map((s) => s.params.amount), [2])
  assert.deepEqual([ac(r.creature), ac(r.dressed.creature), gear(r.creature), gear(r.dressed.creature)], [16, over + 2, [], ['studded leather armor']])
  assert.deepEqual([r.rows.length, r.dressed.rows.length], [1, 1])
  assert.deepEqual(parts(r.base, [...record.steps, ...worn], [...r.rows, ...r.dressed.rows], AC), [[14, 'as published'], [2, 'your changes'], [over - 14, 'Studded Leather Armor']])
  await type(over)
  assert.deepEqual(record.steps, [])
  const none = await show([], [])
  assert.equal(none.dressed.creature, none.creature)
})

test("a Strike is a weapon's if the creature's items have it", () => {
  const strike = (weapon) => ({ attack: { weapon } })
  const c = { stat_block: { gear: [link('+1 striking longsword', 1, 'Weapons'), link('daggers (2)', 2, 'Weapons')], offense: { offensive_actions: [strike('claw'), strike('longsword'), strike('dagger'), strike('dagger'), { name: 'Leap' }] } } }
  assert.deepEqual(c.stat_block.offense.offensive_actions.map((a) => lineOf(c, a)?.name ?? null), [null, '+1 striking longsword', 'daggers (2)', 'daggers (2)', null])
})

test('an app takes off and swaps what the record put on, naming it as the finished creature has it', async () => {
  const bare = { ...raw, stat_block: { ...raw.stat_block, gear: [{ name: 'rope' }] } }
  const steps = [{ id: 'R0', on: true, v: 1, ...gearStep(row('chain')) }]
  const show = (worn) => replayWorn(bare, steps, wornSteps(worn), null, new Map(), async ({ game_id }) => items[game_id])
  const { creature: made } = await show([])
  const { lab_id } = tag(untagItems(made), 'base').stat_block.gear[1]
  assert.notEqual(lab_id, made.stat_block.gear[1].lab_id)
  const off = await show([{ kind: 'unequip', params: { item: items.chain, target: `/stat_block/gear/@${lab_id}` } }])
  assert.deepEqual([gear(off.creature), gear(off.dressed.creature), off.dressed.creature.stat_block.defense.ac.value], [['rope', 'chain mail'], ['rope'], 18])
  // The same id in another list: a later item's link has the armor's name.
  steps.push({ id: 'R1', on: true, v: 1, kind: 'add', params: { section: '/stat_block/gear', item: { name: 'odd charm', links: [{ name: 'chain mail', aonid: 6, 'game-obj': 'Armor', type: 'link' }] } } })
  const both = await show([{ kind: 'unequip', params: { item: items.chain, target: `/stat_block/gear/@${lab_id}`, worn: { 'base.odd-charm.0': items.leather } } }])
  assert.deepEqual(gear(both.dressed.creature), ['rope', 'odd charm'])
  steps.pop()
  const swap = await show([{ kind: 'equip', params: { item: items.leather, replaces: lab_id, replaced: items.chain } }])
  assert.deepEqual(gear(swap.dressed.creature), ['rope', 'studded leather armor'])
})

test('of two suits, taking off the one that counts leaves the other', async () => {
  const two = structuredClone(raw)
  two.stat_block.gear.push(link('chain mail', 6, 'Armor'))
  const c = tag(two, 'base')
  const all = wornBy(c).map((w, i) => ({ ...w, row: row(['leather', 'chain'][i]) }))
  const step = { kind: 'unequip', params: takeOff(all[0], all) }
  assert.deepEqual(step.params.worn, { 'base.chain-mail.0': { game_id: 'chain', version: '1.0', name: 'Chain Mail' } })
  assert.deepEqual([takeOff(all[0], [all[0]]).worn, gearStep(row('steel'), undefined, all).params.worn], [undefined, undefined])
  const { creature: after, rows } = await replay(two, [{ id: 'S0', on: true, v: 1, ...step }], null, new Map(), async ({ game_id }) => items[game_id])
  assert.ok(rows[0].after, rows[0].error?.message)
  assert.deepEqual(gear(after), ['longsword', 'rope', 'chain mail'])
  const text = previewOff(c, all[0], all)
  assert.match(text, /^AC 18 → /)
  assert.ok(previewGear(c, row('steel'), undefined, all).text)
  // A swap says so too, and its preview is what it does.
  const swap = gearStep({ ...row('chain'), name: 'Other mail' }, all[0], all)
  assert.deepEqual(Object.keys(swap.params.worn), ['base.chain-mail.0'])
  assert.equal(previewGear(c, { ...row('chain'), name: 'Other mail' }, all[0], all).refused, undefined)
})

test('taking off a shield, or swapping it, says that its boss goes too', () => {
  const c = structuredClone(raw)
  c.stat_block.gear = [{ name: 'steel shield with shield boss', links: [...link('steel shield', 3, 'Shields').links, ...link('shield boss', 9, 'Weapons').links] }]
  c.stat_block.offense.offensive_actions = [{ name: 'Melee', attack: { weapon: 'shield boss' } }, { name: 'Melee', attack: { weapon: 'fist' } }]
  const tagged = tag(c, 'base')
  assert.equal(previewOff(tagged, { entry: tagged.stat_block.gear[0], row: row('steel') }), 'loses its shield boss Strike')
  assert.match(previewGear(tagged, { ...row('steel'), name: 'Other shield' }, { entry: tagged.stat_block.gear[0], row: row('steel') }).text, /loses its shield boss Strike/)
})

test("a resistance rune's number shows before it's saved, and a printed suit's comes off with a note", async () => {
  const cold = structuredClone(raw)
  cold.stat_block.gear[1].name = '+1 cold-resistant studded leather'
  cold.stat_block.defense.hitpoints = [{ hp: 30, resistances: [{ name: 'cold', value: 5 }, { name: 'physical', value: 3, modifiers: [{ name: 'except silver' }] }] }]
  const c = tag(cold, 'base')
  const worn = { entry: c.stat_block.gear[1], row: row('leather') }
  const fire = { ...row('chain'), item: { ...items.chain, stat_block: { ...items.chain.stat_block, runes: [{ form: 'property', name: 'greater energy-resistant', choices: { damage_type: 'fire' } }] } } }
  assert.match(previewGear(c, fire, worn).text, /loses its cold resistance 5, fire resistance 10/)
  assert.match(previewOff(c, worn), /loses its cold resistance 5/)
  const { creature: bare, rows } = await replay(cold, [{ id: 'S', on: true, v: 1, kind: 'unequip', params: takeOff(worn) }], null, new Map(), async ({ game_id }) => items[game_id])
  assert.deepEqual(rows[0].notes, ['cold resistance 5 came off with the armor'])
  assert.deepEqual(bare.stat_block.defense.hitpoints[0].resistances.map((r) => r.name), ['physical'])
})
