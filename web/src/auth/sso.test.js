import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RENEWED_KEY, SSO_TRIED_KEY, landing, mayRenew, shouldTrySilent, isNoSession, isSessionEnded, createSessionCheck } from './sso.js'

const store = (v) => ({ getItem: (k) => (k === SSO_TRIED_KEY ? v : null) })
const base = { enabled: true, signedIn: false, path: '/', storage: store(null) }

test('tries silent sign-in once per tab, only when signed out and SSO is on', () => {
  assert.equal(shouldTrySilent(base), true)
  assert.equal(shouldTrySilent({ ...base, enabled: false }), false)
  assert.equal(shouldTrySilent({ ...base, enabled: undefined }), false)
  assert.equal(shouldTrySilent({ ...base, signedIn: true }), false)
  assert.equal(shouldTrySilent({ ...base, path: '/auth/callback' }), false)
  assert.equal(shouldTrySilent({ ...base, storage: store('1') }), false)
})

test('no-session callback errors show the signed-out view; others stay errors', () => {
  for (const error of ['login_required', 'interaction_required', 'consent_required', 'account_selection_required']) {
    assert.equal(isNoSession({ error }), true, error)
  }
  assert.equal(isNoSession({ error: 'access_denied' }), false)
  assert.equal(isNoSession(new Error('network')), false)
  assert.equal(isNoSession(null), false)
})

test('only invalid_grant on refresh means the session ended', () => {
  assert.equal(isSessionEnded({ error: 'invalid_grant' }), true)
  assert.equal(isSessionEnded({ error: 'invalid_request' }), false)
  assert.equal(isSessionEnded(new Error('timeout')), false)
})

// createSessionCheck (bd xhiy): a fake user store and a real in-process lock.
function harness({ expiresIn = 60, refreshError = null, renews = false } = {}) {
  let t = 1_000_000_000_000
  const s = { user: { expires_at: t / 1000 + expiresIn, refresh_token: 'r' }, refreshes: 0, removed: 0, fresh: 0, retries: 0, renewals: 0 }
  let chain = Promise.resolve()
  const lock = (fn) => (chain = chain.then(fn, fn)) // navigator.locks: one holder at a time
  s.check = createSessionCheck({
    getUser: async () => s.user,
    refresh: async () => {
      s.refreshes++
      await new Promise((r) => setTimeout(r, 5)) // one token round trip
      if (refreshError) throw refreshError
      s.user = { expires_at: t / 1000 + 15 * 60, refresh_token: 'r2' }
    },
    removeUser: async () => { s.removed++; s.user = null },
    renew: async () => { s.renewals++; return renews },
    fresh: () => { s.fresh++ },
    retry: () => { s.retries++ },
    lock,
    now: () => t,
  })
  s.advance = (ms) => { t += ms }
  return s
}

test('two tabs checking at once make one token request', async () => {
  const s = harness()
  await Promise.all([s.check(), s.check()])
  assert.equal(s.refreshes, 1)
  assert.equal(s.fresh, 1) // the second adopts the first's tokens
  assert.equal(s.removed, 0)
})

test('invalid_grant signs out; other errors keep the user and retry', async () => {
  const ended = harness({ refreshError: { error: 'invalid_grant' } })
  await ended.check()
  assert.equal(ended.removed, 1)
  assert.equal(ended.user, null)
  assert.equal(ended.retries, 0)
  for (const err of [new TypeError('Failed to fetch'), { error: 'server_error' }]) {
    const s = harness({ refreshError: err })
    await s.check()
    assert.equal(s.removed, 0)
    assert.ok(s.user)
    assert.equal(s.retries, 1)
  }
})

test('a check within 5 s of a refresh makes no request; after that it refreshes', async () => {
  const s = harness()
  await s.check()
  s.advance(4_000)
  await s.check()
  assert.equal(s.refreshes, 1)
  s.advance(2_000)
  await s.check()
  assert.equal(s.refreshes, 2)
})

test('no stored user: nothing to refresh', async () => {
  const s = harness()
  s.user = null
  await s.check()
  assert.equal(s.refreshes + s.removed + s.fresh, 0)
})

test('a user with no refresh token is never refreshed (no iframe fallback)', async () => {
  const s = harness()
  delete s.user.refresh_token
  await s.check()
  assert.equal(s.refreshes + s.removed + s.retries, 0)
})

test('a refused refresh asks auth-service first, and keeps the user if that takes over (34y24)', async () => {
  const refreshError = { error: 'invalid_grant' }
  const s = harness({ refreshError, renews: true })
  await s.check()
  assert.deepEqual([s.renewals, s.removed, s.retries, Boolean(s.user)], [1, 0, 0, true])
  const not = harness({ refreshError })
  await not.check()
  assert.deepEqual([not.renewals, not.removed], [1, 1])
})

test('signing out while a refresh is on its way does not sign back in', async () => {
  const s = harness({ refreshError: { error: 'invalid_grant' }, renews: true })
  const checking = s.check()
  await new Promise((r) => setTimeout(r, 1))
  s.user = null
  await checking
  assert.deepEqual([s.refreshes, s.renewals], [1, 0])
})

test('no second renewal within a minute', () => {
  const at = (v) => ({ getItem: (k) => (k === RENEWED_KEY ? v : null) })
  const now = 1_000_000_000_000
  assert.deepEqual([null, now - 59_000, now - 61_000].map((v) => mayRenew({ storage: at(v), now })), [true, false, true])
})

test('a renewal keeps only the same account signed in; a sign-in keeps anyone', () => {
  const state = { back: '?c=1', renewing: 'gm' }
  assert.deepEqual(landing(state, 'gm'), { back: '?c=1', stays: true })
  assert.deepEqual(landing(state, 'other'), { back: '?c=1', stays: false })
  assert.deepEqual(landing(state, undefined), { back: '?c=1', stays: false }) // no session
  for (const s of ['?c=1', '', undefined]) assert.deepEqual(landing(s, 'gm'), { back: s || '', stays: true })
})

test('a refusal of a token that has been replaced since keeps the new one', async () => {
  const s = harness({ refreshError: { error: 'invalid_grant' } })
  const checking = s.check()
  await new Promise((r) => setTimeout(r, 1))
  s.user = { ...s.user, refresh_token: 'new' }
  await checking
  assert.deepEqual([s.renewals, s.removed, s.fresh, s.user.refresh_token], [0, 0, 1, 'new'])
})
