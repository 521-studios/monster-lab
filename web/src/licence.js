// The data's names for the licences, as people say them.
const NAMES = { 'OPEN GAME LICENSE Version 1.0a': 'Open Game License', 'Open RPG Creative license': 'ORC License' }

// The licences a creature goes out under: its own, and any whole one inside it.
export const licencesIn = (licence) => (licence ? [...(licence.license ? [NAMES[licence.license] ?? licence.license] : []), ...(licence.sections || []).flatMap(licencesIn)] : [])

// What a creature under both licences has under each, as the API says it: [{ name: "Under the ORC License", text }].
export const UNDER = 'What is under which licence'
export const underEach = (licence) => licence?.sections?.find((s) => s.name === UNDER)?.sections ?? []

// The books a creature's licence credits. An ORC notice has them under Attribution, the
// OGL at the top, and a licence can hold another whole. Any of them may credit no book,
// and then the API leaves its sections out.
const NOTICES = [UNDER, 'Attributing us', 'Reserved Material', 'Expressly Designated Licensed Material']
export const booksIn = (licence) => [
  ...new Set((licence?.sections || []).flatMap((s) => (NOTICES.includes(s.name) ? [] : s.sections || s.license || s.name === 'Attribution' ? booksIn(s) : s.name))),
]
