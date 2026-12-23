import { useEffect, useState } from 'react'
import { RANKS } from '../skills.js'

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
