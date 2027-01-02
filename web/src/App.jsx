import { useEffect, useRef, useState } from 'react'
import { BandMenu, BrandBand, ClosedNotice, ClosedPage, createAccess, isNotOpen } from '@521studios/access'
import { ReportButton } from '@521studios/report-a-problem'
import { checkSession, completeLogin, getAccessToken, getUser, login, logout, onRenewal, onUserChange, renewSignIn, renewedToken, signedInAs, takeSignedOut, tokenOf, trySilentLogin, userinfoEmail } from './auth/oidc.js'
import { setTokenProvider } from './api/token.js'
import { lab } from './api/lab.js'
import { callReports } from './api/reports.js'
import { underWay, whenChangeFails } from './api/client.js'
import { errorMessage } from './api/errors.js'
import { featuresOf } from './features.js'
import { focusTitle } from './focus.js'
import { config } from './config.js'
import Creature from './components/Creature.jsx'
import CreatureList from './components/CreatureList.jsx'
import Footer from './components/Footer.jsx'
import { CopyOffer, Kept } from './components/InBrowser.jsx'
import LocalCreature from './components/LocalCreature.jsx'
import Reports from './components/Reports.jsx'
import SharedCreature from './components/SharedCreature.jsx'
import Start from './components/Start.jsx'
import { local, newLocal } from './local.js'
import { newName } from './roadmaps.js'
import { refOf } from './ids.js'
import { wordsIn } from './refused.js'
import { came, ulid } from './store.js'

setTokenProvider(getAccessToken)
const access = createAccess({ app: 'monster-lab', authority: config.authority })

// The page: your creature (?c=), one in this browser (?local=), a shared one (?shared=), an admin's ?reports, or a new creature.
const viewInURL = () => {
  const q = new URLSearchParams(window.location.search)
  return { id: q.get('c'), localId: q.get('local'), shared: q.get('shared'), reports: q.has('reports') }
}

// Signs in (or tries to, silently) and resolves to the user, or null when signed
// out. Never resolves when it's on its way to the sign-in page.
async function boot() {
  if (window.location.pathname === '/auth/callback') {
    let back = ''
    try {
      back = await completeLogin() // the creature's link, for after they sign in too
    } finally {
      window.history.replaceState({}, '', `/${back}`)
    }
    return getUser()
  }
  await checkSession()
  if (await trySilentLogin()) return new Promise(() => {})
  return getUser()
}

// One of the browser's that isn't in an account as it is now.
const toCopy = (c) => !c.unreadable && !c.copied

// What's typed in the boxes that are still open, for someone whose change was refused.
const TYPED = 'main :is(textarea, input:not([type=search], [type=checkbox], [type=radio]))'
const typed = () => [...document.querySelectorAll(TYPED)].filter((e) => e.offsetParent && e.value.trim() && e.value !== e.dataset.was).map((e) => `${e.labels?.[0]?.innerText.trim() || e.getAttribute('aria-label') || 'Text'}: ${e.value}`).join('\n')

// A change on its way, or a box or form that's open.
const unsaved = () => underWay() || !local.keepsAll() || Boolean(document.querySelector('.lab[data-saving], dialog[open], dialog:popover-open, main form') || document.activeElement?.matches('textarea, select, input:not([type=search], [type=checkbox], [type=radio])'))

export default function App() {
  const [user, setUser] = useState(undefined) // undefined: still finding out
  const [email, setEmail] = useState(null)
  const [signedOut] = useState(takeSignedOut)
  const [creatures, setCreatures] = useState(null)
  const [view, setView] = useState(viewInURL)
  const [sharedName, setSharedName] = useState(null)
  const [reports, setReports] = useState(undefined) // null: you're not an admin; undefined: still finding out
  const [reportsError, setReportsError] = useState(null)
  const [locals, setLocals] = useState(() => local.list()) // the browser's own
  const [offer, setOffer] = useState(null) // to copy them: { asked: whether its button was pressed }
  const [error, setError] = useState(null)
  const [listError, setListError] = useState(null)
  const [listTry, setListTry] = useState(0)
  const [actions, setActions] = useState(null) // where the open creature puts its title bar buttons
  const [renewing, setRenewing] = useState(false) // the sign-in needs renewing, and there's unsaved work
  const [answer, setAnswer] = useState({}) // { sub, seen }: what that person can see
  const [tries, setTries] = useState(0)
  const [shut, setShut] = useState(null) // { sub, words }: whose changes were refused, because the Lab has closed to them since, and what was in them
  const wereIn = useRef(new Map()) // who has had it open in this page, and the answer it's drawn by for them
  const held = useRef(null)
  const booted = useRef(false)

  useEffect(() => {
    if (!booted.current) {
      booted.current = true
      boot().then(
        (u) => {
          setView(viewInURL()) // the callback put the creature back in the address
          setUser(u)
        },
        (e) => {
          setError(`Sign-in failed: ${errorMessage(e)}`)
          setUser(null)
        },
      )
    }
    const onPop = () => setView(viewInURL())
    window.addEventListener('popstate', onPop)
    const reread = () => setLocals(local.list()) // another tab changed one
    window.addEventListener('storage', reread)
    // Back can bring this page back as it was: not to someone who has signed out since, or to someone else.
    const onShow = (e) => {
      if (!e.persisted || signedInAs() === now.current) return
      document.documentElement.hidden = true
      window.removeEventListener('beforeunload', onLeave) // it asked when they left
      window.location.reload()
    }
    window.addEventListener('pageshow', onShow)
    // One the browser won't keep goes with the page: it asks first.
    const onLeave = (e) => { if (!local.keepsAll()) e.preventDefault() }
    window.addEventListener('beforeunload', onLeave)
    const off = onUserChange(setUser)
    onRenewal(unsaved, setRenewing)
    whenChangeFails((e, body) => {
      if (!isNotOpen(e.status, e.body) || e.body.feature) return // a part of it that has closed says so where it was pressed
      const words = wordsIn(body)
      setShut((was) => ({ sub: now.current, words: [...(was?.sub === now.current ? was.words : []), ...words] }))
    })
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('storage', reread)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('beforeunload', onLeave)
      off()
    }
  }, [])

  const sub = user?.profile?.sub
  const now = useRef(sub)
  now.current = sub
  const seen = answer.seen && answer.sub === sub ? answer.seen : access.checking // never someone else's
  useEffect(() => {
    if (user === undefined) return
    let alive = true
    const token = user?.access_token
    access.check({ token, refresh: () => renewedToken(token) }).then((s) => {
      if (!alive) return // it's for another token
      // A part that has closed meanwhile stays while it may hold what they're typing, until the next answer. The API refuses it.
      if (s.state === 'open' && !(wereIn.current.has(sub) && unsaved())) wereIn.current.set(sub, s)
      setAnswer({ sub, seen: s })
    })
    return () => { alive = false }
  }, [user, tries])
  // Someone who has had it open keeps the page: it may hold work that isn't saved.
  // So does the page when someone signs in or out in another tab, until it's known whether they can.
  const drawn = user === undefined ? null : wereIn.current.get(sub) ?? (seen.state === 'checking' ? held.current : null)
  const inside = drawn !== null
  held.current = drawn
  const features = featuresOf(drawn)
  const problems = config.reports && features.report // Report a problem
  const told = shut !== null && shut.sub === sub
  useEffect(() => { if (told) document.querySelector('.access-notice')?.scrollIntoView({ block: 'center' }) }, [told, shut]) // each time: the change may have been far down the page
  const mineStill = (f) => (x) => now.current === sub && f(x) // someone else may have signed in since
  const loadReports = () => {
    setReportsError(null)
    return lab.me().then((me) => (me.admin ? lab.reports() : null)).then(mineStill(setReports), mineStill((e) => setReportsError(`Couldn't load the reports: ${errorMessage(e)}`)))
  }
  useEffect(() => {
    setEmail(null)
    if (!sub) return
    let alive = true
    userinfoEmail(user.access_token).then((e) => alive && setEmail(e), () => {}) // the menu does without it
    return () => { alive = false }
  }, [sub])
  useEffect(() => {
    setCreatures(null)
    setListError(null)
    setReports(undefined)
    if (!sub || !inside) return
    let alive = true
    loadReports()
    lab.list().then(
      // Keep one made while this loaded.
      (l) => alive && setCreatures((had) => [...(had || []).filter((c) => !l.some((x) => x.id === c.id)), ...l]),
      (e) => alive && setListError(`Couldn't load your creatures: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [sub, inside, listTry])

  useEffect(() => {
    setOffer(sub && !local.later() && local.list().some(toCopy) ? {} : null)
  }, [sub])

  useEffect(() => {
    if (view.reports && reports) loadReports() // there may be new ones
  }, [view.reports])

  const go = (query) => {
    const to = query ? `/?${new URLSearchParams(query)}` : '/'
    if (to !== window.location.pathname + window.location.search) window.history.pushState({}, '', to)
    setView(viewInURL())
    setError(null)
    window.scrollTo(0, 0)
  }
  const { id, localId, shared } = view
  const open = (next) => go(next && { c: next })
  const openShared = (next) => go({ shared: next })
  // The list is newest first, and a changed creature is the newest.
  const changed = (c) => setCreatures((l) => [c, ...(l || []).filter((x) => x.id !== c.id)])
  const reread = () => setLocals(local.list())
  // Where a creature lives is decided here, when it's made, by whether someone is signed in.
  const keep = (record) => {
    const made = newLocal(local, record)
    navigator.storage?.persist?.().catch(() => {}) // asks the browser not to clear it by itself
    reread()
    go({ local: made })
  }
  const create = async (r) => {
    const record = { name: `Altered ${r.name}`, base: refOf({ entry_id: r.entry_id, game_id: r.game_id, version: r.current_schema_version }) }
    if (!user) return keep({ ...record, level: r.level })
    const c = await lab.create(record)
    changed(c)
    open(c.id)
  }

  // Puts a whole record in the account. copy_of: the same one sent twice makes one creature.
  const copyIn = ({ name, base, steps, ...r }, copy_of) => lab.create({ name, ...(base ? { base } : {}), steps, ...came(r), copy_of }, { tokenProvider: () => tokenOf(sub) })
  // Someone's shared creature, to change as their own.
  const copyShared = async (c, copy_of) => {
    const record = { ...c.copy, name: c.name }
    if (!user) {
      keep({ ...record, level: c.level })
      return focusTitle() // the button is gone
    }
    const made = await copyIn(record, copy_of)
    changed(made)
    if (viewInURL().shared !== c.id) return // they've gone on to something else
    open(made.id)
    focusTitle()
  }

  const build = async (road_map) => {
    if (!user) return keep({ name: newName(road_map), steps: [{ id: ulid(), kind: 'roadmap', on: true, v: 1, params: { road_map, level: 1 } }], level: 1 })
    const { id } = await lab.create({ name: newName(road_map) })
    const c = await lab.addStep(id, { kind: 'roadmap', params: { road_map, level: 1 } }).catch(async (e) => {
      await lab.remove(id).catch(() => {}) // don't leave an empty one behind
      throw e
    })
    changed(c)
    open(c.id)
  }

  const left = user ? locals.filter(toCopy) : []
  const mine = user && creatures?.find((c) => c.id === id)
  const here = locals.find((c) => c.id === localId)
  const at = id && user ? 'mine' : localId ? 'local' : shared ? 'shared' : view.reports && user ? 'reports' : 'new'
  const name = { mine: mine?.name, local: here?.name, shared: sharedName, reports: 'Reports' }[at]
  useEffect(() => {
    const header = document.querySelector('.h5')
    const watch = new ResizeObserver(() => document.documentElement.style.setProperty('--top', `${header.offsetHeight}px`)) // a long name takes two lines
    watch.observe(header)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    document.title = name ? `${name} · Monster Lab` : 'Monster Lab'
  }, [name])

  const list = (
    user ? (
      <CreatureList creatures={creatures || []} current={id} at={at} reports={reports?.reduce((n, c) => n + c.reports.length, 0)} inBrowser={offer ? 0 : left.length} onOpen={open} onNew={() => go()} onReports={() => go({ reports: '' })} onCopy={() => setOffer({ asked: true })} />
    ) : <CreatureList creatures={locals} current={localId} at={at} onOpen={(next) => go({ local: next })} onNew={() => go()} />
  )
  const readable = locals.filter((c) => !c.unreadable)
  const signInWith = (prompt) => login(prompt).catch((e) => setError(`Couldn't sign in: ${errorMessage(e)}`))
  const signIn = () => signInWith()
  const deleteAll = () => {
    readable.forEach((c) => local.remove(c.id))
    reread()
    if (localId) go()
    focusTitle()
  }
  const kept = (className, all = true) => (user ? null : <Kept className={className} count={readable.length} onSignIn={signIn} onDeleteAll={all ? deleteAll : null} />)
  const page = shared ? <SharedCreature key={shared} id={shared} onName={setSharedName} onOpenOwn={open} onCopy={copyShared} onMore={() => go()} /> : null
  return (
    <>
      <BrandBand
        app="monster-lab"
        authority={config.authority}
        clientId={config.clientId}
        seen={seen}
        user={user && { email, picture: user.profile.picture }}
        closed={user !== undefined && !inside}
        report={problems ? <ReportButton app="monster-lab" version={config.build} call={callReports} adminHref={config.ebURL && seen.can('encounter-builder') && `${config.ebURL}/?view=reports`} /> : null}
        onSignIn={inside ? signIn : null}
        onSignOut={logout}
        title={inside ? (
          <div className="h5-title h5-title--icons">
            <BandMenu heading="h2" label={`${name || 'New creature'}. Switch creature`} trigger={name || 'New creature'}>
              {list}
            </BandMenu>
            {mine?.share?.on ? <span className="h5-chip">{mine.share.hidden ? 'Hidden' : 'Shared'}</span> : null}
            <div className="h5-actions" ref={setActions} />
          </div>
        ) : null}
      />
      {renewing ? (
        <p className="notice renew" role="alert">
          Your sign-in has run out, so changes may not save. Renewing it reloads the page: copy anything you haven't saved first. <button type="button" onClick={() => renewSignIn()}>Renew sign-in</button>
        </p>
      ) : null}
      {told ? <ClosedNotice app="monster-lab" unsaved={() => [...shut.words, typed()].filter(Boolean).join('\n')} /> : null}
      {error ? <p className="error page-note" role="alert">{error}</p> : null}
      {inside && listError ? (
        <p className="error page-note" role="alert">
          {listError} <button type="button" onClick={() => { focusTitle(); setListTry(listTry + 1) }}>Try again</button>
        </p>
      ) : null}
      {user && inside && offer ? (
        <CopyOffer
          key={`${sub} ${Boolean(offer.asked)}`}
          focus={offer.asked}
          offered={left}
          copy={({ id, ...record }) => copyIn(record, id)}
          onCopied={(from, c) => { changed(c); if (from === viewInURL().localId) open(c.id) }}
          onChange={reread}
          onClose={() => { setOffer(null); focusTitle() }}
        />
      ) : null}
      {user === undefined ? (
        <p className="page-note mute">Loading…</p>
      ) : !inside ? (
        <ClosedPage seen={seen} email={email} onSignIn={signIn} onSwitch={() => signInWith('login')} onRetry={() => { setAnswer({}); setTries(tries + 1) }} />
      ) : (
        <main className={`columns ${user || locals.length ? '' : 'no-list'}`}>
          {user || locals.length ? (
            <nav className="panel" aria-label="Your creatures">
              <h2>Creatures</h2>
              {!user || creatures || listError ? list : <p className="mute">Loading…</p>}
              {kept()}
            </nav>
          ) : null}
          {page ? (
            page
          ) : at === 'reports' ? (
            <div className="alone">
              {reportsError ? (
                <p className="error" role="alert">
                  {reportsError} <button type="button" onClick={() => { focusTitle(); loadReports() }}>Try again</button>
                </p>
              ) : null}
              {reports ? <Reports creatures={reports} onChange={loadReports} onOpen={openShared} /> : reportsError ? null : <p className="mute">{reports === null ? 'Only an admin can see reports.' : 'Loading…'}</p>}
            </div>
          ) : at === 'local' ? (
            <>
              <LocalCreature key={localId} id={localId} community={features.community} titleActions={actions} onChange={reread} onDeleted={() => { reread(); go(); focusTitle() }} onNew={() => go()} onSignIn={user ? null : signIn} onCopy={user && !offer && left.some((c) => c.id === localId) ? () => setOffer({ asked: true }) : null} />
              {kept('narrow', false)}
            </>
          ) : at === 'mine' ? (
            <Creature key={id} id={id} community={features.community} titleActions={actions} onChanged={changed} onDeleted={(gone) => { setCreatures((l) => l && l.filter((c) => c.id !== gone)); go() }} onOpenShared={openShared} />
          ) : (
            <Start features={features} onCreate={create} onBuild={build} onOpenShared={openShared}>
              {signedOut && !user ? <p>You're signed out of every 521 app in this browser.</p> : null}
              {id ? <p className="notice" role="status">Sign in to open this creature.</p> : null}
              {!user && locals.length ? (
                <section className="narrow" aria-labelledby="yours">
                  <h3 id="yours">Your creatures</h3>
                  <CreatureList creatures={locals} at="list" onOpen={(next) => go({ local: next })} />
                  {kept()}
                </section>
              ) : null}
            </Start>
          )}
        </main>
      )}
      {!inside ? null : <Footer homeURL={config.homeURL} authority={config.authority} report={!user && problems ? signIn : null} />}
    </>
  )
}
