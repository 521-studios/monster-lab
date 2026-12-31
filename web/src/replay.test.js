import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tag } from './engine.js'
import { marksOn } from './marks.js'
import { ruledOut, replay, stepLabel } from './replay.js'
import { creatureUnder, numberAt, parts } from './numbers.js'
import { numberOf, rankOf, skillAt, skillIdAt, skillPath, toAdd } from './skills.js'

const base = { 'game-id': 'g', schema_version: '1.4', log: [] }
const step = (n, on = true) => ({ kind: 'template', params: { game_id: n }, on })
const setup = (bad) => {
  const calls = []
  const apply = async (c, s) => {
    calls.push(s.params.game_id)
    if (s.params.game_id === bad) throw new Error('no')
    return { creature: { ...c, log: [...c.log, s.params.game_id] }, patches: s.params.game_id }
  }
  return { calls, apply, cache: new Map() }
}

test('applies the steps that are on, in order, each on the last result', async () => {
  const { apply, cache } = setup()
  const r = await replay(base, [step('a'), step('b', false), { kind: 'dance', params: {}, on: true }, step('c')], apply, cache)
  assert.deepEqual(r.creature.log, ['a', 'c'])
  assert.deepEqual(r.rows.map((x) => Boolean(x.skipped)), [false, true, true, false])
  assert.deepEqual(r.rows[3].before.log, ['a'])
  assert.equal(r.rows[0].patches, 'a')
})

test('a change at step n runs again only from n', async () => {
  const { apply, cache, calls } = setup()
  await replay(base, [step('a'), step('b')], apply, cache)
  const r = await replay(base, [step('a'), step('c'), step('b')], apply, cache)
  assert.deepEqual(calls, ['a', 'b', 'c', 'b'])
  assert.deepEqual(r.creature.log, ['a', 'c', 'b'])
})

test('a step that fails waits, the rest still apply, and it is tried again', async () => {
  const { apply, cache, calls } = setup('a')
  const r = await replay(base, [step('a'), step('b')], apply, cache)
  assert.equal(r.rows[0].error.message, 'no')
  assert.deepEqual(r.creature.log, ['b'])
  await replay(base, [step('a'), step('b')], apply, cache)
  assert.deepEqual(calls, ['a', 'b', 'a'])
})

test('a template refused for its choices says what it asks for, and one that just fails does not', async () => {
  const asks = [{ id: 'c' }]
  const apply = async (creature, s) => {
    if (s.params.selections) throw Object.assign(new Error('no'), { status: { Down: 502, Breaks: 500 }[s.params.name] || 400 })
    return { creature, patches: s.params.name === 'Bare' ? undefined : { selections: asks } }
  }
  const step = (name) => ({ kind: 'template', on: true, params: { name, selections: [{ id: 'c', skill: ';' }] } })
  const { rows } = await replay({ 'game-id': 'g' }, [step('Corrupt'), step('Down'), step('Breaks'), step('Bare')], apply, new Map())
  assert.deepEqual(rows[0].choices, asks)
  assert.ok(rows[1].error && !rows[1].choices)
  assert.deepEqual(rows[2].choices, asks)
  assert.deepEqual([rows[0].refused, rows[2].refused], [true, false])
  assert.deepEqual(rows[3].choices, [])
})

const wolf = { 'game-id': 'w', schema_version: 1.4, name: 'Wolf', stat_block: { defense: { ac: { value: 15 } }, statistics: { skills: [{ name: 'Stealth', value: 7 }] } } }
const bonus = (target, amount, more) => ({ id: '01S', kind: 'bonus', v: 1, on: true, params: { target, amount, on: 'value', ...more } })
const STEALTH = '/stat_block/statistics/skills/@base.stealth.0/value'

test('changes a number after a template, on the item its lab_id names', async () => {
  const apply = async (c) => {
    assert.ok(c.stat_block.statistics.skills[0].lab_id)
    const skills = [{ name: 'Athletics', value: 9 }, ...c.stat_block.statistics.skills]
    return { creature: { ...c, stat_block: { ...c.stat_block, statistics: { skills } } } }
  }
  const { creature, rows, base } = await replay(wolf, [{ ...step('t'), id: '01T' }, bonus(STEALTH, 3), bonus('/stat_block/statistics/skills/@01T.athletics.0/value', 1)], apply, new Map())
  assert.deepEqual(creature.stat_block.statistics.skills.map((s) => s.value), [10, 10])
  assert.equal(rows[1].patches.applied_patches[0].operations[0].path, '/stat_block/statistics/skills/1/value')
  assert.deepEqual(base, tag(wolf, 'base'))
})

test('a change waits when its target is gone, and fails when it makes no sense', async () => {
  const { creature, rows } = await replay(wolf, [bonus('/stat_block/statistics/skills/@base.arcana.0/value', 3), bonus('/name', 1), bonus('/stat_block/defense/ac/value', 1)], null, new Map())
  assert.match(rows[0].waiting, /Arcana/)
  assert.match(rows[1].error.message, /not a number/)
  assert.equal(creature.stat_block.defense.ac.value, 16)
})

test('a change is named by its number, or by its target if the API made it', () => {
  assert.equal(stepLabel(bonus(STEALTH, -2, { name: 'Stealth' })), 'Stealth −2')
  assert.equal(stepLabel(bonus(STEALTH, 3)), 'Stealth +3')
  assert.equal(stepLabel(bonus('/stat_block/defense/ac/value', 3)), 'AC +3')
  for (const target of ['value', '/', '//value']) assert.ok(stepLabel(bonus(target, 1)))
  assert.equal(stepLabel({ kind: 'set', params: { target: '/name', value: 'x' } }), 'Name changed')
  const ghost = (type) => stepLabel({ kind: 'template', params: { name: 'Ghost', type } })
  assert.deepEqual([ghost('monster_families'), ghost('monster_templates'), ghost()], ['Ghost family', 'Ghost template', 'Ghost template']) // saved before steps kept a type
})

test('refuses what the Lab API refuses: no stat block, no level, or one that is not whole', async () => {
  const set = (target, value) => ({ id: '01S', kind: 'set', v: 1, on: true, params: { target, value } })
  const { rows, creature } = await replay({ ...wolf, stat_block: { ...wolf.stat_block, creature_type: { level: 1 } } }, [set('/stat_block', null), set('/stat_block/creature_type/level', 1.5), set('/stat_block/creature_type', 'x'), set('/stat_block/creature_type', null), set('/stat_block/creature_type/level', 2)], null, new Map())
  assert.deepEqual(rows.map((r) => r.error?.message), ['it would leave no stat block', 'the level must be a whole number', 'the level must be a whole number', 'it would leave the creature without a level', undefined])
  assert.equal(creature.stat_block.creature_type.level, 2)
})

test('builds a creature from a road map, and changes it', async () => {
  const road = (params) => ({ id: '01R', kind: 'roadmap', v: 1, on: true, params: { road_map: 'soldier', level: 3, ...params } })
  const AC = '/stat_block/defense/ac/value'
  const r = await replay(null, [road(), bonus(AC, 2)], null, new Map())
  const [ac, now] = [r.rows[0].after, r.creature].map((c) => c.stat_block.defense.ac.value)
  assert.equal(now, ac + 2)
  assert.equal(r.creature.stat_block.offense.speed.movement[0].value, 25)
  assert.deepEqual(parts(r.rows[0].after, [bonus(AC, 2)], r.rows.slice(1), AC, 'to start with'), [[ac, 'to start with'], [2, 'your changes']])
  const bad = await replay(null, [road({ level: 25 }), bonus(AC, 2)], null, new Map())
  assert.ok(bad.rows[0].error.rule && bad.rows[1].waiting && bad.creature === null)
  assert.equal(stepLabel(road({ level: -1 })), 'Soldier road map, level −1')
})

test('adds a skill, and changes the rank of one it has', async () => {
  const road = { id: '01R', kind: 'roadmap', v: 1, on: true, params: { road_map: 'skill_paragon', level: 3 } }
  const train = (id, skill, rank) => ({ id, kind: 'training', v: 1, on: true, params: { skill, rank } })
  const steps = [road, train('01A', 'Stealth', 'trained'), train('01B', 'stealth', 'expert'), train('01C', 'Baking', 'expert'), train('01D', 'arcana', 'trained')]
  const { rows, creature } = await replay(null, steps, null, new Map())
  const [added, raised] = rows.slice(1).map((r) => r.after && numberOf(r.after, 'Stealth'))
  assert.equal(raised, added + 2)
  assert.ok(rows[3].error.rule)
  const target = numberAt(creature, skillPath(creature, 'stealth')).target
  assert.deepEqual([skillAt(creature, target), rankOf(creature, 'Stealth')], ['Stealth', { rank: 'expert' }])
  assert.deepEqual(parts(rows[0].after, steps.slice(1), rows.slice(1), target), [[added, 'as added'], [2, 'training']])
  assert.deepEqual([rankOf(creature, 'perception'), rankOf(creature, 'Nature')], [{ rank: 'expert', usual: true }, undefined])
  assert.deepEqual(['stealth', 'Nature'].map((s) => skillPath(creature, s)), ['/stat_block/statistics/skills/1/value', null])
  assert.equal(stepLabel(steps[2]), 'Expert in Stealth')
  assert.equal(creatureUnder({ steps, rows }, steps), undefined) // one failed, so what's under it isn't sure

  assert.deepEqual(creature.stat_block.statistics.skills.map((x) => x.name), ['Arcana', 'Stealth']) // in order, as the books list them

  // Arcana went in before Stealth: the marks are on the skills they were made to.
  const marks = (i, on = creature) => marksOn(on, rows[i]).applied_patches[0].operations.filter((o) => o.path.includes('/skills/')).map((o) => `${o.op} ${o.path.split('/skills/')[1]}`)
  assert.deepEqual([marks(1), marks(2), marks(4)], [['add 1'], ['replace 1/value', 'replace 1/rank'], ['add 0']])
  assert.deepEqual([marks(1, rows[1].after), marks(4, rows[2].after)], [['add 0'], []])
  const id = skillIdAt(creature, '/stat_block/statistics/skills/1/value')
  assert.deepEqual([skillPath(rows[2].after, id), skillIdAt(creature, '/stat_block/defense/ac/value')], ['/stat_block/statistics/skills/0/value', undefined])

  const names = (q) => toAdd(creature, q).map((s) => s.name)
  assert.equal(names('').length, 14)
  assert.deepEqual([names('steal'), names('stealth'), names('nat'), names('old  sailing'), names('Sailing Lore'), names('perception')], [['Steal Lore'], [], ['Nature', 'Nat Lore'], ['Old Sailing Lore'], ['Sailing Lore'], []])
})

test('a template that changed nothing has no marks', () => {
  const c = { stat_block: {} }
  assert.deepEqual(marksOn(c, { before: c, after: c }).applied_patches[0].operations, [])
})

test('a rune that does not fit is refused, not away', () => {
  assert.deepEqual([400, 409, 413, 422, 404, 429, 500, 502, undefined].filter((status) => ruledOut({ status })), [400, 409, 413, 422])
})
