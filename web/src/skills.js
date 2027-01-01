// Skills, and Perception, which has a rank like one. The rules are the engine's: a
// training step sets a rank and moves the number, and adds a skill that isn't there.
import { RANKS, SKILL_ATTRIBUTES, defaultRank } from './engine.js'
import { valueAt } from './numbers.js'

export { RANKS }

const PERCEPTION = '/stat_block/senses/perception'
const SKILLS = '/stat_block/statistics/skills'
const same = (a, b) => a?.trim().toLowerCase() === b?.trim().toLowerCase()
const skills = (creature) => valueAt(creature, SKILLS) || []
const capital = (s) => s[0].toUpperCase() + s.slice(1)

// The skill (or 'perception') whose number target is, or null.
export function skillAt(creature, target) {
  if (target === `${PERCEPTION}/value`) return 'perception'
  return target.startsWith(`${SKILLS}/`) ? valueAt(creature, target.replace(/\/value$/, '/name')) ?? null : null
}

const entry = (creature, skill) => (same(skill, 'perception') ? valueAt(creature, PERCEPTION) : skills(creature).find((s) => same(s.name, skill)))
// The lab_id of the skill whose number is shown at path, or undefined.
export const skillIdAt = (creature, path) => (path.startsWith(`${SKILLS}/`) ? valueAt(creature, path.replace(/value$/, 'lab_id')) : undefined)

// Where the display library shows a skill's number, by its name or lab_id, or null if
// the creature hasn't got it.
export function skillPath(creature, skill) {
  const i = creature ? skills(creature).findIndex((s) => s.lab_id === skill || same(s.name, skill)) : -1
  return i < 0 ? null : `${SKILLS}/${i}/value`
}
export const numberOf = (creature, skill) => entry(creature, skill)?.value

export const usualRank = (skill, level) => defaultRank(same(skill, 'perception') ? 'perception' : 'skill', level)

// { rank, usual: true if the creature doesn't say, so it's what's usual for its level },
// or undefined if it hasn't got the skill.
export function rankOf(creature, skill) {
  const e = entry(creature, skill)
  if (!e) return undefined
  return RANKS.includes(e.rank) ? { rank: e.rank } : { rank: usualRank(skill, valueAt(creature, '/stat_block/creature_type/level')), usual: true }
}

const inCapitals = (s) => s.replace(/(^|[\s-])\w/g, (c) => c.toUpperCase())
export const isLore = (name) => / lore$/i.test(name)
// What a GM typed as the name of a Lore, or '': "sailing" is Sailing Lore, and capitals of their own stay.
export function loreNamed(text) {
  const topic = text.trim().replace(/\s+/g, ' ').replace(/(^| )lore$/i, '')
  return topic && `${/[A-Z]/.test(topic) ? topic : inCapitals(topic)} Lore`
}
export const hasSkill = (creature, name) => skills(creature).some((s) => same(s.name, name))

// The skills that match q and the creature hasn't got, and q as a Lore if it's no skill.
export function toAdd(creature, q) {
  const has = (name) => hasSkill(creature, name)
  const text = q.trim().replace(/\s+/g, ' ')
  const all = Object.keys(SKILL_ATTRIBUTES).map(capital)
  const found = all.filter((s) => !has(s) && s.toLowerCase().includes(text.toLowerCase())).map((name) => ({ name, attribute: capital(SKILL_ATTRIBUTES[name.toLowerCase()]) }))
  const lore = inCapitals(loreNamed(text)) // as the engine adds it
  if (lore && !has(lore) && !all.some((s) => same(s, text)) && !same(text, 'perception')) found.push({ name: lore, attribute: 'Int' })
  return found
}
