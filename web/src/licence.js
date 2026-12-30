import { changesOf, partsIn } from './history.js'

// The data's names for the licences, as people say them.
const NAMES = { 'OPEN GAME LICENSE Version 1.0a': 'Open Game License', 'Open RPG Creative license': 'ORC License' }

// The licences a creature goes out under: its own, and any whole one inside it.
export const licencesIn = (licence) => (licence ? [...(licence.license ? [NAMES[licence.license] ?? licence.license] : []), ...(licence.sections || []).flatMap(licencesIn)] : [])

// The licence a creature built from scratch goes out under, by its edition, as the API gives it.
export const scratchLicence = (edition) => ({ license: edition === 'legacy' ? 'OPEN GAME LICENSE Version 1.0a' : 'Open RPG Creative license' })

// The published content a step brings in under its own licence, as { entry_id, game_id, version }.
export const broughtBy = ({ kind, params }) => (kind === 'add' ? params.from : ['template', 'equip'].includes(kind) ? params : null) || null

// The steps whose content is under another licence than the creature's own, which is the outer one. items is their published
// content by game_id: one that isn't there yet is left out.
export function unfitIn({ json, steps = [], results }, items) {
  const [own] = licencesIn(json?.license)
  const applied = (s) => (results || []).some((r) => r.step === s.id && r.status === 'applied')
  const unfit = steps.filter((s) => applied(s) && ![undefined, own].includes(licencesIn(items[broughtBy(s)?.game_id]?.license)[0]))
  return changesOf(unfit).flatMap(partsIn) // last, or it could leave out the only step that brings the licence
}

// The books a creature's licence credits. An ORC notice has them under Attribution, the
// OGL at the top, and a licence can hold another whole.
const NOTICES = ['Attributing us', 'Reserved Material', 'Expressly Designated Licensed Material']
export const booksIn = (licence) => [
  ...new Set((licence?.sections || []).flatMap((s) => (NOTICES.includes(s.name) ? [] : s.sections ? booksIn(s) : s.name))),
]
