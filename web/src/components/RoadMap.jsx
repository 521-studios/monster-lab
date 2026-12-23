import { ROAD_MAPS, roadMapName } from '../roadmaps.js'

// What a creature built from scratch starts from. Each choice saves as it's made. onEdit
// runs its function later, when the select may be back on the old value.
export default function RoadMap({ params, onEdit }) {
  const { road_map: map, toughness } = params
  const pick = (key) => ({ target: { value } }) => onEdit(({ [key]: _, ...p }) => (value ? { ...p, [key]: value } : p))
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
          <option value="">As the road map says</option>
          <option value="high">High</option>
          <option value="moderate">Moderate</option>
          <option value="low">Low</option>
        </select>
      </label>
    </>
  )
}
