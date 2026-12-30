import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Sharing from './components/Sharing.jsx'
import CreatureList from './components/CreatureList.jsx'
import RoadMap from './components/RoadMap.jsx'
import { Mixes } from './components/Borrow.jsx'
import { GEAR } from './gear.js'
import { booksIn, broughtBy, licencesIn, scratchLicence, unfitIn } from './licence.js'

test('offers what the creature allows', () => {
  const draw = (share, level = 5) => renderToStaticMarkup(<Sharing creature={{ name: 'Boss', level, share, json: {} }} />)
  const has = (html) => ['Share with', 'Credit as', 'Stop sharing', 'hidden', 'yet'].filter((w) => html.includes(w))
  assert.deepEqual(has(draw()), ['Share with'])
  assert.deepEqual(has(draw(undefined, null)), ['yet'])
  assert.deepEqual(has(draw({ on: false, author_name: 'Ann' })), ['Share with'])
  assert.deepEqual(has(draw({ on: true, author_name: 'Ann' })), ['Credit as', 'Stop sharing'])
  assert.deepEqual(has(draw({ on: true, author_name: 'Ann', hidden: true })), ['Stop sharing', 'hidden'])
  assert.deepEqual(has(draw({ on: false, author_name: 'Ann', hidden: true })), ['hidden'])
})

test('a mixed creature says why it stays private', () => {
  const orc = { license: 'Open RPG Creative license', sections: [{ license: 'OPEN GAME LICENSE Version 1.0a' }] }
  const draw = (license, share) => renderToStaticMarkup(<Sharing creature={{ name: 'Boss', level: 5, mixed: true, share, json: { license } }} />)
  assert.match(draw(orc), /content under both the ORC License and the Open Game License, so it can&#x27;t be shared/)
  assert.match(draw({ ...orc, sections: [] }), /worked out just now/) // the rules service was down
  for (const html of [draw(orc), draw({ ...orc, sections: [] })]) assert.ok(!html.includes('Share with'))
  const on = draw(orc, { on: true, author_name: 'Ann' })
  assert.ok(on.includes('only you can see it: it has content under both') && on.includes('Stop sharing') && !on.includes('community page'))
})

test("what doesn't fit is what's under another licence, whatever its edition", () => {
  const [orc, ogl] = ['Open RPG Creative license', 'OPEN GAME LICENSE Version 1.0a'].map((license) => ({ license }))
  const template = (id) => ({ id, kind: 'template', params: { game_id: id } })
  const steps = [template('orc'), template('ogl'), { id: 'mine', kind: 'bonus', params: {} }, template('off'), template('unread'), { id: 'part', kind: 'add', params: { from: { game_id: 'ogl' } } }]
  const results = steps.map(({ id }) => ({ step: id, status: id === 'off' ? 'off' : 'applied' }))
  const from = { game_id: 'ogl' }
  const add = (group, id, section, more) => { steps.push({ id, group, kind: 'add', params: { section, ...more } }); results.push({ step: id, status: 'applied' }) }
  add('w', 'line', GEAR, { from }) // a borrowed Strike goes into the items too, as one part
  add('w', 'strike', '/stat_block/offense/offensive_actions', { from })
  add('g', 'grab', '/stat_block/offense/offensive_actions/@a/attack/damage', { item: {} }) // the GM's own, and its published ability
  add('g', 'ability', '/stat_block/offense/offensive_actions', { item: { ability: {} }, from })
  const items = { orc: { edition: 'legacy', license: orc }, ogl: { edition: 'remastered', license: ogl }, off: { license: ogl } }
  const unfit = (license) => unfitIn({ json: { license }, steps, results }, items).map((s) => s.id)
  assert.deepEqual(unfit({ ...orc, sections: [ogl] }), ['ogl', 'part', 'strike', 'ability'])
  assert.deepEqual(unfit({ ...ogl, sections: [orc] }), ['orc'])
})

test('only a published step brings a licence', () => {
  const from = { game_id: 'g', version: '1' }
  assert.equal(broughtBy({ kind: 'add', params: { from } }), from)
  assert.equal(broughtBy({ kind: 'equip', params: from }), from)
  assert.equal(broughtBy({ kind: 'add', params: { item: {} } }), null)
  assert.equal(broughtBy({ kind: 'remove', params: from }), null)
})

test('borrowing warns when it would put the creature under both licences, whatever the editions', () => {
  const [orc, ogl] = ['Open RPG Creative license', 'OPEN GAME LICENSE Version 1.0a'].map((license) => ({ license }))
  const draw = (licence, from, toSharing) => renderToStaticMarkup(<Mixes donor={{ name: 'Troll', edition: 'legacy' }} {...{ licence, from, toSharing }} />)
  assert.match(draw(orc, ogl), /Troll is under the Open Game License, and this creature is under the ORC License/)
  assert.match(draw(orc, ogl, () => {}), /This creature is shared.*Stop sharing/)
  assert.match(draw(scratchLicence('legacy'), orc), /this creature is under the Open Game License/)
  for (const [licence, from] of [[orc, orc], [scratchLicence('remastered'), orc], [{ ...orc, sections: [ogl] }, ogl], [undefined, ogl], [orc, undefined]]) assert.equal(draw(licence, from, () => {}), '')
})

test('names the books a licence credits', () => {
  const book = (name) => ({ name, text: '' })
  const orc = { name: 'ORC Notice', license: 'Open RPG Creative license', sections: [{ name: 'Attribution', sections: [book('GM Core'), book('Monster Core')] }, { name: 'Attributing us', sections: [book('Pathfinder Open Reference')] }, book('Reserved Material')] }
  const ogl = { name: 'OGL 1.0a', license: 'OGL', sections: [book('Gamemastery Guide'), book('Bestiary')] }
  assert.deepEqual(booksIn(orc), ['GM Core', 'Monster Core'])
  assert.deepEqual(booksIn(ogl), ['Gamemastery Guide', 'Bestiary'])
  assert.deepEqual(booksIn({ ...orc, sections: [...orc.sections, ogl] }), ['GM Core', 'Monster Core', 'Gamemastery Guide', 'Bestiary'])
  assert.deepEqual(licencesIn({ ...orc, sections: [...orc.sections, ogl] }), ['ORC License', 'OGL'])
  assert.deepEqual([booksIn(undefined), licencesIn(undefined)], [[], []])
})

test('the edition is remastered until chosen, and can always change', () => {
  const draw = (params) => renderToStaticMarkup(<RoadMap params={{ road_map: 'brute', level: 1, ...params }} />)
  assert.match(draw({}), /<option value="remastered" selected="">/)
  assert.match(draw({ edition: 'legacy' }), /<option value="legacy" selected="">/)
  assert.ok(!draw({}).includes('disabled'))
})

test('creatures with the same name and level say when they were changed', () => {
  const at = new Date()
  const [a, b] = [new Date(at).setHours(0, 5, 0, 0), new Date(2025, 2, 4, 15, 30)].map((d) => new Date(d).toISOString())
  const html = renderToStaticMarkup(<CreatureList creatures={[{ id: 'a', name: 'New brute', level: 2, updated: a }, { id: 'b', name: 'New brute', level: 2, updated: b }, { id: 'c', name: 'New brute', level: 3, updated: b }]} />)
  const [today, before, other] = html.replace(/<li/g, '\n<li').replace(/<[^>]+>/g, '').trim().split('\n')
  assert.match(today, /changed \S*05/)
  assert.ok(!/20\d\d/.test(today) && before.includes('2025') && !other.includes('changed'))
})

test('lists each creature with its level, once it has one', () => {
  const html = renderToStaticMarkup(<CreatureList creatures={[{ id: 'a', name: 'Imp', level: -1, share: { on: true } }, { id: 'b', name: 'Blank', level: null }]} />)
  assert.match(html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'"), /^Imp · level −1 · sharedBlank\+New creature$/)
})
