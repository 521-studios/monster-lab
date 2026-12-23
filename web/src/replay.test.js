import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countNames, replay } from './replay.js'

const base = { 'game-id': 'g', schema_version: '1.4', log: [] }
const step = (n, on = true) => ({ kind: 'template', template_game_id: n, on })
const setup = (bad) => {
  const calls = []
  const apply = async (c, s) => {
    calls.push(s.template_game_id)
    if (s.template_game_id === bad) throw new Error('no')
    return { creature: { ...c, log: [...c.log, s.template_game_id] }, patches: s.template_game_id }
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
  assert.equal(countNames(['Elite', 'Air', 'Elite', undefined].map((n) => ({ template_name: n }))), 'Elite (×2), Air, Unnamed')
})
