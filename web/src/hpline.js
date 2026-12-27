// What sits on the HP line after the number: "fast healing 10", "regeneration 25 (deactivated by fire)".
import { part, valueAt } from './numbers.js'
import { refOf } from './ids.js'
import { rulesOf } from './strikes.js'

const lower = (s) => s.toLowerCase()
const UNDEAD = ['negative healing', 'void healing'] // one ability, renamed by the remaster
const same = (a, b) => lower(a) === lower(b) || [a, b].every((n) => UNDEAD.includes(lower(n)))

// The entry of that name on one HP line, if it's there. list is the line's path or section.
export const entryNamed = (creature, list, name) => (valueAt(creature, list) || []).find((e) => same(e.name, name))
// The common ones that it lacks, by the edition's names.
export const commonFor = (creature, list, edition) => ['fast healing', 'regeneration', edition === 'legacy' ? 'negative healing' : 'void healing'].filter((n) => !entryNamed(creature, list, n))
export const needsAmount = (name) => ['fast healing', 'regeneration'].includes(lower(name))

// The words in brackets. A regeneration's say what stops it, so only that is typed.
const STOPS = /^deactivated by(\s+|$)/i
const printed = ({ modifiers = [] }) => modifiers.map((m) => m.name).join(', ')
export function wordsLabel(item) {
  const now = printed(item)
  if (lower(item.name) === 'regeneration' && (!now || STOPS.test(now))) return 'Deactivated by'
  return lower(item.name) === 'fast healing' ? 'Only when' : 'In brackets'
}
export const wordsHint = (label) => ({ 'Deactivated by': 'optional, such as “fire or acid”', 'Only when': 'optional, such as “while underwater”' }[label] || 'optional')
export const wordsOf = (item) => (wordsLabel(item) === 'Deactivated by' ? printed(item).replace(STOPS, '') : printed(item))
function written(label, text) {
  const words = text.trim().replace(/\s+/g, ' ').replace(/^\(([^()]*)\)$/, '$1').trim()
  if (label !== 'Deactivated by') return words
  const what = words.replace(STOPS, '')
  return what && `deactivated by ${what}`
}
const notes = (words) => (words ? [part('modifier', { name: words })] : [])

// Whether an entry's box has a field for them. was is the entry as published, if it was: words that are emptied
// can be typed again. Without rules of its own, it's the GM's, if it wasn't published.
export const takesWords = (item, was) => needsAmount(item.name) || Boolean(printed(item) || (was ? printed(was) : !item.universal_monster_ability))

// The step that adds an entry. row is its published ability, from api/pfsrd2.js, or null.
export function addEntry(section, { name, value, words = '' }, row) {
  const modifiers = notes(written(wordsLabel({ name }), words))
  const item = part('ability', { name, ability_type: 'automatic', ...(value === undefined ? {} : { value }), ...(modifiers.length ? { modifiers } : {}), ...(row ? { universal_monster_ability: rulesOf(row) } : {}) })
  return { kind: 'add', params: { section, item, ...(row ? { from: refOf(row) } : {}) } }
}
// The params that change its words, or null if they're as they were. from is what the field had last, which may not be on item yet.
export function changeWords(target, item, text, from = wordsOf(item)) {
  const [was, now] = [from, text].map((t) => written(wordsLabel(item), t))
  const say = (words) => (words ? `(${words})` : 'no brackets')
  return was === now ? null : { target: `${target}/modifiers`, name: item.name, was: say(was), now: say(now), value: notes(now) }
}
