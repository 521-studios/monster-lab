import { useRef, useState } from 'react'
import { lab } from '../api/lab.js'
import { hostStore } from '../host.js'
import Editor from './Editor.jsx'

// The editor in another app, which keeps the creature (521-architect labs.md section 4).
// value: { name, base, steps }, read once: give it a key for each creature.
// onChange: see ../host.js.
export default function Lab({ value, onChange, titleActions }) {
  const told = useRef(onChange)
  told.current = onChange
  const [refusal, setRefusal] = useState(null)
  const [store] = useState(() => hostStore({ value, replay: lab.replay, onChange: (record) => told.current(record), onRefused: (creature, message) => setRefusal({ creature, message }) }))
  return <Editor api={store} id="" refusal={refusal} titleActions={titleActions} />
}
