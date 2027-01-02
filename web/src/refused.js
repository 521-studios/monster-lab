import { stepLabel } from './replay.js'

// A change the API refused, in words for its person to copy: its line in the list of changes,
// then the names, text and numbers in it that the line leaves out.
const OURS = /^(id|v|lab_id|on|kind|type|subtype|section|target|replaces|from|links|alt|html|version|schema_version|base|copy_of|copied|credits|edition|index|mode|option|picks|option_indices)$|(?<!damage)_type$|_id$|^aonid$|^game-/
function words(v, key) {
  if (typeof v === 'string') return [v.trim()]
  if (typeof v === 'number') return [`${key.replaceAll('_', ' ')}: ${v}`]
  if (Array.isArray(v)) return v.flatMap((x) => words(x, key))
  return Object.entries(v ?? {}).flatMap(([k, x]) => (OURS.test(k) ? [] : words(x, k)))
}
// The kind of step an edit is to, which it doesn't say.
const kindOf = (p) => (p.amount !== undefined ? 'bonus' : p.by !== undefined ? 'level' : p.road_map ? 'roadmap' : p.rank ? 'training' : p.item ? 'add' : null)
const only = (found) => [...new Set(found)].filter(Boolean)
export function wordsIn(body) {
  const { kind, params, base, steps, name } = body ?? {}
  if (base || steps) return only([...words({ name }), ...(steps ?? []).flatMap(wordsIn)])
  if (!params) return only(words(body))
  const as = kind ?? kindOf(params)
  if (!as) return only(words(params))
  const line = stepLabel({ kind: as, on: true, params })
  return only([line, ...words({ item: params.item, value: params.value }).filter((w) => !line.includes(w))])
}
