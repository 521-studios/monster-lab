import { useEffect, useRef, useState } from 'react'
import { checkSession, completeLogin, getAccessToken, getUser, login, logout, onUserChange, takeSignedOut, trySilentLogin, userinfoEmail } from './auth/oidc.js'
import { isNoSession } from './auth/sso.js'
import { setTokenProvider } from './api/token.js'
import { lab } from './api/lab.js'
import { errorMessage } from './api/errors.js'
import BrandBand from './components/BrandBand.jsx'
import Creature from './components/Creature.jsx'
import CreatureList from './components/CreatureList.jsx'
import Menu from './components/Menu.jsx'
import Start from './components/Start.jsx'

setTokenProvider(getAccessToken)

const idInURL = () => new URLSearchParams(window.location.search).get('c')

// Signs in (or tries to, silently) and resolves to the user, or null when signed
// out. Never resolves when it's on its way to the sign-in page.
async function boot() {
  if (window.location.pathname === '/auth/callback') {
    let back = ''
    try {
      back = (await completeLogin()).state || ''
    } catch (e) {
      if (!isNoSession(e)) throw e
      back = e.state || '' // keep the creature's link for after they sign in
    } finally {
      window.history.replaceState({}, '', `/${back}`)
    }
    return getUser()
  }
  await checkSession()
  if (await trySilentLogin()) return new Promise(() => {})
  return getUser()
}

export default function App() {
  const [user, setUser] = useState(undefined) // undefined: still finding out
  const [email, setEmail] = useState(null)
  const [signedOut] = useState(takeSignedOut)
  const [creatures, setCreatures] = useState(null)
  const [id, setId] = useState(idInURL)
  const [error, setError] = useState(null)
  const [listError, setListError] = useState(null)
  const [listTry, setListTry] = useState(0)
  const [actions, setActions] = useState(null) // where the open creature puts its title bar buttons
  const booted = useRef(false)

  useEffect(() => {
    if (!booted.current) {
      booted.current = true
      boot().then(
        (u) => {
          setId(idInURL()) // the callback put the creature back in the address
          setUser(u)
        },
        (e) => {
          setError(`Sign-in failed: ${errorMessage(e)}`)
          setUser(null)
        },
      )
    }
    const onPop = () => setId(idInURL())
    window.addEventListener('popstate', onPop)
    const off = onUserChange(setUser)
    return () => {
      window.removeEventListener('popstate', onPop)
      off()
    }
  }, [])

  const sub = user?.profile?.sub
  useEffect(() => {
    setCreatures(null)
    setEmail(null)
    setListError(null)
    if (!sub) return
    let alive = true
    userinfoEmail(user.access_token).then((e) => alive && setEmail(e), () => {}) // the menu does without it
    lab.list().then(
      // Keep one made while this loaded.
      (l) => alive && setCreatures((had) => [...(had || []).filter((c) => !l.some((x) => x.id === c.id)), ...l]),
      (e) => alive && setListError(`Couldn't load your creatures: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [sub, listTry])

  const open = (next) => {
    if (next !== idInURL()) window.history.pushState({}, '', next ? `/?c=${encodeURIComponent(next)}` : '/')
    setId(next)
    setError(null)
  }
  // The list is newest first, and a changed creature is the newest.
  const changed = (c) => setCreatures((l) => [c, ...(l || []).filter((x) => x.id !== c.id)])
  const create = async (r) => {
    const c = await lab.create({ name: `Altered ${r.name}`, base: { game_id: r.game_id, version: r.current_schema_version } })
    changed(c)
    open(c.id)
  }

  const name = creatures?.find((c) => c.id === id)?.name
  useEffect(() => {
    document.title = name ? `${name} · Monster Lab` : 'Monster Lab'
  }, [name])

  const list = <CreatureList creatures={creatures || []} current={id} onOpen={open} onNew={() => open(null)} />
  return (
    <>
      <div className="top">
        <BrandBand signedIn={Boolean(user)} email={email} onSignOut={logout} />
        {user ? (
          <div className="title-bar">
            <Menu heading="h2" label={`${name || 'New creature'}. Switch creature`} trigger={name || 'New creature'}>
              {list}
            </Menu>
            <div className="actions" ref={setActions} />
          </div>
        ) : null}
      </div>
      {error ? <p className="error page-note" role="alert">{error}</p> : null}
      {listError ? (
        <p className="error page-note" role="alert">
          {listError} <button type="button" onClick={() => setListTry(listTry + 1)}>Try again</button>
        </p>
      ) : null}
      {user === undefined ? (
        <p className="page-note mute">Loading…</p>
      ) : !user ? (
        <main className="page-note">
          <h2>Change a creature, or make it your own</h2>
          <p>Start from any published monster or NPC, add templates such as Elite or Skeleton, and keep the result.</p>
          {signedOut ? <p>You're signed out of every 521 app in this browser.</p> : null}
          <button type="button" className="primary" onClick={login}>Sign in</button>
        </main>
      ) : (
        <main className="columns">
          <nav className="panel" aria-label="Your creatures">
            <h2>Creatures</h2>
            {creatures || listError ? list : <p className="mute">Loading…</p>}
          </nav>
          {id ? <Creature key={id} id={id} titleActions={actions} onChanged={changed} onDeleted={(gone) => { setCreatures((l) => l && l.filter((c) => c.id !== gone)); open(null) }} /> : <Start onCreate={create} />}
        </main>
      )}
    </>
  )
}
