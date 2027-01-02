import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request, whenChangeFails } from './api/client.js'
import { wordsIn } from './refused.js'
import { ACTIONS, NEW_STRIKE, strikeStep } from './strikes.js'

test('a refused change is told to the page with what was in it, for its person to copy', async (t) => {
  t.after(() => whenChangeFails(() => {}))
  const told = []
  whenChangeFails((e, body) => told.push([e.status, e.body.error, wordsIn(body)]))
  const fetchImpl = async () => new Response('{"error":"not_open"}', { status: 403 })
  const send = (method, body) => assert.rejects(request(method, '/x', { body, fetchImpl, tokenProvider: () => 'token' }))
  const ability = { name: 'Foul Breath', type: 'stat_block_section', subtype: 'ability', text: 'It stinks.\n\nVery much.', traits: [{ name: 'Foul Breath' }, { name: 'poison' }] }
  await send('POST', { kind: 'add', params: { section: '/stat_block/offense/offensive_actions', item: { lab_id: 'x', offensive_action_type: 'ability', ability }, from: { game_id: 'g', version: '1.4', name: 'Troll' } } })
  await send('PATCH', { name: 'Old Nan' })
  await send('POST', { kind: 'set', params: { target: '/a', name: 'AC', value: 21 } })
  await send('GET')
  await send('DELETE')
  assert.deepEqual(told, [
    [403, 'not_open', ['Added ability Foul Breath', 'It stinks.\n\nVery much.', 'poison']],
    [403, 'not_open', ['Old Nan']],
    [403, 'not_open', ['AC changed', 'value: 21']],
    [403, 'not_open', []],
  ])
})

test('a refused change reads as it does in the list of changes, with what the list leaves out', () => {
  const ac = { target: '/stat_block/defense/ac/value', name: 'AC', amount: 3, on: 'value' }
  assert.deepEqual(wordsIn({ kind: 'bonus', v: 1, params: ac }), ['AC +3'])
  assert.deepEqual(wordsIn({ params: ac }), ['AC +3']) // an edit
  const strike = strikeStep(ACTIONS, { ...NEW_STRIKE, name: 'Hook', bonus: '12', damage: '1d10+7', type: 'piercing' })
  const said = wordsIn({ steps: [{ kind: 'bonus', v: 1, params: ac }, strike] }).join(' | ')
  for (const w of ['AC +3', 'Hook', ': 12', '1d10+7', 'piercing']) assert.ok(said.includes(w), `${w} in ${said}`)
})

test('every kind of edit has words, though it does not say its kind', () => {
  for (const [body, want] of [
    [{ params: { by: 2, mode: 'move' } }, ['Level +2, numbers moved']],
    [{ params: { road_map: 'brute', level: 5 } }, ['Brute road map, level 5']],
    [{ params: { skill: 'stealth', rank: 'expert' } }, ['Expert in Stealth']],
    [{ params: { target: '/stat_block/offense/x/@a/text', value: 'It bites.' } }, ['It bites.']],
    [{ params: { game_id: 'g', name: 'Elite', selections: [{ option_indices: [2], record: { name: 'Shelyn' } }] } }, ['Elite', 'Shelyn']],
    [{ base: { entry_id: 'e', name: 'Orc' }, params: { s1: { name: 'x' } }, name: 'Old Nan' }, ['Old Nan']],
    [{ name: 'Old Nan', base: { entry_id: 'e' }, steps: [{ kind: 'level', params: { by: 1, mode: 'keep' } }] }, ['Old Nan', 'Level +1, numbers kept']],
    [{ on: false }, []], [{ index: 3 }, []], [undefined, []],
  ]) assert.deepEqual(wordsIn(body), want)
})
