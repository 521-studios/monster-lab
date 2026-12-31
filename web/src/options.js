// The options a published creature prints in its sidebars (521-architect monster-lab.md section 1): its entry's
// options, { id, name, sidebars?, templates?, changes }, where a choice can have templates too. One is put on by an option step.

import { optionName, picked } from './choices.js'

// What it asks for, as /templates/apply lists it.
export const choicesOf = (o) =>
  o.changes.flatMap((c, i) => (c.effects ?? []).flatMap(({ operation, selection }, j) => (operation === 'select' ? [{ id: `c${i}/e${j}`, selection }] : [])))

// Its step, if it's on.
export const stepOf = (steps, o) => steps.find((s) => s.on && s.kind === 'option' && s.params.option === o.id)

const pickedIn = (o, params) => choicesOf(o).flatMap((c) => picked(params, c).map((i) => c.selection.options[i]))
const templates = (all) => [...new Map(all.flatMap((x) => x.templates ?? []).map((t) => [t.name, t])).values()]

// The names of the choices picked in an option's step, a list for each thing it asks.
export const picksIn = (options, step) => {
  const o = options.find((x) => x.id === step.params.option)
  return o ? choicesOf(o).map((c) => picked(step.params, c).map((i) => optionName(c.selection.options[i]))).filter((names) => names.length) : []
}

// Which other option has a choice of this step's picked already, by name: some creatures offer one list in several options.
// If both have it, only the option put on last says so, and that one is first in steps.
export const alreadyIn = (options, steps, step) => (choice) => {
  const has = (s) => s.on && s.kind === 'option' && options.some((o) => o.id === s.params.option && pickedIn(o, s.params).some((x) => x.id === choice.id))
  const at = steps.findIndex((s) => s.id === step.id)
  const other = steps.find((s, i) => has(s) && (i > at || !has(step)))
  return other && options.find((o) => o.id === other.params.option).name
}

// Whether a choice only takes something off, in trade for its option.
export const givesUp = (choice) => Boolean(choice.effects?.length) && choice.effects.every((e) => e.operation === 'remove_item')

// The options that are on and give a choice up, by name. The book trades one for one, so two are a break from it.
export const giversOf = (options, steps) => (choice) =>
  givesUp(choice) ? options.filter((o) => pickedIn(o, stepOf(steps, o)?.params ?? {}).some((x) => x.id === choice.id)).map((o) => o.name) : []

// Whether an option's step gives up what another one does.
export const givenTwice = (options, steps, step) => {
  const o = options.find((x) => x.id === step.params.option)
  return Boolean(o) && pickedIn(o, step.params).some((x) => giversOf(options, steps)(x).length > 1)
}

// The templates that print puts on with an option: its own, and those of the choices picked in params.
export const templatesOf = (o, params) => templates([o, ...pickedIn(o, params)])

// What a change of its params from was to now does to them: those it needs now, and those to add, of the choices just picked.
export const asksOf = (o) => (was, now) => {
  const before = pickedIn(o, was)
  return { needs: templatesOf(o, now), adds: templates(pickedIn(o, now).filter((x) => !before.includes(x))) }
}

// The names of the templates printed with a step's option, while it's on.
export function brought(options, step) {
  const o = step.on && step.kind === 'option' && options.find((x) => x.id === step.params.option)
  return o ? templatesOf(o, step.params).map((t) => t.name) : []
}

// Where the entry prints it: a path of sections for each of its sidebars, from the top one down to it. A plain section
// counts only if no sidebar has the name. Empty if there is none.
export function placesOf(sections, o) {
  const find = (list, is) => {
    for (const s of list ?? []) {
      const under = is(s) ? [] : find(s.sections, is)
      if (under) return [s, ...under]
    }
    return null
  }
  return (o.sidebars ?? [o.name]).map((name) => find(sections, (s) => s.name === name && s.subtype === 'sidebar') ?? find(sections, (s) => s.name === name)).filter(Boolean)
}
