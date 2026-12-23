import { useEffect, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'

const COMMON = ['Elite', 'Weak'] // listed first

// The list for an edition also has the other's templates that this one has no version of.
// only: leave those out, so a creature built from scratch keeps to one licence.
export default function TemplatePicker({ edition, only, onPick, onClose }) {
  const [all, setAll] = useState(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState(null)
  useEffect(() => {
    let alive = true
    pfsrd2.templates(edition).then(
      (t) => alive && setAll([...t.filter((x) => COMMON.includes(x.name)), ...t.filter((x) => !COMMON.includes(x.name))]),
      (e) => alive && setError(`Couldn't load the templates: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [edition])
  const hits = all?.filter((t) => (!only || t.edition === edition) && t.name.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="picker" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a template" aria-label="Find a template" />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!all && !error ? <p className="mute">Loading…</p> : null}
      {hits && !hits.length ? <p>No template matches “{q}”.</p> : null}
      <ul>
        {hits?.map((t) => (
          <li key={t.game_id}>
            <button type="button" onClick={() => onPick(t)}>
              <b>{t.name}</b> <small>{t.source}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
