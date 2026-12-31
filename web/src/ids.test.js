import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pfsrd2 } from './api/pfsrd2.js'
import { borrowStep } from './borrow.js'
import { tag } from './engine.js'
import { gearStep, takeOff } from './gear.js'
import { idOf, refOf, sameEntry } from './ids.js'
import { traitItem } from './items.js'
import { replay } from './replay.js'
import { NEW_STRIKE, strikeStep, weaponStep } from './strikes.js'

const row = { entry_id: 'e', game_id: 'g', version: '1.0', name: 'Chain Mail', item: { 'game-obj': 'Armor' }, edition: 'remastered' }
const { entry_id, ...before } = row // as rows were before entry ids
const kept = { entry_id: 'e', game_id: 'g', version: '1.0', name: 'Chain Mail' }

test('every step that names a published entry keeps both its ids', () => {
  const old = { entry: { lab_id: 'x', name: 'leather armor' }, row: { ...row, entry_id: 'e2', name: 'Leather Armor' }, slot: 'armor' }
  const other = { ...old, entry: { lab_id: 'y', name: 'chain shirt' } }
  const has = (params, want = kept) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, params[k]])), want)
  const gear = gearStep(row, old, [old, other]).params
  has(gear)
  has(gear.replaced, { ...kept, entry_id: 'e2', name: 'Leather Armor' })
  assert.equal(gear.worn.y.entry_id, 'e2')
  has(takeOff({ ...old, row }), { ...kept, name: 'leather armor' })
  has(weaponStep(row).params)
  has(borrowStep(tag({ stat_block: {} }, 'base'), row, { what: 'sense', path: '/stat_block/senses/special_senses', name: 'scent', item: { name: 'scent' } }).params.from)
  has(strikeStep('/x', { ...NEW_STRIKE, name: 'fist', bonus: '1', damage: '1' }, row).params.from)
  assert.equal(traitItem({ name: 'Fire', entry_id: 'e', game_id: 'g', aonid: 1 }, 'remastered')['entry-id'], 'e')
  assert.ok(!('entry-id' in traitItem({ name: 'Fire', game_id: 'g', aonid: 1 }, 'remastered')))
  assert.ok(!('entry_id' in weaponStep(before).params))
})

test('an entry is looked up by its entry id first, then its game_id', async () => {
  assert.deepEqual([idOf(row), idOf(before)], ['e', 'g'])
  const asked = []
  const entry = async (ref) => { asked.push(idOf(ref)); return {} }
  const steps = [row, before].map((r, i) => ({ id: `s${i}`, v: 1, on: true, kind: 'equip', params: { ...refOf(r), replaced: refOf(r), worn: { y: refOf(r) } } }))
  await replay({ 'game-id': 'b', schema_version: '1.4', stat_block: {} }, steps, null, new Map(), entry)
  assert.deepEqual(asked, ['e', 'e', 'e', 'g', 'g', 'g'])
})

test('two refs are the same entry by entry id, or by game_id when one has none', () => {
  assert.ok(sameEntry(row, { entry_id: 'e', game_id: 'moved' }))
  assert.ok(!sameEntry(row, { entry_id: 'other', game_id: 'g' }))
  assert.ok(sameEntry(row, before))
  assert.ok(!sameEntry(before, { game_id: 'other' }))
})

// The rules API with these paths, which answers 404 to any other. It returns what was asked.
function rules(t, paths) {
  const asked = []
  t.mock.method(globalThis, 'fetch', async (url, { body } = {}) => {
    const path = decodeURIComponent(String(url)).replace('/api/pfsrd2', '')
    asked.push(body ? [path, JSON.parse(body)] : path)
    const found = Object.keys(paths).find((p) => path.startsWith(p))
    return new Response(JSON.stringify(found ? paths[found] : { error: 'no' }), { status: found ? 200 : 404 })
  })
  return asked
}

test('an entry not found by its entry id is looked up by its game_id', async (t) => {
  const asked = rules(t, { '/entries/g1/': { name: 'Found' } })
  assert.equal((await pfsrd2.entry({ entry_id: 'e1', game_id: 'g1', version: '1.4' })).name, 'Found')
  assert.deepEqual(asked, ['/entries/e1/full?version=1.4', '/entries/g1/full?version=1.4'])
  assert.equal((await pfsrd2.item({ entry_id: 'e1', game_id: 'g1', version: '1.4' })).name, 'Found')
  await assert.rejects(pfsrd2.item({ entry_id: 'e1', game_id: 'g9', version: '1.4' }), { status: 404 }) // not kept as e1's
  asked.length = 2
  await assert.rejects(pfsrd2.entry({ game_id: 'g9', version: '1.4' }), { status: 404 })
  assert.equal(asked.length, 3)
})

test('a template is looked up in the list as last read, which opening the picker reads afresh', async (t) => {
  const elite = { entry_id: 'e5', name: 'Elite', edition: 'remastered', type: 'monster_templates' }
  const paths = {}
  const asked = rules(t, paths)
  await assert.rejects(pfsrd2.template('Elite', 'remastered'), { status: 404 }) // a failed read isn't kept
  paths['/search'] = { results: [elite, { ...elite, entry_id: 'e6', edition: 'legacy' }] }
  asked.length = 0
  for (let i = 0; i < 2; i++) assert.equal((await pfsrd2.template('Elite', 'remastered')).entry_id, 'e5')
  assert.equal(asked.length, 1)
  delete paths['/search']
  await assert.rejects(pfsrd2.templates('remastered'), { status: 404 })
  assert.equal((await pfsrd2.template('Elite', 'remastered')).entry_id, 'e5') // still there
  asked.length = 1
  paths['/search'] = { results: [elite, { ...elite, name: 'New' }] }
  assert.equal((await pfsrd2.templates('remastered')).length, 2)
  assert.equal((await pfsrd2.template('New', 'remastered')).name, 'New')
  assert.equal(asked.length, 2)
})

test('rows keep both ids, and a template is applied by both', async (t) => {
  const found = { entry_id: 'e2', game_id: 'g2', name: 'Chain Mail', current_schema_version: '1.0', aonid: 1 }
  const item = { name: 'Chain Mail', stat_block: { offense: { weapon_modes: [{}] } } }
  const asked = rules(t, { '/search': { results: [found] }, '/entries/by-aonid/': { entry: found }, '/entries/e2/': item })
  const rows = [
    ...await pfsrd2.weapons('chain', 'remastered'), ...(await pfsrd2.gear('chain', 'remastered')).gear, ...await pfsrd2.creatures('chain', 'remastered'),
    ...await pfsrd2.traits('chain', 'remastered'), ...await pfsrd2.spells('chain', 'remastered'), await pfsrd2.linked({ 'game-obj': 'Armor', aonid: 1 }),
  ]
  assert.ok(rows.length >= 6)
  for (const r of rows) assert.deepEqual([r.entry_id, r.game_id], ['e2', 'g2'])
  await assert.rejects(pfsrd2.applyTemplate({}, { params: { entry_id: 'e', game_id: 'g', version: '1.0' } }))
  assert.deepEqual([asked.at(-1)[1].template_entry_id, asked.at(-1)[1].template_game_id], ['e', 'g'])
})

test('the other edition of a creature that names none is found through the search, with its version as text', async (t) => {
  const there = { entry_id: 'w2', game_id: 'v2', name: 'New', current_schema_version: '1.0' }
  const asked = rules(t, { '/search': { results: [{ entry_id: 'e1', alternates: [there] }] }, '/entries/w2/full?version=1.0': { name: 'New', schema_version: 1.0 }, '/entries/w2': { entry: there } })
  const got = await pfsrd2.otherEdition({ name: 'Old', edition: 'legacy', 'entry-id': 'e1', alternate_link: null })
  assert.deepEqual([got.entry_id, got.version, got.item.name], ['w2', '1.0', 'New'])
  assert.equal(await pfsrd2.otherEdition({ name: 'Old', edition: 'legacy', 'entry-id': 'e9' }), null)
  assert.ok(asked.length)
})

test('a search finds either name, and gives the edition asked for if there is one', async (t) => {
  const missile = { entry_id: 'mm', name: 'Magic Missile', type: 'spells', edition: 'legacy', aonid: 180, level: 1, current_schema_version: '1.0', attrs: { spell_type: 'spell' } }
  const barrage = { entry_id: 'fb', name: 'Force Barrage', type: 'spells', edition: 'remastered', aonid: 1536, level: 1, current_schema_version: '1.0', attrs: { spell_type: 'spell' } }
  const only = { ...missile, entry_id: 'ma', name: 'Magic Mailbox' }
  const pair = (r, { entry_id, name, edition }) => ({ ...r, alternates: [{ entry_id, name, edition }] })
  const entry = { spell: { spell_access: [{ access_type: 'tradition', name: 'arcane' }] } }
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams: p } = new URL(url, 'http://x')
    const rows = [pair(missile, barrage), pair(barrage, missile), only].filter((r) => r.edition === p.get('edition') && r.name.toLowerCase().includes(p.get('q')))
    return new Response(JSON.stringify(pathname.endsWith('/search') ? { results: rows.length ? rows : null } : pathname.endsWith('/full') ? entry : { entry: barrage }), { status: 200 })
  })
  const got = async (q, edition) => (await pfsrd2.spells(q, edition)).map((r) => [r.name, r.also, r.edition, r.aonid, r.version, r.traditions[0]])
  assert.deepEqual(await got('magic m', 'remastered'), [['Force Barrage', 'Magic Missile', 'remastered', 1536, '1.0', 'arcane'], ['Magic Mailbox', undefined, 'legacy', 180, '1.0', 'arcane']])
  assert.deepEqual(await got('magic missile', 'legacy'), [['Magic Missile', 'Force Barrage', 'legacy', 180, '1.0', 'arcane']])
  assert.deepEqual(await got('barrage', 'remastered'), [['Force Barrage', 'Magic Missile', 'remastered', 1536, '1.0', 'arcane']])
  assert.deepEqual(await got('nothing', 'legacy'), [])
})

test('an entry with several counterparts brings them all, and one of another kind stays as it was found', async (t) => {
  const row = (name, edition, type, ...alternates) => ({ entry_id: name, name, edition, type, current_schema_version: '1.0', alternates })
  const of = ({ entry_id, name, edition }) => ({ entry_id, name, edition })
  const [poison, curse] = ['Neutralize Poison', 'Remove Curse'].map((n) => row(n, 'legacy', 'spells'))
  const cleanse = row('Cleanse Affliction', 'remastered', 'spells', of(poison), of(curse))
  poison.alternates = curse.alternates = [of(cleanse)]
  const trap = row('Rune Trap', 'remastered', 'rituals')
  const glyph = row('Glyph of Warding', 'legacy', 'spells', of(trap))
  const all = [poison, curse, cleanse, trap, glyph]
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams: p } = new URL(url, 'http://x')
    const id = decodeURIComponent(pathname.split('/entries/')[1] ?? '')
    const rows = all.filter((r) => r.type === p.get('type') && r.edition === p.get('edition') && r.name.toLowerCase().includes(p.get('q')))
    return new Response(JSON.stringify(pathname.endsWith('/search') ? { results: rows } : pathname.endsWith('/full') ? {} : { entry: all.find((r) => r.entry_id === id) }), { status: 200 })
  })
  const got = async (q, edition) => (await pfsrd2.spells(q, edition)).map((r) => [r.name, r.also, r.edition])
  assert.deepEqual(await got('cleanse', 'legacy'), [['Remove Curse', 'Cleanse Affliction', 'legacy'], ['Neutralize Poison', 'Cleanse Affliction', 'legacy']])
  assert.deepEqual(await got('remove', 'remastered'), [['Cleanse Affliction', 'Remove Curse', 'remastered']])
  assert.deepEqual(await got('glyph', 'remastered'), [['Glyph of Warding', undefined, 'legacy']])
})
