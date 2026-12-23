import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countNames, replay } from './replay.js'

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
  const r = await replay(base, [step('a'), step('b', false), { kind: 'bonus', on: true }, step('c')], apply, cache)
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

test('names templates once, with a count', () => {
  assert.equal(countNames(['Elite', 'Air', 'Elite'].map((name) => ({ params: { name } }))), 'Elite (×2), Air')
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
