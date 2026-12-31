import { test } from 'node:test'
import assert from 'node:assert/strict'
import { callReports } from './reports.js'
import { setTokenProvider } from './token.js'

test('callReports signs the request and answers the Response, a refusal included', async (t) => {
  setTokenProvider(async () => 'tok')
  t.after(() => setTokenProvider(async () => null))
  const refusal = new Response('{"error":"daily_limit"}', { status: 429 })
  const fetched = t.mock.method(globalThis, 'fetch', async () => refusal)
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
  assert.equal(await callReports('/reports', init), refusal)
  assert.deepEqual(fetched.mock.calls[0].arguments, ['/api/report/reports', { ...init, headers: { 'Content-Type': 'application/json', 'X-Access-Token': 'tok' } }])
})
