import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actions, createHistory } from './history.js'
import { hostStore } from './host.js'

const settle = async () => { for (let i = 0; i < 20; i++) await null }
const later = () => { const d = {}; d.promise = new Promise((ok, no) => Object.assign(d, { ok, no })); return d }
const value = { name: 'Goblin', base: { game_id: 'g', version: '1.4' }, steps: [] }
const made = (r) => ({ replay: 'done', json: { name: r.name }, ref: { base: r.base, modifications: [1] }, level: 1 })

// says: each report, as its name, with ? while pending. answer(record) is what the app does.
function host({ replay = async (r) => made(r), answer = () => {}, from = value } = {}) {
  const t = { says: [], full: [], back: [], waits: [] }
  t.open = (value) => hostStore({
    value,
    replay,
    onChange: (r) => { t.says.push(r.name + (r.pending ? '?' : '')); t.full.push(r); return answer(r) },
    onRefused: (r, message) => { t.back.push([r.name, message]); t.store = t.open(r) },
    wait: async (ms) => { t.waits.push(ms) },
  })
  t.store = t.open(from)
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

test("an app's own creature stays its base, and its ref is the finished json", async () => {
  const base = { json: { name: 'Marsh Hag', stat_block: {} } }
  const t = host({ from: { ...value, base }, replay: async () => ({ replay: 'done', json: { name: 'Elite Marsh Hag' }, ref: {} }) })
  await t.name('A')
  assert.deepEqual([t.full[1].base, t.full[1].ref], [base, { json: { name: 'Elite Marsh Hag' } }])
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
  const fails = [new Error('offline'), Object.assign(new Error(), { status: 429 }), Object.assign(new Error('API request failed: 404'), { status: 404 }), null]
  const t = host({ replay: async (r) => { if (!fails.length) return made(r); const e = fails.shift(); if (e) throw e; return { replay: 'pending', replay_error: 'rules are down' } } })
  await t.name('A')
  await settle()
  assert.deepEqual([t.says, t.waits, t.back], [['A?', 'A?', 'A'], [1000, 2000, 4000, 8000], []])
  assert.deepEqual(t.full.map((r) => r.failing), [undefined, 'API request failed: 404', undefined])
})

test('when the server has not answered three times in a row, the app hears why, with the latest changes', async () => {
  const tries = []
  const t = host({ replay: (r) => { const d = later(); tries.push([r, d]); return d.promise } })
  const fail = async () => { tries.at(-1)[1].no(new Error('offline')); await settle() }
  const said = () => t.full.map((r) => [r.name, r.pending, r.failing])
  await t.name('A')
  await fail()
  await t.name('B')
  await fail()
  assert.deepEqual(said(), [['A', true, undefined], ['B', true, undefined]])
  await fail()
  await fail() // said once
  await t.name('C')
  assert.deepEqual(said().slice(2), [['B', true, 'offline'], ['C', true, 'offline']])
  await fail()
  const ok = async () => { tries.at(-1)[1].ok(made(tries.at(-1)[0])); await settle() }
  await t.name('D')
  await ok() // for C, which D has overtaken, so nothing is safe yet
  await t.name('E')
  assert.deepEqual(said().slice(4), [['D', true, 'offline'], ['E', true, 'offline']])
  await ok()
  await ok()
  await t.name('F')
  assert.deepEqual(said().slice(6), [['E', undefined, undefined], ['F', true, undefined]])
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
  await assert.rejects(pending.name('A'), { status: 409, message: 'Read only' })
  assert.deepEqual([pending.says, pending.back], [['A?'], [['Goblin', 'Read only']]])

  const wrong = host({ replay: async () => { throw Object.assign(new Error(), { status: 400, body: { error_description: 'bad step' } }) } })
  await wrong.name('A')
  assert.deepEqual([wrong.says, wrong.back, wrong.waits], [['A?'], [['Goblin', 'bad step']], []])
})

test('after a refusal, the steps that were dropped can be added again', async () => {
  let full = true
  const t = host({ answer: () => { if (full) throw new Error('no') } })
  const step = { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', kind: 'set', params: {} }
  await assert.rejects(t.store.addStep('', step), { status: 409, message: 'no' })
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

test('changes that were waiting when one was refused never reach what it went back to', async () => {
  const roadMap = { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', kind: 'roadmap', on: true, v: 1, params: { road_map: 'brute', level: 1 } }
  for (const refuse of [() => { throw new Error('no') }, async () => { throw new Error('no') }]) {
    for (const make of [
      (act) => [act.add({ kind: 'set', params: { n: 1 } }), act.add({ kind: 'set', params: { n: 2 } }), act.rename('Late')],
      (act) => [act.roadMap(roadMap, (p) => ({ ...p, road_map: 'soldier' }))], // two calls in one
    ]) {
      let first = true
      const from = { name: 'New brute', base: null, steps: [roadMap] }
      const t = host({ from, answer: () => { if (first) { first = false; return refuse() } } })
      const old = t.store
      let latest = await old.get()
      const errors = []
      const h = createHistory({ onCreature: (c) => { latest = c }, onError: async (e) => { errors.push(e.message); latest = await old.get() } })
      await Promise.all(make(actions(old, '', () => latest)).map((a) => h.run(a)))
      await settle()
      assert.deepEqual([t.back.length, t.says.length], [1, 1]) // told of nothing after the refusal
      assert.deepEqual(await t.store.get(), from)
      assert.ok(errors.every((e) => e === 'no'), errors.join())
    }
  }
})

test('when the server refuses, a record that the app is still saving is waited for', async () => {
  for (const [end, back, errors] of [['ok', 'A', 'bad step'], ['no', 'Goblin', 'Too big']]) {
    const save = later()
    const t = host({
      replay: async (r) => { if (r.name === 'B') throw Object.assign(new Error(), { status: 400, body: { error_description: 'bad step' } }); return made(r) },
      answer: (r) => (r.pending ? undefined : save.promise),
    })
    await t.name('A')
    await t.name('B')
    assert.deepEqual([t.says, t.back], [['A?', 'A', 'B?'], []])
    save[end](new Error('Too big'))
    await settle()
    assert.deepEqual([t.back, (await t.store.get()).name], [[[back, errors]], back])
  }
})

test('a refusal does not wait for a save that a newer one has replaced', async () => {
  const t = host({
    replay: async (r) => { if (r.name === 'C') throw Object.assign(new Error('bad step'), { status: 400 }); return made(r) },
    answer: (r) => (r.name === 'A' && !r.pending ? new Promise(() => {}) : undefined),
  })
  for (const name of ['A', 'B', 'C']) await t.name(name)
  assert.deepEqual([t.back, (await t.store.get()).name], [[['B', 'bad step']], 'B'])
})

test("an app's record keeps the credits it came with, back to the last one the server took", async () => {
  const from = { credits: [{ title: 'Boss', author: 'Ann', year: 2026 }], copied: ['0123456789abcdef0123456789abcdef'] }
  const t = host({ from: { ...value, ...from }, replay: async (r) => { if (r.name === 'B') throw Object.assign(new Error(), { status: 400 }); return made(r) } })
  await t.name('A')
  t.full.forEach((r) => assert.deepEqual([r.credits, r.copied], [from.credits, from.copied]))
  await t.name('B')
  assert.deepEqual((await t.store.get()).credits, from.credits)
})

test("a whole creature's own licence has the credits, so they aren't sent beside it", async () => {
  const asked = []
  const t = host({ from: { ...value, base: { json: { name: 'Hag' } }, credits: [{ title: 'Hag', author: 'Ann', year: 2026 }] }, replay: async (r) => { asked.push(r); return made(r) } })
  await t.name('A')
  assert.deepEqual(asked.map((r) => 'credits' in r), [false])
})
