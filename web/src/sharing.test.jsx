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

test('a mixed creature is shared like any other, and says what is under which licence', () => {
  const part = (name, text) => ({ name, type: 'section', text })
  const ogl = { name: 'OGL', license: 'OPEN GAME LICENSE Version 1.0a', sections: [{ name: 'Bestiary' }] }
  const under = { name: 'What is under which licence', sections: [part('Under the ORC License', 'Ogre Boss (Monster Core)'), part('Under the Open Game License', 'Ghoul template (Bestiary), \\[Fang\\]')] }
  const license = { name: 'ORC Notice', license: 'Open RPG Creative license', sections: [{ name: 'Attribution', sections: [{ name: 'Monster Core' }] }, ogl, under] }
  const draw = (share, l = license) => renderToStaticMarkup(<Sharing creature={{ name: 'Boss', level: 5, mixed: true, share, json: { license: l } }} />)
  const on = draw({ on: true, author_name: 'Ann' })
  for (const text of ['Shared with the community', 'community page', 'Under the ORC License', 'Ogre Boss (Monster Core)', 'Ghoul template (Bestiary), [Fang]']) assert.ok(on.includes(text), text)
  assert.ok(draw().includes('Share with'))
  assert.ok(!draw({ on: true, author_name: 'Ann' }, { ...license, sections: [] }).includes('Under the'))
  assert.deepEqual([booksIn(license), licencesIn(license)], [['Monster Core', 'Bestiary'], ['ORC License', 'Open Game License']])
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

test('a licence that credits no book adds none', () => {
  const books = [{ name: 'Bestiary', text: '' }]
  const orc = (attribution) => ({ name: 'ORC Notice', license: 'Open RPG Creative license', sections: [{ name: 'Attribution', text: '', ...attribution }, { name: 'Reserved Material', text: '' }] })
  const ogl = (sections) => ({ name: 'OPEN GAME LICENSE Version 1.0a', license: 'OPEN GAME LICENSE Version 1.0a', ...sections })
  for (const none of [{}, { sections: [] }]) {
    assert.deepEqual([booksIn(orc(none)), booksIn(ogl(none))], [[], []])
    const mixed = (o, g) => booksIn({ ...o, sections: [...o.sections, g] })
    assert.deepEqual(mixed(orc(none), ogl({ sections: books })), ['Bestiary'])
    assert.deepEqual(mixed(orc({ sections: books }), ogl(none)), ['Bestiary'])
  }
  const draw = renderToStaticMarkup(<Sharing creature={{ name: 'Swarm', level: 1, json: { license: orc({}) } }} />)
  assert.ok(!draw.includes('crediting'), draw)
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
  const html = renderToStaticMarkup(<CreatureList creatures={[{ id: 'a', name: 'Imp', level: -1, share: { on: true } }, { id: 'b', name: 'Blank', level: null }]} onNew={() => {}} />)
  assert.match(html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'"), /^Imp · level −1 · sharedBlank\+New creature$/)
})

test('one that cannot be opened is listed, with no button; what only the browser has is one line', () => {
  const html = renderToStaticMarkup(<CreatureList creatures={[{ id: 'a', unreadable: true }]} inBrowser={2} onNew={() => {}} />)
  assert.match(html, /<li class="unreadable mute">A creature this version of Monster Lab can&#x27;t open<\/li>/)
  assert.match(html, /2 more in this browser · Copy/)
})

test('whoever shares is told that others can copy it, and whether they get a line', () => {
  const draw = (share, original) => renderToStaticMarkup(<Sharing creature={{ name: 'Boss', level: 5, share, original, json: {} }} />)
  assert.match(draw({ on: true, author_name: 'Ann' }), /make their own copy, with every change you have switched on/)
})
