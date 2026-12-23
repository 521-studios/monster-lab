import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Sharing from './components/Sharing.jsx'
import CreatureList from './components/CreatureList.jsx'
import RoadMap from './components/RoadMap.jsx'
import { booksIn, licencesIn } from './licence.js'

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

test('the edition is remastered until chosen, and locked under a template', () => {
  const draw = (params, locked) => renderToStaticMarkup(<RoadMap params={{ road_map: 'brute', level: 1, ...params }} locked={locked} />)
  assert.match(draw({}), /<option value="remastered" selected="">/)
  assert.match(draw({ edition: 'legacy' }), /<option value="legacy" selected="">/)
  assert.ok(!draw({}).includes('disabled'))
  assert.match(draw({}, true), /<select disabled=""/)
})

test('lists each creature with its level, once it has one', () => {
  const html = renderToStaticMarkup(<CreatureList creatures={[{ id: 'a', name: 'Imp', level: -1, share: { on: true } }, { id: 'b', name: 'Blank', level: null }]} />)
  assert.match(html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'"), /^Imp · level −1 · sharedBlank\+New creature$/)
})
