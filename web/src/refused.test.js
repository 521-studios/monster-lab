import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request, whenChangeFails } from './api/client.js'
import { wordsIn } from './refused.js'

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
    [403, 'not_open', ['Foul Breath', 'It stinks.\n\nVery much.', 'poison']],
    [403, 'not_open', ['Old Nan']],
    [403, 'not_open', ['AC', '21']],
    [403, 'not_open', []],
  ])
})
