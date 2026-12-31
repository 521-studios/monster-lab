import { useEffect, useRef, useState } from 'react'
import { creatureLevel } from '@521studios/pfsrd2-display'
import { errorMessage } from '../api/errors.js'
import { EDITIONS } from '../roadmaps.js'
import { changeLabel } from '../replay.js'
import Popup from './Popup.jsx'

const minus = (n) => String(n).replace('-', '−')
const list = new Intl.ListFormat('en-GB')

// The creature's other edition, and what switching to it would do.
// find() gives { to: the entry there, edition, all, lost, stays }: see ../edition.js. ready: whether it can run yet.
export default function EditionDialog({ base, edition, printed, ready, find, onSwitch, onClose }) {
  const [found, setFound] = useState(null)
  const [error, setError] = useState(null)
  const [tries, setTries] = useState(0)
  const latest = useRef()
  latest.current = find
  useEffect(() => {
    if (!ready) return
    let alive = true
    setFound(null)
    setError(null)
    latest.current().then((f) => alive && setFound(f), (e) => alive && setError(e))
    return () => {
      alive = false
      setFound(null)
    }
  }, [ready, tries])

  const name = EDITIONS[edition]
  const { to, all, lost, stays } = (ready && found) || {} // not while something is being saved: it may not hold after that
  const [source] = to?.sources ?? []
  const book = source && `${source.name}${source.page ? ` pg. ${source.page}` : ''}`
  const levels = to && [creatureLevel(to), creatureLevel(base)]
  return (
    <Popup name="Edition" onClose={onClose}>
      <div role="status">
        {to ? (
          <>
            <p>In the {edition} rules this is {to.name === base.name ? (book ? `on ${book}` : 'under the same name') : <><b>{to.name}</b>{book ? `, ${book}` : ''}</>}.</p>
            {levels[0] !== levels[1] ? <p>In the book it's Creature {minus(levels[0])} there, not {minus(levels[1])}.</p> : null}
            {all.length && !lost.length ? <p>{all.length === 1 ? 'Your change carries' : `${all.length === 2 ? 'Both' : `All ${all.length}`} of your changes carry`} over.</p> : null}
            {lost.length ? (
              <>
                <p>
                  {all.length === 1 ? "Your change doesn't fit. It stays" : `${all.length - lost.length || 'None'} of your ${all.length} changes ${all.length - lost.length === 1 ? 'carries' : 'carry'} over. ${lost.length === 1 ? "This one doesn't fit. It stays" : `These ${lost.length} don't fit. They stay`}`} in your list, switched on but not fully working, and {lost.length === 1 ? 'works' : 'work'} again if you switch back:
                </p>
                <ul>{lost.map((c) => <li key={c[0].id}>{changeLabel(c, printed)}</li>)}</ul>
              </>
            ) : null}
            {stays.length ? <p>{list.format(stays)} {stays.length === 1 ? `stays the ${base.edition} template` : `stay the ${base.edition} templates`}.</p> : null}
          </>
        ) : ready && error ? null : <p className="mute">Checking your changes…</p>}
      </div>
      {ready && error ? <p className="error" role="alert">Couldn't load the {edition} version: {errorMessage(error)}. Nothing has changed.</p> : null}
      {to ? <button type="button" className="primary" onClick={() => onSwitch(found)}>Switch to {name}</button> : null}
      {ready && error ? <button type="button" onClick={() => setTries(tries + 1)}>Try again</button> : null}
    </Popup>
  )
}
