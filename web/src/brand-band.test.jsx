import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { config } from './config.js'
import BrandBand from './components/BrandBand.jsx'

test('Report a problem: signed in only, only where it is on, and the email is left out of its picture', (t) => {
  globalThis.window = { location: { href: 'https://lab.test/' } }
  const had = config.reports
  t.after(() => { config.reports = had; delete globalThis.window })
  const band = (signedIn) => renderToStaticMarkup(<BrandBand signedIn={signedIn} email={signedIn ? 'gm@example.com' : null} />)
  config.reports = true
  const html = band(true)
  assert.ok(html.indexOf('>gm@example.com<') < html.indexOf('Report a problem') && html.indexOf('Report a problem') < html.indexOf('account-avatar'), html)
  assert.match(html, /<span class="email" data-report-hide="true">gm@example.com</)
  assert.equal(html.split('>gm@example.com<').length, 2) // shown nowhere else
  assert.doesNotMatch(band(false), /Report a problem/)
  config.reports = false
  assert.doesNotMatch(band(true), /Report a problem/)
})
