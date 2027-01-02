import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { config } from './config.js'
import BrandBand from './components/BrandBand.jsx'
import { appLinks } from './links.js'

test('Report a problem: signed in only, only where it is on, and the email is left out of its picture', (t) => {
  globalThis.window = { location: { href: 'https://lab.test/' } }
  const had = config.reports
  t.after(() => { config.reports = had; delete globalThis.window })
  const band = (signedIn) => renderToStaticMarkup(<BrandBand can={() => true} signedIn={signedIn} email={signedIn ? 'gm@example.com' : null} />)
  config.reports = true
  const html = band(true)
  assert.ok(html.indexOf('>gm@example.com<') < html.indexOf('Report a problem') && html.indexOf('Report a problem') < html.indexOf('account-avatar'), html)
  assert.match(html, /<span class="email" data-report-hide="true">gm@example.com</)
  assert.equal(html.split('>gm@example.com<').length, 2) // shown nowhere else
  assert.doesNotMatch(band(false), /Report a problem/)
  config.reports = false
  assert.doesNotMatch(band(true), /Report a problem/)
})

test('the app menu has only what the person can see', () => {
  const c = { letsRollURL: 'https://lr.test', ebURL: 'https://eb.test', ptURL: 'https://pt.test' } // rulesURL isn't known
  const rows = (apps, here) => appLinks(c, (a) => apps.includes(a), here).map((a) => a.name)
  assert.deepEqual(rows(['party-treasure', 'rules-reference', 'admin']), ['Party Treasure', 'Monster Lab'])
  assert.deepEqual(rows([]), ['Monster Lab']) // until it's known
  assert.deepEqual(rows(['encounter-builder'], false), ['Encounter Builder'])
})
