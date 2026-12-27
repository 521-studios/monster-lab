// Strikes: worked out from a published weapon, which the engine bases on the creature's
// own Strikes, or written by the GM.
import { apply } from './engine.js'
import { parse, parseFormula, shown, valueAt } from './numbers.js'
import { part } from './items.js'
import { refOf } from './ids.js'

export const ACTIONS = '/stat_block/offense/offensive_actions'
const attacks = (creature) => (valueAt(creature, ACTIONS) || []).filter((a) => a.attack)
const lower = (s) => s.toLowerCase()

// A Strike in one line, under its weapon's name: "+11 [+7/+3], 1d8+3 slashing · agile, versatile P".
export function strikeText({ bonus, damage, traits = [] }) {
  const [first, ...rest] = bonus.bonuses.map((n) => shown(n, true))
  const hits = damage.map((d) => [d.formula, d.damage_type].filter(Boolean).join(' ')).join(', ')
  const has = traits.map((t) => [lower(t.name), t.value].filter(Boolean).join(' ')).join(', ')
  return `${first} [${rest.join('/')}], ${hits}${has ? ` · ${has}` : ''}`
}

const RANGED = ({ subtype }) => subtype === 'ranged'
const RARITY = ['uncommon', 'rare', 'unique'] // no printed Strike lists its weapon's
const kindsOf = (item) => [...new Set(item.stat_block.offense.weapon_modes.map((m) => (RANGED(m) ? 'ranged' : 'melee')))]

// What a published weapon would add: { lines: each Strike in words }, or { refused: why
// not, in a few words, and why in a sentence }. replaces is the Strike it takes the place of.
export function previewStrike(creature, item, replaces) {
  const r = apply(creature, { id: 'preview', v: 1, kind: 'equip', params: { item, ...(replaces ? { replaces: replaces.lab_id } : {}) } })
  if (r.status === 'applied') return { lines: attacks(r.creature).filter((a) => !a.lab_id || a.lab_id.startsWith('preview.')).map((a) => strikeText(a.attack)) }
  const kinds = kindsOf(item).join(' or ')
  if (replaces) return { refused: [`a ${kinds} weapon`, `${item.name} can't take the place of a ${replaces.attack.attack_type} Strike.`] }
  if (/^no printed/.test(r.reason)) return { refused: [`no ${kinds} Strike to work from`, `This creature has no ${kinds} Strike to work out a ${lower(item.name)}'s bonus from, so its numbers are yours to choose.`] }
  return { refused: ["can't be worked out", `The Lab can't work out a Strike with a ${lower(item.name)}, so its numbers are yours to choose.`] }
}

// Whether a weapon can take a Strike's place: the engine needs its bonus and its dice.
export const swappable = ({ attack }) => Number.isInteger(attack?.bonus?.bonuses?.[0]) && /^\d+d\d+([+-]\d+)?$/.test(attack.damage?.[0]?.formula ?? '')

// The step that gives a creature a published weapon. row is api/pfsrd2.js's.
export const weaponStep = (weapon, replaces) => ({
  kind: 'equip',
  params: { ...refOf(weapon), ...(replaces ? { replaces: replaces.lab_id, was: replaces.attack.weapon } : {}) },
})
export const weaponLabel = ({ name, was }) => (was ? `Swapped Strike ${was} → ${lower(name)}` : `Added Strike ${lower(name)}`)

// The attack bonus a new Strike of a kind starts with: the creature's best, as typed, or ''.
export function bestBonus(creature, kind) {
  const all = attacks(creature).filter((a) => a.attack.attack_type === kind).map((a) => a.attack.bonus?.bonuses?.[0]).filter(Number.isInteger)
  return all.length ? shown(Math.max(...all), true) : ''
}

export const draftKey = (section) => `${section} Strike`
export const NEW_STRIKE = { name: '', kind: 'melee', bonus: '', damage: '', type: '', traits: '', range: '' }
const list = (s) => s.split(',').map((t) => t.trim().replace(/\s+/g, ' ')).filter(Boolean)

const feet = (value) => value?.replace(/\bft\./, 'feet') // a weapon's entry says "30 ft."; stat blocks say "30 feet"

// What the form starts with for a published weapon that the engine can't work out.
export function fieldsFrom(item) {
  const modes = item.stat_block.offense.weapon_modes
  const m = modes[0]
  const damage = m.damage?.[0] || {}
  const traits = [...(item.stat_block.traits || []), ...(m.traits || [])].filter((t) => !RARITY.includes(lower(t.name))).map((t) => [lower(t.name), feet(t.value)].filter(Boolean).join(' '))
  return { ...NEW_STRIKE, name: lower(item.name), kind: RANGED(m) ? 'ranged' : 'melee', damage: damage.formula || '', type: damage.damage_type || '', traits: [...new Set(traits)].join(', '), range: String(m.range?.range ?? '') }
}

// { bonus, damage, range } as read from the form: null for what can't be used.
export const readStrike = ({ bonus, damage, kind, range }) => ({
  bonus: parse(bonus),
  damage: parseFormula(damage),
  range: kind !== 'ranged' || !range.trim() ? undefined : parse(range) > 0 ? parse(range) : null,
})

// The step for a hand-written Strike, or null while something in it can't be used. from is
// the published weapon the form was filled in from, if any: the Lab API credits its book.
export function strikeStep(section, f, from) {
  const { bonus, damage, range } = readStrike(f)
  const weapon = f.name.trim().replace(/\s+/g, ' ')
  if (!weapon || bonus === null || damage === null || range === null) return null
  const traits = list(f.traits)
  const less = traits.some((t) => lower(t) === 'agile') ? 4 : 5
  const name = f.kind === 'ranged' ? 'Ranged' : 'Melee'
  const attack = part('attack', {
    name,
    attack_type: f.kind,
    weapon,
    action_type: part('action_type', { name: 'One Action' }),
    bonus: part('attack_bonus', { bonuses: [bonus, bonus - less, bonus - 2 * less] }),
    damage: [part('attack_damage', { formula: String(damage), ...(f.type.trim() ? { damage_type: f.type.trim() } : {}) })],
    traits: [...traits.map((t) => ({ name: t, type: 'trait' })), ...(range ? [{ name: 'Range', value: `increment ${range} feet`, type: 'trait' }] : [])],
  })
  return { kind: 'add', params: { section, item: part('offensive_action', { name, offensive_action_type: 'attack', attack }), ...(from ? { from: refOf(from) } : {}) } }
}
const sorted = (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)
const plain = (v) => JSON.stringify(v, sorted) // whatever order its keys were stored in
// Whether the form wrote a stored Strike. One made through the API may hold more than the
// form does, which saving it there would lose.
export function ownStrike({ section, item }) {
  try {
    return plain(strikeStep(section, strikeFields({ item })).params.item) === plain(item)
  } catch {
    return false
  }
}
// What strikeStep was given, from the step.
export function strikeFields({ item: { attack: a } }) {
  const range = a.traits.find((t) => t.name === 'Range')
  return {
    name: a.weapon, kind: a.attack_type, bonus: shown(a.bonus.bonuses[0], true), damage: a.damage[0].formula, type: a.damage[0].damage_type || '',
    traits: a.traits.filter((t) => t !== range).map((t) => t.name).join(', '), range: /\d+/.exec(range?.value)?.[0] || '',
  }
}

// One part of a Strike's damage: more dice, or something it does as well, such as Grab.
export const damageItem = ({ formula, type, persistent }) => part('attack_damage', { formula, ...(type ? { damage_type: type } : {}), ...(persistent ? { persistent: true } : {}) })
export const effectItem = (name, link) => part('attack_damage', { effect: name, ...(link ? { links: [link] } : {}) })

// The GM's changes to one Strike that swapping its weapon would lose. The engine works the new Strike out from
// its attack bonus and first damage, so changes to those come through; the rest is the new weapon's. target is the Strike's.
export function lostBySwap(steps, target, { attack }) {
  const kept = [`${target}/attack/bonus/`, `${target}/attack/damage/@${attack.damage?.[0]?.lab_id}/formula`]
  return steps.filter(({ on, params: p }) => on && [p.target, p.section].some((t) => t?.startsWith(`${target}/attack/`) && !kept.some((k) => t.startsWith(k))))
}
