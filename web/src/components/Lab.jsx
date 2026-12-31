import { useRef, useState } from 'react'
import { lab } from '../api/lab.js'
import { hostStore } from '../host.js'
import Editor from './Editor.jsx'

export { alignmentStep } from '../items.js' // for an app that turns changes of its own into steps

// The editor in another app, which keeps the creature (521-architect labs.md section 4).
// value: { name, base, steps }, read once: give it a key for each creature. base: a published creature's ids, { json: a whole
// creature of the app's own } (../whole.js says what one lacks), or null for one built from scratch.
// was: the finished creature (json) that the app has for value, without its gear, if it may not be
// what the Lab makes of it. The editor says which numbers differ. Read once.
// gear: { steps, onOpen } if the app keeps the creature's equipment, so that items aren't changed here.
// steps: its equip and unequip steps, drawn over the creature and never in the record. They name things
// on the creature by the ids that the engine's tag(json, 'base') gives the finished one. onOpen(entry)
// is called to change an item: entry is the line or the Strike tapped, as the stat block has it, or
// null to add one.
// onChange: see ../host.js. onRefused(record, message): the server or onChange refused a change, so the
// editor went back to record, { name, base, steps }: the last finished one that onChange took, or
// value. No finished report comes for the changes since. Both are called after it has closed too, if a
// change was still on its way. onClose: for its Done button. start: 'template' opens it on the search for a
// template, in view. Read once. children: the
// app's own line, between the bar and the stat block.
// The edition switch isn't offered in another app yet: Encounter Builder doesn't follow a new base.
const withoutSwitch = ({ switchEdition, ...store }) => store

export default function Lab({ value, was, gear, onChange, onRefused, onClose, start, children }) {
  const told = useRef()
  told.current = { onChange, onRefused }
  const open = (record, refusal) => ({
    refusal,
    store: withoutSwitch(hostStore({ value: record, replay: lab.replay, onChange: (r) => told.current.onChange(r), onRefused: (last, why) => { setNow(open(last, why)); told.current.onRefused?.(last, why) } })),
  })
  const [{ store, refusal }, setNow] = useState(() => open(value))
  return <Editor api={store} id="" was={was} gear={gear} refusal={refusal} inRow={{ onClose, slot: children, start }} />
}
