import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pfsrd2 } from './api/pfsrd2.js'

test('creatures to start from: a pair is one row, all of NPC Core comes first, and nothing is listed or counted twice', async (t) => {
  const fetched = globalThis.fetch
  t.after(() => { globalThis.fetch = fetched })
  const row = (id, more) => ({ entry_id: id, name: id, ...more })
  const brute = row('brute', { alternates: [row('orc-brute', { edition: 'legacy', fits: false })] })
  const core = [brute, ...Array.from({ length: 249 }, (_, i) => row(`npc${i}`))]
  const asked = []
  globalThis.fetch = async (url) => {
    const q = new URL(url, 'https://lab.test').searchParams
    asked.push(q)
    const at = Number(q.get('offset'))
    const body = q.get('source') ? { total: core.length, results: core.slice(at, at + 100) } : { total: 252, results: [row('orc'), brute] }
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  }
  const all = await pfsrd2.startingPoints('orc')
  assert.ok(asked.every((q) => q.get('pairs') === 'true' && q.get('q') === 'orc' && q.getAll('type').length === 2))
  assert.deepEqual([all.core.total, new Set(all.core.rows.map((r) => r.entry_id)).size], [250, 250])
  assert.deepEqual([all.rest.total, all.rest.rows.map((r) => r.entry_id)], [2, ['orc']])
  assert.ok(!('fits' in all.core.rows[0].alternates[0])) // or the legacy one would never lead
  asked.length = 0
  assert.deepEqual((await pfsrd2.startingPoints('')).rest, { total: 0, rows: [] })
  assert.ok(asked.length === 3 && asked.every((q) => q.get('source') === 'NPC Core'))
})
