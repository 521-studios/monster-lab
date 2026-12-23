import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actions, createHistory } from './history.js'

// A stand-in for the Lab API that keeps steps the way the server does.
function setup() {
  let steps = []
  let n = 0
  const c = () => ({ steps: structuredClone(steps) })
  const api = {
    fail: false,
    async addStep(_, { index = steps.length, ...s }) {
      if (api.fail) throw new Error('offline')
      steps.splice(index, 0, { on: true, id: `s${++n}`, ...s })
      return c()
    },
    async editStep(_, id, { on, index }) {
      const i = steps.findIndex((s) => s.id === id)
      const [s] = steps.splice(i, 1)
      steps.splice(index ?? i, 0, { ...s, ...(on === undefined ? {} : { on }) })
      return c()
    },
    async removeStep(_, id) {
      steps = steps.filter((s) => s.id !== id)
      return c()
    },
  }
  const errors = []
  const h = createHistory({ onCreature: () => {}, onError: (e) => errors.push(e.message) })
  return { api, h, act: actions(api, 'x'), errors, now: () => steps.map((s) => s.id + (s.on ? '' : '-')).join(' '), steps: () => steps }
}

test('every action undoes and redoes to the same stack, with the same ids', async () => {
  const { h, act, now, steps } = setup()
  for (const k of ['a', 'b', 'c']) await h.run(act.add({ kind: k }))
  assert.equal(now(), 's1 s2 s3')
  await h.run(act.move(steps()[2], 2, 0))
  await h.run(act.toggle(steps()[1]))
  await h.run(act.remove(steps()[1], 1))
  assert.equal(now(), 's3 s2')
  await h.undo()
  assert.equal(now(), 's3 s1- s2') // back in its place, still off
  for (let i = 0; i < 5; i++) await h.undo()
  assert.equal(now(), '')
  assert.equal(h.canUndo(), false)
  for (let i = 0; i < 6; i++) await h.redo()
  assert.equal(now(), 's3 s2')
})

test('actions asked for at once run in order, and a new one drops the redos', async () => {
  const { h, act, now } = setup()
  h.run(act.add({ kind: 'a' }))
  h.run(act.add({ kind: 'b' }))
  h.undo()
  await h.run(act.add({ kind: 'c' }))
  assert.equal(now(), 's1 s3')
  assert.equal(h.canRedo(), false)
})

test("an action that fails isn't kept to undo, and the next one still runs", async () => {
  const { api, h, act, now, errors } = setup()
  api.fail = true
  await h.run(act.add({ kind: 'a' }))
  assert.deepEqual(errors, ['offline'])
  assert.equal(h.canUndo(), false)
  api.fail = false
  await h.run(act.add({ kind: 'b' }))
  assert.equal(now(), 's1')
})
