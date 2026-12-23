// The choices a template asks for. /templates/apply lists them in patches.selections:
// { id, selection: { description, min, max, options, action } }. An answer is
// { id, option_indices } or { id, skill }, kept in the step's params.selections.

// 'options' or 'skill', or null for one the Lab can't ask yet (swapping spells,
// naming a Lore, picking Strikes).
export function choiceKind({ selection: s }) {
  if (s.action === 'choose_skill') return 'skill'
  return s.options?.length ? 'options' : null
}

// Data names an option itself, or only the things it adds.
export function optionName(o) {
  const first = o.name || o.names?.join(', ') || o.item?.name
  return first || (o.effects || []).map(optionName).find(Boolean) || 'Unnamed'
}

const answer = (params, id) => params.selections?.find((a) => a.id === id)

// The options in use: the saved ones, or the default when nothing is saved.
export function picked(params, { id, selection }) {
  const a = answer(params, id)
  return a ? a.option_indices || [] : selection.options.flatMap((o, i) => (o.default ? [i] : []))
}

export const pickedSkill = (params, { id }) => answer(params, id)?.skill || ''

// params with one choice answered. Nothing picked goes back to unanswered.
export function answered(params, id, value) {
  const { selections = [], ...rest } = params
  const next = selections.filter((a) => a.id !== id)
  if (value.skill || value.option_indices?.length) next.push({ id, ...value })
  return next.length ? { ...rest, selections: next } : rest
}

// Whether a choice the template insists on is still open.
export const needsChoice = (params, list) =>
  list.some((c) => {
    const kind = choiceKind(c)
    if (kind === 'skill') return !pickedSkill(params, c)
    return kind === 'options' && picked(params, c).length < (c.selection.min || 0)
  })

export function howMany({ min = 0, max }) {
  if (min === max) return `Choose ${min}`
  return min ? `Choose ${min} to ${max}` : max > 1 ? `Choose up to ${max}, or none` : 'Optional'
}

export const onlyOne = ({ min, max }) => min === 1 && max === 1

// params with option i picked, or unpicked if it was. Past the most allowed: no change.
export function toggled(params, choice, i) {
  const now = picked(params, choice)
  if (onlyOne(choice.selection)) return answered(params, choice.id, { option_indices: [i] })
  if (now.includes(i)) return answered(params, choice.id, { option_indices: now.filter((x) => x !== i) })
  if (now.length >= choice.selection.max) return params
  return answered(params, choice.id, { option_indices: [...now, i].sort((a, b) => a - b) })
}
