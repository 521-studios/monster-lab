import { useState } from 'react'
import { idOf } from '../ids.js'
import { isAlignment } from '../items.js'
import { Editions, OtherEdition, tidy, useSearch } from './form.jsx'

// Finds a published trait, or takes the GM's own. has(name) says what is there already. nameOf(text) is the part of
// what's typed that names the trait, spelled(text) how one of the GM's is spelled. onPick(row, text) gets a row, or only
// { name }. children is shown until something is typed.
export function TraitSearch({ edition, settled, has, nameOf = (text) => text, spelled = nameOf, onPick, children }) {
  const [q, setQ] = useState('')
  const text = tidy(q)
  const name = nameOf(text)
  const [from, setFrom] = useState(edition)
  const { found, error } = useSearch('traits', name, from)
  const rows = text ? found.rows.filter((t) => !has(t.name) && !(from === 'remastered' && isAlignment(t.name))) : []
  const same = (t) => t.name.toLowerCase() === name.toLowerCase()
  return (
    <div className="picker">
      <input type="search" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} placeholder="Find a trait, or type your own" aria-label="Find a trait, or type your own" />
      <Editions own={edition} value={from} onChange={setFrom} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {text ? (
        <ul>
          {rows.map((t) => (
            <li key={idOf(t)}>
              <button type="button" disabled={!settled} onClick={() => onPick(t, text)}>
                <b>{t.name}</b> <OtherEdition own={edition} value={from} /> <small className="about">{t.about}</small>
              </button>
            </li>
          ))}
          {has(name) ? <li><p>It already has “{name}”.</p></li> : found.q === name && rows.some(same) ? null : (
            <li><button type="button" disabled={!settled} onClick={() => onPick({ name: spelled(text) }, text)}>Add “{spelled(text)}”</button></li>
          )}
        </ul>
      ) : children}
    </div>
  )
}
