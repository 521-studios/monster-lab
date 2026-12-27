// The options a published creature prints in its sidebars (521-architect monster-lab.md section 1): its entry's
// options, { id, name, sidebars?, templates?, changes }. One is put on by an option step.

// What it asks for, as /templates/apply lists it.
export const choicesOf = (o) =>
  o.changes.flatMap((c, i) => (c.effects ?? []).flatMap(({ operation, selection }, j) => (operation === 'select' ? [{ id: `c${i}/e${j}`, selection }] : [])))

// Its step, if it's on.
export const stepOf = (steps, o) => steps.find((s) => s.on && s.kind === 'option' && s.params.option === o.id)

// The templates printed with a step's option that aren't on, by name.
export function lacking(options, steps, step) {
  const o = step.on && step.kind === 'option' && options.find((x) => x.id === step.params.option)
  return o ? (o.templates ?? []).map((t) => t.name).filter((name) => !steps.some((s) => s.on && s.kind === 'template' && s.params.name === name)) : []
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
