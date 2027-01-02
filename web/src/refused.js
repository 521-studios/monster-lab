import { stepLabel } from './replay.js'

// A change the API refused, in words for its person to copy: its line in the list of changes,
// then the names, text and numbers in it that the line leaves out.
const OURS = /^(id|v|lab_id|on|kind|type|subtype|section|target|replaces|from|links|alt|html|version|schema_version|base|copy_of|copied|credits|edition)$|(?<!damage)_type$|_id$|^aonid$|^game-/
function words(v, key) {
  if (typeof v === 'string') return [v.trim()]
  if (typeof v === 'number') return [`${key.replaceAll('_', ' ')}: ${v}`]
  if (Array.isArray(v)) return v.flatMap((x) => words(x, key))
  return Object.entries(v ?? {}).flatMap(([k, x]) => (OURS.test(k) ? [] : words(x, k)))
}
const guess = (p) => (p.amount !== undefined ? 'bonus' : p.item ? 'add' : 'set') // an edit sends no kind
export function wordsIn(body) {
  if (body?.steps) return body.steps.flatMap(wordsIn)
  if (!body?.params) return [...new Set(words(body))].filter(Boolean)
  const line = stepLabel({ kind: guess(body.params), on: true, ...body })
  const more = words({ item: body.params.item, value: body.params.value })
  return [line, ...new Set(more)].filter((w, i) => w && (!i || !line.includes(w)))
}
