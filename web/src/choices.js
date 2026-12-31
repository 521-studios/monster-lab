import { decidedBy } from './deities.js'

// The choices a template asks for. /templates/apply lists them in patches.selections:
// { id, selection: { description, min, max, options, action }, unmet? }. An answer is
// { id, option_indices }, { id, skill } or { id, spell_swaps }, kept in the step's params.selections. An option the
// creature prints is applied as a template too, but its step keeps ids: params.picks, { selection.id: [an option's id] }.

// 'options', 'skill' or 'spells', or null for one the Lab can't ask yet (naming a
// Lore, picking Strikes).
export function choiceKind({ selection: s }) {
  if (s.action === 'choose_skill') return 'skill'
  if (s.action === 'replace' && s.constraint) return 'spells' // the trait the new spells need
  return s.options?.length ? 'options' : null
}

// Data names an option itself, or only the things it adds.
export function optionName(o) {
  const first = o.name || o.names?.join(', ') || o.item?.name
  return first || (o.effects || []).map(optionName).find(Boolean) || 'Unnamed'
}

// The abilities an option adds that have words to read. Their DC and damage are left out: the words say them, and the
// structured ones aren't worked out for the creature's level until it's picked. One with no words has those of the rule it names.
const said = (i) => i.text || i.effect || i.trigger
export const readable = (o) => (o.effects || []).map((e) => e.item).filter((i) => i?.subtype === 'ability').map((i) => (said(i) ? i : { ...i.universal_monster_ability, ...i })).filter(said)

const answer = (params, id) => params.selections?.find((a) => a.id === id)

// The options in use: the saved ones, or the default when nothing is saved.
export function picked(params, { id, selection }) {
  const picks = params.option && params.picks?.[selection.id]
  if (picks) return picks.map((p) => selection.options.findIndex((o) => o.id === p)).filter((i) => i >= 0)
  const a = answer(params, id)
  return a ? a.option_indices || [] : selection.options.flatMap((o, i) => (o.default ? [i] : []))
}

export const pickedSwaps = (params, { id }) => answer(params, id)?.spell_swaps || []

export const pickedSkill = (params, { id }) => answer(params, id)?.skill || ''

// params with one choice answered. Nothing picked goes back to unanswered.
export function answered(params, id, value) {
  const { selections = [], ...rest } = params
  const next = selections.filter((a) => a.id !== id)
  if (value.skill || value.option_indices?.length || value.spell_swaps?.length) next.push({ id, ...value })
  return next.length ? { ...rest, selections: next } : rest
}

// Whether a choice the template insists on is still open. It doesn't insist on one whose condition isn't met (unmet: listed as it has a pick).
export const needsChoice = (params, list) =>
  list.some((c) => {
    if (c.unmet || decidedBy(params, list, c)) return false
    if (c.questions?.some((q) => q.open)) return true
    const kind = choiceKind(c)
    if (kind === 'skill') return !pickedSkill(params, c)
    return kind === 'options' && picked(params, c).length < (c.selection.min || 0)
  })

// Choices that share a same_count should have as many picks as each other. For the last one listed of those: { here, other },
// how many it and one that differs have, or null. A choice that isn't listed doesn't count.
export function uneven(params, list, c) {
  const slug = c.selection.same_count
  const all = slug ? list.filter((x) => x.selection.same_count === slug) : []
  if (all.at(-1) !== c) return null
  const here = picked(params, c).length
  const other = all.map((x) => picked(params, x).length).find((n) => n !== here)
  return other === undefined ? null : { here, other }
}

// What a choice's picks should have taken off the creature, but it didn't have. Traits are left out: a pick may clear every size.
const KIND = { resistances: 'resistance to ', weaknesses: 'weakness to ', immunities: 'immunity to ' }
export function notThere(params, patches, c) {
  const on = picked(params, c)
  const all = (patches?.missing_removals ?? []).filter((m) => m.selection_id === c.id && on.includes(m.option_index) && !m.target.endsWith('traits'))
  return [...new Set(all.map((m) => (KIND[m.target.split('.').at(-1)] ?? '') + m.name))]
}

export function howMany({ min = 0, max, options }) {
  if (min === max) return `Choose ${min}`
  if (!min && max > 1 && max === options?.length) return 'Choose any number, or none'
  return min ? `Choose ${min} to ${max}` : max > 1 ? `Choose up to ${max}, or none` : options?.length === 1 ? 'Optional' : 'Choose 1, or none'
}

export const onlyOne = ({ min, max }) => min === 1 && max === 1

// params with option i picked, or unpicked if it was. Where one is the most allowed it takes the other's place; past more than one: no change.
export function toggled(params, choice, i) {
  const now = picked(params, choice)
  if (onlyOne(choice.selection)) return withPicked(params, choice, [i])
  if (now.includes(i)) return withPicked(params, choice, now.filter((x) => x !== i))
  if (choice.selection.max === 1) return withPicked(params, choice, [i])
  if (now.length >= choice.selection.max) return params
  return withPicked(params, choice, [...now, i].sort((a, b) => a - b))
}

function withPicked(params, { id, selection }, option_indices) {
  if (!params.option) return answered(params, id, { option_indices })
  return { ...params, picks: { ...params.picks, [selection.id]: option_indices.map((i) => selection.options[i].id) } }
}

// params with a choice of any kind unanswered.
export const cleared = (params, c) => (params.option ? withPicked(params, c, []) : answered(params, c.id, {}))

// The spells a creature can swap, by rank: [{ rank, spells: [{ name, mixed }] }], cantrips
// first, as rank 0. A swap changes a spell everywhere it's listed, so the rules API
// refuses one listed at several ranks: that one is mixed.
export function spellsByRank(creature) {
  const ranks = new Map()
  const at = new Map() // spell name -> the ranks it's at
  for (const { spells } of creature?.stat_block?.offense?.offensive_actions || [])
    for (const list of spells?.spell_list || []) {
      const rank = list.cantrips ? 0 : list.level
      for (const { name } of list.spells || []) {
        if (!ranks.has(rank)) ranks.set(rank, new Set())
        ranks.get(rank).add(name)
        at.set(name, (at.get(name) || new Set()).add(rank))
      }
    }
  return [...ranks]
    .sort(([a], [b]) => a - b)
    .map(([rank, names]) => ({ rank, spells: [...names].sort().map((name) => ({ name, mixed: at.get(name).size > 1 })) }))
}

export const nth = (n) => `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n] || 'th'}` // ranks stop at 10
export const rankName = (rank) => (rank ? `Rank ${rank}` : 'Cantrips')

// A found spell's rank, as spellsByRank has it. A cantrip has a rank of its own in the data.
export const rankOfSpell = (s) => (s?.attrs?.traits?.includes('Cantrip') ? 0 : s?.level)

// The found spells that can go in a slot of this rank.
export const spellsFor = (rank, found) =>
  found.filter((s) => rankOfSpell(s) === rank).sort((a, b) => a.name.localeCompare(b.name))
