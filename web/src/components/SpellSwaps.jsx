import { useEffect, useId, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { nth, rankName, rankOfSpell, spellsByRank, spellsFor } from '../choices.js'
import { idOf, sameEntry } from '../ids.js'

// Swaps a creature's spells for ones with a trait, at the same rank. creature is as it was
// before the template. value: [{ from, replacement_entry_id, replacement_game_id }]; onSave takes a change to it.
// Choosing the new spell saves. The menus stay, so choosing again changes that swap: in some
// browsers the arrow keys choose each option they pass, so it saves where they stop.
export default function SpellSwaps({ creature, trait, edition, value, onSave }) {
  const [found, setFound] = useState(null) // { edition: spells }
  const [error, setError] = useState(null)
  const [chosen, setFrom] = useState('')
  const [pick, setPick] = useState(null) // chosen in For, and not saved yet: { from, to, save, ... }
  const id = useId()
  const first = useRef(null)
  useEffect(() => {
    let alive = true
    // The templates that swap spells are all remastered, so a legacy creature gets those spells too.
    const editions = [...new Set([edition, 'remastered'])]
    Promise.all(editions.map(async (e) => [e, await pfsrd2.spellsWith(trait, e)])).then(
      (all) => alive && setFound(Object.fromEntries(all)),
      (e) => alive && setError(`Couldn't load the ${trait} spells: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [trait, edition])

  const ranks = spellsByRank(creature)
  const rankAt = (name) => ranks.find((r) => r.spells.some((s) => s.name.toLowerCase() === name.toLowerCase()))?.rank
  const from = rankAt(chosen) === undefined ? '' : chosen // an earlier change can take the spell away
  const rank = rankAt(from)
  const all = Object.values(found || {}).flat()
  const spellOf = (w) => all.find((s) => sameEntry(s, { entry_id: w.replacement_entry_id, game_id: w.replacement_game_id }))
  const nameOf = (w) => spellOf(w)?.name.toLowerCase() || (found ? 'another spell' : '…')
  const left = ranks
    .map((r) => ({ ...r, spells: r.spells.filter((s) => s.name === from || !value.some((w) => w.from === s.name)) }))
    .filter((r) => r.spells.length)
  const fits = rank === undefined ? [] : Object.entries(found || {}).map(([e, spells]) => [e, spellsFor(rank, spells)]).filter(([, spells]) => spells.length)
  const swap = value.find((w) => w.from === from)
  const saved = swap ? idOf(spellOf(swap) || { entry_id: swap.replacement_entry_id, game_id: swap.replacement_game_id }) : ''
  const to = pick?.from === from ? pick.to : saved
  // The rules API makes swaps in turn, by name, so A to B and then B to C would change both.
  const has = (s) => rankAt(s.name) !== undefined
  const choose = (to) => {
    clearTimeout(pick?.timer)
    if (to === saved && !pick?.saving) return setPick(null) // back where it was
    const next = { from, to }
    next.save = async () => {
      clearTimeout(next.timer)
      if (next.saving) return
      next.saving = true
      try {
        await onSave((now) => {
          const { entry_id, game_id } = all.find((s) => idOf(s) === to) || {}
          const swap = game_id ? [{ from, ...(entry_id ? { replacement_entry_id: entry_id } : {}), replacement_game_id: game_id }] : []
          const i = now.findIndex((w) => w.from === from)
          return i < 0 ? [...now, ...swap] : now.toSpliced(i, 1, ...swap)
        })
      } finally {
        setPick((p) => (p === next ? null : p)) // show what's saved, also when it failed
      }
    }
    next.timer = setTimeout(next.save, 400)
    setPick(next)
  }
  const undo = (name) => {
    onSave((now) => now.filter((w) => w.from !== name))
    if (name === from) setFrom('')
    first.current?.focus()
  }
  // A swap keeps the rank, so the new spell has it too when the old one is gone.
  const rankOf = (w) => {
    const at = rankAt(w.from) ?? rankOfSpell(spellOf(w))
    return at === undefined ? '' : `${at ? nth(at) : 'Cantrip'}: `
  }

  if (!ranks.length && !value.length) return <p className="mute">It has no spells to swap.</p>
  return (
    <div className="swaps">
      {value.length ? (
        <ul>
          {value.map((w) => (
            <li key={w.from} className={rankAt(w.from) === undefined ? 'stale' : undefined}>
              <span>{rankOf(w)}{w.from} → {nameOf(w)}{rankAt(w.from) === undefined ? <b> (it no longer has {w.from}, so undo this)</b> : null}</span>
              <button type="button" aria-label={`Undo the swap of ${w.from}`} onClick={() => undo(w.from)}>Undo</button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {saved ? <p className="mute">Change this swap, or choose another spell.</p> : null}
      <div className="field">
        <label htmlFor={`${id}from`}>Swap</label>
        <select id={`${id}from`} ref={first} value={from} onChange={(e) => setFrom(e.target.value)}>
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
        <div className="field">
          <label htmlFor={`${id}to`}>For</label>
          <select id={`${id}to`} value={to} disabled={!fits.length} onChange={(e) => choose(e.target.value)} onBlur={() => pick?.save()} onKeyDown={(e) => (e.ctrlKey || e.metaKey) && pick?.save() /* before an undo by keyboard */}>
            <option value="">{fits.length ? `Choose ${/^[aeiou]/.test(trait) ? 'an' : 'a'} ${trait} spell` : found ? `No ${trait} spells at this rank` : error ? 'Not loaded' : 'Loading…'}</option>
            {fits.map(([e, spells]) => (
              <optgroup key={e} label={`${rankName(rank)}, ${e}`}>
                {spells.map((s) => (
                  <option key={idOf(s)} value={idOf(s)} disabled={has(s)}>{label(s, spells)}{has(s) ? ' (it has this)' : ''}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  )
}

// A focus spell says so, and two printings of one spell name their books.
function label(s, spells) {
  const notes = [s.attrs?.traits?.includes('Focus') && 'focus spell', spells.some((x) => x !== s && x.name === s.name) && s.source].filter(Boolean)
  return `${s.name.toLowerCase()}${notes.length ? ` (${notes.join(', ')})` : ''}`
}
