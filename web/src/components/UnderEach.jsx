import { Markdown } from '@521studios/pfsrd2-display'
import { UNDER, underEach } from '../licence.js'

// What a creature under both licences has under each. Nothing for any other.
export default function UnderEach({ licence }) {
  const parts = underEach(licence)
  return parts.length ? <dl className="under">{parts.map((p) => <div key={p.name}><dt>{p.name}</dt><dd><Markdown text={p.text} /></dd></div>)}</dl> : null
}

// A whole licence, with what is under which first.
export const Licence = ({ licence }) => (
  <>
    <UnderEach licence={licence} />
    <Part section={licence} />
  </>
)

function Part({ section }) {
  return (
    <>
      <h3>{section.name}</h3>
      <Markdown block text={section.text} />
      {(section.sections || []).filter((s) => s.name !== UNDER).map((s, i) => <Part key={i} section={s} />)}
    </>
  )
}
