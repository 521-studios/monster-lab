// The data's names for the licences, as people say them.
const NAMES = { 'OPEN GAME LICENSE Version 1.0a': 'Open Game License 1.0a', 'Open RPG Creative license': 'ORC License' }

// The licences a creature goes out under: its own, and any whole one inside it.
export const licencesIn = (licence) => (licence ? [...(licence.license ? [NAMES[licence.license] ?? licence.license] : []), ...(licence.sections || []).flatMap(licencesIn)] : [])

// The published content a step brings in under its own licence, as { entry_id, game_id, version }.
export const broughtBy = ({ kind, params }) => (kind === 'add' ? params.from : ['template', 'equip'].includes(kind) ? params : null) || null

// The books a creature's licence credits. An ORC notice has them under Attribution, the
// OGL at the top, and a licence can hold another whole.
const NOTICES = ['Attributing us', 'Reserved Material', 'Expressly Designated Licensed Material']
export const booksIn = (licence) => [
  ...new Set((licence?.sections || []).flatMap((s) => (NOTICES.includes(s.name) ? [] : s.sections ? booksIn(s) : s.name))),
]
