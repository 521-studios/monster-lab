import { useEffect, useState } from 'react'
import { EDITIONS, ROAD_MAPS, roadMapName } from '../roadmaps.js'

// What a creature built from scratch starts from. Each choice saves as it's made. onEdit
// runs its function later.
// locked: a template or a published weapon is on the creature, and each belongs to one edition.
export default function RoadMap({ params, locked, onEdit }) {
  const [shown, setShown] = useState(params) // what was picked, until it's saved
  useEffect(() => setShown(params), [params])
  const { road_map: map, toughness } = shown
  const pick = (key) => ({ target: { value } }) => {
    const change = ({ [key]: _, ...p }) => (value ? { ...p, [key]: value } : p)
    setShown(change)
    onEdit(change)
  }
  const keys = ROAD_MAPS.map(([key]) => key)
  return (
    <>
      <p>Every number starts here.</p>
      <label className="field">
        Road map
        <select value={map} onChange={pick('road_map')}>
          {(keys.includes(map) ? keys : [...keys, map]).map((k) => <option key={k} value={k}>{roadMapName(k)}</option>)}
        </select>
      </label>
      <label className="field">
        Hit Points
        <select value={toughness ?? ''} onChange={pick('toughness')}>
          <option value="">As in road map</option>
          <option value="high">High</option>
          <option value="moderate">Moderate</option>
          <option value="low">Low</option>
        </select>
      </label>
      <label className="field">
        Edition
        <select value={shown.edition ?? 'remastered'} disabled={locked} aria-describedby="edition-note" onChange={pick('edition')}>
          {EDITIONS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
      </label>
      <p id="edition-note" className="mute">
        {locked ? 'Delete its templates and published weapons to change the edition: each belongs to one.' : 'It decides which templates and weapons you can add, and the licence if you share.'}
      </p>
    </>
  )
}
