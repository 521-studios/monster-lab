import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { memoryStore, ulid } from './store.js'
import { actions, createHistory } from './history.js'

// How service/internal/api/steps_test.go writes a creature's steps.
const written = (steps) => steps.map((s, i) => `${s.group && s.group !== steps[i - 1]?.group ? '(' : ''}${s.params.value}${s.on ? '' : '-'}${s.group && s.group !== steps[i + 1]?.group ? ')' : ''}`).join(' ')
const step = (s) => ({ kind: 'set', on: !s.endsWith('-'), v: 1, params: { target: '/name', value: s.replace(/-$/, '') } })

for (const { about, do: ops } of JSON.parse(readFileSync(new URL('../../service/internal/api/testdata/steps.json', import.meta.url)))) {
  test(`as the Lab's API: ${about}`, async () => {
    const store = memoryStore({ name: 'New creature', base: null, steps: [] })
    const seen = []
    let now = await store.get()
    for (const [i, { op, steps = [], at, index, on, to, name, name_is, replaces, want }] of ops.entries()) {
      const all = Array.isArray(at) ? at.map((n) => seen[n]) : steps.map(step)
      const id = now.steps[at]?.id ?? 'gone'
      const call = () => ({
        edit: () => store.editStep('', id, { on, index, params: to && step(to).params }),
        remove: () => store.removeStep('', id),
        rename: () => store.rename('', name),
      }[op] ?? (() => (op === 'group' || all.length > 1 || replaces !== undefined ? store.addGroup('', { steps: all, index, ...(replaces === undefined ? {} : { replaces: replaces < 0 ? '' : now.steps[replaces]?.id ?? 'gone' }) }) : store.addStep('', { ...all[0], index }))))()
      if (typeof want === 'number') {
        await assert.rejects(call, { status: want }, `${i} ${op}`)
        assert.equal(await store.get(), now)
        continue
      }
      now = await call()
      assert.equal(written(now.steps), want, `${i} ${op}`)
      if (name_is) assert.equal(now.name, name_is)
      seen.push(...now.steps.filter((s) => !seen.some((x) => x.id === s.id)))
    }
  })
}

test('undoing everything gives back the record that was passed in', async () => {
  const kept = (n, more) => ({ id: ulid(), on: true, v: 1, kind: 'bonus', params: { target: `/t${n}`, name: 'x', amount: n, on: 'value' }, ...more })
  const group = ulid()
  const record = { name: 'Goblin', base: { game_id: 'g', version: '1.4' }, steps: [kept(1), kept(2, { on: false }), kept(3, { group }), kept(4, { group }), kept(5, { kind: 'level', params: { by: 2, mode: 'move' } }), kept(6)] }
  const was = structuredClone(record)
  const store = memoryStore(record)
  let latest = await store.get()
  const errors = []
  const h = createHistory({ onCreature: (c) => { latest = c }, onError: (e) => errors.push(e) })
  const act = actions(store, '', () => latest)
  const did = [
    () => act.number('/t6', 'x', 1), // folds into the last step
    () => act.number('/t9', 'y', 2),
    () => act.toggle(latest.steps[1]),
    () => act.remove(latest.steps[2]), // the group
    () => act.move(latest.steps[0], 1),
    () => act.addGroup([{ kind: 'add', params: {} }, { kind: 'add', params: {} }]),
    () => act.level(1, () => ({ mode: 'move' })),
    () => act.edit(latest.steps[0], (p) => ({ ...p, amount: 9 })),
    () => act.rename('Boss'),
  ]
  for (const make of did) await h.run(make())
  const end = latest
  assert.notDeepEqual(end, was)
  for (const _ of did) await h.undo()
  assert.deepEqual(latest, was)
  for (const _ of did) await h.redo()
  assert.deepEqual(latest, end)
  assert.deepEqual([errors, record], [[], was]) // and the host's own copy is untouched
})

test('ids are ULIDs, in order of time', () => {
  const all = Array.from({ length: 50 }, ulid)
  assert.ok(all.every((x) => /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(x)) && new Set(all).size === 50)
  assert.ok(Math.abs([...all[0].slice(0, 10)].reduce((n, d) => n * 32 + '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.indexOf(d), 0) - Date.now()) < 5000)
})
