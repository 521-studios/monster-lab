import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Changes from './components/Changes.jsx'
import Choices from './components/Choices.jsx'
import PrintedOption from './components/PrintedOption.jsx'

test("a pick whose condition isn't met is said beside it and in the row", () => {
  const steps = [{ id: 's', kind: 'template', on: true, params: { name: 'T', selections: [{ id: 'x', option_indices: [0] }] } }]
  const row = (unmet, min = 0) => {
    const rows = [{ before: {}, after: {}, patches: { selections: [{ id: 'x', conditional: '$.a', unmet, selection: { min, max: 1, options: [{ name: 'Alpha' }] } }] } }]
    return renderToStaticMarkup(<Changes {...{ steps, rows, printed: [], bringsOf: () => [], lastRow: () => rows[0], selected: 's' }} />)
  }
  assert.match(row(true), /effect breaks">condition isn&#x27;t met.*no longer meets the book&#x27;s condition.*Alpha/)
  assert.doesNotMatch(row(true), /Clear it/) // it can be unticked
  assert.match(row(true, 1), /Clear it<.*Alpha/)
  assert.doesNotMatch(row(), /condition|Clear it/)
})

test("picks that should match in number and don't are said beside them and in the row, unless a choice is still needed", () => {
  const c = (id, min) => ({ id, selection: { min, max: 2, same_count: 'heads', options: [{ name: 'Alpha' }, { name: 'Beta' }] } })
  const row = (picks, min = 0) => {
    const steps = [{ id: 's', kind: 'template', on: true, params: { name: 'Heads', selections: [{ id: 'new', option_indices: picks }] } }]
    const rows = [{ before: {}, after: {}, patches: { selections: [c('new', 0), c('old', min)] } }]
    return renderToStaticMarkup(<Changes {...{ steps, rows, printed: [], bringsOf: () => [], lastRow: () => rows[0], selected: 's' }} />)
  }
  assert.match(row([0, 1]), /effect breaks">picks don&#x27;t match.*None picked here, 2 in the other list/)
  assert.match(row([0, 1], 1), /effect todo">needs a choice/)
  assert.doesNotMatch(row([]), /match|picked here/)
})

test("an option's template can be taken off and put back, in its row and beside what the book says", () => {
  const o = { id: 'o', name: 'Jacks', changes: [] }
  const step = { id: 's', kind: 'option', on: true, params: { option: 'o', name: 'Jacks' } }
  const shown = (on) => {
    const bringsOf = () => [{ name: 'Elite', on }]
    const row = renderToStaticMarkup(<Changes {...{ steps: [step], rows: null, lastRow: () => null, selected: 's', printed: [o], bringsOf }} />)
    const beside = renderToStaticMarkup(<PrintedOption {...{ option: o, printed: [o], on: true, steps: [step], bringsOf, lastRow: () => undefined }} />)
    return [/, without Elite/.test(row), row.match(/(Add|Take) Elite( off)?/)[0], beside.match(/aria-pressed="(\w+)">Elite</)[1]]
  }
  assert.deepEqual(shown(true), [false, 'Take Elite off', 'true'])
  assert.deepEqual(shown(false), [true, 'Add Elite', 'false'])
})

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
    return renderToStaticMarkup(<Changes {...{ steps, rows, printed, bringsOf: () => [] }} />).match(/needs (a|another) choice/)?.[0]
  }
  assert.equal(row({}), 'needs a choice')
  assert.equal(row({ heads: ['a'] }), 'needs another choice')
  const done = { ...asks, patches: { selections: [] } }
  assert.equal(row({ heads: ['a', 'b'] }, [{ id: 't', group: 'g', kind: 'template', on: true, params: { name: 'Elite' } }], [done, asks]), 'needs a choice')
})

test('a list that allows one or none says so, unless there is only one thing to tick', () => {
  const html = (options) => renderToStaticMarkup(<Choices step={{ params: {} }} row={{ choices: [{ id: 'x', selection: { min: 0, max: 1, options } }] }} />)
  assert.match(html([{ name: 'Alpha' }, { name: 'Beta' }]), /Choose 1, or none/)
  assert.match(html([{ name: 'Alpha' }]), /Optional/)
})

test('a full list of several says how to change it; a list of one never turns the others off', () => {
  const html = (max, picks) => renderToStaticMarkup(<Choices step={{ params: { selections: [{ id: 'x', option_indices: picks }] } }} row={{ choices: [{ id: 'x', selection: { min: 0, max, options: [{ name: 'Alpha' }, { name: 'Beta' }, { name: 'Gamma' }] } }] }} />)
  assert.match(html(2, [0, 1]), /2 of 2 picked/)
  assert.equal(html(2, [0, 1]).match(/disabled/g).length, 1)
  assert.doesNotMatch(html(2, [0]), /picked|disabled/)
  assert.doesNotMatch(html(1, [0]), /picked|disabled/)
})

test('an ability can be read before it is picked, without the numbers its level has yet to set', () => {
  const item = { subtype: 'ability', name: 'Shatter', frequency: 'once per day', trigger: 'It falls.', text: 'It hurts.', effect: 'Bones fly.', range: { text: '15 feet' }, success: 'Nothing.', failure: 'It hurts more.', damage: [{ formula: '1d6' }], saving_throw: [{ dc: 99 }] }
  const html = (o) => renderToStaticMarkup(<Choices step={{ params: {} }} row={{ choices: [{ id: 'x', selection: { min: 0, max: 2, options: [o, { name: 'Plain', effects: [{ operation: 'adjustment', value: 1 }] }] } }] }} />)
  const said = (h) => h.replace(/<\/?(span|b|p|i|em)\b[^>]*>/g, '').replace(/\s+/g, ' ')
  const out = html({ name: 'Bony', effects: [{ item }], note: 'The book gives no distance.' })
  assert.match(out, /aria-label="Read Bony" aria-expanded="false"/)
  assert.match(said(out), /hidden="".*Shatter Range 15 feet\. Frequency once per day; Trigger It falls\. It hurts\. Effect Bones fly\.<div>Success Nothing\.<\/div><div>Failure It hurts more\.<\/div><\/div>Our note: The book gives no distance\./)
  assert.doesNotMatch(said(html({ name: 'Shatter', effects: [{ item: { ...item, text: 'It hurts once per day.' } }] })), /<div>Shatter|Frequency/) // the row and the words say them
  assert.doesNotMatch(out, /1d6|99|Read Plain/)
  assert.doesNotMatch(html({ name: 'Trait', effects: [{ item: { subtype: 'trait', name: 'Holy', text: 'Words.' } }] }), /Read/)
})
