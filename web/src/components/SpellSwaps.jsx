import { useEffect, useId, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { rankName, spellsByRank, spellsFor } from '../choices.js'

// Swaps a creature's spells for ones with a trait, at the same rank. creature is as it was
// before the template. value: [{ from, replacement_game_id }]; onSave takes a change to it.
export default function SpellSwaps({ creature, trait, edition, value, onSave }) {
  const [found, setFound] = useState(null) // { edition: spells }
  const [error, setError] = useState(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const id = useId()
  const first = useRef(null)
  useEffect(() => {
    let alive = true
    // The templates that swap spells are all remastered, so a legacy creature gets those spells too.
    const editions = [...new Set([edition, 'remastered'])]
    Promise.all(editions.map(async (e) => [e, await pfsrd2.spells(trait, e)])).then(
      (all) => alive && setFound(Object.fromEntries(all)),
      (e) => alive && setError(`Couldn't load the ${trait} spells: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [trait, edition])

  const ranks = spellsByRank(creature)
  const all = Object.values(found || {}).flat()
  const nameOf = (gameId) => all.find((s) => s.game_id === gameId)?.name.toLowerCase() || (found ? 'another spell' : '…')
  const left = ranks
    .map((r) => ({ ...r, spells: r.spells.filter((s) => !value.some((w) => w.from === s.name)) }))
    .filter((r) => r.spells.length)
  const rank = left.find((r) => r.spells.some((s) => s.name === from))?.rank
  const fits = rank === undefined ? [] : Object.entries(found || {}).map(([e, spells]) => [e, spellsFor(rank, spells)]).filter(([, spells]) => spells.length)
  const save = (change) => {
    onSave(change)
    setFrom('')
    setTo('')
    first.current?.focus()
  }

  if (!ranks.length && !value.length) return <p className="mute">It has no spells to swap.</p>
  return (
    <div className="swaps">
      {value.length ? (
        <ul>
          {value.map((w) => (
            <li key={w.from}>
              <span>{w.from} → {nameOf(w.replacement_game_id)}</span>
              <button type="button" aria-label={`Undo the swap of ${w.from}`} onClick={() => save((now) => now.filter((x) => x.from !== w.from))}>Undo</button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="field">
        <label htmlFor={`${id}from`}>Swap</label>
        <select id={`${id}from`} ref={first} value={from} onChange={(e) => { setFrom(e.target.value); setTo('') }}>
          <option value="">{left.length ? 'Choose a spell' : 'Every spell is swapped'}</option>
          {left.map((r) => (
            <optgroup key={r.rank} label={rankName(r.rank)}>
              {r.spells.map((s) => (
                <option key={s.name} value={s.name} disabled={s.mixed}>{s.name}{s.mixed ? ' (at several ranks, so it can’t be swapped)' : ''}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {from ? (
        <>
          <div className="field">
            <label htmlFor={`${id}to`}>For</label>
            <select id={`${id}to`} value={to} disabled={!fits.length} onChange={(e) => setTo(e.target.value)}>
              <option value="">{fits.length ? `Choose ${/^[aeiou]/.test(trait) ? 'an' : 'a'} ${trait} spell` : found ? `No ${trait} spells at this rank` : error ? 'Not loaded' : 'Loading…'}</option>
              {fits.map(([e, spells]) => (
                <optgroup key={e} label={`${rankName(rank)}, ${e}`}>
                  {spells.map((s) => (
                    <option key={s.game_id} value={s.game_id}>{label(s, spells)}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <button type="button" disabled={!to} onClick={() => save((now) => [...now.filter((w) => w.from !== from), { from, replacement_game_id: to }])}>Swap it</button>
        </>
      ) : null}
    </div>
  )
}

// A focus spell says so, and two printings of one spell name their books.
function label(s, spells) {
  const notes = [s.attrs?.traits?.includes('Focus') && 'focus spell', spells.some((x) => x !== s && x.name === s.name) && s.source].filter(Boolean)
  return `${s.name.toLowerCase()}${notes.length ? ` (${notes.join(', ')})` : ''}`
}
