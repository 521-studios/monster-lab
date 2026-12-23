import { useState } from 'react'
import { levelOf } from '../numbers.js'
import { toAdd, usualRank } from '../skills.js'

export default function SkillPicker({ creature, onPick, onClose }) {
  const [q, setQ] = useState('')
  const rank = usualRank('skill', levelOf(creature))
  const found = toAdd(creature, q)
  return (
    <div className="picker" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <input type="search" autoFocus value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} placeholder="Find a skill, or name a Lore" aria-label="Find a skill, or name a Lore" aria-describedby="skill-rank" />
      <p id="skill-rank" className="mute">Added as {rank}, the usual rank at its level. Then change it as you like.</p>
      {found.length ? null : <p>{/^\s*(lore\s*)?$/i.test(q) ? `${q.trim() ? '' : 'It has every skill. '}Name a Lore, such as Sailing Lore.` : `It already has “${q.trim()}”.`}</p>}
      <ul>
        {found.map(({ name, attribute }) => (
          <li key={name}>
            <button type="button" onClick={() => onPick({ skill: name, rank })}>
              <b>{name}</b> <small>{attribute}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
