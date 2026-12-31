import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from './client.js'
import { errorMessage } from './errors.js'

test("a refused sign-in is said in words, and other refusals in the API's", () => {
  assert.equal(errorMessage(new ApiError(401, { error: 'invalid_token', error_description: 'token is expired' })), 'your sign-in has run out')
  assert.equal(errorMessage(new ApiError(400, { error: 'invalid', error_description: 'too long' })), 'too long')
})
