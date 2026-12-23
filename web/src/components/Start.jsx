import { useEffect, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'

const minus = (n) => String(n).replace('-', '−')

const count = ({ total, rows }) => (
  <small>{rows.length < total ? `the first ${rows.length} of ${total}, type more to narrow it` : total}</small>
)

function Rows({ rows, busy, onPick }) {
  return (
    <ul className="cards">
      {rows.map((r) => (
        <li key={r.game_id}>
          <button type="button" disabled={Boolean(busy)} onClick={() => onPick(r)}>
            <b>{r.name}</b>
            <span className="level">{busy === r.game_id ? 'Copying…' : `Creature ${minus(r.level ?? '?')}`}</span>
            <small>
              {r.source}
              {r.edition === 'legacy' ? ', legacy' : ''}
            </small>
          </button>
        </li>
      ))}
    </ul>
  )
}

// Pick a published creature: the Lab makes your own copy straight away.
export default function Start({ onCreate }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState(null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    const t = setTimeout(
      () =>
        pfsrd2
          .startingPoints(q.trim())
          .then((f) => alive && (setFound(f), setError(null)))
          .catch((e) => alive && setError(`Couldn't search: ${errorMessage(e)}`)),
      q ? 250 : 0,
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])

  const pick = async (r) => {
    setBusy(r.game_id)
    setError(null)
    try {
      await onCreate(r)
    } catch (e) {
      setError(`Couldn't copy ${r.name}: ${errorMessage(e)}`)
      setBusy(null)
    }
  }

  return (
    <section className="start">
      <p>Choose a published creature to start from. You get your own copy to change.</p>
      <div className="search-bar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search monsters and NPCs" aria-label="Search monsters and NPCs" />
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {found?.core.rows.length ? (
        <>
          <h3>Good starting points {count(found.core)}</h3>
          <p className="mute">People from NPC Core, made to be adapted</p>
          <Rows rows={found.core.rows} busy={busy} onPick={pick} />
        </>
      ) : null}
      {found?.rest.rows.length ? (
        <>
          <h3>Other creatures {count(found.rest)}</h3>
          <Rows rows={found.rest.rows} busy={busy} onPick={pick} />
        </>
      ) : null}
      {found && !found.core.rows.length && !found.rest.rows.length ? <p>No creature matches “{q}”.</p> : null}
      {!found && !error ? <p className="mute">Loading…</p> : null}
    </section>
  )
}
