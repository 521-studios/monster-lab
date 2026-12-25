import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostStore } from './host.js'

const settle = async () => { for (let i = 0; i < 20; i++) await null }
const later = () => { const d = {}; d.promise = new Promise((ok, no) => Object.assign(d, { ok, no })); return d }
const value = { name: 'Goblin', base: { game_id: 'g', version: '1.4' }, steps: [] }
const made = (r) => ({ replay: 'done', json: { name: r.name }, ref: { base: r.base, modifications: [1] }, level: 1 })

// says: each report, as its name, with ? while pending. answer(record) is what the app does.
function host({ replay = async (r) => made(r), answer = () => {}, from = value } = {}) {
  const t = { says: [], full: [], back: [], waits: [] }
  t.store = hostStore({
    value: from,
    replay,
    onChange: (r) => { t.says.push(r.name + (r.pending ? '?' : '')); t.full.push(r); return answer(r) },
    onRefused: (r, message) => t.back.push([r.name, message]),
    wait: async (ms) => { t.waits.push(ms) },
  })
  t.name = async (...names) => { for (const n of names) await t.store.rename('', n); await settle() }
  return t
}

test('a change is reported at once, then with what the server made of it', async () => {
  const t = host()
  await settle()
  assert.deepEqual(t.says, []) // opening it changes nothing
  await t.name('A')
  assert.deepEqual(t.full, [
    { ...value, name: 'A', pending: true },
    { ...value, name: 'A', json: { name: 'A' }, ref: { base: value.base, modifications: [1], json: { name: 'A' } }, level: 1 },
  ])
  assert.equal(value.name, 'Goblin')
})

test('a ref to a published creature gets no json, and a creature with no block has no ref', async () => {
  for (const ref of [{ game_id: 'g', version: '1.4' }, null]) {
    const t = host({ replay: async () => ({ replay: 'done', json: { a: 1 }, ref }) })
    await t.name('A')
    assert.deepEqual(t.full[1].ref, ref)
  }
})

test('an answer that a later change overtook is not reported', async () => {
  const answers = []
  const t = host({ replay: (r) => { const d = later(); answers.push([r, d]); return d.promise } })
  await t.name('A', 'B', 'C')
  assert.deepEqual(answers.map(([r]) => r.name), ['A']) // one at a time
  answers[0][1].ok(made(answers[0][0]))
  await settle()
  assert.deepEqual(answers.map(([r]) => r.name), ['A', 'C'])
  answers[1][1].ok(made(answers[1][0]))
  await settle()
  assert.deepEqual(t.says, ['A?', 'B?', 'C?', 'C'])
})

test('it stays pending, and tries again, until the server answers', async () => {
  const fails = [new Error('offline'), Object.assign(new Error(), { status: 429 }), Object.assign(new Error(), { status: 404 }), null]
  const t = host({ replay: async (r) => { if (!fails.length) return made(r); const e = fails.shift(); if (e) throw e; return { replay: 'pending', replay_error: 'rules are down' } } })
  await t.name('A')
  await settle()
  assert.deepEqual([t.says, t.waits, t.back], [['A?', 'A'], [1000, 2000, 4000, 8000], []])
})

test('a refusal goes back to the last record that was taken, dropping what came after', async () => {
  const saves = {}
  const t = host({ answer: (r) => (r.pending || r.name === 'A' ? undefined : (saves[r.name] = later()).promise) })
  await t.name('A')
  await t.name('B')
  await t.name('C') // while B is being saved
  saves.B.no(new Error('Too big'))
  await settle()
  assert.deepEqual(t.back, [['A', 'Too big']])
  assert.equal((await t.store.get()).name, 'A')
  saves.C.ok() // too late: it's gone
  await settle()
  await t.name('D')
  saves.D.no(new Error('Still too big'))
  await settle()
  assert.deepEqual(t.back[1], ['A', 'Still too big'])
})

test('a refusal of something older than what was taken since changes nothing', async () => {
  const saves = {}
  const t = host({ answer: (r) => (r.pending ? undefined : (saves[r.name] = later()).promise) })
  await t.name('A')
  await t.name('B')
  saves.B.ok()
  await settle()
  saves.A.no(new Error('no'))
  await settle()
  assert.deepEqual([t.back, (await t.store.get()).name], [[], 'B'])
})

test('a pending report can be refused, and so can the record, by the server', async () => {
  const pending = host({ answer: (r) => { if (r.pending) throw new Error('Read only') } })
  await pending.name('A')
  assert.deepEqual([pending.says, pending.back], [['A?'], [['Goblin', 'Read only']]])

  const wrong = host({ replay: async () => { throw Object.assign(new Error(), { status: 400, body: { error_description: 'bad step' } }) } })
  await wrong.name('A')
  assert.deepEqual([wrong.says, wrong.back, wrong.waits], [['A?'], [['Goblin', 'bad step']], []])
})

test('after a refusal, the steps that were dropped can be added again', async () => {
  let full = true
  const t = host({ answer: () => { if (full) throw new Error('no') } })
  const step = { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', kind: 'set', params: {} }
  await t.store.addStep('', step)
  await settle()
  assert.deepEqual((await t.store.get()).steps, [])
  full = false
  assert.equal((await t.store.addStep('', step)).steps.length, 1)
})

test('several reports refused together are one step back', async () => {
  const saves = []
  const t = host({ answer: (r) => { if (r.pending || r.name === 'A') return; const d = later(); saves.push(d); return d.promise } })
  for (const name of ['A', 'B', 'C', 'D']) await t.name(name)
  assert.equal(saves.length, 3)
  for (const s of saves) s.no(new Error('Too big'))
  await settle()
  assert.deepEqual([t.back, (await t.store.get()).name], [[['A', 'Too big']], 'A'])
})
