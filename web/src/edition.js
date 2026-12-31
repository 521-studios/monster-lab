// Putting a creature on its other edition: its base changes, its steps stay.
import { needsChoice, notThere } from './choices.js'
import { AGAINST, changesOf } from './history.js'
import { refOf, sameEntry } from './ids.js'
import { ruledOut } from './replay.js'

export const OTHER = { legacy: 'remastered', remastered: 'legacy' }

// Elite and Weak go to the new edition's version, as their buttons promise the creature's own. Every other template
// stays as it was picked. find(name, edition) gives a published template, or undefined.
// { params: new ones by step id, stays: the names of the old edition's templates that stay }
export async function moved(steps, edition, find) {
  const params = {}
  const stays = []
  for (const s of steps.filter((x) => x.kind === 'template')) {
    const old = await find(s.params.name, edition)
    if (!old || !sameEntry(old, s.params)) continue
    const to = AGAINST[s.params.name] && (await find(s.params.name, OTHER[edition]))
    if (to) params[s.id] = { ...s.params, ...refOf({ ...to, version: to.current_schema_version }) }
    else if (s.on && !stays.includes(s.params.name)) stays.push(s.params.name)
  }
  return { params, stays }
}

export const withParams = (steps, params) => steps.map((s) => (params[s.id] ? { ...s, params: params[s.id] } : s))

// Whether a step did all it says to the creature.
function did(s, row) {
  if (!row.after) return false
  const asks = row.patches?.selections || []
  return !needsChoice(s.params, asks) && !asks.some((c) => c.unmet || notThere(s.params, row.patches, c).length)
}

// The changes that apply now, and those of them that wouldn't, from what the same steps came to on each edition.
// It throws if that can't be known, as with the rules service away.
export function carried(steps, now, then) {
  const away = then.find((r) => r.error && !ruledOut(r.error) && ![404, 500].includes(r.error.status)) // those are about this step: it's gone, or breaks the service
  if (away) throw away.error
  const at = (s) => steps.indexOf(s)
  const all = changesOf(steps).filter((c) => c.some((s) => did(s, now[at(s)])))
  return { all, lost: all.filter((c) => c.some((s) => did(s, now[at(s)]) && !did(s, then[at(s)]))) }
}

// The name on the other edition: it follows only if the GM never chose one.
export const nameOn = (name, from, to) => (from === to ? undefined : name === from ? to : name === `Altered ${from}` ? `Altered ${to}` : undefined)
