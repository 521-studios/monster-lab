import { useEffect, useRef, useState } from 'react'
import { checkSession, completeLogin, getAccessToken, getUser, login, logout, onRenewal, onUserChange, renewSignIn, takeSignedOut, trySilentLogin, userinfoEmail } from './auth/oidc.js'
import { setTokenProvider } from './api/token.js'
import { lab } from './api/lab.js'
import { underWay } from './api/client.js'
import { errorMessage } from './api/errors.js'
import { focusTitle } from './focus.js'
import BrandBand from './components/BrandBand.jsx'
import Creature from './components/Creature.jsx'
import CreatureList from './components/CreatureList.jsx'
import Menu from './components/Menu.jsx'
import Reports from './components/Reports.jsx'
import SharedCreature from './components/SharedCreature.jsx'
import Start, { Community } from './components/Start.jsx'
import { newName } from './roadmaps.js'
import { refOf } from './ids.js'

setTokenProvider(getAccessToken)

// The page: your creature (?c=), a shared one (?shared=), an admin's ?reports, or a new creature.
const viewInURL = () => {
  const q = new URLSearchParams(window.location.search)
  return { id: q.get('c'), shared: q.get('shared'), reports: q.has('reports') }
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

// A change on its way, or a box or form that's open.
const unsaved = () => underWay() || Boolean(document.querySelector('.lab[data-saving], dialog[open], dialog:popover-open, main form') || document.activeElement?.matches('textarea, select, input:not([type=search], [type=checkbox], [type=radio])'))

export default function App() {
  const [user, setUser] = useState(undefined) // undefined: still finding out
  const [email, setEmail] = useState(null)
  const [signedOut] = useState(takeSignedOut)
  const [creatures, setCreatures] = useState(null)
  const [view, setView] = useState(viewInURL)
  const [sharedName, setSharedName] = useState(null)
  const [reports, setReports] = useState(undefined) // null: you're not an admin; undefined: still finding out
  const [reportsError, setReportsError] = useState(null)
  const [q, setQ] = useState('') // the signed-out search
  const [error, setError] = useState(null)
  const [listError, setListError] = useState(null)
  const [listTry, setListTry] = useState(0)
  const [actions, setActions] = useState(null) // where the open creature puts its title bar buttons
  const [renewing, setRenewing] = useState(false) // the sign-in needs renewing, and there's unsaved work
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
    const off = onUserChange(setUser)
    onRenewal(unsaved, setRenewing)
    return () => {
      window.removeEventListener('popstate', onPop)
      off()
    }
  }, [])

  const sub = user?.profile?.sub
  const now = useRef(sub)
  now.current = sub
  const mineStill = (f) => (x) => now.current === sub && f(x) // someone else may have signed in since
  const loadReports = () => {
    setReportsError(null)
    return lab.me().then((me) => (me.admin ? lab.reports() : null)).then(mineStill(setReports), mineStill((e) => setReportsError(`Couldn't load the reports: ${errorMessage(e)}`)))
  }
  useEffect(() => {
    setCreatures(null)
    setEmail(null)
    setListError(null)
    setReports(undefined)
    if (!sub) return
    let alive = true
    userinfoEmail(user.access_token).then((e) => alive && setEmail(e), () => {}) // the menu does without it
    loadReports()
    lab.list().then(
      // Keep one made while this loaded.
      (l) => alive && setCreatures((had) => [...(had || []).filter((c) => !l.some((x) => x.id === c.id)), ...l]),
      (e) => alive && setListError(`Couldn't load your creatures: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [sub, listTry])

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
  const { id, shared } = view
  const open = (next) => go(next && { c: next })
  const openShared = (next) => go({ shared: next })
  // The list is newest first, and a changed creature is the newest.
  const changed = (c) => setCreatures((l) => [c, ...(l || []).filter((x) => x.id !== c.id)])
  const create = async (r) => {
    const c = await lab.create({ name: `Altered ${r.name}`, base: refOf({ entry_id: r.entry_id, game_id: r.game_id, version: r.current_schema_version }) })
    changed(c)
    open(c.id)
  }

  const build = async (road_map) => {
    const { id } = await lab.create({ name: newName(road_map) })
    const c = await lab.addStep(id, { kind: 'roadmap', params: { road_map, level: 1 } }).catch(async (e) => {
      await lab.remove(id).catch(() => {}) // don't leave an empty one behind
      throw e
    })
    changed(c)
    open(c.id)
  }

  const mine = creatures?.find((c) => c.id === id)
  const at = id ? 'mine' : shared ? 'shared' : view.reports ? 'reports' : 'new'
  const name = { mine: mine?.name, shared: sharedName, reports: 'Reports' }[at]
  useEffect(() => {
    document.title = name ? `${name} · Monster Lab` : 'Monster Lab'
  }, [name])

  const list = (
    <CreatureList creatures={creatures || []} current={id} at={at} reports={reports?.reduce((n, c) => n + c.reports.length, 0)} onOpen={open} onNew={() => go()} onReports={() => go({ reports: '' })} />
  )
  const page = shared ? <SharedCreature key={shared} id={shared} onName={setSharedName} onOpenOwn={open} onMore={() => go()} /> : null
  return (
    <>
      <div className="top">
        <BrandBand signedIn={Boolean(user)} email={email} onSignOut={logout} />
        {user ? (
          <div className="title-bar">
            <Menu heading="h2" label={`${name || 'New creature'}. Switch creature`} trigger={name || 'New creature'}>
              {list}
            </Menu>
            {mine?.share?.on ? <span className="mark">{mine.share.hidden ? 'Hidden' : 'Shared'}</span> : null}
            <div className="actions" ref={setActions} />
          </div>
        ) : user === null && shared ? (
          <div className="title-bar">
            <h2 className="label">{name || 'Shared creature'}</h2>
          </div>
        ) : null}
      </div>
      {renewing ? (
        <p className="notice renew" role="alert">
          Your sign-in has run out, so changes may not save. Renewing it reloads the page: copy anything you haven't saved first. <button type="button" onClick={() => renewSignIn()}>Renew sign-in</button>
        </p>
      ) : null}
      {error ? <p className="error page-note" role="alert">{error}</p> : null}
      {listError ? (
        <p className="error page-note" role="alert">
          {listError} <button type="button" onClick={() => { focusTitle(); setListTry(listTry + 1) }}>Try again</button>
        </p>
      ) : null}
      {user === undefined ? (
        <p className="page-note mute">Loading…</p>
      ) : !user && shared ? (
        <main className="columns no-list">{page}</main>
      ) : !user ? (
        <main className="home">
          <h2>Change a creature, or make it your own</h2>
          <p>Start from any published monster or NPC, add templates such as Elite or Skeleton, and keep the result.</p>
          {signedOut ? <p>You're signed out of every 521 app in this browser.</p> : null}
          <button type="button" className="primary" onClick={login}>Sign in</button>
          <div className="search-bar">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search community creatures" aria-label="Search community creatures" />
          </div>
          <Community alone q={q} onOpen={openShared} />
        </main>
      ) : (
        <main className="columns">
          <nav className="panel" aria-label="Your creatures">
            <h2>Creatures</h2>
            {creatures || listError ? list : <p className="mute">Loading…</p>}
          </nav>
          {page ? (
            page
          ) : view.reports ? (
            <div className="alone">
              {reportsError ? (
                <p className="error" role="alert">
                  {reportsError} <button type="button" onClick={() => { focusTitle(); loadReports() }}>Try again</button>
                </p>
              ) : null}
              {reports ? <Reports creatures={reports} onChange={loadReports} onOpen={openShared} /> : reportsError ? null : <p className="mute">{reports === null ? 'Only an admin can see reports.' : 'Loading…'}</p>}
            </div>
          ) : id ? (
            <Creature key={id} id={id} titleActions={actions} onChanged={changed} onDeleted={(gone) => { setCreatures((l) => l && l.filter((c) => c.id !== gone)); go() }} onOpenShared={openShared} />
          ) : (
            <Start onCreate={create} onBuild={build} onOpenShared={openShared} />
          )}
        </main>
      )}
    </>
  )
}
