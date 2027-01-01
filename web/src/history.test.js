import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actions, changesOf, createHistory, partsIn, placeFor } from './history.js'
import { asksOf } from './options.js'

// A stand-in for the Lab API that keeps steps the way the server does.
function setup() {
  let steps = []
  let n = 0
  let name = 'Old'
  const mates = (s, id) => s.id === id || (s.group && s.group === steps.find((x) => x.id === id)?.group)
  const c = () => ({ name, steps: structuredClone(steps) })
  const inside = (i) => { if (steps[i]?.group && steps[i].group === steps[i - 1]?.group) throw Object.assign(new Error(`index ${i} is inside a group`), { status: 400 }) }
  const api = {
    fail: false,
    async addStep(_, { index = steps.length, ...s }) {
      if (api.fail) throw new Error('offline')
      if (steps.some((x) => x.id === s.id)) throw Object.assign(new Error('exists'), { status: 409, body: { error: 'step_exists' } })
      inside(index)
      steps.splice(index, 0, { on: true, id: `s${++n}`, ...s })
      return c()
    },
    async addGroup(_, { steps: more, index = steps.length, replaces }) {
      if (replaces) {
        index = steps.findIndex((s) => mates(s, replaces))
        if (index < 0) throw Object.assign(new Error('gone'), { status: 404 })
        steps = steps.filter((s) => !mates(s, replaces))
      }
      inside(index)
      const group = more[0].group ?? (more.length > 1 ? `g${++n}` : undefined)
      steps.splice(index, 0, ...more.map((s) => ({ on: true, id: `s${++n}`, ...s, group })))
      return c()
    },
    async editStep(_, id, { on, index, params }) {
      const i = steps.findIndex((s) => mates(s, id))
      const all = steps.filter((s) => mates(s, id)).map((s) => ({ ...s, ...(on === undefined ? {} : { on }), ...(params && s.id === id ? { params } : {}) }))
      steps = steps.filter((s) => !mates(s, id))
      steps.splice(index ?? i, 0, ...all)
      return c()
    },
    async rename(_, to) {
      if (api.failRename) throw new Error('offline')
      name = to
      if (api.loseReply) { api.loseReply = false; throw new Error('offline') }
      return c()
    },
    async removeStep(_, id) {
      if (!steps.some((s) => s.id === id)) throw Object.assign(new Error('gone'), { status: 404 })
      steps = steps.filter((s) => !mates(s, id))
      return c()
    },
  }
  const errors = []
  const ahead = []
  let latest = { steps: [], name }
  let shown = 0
  const h = createHistory({ onCreature: (x) => { latest = x; shown++ }, onError: (e) => errors.push(e.message) })
  return { api, h, shown: () => shown, act: actions(api, 'x', () => latest, (steps) => ahead.push(steps)), ahead, errors, now: () => [...steps.map((s) => s.id + (s.on ? '' : '-') + (s.params?.x || '')), name === 'Old' ? '' : name].filter(Boolean).join(' '), steps: () => steps }
}

test('every action undoes and redoes to the same stack, with the same ids', async () => {
  const { h, act, now, steps } = setup()
  for (const k of ['a', 'b', 'c']) await h.run(act.add({ kind: k, params: {} }))
  assert.equal(now(), 's1 s2 s3')
  // [the action, the stack after it]
  const did = [
    [() => act.move(steps()[2], -2), 's3 s1 s2'],
    [() => act.toggle(steps()[1]), 's3 s1- s2'],
    [() => act.edit(steps()[2], () => ({ x: '=5' })), 's3 s1- s2=5'],
    [() => act.remove(steps()[1]), 's3 s2=5'],
    [() => act.rename('New'), 's3 s2=5 New'],
  ]
  const states = ['s1 s2 s3']
  for (const [make, after] of did) {
    await h.run(make())
    assert.equal(now(), after)
    states.push(after)
  }
  for (const s of states.slice(0, -1).reverse()) {
    await h.undo()
    assert.equal(now(), s)
  }
  for (const s of states.slice(1)) {
    await h.redo()
    assert.equal(now(), s)
  }
  for (let i = 0; i < 8; i++) await h.undo()
  assert.equal(now(), '')
  assert.equal(h.canUndo(), false)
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

test('an undo that can never work is dropped, and the ones under it still work', async () => {
  const { api, h, act, now, errors } = setup()
  await h.run(act.add({ kind: 'a' }))
  await h.run(act.add({ kind: 'b' }))
  await api.removeStep('x', 's2') // in another tab
  await h.undo()
  assert.deepEqual(errors, ['gone'])
  await h.undo()
  assert.equal(now(), '')
})

test('two edits asked for before the first is saved both land, and undo one at a time', async () => {
  const { h, act, now, steps } = setup()
  await h.run(act.add({ kind: 'a', params: { x: '' } }))
  const [step] = steps()
  h.run(act.edit(step, (p) => ({ x: p.x + '+1' })))
  await h.run(act.edit(step, (p) => ({ x: p.x + '+2' })))
  assert.equal(now(), 's1+1+2')
  await h.undo()
  assert.equal(now(), 's1+1')
  // Deleting straight after an edit: undo brings the step back with the edit.
  h.run(act.edit(step, (p) => ({ x: p.x + '+3' })))
  await h.run(act.remove(step))
  await h.undo()
  assert.equal(now(), 's1+1+3')
})

test('changes in a row to one number are one step, which goes at zero, and each undoes', async () => {
  const { h, act, steps } = setup()
  const now = () => steps().map((s) => `${s.params.name}${s.params.amount}`).join(' ')
  await h.run(act.number('/ac', 'AC', 2))
  h.run(act.number('/ac', 'AC', 1)) // asked for before the next is saved
  await h.run(act.number('/hp', 'HP', 5))
  assert.equal(now(), 'AC3 HP5')
  await h.run(act.number('/ac', 'AC', 1)) // not the last step any more
  assert.equal(now(), 'AC3 HP5 AC1')
  await h.run(act.number('/ac', 'AC', -1))
  assert.equal(now(), 'AC3 HP5')
  for (const s of ['AC3 HP5 AC1', 'AC3 HP5', 'AC3', 'AC2', '']) {
    await h.undo()
    assert.equal(now(), s)
  }
  for (const s of ['AC2', 'AC3', 'AC3 HP5', 'AC3 HP5 AC1', 'AC3 HP5']) {
    await h.redo()
    assert.equal(now(), s)
  }
  // One that's switched off is left alone.
  await h.run(act.toggle(steps().at(-1)))
  await h.run(act.number('/hp', 'HP', 1))
  assert.equal(now(), 'AC3 HP5 HP1')
})

test('changing dice a few times is one step, which goes when they come back to what is under it', async () => {
  const { h, act, steps } = setup()
  const params = () => steps().map((s) => [s.kind, s.params.value ?? s.params.amount])
  let below = '1d6+1'
  const dice = (to) => h.run(act.formula('/d', 'Jaws', to, () => below))
  await h.run(act.number('/d', 'Jaws', 1))
  dice('2d6+1') // asked for before the next is saved
  await dice('2d8+1')
  assert.deepEqual(params(), [['bonus', 1], ['set', '2d8+1']])
  await h.undo()
  assert.deepEqual(params(), [['bonus', 1], ['set', '2d6+1']])
  await h.redo()
  await dice('1d6+1')
  assert.deepEqual(params(), [['bonus', 1]])
  await h.undo()
  assert.deepEqual(params(), [['bonus', 1], ['set', '2d8+1']])
  // The +1 is off now, so 1d6+1 is not what's under it: it has to be said.
  await h.run(act.toggle(steps()[0]))
  below = '1d6'
  await dice('1d6+1')
  assert.deepEqual(params(), [['bonus', 1], ['set', '1d6+1']])
  await h.run(act.formula('/other', 'Claw', '1d6', () => '1d4'))
  assert.equal(params().length, 3)
})

test('level changes go into one step, except one that keeps the numbers after a Move', async () => {
  const { h, act, steps } = setup()
  const all = () => steps().map((s) => `${s.kind} ${s.params.by} ${s.params.mode}${s.params.auto ? ' auto' : ''}`)
  const how = (want) => (by) => (want === 'move' && by > 9 ? { mode: 'keep', auto: true } : { mode: want })
  await h.run(act.level(1, how('move')))
  await h.run(act.add({ kind: 'template', params: {} }))
  await h.run(act.level(2, how('move')))
  assert.deepEqual(all(), ['level 3 move', 'template undefined undefined'])
  await h.run(act.level(8, how('move')))
  assert.equal(all()[0], 'level 11 keep auto')
  await h.run(act.level(-8, how('move')))
  assert.equal(all()[0], 'level 3 move')
  await h.run(act.level(-1, how('keep'), true))
  await h.run(act.level(3, how('keep'), true))
  assert.deepEqual(all(), ['level 3 move', 'template undefined undefined', 'level 2 keep'])
  await h.run(act.level(-2, how('keep')))
  assert.equal(all().length, 2)
  await h.run(act.level(-3, how('move')))
  assert.equal(all().length, 1)
  for (let i = 0; i < 5; i++) await h.undo()
  assert.deepEqual(all(), ['level 11 keep auto', 'template undefined undefined'])
})

test('a mode chosen while the level is still saving goes to its step', async () => {
  const { api, h, act, errors, now, steps, shown } = setup()
  const mode = (m) => () => ({ mode: m })
  // The level wasn't saved, so there is nothing to change, or to undo, or to say worked.
  api.fail = true
  h.run(act.level(1, mode('move')))
  const before = now()
  await h.run(act.levelMode(mode('keep')))
  assert.deepEqual([errors, h.canUndo(), now(), shown()], [['offline'], false, before, 0])
  api.fail = false
  h.run(act.level(1, mode('move')))
  await h.run(act.levelMode(mode('keep')))
  assert.deepEqual(steps().map((s) => s.params), [{ by: 1, mode: 'keep' }])
  await h.undo()
  assert.deepEqual(steps().map((s) => s.params), [{ by: 1, mode: 'move' }])
  await h.redo()
  assert.deepEqual(steps().map((s) => s.params), [{ by: 1, mode: 'keep' }])
})

test('a road map stays first, and the name follows it until the GM gives one', async () => {
  const { api, h, act, now, steps } = setup()
  await api.rename('x', 'New brute')
  await h.run(act.add({ kind: 'roadmap', params: { road_map: 'brute', level: 1 } }))
  await h.run(act.add({ kind: 'set', params: {} }))
  await h.run(act.add({ kind: 'bonus', params: {} }))
  const [road, , last] = steps()
  await Promise.all([1, 2, 3].map(() => h.run(act.move(last, -1)))) // pressed again before it's saved
  assert.equal(now(), 's1 s3 s2 New brute')

  const to = (road_map) => h.run(act.roadMap(road, (p) => ({ ...p, road_map })))
  await to('magical_striker')
  assert.equal(now(), 's1 s3 s2 New magical striker')
  await h.undo()
  assert.deepEqual([now(), steps()[0].params.road_map], ['s1 s3 s2 New brute', 'brute'])
  await h.redo()
  assert.equal(now(), 's1 s3 s2 New magical striker')
  api.failRename = true
  await to('soldier') // the road map saves and the name doesn't: neither changes
  assert.deepEqual([now(), steps()[0].params.road_map], ['s1 s3 s2 New magical striker', 'magical_striker'])
  api.failRename = false
  api.loseReply = true // the name saved, but nobody heard
  await to('soldier')
  assert.deepEqual([now(), steps()[0].params.road_map], ['s1 s3 s2 New magical striker', 'magical_striker'])
  await h.undo()
  assert.deepEqual([now(), steps()[0].params.road_map], ['s1 s3 s2 New brute', 'brute'])
  await h.redo()
  await h.run(act.rename('Mudlark'))
  await to('sniper')
  assert.deepEqual([now(), steps()[0].params.road_map], ['s1 s3 s2 Mudlark', 'sniper'])
})

test('a rank chosen several times in a row is one step, and goes when it comes to nothing', async () => {
  const { h, act, steps } = setup()
  const to = (rank, skill = 'Stealth') => h.run(act.rank(skill, rank, () => 'trained'))
  await to('expert')
  await to('master')
  assert.deepEqual(steps().map((s) => s.params), [{ skill: 'Stealth', rank: 'master' }])
  await to('expert', 'perception')
  assert.equal(steps().length, 2)
  await h.undo()
  await to('trained')
  assert.equal(steps().length, 0)
  await h.undo()
  assert.deepEqual(steps().map((s) => s.params.rank), ['master'])
})

test('says how many calls are waiting, undo and redo included', async () => {
  let pending = 0
  const h = createHistory({ onCreature: () => {}, onError: () => {}, onPending: (n) => (pending += n) })
  h.run({ do: async () => ({}), undo: async () => ({}) })
  const last = h.undo()
  assert.equal(pending, 2)
  await last
  assert.equal(pending, 0)
})

test('removing a skill that was just added drops that change', async () => {
  const { h, act, steps } = setup()
  await h.run(act.add({ kind: 'training', params: { skill: 'Sailing Lore', rank: 'trained' } }))
  const target = `/stat_block/statistics/skills/@${steps()[0].id}.sailing-lore.0`
  await h.run(act.rank('Stealth', 'expert', () => 'trained'))
  await h.run(act.drop({ target }))
  assert.deepEqual(steps().map((s) => s.kind), ['training', 'training', 'remove'])
  await h.undo()
  await h.undo()
  await h.run(act.drop({ target }))
  assert.deepEqual(steps(), [])
})

test('taking off an item drops the change that just added it, or adds one', async () => {
  const { h, act, steps } = setup()
  await h.run(act.add({ kind: 'add', params: {} })) // s1
  const drop = () => act.drop({ target: '/list/@s1.fire.0' })
  await h.run(drop())
  assert.deepEqual(steps(), [])
  await h.undo()
  h.run(act.add({ kind: 'bonus', params: {} })) // still saving when it's asked for
  await h.run(drop())
  assert.deepEqual(steps().map((s) => s.kind), ['add', 'bonus', 'remove'])
  await h.undo()
  assert.deepEqual(steps().map((s) => s.kind), ['add', 'bonus'])
  // A spell that an add moved is removed: dropping that add would put it back.
  await h.run(act.add({ kind: 'add', params: { replaces: 'base.haste.0' } }))
  await h.run(act.drop({ target: `/list/@${steps().at(-1).id}.haste.0` }))
  assert.deepEqual(steps().map((s) => s.kind), ['add', 'bonus', 'add', 'remove'])
  await h.undo()
  await h.undo()
  // A spell in an entry that came whole goes alone; the entry itself takes its step with it.
  await h.run(act.add({ kind: 'add', params: { item: { spells: { spell_list: [{ spells: [{}, {}] }] } } } }))
  const whole = `/list/@${steps().at(-1).id}.innate.0`
  await h.run(act.drop({ target: `${whole}/spells/spell_list/@${steps().at(-1).id}.1st.0/spells/@${steps().at(-1).id}.fear.0` }))
  assert.deepEqual(steps().map((s) => s.kind), ['add', 'bonus', 'add', 'remove'])
  await h.undo()
  await h.run(act.drop({ target: whole }))
  assert.deepEqual(steps().map((s) => s.kind), ['add', 'bonus'])
  // So does a borrowed one, whose line is a step of its own. Two borrowed parts are two.
  const weapon = [{ kind: 'add', params: { section: '/stat_block/gear', from: {} } }, { kind: 'add', params: { section: '/list' } }]
  const torch = { kind: 'add', params: { section: '/stat_block/gear' } } // an item of its own, which isn't lost
  for (const [all, left] of [[weapon, 2], [[...weapon, weapon[1]], 6], [[torch, weapon[1]], 5]]) {
    await h.run(act.addGroup(all))
    await h.run(act.drop({ target: `/list/@${steps().at(-1).id}.sword.0` }))
    assert.equal(steps().length, left)
    while (steps().length > 2) await h.undo()
  }
  // A weapon just added goes with its gear, unless it made another Strike too or took one's place.
  for (const [params, alone, left] of [[{}, true, 2], [{}, false, 4], [{ replaces: 'x' }, true, 4]]) {
    await h.run(act.add({ kind: 'equip', params }))
    await h.run(act.drop({ target: `/list/@${steps().at(-1).id}.melee.0` }, alone))
    assert.equal(steps().length, left)
    while (steps().length > 2) await h.undo()
  }
  await h.run(act.drop({ target: '/list/@base.chain.0' }, true, 'unequip'))
  assert.equal(steps().at(-1).kind, 'unequip')
})

test('several steps are one change: undo, redo, off, moved past and deleted together', async () => {
  const { h, act, now, steps } = setup()
  const add = (x) => h.run(act.add({ kind: 'set', params: { x } }))
  await add('a')
  await h.run(act.addGroup([{ kind: 'add', params: { x: 'b' } }, { kind: 'add', params: { x: 'c' } }]))
  await add('d')
  const order = () => steps().map((s) => s.params.x + (s.on ? '' : '-')).join('')
  assert.equal(order(), 'abcd')
  assert.deepEqual(changesOf(steps()).map((c) => c.length), [1, 2, 1])
  const was = now()
  const [a, b, c] = steps()
  await h.run(act.toggle(c)); assert.equal(order(), 'ab-c-d')
  await h.undo(); assert.equal(order(), 'abcd')
  await h.run(act.move(a, 1)); assert.equal(order(), 'bcad')
  await h.undo(); assert.equal(order(), 'abcd')
  await h.run(act.move(c, 1)); assert.equal(order(), 'adbc')
  await h.run(act.move(b, 1)); assert.equal(order(), 'adbc')
  await h.undo(); await h.undo(); assert.equal(now(), was)
  await h.run(act.remove(c)); assert.equal(order(), 'ad')
  await h.undo(); assert.equal(now(), was)
  await h.undo(); await h.undo(); assert.equal(order(), 'a')
  await h.redo(); assert.equal(order(), 'abc')
  assert.equal(steps()[1].id, b.id)
  // Taking one of them off the stat block doesn't delete the rest.
  await h.run(act.drop({ target: `/list/@${c.id}.claw.0` })); assert.deepEqual(steps().map((s) => s.kind), ['set', 'add', 'add', 'remove'])
})

test('Elite is one press to put on and one to take off, each undone in one', async () => {
  const { h, act, steps } = setup()
  const find = (name) => async () => ({ kind: 'template', params: { name } })
  const press = (name) => h.run(act.template(name, name === 'Elite' ? 'Weak' : 'Elite', find(name)))
  const order = () => steps().map((s) => s.params.name + (s.on ? '' : '-')).join(' ')
  for (const n of ['Elite', 'Weak']) await h.run(act.add(await find(n)())) // both, from Add a template
  assert.equal(order(), 'Elite Weak')
  const { id } = steps()[0]
  await press('Elite'); assert.equal(order(), 'Weak')
  await h.undo(); assert.equal(order(), 'Elite Weak')
  assert.equal(steps()[0].id, id)
  await h.undo(); await h.undo(); assert.equal(order(), '')
  await h.redo(); assert.equal(steps()[0].id, id)
  await h.run(act.toggle(steps()[0])); await press('Elite'); assert.equal(order(), 'Elite') // the one that was off
  await Promise.all([press('Elite'), press('Elite')]); assert.equal(order(), 'Elite') // two quick presses
})

test('Elite takes Weak off and Weak takes Elite off, as one change', async () => {
  const { h, act, steps } = setup()
  const add = (name) => h.run(act.add({ kind: 'template', params: { name } }))
  const press = (name) => h.run(act.template(name, name === 'Elite' ? 'Weak' : 'Elite', async () => ({ kind: 'template', params: { name } })))
  const order = () => steps().map((s) => s.params.name + (s.on ? '' : '-')).join(' ')
  await press('Elite'); await press('Weak'); assert.equal(order(), 'Weak')
  await h.undo(); assert.equal(order(), 'Elite')
  await h.redo(); assert.equal(order(), 'Weak')
  await press('Elite'); assert.equal(order(), 'Elite')
  await Promise.all([press('Weak'), press('Elite'), press('Weak')]); assert.equal(order(), 'Weak') // quick ones
  await press('Weak'); assert.equal(order(), '')

  // Every Elite goes, and comes back where it was. One that's off stays.
  await add('Elite'); await add('Ghoul'); await h.run(act.move(steps()[0], 1))
  for (const n of ['Elite', 'Elite', 'Elite']) await add(n)
  await h.run(act.toggle(steps()[2]))
  const was = JSON.stringify(steps())
  await press('Weak'); assert.equal(order(), 'Ghoul Elite- Weak')
  await h.undo(); assert.equal(JSON.stringify(steps()), was)
  await h.redo(); assert.equal(order(), 'Ghoul Elite- Weak')
  await h.undo()

  await h.undo(); await h.undo(); assert.equal(order(), 'Elite Ghoul Elite Elite') // the toggle, then the last Elite
})

test('what a template comes to can be worked out before it is saved, and a swap is one save', async () => {
  const { h, act, api, steps, ahead } = setup()
  const what = (all) => JSON.stringify(all.map(({ id, kind, on, params }) => ({ id, kind, on, params })))
  const template = (name) => ({ kind: 'template', params: { name } })
  let saves = 0
  const real = { ...api }
  for (const c of ['addStep', 'addGroup', 'removeStep']) { api[c] = async (...args) => { saves++; assert.equal(ahead.length, 1); const r = await real[c](...args); assert.equal(what(ahead.pop()), what(steps())); return r } }
  await h.run(act.template('Elite', 'Weak', async () => template('Elite')))
  await h.run(act.add(template('Ghoul'))) // goes under it
  await h.run(act.template('Weak', 'Elite', async () => template('Weak')))
  await h.run(act.template('Elite', 'Weak', async () => template('Elite')))
  assert.deepEqual([steps().map((s) => s.params.name), saves], [['Ghoul', 'Elite'], 4])
  await h.run(act.withTemplates(steps()[0], [], async () => [template('Vampire')]))
  assert.deepEqual([steps().map((s) => s.params.name), saves], [['Ghoul', 'Vampire', 'Elite'], 5])
  // With a change after it, the Elite goes in a second save, which the prediction is for.
  Object.assign(api, real)
  await h.run(act.add({ kind: 'set', params: { name: 'note' } }))
  await h.run(act.template('Weak', 'Elite', async () => template('Weak')))
  assert.deepEqual([ahead.length, what(ahead[0])], [1, what(steps())])
  // A printed option with its Elite, which takes that Weak off after it.
  ahead.length = 0
  await h.run(act.option({ id: 'greater', name: 'Greater', templates: [{ name: 'Elite' }] }, async () => [template('Elite')]))
  assert.deepEqual([steps().map((s) => s.params.name), ahead.length, what(ahead[0])], [['Greater', 'Elite', 'Ghoul', 'Vampire', 'note'], 1, what(steps())])
})

test('a template that another tab took off stays off', async () => {
  for (const [on, name] of [['Elite', 'Elite'], ['Weak', 'Elite']]) for (const redo of [false, true]) {
    const { h, act, api, steps, errors } = setup()
    const press = () => h.run(act.template(name, 'Weak', async () => ({ kind: 'template', params: { name } })))
    await h.run(act.add({ kind: 'set', params: { name: 'x' } }))
    await h.run(act.add({ kind: 'template', params: { name: on } }))
    if (redo) { await press(); await h.undo() }
    await api.removeStep('', steps().at(-1).id)
    await (redo ? h.redo() : press())
    assert.deepEqual([steps().map((s) => s.params.name), errors.length], [['x'], 1], `${on}, ${redo}`)
  }
})

test('a swap is all or none, wherever a call fails or only its reply is lost', async () => {
  const make = async (list) => {
    const t = setup()
    for (const s of list.split(' ')) {
      await t.h.run(t.act.add({ kind: s === 'note' ? 'set' : 'template', params: { name: s.replace('-', '') } }))
      if (s.endsWith('-')) await t.h.run(t.act.toggle(t.steps().at(-1)))
    }
    const calls = ['addStep', 'addGroup', 'removeStep', 'editStep']
    const real = Object.fromEntries(calls.map((c) => [c, t.api[c]]))
    // From now, the nth call fails: before it's saved, or after.
    t.failAt = (n, saved) => {
      let k = 0
      for (const c of calls) t.api[c] = async (...args) => {
        if (++k !== n) return real[c](...args)
        if (saved) await real[c](...args)
        throw new Error('offline')
      }
      return () => k
    }
    t.press = () => t.h.run(t.act.template('Elite', 'Weak', async () => ({ kind: 'template', params: { name: 'Elite' } })))
    t.now = () => JSON.stringify(t.steps())
    return t
  }
  for (const list of ['Weak', 'Ghoul Weak Weak Ghoul', 'Weak Weak Weak', 'Elite- Weak Weak', 'Weak note']) {
    const calls = list.split(' ').filter((n) => n === 'Weak').length + (list === 'Weak' ? 0 : 1) // one Weak, as the last change, is swapped in one save
    for (let n = 1; n <= calls; n++) for (const saved of [false, true]) {
      const what = `${list}, call ${n}, ${saved ? 'saved' : 'not saved'}`
      const t = await make(list)
      const was = t.now()
      t.failAt(n, saved)
      await t.press()
      assert.equal(t.errors.length, 1, what)
      assert.equal(t.now(), was, what)
      t.failAt(0)
      await t.press()
      const swapped = t.now()
      assert.ok(!/"Weak"/.test(swapped), what)
      // An undo that fails can be tried again. If it's lost only the last reply, it's done already.
      t.failAt(n, saved)
      await t.h.undo()
      t.failAt(0)
      if (t.now() !== was) await t.h.undo()
      assert.equal(t.now(), was, what)
      if (t.h.canRedo()) { await t.h.redo(); assert.equal(t.now(), swapped, what) }
    }
  }
})

test('a change that says what it is doing says it while it runs, and again on a redo', async () => {
  const said = []
  const h = createHistory({ onCreature: () => {}, onError: () => {}, onChange: () => said.push(h.doing()) })
  const c = { steps: [] }
  await h.run({ says: 'Borrowing…', do: async () => c, undo: async () => c })
  await h.undo()
  await h.redo()
  await h.run({ says: 'Failing…', do: async () => { throw new Error('no') }, undo: async () => c })
  assert.deepEqual(said, ['Borrowing…', undefined, undefined, 'Borrowing…', undefined, 'Failing…', undefined])
})

test('steps made when their turn comes are one change, made once, or no change at all', async () => {
  const { h, act, now, errors, steps } = setup()
  let asked = 0
  const step = (x) => ({ kind: 'set', params: { x } })
  await h.run(act.made(async () => { asked++; return [step('a'), step('b')] }))
  const was = now()
  assert.deepEqual(changesOf(steps()).map((c) => c.length), [2])
  await h.undo(); assert.equal(now(), '')
  await h.redo(); assert.equal(now(), was)
  assert.equal(asked, 1)
  await h.run(act.made(async () => [step('c')]))
  await h.undo(); assert.equal(now(), was)
  assert.ok(h.canRedo())
  await h.run(act.made(async () => [])) // nothing to change leaves no trace
  assert.deepEqual([now(), h.canRedo()], [was, true])
  await h.run(act.made(async () => { throw new Error('no answer') }))
  assert.deepEqual([now(), errors], [was, ['no answer']])
})

test("naming a weapon's runes is told by the new name, whatever comes with it", () => {
  const name = { params: { target: '/stat_block/gear/@a/name' } }
  const link = { params: { section: '/stat_block/gear/@a/links' } }
  assert.deepEqual(partsIn([name, link]), [name])
  assert.deepEqual(partsIn([link]), [link])
})

test("a part of a Strike comes off alone, whatever the Strike came with", async () => {
  const { h, act, steps } = setup()
  const list = '/stat_block/offense/offensive_actions'
  await h.run(act.add({ id: 'a', kind: 'add', params: { section: list, item: {} } }))
  await h.run(act.drop({ target: `${list}/@a.melee.0/attack/traits/@a.agile.0` }))
  assert.deepEqual(steps().map((s) => s.kind), ['add', 'remove'])
  await h.run(act.add({ id: 'b', kind: 'add', params: { section: `${list}/@a.melee.0/attack/traits`, item: {} } }))
  await h.run(act.drop({ target: `${list}/@a.melee.0/attack/traits/@b.magical.0` }))
  assert.equal(steps().length, 2)
})

test('a type changed several times in a row is one step, which goes when it is back', async () => {
  const { h, act, steps } = setup()
  const to = (was, now) => h.run(act.change({ target: 't', name: 'claw damage', was, now, value: now }))
  await to('slashing', 'fire')
  await to('fire', 'cold')
  assert.deepEqual(steps().map((s) => [s.params.was, s.params.now, s.params.value]), [['slashing', 'cold', 'cold']])
  await h.undo()
  assert.equal(steps()[0].params.value, 'fire')
  await to('fire', 'slashing')
  assert.equal(steps().length, 0)
})

test('a Strike written again and the changes that follow it are one undo, all or none', async () => {
  const { h, act, api, steps, errors } = setup()
  const item = (name) => ({ name, attack: { damage: [] } })
  await h.run(act.add({ id: 'a', kind: 'add', params: { section: 's', item: item('Melee') } }))
  await h.run(act.add({ id: 'b', kind: 'set', params: { target: '/@a.melee.0/attack/damage/@a.fire.0/persistent', value: true } }))
  await h.run(act.add({ id: 'c', kind: 'set', params: { target: '/@a.melee.0/attack/weapon', value: 'x' } }))
  const was = structuredClone(steps())
  const cold = () => act.rewrite(steps()[0], (p) => ({ ...p, item: item('Ranged') }))
  await h.run(cold())
  assert.deepEqual([steps()[0].params.item, steps()[1].params.target, steps()[2].params], [item('Ranged'), '/@a.ranged.0/attack/damage/@a.fire.0/persistent', { ...was[2].params, target: '/@a.ranged.0/attack/weapon' }])
  await h.undo(); assert.deepEqual(steps(), was)
  await h.redo(); assert.match(steps()[1].params.target, /a\.ranged\.0/)
  await h.undo()
  const edit = api.editStep
  api.editStep = async (x, id, more) => { if (id === 'b') throw new Error('offline'); return edit(x, id, more) }
  await h.run(cold())
  assert.deepEqual([steps(), errors], [was, ['offline']])
})

test('a printed option goes first with its template, which can come off and go back alone', async () => {
  const { h, act, api, steps, errors } = setup()
  const T = (name) => ({ kind: 'template', params: { name } })
  const jacks = { id: 'greater', name: 'Greater', templates: [{ name: 'Elite' }] }
  const find = async () => [T('Elite')]
  const order = () => steps().map((s) => s.params.name + (s.on ? '' : '-') + (s.group ? '*' : '')).join(' ')
  const elite = () => h.run(act.template('Elite', 'Weak', async () => T('Elite')))
  await h.run(act.add(T('Weak'))); await h.run(act.add(T('Ghoul'))); await h.run(act.move(steps()[0], 1)); assert.equal(order(), 'Weak Ghoul')
  await h.run(act.option(jacks, find)); assert.equal(order(), 'Greater* Elite* Ghoul') // Weak goes, as when Elite is pressed
  await h.undo(); assert.equal(order(), 'Weak Ghoul')
  await h.redo(); assert.equal(order(), 'Greater* Elite* Ghoul')
  const { id } = steps()[0]
  const both = JSON.stringify(steps())

  await elite(); assert.equal(order(), 'Greater Ghoul'); assert.equal(steps()[0].id, id)
  await h.undo(); assert.equal(JSON.stringify(steps()), both)
  await h.redo(); assert.equal(order(), 'Greater Ghoul')
  await h.run(act.withTemplates(steps()[0], jacks.templates, find)); assert.equal(order(), 'Greater* Elite* Ghoul'); assert.equal(steps()[0].id, id)
  const ids = steps().map((s) => s.id)
  await h.undo(); assert.equal(order(), 'Greater Ghoul')
  await h.redo(); assert.deepEqual(steps().map((s) => s.id), ids)
  await h.run(act.template('Weak', 'Elite', async () => T('Weak'))); assert.equal(order(), 'Greater Ghoul Weak')
  for (const by of [0, -1]) { // Weak last, then right after the option
    if (by) await h.run(act.move(steps()[2], by))
    const weak = JSON.stringify(steps())
    await h.run(act.withTemplates(steps()[0], jacks.templates, find)); assert.equal(order(), 'Greater* Elite* Ghoul')
    await h.undo(); assert.equal(JSON.stringify(steps()), weak)
    await h.redo(); assert.equal(order(), 'Greater* Elite* Ghoul')
    await h.undo()
  }
  await h.run(act.withTemplates(steps()[0], jacks.templates, find)); assert.equal(order(), 'Greater* Elite* Ghoul')

  // Off as a whole, Elite can still be put on alone.
  await h.run(act.toggle(steps()[0])); await elite(); assert.equal(order(), 'Greater-* Elite-* Ghoul Elite')
  // On again, the option doesn't bring a second Elite, whether it's pressed or ticked.
  for (const on of [() => act.option(jacks, find), () => act.toggle(steps()[0])]) {
    const off = JSON.stringify(steps())
    await h.run(on()); assert.equal(order(), 'Greater Ghoul Elite')
    await h.undo(); assert.equal(JSON.stringify(steps()), off)
  }
  await h.undo(); await h.undo()
  // Another option goes before it, and one template isn't added twice.
  await h.run(act.option({ id: 'tails', name: 'Tails', templates: jacks.templates }, find)); assert.equal(order(), 'Tails Greater* Elite* Ghoul')
  await h.run(act.move(steps()[3], -1)); assert.equal(order(), 'Tails Greater* Elite* Ghoul') // nothing goes under an option
  await h.run(act.option({ id: 'tails' }, find)); assert.equal(order(), 'Greater* Elite* Ghoul')

  // The call fails, saved or not, or is refused: nothing is lost.
  const was = JSON.stringify(steps())
  const { addGroup } = api
  for (const [saved, status] of [[false], [true], [false, 409]]) {
    api.addGroup = async (...args) => { api.addGroup = addGroup; if (saved) await addGroup(...args); throw Object.assign(new Error('no'), { status }) }
    await elite(); assert.equal(JSON.stringify(steps()), was, `${saved} ${status}`)
  }
  assert.equal(errors.length, 3)
  await h.run(act.option(jacks, find)); assert.equal(order(), 'Ghoul')
  // A template that's there but off doesn't count as on.
  await h.run(act.add(T('Elite'))); await h.run(act.toggle(steps()[1]))
  await h.run(act.option(jacks, find)); assert.equal(order(), 'Greater* Elite* Ghoul Elite-')
})

test('an option is ticked and pressed against what is saved by then', async () => {
  const T = (name) => ({ kind: 'template', params: { name } })
  const jacks = { id: 'greater', name: 'Greater', templates: [{ name: 'Elite' }] }
  const find = async () => [T('Elite')]
  const order = (steps) => steps().map((s) => s.params.name + (s.on ? '' : '-') + (s.group ? '*' : '')).join(' ')

  // Ticked while Elite is still saving.
  let { h, act, api, steps, errors } = setup()
  await h.run(act.option(jacks, find)); await h.run(act.toggle(steps()[0])); assert.equal(order(steps), 'Greater-* Elite-*')
  await Promise.all([h.run(act.template('Elite', 'Weak', async () => T('Elite'))), h.run(act.toggle(steps()[0]))])
  assert.equal(order(steps), 'Greater Elite')
  await h.undo(); assert.equal(order(steps), 'Greater-* Elite-* Elite')
  await h.redo(); assert.equal(order(steps), 'Greater Elite')

  // Pressed or ticked, then ticked again before that's saved: it keeps its own Elite.
  for (const first of [(t) => t.act.option(jacks, find), (t) => t.act.toggle(t.steps()[0])]) {
    const t = setup()
    await t.h.run(t.act.option(jacks, find)); await t.h.run(t.act.toggle(t.steps()[0]))
    await Promise.all([t.h.run(first(t)), t.h.run(t.act.toggle(t.steps()[0]))])
    assert.equal(order(t.steps), 'Greater* Elite*')
  }

  // Weak went on while the option was off: it goes when the option is back, pressed or ticked, wherever a call fails.
  for (const on of [(t) => t.act.option(jacks, find), (t) => t.act.toggle(t.steps()[0])]) {
    const t = setup()
    await t.h.run(t.act.option(jacks, find)); await t.h.run(t.act.toggle(t.steps()[0]))
    await t.h.run(t.act.add(T('Ghoul'))); await t.h.run(t.act.template('Weak', 'Elite', async () => T('Weak')))
    const was = JSON.stringify(t.steps())
    assert.equal(order(t.steps), 'Greater-* Elite-* Ghoul Weak')
    for (const c of ['editStep', 'removeStep']) for (const saved of [false, true]) {
      const real = t.api[c]
      t.api[c] = async (...args) => { t.api[c] = real; if (saved) await real(...args); throw new Error('offline') }
      await t.h.run(on(t)); assert.equal(JSON.stringify(t.steps()), was, `${c} ${saved}`)
    }
    assert.equal(t.errors.length, 4)
    await t.h.run(on(t)); assert.equal(order(t.steps), 'Greater* Elite* Ghoul')
    await t.h.undo(); assert.equal(JSON.stringify(t.steps()), was)
    await t.h.redo(); assert.equal(order(t.steps), 'Greater* Elite* Ghoul')
    // Off again, and with an Elite of the GM's own beside a Weak: both stay, as the option brings neither.
    await t.h.run(t.act.toggle(t.steps()[0])); await t.h.run(t.act.add(T('Elite'))); await t.h.run(t.act.add(T('Weak')))
    await t.h.run(t.act.toggle(t.steps()[0])); assert.equal(order(t.steps), 'Greater Ghoul Elite Weak')
  }

  // The same when the Elite came with a choice made in it, which the button isn't told of.
  for (const on of [(t) => t.act.option({ ...jacks, templates: [] }, async () => []), (t) => t.act.toggle(t.steps()[0])]) {
    const t = setup()
    await t.h.run(t.act.option(jacks, find)); await t.h.run(t.act.toggle(t.steps()[0])); await t.h.run(t.act.add(T('Weak')))
    const was = JSON.stringify(t.steps())
    await t.h.run(on(t)); assert.equal(order(t.steps), 'Greater* Elite*')
    await t.h.undo(); assert.equal(JSON.stringify(t.steps()), was)
  }

  // Its Elite taken off first, or the GM has an Elite of their own beside Weak: it brings none, so Weak stays.
  for (const own of [false, true]) for (const on of [(t) => t.act.option(jacks, find), (t) => t.act.toggle(t.steps()[0])]) {
    const t = setup()
    await t.h.run(t.act.option(jacks, find))
    if (!own) await t.h.run(t.act.template('Elite', 'Weak', async () => T('Elite')))
    await t.h.run(t.act.toggle(t.steps()[0]))
    if (own) await t.h.run(t.act.add(T('Elite')))
    await t.h.run(t.act.add(T('Weak')))
    const was = JSON.stringify(t.steps())
    await t.h.run(on(t)); assert.equal(order(t.steps), own ? 'Greater Elite Weak' : 'Greater Weak')
    await t.h.undo(); assert.equal(JSON.stringify(t.steps()), was)
  }

  // Weak is taken off but the reply is lost: it goes back to its place.
  ;({ h, act, api, steps, errors } = setup())
  await h.run(act.add(T('Ghoul'))); await h.run(act.add(T('Weak')))
  const { removeStep } = api
  api.removeStep = async (...args) => { api.removeStep = removeStep; await removeStep(...args); throw new Error('offline') }
  await h.run(act.option(jacks, find)); assert.equal(order(steps), 'Ghoul Weak')

  // The templates can't be looked up: nothing is written.
  await h.run(act.option({ ...jacks, templates: [] }, async () => []))
  let calls = 0
  for (const c of ['addStep', 'addGroup', 'editStep', 'removeStep']) { const real = api[c]; api[c] = (...args) => { calls++; return real(...args) } }
  await h.run(act.withTemplates(steps()[0], jacks.templates, async () => { throw new Error('offline') }))
  assert.deepEqual([calls, errors.length, order(steps)], [0, 2, 'Greater Ghoul Weak'])
})

test("a printed option's templates follow what is picked in it", async () => {
  const T = (name) => ({ kind: 'template', params: { name } })
  const find = async (names) => names.map(T)
  const bring = (id, ...names) => ({ id, templates: names.map((name) => ({ name })) })
  const asks = asksOf({ changes: [{ effects: [{ operation: 'select', selection: { id: 'worm', max: 3, options: [{ id: 'azure' }, bring('crimson', 'Elite'), bring('red', 'Elite'), bring('frail', 'Weak')] } }] }] })
  const made = async (...picks) => {
    const t = setup()
    await t.h.run(t.act.add(T('Ghoul')))
    await t.h.run(t.act.option({ id: 'brood', name: 'Brood' }, async () => []))
    const pick = (...to) => t.h.run(t.act.picks(t.steps()[0], (p) => ({ ...p, picks: { worm: to } }), asks, find))
    await t.h.run(t.act.edit(t.steps()[0], (p) => ({ ...p, picks: { worm: [] } })))
    if (picks.length) await pick(...picks)
    return { ...t, pick, order: () => t.steps().map((s) => (s.params.picks ? `Brood(${s.params.picks.worm})` : s.params.name) + (s.on ? '' : '-') + (s.group ? '*' : '')).join(' ') }
  }

  let t = await made('azure')
  const { id } = t.steps()[0]
  const steps = [[['crimson'], 'Brood(crimson)* Elite* Ghoul'], [['red'], 'Brood(red)* Elite* Ghoul'], [['azure'], 'Brood(azure) Ghoul'], [['crimson'], 'Brood(crimson)* Elite* Ghoul'], [[], 'Brood() Ghoul']]
  for (const [to, want] of steps) {
    const all = () => JSON.stringify(t.steps().map((s) => ({ ...s, group: Boolean(s.group) }))) // each save makes a new one
    const was = all()
    await t.pick(...to); assert.equal(t.order(), want); assert.equal(t.steps()[0].id, id)
    const now = all()
    await t.h.undo(); assert.equal(all(), was, want)
    await t.h.redo(); assert.equal(all(), now, want)
  }

  // Another choice doesn't bring back an Elite that the GM took off, and one still needed stays.
  t = await made('crimson')
  await t.h.run(t.act.template('Elite', 'Weak')); assert.equal(t.order(), 'Brood(crimson) Ghoul')
  await t.pick('crimson', 'azure'); assert.equal(t.order(), 'Brood(crimson,azure) Ghoul')
  await t.pick('crimson', 'azure', 'red'); assert.equal(t.order(), 'Brood(crimson,azure,red)* Elite* Ghoul')
  await t.pick('azure', 'red'); assert.equal(t.order(), 'Brood(azure,red)* Elite* Ghoul')

  // The GM's own Elite isn't added twice, and stays.
  t = await made('azure')
  await t.h.run(t.act.add(T('Elite')))
  await t.pick('crimson'); assert.equal(t.order(), 'Brood(crimson) Ghoul Elite')
  await t.pick('azure'); assert.equal(t.order(), 'Brood(azure) Ghoul Elite')

  // Weak goes when Elite comes, whether it's the GM's own or came with the last pick.
  t = await made('azure')
  await t.h.run(t.act.add(T('Weak')))
  await t.pick('crimson'); assert.equal(t.order(), 'Brood(crimson)* Elite* Ghoul')
  await t.h.undo(); assert.equal(t.order(), 'Brood(azure) Ghoul Weak')
  t = await made('frail')
  await t.pick('crimson'); assert.equal(t.order(), 'Brood(crimson)* Elite* Ghoul')
  await t.h.undo(); assert.equal(t.order(), 'Brood(frail)* Weak* Ghoul')

  // Off, it stays off as a whole, with one Elite.
  await t.h.run(t.act.toggle(t.steps()[0]))
  await t.pick('crimson'); assert.equal(t.order(), 'Brood(crimson)-* Elite-* Ghoul')
  await t.pick('red'); assert.equal(t.order(), 'Brood(red)-* Elite-* Ghoul')

  // The GM's Weak stays then, as Elite comes in off.
  await t.pick('azure'); await t.h.run(t.act.add(T('Weak')))
  await t.pick('crimson'); assert.equal(t.order(), 'Brood(crimson)-* Elite-* Ghoul Weak')
  await t.h.undo(); await t.h.undo(); await t.pick('crimson')

  // Quick picks each build on the last.
  await t.h.run(t.act.toggle(t.steps()[0]))
  await Promise.all([t.pick('azure'), t.pick('crimson'), t.pick('azure')]); assert.equal(t.order(), 'Brood(azure) Ghoul')

  // Two choices that need both keep both.
  await t.pick('frail'); await t.pick('frail', 'crimson'); assert.equal(t.order(), 'Brood(frail,crimson)* Weak* Elite* Ghoul')
  await t.h.run(t.act.template('Elite', 'Weak')); assert.equal(t.order(), 'Brood(frail,crimson)* Weak* Ghoul')
  await t.h.run(t.act.withTemplates(t.steps()[0], [{ name: 'Elite' }], () => find(['Elite']))); assert.equal(t.order(), 'Brood(frail,crimson)* Weak* Elite* Ghoul')
  await t.pick('azure')

  // The template can't be looked up: the pick isn't saved without it.
  await t.h.run(t.act.picks(t.steps()[0], (p) => ({ ...p, picks: { worm: ['crimson'] } }), asks, async () => { throw new Error('offline') }))
  assert.deepEqual([t.order(), t.errors], ['Brood(azure) Ghoul', ['offline']])

  // The change is deleted while the pick waits: it says so.
  await t.pick('crimson')
  const [step] = t.steps()
  await t.h.run(t.act.remove(step)); await t.h.run(t.act.picks(step, (p) => ({ ...p, picks: { worm: ['red'] } }), asks, find))
  assert.deepEqual([t.order(), t.errors.at(-1)], ['Ghoul', 'that change is gone'])
})

test("a template goes just under an Elite or Weak, and undoes and redoes there", async () => {
  const { h, act, steps } = setup()
  const t = (name, more) => ({ kind: 'template', params: { name }, ...more })
  const names = () => steps().map((s) => s.params.name).join(' ')
  await h.run(act.add(t('Elite')))
  await h.run(act.add(t('Skeleton')))
  assert.equal(names(), 'Skeleton Elite')
  const { id } = steps()[0]
  await h.undo()
  assert.equal(names(), 'Elite')
  await h.redo()
  assert.equal(names(), 'Skeleton Elite')
  assert.equal(steps()[0].id, id)
  await h.run(act.add(t('Weak'))) // itself at the end
  assert.equal(names(), 'Skeleton Elite Weak')
  await h.run(act.add({ kind: 'training', params: { name: 'x' } })) // only templates move
  assert.equal(names(), 'Skeleton Elite Weak x')
  const off = setup() // with Elite off, then on again, it's as if Elite had been on all along
  await off.h.run(off.act.add(t('Elite'))); await off.h.run(off.act.toggle(off.steps()[0])); await off.h.run(off.act.add(t('Skeleton'))); await off.h.run(off.act.toggle(off.steps()[1]))
  assert.deepEqual(off.steps().map((s) => [s.params.name, s.on]), [['Skeleton', true], ['Elite', true]])
  assert.equal(placeFor([t('Elite', { on: false }), t('Weak', { on: true })], t('Air')), 0)
  assert.equal(placeFor([t('Elite', { on: true, group: 'g' })], t('Air')), undefined) // it came with a printed option
  assert.equal(placeFor([t('Elite', { on: true, group: 'g' }), t('Air', { on: true }), t('Weak', { on: true })], t('Fire')), 2)
})

test('after a lost reply the creature is read again later, until that works or the editor closes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0
  let answer
  const h = createHistory({ onCreature: () => {}, onError: () => {}, recheck: async () => { reads++; if (answer) throw answer } })
  const save = (e) => h.run({ do: async () => { throw e }, undo: async () => {} })
  const lost = new Error('offline')
  const after = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 9; i++) await null; return reads }
  const close = h.open()
  await save(Object.assign(new Error('no'), { status: 400 }))
  assert.equal(await after(60000), 0) // the server said no: nothing can land
  await save(lost)
  assert.equal(await after(14000), 0)
  answer = lost
  assert.equal(await after(1000), 1)
  answer = undefined
  assert.equal(await after(15000), 2) // that read failed too
  assert.equal(await after(60000), 2)
  await save(lost)
  answer = Object.assign(new Error('gone'), { status: 404 })
  assert.equal(await after(15000), 3)
  assert.equal(await after(60000), 3)
  await save(lost)
  close()
  assert.equal(await after(60000), 3)
})

test('a switch to the other edition is one write, and undo sends all of it back', async () => {
  const old = { game_id: 'white', version: '1.3' }
  let now = { name: 'Mine', base: old, steps: [{ id: 'a', params: { game_id: 'old elite' } }, { id: 'b', params: {} }] }
  const sent = []
  const api = {
    switchEdition: async (_, { base, name = now.name, params }) => {
      sent.push({ base, name, params })
      return (now = { name, base, steps: now.steps.map((s) => (params[s.id] ? { ...s, params: params[s.id] } : s)) })
    },
  }
  const was = structuredClone(now)
  const h = createHistory({ onCreature: () => {}, onError: (e) => { throw e } })
  await h.run(actions(api, 'x', () => now, () => {}).switchEdition({ base: { game_id: 'rime', version: '1.4' }, params: { a: { game_id: 'new elite' } }, name: undefined }))
  assert.equal(now.steps[0].params.game_id, 'new elite')
  const after = structuredClone(now)
  await h.undo()
  assert.deepEqual(now, was)
  await h.redo()
  assert.deepEqual(now, after)
  assert.equal(sent.length, 3)
})
