import { useEffect, useState } from 'react'
import { lab } from '../api/lab.js'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { ROAD_MAPS } from '../roadmaps.js'
import { idOf } from '../ids.js'

const minus = (n) => String(n).replace('-', '−')

const count = ({ total, rows }) => (
  <small>{rows.length < total ? `the first ${rows.length} of ${total}, type more to narrow it` : total}</small>
)

function Rows({ rows, busy, onPick }) {
  return (
    <ul className="cards">
      {rows.map((r) => (
        <li key={idOf(r)}>
          <button type="button" disabled={Boolean(busy)} onClick={() => onPick(r)}>
            <b>{r.name}</b>
            <span className="level">{busy === idOf(r) ? 'Copying…' : `Creature ${minus(r.level ?? '?')}`}</span>
            <small>
              {r.source}
              {r.edition === 'legacy' ? ', Legacy' : ''}
            </small>
          </button>
        </li>
      ))}
    </ul>
  )
}

// Creatures that others share. Opening one shows its page; it isn't copied.
// alone: nothing else on the page answers the search.
export function Community({ q, alone, onOpen }) {
  const [found, setFound] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let alive = true
    const t = setTimeout(
      () =>
        lab.community(q.trim(), q.trim() ? 100 : 6).then(
          (f) => alive && (setFound({ total: f.total, rows: f.creatures }), setError(null)),
          (e) => alive && setError(`Couldn't load the community's creatures: ${errorMessage(e)}`),
        ),
      q ? 250 : 0,
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])
  if (error) return <p className="error" role="alert">{error}</p>
  if (!found?.rows.length) return found && q && alone ? <p>No community creature matches “{q}”.</p> : null
  return (
    <>
      <h3>From the community {count(found)}</h3>
      <p className="mute">Shared by GMs, to read</p>
      <ul className="cards">
        {found.rows.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c.id)}>
              <b>{c.name}</b>
              <span className="level">Creature {minus(c.level)}</span>
              <small>by {c.author_name}</small>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

// Pick a published creature, or a road map: the Lab makes your own straight away.
export default function Start({ onCreate, onBuild, onOpenShared }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState(null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [makeError, setMakeError] = useState(null) // apart: a search that finishes later clears its own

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

  const make = async (key, call, failed) => {
    setBusy(key)
    setMakeError(null)
    try {
      await call()
    } catch (e) {
      setMakeError(`${failed}: ${errorMessage(e)}`)
      setBusy(null)
    }
  }
  const pick = (r) => make(idOf(r), () => onCreate(r), `Couldn't copy ${r.name}`)

  return (
    <section className="start">
      <p>Choose a published creature to start from, or build one from scratch. It's your own to change.</p>
      <div className="search-bar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search monsters and NPCs" aria-label="Search monsters and NPCs" />
      </div>
      {makeError ? <p className="error" role="alert">{makeError}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {q.trim() ? null : (
        <>
          <h3>Build from scratch</h3>
          <p className="mute">GM Core's road maps fill in the numbers for a level</p>
          <ul className="cards roads">
            {ROAD_MAPS.map(([key, name, line]) => (
              <li key={key}>
                <button type="button" disabled={Boolean(busy)} onClick={() => make(key, () => onBuild(key), `Couldn't build a ${name.toLowerCase()}`)}>
                  <b>{name}</b>
                  {busy === key ? <span className="level">Building…</span> : null}
                  <small>{line}</small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <Community q={q} onOpen={onOpenShared} />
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
      {found && !found.core.rows.length && !found.rest.rows.length ? <p>No published creature matches “{q}”.</p> : null}
      {!found && !error ? <p className="mute">Loading…</p> : null}
    </section>
  )
}
