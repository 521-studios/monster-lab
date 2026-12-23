// The licences a creature goes out under: its own, and any whole one inside it.
export const licencesIn = (licence) => (licence ? [...(licence.license ? [licence.license] : []), ...(licence.sections || []).flatMap(licencesIn)] : [])

// The books a creature's licence credits. An ORC notice has them under Attribution, the
// OGL at the top, and a licence can hold another whole.
const NOTICES = ['Attributing us', 'Reserved Material', 'Expressly Designated Licensed Material']
export const booksIn = (licence) => [
  ...new Set((licence?.sections || []).flatMap((s) => (NOTICES.includes(s.name) ? [] : s.sections ? booksIn(s) : s.name))),
]
