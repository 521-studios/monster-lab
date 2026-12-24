import { useEffect, useRef, useState } from 'react'
import { lab } from '../api/lab.js'
import { errorMessage } from '../api/errors.js'

const day = (at) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' })

// For an admin: the creatures that were reported or are hidden. onChange loads the list again.
export default function Reports({ creatures, onChange, onOpen }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const root = useRef(null)
  const [done, setDone] = useState(null) // { id }: the creature just dealt with
  useEffect(() => {
    // The button may be gone: go to its creature, or the top if that's gone too.
    if (done) (root.current.querySelector(`[data-id="${done.id}"]`) || root.current).focus()
  }, [done])
  const run = async (id, call) => {
    setBusy(true)
    setError(null)
    try {
      await call()
    } catch (e) {
      setError(`That wasn't saved: ${errorMessage(e)}`)
    }
    await onChange()
    setBusy(false)
    setDone({ id }) // drawn together with the new list
  }
  return (
    <section className="start" ref={root} tabIndex={-1} aria-label="Reports">
      <p>Creatures that someone reported, and those you've hidden. Dismissing a report deletes only the report.</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {creatures.length ? null : <p className="mute">Nothing to look at.</p>}
      <ul className="reports">
        {creatures.map((c) => (
          <li key={c.id}>
            <h3 data-id={c.id} tabIndex={-1}>{c.shared && !c.mixed ? <button type="button" className="link" onClick={() => onOpen(c.id)}>{c.name}</button> : c.name}</h3>
            <p className="mute">
              by {c.author_name}
              {c.hidden ? ' · hidden' : ''}
              {!c.shared ? ' · its owner stopped sharing it' : c.mixed ? ' · only its owner can see it now' : ''}
            </p>
            {c.reports.map((r) => (
              <div className="report" key={r.id}>
                <p>
                  {r.reason} <small>{day(r.at)}</small>
                </p>
                <button type="button" disabled={busy} aria-label={`Dismiss this report of ${c.name}: ${r.reason}`} onClick={() => run(c.id, () => lab.dismiss(c.id, r.id))}>Dismiss</button>
              </div>
            ))}
            <button type="button" className={c.hidden ? '' : 'danger'} disabled={busy} aria-label={`${c.hidden ? 'Unhide' : 'Hide'} ${c.name}`} onClick={() => run(c.id, () => lab.hide(c.id, !c.hidden))}>
              {c.hidden ? 'Unhide' : 'Hide from the community'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
