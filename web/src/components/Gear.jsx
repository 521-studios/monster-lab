import { useEffect, useMemo, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { gearStep, kindOf, mainOf, plainItem, previewGear, previewOff, sameItem, wornBy } from '../gear.js'
import { idOf } from '../ids.js'
import Fittings from './Fittings.jsx'
import { Editions, OtherEdition, tidy, useSearch } from './form.jsx'

// Finds the published entry of each armor and shield a creature has, for the engine to take
// its numbers off again: null until that's known, then { entry, slot, row }[]. row is null
// if there is none, and { error } if it couldn't be asked for. What only seems to be armor is left out.
function useWorn(creature) {
  const key = JSON.stringify(wornBy(creature).map(({ entry, link }) => [entry.lab_id, link['game-obj'], link.aonid]))
  const [found, setFound] = useState(null)
  useEffect(() => {
    let alive = true
    Promise.all(wornBy(creature).map(async (w) => ({ ...w, row: await pfsrd2.linked(w.link).catch((error) => ({ error })) }))).then(
      (all) => alive && setFound({ key, all: all.filter(({ entry, row }) => !row?.item || sameItem(entry, row.item)) }),
    )
    return () => {
      alive = false
    }
  }, [key])
  return found?.key === key ? found.all : null
}

// Why the armor or shield a creature has can't be swapped or taken off by the Lab. onAC opens AC.
const Unknown = ({ worn, onAC }) =>
  worn.row?.error ? <p className="error" role="alert">Couldn't look up its {worn.entry.name}: {errorMessage(worn.row.error)}. Close this and try again.</p> : (
    <p>{worn.entry.name[0].toUpperCase() + worn.entry.name.slice(1)} isn't in the published rules, so it can't be swapped. Change <button type="button" className="link" onClick={onAC}>AC</button> by hand.</p>
  )

// Searches armor and shields, each with what it would change on this creature. swap: what
// useWorn found, to swap that for another of its kind. onStrike(text) opens the search for weapons.
export function GearSearch({ creature, edition, settled, swap, onAdd, onAC, onStrike }) {
  const only = swap?.slot
  const [q, setQ] = useState('')
  const [from, setFrom] = useState(edition)
  const text = tidy(q)
  const worn = useWorn(creature)
  const { found, error } = useSearch('gear', text, from)
  const rows = useMemo(
    () => found.rows.gear?.filter(({ item }) => !only || kindOf(item) === only).map((r) => {
      const old = swap || mainOf(worn || [], kindOf(r.item))
      const stuck = old && !old.row?.item
      return { ...r, old, stuck, ...(stuck || !worn ? {} : previewGear(creature, r, old, worn)) }
    }) || [],
    [found, creature, worn, swap, only],
  )
  const stuck = [...new Set(rows.filter((r) => r.stuck).map((r) => r.old))]
  const find = `Find ${{ armor: 'armor', shield: 'a shield' }[only] ?? 'armor or a shield'}`
  return (
    <div className="picker">
      <input type="search" autoFocus value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder={find} aria-label={only ? find : `${find}, or type an item`} />
      <Editions value={from} onChange={setFrom} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {stuck.map((w) => <Unknown key={w.entry.lab_id} worn={w} onAC={onAC} />)}
      {text ? (
        <ul>
          {rows.map((r) => (
            <li key={idOf(r)}>
              <button type="button" disabled={!settled || !worn || r.stuck || Boolean(r.refused)} onClick={() => onAdd(gearStep(r, r.old, worn))}>
                <b>{r.name}</b> <OtherEdition own={edition} row={r} />
                {r.old && !only && !r.refused && !r.stuck ? <small> in place of {r.old.entry.name}</small> : null}
                <small className="about">{r.refused || r.text || (r.stuck ? "can't be swapped in" : '…')}</small>
              </button>
            </li>
          ))}
          {!only && found.q === text && found.rows.weapon ? (
            <li><p>{found.rows.weapon} is a weapon: <button type="button" className="link" onClick={() => onStrike(text)}>add it from + Strike</button></p></li>
          ) : null}
          {only ? (found.q === text && !rows.length ? <li><p>No published {only} matches “{text}”.</p></li> : null) : (
            <li><button type="button" disabled={!settled} onClick={() => onAdd(plainItem(text))}>Add “{text}”<small className="about">a plain item, with no numbers</small></button></li>
          )}
        </ul>
      ) : null}
    </div>
  )
}

// What can be done with something on the Items line: armor and shields can be swapped, or
// taken off with their numbers. onTakeOff({ entry, row }, all it wears) does that; onRemove() takes only the words.
// Its runes can be changed too, unless print has something else in its line, which that would lose. flush, onRunes: as Fittings has them.
export function GearItem({ entry, creature, edition, settled, flush, onRunes, onSwap, onTakeOff, onRemove, onAC }) {
  const [open, setOpen] = useState(null) // 'swap' or 'runes'
  const linked = wornBy(creature).some((w) => w.entry.lab_id === entry.lab_id)
  const all = useWorn(creature)
  const worn = all?.find((w) => w.entry.lab_id === entry.lab_id)
  if (linked && !all) return <p className="mute">Loading…</p>
  if (open === 'swap' && worn) return <GearSearch creature={creature} edition={edition} settled={settled} swap={worn} onAdd={onSwap} onAC={onAC} />
  const known = worn?.row?.item
  if (open === 'runes' && known) return <Fittings {...{ worn, all, creature, settled, flush, onSave: onRunes }} />
  return (
    <>
      {worn && !known ? <Unknown worn={worn} onAC={onAC} /> : null}
      {known ? <button type="button" className="quiet swap" onClick={() => setOpen('swap')}>Swap it</button> : null}
      {known && !entry.attached && !entry.differs ? <button type="button" className="quiet swap" onClick={() => setOpen('runes')}>Runes and material</button> : null}
      {worn?.row?.error ? null : <button type="button" className="quiet remove" disabled={!settled} onClick={() => (known ? onTakeOff(worn, all) : onRemove())}>Remove</button>}
      {known ? <p className="mute off">{previewOff(creature, worn, all)}</p> : null}
      {worn && !worn.row ? <p className="mute">Removing it leaves the numbers as they are.</p> : null}
    </>
  )
}
