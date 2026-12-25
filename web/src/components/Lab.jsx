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
  const open = (record, refusal) => ({
    refusal,
    store: hostStore({ value: record, replay: lab.replay, onChange: (r) => told.current(r), onRefused: (last, why) => setNow(open(last, why)) }),
  })
  const [{ store, refusal }, setNow] = useState(() => open(value))
  return <Editor api={store} id="" refusal={refusal} titleActions={titleActions} />
}
