import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, request } from './client.js'
import { errorMessage } from './errors.js'

test("a refused sign-in is said in words, and other refusals in the API's", () => {
  assert.equal(errorMessage(new ApiError(401, { error: 'invalid_token', error_description: 'token is expired' })), 'your sign-in has run out')
  assert.equal(errorMessage(new ApiError(400, { error: 'invalid', error_description: 'too long' })), 'too long')
})

test("a request that gets no answer isn't told in the browser's words", async () => {
  const e = await request('GET', '/x', { tokenProvider: () => null, fetchImpl: async () => { throw new TypeError('Failed to fetch') } }).catch((e) => e)
  assert.equal(errorMessage(e), 'there was no answer')
  assert.equal(e.status, undefined) // a save tells a dropped connection by this
})
