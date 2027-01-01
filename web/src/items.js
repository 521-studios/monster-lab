// The things on a stat block that can be added or removed: traits, senses, languages,
// items, Speeds, defenses,
// abilities. The display library names one by its position, and a list's end by "/-"; a
// step names a list or an item by lab_id.
import { capital, numberAt, ofHP, part, targetAt, valueAt } from './numbers.js'
import { LANGUAGES, SENSES, TELEPATHY, senseText } from './senses.js'
import { abilityNamed, damageText, ownStrike, strikeName, traitText } from './strikes.js'
import { spellAt } from './spells.js'

const ACTIONS_LIST = '/stat_block/offense/offensive_actions'
const HP = '/stat_block/defense/hitpoints/\\d+'
// [a list's path, what one of its items is called, the words on its plus, if it has one]
const LISTS = [
  ['/stat_block/creature_type/traits', 'trait', 'Add a trait'],
  [SENSES, 'sense', 'Add a sense'],
  [LANGUAGES, 'language', 'Add a language'],
  [TELEPATHY, 'telepathy', 'Add telepathy'],
  ['/stat_block/statistics/skills', 'skill'],
  ['/stat_block/gear', 'item', 'Add an item'],
  ['/stat_block/offense/speed/movement', 'Speed', 'Add a Speed'],
  [`${HP}/immunities`, 'immunity', 'Add an immunity'],
  [`${HP}/resistances`, 'resistance', 'Add a resistance'],
  [`${HP}/weaknesses`, 'weakness', 'Add a weakness'],
  [`${HP}/automatic_abilities`, 'HP entry', 'Add to the HP line'],
  ['/stat_block/interaction_abilities', 'ability', 'Add an ability'],
  ['/stat_block/defense/(?:automatic|reactive)_abilities', 'ability', 'Add an ability to the defenses'],
  [ACTIONS_LIST, 'ability', 'Add an ability to the offense'],
  [`${ACTIONS_LIST}/\\d+/attack/traits`, 'Strike trait', 'Add a trait'],
  [`${ACTIONS_LIST}/\\d+/attack/damage`, 'damage', 'Add to its damage'],
  [`${ACTIONS_LIST}/\\d+/spells/spell_list`, 'rank', 'Add a spell'],
  [`${ACTIONS_LIST}/\\d+/spells/spell_list/\\d+/spells`, 'spell', 'Add a spell'],
].map(([path, what, label]) => ({ re: new RegExp(`^${path}$`), what, label }))
const ACTIONS = { attack: 'Strike', spells: 'spells', affliction: 'affliction' }

const listOf = (path) => LISTS.find(({ re }) => re.test(path))

// { list, what, label, section } for a list's end, or null. The offense's ends in "/-/attack" for a Strike,
// and in "/-/spells" for an entry of spells.
export function endAt(creature, path) {
  if (path === `${ACTIONS_LIST}/-/attack`) return { list: ACTIONS_LIST, what: 'Strike', label: 'Add a Strike', section: ACTIONS_LIST }
  if (path === `${ACTIONS_LIST}/-/spells`) return { list: ACTIONS_LIST, what: 'spells', label: 'Add spells', section: ACTIONS_LIST }
  const list = path.endsWith('/-') ? path.slice(0, -2) : null
  const found = list && listOf(list)
  if (!found?.label) return null
  const label = found.what === 'HP entry' ? ofHP(found.label, valueAt(creature, list.replace(/\/\w+$/, ''))) : found.what === 'rank' ? `Add a spell to ${valueAt(creature, list.replace(/spell_list$/, 'name'))}` : found.label
  return { list, what: found.what, label, section: targetAt(creature, list) }
}

// { list, entry, what, target, item, name } for an item, or null. An action's item is what
// it holds: its attack, spells, or ability. entry is the whole action. A spell has its rank, in words.
export function itemAt(creature, path) {
  const [, list, i] = /^(.*)\/(\d+)(?:\/ability)?$/.exec(path) || []
  const found = list && listOf(list)
  const entry = found && valueAt(creature, `${list}/${i}`)
  if (!entry?.lab_id || (list === TELEPATHY && entry.name !== 'telepathy')) return null // not yet "tongues" and the like
  if (found.what === 'Strike trait' || found.what === 'damage') {
    if (entry.formula && !numberAt(creature, path)) return null // a template's "+2"
    return { list, entry, what: found.what, target: `${targetAt(creature, list)}/@${entry.lab_id}`, item: entry, name: itemText(found.what, entry), on: strikeName(valueAt(creature, list.replace(/\/attack\/\w+$/, ''))) }
  }
  if (found.what === 'HP entry') return { list, entry, what: found.what, target: `${targetAt(creature, list)}/@${entry.lab_id}`, item: entry, name: ofHP(itemText(found.what, entry), valueAt(creature, list.replace(/\/\w+$/, ''))) }
  const type = entry.offensive_action_type
  const item = (type && entry[type]) || entry
  return { list, entry, what: ACTIONS[type] || found.what, target: `${targetAt(creature, list)}/@${entry.lab_id}`, item, name: (type === 'attack' && item.weapon) || item.name, ...(found.what === 'spell' ? { rank: spellAt(creature, path).rank } : {}) }
}

// An item in words, after "Added" or "Removed": "fly Speed 20 feet", "weakness cold iron 5".
export function itemText(what, item) {
  if (what === 'Speed') return item.movement_type === 'walk' ? `Speed ${item.name}` : item.value === undefined ? `Speed ${item.name}` : `${item.movement_type} Speed ${item.value} feet`
  if (what === 'Strike trait') return traitText(item)
  if (what === 'damage') return damageText(item)
  const name = item.weapon || item.name || item.ability?.name || ''
  if (what === 'sense' || what === 'telepathy') return senseText(item)
  if (what === 'item' || what === 'language' || what === 'skill') return name
  if (what === 'HP entry') return [name, item.value].filter((x) => x !== undefined).join(' ')
  return [what, name, item.value].filter((x) => x !== undefined && x !== '').join(' ')
}
export const addedText = ({ section, item }) => {
  const what = LISTS.find(({ re }) => re.test(section.replace(/@[^/]+/g, '0')))?.what
  if (item.attack) return itemText('Strike', item.attack)
  return what ? itemText(what, item) : item.name || 'an item'
}

export { part }

export const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan']
export const RARITIES = ['Uncommon', 'Rare', 'Unique']
const ALIGNMENTS = ['Lawful', 'Chaotic', 'Good', 'Evil', 'Neutral']
export const isAlignment = (name) => ALIGNMENTS.some((a) => a.toLowerCase() === name.toLowerCase())
const classOf = (name) => (SIZES.includes(name) ? 'size' : ALIGNMENTS.includes(name) ? 'alignment' : RARITIES.includes(name) ? name.toLowerCase() : null)
export const TRAITS = '/stat_block/creature_type/traits'
export const slotOf = (trait) => {
  const classes = trait.classes || [classOf(trait.name)]
  return classes.includes('size') ? 'size' : RARITIES.some((r) => classes.includes(r.toLowerCase())) ? 'rarity' : null
}

export const ALIGNMENT = '/stat_block/creature_type/alignment'
export const NINE = ['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil']
const initials = (alignment) => (alignment ? alignment.split(' ').map((w) => w[0]).join('') : 'none')
export const alignmentOf = (creature) => (valueAt(creature, '/stat_block/creature_type/traits') || []).filter((t) => t.classes?.includes('alignment')).map((t) => t.name).join(' ')
// The step for an alignment, '' for none. The engine changes the traits to match.
export function alignmentStep(creature, to) {
  const was = alignmentOf(creature)
  return { kind: 'set', params: { target: ALIGNMENT, name: 'alignment', was: initials(was), now: initials(to), value: to } }
}

// A trait to put on a creature. Its rules text stays behind: it isn't shown, and it would
// bring its book's licence. Remastered creatures have no alignment, so there Evil is a trait
// like any other. on: the creature's edition, if the trait is from the other one.
export function traitItem({ name, entry_id, game_id, aonid, edition }, on = edition) {
  const kind = on === 'remastered' && isAlignment(name) ? null : classOf(name)
  return { name, type: 'trait', 'game-obj': 'Traits', ...(kind ? { classes: [kind] } : {}), ...(game_id ? { ...(entry_id ? { 'entry-id': entry_id } : {}), 'game-id': game_id, aonid, edition } : {}) }
}

// The step that gives a creature a trait. It has one size and one rarity, so a new one
// takes the old one's place.
export function traitStep(creature, section, trait) {
  const slot = slotOf(trait)
  const old = slot && valueAt(creature, section)?.find((t) => slotOf(t) === slot)
  if (!old) return { kind: 'add', params: { section, item: trait, ...(slot === 'rarity' ? { name: slot, was: 'Common' } : {}) } }
  return { kind: 'set', params: { target: `${section}/@${old.lab_id}`, name: slot, was: old.name, value: trait } }
}
// What a step that removes an item is stored with. Without its rarity, a creature is Common.
export const removeParams = ({ target, what, item, name, rank, on }) => ({ target, ...(what === 'trait' && slotOf(item) === 'rarity' ? { name: 'rarity', was: item.name, now: 'Common' } : { name: on ? `${itemText(what, item)} from its ${on}` : rank ? `${item.name} (${rank})` : what === 'spells' ? item.name : what === 'HP entry' ? name : itemText(what, item) }) })
// The book often names an ability on the HP line and prints it in full below. What stays when one of them is removed, in words, or null.
export function staysOf(creature, { what, item }) {
  if (what === 'HP entry') {
    const ability = abilityNamed(creature, item.name)
    return ability ? `Its ${ability.name} ability stays: remove that on its own.` : null
  }
  const onHP = what === 'ability' && (valueAt(creature, '/stat_block/defense/hitpoints') || []).some((hp) => hp.automatic_abilities?.some((a) => a.name.toLowerCase() === item.name?.toLowerCase()))
  return onHP ? `${capital(item.name)} stays on its HP line: remove that on its own.` : null
}
export const hasTrait = (creature, name) => (valueAt(creature, '/stat_block/creature_type/traits') || []).some((t) => t.name.toLowerCase() === name.toLowerCase())

export const SPEEDS = ['walk', 'fly', 'swim', 'climb', 'burrow']
// The first kind of Speed that a creature with these lacks, or another kind if it has them all.
export const newSpeed = (movement) => SPEEDS.find((s) => !(movement || []).some((m) => (m.movement_type || 'walk') === s)) || 'other'
export const speedItem = (type, value) => part('speed', { name: type === 'walk' ? `${value} feet` : `${type} ${value} feet`, movement_type: type, value })
export const defenseItem = (what, { name, value, except }) =>
  part(what, { name, ...(what === 'immunity' || value === undefined ? {} : { value }), ...(except ? { modifiers: [part('modifier', { name: except })] } : {}) })

export const ACTION_TYPES = ['One Action', 'Two Actions', 'Three Actions', 'Reaction', 'Free Action']
export const triggered = (action) => action === 'Reaction' || action === 'Free Action'

// What an ability is stored as, and where: the book keeps a defensive reaction apart.
const TYPES = { interaction_abilities: 'interaction', automatic_abilities: 'automatic', reactive_abilities: 'reactive', offensive_actions: 'offensive' }
export const SAVE_TYPES = { Fort: 'Fortitude', Ref: 'Reflex', Will: 'Will' }
export function abilityStep(section, { name, action, traits, trigger, text, save, dc, basic }) {
  const at = section.replace(/(automatic|reactive)_abilities$/, triggered(action) ? 'reactive_abilities' : 'automatic_abilities')
  const when = triggered(action) ? trigger : ''
  const ability = part('ability', {
    name,
    ability_type: TYPES[at.split('/').at(-1)],
    ...(action ? { action_type: part('action_type', { name: action }) } : {}),
    ...(traits.length ? { traits: traits.map((t) => ({ name: t, type: 'trait' })) } : {}),
    ...(save ? { saving_throw: [part('save_dc', { dc, save_type: save, ...(basic ? { basic: true } : {}), text: `DC ${dc} ${basic ? 'basic ' : ''}${SAVE_TYPES[save]}` })] } : {}),
    ...(when ? { trigger: when, ...(text ? { effect: text } : {}) } : text ? { text } : {}),
  })
  return { kind: 'add', params: { section: at, item: at.endsWith('offensive_actions') ? part('offensive_action', { name, offensive_action_type: 'ability', ability }) : ability } }
}
// What abilityStep was given, from the step.
export function abilityFields({ item }) {
  const a = item.ability || item
  const { save_type: save = '', dc = '', basic = false } = a.saving_throw?.[0] || {}
  return { name: a.name, action: a.action_type?.name || '', traits: (a.traits || []).map((t) => t.name), trigger: a.trigger || '', text: a.effect || a.text || '', save, dc, basic }
}
// The step that added an ability or a Strike, if the GM wrote it here. A borrowed one has a text.
export const writtenBy = (steps, found) => (['ability', 'Strike'].includes(found.what) && steps.find((s) => s.kind === 'add' && !s.params.text && (found.what === 'ability' || ownStrike(s.params)) && found.target.split('/@').at(-1).startsWith(`${s.id}.`))) || null
