import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import Footer from './components/Footer.jsx'

// Paizo's Community Use Policy notice, word for word. Its two addresses are the only links in it.
const NOTICE = "This website uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse). We are expressly prohibited from charging you to use or access this content. This website is not published, endorsed, or specifically approved by Paizo. For more information about Paizo Inc. and Paizo products, visit paizo.com."
const HOME = 'https://521studios.com'
const AUTH = 'https://auth.staging.521studios.com'
const DOT = '·'
const HIDDEN = `<span aria-hidden="true">${DOT}</span>`
const words = (html) => html.replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'") // the text, separators included
const draw = (props) => renderToStaticMarkup(<Footer homeURL={undefined} authority={undefined} report={null} {...props} />)
const links = (html) => html.match(/<div class="foot-links">(.*?)<\/div>/)[1]

test("the footer links to the sign-in service's licences page beside the privacy policy, with Paizo's notice under the links", () => {
  const html = draw({ homeURL: HOME, authority: AUTH })
  assert.equal(links(html), `<span class="foot-link"><a href="${HOME}/privacy">Privacy policy</a></span><span class="foot-link">${HIDDEN}<a href="${AUTH}/licenses">Licenses</a></span>`) // each "·" wraps with the link after it
  const notice = html.match(/<p class="foot-note">(.*?)<\/p>/)[1]
  assert.equal(words(notice), NOTICE)
  assert.deepEqual([...notice.matchAll(/<a href="([^"]+)">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]), [
    ['https://paizo.com/licenses/communityuse', 'paizo.com/licenses/communityuse'],
    ['https://paizo.com', 'paizo.com'],
  ])
})

test('a link without its address is not drawn, and leaves no loose separator', () => {
  const signIn = () => {}
  for (const [what, props, text] of [
    ['the privacy policy alone', { homeURL: HOME }, 'Privacy policy'],
    ['no report button, signed in or not configured', { homeURL: HOME, authority: AUTH }, `Privacy policy${DOT}Licenses`],
    ['the privacy policy, then the report button', { homeURL: HOME, report: signIn }, `Privacy policy${DOT}Sign in to report a problem`],
    ['all three', { homeURL: HOME, authority: AUTH, report: signIn }, `Privacy policy${DOT}Licenses${DOT}Sign in to report a problem`],
    ['the licences alone', { authority: AUTH }, 'Licenses'],
    ['the licences, then the report button', { authority: AUTH, report: signIn }, `Licenses${DOT}Sign in to report a problem`],
    ['the report button alone', { report: signIn }, 'Sign in to report a problem'],
    ['no address at all', {}, ''],
  ]) {
    const html = draw(props)
    assert.equal(words(links(html)), text, what)
    assert.equal(links(html).split(HIDDEN).length - 1, text.split(DOT).length - 1, `${what}: every separator is hidden from screen readers`)
    assert.ok(words(html).includes(NOTICE), `${what}: the notice is there whatever is configured`)
  }
})
