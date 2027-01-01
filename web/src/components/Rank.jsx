import { useEffect, useState } from 'react'
import { RANKS, hasSkill, loreNamed } from '../skills.js'
import { Field, useTyped } from './form.jsx'

// A skill's rank, or Perception's. now is rankOf's. Saves as it's chosen.
export default function Rank({ now, settled, onChoose }) {
  const [chosen, setChosen] = useState(null) // until it's shown
  useEffect(() => {
    if (settled) setChosen(null)
  }, [settled])
  return (
    <>
      <label className="field">
        Rank
        <select value={chosen ?? now.rank} aria-describedby="rank-note" onChange={(e) => { setChosen(e.target.value); onChoose(e.target.value) }}>
          {RANKS.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
        </select>
      </label>
      <p id="rank-note" className="mute">{now.usual && !chosen ? "Usual at its level; the stat block doesn't say. " : ''}A new rank changes the number.</p>
    </>
  )
}

// What a Lore is about. Saved as it's left.
export function LoreName({ creature, now, settled, onChange }) {
  const taken = (to) => to.toLowerCase() !== now.toLowerCase() && hasSkill(creature, to)
  const field = useTyped(now, settled, (text) => { const to = loreNamed(text); if (!to || to === now || taken(to)) return false; onChange(to) })
  const to = loreNamed(field.text)
  return (
    <div className="item-form">
      <Field label="Name"><input {...field.input} autoCapitalize="words" maxLength={60} aria-describedby="lore-note" /></Field>
      <p id="lore-note" className="mute" role="status">{taken(to) ? `It already has ${to}.` : ''}</p>
    </div>
  )
}
