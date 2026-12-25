import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, tag } from './engine.js'
import { borrowStep, borrowSteps, fewerDice, hasSame, lineIn, movePart, partsOf, swappable, toCheck, uncheckedAt, whole } from './borrow.js'
import { writtenBy } from './items.js'
import { changeLabel } from './replay.js'

const claw = (bonus, formula, more = []) => ({ name: 'Melee', type: 'stat_block_section', subtype: 'offensive_action', offensive_action_type: 'attack', attack: { type: 'stat_block_section', subtype: 'attack', name: 'Melee', attack_type: 'melee', weapon: 'claw', bonus: { bonuses: [bonus, bonus - 4, bonus - 8] }, damage: [{ formula, damage_type: 'slashing' }, ...more], traits: [{ name: 'agile' }] } })
const block = (level, more) => ({
  name: `Level ${level}`, 'game-id': `g${level}`, schema_version: '1.4', edition: 'legacy',
  stat_block: {
    creature_type: { level, traits: [{ name: 'Medium', classes: ['size'] }, { name: 'Rare', classes: ['rare'] }, { name: 'Humanoid' }] },
    senses: { perception: { value: 7 }, special_senses: [{ name: 'darkvision' }] }, statistics: {},
    defense: { hitpoints: [{ hp: 20, resistances: [{ name: 'fire', value: level }] }] },
    offense: { speed: { movement: [{ name: '25 feet', movement_type: 'walk', value: 25 }] }, offensive_actions: [] }, ...more,
  },
})
const donor = { game_id: 'g2', version: '1.4', name: 'Xulgath' }
const from = block(2)
from.stat_block.creature_type.traits.push({ name: 'Xulgath', 'game-id': '41d69abc', text: 'The trait’s own rules.' })
from.stat_block.offense.offensive_actions = [
  claw(9, '1d6+4', [{ formula: '1d4', damage_type: 'bleed', persistent: true }]),
  { name: 'Stench', offensive_action_type: 'ability', ability: { name: 'Stench', text: 'Everyone nearby takes 2d6 poison damage.' } },
]
const mine = block(10)
mine.stat_block.offense.offensive_actions = [claw(20, '2d8+9')]
const creature = tag(mine, 'base')
const parts = partsOf(from, creature).flatMap((g) => g.parts)
const part = (name) => parts.find((p) => p.name === name)
const run = (step) => apply(creature, { id: 's1', v: 1, on: true, ...step })

test('the parts, without rarity, and which of them the creature has', () => {
  assert.deepEqual(partsOf(from, creature).map((g) => [g.label, g.parts.map((p) => p.name)]), [
    ['Traits', ['Medium', 'Humanoid', 'Xulgath']], ['Senses', ['darkvision']], ['Resistances', ['fire 2']], ['Speeds', ['25 feet']], ['Strikes', ['claw']], ['Offensive abilities', ['Stench']],
  ])
  assert.deepEqual(['Humanoid', 'darkvision', '25 feet'].map((n) => part(n).has.same), [true, true, true])
  assert.equal(part('Xulgath').has, null)
  assert.deepEqual([part('fire 2').has.about, part('fire 2').has.same], ['fire 10', false])
  assert.match(part('claw').has.about, /^\+20 /)
})

test('a Strike moves to the level, takes the place of the one with its name, and says what stayed', () => {
  const m = movePart(part('claw'), 2, 10)
  assert.match(m.moved.join(), /^attack \+9 → \+\d\d,damage 1d6\+4 → \d+d\d+/)
  assert.deepEqual(m.left, ['1d4 bleed'])
  const step = borrowStep(creature, donor, part('claw'), m.item, m.left)
  assert.deepEqual([step.params.text, step.params.from, step.params.check], ['Borrowed claw from Xulgath', donor, ['1d4 bleed']])
  const r = run(step)
  assert.equal(r.status, 'applied')
  const all = r.creature.stat_block.offense.offensive_actions
  assert.equal(all.length, 1)
  assert.ok(all[0].lab_id.startsWith('s1.') && all[0].attack.bonus.bonuses[0] > 9)
})

test('an exception is part of what a resistance is', () => {
  const giver = block(2)
  giver.stat_block.defense.hitpoints[0].resistances = [{ name: 'fire', value: 10, modifiers: [{ name: 'except magical' }] }]
  const [p] = partsOf(giver, creature).find((g) => g.label === 'Resistances').parts
  assert.deepEqual([p.name, p.has.about, p.has.same], ['fire 10 (except magical)', 'fire 10', false])
  assert.equal(borrowStep(creature, donor, p).params.text, 'Borrowed resistance fire 10 (except magical) from Xulgath')
})

test('dice in words, resistances, and the same level', () => {
  assert.deepEqual(movePart(part('Stench'), 2, 10).left, ['2d6 poison in its text'])
  // Said once though it's stored twice, and without how long it lasts.
  const breath = { name: 'Breath', text: 'It deals 2d6 fire damage. It can’t do so again for 1d4 rounds.', damage: [{ formula: '2d6', damage_type: 'fire' }] }
  assert.deepEqual(movePart({ what: 'ability', path: '/stat_block/interaction_abilities', name: 'Breath', about: '', item: breath, inner: breath }, 2, 2).left, [])
  const left = (item) => movePart({ what: 'ability', path: '/stat_block/interaction_abilities', name: 'Breath', about: '', item, inner: item }, 2, 10).left
  assert.deepEqual(left(breath), ['2d6 fire in its text'])
  // A wait with the same dice as the damage doesn't hide the damage.
  assert.deepEqual(left({ name: 'Breath', text: 'It can’t do so again for 1d4 rounds.', damage: [{ formula: '1d4', damage_type: 'fire' }] }), ['1d4 fire'])
  assert.deepEqual(movePart(part('fire 2'), 2, 10).left, [])
  for (const name of ['claw', 'Stench', 'fire 2']) assert.deepEqual([movePart(part(name), 2, 2).moved, movePart(part(name), 2, 2).left], [[], []])
})

test("a trait leaves its rules text behind, and keeps no mark", () => {
  assert.deepEqual(movePart(part('Xulgath'), 2, 10).left, [])
  const { params } = borrowStep(creature, donor, part('Xulgath'))
  assert.deepEqual([params.item.text, params.item['game-id'], 'check' in params, 'replaces' in params], [undefined, '41d69abc', false, false])
})

test('the mark goes when the part is changed, and comes back if that is undone', () => {
  const step = { id: 's1', on: true, ...borrowStep(creature, donor, part('Stench'), undefined, ['2d6 poison in its text']) }
  const edit = { id: 's2', on: true, kind: 'set', params: { target: '/stat_block/offense/offensive_actions/@s1.stench.0/ability/text', value: 'x' } }
  const other = { ...edit, params: { target: '/stat_block/offense/offensive_actions/@s11.claw.0/attack' } }
  assert.equal(toCheck([step], step), true)
  assert.equal(toCheck([step, other], step), true)
  assert.equal(toCheck([step, edit], step), false)
  assert.equal(toCheck([step, { ...edit, on: false }], step), true)
  assert.equal(toCheck([step, { id: 's3', on: true, kind: 'add', params: { section: '/stat_block/offense/offensive_actions/@s1.stench.0/spells/spell_list' } }], step), false)
  assert.equal(uncheckedAt([step], '/stat_block/offense/offensive_actions/@s1.stench.0'), step)
  assert.equal(uncheckedAt([step], '/stat_block/offense/offensive_actions/@s11.stench.0'), null)
  // Not one the GM wrote, whose form would lose what it can't show.
  assert.equal(writtenBy([step], { what: 'ability', target: '/stat_block/offense/offensive_actions/@s1.stench.0' }), null)
})

test('a Strike that comes out with more flat damage than its level has is one to check', () => {
  const high = (weapon, formula, a, b) => {
    const item = claw(9, formula)
    item.attack.weapon = weapon
    return movePart({ what: 'Strike', path: '/stat_block/offense/offensive_actions', name: weapon, about: '', item, inner: item.attack }, a, b).high
  }
  assert.equal(high('club', '1d6+4', 1, 10), '2d6+26 damage')
  assert.equal(high('club', '1d6+2', 1, 2), null)
  assert.equal(high('club', '1d6+40', 10, 10), null) // nothing moved
  assert.equal(high('club', '1d6+4', 1, 30), null) // no table there
})

test("a trait's rules have nothing to check, but its value does", () => {
  const item = claw(9, '1d6+4')
  item.attack.traits = [{ name: 'Fatal', value: '1d10', text: 'For example, 2d8 extra damage.', uuid: '4d91-4029' }]
  assert.deepEqual(movePart({ what: 'Strike', path: '/stat_block/offense/offensive_actions', name: 'claw', about: '', item, inner: item.attack }, 2, 10).left, ['1d10 in its text'])
})

test('a part borrowed again is one it already has, unless anything about it differs', () => {
  for (const name of ['claw', 'Stench']) {
    const { item } = movePart(part(name), 2, 10)
    assert.equal(hasSame(part(name), item), false)
    const again = partsOf(from, run(borrowStep(creature, donor, part(name), item)).creature).flatMap((g) => g.parts).find((p) => p.name === name)
    assert.equal(hasSame(again, item), true)
    assert.equal(hasSame(again, again.item), name === 'Stench') // the printed claw is another one
  }
  const { item } = movePart(part('claw'), 2, 10)
  const again = partsOf(from, run(borrowStep(creature, donor, part('claw'), item)).creature).flatMap((g) => g.parts).find((p) => p.name === 'claw')
  const knocks = structuredClone(item)
  knocks.attack.damage.push({ effect: 'knockdown' })
  assert.equal(hasSame(again, knocks), false)
})

test('several parts at once: worked out for the creature, without what it has, replacing a thing once', () => {
  const two = structuredClone(from)
  two.stat_block.offense.offensive_actions.unshift(claw(8, '1d4+3'))
  const all = partsOf(two, creature).flatMap((g) => g.parts)
  const at = (name) => all.flatMap((p, n) => (p.name === name ? [{ n, printed: false }] : []))
  const claws = at('claw')
  assert.equal(claws.length, 2)
  const steps = borrowSteps(creature, donor, two, [...at('Xulgath'), ...at('darkvision'), claws[0], { ...claws[1], printed: true }])
  assert.deepEqual(steps.map((s) => [s.params.item.name, Boolean(s.params.replaces), Boolean(s.params.check)]), [['Xulgath', false, false], ['Melee', true, false], ['Melee', false, false]])
  assert.equal(steps[2].params.item.attack.damage[0].formula, '1d6+4')
  const done = steps.reduce((c, s, i) => { const r = apply(c, { id: `s${i}`, v: 1, on: true, ...s }); assert.equal(r.status, 'applied', r.reason); return r.creature }, creature)
  assert.equal(done.stat_block.offense.offensive_actions.length, 2)
  assert.equal(changeLabel(steps), 'Borrowed 3 parts from Xulgath')
  assert.equal(changeLabel(steps.slice(0, 1)), 'Borrowed trait Xulgath from Xulgath')
})

test("a borrowed weapon goes into the items too, in the place of the one it replaces", () => {
  const armed = (more, gear) => { const c = block(10); c.stat_block.offense.offensive_actions = more; c.stat_block.gear = gear; return c }
  const strike = (weapon, bonus = 9, type = 'melee') => { const s = claw(bonus, '1d8+4'); return { ...s, attack: { ...s.attack, weapon, attack_type: type } } }
  const line = (name, weapon, more) => ({ name, type: 'stat_block_section', subtype: 'item', links: [{ name: weapon, 'game-obj': 'Weapons', aonid: 1 }], ...more })
  const giver = armed([strike('claw'), strike('dagger'), strike('dagger', 8, 'ranged'), strike('shortbow', 9, 'ranged')], [line('+1 dagger', 'dagger'), line('shortbow', 'shortbow', { modifiers: [{ name: '20 arrows' }] })])
  const borrow = (to, ...picks) => {
    const steps = borrowSteps(to, donor, giver, picks.map((n) => ({ n: partsOf(giver, to).flatMap((g) => g.parts).findIndex((p) => p.item === giver.stat_block.offense.offensive_actions[n]) })))
    return { steps, items: steps.reduce((c, s, i) => { const r = apply(c, { id: `s${i}`, v: 1, on: true, ...s }); assert.equal(r.status, 'applied', r.reason); return r.creature }, to).stat_block.gear }
  }
  const bare = tag(armed([strike('claw', 3)], []), 'base')
  assert.deepEqual(borrow(bare, 0).items, []) // a natural attack has no line

  const bow = borrow(bare, 3)
  assert.deepEqual(bow.items.map((g) => [g.name, g.modifiers[0].name]), [['shortbow', '20 arrows']])
  assert.deepEqual(bow.steps.map((s) => [s.params.text, s.params.from]), [['Borrowed item shortbow (20 arrows) from Xulgath', donor], ['Borrowed shortbow from Xulgath', donor]])
  assert.equal(changeLabel(bow.steps), 'Borrowed shortbow from Xulgath') // one part

  const thrown = borrow(bare, 1, 2) // one dagger, for both of its Strikes
  assert.deepEqual([thrown.items.map((g) => g.name), changeLabel(thrown.steps)], [['+1 dagger'], 'Borrowed 2 parts from Xulgath'])

  const own = tag(armed([strike('dagger', 3), strike('dagger', 3, 'ranged')], [line('dagger', 'dagger'), line('torch', 'torch')]), 'base')
  assert.deepEqual(borrow(own, 1, 2).items.map((g) => g.name), ['+1 dagger', 'torch'])
  // The first of them is new here and only the second replaces one: the old dagger still goes.
  const thrower = tag(armed([strike('dagger', 3, 'ranged')], [line('dagger', 'dagger')]), 'base')
  for (const picks of [[1, 2], [2, 1]]) assert.deepEqual(borrow(thrower, ...picks).items.map((g) => g.name), ['+1 dagger'])
  const has = tag(armed([strike('dagger', 3)], [line('+1 Dagger', 'dagger')]), 'base')
  assert.deepEqual([borrow(has, 1).items.map((g) => g.name), borrow(has, 1).steps.length], [['+1 Dagger'], 1])
})

test('a weapon whose Strike rolls fewer dice than its rune gives can come with the rune that fits', () => {
  const armed = (...lines) => {
    const c = block(12)
    c.stat_block.gear = lines.map(([name, weapon, rune]) => ({ name, modifiers: [{ name: '2' }], links: [...(rune ? [{ name: rune, 'game-obj': 'Equipment' }] : []), { name: 'striking', 'game-obj': 'Equipment' }, { name: weapon, 'game-obj': 'Weapons', aonid: 1 }] }))
    c.stat_block.offense.offensive_actions = lines.map(([, weapon]) => { const x = claw(28, '2d8+15'); x.attack.weapon = weapon; x.attack.traits = [{ name: 'Magical' }, { name: 'reach' }]; return x })
    return c
  }
  const giver = armed(['+1 striking longsword', 'longsword'], ['+2 greater striking flaming glaive', 'glaive', 'flaming'], ['+1 striking spiked gauntlet', '+1 striking spiked gauntlet'])
  const strikes = (to) => partsOf(giver, to).flatMap((g) => g.parts).map((p, n) => ({ p, n })).filter(({ p }) => p.what === 'Strike')
  const low = tag(block(1), 'base')
  low.stat_block.offense.offensive_actions = []
  const [sword, glaive] = strikes(low).map(({ p }) => p)
  const at = (formula) => { const { item } = structuredClone(sword); item.attack.damage[0].formula = formula; return fewerDice(giver.stat_block.gear[0], item) }
  assert.deepEqual([at('1d8'), at('2d8+15'), at('3d8'), at('7')], [{ runes: 2, rolls: 1 }, null, null, null])
  assert.equal(fewerDice(giver.stat_block.gear[1], glaive.item).runes, 3)

  const run = (to, dice, ...which) => borrowSteps(to, donor, giver, which.map((i) => ({ n: strikes(to)[i].n, dice })))
  const words = (steps) => steps.map((s) => s.params.text.replace(/^Borrowed (.*) from .*$/, '$1'))
  assert.deepEqual(words(run(low, 1, 0)), ['item longsword (2)', 'longsword'])
  assert.deepEqual(run(low, 1, 0)[0].params.item.links.map((l) => [l.name, l.alt]), [['longsword', 'longsword']])
  assert.deepEqual([1, undefined].map((dice) => run(low, dice, 0)[1].params.item.attack.traits.map((t) => t.name)), [['reach'], ['Magical', 'reach']])
  // The other rune stays, with the potency it needs, and its Strike is still magical.
  const other = run(low, 1, 1)
  assert.deepEqual([words(other)[0], other[0].params.item.links.map((l) => l.name), other[1].params.item.attack.traits.length], ['item +2 flaming glaive (2)', ['flaming', 'glaive'], 2])
  assert.equal(run(low, 1, 2)[0].params.item.name, 'spiked gauntlet')

  // For two dice, a greater striking rune becomes a striking one, and the Strike is still magical.
  const two = run(low, 2, 1)
  assert.deepEqual([two[0].params.item.name, two[0].params.item.links.map((l) => l.name), two[1].params.item.attack.traits.length], ['+2 striking flaming glaive', ['flaming', 'striking', 'glaive'], 2])

  // It has a longsword: nothing to add, and its own stays.
  const has = structuredClone(low)
  has.stat_block.gear = [{ name: 'Longsword', lab_id: 'base.longsword.0' }]
  assert.deepEqual([words(run(has, 1, 0)), lineIn(has, giver, [{ n: strikes(has)[0].n, dice: 1 }], strikes(has)[0].n).has], [['longsword'], true])
})

test('what the items get is the same whichever Strike of a weapon is chosen first', () => {
  const strike = (type, formula) => { const s = claw(9, formula); return { ...s, attack: { ...s.attack, weapon: 'dagger', attack_type: type } } }
  const line = (name) => ({ name, links: [{ name: 'dagger', 'game-obj': 'Weapons', aonid: 1 }] })
  const giver = block(10)
  giver.stat_block.gear = [line('+2 greater striking dagger')]
  giver.stat_block.offense.offensive_actions = [strike('melee', '3d4+4'), strike('ranged', '1d4+4')]
  const mine = block(10)
  mine.stat_block.gear = [line('dagger')]
  mine.stat_block.offense.offensive_actions = [strike('ranged', '1d4')]
  const to = tag(mine, 'base')
  const [melee, ranged] = ['melee', 'ranged'].map((type) => partsOf(giver, to).flatMap((g) => g.parts).findIndex((p) => p.inner.attack_type === type))
  const items = (picks) => lineIn(to, giver, picks, melee)
  assert.equal(items([]), undefined)
  assert.equal(items([{ n: melee }]).old, null) // it's new here, so the dagger stays
  for (const picks of [[{ n: melee }, { n: ranged }], [{ n: ranged }, { n: melee }]]) {
    assert.deepEqual([items(picks).line.name, items(picks).old.name], ['+2 greater striking dagger', 'dagger'])
    // The rune that either asks for goes for both, and the lower of two.
    for (const [a, b, name] of [[2, undefined, '+2 striking dagger'], [undefined, 2, '+2 striking dagger'], [2, 1, 'dagger'], [1, 2, 'dagger']]) {
      const both = [{ ...picks[0], dice: a }, { ...picks[1], dice: b }]
      assert.equal(items(both).line.name, name)
      const added = borrowSteps(to, donor, giver, both).filter((s) => s.params.section.endsWith('/gear')).map((s) => s.params.item.name)
      assert.deepEqual(added, name === 'dagger' ? [] : [name])
    }
  }
})

test("a borrowed size takes the place of the creature's, and a trait that of the one chosen", () => {
  const giver = block(2)
  giver.stat_block.creature_type.traits = [{ name: 'Large', classes: ['size'] }, { name: 'Evil', classes: ['alignment'] }, { name: 'Fire' }, { name: 'Xulgath' }]
  giver.stat_block.defense.hitpoints[0].immunities = [{ name: 'fire', modifiers: [{ name: 'except magical' }] }]
  const own = block(2)
  own.stat_block.creature_type.creature_types = ['Humanoid', 'Human', 'Fire']
  own.stat_block.creature_type.traits = [{ name: 'Rare', classes: ['rare'] }, { name: 'Good', classes: ['alignment'] }, { name: 'Medium', classes: ['size'] }, { name: 'Fire' }, { name: 'Human' }, { name: 'Humanoid' }] // as printed
  own.stat_block.defense.hitpoints[0].immunities = [{ name: 'fire' }]
  const to = tag(own, 'base')
  assert.deepEqual(swappable(to).map((t) => t.name), ['Fire', 'Human', 'Humanoid'])
  const all = partsOf(giver, to).flatMap((g) => g.parts)
  const n = (name) => all.findIndex((p) => p.name === name)
  assert.deepEqual([all[n('Large')].has.about, all[n('Large')].has.same, n('Evil')], ['Medium', false, -1])
  assert.equal(partsOf(own, to)[0].parts.find((p) => p.name === 'Medium').has.same, true)
  const id = (name) => swappable(to).find((t) => t.name === name).lab_id
  const traits = (...picks) => {
    const steps = borrowSteps(to, donor, giver, picks)
    const end = steps.reduce((c, s, i) => { const r = apply(c, { id: `s${i}`, v: 1, on: true, ...s }); assert.equal(r.status, 'applied', r.reason); return r.creature }, to)
    return [end.stat_block.creature_type.traits.map((t) => t.name).join(), changeLabel(steps), end.stat_block.creature_type.creature_types.join()]
  }
  assert.deepEqual(traits({ n: n('Large') }, { n: n('Xulgath'), over: id('Human') }), ['Rare,Good,Large,Fire,Humanoid,Xulgath', 'Borrowed 2 parts from Xulgath', 'Humanoid,Fire'])
  assert.equal(traits({ n: n('Xulgath'), over: id('Human') })[1], 'Borrowed trait Xulgath from Xulgath in place of Human')
  // A removal that came with something else is a part of its own.
  assert.match(changeLabel([{ kind: 'add', params: { section: '/x', item: {}, text: 'Borrowed scent', from: donor } }, { kind: 'remove', params: { target: '/stat_block/creature_type/traits/@base.human.0', name: 'trait Human' } }]), /and 1 more$/)
  assert.equal(traits({ n: n('Large') })[1], 'Borrowed size Large from Xulgath')
  assert.equal(traits({ n: n('Xulgath') })[0], 'Rare,Good,Medium,Fire,Human,Humanoid,Xulgath')
  // One that has gone since is no trouble: it's added.
  assert.equal(traits({ n: n('Xulgath'), over: 'base.gone.0' })[0], 'Rare,Good,Medium,Fire,Human,Humanoid,Xulgath')
  // The trait fire and the immunity fire have the same lab id, and both go.
  assert.equal(id('Fire'), to.stat_block.defense.hitpoints[0].immunities[0].lab_id)
  const both = borrowSteps(to, donor, giver, [{ n: n('Xulgath'), over: id('Fire') }, { n: n('fire (except magical)') }])
  assert.deepEqual([both[0].params.target, both[2].params.replaces], [`/stat_block/creature_type/traits/@${id('Fire')}`, id('Fire')])
  assert.deepEqual(both.map((s) => s.kind), ['remove', 'add', 'add'])
})

test('a resistance or weakness moves with the level', () => {
  const giver = block(10)
  giver.stat_block.defense.hitpoints[0] = { hp: 20, resistances: [{ name: 'fire', value: 13 }, { name: 'cold', value: 10, modifiers: [{ name: 'except magical' }] }], weaknesses: [{ name: 'acid', value: 7 }, { name: 'splash' }] }
  const to = tag(block(1), 'base')
  to.stat_block.defense.hitpoints[0].resistances[0].value = 3
  const all = partsOf(giver, to).flatMap((g) => g.parts)
  const p = (name) => all.find((x) => x.name === name)
  // GM Core p. 119: level 10 is 13 and 7, level 1 is 3 and 2. A value between them stays between them.
  const moved = (name) => { const m = movePart(p(name), 10, 1); return [m.moved, m.about, m.left] }
  assert.deepEqual(moved('fire 13'), [['fire 13 → 3'], 'fire 3', []])
  assert.deepEqual(moved('cold 10 (except magical)'), [['cold 10 → 3'], 'cold 3 (except magical)', []])
  assert.deepEqual(moved('acid 7'), [['acid 7 → 2'], 'acid 2', []])
  assert.deepEqual(moved('splash'), [[], '', []])
  // It has fire 3 already: that's what 13 comes to here, but not as printed.
  const n = all.indexOf(p('fire 13'))
  assert.deepEqual([false, true].map((printed) => borrowSteps(to, donor, giver, [{ n, printed }]).map((s) => s.params.text)), [[], ['Borrowed resistance fire 13 from Xulgath']])
  const [step] = borrowSteps(to, donor, giver, [{ n: all.indexOf(p('acid 7')) }])
  assert.deepEqual([step.params.text, step.params.item.value, step.params.check], ['Borrowed weakness acid 2 from Xulgath', 2, undefined])
  // The book's table stops at 24, so past that it stays, to be looked at.
  assert.deepEqual(movePart(p('acid 7'), 10, 25).left, ['acid 7'])
})

test('what makes a creature what it is: not its weapons, spells or walking Speed, nor what the other does already', () => {
  const giver = block(2)
  const s = giver.stat_block
  s.creature_type.traits = [{ name: 'Large', classes: ['size'] }, { name: 'Humanoid' }, { name: 'Xulgath' }]
  s.gear = [{ name: 'club', links: [{ name: 'club', 'game-obj': 'Weapons', aonid: 1 }] }]
  s.offense.speed.movement = [{ name: '30 feet', movement_type: 'walk', value: 30 }, { name: 'climb 20 feet', movement_type: 'climb', value: 20 }]
  const club = claw(9, '1d6+4')
  club.attack.weapon = 'club'
  const jaws = claw(9, '1d8+4')
  jaws.attack.weapon = 'jaws'
  s.offense.offensive_actions = [claw(9, '1d6+4'), club, jaws, { name: 'Stench', offensive_action_type: 'ability', ability: { name: 'Stench', text: 'It stinks.' } }, { name: 'Spells', offensive_action_type: 'spells', spells: { name: 'Arcane Spells', spell_list: [] } }]
  const parts = partsOf(giver, creature).flatMap((g) => g.parts)
  // It's Humanoid with darkvision and a claw of its own.
  assert.deepEqual(whole(creature, giver).map(({ n }) => parts[n].name), ['Large', 'Xulgath', 'fire 2', 'climb 20 feet', 'jaws', 'Stench'])
  const end = borrowSteps(creature, donor, giver, whole(creature, giver)).reduce((c, step, i) => { const r = apply(c, { id: `s${i}`, v: 1, on: true, ...step }); assert.equal(r.status, 'applied', r.reason); return r.creature }, creature)
  assert.deepEqual(whole(end, giver), [])
  // A weapon that the items name without a link is a weapon too.
  const whip = structuredClone(giver)
  whip.stat_block.gear = [...(whip.stat_block.gear || []), { name: '+1 cold iron jaws' }]
  assert.ok(!whole(creature, whip).some(({ n }) => parts[n].name === 'jaws'))
  whip.stat_block.gear.splice(-1, 1, { name: 'sack with 5 jaws' })
  assert.ok(whole(creature, whip).some(({ n }) => parts[n].name === 'jaws'))
  assert.deepEqual(end.stat_block.offense.speed.movement.map((m) => m.name), ['25 feet', 'climb 20 feet'])
})
