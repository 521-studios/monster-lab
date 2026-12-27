// What the boxes that add things share.
import { useEffect, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { EDITIONS } from '../roadmaps.js'

export const tidy = (s) => s.trim().replace(/\s+/g, ' ')
export const Field = ({ label, hint, children }) => <label className="item-field"><span>{label}{hint ? <small className="mute"> {hint}</small> : null}</span>{children}</label>
export const Send = ({ children, disabled }) => <button type="submit" className="primary" disabled={disabled}>{children}</button>
export const form = (send) => ({ className: 'item-form', autoComplete: 'off', onSubmit: (e) => { e.preventDefault(); send() } })

// A field that saves as it's left. now is what the stat block has, and settled that nothing is being saved.
// send returns false if that comes to no change.
// { text: what it shows, save: send(text) if it isn't what was saved last, or null to drop it; input: its props }.
export function useTyped(now, settled, send) {
  const [text, setText] = useState(null) // as typed, until it's saved
  const sent = useRef(null) // saved, but maybe not shown yet
  useEffect(() => { if (settled) sent.current = null }, [settled, now]) // shown by now, or it failed
  const save = (to) => {
    const was = sent.current ?? now
    setText(null)
    if (to === null || tidy(to) === was) return
    if (send(tidy(to), was) !== false) sent.current = tidy(to)
  }
  const latest = useRef(null)
  latest.current = () => save(text)
  useEffect(() => () => latest.current(), []) // Escape closes the box without leaving the field
  const shown = text ?? sent.current ?? now
  return { text: shown, save, input: { value: shown, autoCapitalize: 'none', onChange: (e) => setText(e.target.value), onBlur: () => save(text), onKeyDown: (e) => { if (e.key === 'Enter') save(text) } } }
}

// Names to choose with one tap. note(name) says more about one, or nothing.
export const Picks = ({ label, names, disabled, note, onPick }) =>
  names.length ? (
    <div className="picks" role="group" aria-label={label}>
      {names.map((name) => <button type="button" key={name} disabled={disabled} onClick={() => onPick(name)}>{name}{note?.(name) ? <small> {note(name)}</small> : null}</button>)}
    </div>
  ) : null

// Which edition a search looks in. own is the creature's. It starts there each time a search
// opens, so nobody mixes the two by accident. toSharing is there if the creature is shared:
// then it can't take the other edition's content, and that takes the GM to Sharing.
export const Editions = ({ own, value, onChange, toSharing }) => (
  <>
    <div className="editions" role="group" aria-label="Edition">
      {Object.entries(EDITIONS).map(([k, name]) => <button type="button" key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{name}</button>)}
    </div>
    {value !== own && toSharing ? <p role="status">This creature is shared, so it can't take {EDITIONS[value]} content. <button type="button" className="link" onClick={toSharing}>Stop sharing</button> it first.</p> : null}
  </>
)
// Marks a result that isn't of the creature's own edition.
export const OtherEdition = ({ own, value }) => (value === own ? null : <small>{EDITIONS[value]}</small>)

// Searches the published rules as the GM types. what is a search in api/pfsrd2.js.
// { found: { q: what rows are for, rows }, error }.
const NONE = { q: '', rows: [] }
export function useSearch(what, text, edition) {
  const [found, setFound] = useState(NONE)
  const [error, setError] = useState(null)
  useEffect(() => {
    setError(null)
    if (!text) return
    let alive = true
    const timer = setTimeout(() => {
      pfsrd2[what](text, edition).then(
        (rows) => alive && setFound({ q: text, edition, rows }),
        (e) => alive && setError(`Couldn't search the ${what}: ${errorMessage(e)}. You can still ${what === 'traits' ? 'type' : 'write'} your own.`),
      )
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [what, text, edition])
  return { found: found.edition === edition ? found : NONE, error }
}
// The same, looking in the other edition too when this one has nothing of that name:
// { rows, others: that edition's, elsewhere: which it is, looked: both have answered, error }.
export function useBoth(what, text, edition) {
  const { found, error } = useSearch(what, text, edition)
  const named = (r) => r.name.toLowerCase().includes(text.toLowerCase())
  const miss = Boolean(text) && found.q === text && !found.rows.some(named)
  const elsewhere = Object.keys(EDITIONS).find((k) => k !== edition)
  const other = useSearch(what, miss ? text : '', elsewhere)
  const answered = other.found.q === text
  return { rows: text ? found.rows : [], others: miss && answered ? other.found.rows.filter(named) : [], elsewhere, looked: Boolean(text) && found.q === text && (!miss || answered || Boolean(other.error)), error }
}
