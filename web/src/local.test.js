import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lab } from './api/lab.js'
import { setTokenProvider } from './api/token.js'
import { localCreatures, localStore, newLocal } from './local.js'

const settle = async () => { for (let i = 0; i < 20; i++) await null }
// localStorage, with room for so many characters.
const box = (room = Infinity) => {
  const m = new Map()
  return {
    m,
    get length() { return m.size },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem(k, v) { if (v.length > room) throw new Error('QuotaExceededError'); m.set(k, v) },
    removeItem: (k) => m.delete(k),
  }
}
const base = { entry_id: 'e', game_id: 'g', version: '1.4' }
const made = (r) => ({ replay: 'done', level: 3, mixed: false, json: { name: r.name, stat_block: { creature_type: { level: 3, size: 'Small', traits: [{ name: 'Goblin' }] } } }, ref: null })

function open(kept, id, replay = async (r) => made(r)) {
  const t = { says: [], asked: [] }
  const on = Object.fromEntries(['changed', 'made', 'behind', 'reopen'].map((k) => [k, (...a) => t.says.push([k, ...a])]))
  t.said = (k) => t.says.filter(([x]) => x === k).map(([, ...a]) => a)
  t.store = localStore({ record: kept.read(id), kept, replay: (r) => { t.asked.push(r); return replay(r) }, on, wait: async () => {} })
  return t
}

test('a change is kept before the server answers, and then what the list shows', async () => {
  const at = box()
  const kept = localCreatures(() => at)
  const id = newLocal(kept, { name: 'Goblin', base })
  let answer
  const t = open(kept, id, (r) => new Promise((ok) => { answer = () => ok(made(r)) }))
  await t.store.rename('', 'Boss')
  assert.deepEqual([kept.read(id).name, kept.read(id).rev, kept.list()[0].level], ['Boss', 2, null])
  await settle()
  answer()
  await settle()
  assert.equal(kept.read(id).rev, 2) // what it comes to isn't a change
  assert.deepEqual(kept.read(id).summary, { level: 3, traits: ['Goblin'], size: 'Small', mixed: false })
  assert.deepEqual(kept.list().map(({ name, level }) => [name, level]), [['Boss', 3]])
  assert.deepEqual([...at.m.keys()], [`monsterlab.creature.${id}`])
  assert.ok(!('json' in kept.read(id)))
  assert.equal(t.said('made').length, 1)
})

test('one changed in another tab is left as it is', async () => {
  const at = box()
  const kept = localCreatures(() => at)
  const id = newLocal(kept, { name: 'Goblin', base })
  const [one, two] = [open(kept, id), open(localCreatures(() => at), id)]
  await one.store.rename('', 'First')
  await settle()
  await assert.rejects(async () => { await two.store.rename('', 'Second'); await settle(); await two.store.get() ; throw new Error('kept on') })
  await settle()
  assert.equal(kept.read(id).name, 'First')
  assert.deepEqual(two.said('reopen').map(([r, why]) => [r.name, why]), [['First', 'it was changed in another tab']])
  kept.remove(id)
  await one.store.rename('', 'Again').catch(() => {})
  await settle()
  assert.equal(kept.read(id), null) // it isn't brought back
  assert.equal(one.said('reopen')[0][0], null)
})

test('a change the server refuses goes back to the last good one', async () => {
  const kept = localCreatures(((at) => () => at)(box()))
  const id = newLocal(kept, { name: 'Goblin', base })
  const t = open(kept, id, async (r) => { if (r.name === 'Bad') throw Object.assign(new Error('no'), { status: 400 }); return made(r) })
  await t.store.rename('', 'Good')
  await settle()
  await t.store.rename('', 'Bad')
  await settle()
  assert.equal(kept.read(id).name, 'Good')
  assert.deepEqual(t.said('reopen').map(([r, why]) => [r.name, why]), [['Good', 'no']])
})

test('while the server is away or says to slow down, the change stays', async () => {
  const kept = localCreatures(((at) => () => at)(box()))
  const id = newLocal(kept, { name: 'Goblin', base })
  let away = true
  const t = open(kept, id, async (r) => { if (away && t.asked.length < 4) throw Object.assign(new Error('slow down'), { status: 429 }); return made(r) })
  await t.store.rename('', 'Boss')
  for (let i = 0; i < 5; i++) await settle()
  assert.deepEqual(t.said('behind'), [['slow down', 429]])
  assert.deepEqual([kept.read(id).name, kept.read(id).summary.level], ['Boss', 3])
  away = false
})

test('what a full or blocked browser will not take is there until the page closes, and says so', async () => {
  const at = box(400)
  const kept = localCreatures(() => at)
  const id = newLocal(kept, { name: 'Goblin', base })
  const t = open(kept, id)
  await t.store.rename('', 'x'.repeat(400))
  await settle()
  assert.deepEqual([kept.keeps(id), kept.read(id).name.length, kept.list().length], [false, 400, 1])
  assert.equal(kept.keepsAll(), false)
  assert.equal(localCreatures(() => at).read(id).name, 'Goblin') // after a reload
  await t.store.rename('', 'Boss') // there's room again
  await settle()
  assert.deepEqual([kept.keeps(id), localCreatures(() => at).read(id).name, t.said('reopen')], [true, 'Boss', []])

  // Changed in another tab while this one can't store: that one stands.
  await t.store.rename('', 'y'.repeat(400))
  await settle()
  const other = localCreatures(() => at)
  other.save(id, { name: 'Theirs', base, steps: [] }, other.read(id))
  await t.store.rename('', 'Mine').catch(() => {})
  await settle()
  assert.equal(other.read(id).name, 'Theirs')
  assert.equal(t.said('reopen').length, 1)

  const off = localCreatures(() => { throw new Error('SecurityError') })
  const one = newLocal(off, { name: 'Goblin', base, level: 2 })
  assert.deepEqual([off.keeps(one), off.read(one).name, off.list()[0].level, off.later()], [false, 'Goblin', 2, false])
  assert.ok(off.remove(one))
  assert.deepEqual(off.list(), [])
})

test('what it cannot read is listed, and never written over or deleted', () => {
  const at = box()
  const kept = localCreatures(() => at)
  const newer = JSON.stringify({ format: 3, id: 'B', name: 'Later', steps: [], rev: 4 })
  at.m.set('monsterlab.creature.A', '{"half').set('monsterlab.creature.B', newer).set('other', 'x')
  assert.deepEqual(kept.list(), [{ id: 'A', unreadable: true }, { id: 'B', unreadable: true }])
  for (const id of ['A', 'B']) {
    assert.throws(() => kept.save(id, { name: 'X', base, steps: [] }, null))
    assert.equal(kept.remove(id), false)
  }
  assert.deepEqual([at.m.get('monsterlab.creature.A'), at.m.get('monsterlab.creature.B')], ['{"half', newer])
})

test('it is removed after a copy only if it has not changed since', () => {
  const kept = localCreatures(((at) => () => at)(box()))
  const id = newLocal(kept, { name: 'Goblin', base })
  const [first, second] = [kept.read(id), kept.save(id, { name: 'Boss', base, steps: [] }, kept.read(id))]
  assert.equal(kept.remove(id, first), false)
  assert.equal(kept.remove(id, second), true)
  assert.equal(kept.read(id), null)
})

test('a copied one is offered again only once it has changed', async () => {
  const kept = localCreatures(((at) => () => at)(box()))
  const id = newLocal(kept, { name: 'Goblin', base })
  const copied = () => kept.list()[0].copied
  assert.equal(copied(), false)
  kept.copied(kept.read(id))
  assert.equal(copied(), true)
  kept.askLater()
  assert.deepEqual([kept.later(), copied()], [true, true])
  newLocal(kept, { name: 'Imp', base })
  assert.equal(kept.later(), false)
  assert.ok(kept.remove(kept.list().find((c) => c.name === 'Imp').id))
  await new Promise((ok) => setTimeout(ok, 2)) // it goes by when
  kept.save(id, { name: 'Boss', base, steps: [] }, kept.read(id))
  assert.equal(copied(), false)
})

test('working a creature out never says who is signed in', async (t) => {
  setTokenProvider(async () => 'secret')
  t.after(() => setTokenProvider(async () => null))
  let sent
  await lab.replay({ name: 'Goblin', base, steps: [] }, { fetchImpl: async (_, o) => { sent = o.headers; return new Response('{}') } })
  assert.ok(sent['Content-Type'] && !('X-Access-Token' in sent))
})

test('leaving one with a change on its way, and coming back, loses nothing', async () => {
  for (const late of ['an answer', 'no answer']) {
    const kept = localCreatures(((at) => () => at)(box()))
    const id = newLocal(kept, { name: 'Goblin', base })
    const answers = []
    const left = open(kept, id, (r) => new Promise((ok, no) => answers.push({ ok: () => ok(made(r)), no })))
    await left.store.rename('', 'Boss')
    await settle()
    const back = open(kept, id)
    for (let i = 0; i < 4; i++) {
      if (late === 'an answer') answers.at(-1).ok()
      else answers.at(-1).no(Object.assign(new Error('no'), { status: 429 }))
      await settle()
    }
    assert.equal(kept.read(id).rev, 2, late)
    await back.store.rename('', 'Chief')
    await settle()
    assert.deepEqual([kept.read(id).name, back.said('reopen')], ['Chief', []], late)
  }
})

test('a change refused after they left it goes back too, unless they have changed it since', async () => {
  for (const [then, name, told] of [['stay away', 'Goblin', []], ['come back', 'Goblin', ['Goblin']], ['come back and change it', 'Chief', []]]) {
    const kept = localCreatures(((at) => () => at)(box()))
    const id = newLocal(kept, { name: 'Goblin', base })
    let refuse
    const left = open(kept, id, () => new Promise((_, no) => { refuse = () => no(Object.assign(new Error('no'), { status: 400 })) }))
    await left.store.rename('', 'Bad')
    await settle()
    const back = then === 'stay away' ? null : open(kept, id)
    if (name === 'Chief') await back.store.rename('', name)
    refuse()
    await settle()
    assert.deepEqual([kept.read(id).name, back?.said('reopen').map(([r]) => r.name) ?? []], [name, told], then)
  }
})

// Storage is full for this tab's long name, and another tab changes the creature.
const ousted = async (names) => {
  const at = box(400)
  const [kept, other] = [localCreatures(() => at), localCreatures(() => at)]
  const id = newLocal(kept, { name: 'Goblin', base })
  const t = open(kept, id)
  for (const n of names) {
    await t.store.rename('', n)
    await settle()
  }
  other.save(id, { name: 'Theirs', base, steps: [] }, other.read(id))
  return { kept, other, id, t }
}
const [x, y] = ['x'.repeat(400), 'y'.repeat(400)]

test("one that could not be stored gives way to another tab's, whatever their revs", async () => {
  for (const names of [[x], [x, y], ['Boss', x], ['Boss', x, y]]) {
    const { kept, other, id, t } = await ousted(names)
    await t.store.rename('', 'Mine').catch(() => {})
    await settle()
    assert.deepEqual([other.read(id).name, t.said('reopen').map(([r]) => r.name), kept.keeps(id)], ['Theirs', ['Theirs'], true])
    kept.save(id, { name: 'Next', base, steps: [] }, kept.read(id)) // and it goes on from there
    assert.equal(other.read(id).name, 'Next')
  }
})

test("one that could not be stored never takes another tab's along when it goes", async () => {
  for (const had of [() => undefined, (kept, id) => kept.read(id)]) {
    const { kept, other, id } = await ousted([x])
    assert.ok(kept.remove(id, had(kept, id)))
    assert.deepEqual([other.read(id).name, kept.read(id).name], ['Theirs', 'Theirs'])
  }
})

test('an older store in the same tab never replaces a newer one that could not be stored', async () => {
  const kept = localCreatures(((at) => () => at)(box(400)))
  const id = newLocal(kept, { name: 'Goblin', base })
  const older = open(kept, id)
  await open(kept, id).store.rename('', x)
  await settle()
  await older.store.rename('', 'Late').catch(() => {})
  await settle()
  assert.deepEqual([kept.read(id).name, kept.keeps(id)], [x, false])
})

test('working a creature out never says who is signed in', async (t) => {
  setTokenProvider(async () => 'secret')
  t.after(() => setTokenProvider(async () => null))
  let sent
  await lab.replay({ name: 'Goblin', base, steps: [] }, { fetchImpl: async (_, o) => { sent = o.headers; return new Response('{}') } })
  assert.ok(sent['Content-Type'] && !('X-Access-Token' in sent))
})

test('leaving one while it is being worked out, and coming back, does not refuse the next change', async () => {
  const kept = localCreatures(((at) => () => at)(box()))
  const id = newLocal(kept, { name: 'Goblin', base })
  let answer
  await open(kept, id, (r) => new Promise((ok) => { answer = () => ok(made(r)) })).store.rename('', 'Boss')
  await settle()
  const back = open(kept, id)
  answer() // the first one's, late
  await settle()
  await back.store.rename('', 'Chief')
  await settle()
  assert.deepEqual([kept.read(id).name, back.said('reopen')], ['Chief', []])
})

test('a copy of a shared creature keeps its credits through every change, answer and refusal', async () => {
  const from = { credits: [{ title: 'Boss', author: 'Ann', year: 2026 }], copied: ['0123456789abcdef0123456789abcdef'] }
  const at = box()
  const kept = localCreatures(() => at)
  const id = newLocal(kept, { name: 'Goblin', base, ...from })
  const has = (r) => assert.deepEqual({ credits: r.credits, copied: r.copied }, from)
  has(kept.read(id))
  assert.equal(kept.read(id).format, 2)
  const t = open(kept, id, async (r) => { if (r.name === 'No') throw Object.assign(new Error('no'), { status: 400 }); return made(r) })
  await t.store.rename('', 'Boss')
  await t.store.addStep('', { kind: 'set', params: { target: '/x', value: 1 } })
  await settle()
  t.asked.forEach(has)
  has(kept.read(id))
  assert.equal(kept.read(id).steps.length, 1)
  await t.store.rename('', 'No')
  await settle()
  has(t.said('reopen')[0][0])
  assert.equal(kept.read(id).name, 'Boss')
  assert.equal(kept.read(newLocal(kept, { name: 'Imp', base })).format, 1)
})
