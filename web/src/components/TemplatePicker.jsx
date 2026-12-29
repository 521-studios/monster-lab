import { useEffect, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { idOf } from '../ids.js'
import { Editions, OtherEdition } from './form.jsx'

const COMMON = ['Elite', 'Weak'] // listed first

// edition is the creature's, which it looks in first. quiet: it opened by itself on a touch screen, where the
// focus goes to the whole of it, as a keyboard would cover the list.
export default function TemplatePicker({ edition, quiet, toSharing, onPick, onClose }) {
  const [from, setFrom] = useState(edition)
  const [all, setAll] = useState(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState(null)
  const root = useRef(null)
  useEffect(() => { if (quiet) root.current.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    let alive = true
    setAll(null)
    setError(null)
    pfsrd2.templates(from).then(
      (t) => alive && setAll([...t.filter((x) => COMMON.includes(x.name)), ...t.filter((x) => !COMMON.includes(x.name))]),
      (e) => alive && setError(`Couldn't load the templates: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [from])
  // The API adds the other edition's templates that this one has no version of.
  const hits = from !== edition && toSharing ? null : all?.filter((t) => t.edition === from && t.name.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="picker" ref={root} role="group" aria-label="Templates" tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <input type="search" autoFocus={!quiet} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a template" aria-label="Find a template" />
      <Editions own={edition} value={from} onChange={setFrom} toSharing={toSharing} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!all && !error ? <p className="mute">Loading…</p> : null}
      {hits && !hits.length ? <p>No template matches “{q}”.</p> : null}
      <ul>
        {hits?.map((t) => (
          <li key={idOf(t)}>
            <button type="button" onClick={() => onPick(t)}>
              <b>{t.name}</b> <small>{t.type === 'monster_families' ? 'Family, ' : ''}{t.source}</small> <OtherEdition own={edition} value={from} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
