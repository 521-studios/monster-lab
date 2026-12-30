import { Markdown } from '@521studios/pfsrd2-display'
import { underEach } from '../licence.js'

// What a creature under both licences has under each. Nothing for any other.
export default function UnderEach({ licence }) {
  const parts = underEach(licence)
  return parts.length ? <dl className="under">{parts.map((p) => <div key={p.name}><dt>{p.name}</dt><dd><Markdown text={p.text} /></dd></div>)}</dl> : null
}
