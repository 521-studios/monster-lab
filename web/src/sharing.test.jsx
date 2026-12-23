import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Sharing from './components/Sharing.jsx'

test('offers what the creature allows', () => {
  const draw = (share, level = 5, base = {}) => renderToStaticMarkup(<Sharing creature={{ name: 'Boss', level, share, base }} />)
  const has = (html) => ['Share with', 'Credit as', 'Stop sharing', 'hidden', 'yet'].filter((w) => html.includes(w))
  assert.deepEqual(has(draw()), ['Share with'])
  assert.deepEqual(has(draw(undefined, null)), ['yet'])
  assert.deepEqual(has(draw(undefined, 5, null)), ['yet'])
  assert.deepEqual(has(draw({ on: false, author_name: 'Ann' })), ['Share with'])
  assert.deepEqual(has(draw({ on: true, author_name: 'Ann' })), ['Credit as', 'Stop sharing'])
  assert.deepEqual(has(draw({ on: true, author_name: 'Ann', hidden: true })), ['Stop sharing', 'hidden'])
  assert.deepEqual(has(draw({ on: false, author_name: 'Ann', hidden: true })), ['hidden'])
})
