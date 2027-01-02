import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { createAccess } from '@521studios/access'
import { featuresOf } from './features.js'
import Footer from './components/Footer.jsx'
import Sharing, { ShareFirst } from './components/Sharing.jsx'
import Start from './components/Start.jsx'

// What the page draws for someone whose list this is: in their token, or in /apps.json when they're signed out. null: it can't be read.
const WHO = ['signed in', 'signed out']
const storage = { getItem: () => null, setItem() {} }
async function featuresFor(who, apps) {
  const token = `x.${btoa(JSON.stringify({ sub: 'ann', iat: 0, apps: apps ?? 'junk' }))}.x`
  const fetch = async () => (apps ? Response.json({ apps }) : new Response('', { status: 503 }))
  const access = createAccess({ app: 'monster-lab', authority: 'https://auth.test', fetch, storage })
  return featuresOf(await access.check(who === 'signed in' ? { token, refresh: () => Promise.reject(new Error('down')) } : {}))
}
const ALL = ['monster-lab', 'monster-lab/community', 'monster-lab/scratch', 'monster-lab/report']
const without = (feature) => ALL.filter((name) => name !== `monster-lab/${feature}`)
const start = (features) => renderToStaticMarkup(<Start features={features} />)
const sharing = (features, share) => renderToStaticMarkup(<Sharing community={features.community} creature={{ name: 'Boss', level: 5, share, json: {} }} />)

test('each part is open only while its row is in the list, and the app too', async () => {
  for (const who of WHO) {
    assert.deepEqual(await featuresFor(who, ALL), { community: true, scratch: true, report: true }, who)
    for (const feature of ['community', 'scratch', 'report']) {
      assert.deepEqual(await featuresFor(who, without(feature)), { community: true, scratch: true, report: true, [feature]: false }, `${who}, no ${feature}`)
    }
    const none = { community: false, scratch: false, report: false }
    assert.deepEqual(await featuresFor(who, ALL.slice(1)), none, `${who}, the app is closed`)
    assert.deepEqual(await featuresFor(who, null), none, `${who}, no list`)
  }
  assert.deepEqual(featuresOf(null), { community: false, scratch: false, report: false })
})

test('with building from scratch closed, the start page has no road maps and does not speak of it', async () => {
  for (const who of WHO) {
    const [on, off] = [start(await featuresFor(who, ALL)), start(await featuresFor(who, without('scratch')))]
    for (const words of ['or build one from scratch', 'Build from scratch', 'road maps', 'Brute']) {
      assert.ok(on.includes(words), `${who}: ${words}`)
      assert.ok(!off.includes(words), `${who}, closed: ${words}`)
    }
    assert.ok(off.includes('Choose a published creature to start from. It&#x27;s your own to change.'))
  }
})

test('with the community closed the start page does not ask for its list', () => { // the API doesn't refuse it
  const asks = (community) => {
    let tree
    const Probe = () => { tree = Start({ features: { community, scratch: true } }); return null }
    renderToStaticMarkup(<Probe />)
    return tree.props.children.some((c) => c?.type?.name === 'Community')
  }
  assert.equal(asks(true), true)
  assert.equal(asks(false), false)
})

test('with the community closed nobody is offered to share, and one that is shared can still be taken down', async () => {
  const shared = { on: true, author_name: 'Ann' }
  for (const who of WHO) {
    const [on, off] = [await featuresFor(who, ALL), await featuresFor(who, without('community'))]
    assert.ok(sharing(on).includes('Share with the community'))
    for (const share of [undefined, { on: false, author_name: 'Ann' }, { on: false, author_name: 'Ann', hidden: true }]) assert.equal(sharing(off, share), '')
    assert.equal(sharing(off, shared), sharing(on, shared))
    for (const words of ['Stop sharing', 'Credit as', 'See its community page']) assert.ok(sharing(off, shared).includes(words), words)
    const first = (features) => renderToStaticMarkup(<ShareFirst community={features.community} onSignIn={who === 'signed out' ? () => {} : null} />)
    assert.match(first(on), /to share it/)
    assert.equal(first(off), '')
  }
})

test('with reports closed the footer does not offer to sign in for one', async () => {
  const foot = (features) => renderToStaticMarkup(<Footer report={features.report ? () => {} : null} />)
  assert.ok(foot(await featuresFor('signed out', ALL)).includes('Sign in to report a problem'))
  assert.ok(!foot(await featuresFor('signed out', without('report'))).includes('report a problem'))
})
