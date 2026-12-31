import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carried, moved, nameOn, withParams } from './edition.js'

const t = (id, name, game_id, more) => ({ id, kind: 'template', on: true, params: { game_id, version: '1.4', name, selections: [{ id: 'x' }] }, ...more })
const has = { 'Elite legacy': 'e1', 'Elite remastered': 'e2', 'Weak legacy': 'w1', 'Vampire legacy': 'v1', 'Vampire remastered': 'v2' }
const find = async (name, edition) => (has[`${name} ${edition}`] ? { name, game_id: has[`${name} ${edition}`], current_schema_version: '1.5' } : undefined)

test('Elite moves to the new edition, and every other template stays', async () => {
  const steps = [t('a', 'Elite', 'e1'), t('b', 'Vampire', 'v1'), t('c', 'Weak', 'w1', { on: false }), { id: 'd', kind: 'set', on: true, params: {} }]
  const { params, stays } = await moved(steps, 'legacy', find)
  assert.deepEqual(params, { a: { game_id: 'e2', version: '1.5', name: 'Elite', selections: [{ id: 'x' }] } }) // there is no other Weak
  assert.deepEqual(stays, ['Vampire'])
  assert.equal(withParams(steps, params)[0].params.game_id, 'e2')
  assert.deepEqual(await moved([t('a', 'Elite', 'e2'), t('b', 'Vampire', 'v2')], 'legacy', find), { params: {}, stays: [] }) // the new edition's already
})

test('what carries over, and what does not', () => {
  const s = (id, group) => ({ id, group, kind: 'set', on: true, params: {} })
  const steps = [s('fits'), s('waits'), s('fails'), s('was waiting'), s('off'), s('two', 'g'), s('parts', 'g')]
  const ok = { after: {} }
  const no = { error: { rule: true } }
  const now = [ok, ok, ok, { waiting: 'x' }, { skipped: true }, ok, ok]
  const names = (cs) => cs.map((c) => c.map((x) => x.id).join('+'))
  const { all, lost } = carried(steps, now, [ok, { waiting: 'x' }, no, ok, { skipped: true }, ok, { waiting: 'x' }])
  assert.deepEqual(names(all), ['fits', 'waits', 'fails', 'two+parts'])
  assert.deepEqual(names(lost), ['waits', 'fails', 'two+parts'])
  assert.deepEqual(names(carried(steps, now, now.with(0, { error: { status: 404 } })).lost), ['fits'])
  assert.throws(() => carried(steps, now, now.with(0, { error: new Error('offline') })), /offline/)
})

test('a pick with nothing to take away there does not carry over', () => {
  const step = { id: 'o', kind: 'option', on: true, params: { option: 'o', picks: { p: ['a'] } } }
  const row = (missing) => ({ after: {}, patches: { missing_removals: missing, selections: [{ id: 'p', selection: { id: 'p', min: 0, max: 1, options: [{ id: 'a' }] } }] } })
  const gone = [{ selection_id: 'p', option_index: 0, target: 'stat_block.x', name: 'Rend' }]
  assert.equal(carried([step], [row([])], [row(gone)]).lost.length, 1)
  assert.equal(carried([step], [row(gone)], [row(gone)]).lost.length, 0) // no worse than now
})

test('the name follows only if the GM never chose one', () => {
  assert.equal(nameOn('Altered White Dragon', 'White Dragon', 'Rime Dragon'), 'Altered Rime Dragon')
  assert.equal(nameOn('White Dragon', 'White Dragon', 'Rime Dragon'), 'Rime Dragon')
  assert.equal(nameOn('Altered Lich', 'Lich', 'Lich'), undefined) // nothing to change
  assert.equal(nameOn('Frostbite', 'White Dragon', 'Rime Dragon'), undefined)
})
