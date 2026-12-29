import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Changes from './components/Changes.jsx'
import Choices from './components/Choices.jsx'

test("a printed option's choice has no description, so its heading says how many", () => {
  const selection = { type: 'select', id: 'shapes', min: 1, max: 2, options: [{ id: 'a', name: 'Alpha', effects: [] }, { id: 'b', name: 'Beta', templates: [{ name: 'Elite' }], effects: [] }] }
  const html = renderToStaticMarkup(<Choices step={{ params: { option: 'o', picks: { shapes: ['b'] } } }} row={{ choices: [{ id: 'shapes', selection }] }} />)
  assert.match(html, /<legend>Choose 1 to 2<\/legend>/)
  assert.equal(html.match(/Choose/g).length, 1)
  assert.match(html, /checked=""\/><span>Beta<span class="mute"> \(with Elite\)/)
  assert.ok(!/Alpha<span/.test(html))
})

test("a choice's own words head it, with how many below", () => {
  const selection = { description: '- Pick a shape', min: 1, max: 1, options: [{ name: 'Alpha' }, { name: 'Beta' }] }
  const html = renderToStaticMarkup(<Choices step={{ params: {} }} row={{ choices: [{ id: 'x', selection }] }} />)
  assert.match(html, /<legend>.*Pick a shape.*<\/legend>/s)
  assert.match(html, /Choose 1</)
})

test('an option with some of its choices made needs another; one with none, or whose template asks, needs a choice', () => {
  const selection = { type: 'select', id: 'heads', min: 2, max: 2, options: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] }
  const printed = [{ id: 'o', name: 'Heads', changes: [{ effects: [{ operation: 'select', selection }] }] }]
  const asks = { before: {}, after: {}, patches: { selections: [{ id: 'c0/e0', selection }] } }
  const row = (picks, more = [], rows = [asks]) => {
    const steps = [{ id: 's', group: 'g', kind: 'option', on: true, params: { option: 'o', picks } }, ...more]
    return renderToStaticMarkup(<Changes {...{ steps, rows, printed, bare: () => [] }} />).match(/needs (a|another) choice/)?.[0]
  }
  assert.equal(row({}), 'needs a choice')
  assert.equal(row({ heads: ['a'] }), 'needs another choice')
  const done = { ...asks, patches: { selections: [] } }
  assert.equal(row({ heads: ['a', 'b'] }, [{ id: 't', group: 'g', kind: 'template', on: true, params: { name: 'Elite' } }], [done, asks]), 'needs a choice')
})
