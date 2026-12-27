import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Choices from './components/Choices.jsx'

test("a printed option's choice has no description, so its heading says how many", () => {
  const selection = { type: 'select', id: 'shapes', min: 1, max: 2, options: [{ id: 'a', name: 'Alpha', effects: [] }, { id: 'b', name: 'Beta', effects: [] }] }
  const html = renderToStaticMarkup(<Choices step={{ params: { option: 'o', picks: { shapes: ['b'] } } }} row={{ choices: [{ id: 'shapes', selection }] }} />)
  assert.match(html, /<legend>Choose 1 to 2<\/legend>/)
  assert.equal(html.match(/Choose/g).length, 1)
  assert.match(html, /checked=""\/>Beta/)
})
