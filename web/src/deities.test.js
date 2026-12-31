import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsChoice, toggled } from './choices.js'
import { bareName, chosen, decidedBy, decidedText, droppedText, headingOf, matching, missingText, rowsOf, withAnswer, withDeity } from './deities.js'
import { stepLabel } from './replay.js'

const ref = (name) => ({ entry_id: name, game_id: `g-${name}`, version: '1.0', name })
const selection = { min: 0, max: 1, options: [{ name: 'Pharasma' }, { name: 'Another deity', choose_deity: { from: { type: 'deity', edition: 'remastered' }, parts: { font: { replaces: ['c1/e0'] }, domains: {} } } }] }
const c = { id: 'c7/e0', selection }
const row = (name, edition = 'remastered', category = 'Gods') => ({ ...ref(name), edition, category })
const domains = { id: 'domains', description: 'Choose 2', count: 2, open: true, options: ['Fire', 'Sun', 'Truth'].map(ref) }
const font = { id: 'font', description: 'Choose', count: 1, open: true, options: [{ id: 'heal', name: 'heal' }, { id: 'harm', name: 'harm' }] }
const holy = { id: 'sanctification', description: 'Holy?', count: 1, optional: true, options: [{ id: 'holy', name: 'holy' }] }

test('a search finds names first, then words in them, then the category', () => {
  const rows = rowsOf([['Zon-Kuthon', 'x'], ['The Sun', 'Pantheons'], ['Sunny', 'x'], ['Ra (Lord of Sun)', 'x'], ['Unsung', 'x'], ['Hell’s Own', 'x'], ['Atheism', 'x']].map(([name, category]) => ({ ...ref(name), attrs: { category } })), ['Atheism'])
  const found = (q) => matching(rows, q).map((r) => r.name)
  assert.deepEqual(found('sun'), ['Sunny', 'Ra (Lord of Sun)', 'The Sun', 'Unsung'])
  assert.deepEqual([found("hell's"), found('PANTH'), found('atheism'), found(' ').length], [['Hell’s Own'], ['The Sun'], [], 6])
})

test('a deity and its answers are saved as the engine takes them', () => {
  let p = withDeity({ name: 'Divine Warden', type: 'monster_families' }, c, row('Sarenrae (The Dawnflower)'))
  assert.deepEqual(p.selections, [{ id: 'c7/e0', option_indices: [1], record: ref('Sarenrae (The Dawnflower)') }])
  assert.equal(stepLabel({ kind: 'template', params: p }), 'Divine Warden (Sarenrae)')
  const [fire, sun, truth] = domains.options
  for (const o of [fire, sun, truth]) p = withAnswer(p, c.id, domains, o) // the third is one too many
  p = withAnswer(p, c.id, font, font.options[0])
  p = withAnswer(p, c.id, font, font.options[0]) // a radio button isn't unticked
  p = withAnswer(p, c.id, holy, holy.options[0])
  assert.deepEqual(p.selections[0].answers, { domains: [ref('Fire'), ref('Sun')], font: 'heal', sanctification: 'holy' })
  p = withAnswer(withAnswer(p, c.id, holy, holy.options[0]), c.id, domains, fire)
  assert.deepEqual(p.selections[0].answers, { font: 'heal', domains: [ref('Sun')] })
  assert.deepEqual(chosen(p, c.id, domains), [sun])

  // Another deity keeps the answers, and what it doesn't offer goes at the next answer. The sample drops them all.
  p = withDeity(p, c, row('Calistria', 'legacy'))
  assert.deepEqual([p.selections[0].record.edition, p.selections[0].answers.font], ['legacy', 'heal'])
  const pain = { ...domains, options: [ref('Pain')] }
  assert.deepEqual(withAnswer(p, c.id, pain, pain.options[0]).selections[0].answers.domains, [ref('Pain')])
  assert.deepEqual(toggled(p, c, 0).selections, [{ id: 'c7/e0', option_indices: [0] }])
  assert.equal(toggled(p, c, 1).selections, undefined)
})

test('an open question needs a choice, and a choice the deity decides does not', () => {
  const p = withDeity({}, c, row('Sarenrae'))
  const own = { id: 'c1/e0', selection: { min: 1, max: 1, options: [{ name: 'A' }, { name: 'B' }] } }
  assert.deepEqual([[own, c], [c]].map((list) => needsChoice({}, list)), [true, false])
  assert.equal(needsChoice(p, [own, { ...c, questions: [holy, { ...font, open: undefined }] }]), false)
  assert.equal(needsChoice(p, [own, { ...c, questions: [font] }]), true)
  assert.equal(decidedBy({}, [own, c], own), undefined)
  const said = (more, workedOut = true, part = 'font') => decidedText({ ...decidedBy(p, [own, { ...c, ...more }], own), part }, workedOut)
  assert.deepEqual([said({}), said({ questions: [font] }), said({ missing: ['font'] }, false)], ['Set by Sarenrae', 'Asked below, under Sarenrae.', 'Set by Sarenrae'])
  assert.equal(said({ missing: ['font'] }), 'Sarenrae has no divine font, so the creature gets none.')
  assert.equal(said({ missing: ['sanctification'] }, true, 'sanctification'), 'Sarenrae allows neither holy nor unholy, so the creature gets neither.')
})

test('what is said about a deity', () => {
  assert.equal(stepLabel({ kind: 'template', params: { name: 'Divine Warden', type: 'monster_families', selections: [{ record: { entry_id: 'x' } }] } }), stepLabel({ kind: 'template', params: { name: 'Divine Warden', type: 'monster_families' } }))
  assert.equal(bareName('Norgorber (Blackfingers, Father Skinsaw)'), 'Norgorber')
  assert.deepEqual([domains, font, holy, { id: 'new', description: 'Pick one.', count: 1 }].map(headingOf), ['Domains: choose 2', 'Divine font', 'Holy or unholy (optional)', 'Pick one.'])
  assert.equal(droppedText({ id: 'domains', answer: ref('Death') }, 'Sarenrae', [domains]), "Sarenrae doesn't offer Death. Choose again.")
  assert.equal(droppedText({ id: 'font', answer: 'harm' }, 'Sarenrae', [domains]), "Sarenrae doesn't offer Harm, so it was left out.")
  assert.deepEqual(missingText(['alignment', 'domains', 'weapon'], 'Green Faith'), ['Green Faith has no domains or favored weapon, so the creature gets none.', 'Green Faith has no alignment in these rules, so the creature keeps its own.'])
  assert.deepEqual(missingText(undefined, 'X'), [])
})
